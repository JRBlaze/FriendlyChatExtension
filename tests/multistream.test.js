const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { bootWorker } = require('./background');

const ROOT = path.resolve(__dirname, '..');
const YOUTUBE = 'https://www.youtube.com/@streamer';
const VIDEO = 'AbCdEfGhI_1';
const settle = () => new Promise(resolve => setImmediate(resolve));

function pageFixture(url, enabled = true) {
  const location = new URL(url);
  const timeouts = new Map(), intervals = new Map();
  const overlays = [], ports = [], requests = [];
  let setting = { multistreamOnly: enabled }, nextTimer = 0, changed, navigate;
  const replies = {
    multistreamStatus: { live: 1 },
    youtubeLinkGet: { ok: true, link: null },
    youtubeSuggest: { error: 'not-live' },
  };
  const env = vm.createContext({
    URL, location,
    document: {},
    window: { name: '', addEventListener: (_, fn) => { navigate = fn; } },
    setInterval: (fn, delay) => { intervals.set(++nextTimer, { fn, delay }); return nextTimer; },
    setTimeout: (fn, delay) => { timeouts.set(++nextTimer, { fn, delay }); return nextTimer; },
    clearInterval: id => intervals.delete(id),
    clearTimeout: id => timeouts.delete(id),
    chrome: {
      runtime: {
        getURL: () => 'chrome-extension://fixture/',
        connect() {
          const port = { sent: [], disconnected: false,
            postMessage(msg) { this.sent.push(msg); },
            disconnect() { this.disconnected = true; },
            onMessage: { addListener() {} }, onDisconnect: { addListener() {} } };
          ports.push(port);
          return port;
        },
        async sendMessage(msg) {
          requests.push(msg);
          const reply = replies[msg.cmd];
          return typeof reply === 'function' ? reply(msg) : reply;
        },
      },
      storage: { onChanged: { addListener: fn => { changed = fn; } } },
    },
  });
  env.self = env;
  function load(rel) {
    const filename = path.join(ROOT, rel);
    vm.runInContext(fs.readFileSync(filename, 'utf8'), env, { filename });
  }
  ['src/shared/namespace.js', 'src/shared/constants.js', 'src/shared/util.js',
    'src/shared/youtube.js', 'src/content/sites.js'].forEach(load);
  const { FCM } = env;
  const site = FCM.currentSite();
  site.hints = () => [];
  site.youtubeHints = () => [];
  Object.assign(FCM, {
    loadSettings: async () => setting,
    isGifErrand: () => false,
    resetChannelView() {},
    createOverlay({ channel, onCommand }) {
      const overlay = { channel, onCommand, destroyed: false,
        mount: async () => {},
        destroy() { this.destroyed = true; },
        applyStoredSettings(settings) { this.settings = settings; },
        toast() {},
      };
      overlays.push(overlay);
      return overlay;
    },
  });
  return {
    FCM, site, requests, overlays, ports, replies, timeouts, intervals,
    async start() { load('src/content/boot.js'); await settle(); },
    async go(pathname) { location.pathname = pathname; await navigate(); },
    async toggle(multistreamOnly) {
      setting = { multistreamOnly };
      changed({ [FCM.STORAGE_KEYS.settings]: { newValue: setting } }, 'local');
      await settle();
    },
    storageChanged: changes => changed(changes, 'local'),
    async tick(delay, timers = timeouts) {
      const entry = [...timers].find(([, timer]) => timer.delay === delay);
      assert.ok(entry, 'expected timer at ' + delay);
      if (timers === timeouts) timers.delete(entry[0]);
      await entry[1].fn();
    },
  };
}

async function workerChecks(loadPath) {
  const worker = bootWorker({ loadPath });
  try {
    const { FCM, chrome } = worker.sandbox;
    chrome.runtime.id = 'fixture';
    const sender = { id: 'fixture', url: 'https://www.twitch.tv/Streamer', tab: { id: 1 }, frameId: 0 };
    const request = (msg, from) => new Promise(resolve => {
      worker.listeners.message({ cmd: 'multistreamStatus', platform: 'twitch', channel: 'streamer', ...msg },
        from === undefined ? sender : from, resolve);
    });
    const probes = [];
    let hostResult = true, otherResult = true;
    FCM.platformApi.summary = async (platform, channel) => {
      probes.push([platform, channel]);
      const live = platform === 'twitch' ? hostResult : otherResult;
      if (live instanceof Error) throw live;
      return { platform, channel, exists: live !== null, live };
    };
    for (const invalid of [null, { ...sender, id: 'other' }, { ...sender, frameId: 2 },
      { ...sender, tab: {} }, { ...sender, tab: { id: -1 } }, ...[
        'bogus', 'http://twitch.tv/streamer', 'https://twitch.tv:9999/streamer',
        'https://u@twitch.tv/streamer', 'https://u:p@twitch.tv/streamer', 'https://twitch.tv/streamer/stories',
        'https://twitch.tv.evil.example/streamer', 'https://dashboard.kick.com/stream',
        'https://twitch.tv/directory',
      ].map(url => ({ ...sender, url }))]) {
      assert.equal((await request({}, invalid)).live, 0);
    }
    assert.equal((await request({ channel: 'other' })).live, 0);
    assert.deepEqual(probes, []);
    assert.equal(await FCM.resolveCounterpart({ platform: 'twitch', channel: '' }), null);
    const crossLink = { hints: ['https://kick.com/paired', null, 'x'.repeat(2049)] };
    for (const [platform, url] of [
      ['twitch', 'https://www.twitch.tv/streamer'],
      ['kick', 'https://kick.com/streamer'],
    ]) {
      const page = pageFixture(url);
      page.replies.multistreamStatus = msg => request(msg, { ...sender, url });
      await page.start();
      await page.tick(1500);
      assert.equal(page.overlays.length, 1, platform + ' shows the overlay on two live same-name channels without page links');
      if (platform === 'twitch') otherResult = false;
      else hostResult = false;
      await page.tick(page.FCM.LIVE_POLL_MS, page.intervals);
      assert.equal(page.overlays[0].destroyed, true, 'the other channel must still be live');
      hostResult = otherResult = true;
    }
    assert.deepEqual(probes.slice(0, 2), [['twitch', 'streamer'], ['kick', 'streamer']]);
    assert.equal((await request(crossLink)).live, 2);
    assert.deepEqual(probes.at(-1), ['kick', 'paired']);
    assert.equal(await FCM.links.get('twitch', 'streamer'), null, 'the visibility check is read-only');
    const kick = { ...sender, url: 'https://kick.com/POPOUT/Streamer/chat' };
    assert.equal((await request({ platform: 'kick', hints: ['https://twitch.tv/paired'] }, kick)).live, 2);
    assert.deepEqual(probes.at(-1), ['twitch', 'paired']);
    assert.equal((await request(crossLink, { ...sender, url: 'https://twitch.tv/popout/streamer/chat' })).live, 2);
    await FCM.links.set('twitch', 'streamer', { channel: 'streamer', match: 'same-name' });
    assert.equal((await request()).live, 2, 'a cached same-name account can qualify when both services are live');
    await FCM.links.set('twitch', 'streamer', { channel: 'oldcache' });
    assert.equal((await FCM.resolveCounterpart({ platform: 'twitch', channel: 'streamer' })).match, 'cache');
    assert.equal((await request()).live, 2, 'a fresh cached match is also used by the visibility check');
    assert.deepEqual(probes.at(-1), ['kick', 'oldcache']);
    delete worker.storage.local[FCM.STORAGE_KEYS.links]['twitch:streamer'].at;
    assert.equal((await request()).live, 2, 'an expired cache entry falls back to the same name');
    assert.deepEqual(probes.at(-1), ['kick', 'streamer']);
    await FCM.links.set('twitch', 'streamer', { none: true });
    assert.equal(await FCM.resolveCounterpart({ platform: 'twitch', channel: 'streamer' }), null);
    assert.equal((await request()).live, 2, 'the visibility check can recover from a cached miss');
    assert.equal((await FCM.links.get('twitch', 'streamer')).none, true, 'the visibility check leaves a cached miss untouched');
    await FCM.links.set('twitch', 'streamer', { channel: 'cached', match: 'page-link' });
    assert.equal((await request()).live, 2);
    assert.deepEqual(probes.at(-1), ['kick', 'cached']);
    await FCM.links.setManual('twitch', 'streamer', 'manual');
    assert.equal((await request(crossLink)).live, 2);
    assert.deepEqual(probes.at(-1), ['kick', 'manual']);
    hostResult = Error('Twitch unavailable');
    assert.equal((await request()).live, 1);
    otherResult = Error('Kick unavailable');
    assert.equal((await request()).live, 0);
    hostResult = true;
    assert.equal((await request()).live, 1);
    otherResult = null;
    assert.equal((await request()).live, 1, 'a saved channel missing from the platform does not count');
    await FCM.links.setManual('twitch', 'streamer', '');
    assert.equal((await request(crossLink)).live, 1, 'an explicit no-counterpart choice wins');
    assert.deepEqual(probes.at(-1), ['twitch', 'streamer']);
  } finally {
    worker.teardown();
  }
}

async function run() {
  await workerChecks('worker');
  await workerChecks('scripts');
  for (const host of ['https://www.twitch.tv', 'https://kick.com']) {
    const page = pageFixture(host + '/streamer');
    await page.start();
    assert.equal(page.overlays.length, 0, 'nothing mounts before confirmation');
    await page.tick(1500);
    assert.equal(page.overlays.length, 0, 'one live service has no overlay or launcher');
    assert.equal(page.ports.length, 0, 'one service opens no chat session');
    page.replies.multistreamStatus = { live: 2 };
    await page.tick(4000);
    await page.tick(page.FCM.LIVE_POLL_MS, page.intervals);
    assert.equal(page.overlays.length, 1, 'two services mount once');
    assert.equal(page.ports.length, 1);
    assert.equal(page.ports[0].sent[0].channel, 'streamer');
    page.overlays[0].onCommand({ cmd: 'join', platform: 'kick', channel: 'streamer' });
    page.overlays[0].onCommand({ cmd: 'leave', platform: 'kick' });
    page.overlays[0].onCommand({ cmd: 'authStatus' });
    assert.deepEqual(page.ports[0].sent.slice(-3).map(msg => msg.cmd), ['join', 'leave', 'authStatus']);
    await page.toggle(true);
    assert.equal(page.overlays[0].settings.multistreamOnly, true);
    page.replies.multistreamStatus = { live: 0 };
    await page.tick(page.FCM.LIVE_POLL_MS, page.intervals);
    assert.equal(page.overlays[0].destroyed, true, 'the overlay is removed when streams end');
    assert.equal(page.ports[0].disconnected, true);
    assert.equal(page.ports[0].sent.at(-1).channel, '');
    await page.toggle(false);
    assert.equal(page.overlays.length, 2, 'disabling the setting restores the overlay without reload');
    assert.equal([...page.intervals.values()].some(timer => timer.delay === page.FCM.LIVE_POLL_MS), false);
    await page.toggle(true);
    assert.equal(page.overlays[1].destroyed, true);
    await page.tick(1500);
    assert.equal(page.overlays.length, 2, 'enabling the setting while on one stream hides it');
  }

  const saved = pageFixture('https://kick.com/streamer');
  saved.replies.youtubeLinkGet = { ok: true, link: { channelUrl: YOUTUBE } };
  saved.site.youtubeHints = () => ['https://www.youtube.com/@unrelated'];
  saved.replies.youtubeSuggest = { error: 'permission' };
  await saved.start();
  await saved.tick(1500);
  assert.equal(saved.overlays.length, 0, 'withheld YouTube access leaves one service');
  assert.equal(saved.requests.at(-1).channelUrl, YOUTUBE, 'the saved channel takes priority');
  saved.replies.youtubeSuggest = { videoId: VIDEO };
  await saved.tick(4000);
  assert.equal(saved.overlays.length, 1, 'Kick and YouTube qualify');
  saved.replies.youtubeSuggest = { error: 'not-live' };
  await saved.tick(saved.FCM.LIVE_POLL_MS, saved.intervals);
  assert.equal(saved.overlays[0].destroyed, true, 'YouTube going offline removes the overlay');

  const linked = pageFixture('https://www.twitch.tv/streamer');
  linked.site.youtubeHints = () => ['https://www.youtube.com/playlist?list=abc',
    'https://www.youtube.com/watch?v=' + VIDEO, 'https://www.youtube.com/@other',
    YOUTUBE + '/live', YOUTUBE, 'https://www.youtube.com/@third', 'https://www.youtube.com/@ignored'];
  linked.replies.youtubeSuggest = ({ channelUrl }) => channelUrl === YOUTUBE ? { videoId: VIDEO } : undefined;
  await linked.start();
  await linked.tick(1500);
  assert.equal(linked.overlays.length, 1, 'Twitch and linked YouTube qualify');
  assert.deepEqual(linked.requests.filter(msg => msg.cmd === 'youtubeSuggest').map(msg => msg.channelUrl),
    ['https://www.youtube.com/@other', YOUTUBE]);

  const stale = pageFixture('https://kick.com/streamer');
  let finish;
  stale.replies.multistreamStatus = () => new Promise(resolve => { finish = resolve; });
  await stale.start();
  const pending = stale.tick(1500);
  await stale.tick(4000);
  assert.equal(stale.requests.length, 1, 'overlapping scans share one check');
  await stale.go('/different');
  finish({ live: 2 });
  await pending;
  assert.equal(stale.overlays.length, 0, 'a late answer cannot mount on the next channel');
  stale.replies.multistreamStatus = () => { throw Error('worker reloaded'); };
  await stale.tick(1500);
  assert.equal(stale.overlays.length, 0, 'a failed worker request does not show the overlay');
  stale.replies.multistreamStatus = { live: 1 };
  stale.replies.youtubeLinkGet = { ok: false };
  await stale.tick(4000);
  assert.equal(stale.overlays.length, 0, 'an unavailable link lookup does not confirm YouTube');
  await stale.go('/browse');
  assert.equal(stale.timeouts.size, 0);
  stale.storageChanged({ otherKey: { newValue: true } });
  assert.equal(stale.timeouts.size, 0);

  const youtubePending = pageFixture('https://www.twitch.tv/streamer');
  youtubePending.site.youtubeHints = () => [YOUTUBE];
  let finishYoutube;
  youtubePending.replies.youtubeSuggest = () => new Promise(resolve => { finishYoutube = resolve; });
  await youtubePending.start();
  const findingYoutube = youtubePending.tick(1500);
  await settle();
  await youtubePending.go('/directory');
  finishYoutube({ videoId: VIDEO });
  await findingYoutube;
  assert.equal(youtubePending.overlays.length, 0, 'late YouTube results are discarded');

  const mounting = pageFixture('https://www.twitch.tv/streamer');
  const createOverlay = mounting.FCM.createOverlay;
  let finishMount;
  mounting.FCM.createOverlay = options => Object.assign(createOverlay(options), {
    mount: () => new Promise(resolve => { finishMount = resolve; }),
  });
  mounting.replies.multistreamStatus = { live: 2 };
  await mounting.start();
  const mountingOverlay = mounting.tick(1500);
  await settle();
  await mounting.go('/directory');
  finishMount();
  await mountingOverlay;
  assert.equal(mounting.overlays[0].destroyed, true);
  assert.equal(mounting.ports.length, 0, 'an interrupted mount opens no chat session');

  const reading = pageFixture('https://kick.com/streamer');
  const finishReads = [];
  reading.FCM.loadSettings = () => new Promise(resolve => finishReads.push(resolve));
  await reading.start();
  const newPage = reading.go('/different');
  finishReads[0]({ multistreamOnly: false });
  await settle();
  assert.equal(reading.overlays.length, 0, 'a superseded settings read cannot mount the old channel');
  finishReads[1]({ multistreamOnly: true });
  await newPage;

  const dashboard = pageFixture('https://dashboard.kick.com/stream');
  await dashboard.start();
  assert.equal(dashboard.overlays.length, 0, 'the dashboard does not identify a public channel');
  assert.equal(dashboard.timeouts.size, 0);
  await dashboard.toggle(false);
  assert.equal(dashboard.overlays.length, 1, 'dashboard remains supported with the setting off');

  const overlay = fs.readFileSync(path.join(ROOT, 'src/content/overlay.js'), 'utf8');
  assert.match(overlay, /<label for="fcm-multistream-only">Show only when the streamer is live on multiple platforms/);
  assert.match(overlay, /<input id="fcm-multistream-only" type="checkbox" data-set="multistreamOnly">/);
  console.log('Multistream discovery and overlay lifecycle tests passed.');
}

module.exports = run;
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
