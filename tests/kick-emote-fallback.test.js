const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const primary = 'https://kick.com/emotes/host';
const secondary = 'https://kick.com/api/v2/channels/host/emotes';
const standing = 'https://kick.com/api/v2/channels/host/me';
const shared = [{ id: 1, slug: 'host', emotes: [
  { id: 11, name: 'Paid', subscribers_only: true }, { id: 12, name: 'Free' },
] }];
const personal = [...shared,
  { id: 2, slug: 'elsewhere', emotes: [{ id: 21, name: 'Away', subscribers_only: true }] },
  { id: 'collectibles', emotes: [{ id: 22, name: 'Collected' }] },
];
const ok = payload => ({ ok: true, json: async () => payload });
const refused = { ok: false };
const settle = () => new Promise(resolve => setImmediate(resolve));

// Run the actual page script with a controllable Kick session and navigation.
async function load(responses, signed = true, native = [], host = 'kick') {
  const F = require('./emote-availability.test').fixture();
  const calls = [], received = [], commands = [];
  const page = { channel: 'host', cookie: signed ? 'session_token=fixture' : '' };
  const port = {
    onMessage: { addListener(fn) { page.message = fn; } },
    onDisconnect: { addListener(fn) { page.disconnect = fn; } },
    postMessage(command) { commands.push(command); }, disconnect() {},
  };
  Object.assign(F, {
    currentSite: () => ({ id: host, channelFromUrl: () => page.channel, nativeEmoteSets: () => page.native || native }),
    isGifErrand: () => false, loadSettings: async () => F.DEFAULT_SETTINGS,
    createOverlay: options => ({ mount: async () => { page.open = options.beforeEmotePicker; },
      setStatus() {}, destroy() {}, sys() {},
      setEmotes(...args) { received.push(args); } }),
  });
  const sandbox = vm.createContext({
    FCM: F, document: page, location: { pathname: '/host', search: '', hash: '' },
    window: { addEventListener(type, fn) { page[type] = fn; } },
    chrome: { runtime: { connect: () => port }, storage: { onChanged: { addListener() {} } } },
    setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    async fetch(url, init) {
      const response = responses[calls.length];
      calls.push({ url, init });
      return typeof response === 'function' ? response(page) : response;
    },
  });
  sandbox.self = sandbox;
  const filename = path.resolve(__dirname, '../src/content/boot.js');
  vm.runInContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
  await settle();
  page.message({ type: 'needKickEmotes', channel: 'host', loaded: signed ? 1 : 0 });
  await settle();
  for (const { init } of calls) {
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'include');
  }
  return { page, calls, received, cached: commands.filter(command => command.cmd === 'cacheKickEmotes') };
}

async function run() {
  const linked = await load([], true, personal, 'twitch');
  linked.page.open();
  assert.equal(linked.calls.length, 0, 'other sites cannot run the page-session errand');
  assert.equal(linked.received.length, 0);
  const subscriber = ok({ is_subscribed: true });
  const offline = () => { throw Error('fixture network'); };
  for (const first of [refused, ok([]), offline]) {
    const { calls, received, cached } = await load([first, ok(personal), subscriber]);
    assert.deepEqual(calls.map(call => call.url), [primary, secondary, standing]);
    assert.ok(calls.every(call => call.init.headers.Authorization === 'Bearer fixture'));
    assert.equal(received.length, 1);
    const [platform, kind, store, replace] = received[0];
    assert.deepEqual([platform, kind, replace], ['kick', 'native', true]);
    assert.equal(store.Paid.selectable, true);
    assert.equal(store.Away.owner, 'elsewhere');
    assert.equal(store.Away.selectable, true);
    assert.equal(store.Collected.collectible, true);
    assert.equal(store.Collected.selectable, true);
    assert.equal(cached.length, 1);
  }

  const success = await load([ok(personal), refused]);
  assert.deepEqual(success.calls.map(call => call.url), [primary, standing]);
  assert.equal(success.received[0][2].Paid.selectable, false);
  assert.equal(success.received[0][2].Away.selectable, true);
  const unavailable = await load([refused, ok(personal), offline]);
  assert.equal(unavailable.received[0][2].Paid.selectable, false);
  assert.equal(unavailable.received[0][2].Away.selectable, true);

  const fallback = await load([refused, refused, ok(shared)]);
  assert.deepEqual(fallback.calls.map(call => call.url), [primary, secondary, primary]);
  assert.deepEqual(fallback.calls.map(call => !!call.init.headers.Authorization), [true, true, false]);
  assert.equal(fallback.received[0][2].Paid.selectable, false);
  assert.equal(fallback.received[0][2].Free.selectable, true);
  const anonymous = await load([ok(shared)], false);
  assert.deepEqual(anonymous.calls.map(call => call.url), [primary]);
  assert.equal(anonymous.calls[0].init.headers.Authorization, undefined);

  // A successful response containing just the current room and collectibles
  // can still be missing all of the viewer's other channel sets.
  const extra = { slug: 'later', emotes: [{ id: 31, name: 'Later' }] };
  const partial = await load([ok([...shared, personal[2]]), ok([extra, {
    slug: 'host', emotes: [{ id: 12, name: 'Paid' }, { id: 50, name: 'OnlyOnSecond' }],
  }]), refused]);
  assert.deepEqual(partial.calls.map(call => call.url), [primary, secondary, standing]);
  const merged = partial.received[0][2];
  assert.equal(merged.Later.owner, 'later');
  assert.equal(merged.Later.selectable, true);
  assert.equal(merged.Collected.selectable, true);
  assert.equal(merged.Paid.selectable, false, 'the alternate cannot unlock the watched channel');
  assert.equal(merged.OnlyOnSecond, undefined, 'a supplemental response adds personal sets only');
  const incomplete = await load([ok(shared), refused, subscriber]);
  assert.equal(incomplete.received[0][2].Paid.selectable, true, 'keep a valid first list if the second route fails');

  const enriched = await load([ok(personal), refused], true, [extra,
    { slug: 'another', emotes: [{ id: 22, name: 'Away' }, { id: 11, name: 'Paid' }] },
    { id: 'Collectibles', emotes: [{ id: 34, name: 'Bonus' }] },
  ]);
  const initial = enriched.received[0][2];
  assert.equal(initial.Later.selectable, true);
  assert.equal(initial.Bonus.collectible, true);
  assert.equal(initial.Away.owner, 'elsewhere', 'the primary account list wins a duplicate');
  assert.equal(initial.Paid.selectable, false, 'a disabled code is never promoted from stale controls');
  assert.deepEqual(Object.keys(enriched.cached[0].store).sort(), ['Free', 'Paid'], 'personal data stays in the tab');
  enriched.page.native = [{ slug: 'third', emotes: [{ id: 92, name: 'NewCode' }] }];
  enriched.page.open();
  const refreshed = enriched.received.at(-1)[2];
  assert.equal(refreshed.Later, undefined, 'reopening removes retired native supplements');
  assert.equal(refreshed.Away.selectable, true);
  assert.equal(refreshed.NewCode.owner, 'third', 'a native group mounted after the fetch is picked up at open');
  assert.equal(enriched.calls.length, 2, 'opening the picker uses the mounted panel without a new request');
  enriched.page.channel = 'next';
  enriched.page.open();
  assert.equal(enriched.received.length, 2, 'old channel markup is ignored before navigation finishes');
  enriched.page.channel = 'host';
  enriched.page.message({ type: 'status', platform: 'kick', state: 'idle' });
  enriched.page.open();
  assert.equal(enriched.received.length, 2, 'leaving a chat clears its supplemental reader');

  const many = Array.from({ length: 250 }, (_, n) => ({
    slug: 'room' + n, emotes: [{ id: 1000 + n, name: 'From' + n }],
  }));
  const large = await load([ok(personal), subscriber], true, many);
  assert.ok(many.every((g, i) => large.received[0][2]['From' + i]?.owner === g.slug),
    'a large set of enabled other channels is not capped at the first groups');
  const old = await load([ok(personal), subscriber]);
  old.page.message({ type: 'needKickEmotes', channel: 'previous', loaded: 1 });
  old.page.message({ type: 'needKickEmotes', channel: '', loaded: 0 });
  assert.equal(old.calls.length, 2, 'a delayed fetch for a departed room never starts');
  Object.defineProperty(old.page, 'cookie', { get() { throw Error('no access'); } });
  old.page.open();
  await settle();
  assert.deepEqual(Object.keys(old.received.at(-1)[2]), [], 'losing cookie access clears prior personal data');
  assert.equal(old.calls.length, 2, 'no request with blocked cookie access');

  const switched = await load([ok(personal), subscriber, ok(shared)], true, [extra]);
  switched.page.cookie = '';
  switched.page.open();
  assert.deepEqual(Object.keys(switched.received.at(-1)[2]), [], 'logout revokes the previous account immediately');
  await settle();
  assert.equal(switched.received.at(-1)[2].Later, undefined);
  assert.equal(switched.received.at(-1)[2].Paid.selectable, false);
  assert.equal(switched.calls.at(-1).init.headers.Authorization, undefined);
  const otherAccount = await load([ok(personal), subscriber, ok(personal), subscriber], true, [extra]);
  otherAccount.page.cookie = 'session_token=changed';
  otherAccount.page.open();
  await settle();
  assert.equal(otherAccount.received.at(-1)[2].Later, undefined, 'an old panel cannot regrant access after a session change');
  const late = await load([ok(shared), ok(personal), subscriber], false);
  late.page.cookie = 'session_token=next';
  late.page.open();
  await settle();
  assert.equal(late.received.at(-1)[2].Away.selectable, true, 'a later sign-in reloads the account list');
  late.page.disconnect();
  late.page.open();
  assert.equal(late.received.length, 3, 'disconnected tabs cannot revive personal sets');
  for (const responses of [
    [page => { page.cookie = ''; return refused; }],
    [page => {
      Object.defineProperty(page, 'cookie', { get() { throw Error('cookie access blocked'); } });
      return refused;
    }],
    [page => { page.channel = 'next'; return refused; }],
    [page => { page.disconnect(); return refused; }],
    [refused, page => { page.cookie = 'session_token=other'; return ok(personal); }],
    [refused, ok(personal), page => { page.cookie = ''; return subscriber; }],
    [refused, ok(personal), page => { page.channel = 'next'; page.popstate(); return subscriber; }],
  ]) {
    const stale = await load(responses);
    assert.equal(stale.calls.length, responses.length, 'no retry or standing lookup for a departed session');
    assert.equal(stale.received.length, 0, 'no stale selection reaches the picker');
    assert.equal(stale.cached.length, 0, 'no stale result is sent to the worker');
  }
}

module.exports = { run };
