const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { bootWorker } = require('./background');
const ROOT = path.resolve(__dirname, '..');
const plain = value => JSON.parse(JSON.stringify(value));

function fixture() {
  const context = vm.createContext({ console, URL, setTimeout, clearTimeout });
  context.self = context;
  for (const file of ['src/shared/namespace.js', 'src/shared/constants.js', 'src/shared/util.js',
    'src/shared/emote-parsers.js', 'src/content/render.js', 'src/content/compose.js', 'src/background/emotes.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: path.join(ROOT, file) });
  }
  return context.FCM;
}

function composerFixture(withGifs = false, host = {}) {
  const F = fixture(), nodes = [], timers = [];
  function element() {
    const classes = new Set(['fcm-hidden']), events = {}, queries = new Map();
    const node = { style: {}, children: [], value: '', selectionStart: 0, selectionEnd: 0, clientHeight: 500,
      classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
      addEventListener(type, fn) { events[type] = fn; }, focus() {},
      setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
      appendChild(child) { this.children.push(child); },
      querySelector(selector) { if (!queries.has(selector)) queries.set(selector, element()); return queries.get(selector); },
      insertAdjacentHTML(_position, html) { this.innerHTML = (this.innerHTML || '') + html; this.lastElementChild = element();
        this.lastElementChild.previousElementSibling = { textContent: html.replace(/<[^>]*>/g, '') }; },
      fire(type, target = node, key) { events[type]?.({ target, key, preventDefault() {}, stopPropagation() {} }); },
    };
    nodes.push(node); return node;
  }
  const document = { createElement: element, addEventListener() {} };
  const sandbox = vm.createContext({ FCM: F, document, window: {}, console, setTimeout: fn => timers.push(fn),
    clearTimeout(id) { if (id) timers[id - 1] = null; } });
  sandbox.self = sandbox;
  const file = path.join(ROOT, 'src/content/compose.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  const panel = element(), inputEl = element(), feedEl = element();
  const gifBtn = withGifs ? element() : null;
  const messages = [];
  const api = F.createCompose({ ...host, panel, inputEl, feedEl, gifBtn, toast: text => messages.push(text) });
  return { F, api, panel, inputEl, popup: panel.children[0], gifBtn, messages, timers };
}

async function pageFixture(options = {}) {
  const received = [], commands = [], calls = [], timers = [];
  let handler;
  const port = { postMessage: command => commands.push(command), disconnect() {},
    onMessage: { addListener: fn => { handler = fn; } }, onDisconnect: { addListener() {} } };
  const F = fixture();
  const location = { pathname: '/host', search: '', hash: '', href: 'https://kick.com/host' };
  const sandbox = vm.createContext({ FCM: F, location, console, URL,
    document: { cookie: options.token === false ? '' : 'session_token=fixture', querySelectorAll: () => [], querySelector: () => null },
    window: { name: '', addEventListener() {} },
    chrome: { runtime: { connect: () => port }, storage: { onChanged: { addListener() {} } } },
    setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/me')) {
        if (options.error === 'network') throw Error('fixture network');
        if (options.error === 'json') return { ok: true, json: async () => { throw Error('fixture json'); } };
        return { ok: options.error !== 'http', json: async () => ({ is_subscribed: options.subscribed !== false }) };
      }
      if (options.emoteError) throw Error('fixture emote network');
      return { ok: true, json: async () => options.empty ? [] : [{ id: 1, slug: 'host', emotes: [
        { id: 11, name: 'Paid', subscribers_only: true }, { id: 12, name: 'Free' },
      ] }] };
    } });
  sandbox.self = sandbox;
  Object.assign(F, { currentSite: () => ({ id: options.platform || 'kick', channelFromUrl: () => 'host', hints: () => [] }),
    isGifErrand: () => false, createOverlay: () => ({ mount: async () => {}, sys() {}, setAccounts() {},
      setEmotes(...args) { received.push(args); }, destroy() {} }), loadSettings: async () => ({ ...F.DEFAULT_SETTINGS, watchWhenLive: false }),
  });
  const file = path.join(ROOT, 'src/content/boot.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  for (let i = 0; i < 30; i++) await Promise.resolve();
  return { F, received, calls, commands, handler, location };
}

async function run() {
  require('./emote-availability-coverage').selfTest();
  require('./kick-native-catalog.test').run();
  await require('./kick-emote-fallback.test').run();
  let openings = 0;
  const lateGroup = composerFixture(false, { hostPlatform: 'kick', beforeEmotePicker() {
    openings++;
    lateGroup.F.setEmotes('kick', 'native', { Extra: { url: 'late', owner: 'Different' } });
  } });
  lateGroup.api.toggleEmotePicker();
  assert.ok(lateGroup.api.isPopupOpen(), 'late channel sets are read before deciding whether the list is empty');
  assert.equal(openings, 1);
  lateGroup.api.toggleEmotePicker();
  assert.equal(openings, 1, 'closing does not rescan the menu');
  const F = fixture();
  F.setEmotes('twitch', 'native', { Expired: { url: 'old', selectable: true }, Kept: { url: 'kept', selectable: true } }, true);
  F.view.settings.favouriteEmotes = ['Expired', 'Kept'];
  assert.equal(F.allEmoteEntries().length, 2);
  F.setEmotes('twitch', 'native', { Kept: { url: 'kept', selectable: true } }, true);
  assert.deepEqual(plain(F.allEmoteEntries().map(item => item.name)), ['Kept'], 'fresh lists revoke missing emotes');
  assert.equal(F.findEmote('Expired').url, 'old', 'old chat retains its image');
  assert.deepEqual(plain(F.view.settings.favouriteEmotes), ['Expired', 'Kept'], 'saved favorites are preserved');
  assert.equal(F.pickerSections(F.allEmoteEntries(), F.view.settings.favouriteEmotes)[0].entries.length, 1);
  F.setEmotes('twitch', 'native', { Expired: { url: 'old', selectable: true } }, true);
  assert.deepEqual(plain(F.allEmoteEntries().map(item => item.name)), ['Expired'], 'renewed access restores favorites');
  F.setEmotes('kick', 'native', { Expired: { url: 'kick', selectable: false }, Seen: { url: 'seen', learned: true } });
  assert.equal(F.allEmoteEntries().some(item => item.name === 'Seen'), false, 'another viewer cannot grant access');
  F.setEmotes('twitch', 'native', { Expired: { url: 'old', selectable: false } }, true);
  F.setEmotes('kick', 'thirdparty', { Expired: { url: 'thirdparty' } });
  assert.equal(F.allEmoteEntries().find(item => item.name === 'Expired').url, 'thirdparty', 'available same-name alternatives survive');
  const version = F.view.emoteVersion;
  F.setEmotes('twitch', 'native', {}, true);
  assert.equal(F.view.emoteVersion, version, 'repeated revoked snapshot does not rebuild the index');
  F.setEmotes('unknown', 'native', {}, true);
  F.setEmotes('twitch', 'native', null, true);

  for (const hostPlatform of ['twitch', 'kick']) {
    const view = composerFixture(false, { hostPlatform, hostChannel: 'room' });
    const { F: catalog, api, popup } = view;
    catalog.view.settings.favouriteEmotes = ['Locked', 'Star', 'Seen'];
    catalog.setEmotes('twitch', 'native', {
      Star: { url: 'star', source: 'Twitch Global' },
      Shared: { url: 'first', source: 'Twitch Global' },
      Unlock: { url: 'hype', source: 'Twitch Hype Train' },
      Zulu: { url: 'z', source: 'Twitch Follow', owner: 'Zulu' },
      Locked: { url: 'private', source: 'Twitch Sub', selectable: false },
    });
    catalog.setEmotes('kick', 'native', {
      Shared: { url: 'second', source: 'Kick Channel', owner: 'Room', channel: true },
      Collect: { url: 'collect', source: 'Kick Collectibles', collectible: true },
      First: { url: 'first', source: 'Kick Channel', owner: 'alpha' },
      Seen: { url: 'chat', learned: true },
    });
    catalog.setEmotes(hostPlatform, 'native', {
      Here: { url: 'this', owner: 'Room', channel: true },
    });
    catalog.setEmotes(hostPlatform, 'thirdparty', {
      Face: { url: 'face', source: 'FFZ Global' },
      Seven: { url: 'seven', source: '7TV', owner: 'Room', channel: true },
      Better: { url: 'better', source: 'BTTV' },
      SevenGlobal: { url: 'global', source: '7TV Global' },
    });
    const shared = catalog.allEmoteEntries().find(item => item.name === 'Shared');
    assert.equal(shared.owner, '', 'a different platform cannot reassign a global to its channel');
    assert.equal(shared.channel, false);
    const index = catalog.allEmoteEntries(hostPlatform);
    assert.equal(catalog.allEmoteEntries(hostPlatform), index, 'the same host and version reuse the index');
    assert.deepEqual(Array.from(index.filter(item => item.name === 'Shared'), item => item.platform), [hostPlatform]);
    assert.equal(catalog.allEmoteEntries().find(item => item.name === 'Shared').url, 'first',
      'the default order survives switching hosts at the same version');
    const headings = () => Array.from(popup.querySelector('.fcm-ac-results').innerHTML
      .matchAll(/class="fcm-ac-header">(.+?)<\/div>/g), match => match[1]);
    api.toggleEmotePicker();
    const room = 'Room <em>· this channel</em>';
    const current = room + (hostPlatform === 'kick' ? ' (3)' : ' (2)');
    const expected = ['★ Favourites (1)', 'Kick Collectibles (1)', current, 'alpha (1)', 'Zulu (1)',
      '7TV Global (1)', 'BTTV (1)', 'FFZ Global (1)'];
    if (hostPlatform === 'twitch') expected.push('Twitch Global (1)');
    expected.push('Twitch Hype Train (1)');
    assert.deepEqual(headings(), expected, hostPlatform + ' shows all provider groups, omits locked and learned favourites');
    const jump = popup.querySelector('.fcm-ac-jump');
    assert.equal(jump.hidden, false, 'multiple sections have a jump menu');
    assert.equal(jump.children.at(-1).textContent, 'Twitch Hype Train (1)');
    assert.equal(jump.disabled, false, 'the menu becomes available after filling');
    // The v1.23.19 heading can already be pinned behind the search row.
    // Its grid still has the true position when jumping back up.
    const bar = popup.querySelector('.fcm-ac-search');
    bar.offsetHeight = 65;
    popup.querySelectorAll = () => [65, 400].map(top => ({
      offsetHeight: 20, nextElementSibling: { offsetTop: top + 20 },
    }));
    jump.selectedIndex = 2;
    jump.fire('change');
    assert.equal(popup.scrollTop, 335, 'jump down leaves room for the search controls');
    jump.selectedIndex = 1;
    jump.fire('change');
    assert.equal(popup.scrollTop, 0, 'jump back to a pinned heading');
    jump.fire('blur');
    assert.equal(jump.selectedIndex, 0, 'leaving the jump menu restores the placeholder');
    popup.scrollTop = 300;
    api.closeAll();
    api.toggleEmotePicker();
    assert.equal(popup.scrollTop, 0, 'the picker reopens at the first group');
    const query = popup.querySelector('.fcm-ac-input');
    query.value = 'rOoM';
    query.fire('input');
    view.timers.at(-1)();
    assert.deepEqual(headings(), [current], 'channel search returns native and third-party emotes together');
    query.value = 'ALPh';
    query.fire('input');
    view.timers.at(-1)();
    assert.deepEqual(headings(), ['alpha (1)'], 'partial owner names find a channel without knowing its codes');
    query.value = 'Here';
    query.fire('input');
    view.timers.at(-1)();
    api.refreshEmotes();
    assert.deepEqual(headings(), [room + ' (1)'], 'the open picker keeps the query and current-channel marker');
    assert.equal(jump.hidden, true, 'one section needs no jump menu');
    query.value = '';
    query.fire('input');
    assert.equal(jump.hidden, false, 'clearing the query restores navigation');
    assert.deepEqual(headings(), expected, 'clearing search restores all sections immediately');
    query.value = 'absent';
    query.fire('input');
    query.fire('keydown', query, 'Escape');
    api.toggleEmotePicker();
    view.timers.at(-1)?.();
    assert.deepEqual(headings(), expected, 'a stale filter cannot hide channels after reopening');
    const lookup = popup.querySelector.bind(popup);
    popup.querySelector = selector => selector === '.fcm-ac-results' ? null : lookup(selector);
    assert.doesNotThrow(() => api.refreshEmotes(), 'a refresh tolerates a detached results pane');
    popup.querySelector = lookup;
    query.value = 'other';
    query.fire('input');
    view.inputEl.value = ':He';
    view.inputEl.selectionStart = 3;
    api.updateAutocomplete();
    assert.equal(view.timers.at(-1), null, 'switching to typed suggestions cancels the picker search');
  }

  const unnamed = composerFixture(false, { hostPlatform: 'twitch', hostChannel: 'Home' });
  unnamed.F.setEmotes('twitch', 'thirdparty', { Local: { url: 'local', source: '7TV', channel: true } });
  unnamed.F.setEmotes('kick', 'native', { Linked: { url: 'linked', channel: true } });
  unnamed.api.toggleEmotePicker();
  const channelQuery = unnamed.popup.querySelector('.fcm-ac-input');
  channelQuery.value = 'home';
  channelQuery.fire('input');
  unnamed.timers.at(-1)();
  const localGrid = unnamed.popup.querySelector('.fcm-ac-results');
  assert.match(localGrid.innerHTML, /7TV <em>· this channel<\/em> \(1\)/);
  assert.match(localGrid.lastElementChild.innerHTML, /alt="Local"/, 'only the watched channel inherits its name');
  const linked = composerFixture(false, { hostPlatform: 'kick' });
  linked.F.setEmotes('twitch', 'thirdparty', { Wave: { url: 'linked', source: '7TV' } });
  linked.F.setEmotes('kick', 'native', { Wave: { url: 'personal', owner: 'Alpha' } }, true);
  const pickFirst = () => linked.popup.fire('mousedown', {
    closest: selector => selector === '[data-index]' ? { dataset: { index: '0' } } : null,
  });
  linked.api.toggleEmotePicker();
  const results = linked.popup.querySelector('.fcm-ac-results');
  assert.match(results.innerHTML, /Alpha \(1\)/, 'a linked provider cannot hide a Kick channel');
  linked.F.setEmotes('kick', 'native', { Wave: { url: 'renewed', owner: 'Bravo' } }, true);
  linked.api.refreshEmotes();
  assert.match(results.innerHTML, /Bravo \(1\)/, 'refresh uses the new host owner');
  assert.match(results.lastElementChild.innerHTML, /src="renewed"/, 'refresh uses the new host image');
  pickFirst();
  assert.equal(linked.inputEl.value, 'Wave ', 'the host selection passes stale-image validation');
  linked.inputEl.value = ':Wa';
  linked.inputEl.selectionStart = 3;
  linked.api.updateAutocomplete();
  assert.match(linked.popup.innerHTML, /src="renewed"/, 'typed suggestions use the host record too');
  linked.F.setEmotes('kick', 'native', {}, true);
  pickFirst();
  assert.equal(linked.inputEl.value, ':Wa', 'an available linked code cannot validate a revoked host image');
  linked.api.updateAutocomplete();
  assert.match(linked.popup.innerHTML, /src="linked"/, 'a locked host record falls back to the usable linked code');

  const sparse = fixture();
  sparse.setEmotes('twitch', 'native', { Wave: { url: 'twitch' } });
  delete sparse.view.emotes.kick;
  delete sparse.view.emotes.twitch.thirdparty;
  assert.deepEqual(Array.from(sparse.allEmoteEntries('kick'), item => item.url), ['twitch'],
    'missing host and provider stores leave the available linked names accessible');

  const gifs = composerFixture(true);
  gifs.api.toggleEmotePicker();
  assert.equal(gifs.api.isPopupOpen(), false, 'a hidden GIF entry does not open an empty picker');
  assert.match(gifs.messages[0], /No emotes loaded/);
  gifs.gifBtn.classList.remove('fcm-hidden');
  gifs.api.toggleEmotePicker();
  assert.ok(gifs.api.isPopupOpen(), 'GIFs stay accessible while emotes are loading');
  assert.equal(gifs.popup.querySelector('.fcm-ac-search').children[0], gifs.gifBtn);
  assert.match(gifs.popup.querySelector('.fcm-ac-results').innerHTML, /No emotes loaded/);
  gifs.api.toggleEmotePicker();
  assert.equal(gifs.api.isPopupOpen(), false);
  gifs.F.setEmotes('kick', 'native', { Wave: { url: 'wave', selectable: true } });
  gifs.api.toggleEmotePicker();
  assert.equal(gifs.popup.querySelector('.fcm-ac-search').children.at(-1), gifs.gifBtn, 'reuses the wired button');
  const search = gifs.popup.querySelector('.fcm-ac-input');
  search.value = 'absent';
  search.fire('input');
  gifs.timers.at(-1)();
  assert.match(gifs.popup.querySelector('.fcm-ac-results').innerHTML, /No emotes match "absent"/);
  search.fire('keydown', search, 'a');
  assert.ok(gifs.api.isPopupOpen());
  search.fire('keydown', search, 'Escape');
  assert.equal(gifs.api.isPopupOpen(), false, 'the shared picker still closes with Escape');

  const compose = composerFixture();
  compose.api.toggleEmotePicker();
  assert.equal(compose.api.isPopupOpen(), false);
  compose.api.refreshEmotes();
  compose.F.setEmotes('twitch', 'native', { Paid: { url: 'paid', selectable: true } }, true);
  compose.api.toggleEmotePicker();
  assert.equal(compose.api.isPopupOpen(), true);
  compose.F.setEmotes('twitch', 'native', {}, true);
  compose.popup.fire('mousedown', { closest: selector => selector === '[data-index]' ? { dataset: { index: '0' } } : null });
  assert.equal(compose.inputEl.value, '', 'stale picker cells cannot insert revoked emotes');
  assert.equal(compose.api.isPopupOpen(), false);
  compose.F.setEmotes('twitch', 'native', { Paid: { url: 'paid', selectable: true } }, true);
  compose.api.toggleEmotePicker();
  compose.api.refreshEmotes();
  compose.F.setEmotes('twitch', 'native', {}, true);
  compose.api.refreshEmotes();
  assert.match(compose.popup.querySelector('.fcm-ac-results').innerHTML, /No emotes loaded/);
  compose.api.closeAll();
  compose.F.setEmotes('twitch', 'native', { Paid: { url: 'paid', selectable: true } }, true);
  compose.inputEl.value = ':Pa'; compose.inputEl.selectionStart = 3;
  compose.api.updateAutocomplete();
  assert.equal(compose.api.isPopupOpen(), true);
  compose.F.setEmotes('twitch', 'native', {}, true);
  compose.api.refreshEmotes();
  assert.equal(compose.api.isPopupOpen(), false, 'typed suggestions refresh too');

  let user = [{ id: 'mine', name: 'Mine' }], sets = [{ id: 'expired', name: 'Expired' }];
  F.getJson = async url => {
    if (url.includes('/chat/emotes/global')) return { data: [{ id: 'global', name: 'Global' }] };
    if (url.includes('/chat/emotes/user')) return { data: user };
    if (url.includes('/chat/emotes/set')) return { data: sets };
    if (url.includes('/chat/emotes?')) return { data: [{ id: 'chan', name: 'ChannelSub', emote_type: 'subscriptions' }] };
    return { data: [] };
  };
  const opts = { clientId: 'fixture', token: 'fixture', userId: 'viewer', broadcasterId: 'host', setIds: ['old'] };
  let store = await F.emoteLoader.twitchNative(opts);
  assert.equal(store.Mine.selectable, true);
  assert.equal(store.Global.selectable, true);
  assert.equal(store.ChannelSub.selectable, false, 'the channel catalog is not entitlement');
  assert.equal(store.Expired.selectable, false, 'fresh complete user list overrides stale IRC sets');
  user = null;
  store = await F.emoteLoader.twitchNative(opts);
  assert.equal(store.Expired.selectable, true, 'current IRC sets still work if user endpoint is refused');
  assert.equal(store.ChannelSub.selectable, false);
  store = await F.emoteLoader.twitchNative({ clientId: 'fixture', broadcasterId: 'host' });
  assert.equal(store.ChannelSub.selectable, false, 'signed-out catalogs do not grant subscriber access');
  user = [null, { name: 'NoId' }, { id: 'NoName' }, { id: 'owned', name: 'Owned', owner_id: '123' }];
  store = await F.emoteLoader.twitchNative(opts);
  assert.equal(store.Owned.selectable, true, 'valid owner records still load alongside malformed entries');
  assert.equal(store.NoId, undefined);

  // Account rewards can be absent from the public channel list. A failed
  // owner lookup must not move this broadcaster's unlocks out of the room.
  user = [
    { id: 'reward', name: 'RoomReward', owner_id: '123', emote_type: 'rewards' },
    { id: 'bits', name: 'OtherBits', owner_id: '456', emote_type: 'bitstier' },
  ];
  store = await F.emoteLoader.twitchNative({ ...opts, broadcasterId: 123 });
  assert.equal(store.RoomReward.channel, true);
  assert.equal(store.OtherBits.channel, undefined);
  assert.equal(store.ChannelSub.selectable, false);
  const roomCatalog = fixture();
  roomCatalog.setEmotes('twitch', 'native', store);
  const roomSections = roomCatalog.pickerSections(roomCatalog.allEmoteEntries('twitch'), [], 'twitch', 'room');
  assert.deepEqual(plain(roomSections.map(section => [section.title, section.entries.map(e => e.item.name)])), [
    ['Twitch Rewards <em>· this channel</em>', ['RoomReward']], ['Twitch Bits', ['OtherBits']], ['Twitch Global', ['Global']],
  ], 'the broadcaster ID identifies current rewards without granting access to locked subscriptions');

  const kick = F.parseKickEmotePayload([
    { id: 1, slug: 'host', emotes: [{ id: 1, name: 'Paid', subscribers_only: true }, { id: 2, name: 'Free' }] },
    { id: 2, slug: 'other', emotes: [{ id: 3, name: 'OtherPaid', subscribers_only: true }] },
  ], 'host');
  F.applyKickEmoteAccess(kick, null);
  assert.equal(kick.Paid.selectable, false);
  assert.equal(kick.Free.selectable, true);
  assert.equal(kick.OtherPaid.selectable, true, 'personal set inclusion confirms the other channel entitlement');
  F.applyKickEmoteAccess(kick, { is_subscribed: true });
  assert.equal(kick.Paid.selectable, true);
  F.applyKickEmoteAccess(kick, { is_subscribed: false });
  assert.equal(kick.Paid.selectable, false);
  F.applyKickEmoteAccess(kick, { is_broadcaster: true });
  assert.equal(kick.Paid.selectable, true);
  F.applyKickEmoteAccess(kick, { is_moderator: true });
  assert.equal(kick.Paid.selectable, false, 'moderation does not grant paid emotes');

  const room = { id: 1, slug: 'host', emotes: [
    { id: 100, name: 'Wave', subscribers_only: true },
    { id: 101, name: 'OnlyLocked', subscribers_only: true },
  ] };
  const away = { id: 2, slug: 'other', emotes: [{ id: 200, name: 'Wave', subscribers_only: true }] };
  const bonus = { id: 'Collectibles', emotes: [{ id: 300, name: 'Wave' }] };
  for (const sets of [[room, away], [away, room], [bonus, room, away]]) {
    const list = F.parseKickEmotePayload(sets, 'host');
    F.applyKickEmoteAccess(list, null);
    assert.equal(list.Wave.selectable, true, 'a locked channel emote cannot hide an accessible name');
    assert.equal(list.Wave.owner, 'other');
    assert.equal(F.toKickMessage('Wave', list), '[emote:200:Wave]', 'the usable ID wins in both catalog orders');
    assert.equal(F.isSharedKickEmote(list.Wave), false, 'no personal alternative in the public cache');
    assert.equal(list.OnlyLocked.selectable, false);
    F.applyKickEmoteAccess(list, { is_subscribed: true });
    assert.equal(F.kickEmoteId(list.Wave), '100', 'a usable host emote still has priority');
  }
  const lockedOnly = F.parseKickEmotePayload([room, room], 'host');
  F.applyKickEmoteAccess(lockedOnly, null);
  assert.equal(lockedOnly.Wave.selectable, false, 'duplicate locked records grant no access');
  const free = { id: 'Global', emotes: [{ id: 400, name: 'Wave' }] };
  const ranked = F.parseKickEmotePayload([free, away, room], 'host');
  F.applyKickEmoteAccess(ranked, null);
  assert.equal(F.kickEmoteId(ranked.Wave), '400', 'an available shared emote outranks personal alternatives');

  for (const unavailable of [{ selectable: false }, { learned: true }]) {
    const catalog = fixture();
    const url = 'https://files.kick.com/emotes/777/fullsize';
    catalog.setEmotes('twitch', 'thirdparty', { Shared: { url: 'twitch' }, Cross: { url: 'linked' } });
    catalog.setEmotes('kick', 'native', {
      Shared: { url, selectable: true },
      Cross: { url, ...unavailable },
      Local: { url, ...unavailable },
      Old: { url, ...unavailable },
    });
    catalog.setEmotes('kick', 'thirdparty', { Local: { url: 'provider' } });
    assert.equal(catalog.findEmote('Shared').url, 'twitch', 'no host retains the default preview order');
    catalog.currentSite = () => ({ id: 'kick' });
    assert.equal(catalog.findEmote('Shared').url, url, 'a Kick draft previews the eligible Kick image');
    assert.equal(catalog.findEmote('Local').url, 'provider', 'an unavailable native image cannot hide a provider');
    assert.equal(catalog.findEmote('Cross').url, 'linked', 'the only usable linked image wins');
    assert.equal(catalog.findEmote('Old').url, url, 'the only known picture is still available for reading');
    assert.equal(catalog.emoteOnlyPlatform('Shared'), null, 'shared names can still go to both chats');
    assert.equal(catalog.emoteOnlyPlatform('Cross'), 'twitch', 'an unavailable Kick entry cannot widen the routing');
    assert.equal(catalog.emoteOnlyPlatform('Local'), 'kick', 'a usable Kick provider still determines the destination');
    assert.equal(catalog.emoteOnlyPlatform('Old'), null, 'a read-only record does not restrict ordinary text');
    assert.equal(catalog.toKickMessage('Shared Local Cross Old', catalog.view.emotes.kick.native),
      '[emote:777:Shared] Local Cross Old', 'only the usable native entry becomes a Kick token');
    assert.ok(catalog.renderMessageBody('kick', '[emote:777:Local]').html.includes(url),
      'history still draws the native image identified by its token');
    catalog.currentSite = () => ({ id: 'twitch' });
    assert.equal(catalog.findEmote('Shared').url, 'twitch', 'the same draft on Twitch prefers Twitch');
  }

  for (const platform of ['kick', 'twitch']) {
    const catalog = fixture();
    const old = { url: 'old', owner: 'Host', channel: true, selectable: false };
    const active = { url: 'new', owner: 'Another', selectable: true };
    catalog.setEmotes(platform, 'native', { Wave: old }, true);
    assert.ok(catalog.setEmotes(platform, 'native', { Wave: active }, true));
    assert.equal(catalog.findEmote('Wave').url, 'new', 'a fresh native ID replaces a locked cached picture');
    const chosen = catalog.allEmoteEntries()[0];
    assert.equal(chosen.owner, 'Another');
    assert.equal(chosen.channel, false, 'a different ID does not inherit the old room marker');
    assert.equal(catalog.setEmotes(platform, 'native', { Wave: active }, true), false);
    assert.ok(catalog.setEmotes(platform, 'native', { Wave: { url: 'next', selectable: true } }, true));
    assert.equal(catalog.allEmoteEntries()[0].url, 'next', 'a new eligible ID refreshes an open picker');
  }

  const recent = require('./recent-emotes.test').fixture();
  await recent.api.ready;
  await recent.api.record('Kappa KEKW', ['twitch', 'kick']);
  const stale = recent.container.children[0];
  recent.FCM.view.emotes.twitch.native.Kappa.selectable = false;
  recent.FCM.view.emotes.kick.native.KEKW.learned = true;
  recent.api.refresh();
  assert.deepEqual(recent.container.children.map(button => button.title), ['Kappa (Kick)']);
  stale.fire('click');
  assert.equal(recent.inputEl.value, '', 'a stale quick button cannot insert a revoked emote');
  recent.api.destroy();

  for (const browser of ['chrome', 'firefox']) {
    let refreshes = 0;
    const args = [];
    const catalog = fixture();
    const ui = require('./youtube-sending-ui.test').fixture({ browser, refreshEmotes: () => { refreshes++; } });
    // Use the real merge logic with a mounted overlay and count picker redraws.
    ui.FCM.setEmotes = (...values) => {
      args.push(values);
      return catalog.setEmotes(...values);
    };
    ui.FCM.resetPlatformView = catalog.resetPlatformView;
    const global = { url: 'global', source: 'Twitch Global' };
    const twitch = () => ui.api.setEmotes('twitch', 'native', { Wave: { ...global } }, true);
    twitch();
    await ui.api.mount();
    twitch();
    ui.api.setEmotes('kick', 'native', {});
    assert.deepEqual(args.map(values => values[3]), [true, true, false], 'overlay forwards fresh snapshots');
    const cached = catalog.allEmoteEntries();
    const version = catalog.view.emoteVersion;
    for (let i = 0; i < 5; i++) {
      ui.api.setEmotes('kick', 'native', {
        Seen: { url: 'chat', source: 'Kick Channel', learned: true },
        ['Seen' + i]: { url: 'chat' + i, learned: true },
      });
      ui.api.chat({ platform: 'kick', author: 'Viewer', text: 'Seen' + i });
      ui.api.chat({ platform: 'twitch', author: 'Viewer', text: 'Wave' });
      twitch();
    }
    assert.equal(catalog.findEmote('Seen4').url, 'chat4', 'chat still learns images for reading');
    assert.equal(catalog.view.emoteVersion, version, 'reading chat does not invalidate the selection cache');
    assert.equal(catalog.allEmoteEntries(), cached, 'autocomplete reuses its index during a chat burst');
    assert.equal(refreshes, 0, 'messages, duplicates and empty merges never redraw the open picker');

    const locked = { url: 'locked', selectable: false };
    ui.api.setEmotes('kick', 'native', { Seen: { ...locked }, Locked: { ...locked } }, true);
    ui.api.setEmotes('kick', 'native', { Locked: { ...locked, owner: 'Room', channel: true } });
    assert.equal(refreshes, 0, 'unavailable images and their metadata do not redraw the picker');
    const unlock = { url: 'verified', source: 'Kick Collectibles', collectible: true, selectable: true };
    ui.api.setEmotes('kick', 'native', { Seen4: { ...unlock }, Locked: { ...locked, selectable: true } }, true);
    assert.equal(refreshes, 1, 'one redraw for a real promotion and an unlock in the same snapshot');
    assert.equal(catalog.allEmoteEntries().find(item => item.name === 'Seen4').url, 'verified');
    ui.api.setEmotes('kick', 'native', { Seen4: { url: 'chat', learned: true, owner: 'Guess', channel: true } });
    ui.api.setEmotes('twitch', 'native', { Wave: { ...global, selectable: true } });
    assert.equal(refreshes, 1, 'guesses and equivalent eligibility leave the menu alone');
    ui.api.setEmotes('twitch', 'native', { Wave: { ...global, owner: 'Room', channel: true } });
    assert.equal(refreshes, 2, 'legitimate ownership and section changes redraw once');
    ui.api.setEmotes('kick', 'native', {}, true);
    ui.api.setEmotes('kick', 'native', {}, true);
    assert.equal(refreshes, 3, 'a revocation takes effect immediately and only once');
    ui.api.setStatus('twitch', 'connected', 'example');
    ui.api.setStatus('twitch', 'idle', '');
    assert.equal(refreshes, 4, 'leaving removes the departed channel from an open picker');
    assert.equal(catalog.allEmoteEntries().length, 0);
    ui.api.destroy();
  }

  for (const options of [{}, { subscribed: false }, { token: false }, { empty: true }, { emoteError: true }, { error: 'http' }, { error: 'json' }, { error: 'network' }]) {
    const page = await pageFixture(options);
    page.handler({ type: 'emotes', platform: 'kick', kind: 'native', store: {}, replace: true });
    assert.equal(page.received[0][3], true, 'content forwards fresh snapshot metadata');
    page.handler({ type: 'needKickEmotes', channel: 'host', loaded: 1 });
    for (let i = 0; i < 50; i++) await Promise.resolve();
    if (options.token === false) { assert.equal(page.calls.length, 0); continue; }
    if (options.empty || options.emoteError) { assert.equal(page.received.length, 1, 'an empty failed load grants no access'); continue; }
    assert.equal(page.received.at(-1)[3], true, 'page list replaces availability');
    assert.equal(page.received.at(-1)[2].Paid.selectable, !options.error && options.subscribed !== false);
    assert.equal(page.received.at(-1)[2].Free.selectable, true);
    assert.equal(page.calls.at(-1).init.redirect, 'error', 'session header is not followed to another origin');
    assert.equal(page.commands.at(-1).cmd, 'cacheKickEmotes');
  }
  const unsigned = await pageFixture({ token: false });
  unsigned.handler({ type: 'needKickEmotes', channel: 'host', loaded: 0 });
  for (let i = 0; i < 50; i++) await Promise.resolve();
  assert.equal(unsigned.received[0][2].Paid.selectable, false);

  for (const browser of ['chrome', 'firefox']) {
    const w = bootWorker({ browser, loadPath: browser === 'firefox' ? 'scripts' : 'worker' });
    try {
      await vm.runInContext(`(async () => {
        const session = createSession(99, { postMessage() {} });
        session.conns.twitch.channel = 'host';
        const sink = makeSink(session, 'twitch');
        sink.emoteSets(['one', 'two']);
        await session.conns.twitch.emoteChain;
        sink.emoteSets(['two']);
        await session.conns.twitch.emoteChain;
        if (session.conns.twitch.emoteSets.join() !== 'two') throw Error('revoked IRC set retained');
        sink.emoteSets(['two']);
        sink.emoteSets(['three']);
        await session.conns.twitch.emoteChain;
        sink.emoteSets([]);
        await session.conns.twitch.emoteChain;
        sink.emoteSets();
        if (session.conns.twitch.emoteSets.length) throw Error('empty IRC set snapshot ignored');
      })()`, w.sandbox);
      await vm.runInContext(`(async () => {
        const session = createSession(101, { postMessage() {} });
        const conn = session.conns.twitch;
        conn.channel = 'test';
        const calls = [];
        const original = FCM.emoteLoader.twitchNative;
        try {
          FCM.emoteLoader.twitchNative = async opts => { calls.push(opts.setIds); return {}; };
          const sink = makeSink(session, 'twitch');
          sink.emoteSets(['early']);
          sink.emoteSets(['complete']);
          await conn.emoteChain;
          if (calls.length !== 1 || calls[0].join() !== 'complete') throw Error('redundant account catalog request');
          sink.emoteSets(['changed']);
          await conn.emoteChain;
          if (calls.length !== 2 || calls[1].join() !== 'changed') throw Error('subsequent change must still refresh');
        } finally { FCM.emoteLoader.twitchNative = original; }
      })()`, w.sandbox);
      const native = { Old: { url: 'old', selectable: true } };
      await w.sandbox.FCM.emoteCache.write('twitch', 'host', '', 'native', native);
      const payloads = [];
      w.sandbox.testPort = { postMessage: msg => payloads.push(msg) };
      await vm.runInContext(`(async () => {
        globalThis.testSession = createSession(99, testPort);
        testSession.conns.twitch.channel = 'host';
        await sendCachedEmotes(testSession, 'twitch');
        testSession.conns.twitch.nativeEmotesFresh = true;
        await sendCachedEmotes(testSession, 'twitch');
      })()`, w.sandbox);
      assert.equal(payloads.filter(msg => msg.type === 'emotes').length, 1, 'late cache cannot overwrite current access');
      assert.equal(payloads[0].store.Old.selectable, false, 'legacy cached access is never trusted');
      assert.equal(native.Old.selectable, true, 'the input cache is not mutated');

      const K = w.sandbox.FCM;
      let subscribed = true;
      K.getJson = async url => url.endsWith('/me') ? { is_subscribed: subscribed } : [{ id: 1, slug: 'host', emotes: [
        { id: 11, name: 'Paid', subscribers_only: true }, { id: 12, name: 'Free' },
      ] }];
      assert.equal((await K.kickApi.emotes('host', { headers: { Authorization: 'Bearer fixture' } })).Paid.selectable, true);
      subscribed = false;
      assert.equal((await K.kickApi.emotes('host', { headers: { Authorization: 'Bearer fixture' } })).Paid.selectable, false);
      assert.equal((await K.kickApi.emotes('host')).Paid.selectable, false);

      K.loadSettings = async () => ({ ...K.DEFAULT_SETTINGS, twitchClientId: 'fixture', showHistory: false, thirdPartyEmotes: false });
      let account = { clientId: 'fixture', userId: 'viewer', accessToken: 'fixture' };
      K.auth.get = async () => account;
      let fresh = { Paid: { url: 'paid', selectable: true }, Kept: { url: 'kept', selectable: true } };
      K.emoteLoader.twitchNative = async () => fresh;
      await vm.runInContext("loadTwitchEmotes(testSession, 'twitch')", w.sandbox);
      fresh = { Kept: { url: 'kept', selectable: true } };
      await vm.runInContext("loadTwitchEmotes(testSession, 'twitch')", w.sandbox);
      for (let i = 0; i < 30; i++) await Promise.resolve();
      assert.deepEqual(Object.keys(await K.emoteCache.read('twitch', 'host', 'viewer')).sort(), ['native']);
      assert.deepEqual(Object.keys((await K.emoteCache.read('twitch', 'host', 'viewer')).native), ['Kept'], 'smaller fresh list replaces cache');
      assert.equal(payloads.filter(msg => msg.type === 'emotes').at(-1).replace, true);
      // The disk cache budget must never become a limit on the live picker.
      const small = fresh;
      fresh = Object.fromEntries(Array.from({ length: 20001 }, (_, i) =>
        ['Reward' + i, { url: 'img' + i, selectable: true }]));
      await vm.runInContext("loadTwitchEmotes(testSession, 'twitch')", w.sandbox);
      const live = payloads.filter(msg => msg.type === 'emotes').at(-1).store;
      assert.equal(Object.keys(live).length, 20001);
      assert.equal(live.Reward20000.selectable, true);
      fresh = small;
      for (const empty of [null, {}]) await K.emoteCache.write('twitch', 'host', 'viewer', 'native', empty);
      assert.deepEqual(Object.keys((await K.emoteCache.read('twitch', 'host', 'viewer')).native), ['Kept'],
        'neither oversized nor empty lists displace the last usable disk cache');
      // Simulate storage pressure without replacing the worker's cache logic.
      const local = w.sandbox.chrome.storage.local;
      const save = local.set, read = local.get;
      // The harness normally returns object references. Extension reads are copies.
      local.get = async key => structuredClone(await read(key));
      local.set = async () => { throw Error('quota'); };
      try { await K.emoteCache.write('twitch', 'miss', 'viewer', 'native', small); }
      finally { local.set = save; local.get = read; }
      assert.equal(await K.emoteCache.read('twitch', 'miss', 'viewer'), null);
      const key = K.STORAGE_KEYS.emoteCache;
      w.storage.local[key] = Object.fromEntries(Array.from({ length: 7 }, (_, i) =>
        ['old' + i, { kinds: {}, at: i < 2 ? undefined : i }]));
      await K.emoteCache.write('twitch', 'host', 'viewer', 'native', small);
      assert.equal(Object.keys(w.storage.local[key]).length, 6, 'a new write evicts the oldest entries');
      assert.ok(!('old0' in w.storage.local[key]) && !('old1' in w.storage.local[key]));
      assert.deepEqual(Object.keys((await K.emoteCache.read('twitch', 'host', 'viewer')).native), ['Kept'],
        'quota errors do not block later account lists');
      const realWrite = K.emoteCache.write;
      K.emoteCache.write = async () => { throw Error('fixture cache quota'); };
      account = null;
      await vm.runInContext("loadTwitchEmotes(testSession, 'twitch')", w.sandbox);
      K.emoteCache.write = realWrite;
      await vm.runInContext(`(async () => {
        const original = FCM.loadSettings;
        FCM.loadSettings = async () => { throw Error('fixture settings read'); };
        makeSink(testSession, 'twitch').emoteSets(['error']);
        await testSession.conns.twitch.emoteChain.catch(() => {});
        await Promise.resolve();
        FCM.loadSettings = original;
      })()`, w.sandbox);
      await vm.runInContext("onJoined(testSession, 'twitch', 0)", w.sandbox);
      for (let i = 0; i < 30; i++) await Promise.resolve();
      assert.ok(payloads.some(msg => msg.replace && !Object.keys(msg.store).length), 'joining first revokes old access');
      vm.runInContext("leaveChannel(testSession, 'twitch', { silent: true })", w.sandbox);
      assert.equal(w.sandbox.testSession.conns.twitch.nativeEmotesFresh, false);
      assert.deepEqual(plain(w.sandbox.testSession.conns.twitch.emoteSets), []);
      const frames = [];
      const connection = {};
      K.twitchSource.connect('host', { emoteSets: ids => frames.push(plain(ids)), moderator() {}, subscription() {}, status() {}, sys() {} }, connection, null);
      connection.ws.push('@emote-sets=one,two :fixture USERSTATE #host');
      connection.ws.push('@emote-sets= :fixture USERSTATE #host');
      connection.ws.push('@display-name=Viewer :fixture USERSTATE #host');
      assert.deepEqual(frames, [['one', 'two'], []], 'empty IRC tags revoke sets; absent tags do not');
    } finally { w.teardown(); }
  }
  console.log('Issue #77 emote availability regressions passed.');
}

module.exports = { run, fixture };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
