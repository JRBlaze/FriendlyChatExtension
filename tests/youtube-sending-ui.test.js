// Full actual overlay source, driven through DOM events and its public API.
// Native and background transports are fixtures; no real message is sent.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const READY = { available: true, reason: 'ready', accountLabel: '@Viewer', sourceId: 'video:run:1', capability: 1, maxLength: 200 };

function fixture(options = {}) {
  const nodes = new Map(), storage = options.storage || {}, writes = [], commands = [], messages = [], nativeSends = [], youtubeSends = [], accessSetups = [], accessCloses = [];
  const elements = [], popups = [], nativeCardQueries = [], nativeVisibility = [], recentRecords = [], recentHooks = [];
  const nativeActions = [];
  let pickerCloses = 0;
  const blobUrls = [], revokedUrls = [];
  const listeners = new Map(), timers = [], youtubeIdentities = [];
  let youtubeHooks, composeHooks, api;
  function element(tag = 'div') {
    const classes = new Set(), events = new Map();
    const node = { tagName: tag.toUpperCase(), children: [], dataset: {}, value: '', textContent: '', isConnected: true, events,
      style: { setProperty() {}, removeProperty() {} },
      appendChild(child) {
        if (child.parentNode) child.parentNode.children = child.parentNode.children.filter(other => other !== child);
        child.parentNode = this; child.parentElement = this; child.isConnected = true; this.children.push(child); return child;
      },
      insertBefore(child) { return this.appendChild(child); },
      replaceChildren(...children) { this.children = []; children.forEach(child => this.appendChild(child)); },
      remove() { this.isConnected = false; if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); },
      setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; },
      addEventListener(type, fn) { const entries = events.get(type) || []; entries.push(fn); events.set(type, entries); },
      removeEventListener() {}, focus() {}, setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 360, bottom: 600, width: 360, height: 600 }),
      attachShadow() { return element(); },
      querySelector(selector) {
        if (!nodes.has(selector)) {
          const child = element(); child.parentNode = this;
          if (selector === '.fcm-actions [data-act="popout"]') child.dataset.act = 'popout';
          nodes.set(selector, child);
        }
        return nodes.get(selector);
      },
      querySelectorAll(selector) {
        if (selector === '.fcm-target') return this.children.filter(child => child.className === 'fcm-target');
        if (selector === '.fcm-actions [data-act]') return [this.querySelector('.fcm-actions [data-act="popout"]')];
        return [];
      },
      async fire(type, extra = {}) {
        const event = { isTrusted: true, target: this, preventDefault() {}, stopPropagation() {}, ...extra };
        await Promise.all((events.get(type) || []).map(fn => fn(event))); await flush();
      },
    };
    node.classList = { add: (...values) => values.forEach(value => classes.add(value)), remove: (...values) => values.forEach(value => classes.delete(value)),
      contains: value => classes.has(value), toggle(value, state) { if (state) classes.add(value); else classes.delete(value); } };
    Object.defineProperty(node, 'className', { get: () => [...classes].join(' '), set(value) { classes.clear(); value.split(/\s+/).forEach(v => classes.add(v)); } });
    elements.push(node);
    return node;
  }
  function eventTarget() {
    const events = new Map();
    return {
      addEventListener(type, fn, options = {}) {
        const entries = events.get(type) || []; entries.push({ fn, once: !!options.once }); events.set(type, entries);
      },
      removeEventListener(type, fn) { events.set(type, (events.get(type) || []).filter(entry => entry.fn !== fn)); },
      fire(type, details = {}) {
        for (const entry of [...(events.get(type) || [])]) {
          if (entry.once) this.removeEventListener(type, entry.fn);
          entry.fn({ type, ...details });
        }
      },
    };
  }
  const document = { createElement: element, documentElement: element('html'), body: options.noBody ? null : element('body'), activeElement: null,
    removeEventListener() {}, addEventListener(type, fn) { listeners.set(type, fn); }, querySelector: () => null };
  const window = { ...eventTarget(), innerWidth: 1280, innerHeight: 720,
    open(url) {
      if (options.popupThrow) throw new Error('Popup refused');
      if (options.popupBlocked) return null;
      const popup = { ...eventTarget(), document: { body: element('body') }, closed: false,
        url,
        close() { if (options.closeThrows) throw new Error('Window gone'); if (!this.closed) { this.closed = true; this.fire('pagehide'); } },
      };
      popups.push(popup);
      if (!options.noLoad) queueMicrotask(() => { if (options.closedOnLoad) popup.closed = true; popup.fire('load'); });
      return popup;
    },
  };
  if (options.pip) window.documentPictureInPicture = { requestWindow: async () => window.open('pip') };
  const chrome = { runtime: { getURL: p => p, getManifest: () => ({ version: '1.23.0' }), sendMessage() {} }, storage: {
    local: { get: async key => options.get ? options.get(key, storage) : storage,
      set: async patch => { if (options.set) await options.set(patch); writes.push(patch); Object.assign(storage, patch); } },
    sync: { get: async () => ({}) }, onChanged: { addListener() {}, removeListener() {} },
  } };
  class LocalURL extends URL {
    static createObjectURL(blob) { blobUrls.push(blob); return `blob:https://fixture.test/${blobUrls.length}`; }
    static revokeObjectURL(url) { revokedUrls.push(url); }
  }
  const sandbox = vm.createContext({ document, chrome, console, URL: LocalURL, Blob, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {}, clearInterval() {},
    setInterval: (fn, ms) => { options.onInterval?.(fn, ms); return 1; },
    ResizeObserver: options.ResizeObserver, fetch: async () => ({ text: async () => '' }), window });
  sandbox.self = sandbox;
  for (const file of ['src/shared/namespace.js', 'src/shared/constants.js', 'src/shared/util.js', 'src/shared/clips.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: path.join(ROOT, file) });
  }
  const FCM = sandbox.FCM;
  FCM.BROWSER = options.browser || 'chrome';
  let onIncomingMessage;
  const feed = { onMessage(fn) { onIncomingMessage = fn; },
    addClip(row, clip) { options.onClip(row, clip); },
    addMessage(message) { const row = element(); if (onIncomingMessage) onIncomingMessage(message, row); return row; }, onCount() {}, onPinChange() {}, addSys: text => messages.push(text), clearPlaceholder() {}, setPlaceholder() {},
    dropPlatform() {}, applyFilter() {}, destroy() {}, scrollToBottom() {}, trim() {}, resettle() {} };
  Object.assign(FCM, {
    createNativeBridge: () => ({ release() {},
      cards(includeHighlights) { nativeCardQueries.push(includeHighlights); return options.nativeCards || null; },
      setNativeHidden(hide, exemptions) { nativeVisibility.push({ hide, exemptions }); },
      dialogOver() {}, dialogStillOpen() { return false; }, coveringChat() {}, expectMenu() {}, activate(kind) { nativeActions.push(kind); return options.activateResult !== false; },
      stats: () => options.readNativeStats ? options.readNativeStats() : options.nativeStats || {} }),
    createNativeEventWatcher: () => ({ start() {}, stop() {} }), createFeed: () => feed,
    createMentionSound: options.sound ? hooks => { options.soundHooks = hooks; return options.sound; } : undefined,
    createDisplayFont: () => ({ destroy() {}, refresh: async () => {}, size: n => n }),
    makeEmoteInput(el) { el.historyCaret = () => el.selectionStart ?? el.value.length; },
    emoteOnlyPlatform: () => options.emoteHome || null, findCheer: () => options.cheer || null, toKickMessage: text => text,
    loadSettings: async () => ({ ...FCM.DEFAULT_SETTINGS, ...storage.fcm_settings_v1, theme: 'dark', revealHighlights: false, showNativeStats: !!options.nativeStats, autoClaimBonus: false, showShareReminders: false, autoOpen: false, ...options.settings }),
    setYouTubeIdentity(name) { youtubeIdentities.push(name); },
    setViewSettings() {}, setMentionAccounts(accounts) { options.onMentionAccounts?.(accounts); }, watchSiteTheme: () => ({ current: () => 'dark', stop() {} }),
    createRecentEmotes: hooks => { recentHooks.push(hooks); return { record(text, platforms) { recentRecords.push({ text, platforms: Array.from(platforms) }); }, refresh() {}, destroy() {} }; },
    setEmotes(...args) { options.onEmotes?.(...args); },
    createCompose: hooks => { composeHooks = hooks; return { closeAll() { pickerCloses++; }, handleKey: () => !!options.autocomplete, refreshEmotes: options.refreshEmotes }; },
    view: { emotes: { kick: { native: {} } } },
    sendViaNativeComposer: async (site, text) => { nativeSends.push(text); return options.nativeResult || { ok: true }; },
    resetPlatformView() {},
    gifButtonState: () => ({ visible: false }),
    attachYouTubeControls: options.noYouTube ? undefined : hooks => {
      youtubeHooks = hooks;
      if (options.synchronousState) hooks.onSendState(READY);
      return { send: async text => { youtubeSends.push(text); if (options.send) return options.send(text); return options.result || { outcome: 'submitted' }; },
        openAccessSetup() { accessSetups.push(true); return options.accessSetup !== false; },
        closeAccessSetup() { accessCloses.push(true); },
        destroy() {}, updateCounterpart() {}, openLinks() {} };
    },
  });
  const file = path.join(ROOT, 'src/content/overlay.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  const site = { id: options.platform || 'twitch', channelFromUrl: () => options.channel || 'example',
    chatContainer: () => options.chatRect ? { getBoundingClientRect: () => options.chatRect } : null };
  api = FCM.createOverlay({ site, beforeEmotePicker: options.beforeEmotePicker, channel: options.channel || 'example', onCommand(command) {
    commands.push(command);
    if (command.cmd === 'send') queueMicrotask(() => api.sendResult(command.id,
      options.apiMissing ? {} : Object.fromEntries(command.targets.map(platform => [platform, options.apiResults?.[platform] || options.apiResult || { ok: true }]))));
  } });
  api.setStatus('twitch', 'connected', 'example');
  api.setStatus('kick', 'connected', 'counterpart');
  api.setAccounts({ twitch: { connected: true, login: 'TwitchViewer' }, kick: { connected: true, login: 'KickViewer' } });
  const target = platform => nodes.get('.fcm-targets').children.find(child => child.dataset.platform === platform);
  return { api, FCM, options, nodes, timers, youtubeIdentities, storage, writes, commands, messages, nativeSends, youtubeSends, nativeActions, accessSetups, accessCloses, target,
    document, window, popups, blobUrls, revokedUrls, element, nativeCardQueries, nativeVisibility, recentRecords, recentHooks, host: elements.find(node => node.id === 'friendly-chat-merge-host'),
    popout: (shiftKey = false) => nodes.get('.fcm-actions [data-act="popout"]').fire('click', { shiftKey }),
    beforeEmotePicker: () => composeHooks.beforeEmotePicker,
    gifButton: () => composeHooks.gifBtn, pickerCloses: () => pickerCloses,
    input: nodes.get('.fcm-input'), button: nodes.get('.fcm-send'), state: value => youtubeHooks.onSendState(value),
    select: platform => target(platform).fire('click'), ready: () => youtubeHooks.onSendState(READY),
    suggestions: count => youtubeHooks.onSuggestionsChange(count),
    reply: (platform, name = 'OtherViewer', id = '') => composeHooks.onReplyTo(platform, name, id),
    moderate: action => composeHooks.onModerate('twitch', action, { username: 'Viewer', messageId: 'selected' }),
    send: async (text = 'hello', event = {}) => { nodes.get('.fcm-input').value = text; await nodes.get('.fcm-send').fire('click', event); },
  };
}

async function collapsePersistenceChecks() {
  for (const browser of ['chrome', 'firefox']) {
    const storage = {};
    const first = fixture({ browser, storage }); await first.api.mount();
    const platforms = first.nodes.get('.fcm-platform-section');
    const sending = first.nodes.get('.fcm-send-section');
    assert.equal(first.FCM.DEFAULT_SETTINGS.platformsCollapsed, false);
    assert.equal(first.FCM.DEFAULT_SETTINGS.sendToCollapsed, false);
    assert.equal(platforms.open, true); assert.equal(sending.open, true);
    await platforms.fire('toggle');
    assert.equal(first.writes.length, 0, 'initial programmatic toggle never saves');
    platforms.open = false; await platforms.fire('toggle');
    sending.open = false; await sending.fire('toggle');
    first.api.destroy(); await flush();
    assert.equal(storage.fcm_settings_v1.platformsCollapsed, true);
    assert.equal(storage.fcm_settings_v1.sendToCollapsed, true);
    const next = fixture({ browser, storage, platform: 'kick', channel: 'elsewhere' }); await next.api.mount();
    assert.equal(next.nodes.get('.fcm-platform-section').open, false);
    assert.equal(next.nodes.get('.fcm-send-section').open, false, 'both preferences survive channel/platform changes');
    const section = next.nodes.get('.fcm-send-section');
    section.open = true; await section.fire('toggle');
    const timers = next.timers.filter(timer => timer.ms === 300);
    assert.ok(timers.length);
    timers.at(-1).fn(); await flush();
    assert.equal(storage.fcm_settings_v1.sendToCollapsed, false);
    assert.equal(storage.fcm_settings_v1.platformsCollapsed, true, 'independent choices retain the other section');
    next.api.applyStoredSettings({ ...next.FCM.DEFAULT_SETTINGS });
    assert.equal(next.nodes.get('.fcm-platform-section').open, true);
    next.api.destroy();
    section.open = false; await section.fire('toggle');
    const invalid = fixture({ browser, storage: { fcm_settings_v1: { platformsCollapsed: 'true', sendToCollapsed: 1 } } });
    await invalid.api.mount();
    assert.equal(invalid.nodes.get('.fcm-platform-section').open, true);
    assert.equal(invalid.nodes.get('.fcm-send-section').open, true, 'only an explicit boolean true collapses');
    invalid.api.destroy();
  }
}

async function collapseChecks() {
  for (const browser of ['chrome', 'firefox']) for (const platform of ['twitch', 'kick']) {
    const f = fixture({ browser, platform }); await f.api.mount();
    f.api.authError('twitch', { message: 'Synthetic sign-in error' });
    await f.nodes.get('[data-act="youtube-link"]').fire('click');
    assert.equal(f.nodes.get('.fcm-platform-section').open, true, 'settings reveal hidden YouTube controls');
    const other = platform === 'twitch' ? 'kick' : 'twitch';
    const notice = f.nodes.get('.fcm-platform-notice');
    assert.equal(notice.hidden, true);
    f.api.setStatus(other, 'idle', '');
    f.api.setCounterpart({ exists: true, live: false, channel: 'found', displayName: 'Found' });
    assert.match(notice.textContent, new RegExp(f.FCM.PLATFORM_META[other].name + ' found'));
    f.suggestions(2);
    assert.match(notice.textContent, /YouTube/);
    f.api.setStatus(other, 'connected', 'found');
    assert.equal(notice.textContent, 'YouTube found - not added');
    f.suggestions(0);
    assert.equal(notice.hidden, true);
    f.api.setCounterpart(null);
    f.api.setCounterpart({ exists: false });
    assert.equal(notice.textContent, '');
    f.ready();
    assert.match(f.nodes.get('.fcm-target-summary').textContent, /YouTube/);
    f.reply('youtube');
    assert.equal(f.nodes.get('.fcm-target-summary').textContent, 'YouTube', 'reply destination is still visible');
    await f.send();
    assert.deepEqual(f.youtubeSends, ['hello']);
    assert.equal(f.commands.filter(command => command.cmd === 'send').length, 0);
  }
  const source = fs.readFileSync(path.join(ROOT, 'src/content/overlay.js'), 'utf8');
  assert.match(source, /<details class="fcm-platform-section" open>[\s\S]*?<summary[\s\S]*?fcm-chips[\s\S]*?fcm-prompt[\s\S]*?<\/details>/);
  assert.match(source, /<details class="fcm-send-section" open>[\s\S]*?<summary[\s\S]*?fcm-targets[\s\S]*?<\/details>/);
}

async function youtubePreferenceChecks() {
  const key = 'fcm_youtube_send_targets_v1';
  for (const browser of ['chrome', 'firefox']) for (const platform of ['twitch', 'kick']) {
    const host = `${platform}:example`;
    const storage = { fcm_send_targets_v1: { [host]: ['kick'] } };
    const first = fixture({ browser, platform, storage }); await first.api.mount(); first.ready();
    assert.equal(first.FCM.STORAGE_KEYS.youtubeSendTargets, key);
    assert.equal(first.target('youtube').dataset.on, 'true', 'no saved choice keeps the automatic default');
    assert.equal(storage[key], undefined, 'automatic readiness does not save a manual preference');
    await first.select('youtube');
    assert.equal(storage[key][host], false, 'an explicit off choice is saved per host channel');
    assert.deepEqual(storage.fcm_send_targets_v1, { [host]: ['kick'] }, 'existing Twitch/Kick choices are untouched');
    first.api.destroy();
    const next = fixture({ browser, platform, storage }); await next.api.mount(); next.ready();
    assert.equal(next.target('youtube').dataset.on, 'false', 'reloads restore the saved off choice');
    next.state({ ...READY, sourceId: 'replacement', accountLabel: '@OtherViewer' });
    assert.equal(next.target('youtube').dataset.on, 'false', 'source and account changes cannot undo off');
    next.state({ ...READY, available: false, reason: 'signed-out', accountLabel: '', sourceId: '' }); next.ready();
    assert.equal(next.target('youtube').dataset.on, 'false', 'sign-out and reconnection preserve off');
    await next.select('youtube'); assert.equal(storage[key][host], true);
    const enabled = fixture({ browser, platform, storage }); await enabled.api.mount();
    assert.equal(enabled.target('youtube').dataset.on, 'false', 'a saved on choice cannot grant sending capability');
    enabled.ready(); assert.equal(enabled.target('youtube').dataset.on, 'true');
    const elsewhere = fixture({ browser, platform, channel: 'elsewhere', storage }); await elsewhere.api.mount(); elsewhere.ready();
    assert.equal(elsewhere.target('youtube').dataset.on, 'true'); await elsewhere.select('youtube');
    assert.equal(storage[key][`${platform}:elsewhere`], false);
    assert.equal(enabled.target('youtube').dataset.on, 'true', 'another channel does not change this open panel');
    const otherHost = fixture({ browser, platform: platform === 'kick' ? 'twitch' : 'kick', channel: 'elsewhere', storage });
    await otherHost.api.mount(); otherHost.ready(); assert.equal(otherHost.target('youtube').dataset.on, 'true');
    assert.ok(!next.FCM.BACKUP_STORES.includes('youtubeSendTargets'), 'device-local consent stays outside portable backups');
    for (const f of [next, enabled, elsewhere, otherHost]) f.api.destroy();
  }
  for (const saved of [undefined, null, true, 'bad', [], {}, { 'twitch:example': 'false' }, { 'twitch:example': 0 },
    Object.create({ 'twitch:example': false })]) {
    const f = fixture({ storage: { [key]: saved } }); await f.api.mount(); f.ready();
    assert.equal(f.target('youtube').dataset.on, 'true', 'only an own boolean record is a saved choice');
    await f.select('youtube'); assert.equal(f.storage[key]['twitch:example'], false); f.api.destroy();
  }
  const failed = fixture({ get: async name => { if (name === key) throw Error('read unavailable'); return {}; },
    set: async () => { throw Error('write unavailable'); } });
  await failed.api.mount(); failed.ready(); await failed.select('youtube');
  failed.state({ ...READY, sourceId: 'new-run' });
  assert.equal(failed.target('youtube').dataset.on, 'false', 'storage failure retains the current manual choice');
  failed.api.destroy();
  let attempts = 0;
  const writeFailure = fixture({ set: async () => { if (++attempts === 1) throw Error('write unavailable'); } });
  await writeFailure.api.mount(); writeFailure.ready(); await writeFailure.select('youtube');
  writeFailure.state({ ...READY, sourceId: 'new-run' });
  assert.equal(writeFailure.target('youtube').dataset.on, 'false', 'a failed write keeps the in-memory off choice');
  await writeFailure.select('youtube');
  assert.equal(writeFailure.storage[key]['twitch:example'], true, 'a failed write does not poison later saves');
  writeFailure.api.destroy();

  let releaseRead, reads = 0;
  const pending = new Promise(resolve => { releaseRead = resolve; });
  const raced = fixture({ synchronousState: true, get: (name, storage) => name === key && ++reads === 1 ? pending : storage });
  const mounting = raced.api.mount();
  assert.equal(raced.target('youtube').dataset.on, 'false', 'startup clears an early ready target before showing the panel');
  await flush(); raced.ready();
  assert.equal(raced.target('youtube').dataset.on, 'false', 'mount waits for the saved choice before automatic selection');
  await raced.select('youtube');
  releaseRead({ [key]: { 'twitch:example': false } }); await mounting;
  assert.equal(raced.target('youtube').dataset.on, 'true', 'a delayed read cannot overwrite a newer explicit click');
  assert.equal(raced.storage[key]['twitch:example'], true); raced.api.destroy();

  let releaseClosed;
  const closedRead = new Promise(resolve => { releaseClosed = resolve; });
  const closed = fixture({ get: (name, storage) => name === key ? closedRead : storage });
  const closedMount = closed.api.mount(); await flush(); closed.ready(); closed.api.destroy();
  releaseClosed({ [key]: { 'twitch:example': true } }); await closedMount;
  assert.equal(closed.target('youtube').dataset.on, 'false', 'a late storage read cannot revive a destroyed overlay');
  assert.equal(closed.writes.length, 0);

  let releaseWrite, sets = 0;
  const delayedWrite = new Promise(resolve => { releaseWrite = resolve; });
  const rapid = fixture({ set: () => ++sets === 1 ? delayedWrite : Promise.resolve() });
  await rapid.api.mount(); rapid.ready(); await rapid.select('youtube'); await rapid.select('youtube');
  assert.equal(sets, 1, 'preference writes are serialized');
  releaseWrite(); await flush(); assert.equal(rapid.storage[key]['twitch:example'], true);
  assert.equal(sets, 2); rapid.api.destroy();

  const choices = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`twitch:old${i}`, false]));
  const capped = fixture({ storage: { [key]: choices } }); await capped.api.mount(); capped.ready(); await capped.select('youtube');
  assert.equal(Object.keys(capped.storage[key]).length, 200);
  assert.equal(capped.storage[key]['twitch:old0'], undefined);
  assert.equal(capped.storage[key]['twitch:example'], false); capped.api.destroy();
}

function historyGeometryChecks() {
  for (const browser of ['chrome', 'firefox']) {
    const text = { nodeType: 3, nodeValue: 'draft', length: 5 };
    const image = { nodeType: 1, nodeName: 'IMG', alt: 'Emote', classList: { contains: name => name === 'fcm-input-emote' } };
    let caret = { startContainer: text, startOffset: 2, collapsed: true };
    const selection = { rangeCount: 1, getRangeAt: () => caret, getComposedRanges: () => [caret] };
    const root = { nodeType: 11, contains: n => n === text || n === input };
    if (browser === 'chrome') root.getSelection = () => selection;
    const row = { top: -14, bottom: 2 }, emote = { top: -19, bottom: 3 }, next = { top: 4, bottom: 20 };
    let before = [row], after = [row, next], positions = [row];
    const doc = { getSelection: () => selection, createRange() {
      let rects;
      return {
        selectNodeContents(node) { assert.equal(node, input); },
        setEnd(node, offset) { assert.equal(node, caret.startContainer); assert.equal(offset, caret.startOffset); rects = before; },
        setEndAfter(node) { assert.equal(node, image); rects = [...before, image.box]; },
        setStart(node, offset) { assert.equal(node, text); assert.equal(offset, 2); rects = after; },
        collapse(toStart) { assert.equal(toStart, rects === after); rects = positions; },
        getClientRects() { return rects; },
      };
    } };
    const input = { ownerDocument: doc, getRootNode: () => root, contains: n => n === text || n === input,
      childNodes: [text], classList: { toggle() {} }, addEventListener() {} };
    const context = vm.createContext({ FCM: {}, document: doc });
    context.self = context;
    const file = path.join(ROOT, 'src/content/emote-input.js');
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    context.FCM.makeEmoteInput(input);
    assert.equal(input.historyCaret(true), 2, 'top line can recall older messages');
    assert.equal(input.historyCaret(false), null, 'Down moves to the next visual line');
    before = [emote, next]; after = [next]; positions = [next];
    assert.equal(input.historyCaret(true), null, 'scrolled content still has earlier lines');
    assert.equal(input.historyCaret(false), 2, 'bottom line can advance history');
    before = [{ top: 12, bottom: 38 }, { top: 36.6875, bottom: 62.6875 }];
    after = before.slice();
    assert.equal(input.historyCaret(true), null, 'overlapping glyph boxes at larger text sizes still span two lines');
    assert.equal(input.historyCaret(false), null, 'Down respects the same overlap');
    before = [emote, row]; positions = [];
    assert.equal(input.historyCaret(true), 2, 'inline emote and adjacent text share a row');
    positions = [row, next];
    assert.equal(input.historyCaret(true), null, 'ambiguous soft wraps leave the arrow to the browser');
    positions = [row]; before = [row];
    caret.startOffset = text.length;
    input.childNodes.push(image); text.nextSibling = image;
    image.box = next;
    assert.equal(input.historyCaret(true), null, 'before a wrapped emote, the preceding text box alone is misleading');
    caret.startContainer = input; caret.startOffset = 1;
    assert.equal(input.historyCaret(true), null, 'an element offset before the wrapped emote is also ambiguous');
    image.box = emote;
    assert.equal(input.historyCaret(true), 5, 'an adjacent emote on the same line permits history');
    caret.startOffset = 2;
    assert.equal(input.historyCaret(true), 10, 'after an inline image the offset includes its name');
    positions = [];
    caret.collapsed = false;
    assert.equal(input.historyCaret(true), null, 'preserve a selection');
    caret = { startContainer: {}, collapsed: true };
    assert.equal(input.historyCaret(true), null, 'ignore a caret outside the input');
    caret = null;
    assert.equal(input.historyCaret(true), null, 'do not replace a draft without a caret');
  }
}

async function historyChecks() {
  historyGeometryChecks();
  const arrow = async (f, key = 'ArrowUp', modifiers = {}) => {
    let prevented = false;
    await f.input.fire('keydown', { key, preventDefault() { prevented = true; }, ...modifiers });
    return prevented;
  };
  for (const browser of ['chrome', 'firefox']) for (const platform of ['twitch', 'kick']) {
    const h = fixture({ browser, platform }); await h.api.mount();
    assert.equal(await arrow(h), false, 'empty history leaves arrows alone');
    await h.send('first'); await h.send('second'); await h.send('second');
    h.input.value = 'unfinished draft';
    const sentCount = h.commands.filter(c => c.cmd === 'send').length;
    const writes = h.writes.length;
    assert.equal(await arrow(h, 'ArrowDown'), false, 'Down outside history leaves the draft alone');
    assert.equal(await arrow(h), true); assert.equal(h.input.value, 'second');
    assert.equal(h.input.selectionStart, 6); assert.equal(h.input.selectionEnd, 6);
    await arrow(h); assert.equal(h.input.value, 'first', 'combined sends and consecutive repeats occupy one entry');
    await arrow(h); assert.equal(h.input.value, 'first', 'oldest entry does not wrap');
    await arrow(h, 'ArrowDown'); assert.equal(h.input.value, 'second');
    await arrow(h, 'ArrowDown'); assert.equal(h.input.value, 'unfinished draft');
    assert.equal(await arrow(h, 'ArrowDown'), false);
    assert.equal(h.commands.filter(c => c.cmd === 'send').length, sentCount, 'recall never sends');
    assert.equal(h.writes.length, writes, 'history is never persisted');
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey', 'shiftKey', 'isComposing']) {
      assert.equal(await arrow(h, 'ArrowUp', { [modifier]: true }), false);
      assert.equal(h.input.value, 'unfinished draft');
    }
    assert.equal(await arrow(h, 'ArrowLeft'), false);
    h.options.autocomplete = true;
    await arrow(h); assert.equal(h.input.value, 'unfinished draft', 'autocomplete has priority');
    h.options.autocomplete = false;
    h.reply('kick'); h.input.value = '@OtherViewer active reply';
    assert.equal(await arrow(h), false, 'history cannot overwrite an active reply');
    await h.input.fire('keydown', { key: 'Escape' });
    await arrow(h); assert.equal(h.input.value, 'second');
    h.input.value = 'edited recall'; await h.input.fire('input');
    assert.equal(await arrow(h, 'ArrowDown'), false, 'typing leaves history browsing');
    await arrow(h); await arrow(h, 'ArrowDown'); assert.equal(h.input.value, 'edited recall');
    await arrow(h); h.input.value = 'picker insertion';
    await arrow(h); assert.equal(h.input.value, 'second');
    await arrow(h, 'ArrowDown'); assert.equal(h.input.value, 'picker insertion', 'programmatic edits become the draft too');
    await h.popout(); await arrow(h); assert.equal(h.input.value, 'second');
    await h.popout(); await arrow(h); assert.equal(h.input.value, 'first', 'history survives popup return');
    await h.select('twitch');
    await h.input.fire('keydown', { key: 'Enter' });
    assert.equal(h.commands.filter(c => c.cmd === 'send').at(-1).text, 'first');
    assert.deepEqual(Array.from(h.commands.at(-1).targets), ['kick'], 'explicit resend uses current targets');
    assert.deepEqual(Object.keys(h.commands.at(-1).replies), [], 'recall does not restore reply routing');
    await arrow(h); assert.equal(h.input.value, 'first');
    h.api.destroy(); h.input.value = 'closed';
    assert.equal(await arrow(h), false); assert.equal(h.input.value, 'closed');
    const fresh = fixture({ browser, platform });
    assert.equal(await arrow(fresh), false, 'new channel/tab overlay has no old history');
  }
  const wrapped = fixture();
  await wrapped.send('first'); await wrapped.send('a wrapped second');
  wrapped.input.value = 'unfinished draft across several lines';
  wrapped.input.scrollHeight = 125;
  wrapped.input.setSelectionRange(12, 12);
  let top = false, bottom = false;
  wrapped.input.historyCaret = up => (up ? top : bottom) ? wrapped.input.selectionStart : null;
  assert.equal(await arrow(wrapped), false, 'Up inside a wrapped draft leaves the caret to the browser');
  wrapped.input.setSelectionRange(3, 3); top = true;
  assert.equal(await arrow(wrapped), true);
  assert.equal(wrapped.input.value, 'a wrapped second');
  assert.equal(wrapped.input.scrollTop, 125, 'reveal the caret at the end of the recalled text');
  top = false;
  assert.equal(await arrow(wrapped), false, 'recalled messages can be navigated too');
  assert.equal(await arrow(wrapped, 'ArrowDown'), false, 'Down moves through a recalled message first');
  top = true;
  await arrow(wrapped);
  assert.equal(wrapped.input.value, 'first');
  wrapped.input.setSelectionRange(1, 1);
  await arrow(wrapped);
  assert.equal(wrapped.input.selectionStart, 1, 'further Up keeps the oldest message and caret in place');
  bottom = true;
  await arrow(wrapped, 'ArrowDown'); await arrow(wrapped, 'ArrowDown');
  assert.equal(wrapped.input.value, 'unfinished draft across several lines');
  assert.equal(wrapped.input.selectionStart, 3, 'Down restores the original editing position');
  assert.equal(wrapped.input.scrollTop, 0, 'reveal the restored draft caret on the first line');
  await arrow(wrapped); wrapped.input.value = 'picker write';
  assert.equal(await arrow(wrapped, 'ArrowDown'), false, 'a picker edit ends browsing before Down');
  assert.equal(wrapped.input.value, 'picker write');

  const bounded = fixture();
  for (let i = 0; i < 52; i++) await bounded.send('message ' + i);
  for (let i = 51; i >= 2; i--) { await arrow(bounded); assert.equal(bounded.input.value, 'message ' + i); }
  await arrow(bounded); assert.equal(bounded.input.value, 'message 2', 'only the latest 50 entries remain');
  for (let i = 0; i < 50; i++) await arrow(bounded, 'ArrowDown');
  assert.equal(bounded.input.value, '', 'empty draft restores after walking the whole history');
  const historyReply = fixture(); await historyReply.api.mount(); historyReply.reply('twitch', 'Viewer', 'parent');
  await historyReply.send('@Viewer reply'); await arrow(historyReply);
  assert.equal(historyReply.input.value, '@Viewer reply', 'recall keeps the original visible mention');
  await historyReply.input.fire('keydown', { key: 'Enter' });
  assert.deepEqual(Object.keys(historyReply.commands.at(-1).replies), [], 'old thread IDs are never replayed');
  assert.deepEqual(Array.from(historyReply.commands.at(-1).targets), ['twitch', 'kick']);
  for (const options of [
    { apiResult: { ok: false, reason: 'rejected' } },
    { cheer: { total: 100 } },
    { cheer: { total: 100 }, nativeResult: { ok: false, reason: 'cheer-unconfirmed' } },
    { nativeResult: { ok: false, reason: 'cheer-unconfirmed' } },
    { result: { outcome: 'uncertain' } },
    { send: async () => { throw Error('uncertain'); } },
  ]) {
    const excluded = fixture(options);
    if (options.result || options.send) { excluded.ready(); }
    if (options.nativeResult) excluded.api.setAccounts({ twitch: { connected: false }, kick: { connected: true } });
    await excluded.send('excluded'); excluded.input.value = 'draft';
    assert.equal(await arrow(excluded), false, 'failed, uncertain and paid sends are not added');
    assert.equal(excluded.input.value, 'draft');
  }
  const nativeHistory = fixture(); await nativeHistory.select('kick');
  nativeHistory.api.setAccounts({ twitch: { connected: false }, kick: { connected: false } });
  await nativeHistory.send('native accepted'); await arrow(nativeHistory); assert.equal(nativeHistory.input.value, 'native accepted');
  const partial = fixture({ result: { outcome: 'not-sent' } }); partial.ready();
  await partial.send('accepted by Twitch and Kick'); await arrow(partial); assert.equal(partial.input.value, 'accepted by Twitch and Kick');
  const ytOnly = fixture(); ytOnly.ready(); await ytOnly.select('twitch'); await ytOnly.select('kick');
  await ytOnly.send('YouTube only'); await arrow(ytOnly); assert.equal(ytOnly.input.value, 'YouTube only');
  let finishHistorySend;
  const pending = fixture({ send: () => new Promise(resolve => { finishHistorySend = resolve; }) });
  await pending.send('earlier'); pending.ready();
  const waiting = pending.send('pending'); await flush(); pending.input.value = 'next draft';
  assert.equal(await arrow(pending), false, 'pending sends do not allow history navigation');
  finishHistorySend({ outcome: 'submitted' }); await waiting;
  assert.equal(pending.input.value, 'next draft', 'completion never overwrites the next draft');
  await arrow(pending); assert.equal(pending.input.value, 'pending');
  await arrow(pending, 'ArrowDown'); assert.equal(pending.input.value, 'next draft');
}

async function playbackPerformanceChecks() {
  for (const browser of ['chrome', 'firefox']) for (const platform of ['kick', 'twitch']) {
    let tick;
    const storage = { fcm_settings_v1: { hideNativeChat: true, fontSize: 17, savedAt: 123 } };
    const f = fixture({ browser, platform, storage, settings: { autoOpen: true },
      onInterval(fn, ms) { if (ms === 500) tick = fn; },
    });
    assert.equal(Object.hasOwn(f.FCM.DEFAULT_SETTINGS, 'hideNativeChat'), false,
      'the removed preference has no default on a new installation');
    await f.api.mount(); tick();
    f.api.applyStoredSettings({ ...f.FCM.DEFAULT_SETTINGS, hideNativeChat: true }); tick();
    await f.popout(); tick(); f.api.destroy();
    assert.deepEqual(f.nativeVisibility, [], 'even an older saved true value never hides native chat');
    assert.equal(storage.fcm_settings_v1.hideNativeChat, true, 'no destructive storage migration is needed');
    assert.equal(storage.fcm_settings_v1.fontSize, 17, 'existing preferences are preserved');
    f.FCM.cleanYouTubeLinks = () => ({});
    const restored = f.FCM.readBackup({ format: f.FCM.BACKUP_FORMAT, backupVersion: 1,
      settings: { hideNativeChat: true, fontSize: 18, maxMessages: 600 },
      links: { 'kick:fixture': { channel: 'counterpart', manual: true } },
    });
    assert.equal(restored.ok, true, 'older backups remain importable');
    assert.equal(Object.hasOwn(restored.stores.settings, 'hideNativeChat'), false);
    assert.equal(restored.stores.settings.fontSize, 18);
    assert.equal(restored.stores.settings.maxMessages, 600);
    assert.equal(restored.stores.links['kick:fixture'].channel, 'counterpart');
  }
  for (const file of ['src/options/options.html', 'src/options/options.js', 'src/content/overlay.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /hideNativeChat|Hide the site's own chat/,
      'the removed control has no UI, event binding or runtime consumer');
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'src/options/options.html'), 'utf8'), /id="revealHighlights"/,
    'native card clearance remains configurable');
  for (const browser of ['chrome', 'firefox']) for (const platform of ['kick', 'twitch']) {
    for (const [autoOpen, startCollapsed, autoClaimBonus] of [
      [true, false, true], [true, false, false], [false, false, true],
      [false, false, false], [true, true, true], [true, true, false],
    ]) {
      let tick, reads = 0;
      const stats = { canClaim: false, claimNamed: true, hasPoints: true, points: '10' };
      const f = fixture({ browser, platform, nativeStats: stats,
        settings: { autoOpen, startCollapsed, autoClaimBonus },
        readNativeStats() { reads++; return stats; },
        onInterval(fn, ms) { if (ms === 500) tick = fn; },
      });
      await f.api.mount();
      reads = 0; tick();
      const wanted = (autoOpen && !startCollapsed) || autoClaimBonus ? 1 : 0;
      assert.equal(reads, wanted, 'each tick reads native controls at most once, including hidden/collapsed panels');
      stats.canClaim = true; stats.points = '11'; reads = 0; tick();
      assert.equal(reads, wanted, 'the next tick reads fresh controls and balances');
      assert.equal(f.nativeActions.filter(kind => kind === 'claim').length, autoClaimBonus ? 1 : 0);
      tick();
      assert.equal(f.nativeActions.filter(kind => kind === 'claim').length, autoClaimBonus ? 1 : 0,
        'sharing a reading never repeats a claim');
      stats.canClaim = false; tick(); stats.canClaim = true; stats.claimNamed = false; tick();
      assert.equal(f.nativeActions.filter(kind => kind === 'claim').length, autoClaimBonus ? 1 : 0,
        'unnamed controls are never automatically pressed');
      stats.claimNamed = true; tick();
      assert.equal(f.nativeActions.filter(kind => kind === 'claim').length, autoClaimBonus ? 2 : 0);
      if (autoOpen && !startCollapsed) {
        await f.popout(); reads = 0; tick();
        assert.equal(reads, 1, 'pop-out ticks also share one current reading');
      }
      f.api.destroy();
      const actions = f.nativeActions.length;
      reads = 0;
      tick();
      assert.equal(f.nativeActions.length, actions, 'a cancelled interval cannot claim after teardown');
      assert.equal(reads, 0, 'teardown also prevents a stale tick from reading native controls');
    }

    let resize, reads = 0, serial = 0;
    const frames = new Map();
    class Observer {
      constructor(callback) { resize = callback; }
      observe() {}
      disconnect() {}
    }
    const rect = { top: 60, width: 340, height: 600, get left() { reads++; return 900; } };
    const f = fixture({ browser, platform, chatRect: rect, ResizeObserver: Observer });
    f.window.ResizeObserver = Observer;
    f.window.requestAnimationFrame = fn => { frames.set(++serial, fn); return serial; };
    f.window.cancelAnimationFrame = id => frames.delete(id);
    await f.api.mount(); reads = 0;
    for (let i = 0; i < 1000; i++) resize([]);
    assert.equal(reads, 0, 'startup/player-resize bursts defer placement reads until a frame');
    assert.equal(frames.size, 1, 'a resize burst schedules a single placement pass');
    const frame = () => { const [id, fn] = frames.entries().next().value; frames.delete(id); fn(); };
    frame(); assert.equal(reads, 1);
    reads = 0;
    for (let i = 0; i < 1000; i++) f.window.fire('scroll', { target: f.host });
    assert.equal(frames.size, 0, 'chat autoscroll inside the overlay never requests host-page placement');
    f.window.fire('scroll', { target: { id: 'chatroom-messages' } });
    assert.equal(frames.size, platform === 'kick' ? 0 : 1,
      'Kick message-list autoscroll does not move its outer column; other hosts retain placement');
    if (frames.size) frame();
    reads = 0;
    f.window.fire('scroll', { target: f.document });
    f.window.fire('resize'); resize([]);
    assert.equal(frames.size, 1, 'page scroll, window resize and observer notifications share the frame');
    frame(); assert.equal(reads, 1, 'actual page movement still updates placement');
    f.window.fire('resize'); f.api.destroy();
    assert.equal(frames.size, 0, 'teardown cancels pending placement');
    resize([]); assert.equal(frames.size, 0, 'a late observer callback cannot restart placement');

    const fallback = fixture({ browser, platform, chatRect: rect });
    await fallback.api.mount(); reads = 0;
    fallback.window.fire('scroll', { target: fallback.host });
    assert.equal(reads, 0, 'own-feed scrolling is ignored without animation-frame support too');
    fallback.window.fire('resize'); assert.equal(reads, 1, 'the synchronous compatibility fallback still places');
    fallback.api.destroy();
  }
  // Exercise the existing bar's combinations as well as its shared snapshot.
  for (const platform of ['kick', 'twitch', 'youtube']) {
    let tick;
    const stats = {};
    const f = fixture({ platform, nativeStats: stats, activateResult: false,
      settings: { autoOpen: true, autoClaimBonus: true },
      onInterval(fn, ms) { if (ms === 500) tick = fn; },
    });
    await f.api.mount();
    for (const flag of ['hasPoints', 'hasBits', 'canClaim', 'hasIdentity', 'hasDrops']) {
      Object.keys(stats).forEach(key => delete stats[key]); stats[flag] = true;
      stats.claimNamed = true;
      tick();
      stats.points = '12'; stats.bits = '24'; tick();
      for (const button of f.nodes.get('.fcm-native').children) if (!button.hidden) await button.fire('click');
    }
    f.api.applyStoredSettings({ ...f.FCM.DEFAULT_SETTINGS, theme: 'dark', showNativeStats: false, autoClaimBonus: false });
    tick();
    f.api.destroy();
    f.api.applyStoredSettings({ ...f.FCM.DEFAULT_SETTINGS, theme: 'dark' });
  }
  console.log('Playback placement and per-tick native-control regressions passed.');
}

async function platformFooterChecks() {
  for (const platform of ['twitch', 'kick']) {
    let tick;
    const twitch = platform === 'twitch';
    const stats = { hasPoints: true, points: '17.3K', hasBits: true, bits: '0',
      hasIdentity: true, hasSettings: true, hasCheer: twitch, hasDrops: twitch, hasGifs: true };
    const f = fixture({ platform, nativeStats: stats, settings: { autoOpen: true },
      onInterval(fn, ms) { if (ms === 500) tick = fn; } });
    let opened = 0;
    f.FCM.gifButtonState = () => ({ show: true, tier: 2, title: 'Open GIFs' });
    f.FCM.openNativeGifKeyboard = async () => { opened++; return { ok: true }; };
    await f.api.mount();
    const buttons = selector => f.nodes.get(selector).children.filter(node => node.dataset.kind && !node.hidden);
    const row = () => buttons('.fcm-composer-row');
    const balances = () => buttons('.fcm-native');
    const footer = () => buttons('.fcm-footer');
    const kinds = nodes => nodes.map(node => node.dataset.kind);
    assert.equal(f.input.placeholder, 'Send a message');
    assert.deepEqual(kinds(row()), twitch ? ['identity', 'cheer'] : ['identity']);
    assert.deepEqual(kinds(balances()), twitch ? ['bits', 'points', 'drops'] : ['points', 'bits']);
    assert.deepEqual(kinds(footer()), ['settings']);
    const currency = balances().find(btn => btn.dataset.kind === 'bits');
    const points = balances().find(btn => btn.dataset.kind === 'points');
    assert.match(currency.title, twitch ? /Power-ups & Rewards/ : /Send KICKs/);
    assert.match(currency['aria-label'], /0/);
    assert.ok(currency.children.some(el => el.textContent === '0'), 'zero is a real balance');
    assert.match(points.title, /Channel Points/);
    f.input.value = 'Draft';
    const controls = [...row(), ...balances(), ...footer()];
    for (const button of controls) {
      assert.equal(button['aria-label'], button.title);
      assert.match(button.innerHTML, /<svg/);
      assert.doesNotMatch(button.innerHTML, /Channel Points|Chat Identity|Bits|Kicks|Drops|Settings/);
      await button.fire('click');
    }
    assert.deepEqual(f.nativeActions, kinds(controls));
    assert.equal(f.input.value, 'Draft');
    assert.equal(f.commands.filter(cmd => cmd.cmd === 'send').length, 0);
    assert.deepEqual(f.nativeSends, []);
    assert.equal(f.gifButton().title, 'Open GIFs');
    if (twitch) {
      await f.gifButton().fire('click');
      assert.equal(opened, 1, 'picker GIF control still opens the native keyboard');
      assert.equal(f.pickerCloses(), 1);
      assert.equal(f.input.value, 'Draft');
      stats.identityIcon = 'https://static-cdn.jtvnw.net/badges/v1/badge/1';
      stats.pointsIcon = 'https://static-cdn.jtvnw.net/channel-points-icons/test.png';
      tick();
      const badge = row()[0].children.find(node => node.tagName === 'IMG');
      assert.equal(badge.src, stats.identityIcon);
      assert.equal(badge.referrerPolicy, 'no-referrer');
      assert.equal(points.children.find(node => node.tagName === 'IMG').src, stats.pointsIcon);
      await badge.fire('error');
      assert.equal(badge.isConnected, false, 'broken artwork leaves the default icon');
      stats.pointsIcon = '';
      stats.identityIcon = '';
      tick();
      assert.ok(!points.children.some(node => node.tagName === 'IMG'));
    }
    if (!twitch) {
      // Keep the Kicks slot stable when Kick temporarily removes the
      // menu, sends a separate readout, or omits the zero balance.
      for (const [hasBits, bits, expected] of [
        [false, '0', '0'], [false, '42', '42'], [false, '', '0'],
        [true, '', '0'], [true, '12', '12'], [true, '0', '0'],
      ]) {
        Object.assign(stats, { hasBits, bits });
        tick();
        assert.deepEqual(kinds(balances()), ['points', 'bits']);
        assert.equal(balances()[1], currency, 'same button survives native changes');
        assert.ok(!currency.disabled, 'Send KICKs stays clickable regardless of balance or the last menu snapshot');
        const count = f.nativeActions.length;
        await currency.fire('click');
        assert.deepEqual(f.nativeActions.slice(count), ['bits'], 'every click looks up the Kick menu once');
        assert.ok(currency.children.some(el => el.textContent === expected));
        assert.equal(currency.title.includes('balance unavailable'), !bits);
        assert.equal(currency.title, currency['aria-label']);
      }
      stats.hasPoints = false;
      stats.hasBits = false;
      delete stats.bits;
      tick();
      assert.deepEqual(kinds(balances()), ['bits'], 'Kicks remains even without native controls');
      assert.ok(currency.children.some(el => el.textContent === '0'));
      assert.ok(!currency.disabled);
      f.options.activateResult = false;
      await currency.fire('click');
      assert.match(f.nodes.get('.fcm-toast').textContent, /Send KICKs.*unavailable/);
      assert.equal(f.input.value, 'Draft');
      f.options.activateResult = true;
      await currency.fire('click');
      assert.deepEqual(f.nativeActions.slice(-2), ['bits', 'bits'], 'a failed lookup leaves the shortcut ready');
      stats.hasPoints = stats.hasBits = true;
    }
    stats.hasDrops = false;
    stats.canClaim = true;
    stats.bits = '15';
    stats.points = '';
    tick();
    assert.equal(currency, balances().find(btn => btn.dataset.kind === 'bits'), 'refresh keeps keyboard focus');
    assert.match(currency.title, /15/);
    assert.doesNotMatch(points.title, /17.3K/);
    assert.deepEqual(kinds(balances()), twitch ? ['bits', 'points', 'claim'] : ['points', 'bits', 'claim']);
    await balances().at(-1).fire('click');
    assert.equal(f.nativeActions.at(-1), 'claim');
    f.api.applyStoredSettings({ ...f.FCM.DEFAULT_SETTINGS, showNativeStats: false, autoClaimBonus: false });
    tick();
    assert.deepEqual(kinds(balances()), []);
    assert.doesNotMatch(currency.title, /15/, 'hidden balances also clear their accessible labels');
    assert.ok(!currency.children.some(el => el.textContent === '15'), 'hidden controls do not keep balance text');
    assert.deepEqual(kinds(footer()), ['settings']);
    assert.equal(row()[0].dataset.kind, 'identity');
    stats.hasSettings = stats.hasIdentity = stats.hasCheer = false;
    tick();
    assert.deepEqual(footer(), []);
    assert.deepEqual(row(), []);
    f.api.destroy();
  }
}

async function run() {
  await platformFooterChecks();
  const reader = () => {};
  const kick = fixture({ platform: 'kick', beforeEmotePicker: reader });
  await kick.api.mount();
  assert.equal(kick.beforeEmotePicker(), reader, 'the Kick tab supplies its own emote reader to the composer');
  kick.api.destroy();
  assert.match(fs.readFileSync(path.join(ROOT, 'src/content/overlay.js'), 'utf8'),
    /class="fcm-input"[^>]*spellcheck="true"/,
    'issue #83: the editable composer explicitly enables browser spelling suggestions');
  await playbackPerformanceChecks();
  for (const browser of ['chrome', 'firefox']) for (const platform of ['twitch', 'kick']) for (const pip of [false, true]) {
    const f = fixture({ browser, platform, pip }); await f.api.mount();
    await f.popout(pip);
    const popup = f.popups[0];
    const title = `${f.FCM.PLATFORM_META[platform].name}/example — merged chat`;
    assert.equal(popup.document.title, title);
    assert.equal(popup.url, pip ? 'pip' : `blob:https://fixture.test/1#friendly-chat/${platform}/example`);
    assert.equal(f.blobUrls.length, pip ? 0 : 1);
    assert.equal(f.revokedUrls.length, pip ? 0 : 1, 'temporary document resources are released after load');
    if (!pip) assert.doesNotMatch(await f.blobUrls[0].text(), /<script|src=/i, 'pop-out document contains no script or external resources');
    await f.popout();
    f.api.destroy();
  }
  for (const options of [{ popupBlocked: true }, { popupThrow: true }, { noLoad: true }, { noLoad: true, closeThrows: true }]) {
    const f = fixture(options); await f.api.mount();
    const parent = f.host.parentNode;
    await f.popout();
    if (options.noLoad) {
      await f.popout(); assert.equal(f.popups.length, 1, 'opening twice cannot create competing windows');
      f.timers.find(timer => timer.ms === 5000).fn(); await flush();
    }
    assert.equal(f.host.parentNode, parent, 'failed pop-outs leave the existing panel on its page');
    assert.equal(f.revokedUrls.length, 1, 'blocked and failed windows release their blob URL');
    assert.match(f.nodes.get('.fcm-toast').textContent, options.popupBlocked ? /Allow pop-ups/ : /would not open/);
  }
  for (const closeThrows of [false, true]) {
    const f = fixture({ noLoad: true, closeThrows }); await f.api.mount();
    await f.popout(); f.api.destroy(); f.popups[0].fire('load'); await flush();
    assert.equal(f.host.isConnected, false, 'teardown during loading never revives the panel');
  }
  const closed = fixture({ closedOnLoad: true }); await closed.api.mount();
  const parent = closed.host.parentNode; await closed.popout();
  assert.equal(closed.host.parentNode, parent, 'closing during loading never moves the panel');
  const collapsedPopup = fixture({ storage: { fcm_settings_v1: { startCollapsed: true } } });
  await collapsedPopup.api.mount(); await collapsedPopup.popout();
  assert.equal(collapsedPopup.nodes.get('.fcm-panel').classList.contains('fcm-collapsed'), false,
    'a loaded popup expands a previously collapsed panel');
  for (const browser of ['chrome', 'firefox']) {
    const paid = fixture({ browser, cheer: { total: 100 } });
    await paid.api.mount(); paid.ready();
    await paid.send('Cheer100 hello');
    assert.deepEqual(paid.nativeSends, ['Cheer100 hello']);
    assert.equal(paid.commands.filter(command => command.cmd === 'send').length, 0, 'a Cheer never fans out through an API');
    assert.deepEqual(paid.youtubeSends, [], 'a Cheer never goes to YouTube');
    assert.equal(paid.target('kick').dataset.on, 'true', 'paid routing leaves ordinary destinations selected');
    paid.options.cheer = null;
    await paid.send('ordinary message');
    assert.deepEqual(Array.from(paid.commands.at(-1).targets), ['twitch', 'kick']);
    assert.deepEqual(paid.youtubeSends, ['ordinary message'], 'the next ordinary message uses the selected destinations');
    const unavailable = fixture({ browser, cheer: { total: 100 }, emoteHome: 'kick' });
    unavailable.ready(); unavailable.state({ ...READY, available: false });
    await unavailable.send('Cheer100');
    assert.deepEqual(unavailable.nativeSends, [], 'a Kick exclusive cannot accompany a Twitch Cheer');
    assert.equal(unavailable.input.value, 'Cheer100');
    assert.deepEqual(unavailable.youtubeSends, []);
    const wrongHost = fixture({ browser, platform: 'kick', cheer: { total: 100 } });
    wrongHost.ready(); await wrongHost.send('Cheer100');
    assert.deepEqual(wrongHost.nativeSends, []);
    assert.deepEqual(wrongHost.youtubeSends, []);
    assert.equal(wrongHost.commands.filter(command => command.cmd === 'send').length, 0);
    const uncertain = fixture({ browser, cheer: { total: 100 }, nativeResult: { ok: false, reason: 'cheer-unconfirmed' } });
    uncertain.ready(); await uncertain.send('Cheer100');
    assert.equal(uncertain.input.value, '', 'an uncertain paid submission is never restored for retry');
    assert.equal(uncertain.commands.filter(command => command.cmd === 'send').length, 0);
    assert.deepEqual(uncertain.youtubeSends, []);
    const kicks = fixture({ browser, platform: 'kick', nativeStats: { hasBits: true, bits: '500' } });
    await kicks.api.mount(); kicks.ready();
    const chip = kicks.nodes.get('.fcm-native').children.find(node => node.dataset.kind === 'bits');
    assert.ok(chip, 'the Kicks control is available');
    await chip.fire('click');
    assert.deepEqual(kicks.nativeActions, ['bits'], 'Kicks opens only the host native gift control');
    assert.equal(kicks.commands.filter(command => command.cmd === 'send').length, 0);
    assert.deepEqual(kicks.nativeSends, []); assert.deepEqual(kicks.youtubeSends, []);
  }
  await collapseChecks();
  await collapsePersistenceChecks();
  await youtubePreferenceChecks();
  const peek = fixture(); await peek.api.mount();
  let lookups = 0;
  peek.FCM.findEmote = () => { lookups++; return { url: 'https://wrong.test/twitch.png', source: 'Twitch' }; };
  peek.FCM.largerEmoteUrl = value => value;
  for (const platform of ['youtube', 'twitch', 'kick', 'other']) {
    const img = peek.element('img'); img.className = 'fcm-emote ' + platform + '-emote';
    img.getAttribute = key => ({ alt: ':same:', src: 'https://yt3.ggpht.com/fixture=s48' })[key];
    img.closest = () => img;
    if (platform !== 'youtube') peek.FCM.findEmote = () => { lookups++; return null; };
    await peek.nodes.get('.fcm-panel').fire('mouseover', { target: img });
    peek.timers.findLast(item => item.ms === 1000).fn();
    assert.equal(peek.nodes.get('.fcm-emote-peek-img').src, 'https://yt3.ggpht.com/fixture=s48');
    assert.equal(peek.nodes.get('.fcm-emote-peek-img').referrerPolicy, platform === 'youtube' ? 'no-referrer' : '');
    assert.equal(peek.nodes.get('.fcm-emote-peek-from').textContent, platform === 'other' ? '' : platform[0].toUpperCase() + platform.slice(1).replace('outube', 'ouTube'));
    if (platform === 'youtube') assert.equal(lookups, 0, 'YouTube previews cannot resolve a same-named emote from another platform');
  }
  peek.ready(); assert.equal(peek.youtubeIdentities.at(-1), '@Viewer');
  peek.api.destroy(); assert.equal(peek.youtubeIdentities.at(-1), '');

  await historyChecks();
  const cards = [];
  const clips = fixture({ onClip: (row, clip) => cards.push({ row, clip }) });
  await clips.api.mount();
  const find = clips.FCM.findClipLinks;
  let parsed = 0;
  clips.FCM.findClipLinks = text => { parsed++; return find(text); };
  clips.api.chat({ platform: 'kick', text: 'ordinary chat with many words and emotes' });
  assert.equal(parsed, 0, 'skip clip parsing when a message cannot contain a clip URL');
  const msg = { platform: 'twitch', text: 'https://clips.twitch.tv/FixtureOne' };
  clips.api.chat(msg);
  clips.api.batch([msg, { ...msg, text: 'https://clips.twitch.tv/FixtureTwo' }]);
  const requests = clips.commands.filter(c => c.cmd === 'clip');
  assert.equal(requests.length, 2, 'live and replayed rows share each lookup');
  const metadata = { url: msg.text, thumbnail: 'https://example.test/preview.jpg' };
  clips.api.clipResult(requests[0].id, metadata);
  clips.api.clipResult(requests[1].id, null);
  await flush();
  assert.deepEqual(cards.map(c => c.clip), [metadata, metadata], 'only valid results reach the feed');
  assert.notEqual(cards[0].row, cards[1].row, 'each preview is delivered to its own row');
  clips.api.destroy();
  const mod = fixture(); await mod.api.mount();
  for (const [action, feedback] of Object.entries({
    pin: 'Pinning that message', unpin: 'Unpinning that message', timeout: 'Timing Viewer out',
    delete: 'Deleting that message', ban: 'Banning Viewer', unban: 'Lifting the ban on Viewer',
  })) {
    mod.moderate(action);
    assert.equal(mod.commands.at(-1).action, action);
    assert.equal(mod.nodes.get('.fcm-toast').textContent, feedback + '…');
  }
  mod.api.destroy();
  const noticeElement = { isConnected: true, getBoundingClientRect: () => ({ top: 70, bottom: 122, height: 52 }) };
  const notice = fixture({ nativeCards: { elements: [noticeElement], top: 70, bottom: 122, left: 0, right: 360, height: 52 } });
  await notice.api.mount();
  assert.ok(notice.nativeCardQueries.includes(false), 'highlights-off still queries native notifications');
  assert.deepEqual(notice.nativeVisibility, [], 'notifications and native chat remain visible without overrides');
  for (const manual of [false, true]) for (const noticeBottom of [0, 122, 300]) {
    const rect = { top: 60, left: 0, width: 360, height: 180 };
    const bottom = noticeBottom || 122;
    const element = { isConnected: true, getBoundingClientRect: () => ({ top: 70, bottom, height: bottom - 70 }) };
    const short = fixture({ chatRect: rect,
      storage: { fcm_geometry_v1: { twitch: { manual, ...rect } } },
      nativeCards: { elements: [element], top: 70, bottom, left: 0, right: 360, noticeBottom } });
    await short.api.mount();
    assert.equal(short.nodes.get('.fcm-panel').style.top, `${noticeBottom || 60}px`, 'notifications outrank the panel floor; optional highlights retain it');
    assert.equal(short.nodes.get('.fcm-panel').style.height, `${Math.max(0, 240 - (noticeBottom || 60))}px`);
    short.options.nativeCards = null;
    short.api.applyStoredSettings({ ...short.FCM.DEFAULT_SETTINGS, revealHighlights: false });
    assert.equal(short.nodes.get('.fcm-panel').style.top, '60px', 'removing a notice restores saved placement');
    assert.equal(short.nodes.get('.fcm-panel').style.height, '180px', 'temporary clearance never overwrites saved height');
  }
  const css = fs.readFileSync(path.join(ROOT, 'src/content/overlay.css'), 'utf8');
  const selectedStyle = css.match(/\.fcm-target\[data-platform="youtube"\]\[data-on="true"\]\s*\{([^}]+)\}/)?.[1];
  assert.ok(selectedStyle, 'selected YouTube sending has its own platform highlight');
  for (const [property, token] of [['color', 'text'], ['background', 'dim'], ['border-color', 'border']]) {
    assert.ok(selectedStyle.includes(`${property}: var(--youtube-${token})`), `YouTube selection styles ${property}`);
    for (const theme of [/\.fcm-root\s*\{([^}]+)\}/, /\.fcm-root\[data-theme="light"\]\s*\{([^}]+)\}/]) {
      assert.ok(css.match(theme)[1].includes(`--youtube-${token}:`), `both themes define the YouTube ${token} color`);
    }
  }
  for (const browser of ['chrome', 'firefox']) {
    for (const platform of ['twitch', 'kick']) {
      for (const noBody of [false, true]) {
        const mounted = fixture({ browser, platform, noBody });
        await mounted.api.mount();
        const pageParent = () => browser === 'firefox' && mounted.document.body
          ? mounted.document.body : mounted.document.documentElement;
        assert.equal(mounted.host.parentNode, pageParent(), `${browser}/${platform}/${noBody}: mount uses the browser's editable page parent`);
        mounted.input.value = 'preserved draft';
        await mounted.popout();
        assert.equal(mounted.host.parentNode, mounted.popups[0].document.body, 'the actual host moves into the popup body');
        await mounted.popout();
        assert.equal(mounted.host.parentNode, pageParent(), 'the dock button restores the editable page parent');
        assert.equal(mounted.popups[0].closed, true);
        assert.equal(mounted.input.value, 'preserved draft');
        await mounted.popout();
        mounted.popups[1].close();
        assert.equal(mounted.host.parentNode, pageParent(), 'closing a popup restores the editable page parent');
        await mounted.popout();
        mounted.document.body = mounted.element('body');
        mounted.window.fire('pagehide');
        assert.equal(mounted.host.parentNode, pageParent(), 'returning resolves the current body, including a body created after mount');
        assert.equal(mounted.popups[2].closed, true);
        assert.equal(mounted.input.value, 'preserved draft');
        await mounted.popout();
        pageParent().appendChild(mounted.host);
        mounted.popups[3].close();
        assert.equal(mounted.host.parentNode, pageParent(), 'returning is safe when the host is already docked');
        assert.equal(pageParent().children.filter(child => child === mounted.host).length, 1);
        await mounted.popout();
        const lastPopup = mounted.popups[4];
        mounted.api.destroy();
        lastPopup.fire('pagehide');
        assert.equal(lastPopup.closed, true);
        assert.equal(mounted.host.isConnected, false, 'a popup closing during teardown never resurrects its overlay');
        assert.equal(mounted.document.documentElement.children.includes(mounted.host), false);
        assert.equal(mounted.document.body.children.includes(mounted.host), false);
      }
    }
  }
  const recent = fixture(); await recent.api.mount();
  await recent.send('Kappa');
  assert.deepEqual(recent.recentRecords, [{ text: 'Kappa', platforms: ['twitch', 'kick'] }]);
  assert.deepEqual(Array.from(recent.recentHooks[0].getPlatforms()), ['twitch', 'kick']);
  assert.equal(recent.recentHooks[0].getSettings().showRecentEmotes, true);
  recent.api.setEmotes('twitch', 'native', {});
  recent.api.applyStoredSettings({ showRecentEmotes: false });
  assert.equal(recent.recentHooks[0].getSettings().showRecentEmotes, false);
  recent.api.destroy();
  const failedRecent = fixture({ apiResult: { ok: false } }); await failedRecent.api.mount(); await failedRecent.send('Kappa');
  assert.equal(failedRecent.recentRecords.length, 0);
  const partialRecent = fixture({ apiResults: { twitch: { ok: true }, kick: { ok: false } } });
  await partialRecent.api.mount(); await partialRecent.send('Kappa');
  assert.deepEqual(partialRecent.recentRecords[0].platforms, ['twitch'], 'failed destinations do not update their recents');
  const narrowedRecent = fixture({ emoteHome: 'kick' }); await narrowedRecent.api.mount();
  await narrowedRecent.send('KEKW');
  assert.deepEqual(narrowedRecent.recentRecords[0].platforms, ['kick'], 'emote-only routing also scopes recents');
  const nativeRecent = fixture({ platform: 'kick' }); await nativeRecent.api.mount();
  nativeRecent.api.setAccounts({ twitch: { connected: true }, kick: { connected: false } });
  await nativeRecent.send('KEKW');
  assert.deepEqual(nativeRecent.recentRecords[0].platforms.sort(), ['kick', 'twitch']);
  const paidRecent = fixture({ cheer: { total: 100 } }); await paidRecent.api.mount(); await paidRecent.send('Cheer100');
  assert.equal(paidRecent.recentRecords.length, 0);
  const f = fixture();
  assert.equal(f.target('youtube').disabled, true);
  f.ready();
  assert.equal(f.target('youtube').dataset.on, 'true', 'a ready signed-in YouTube composer selects itself');
  assert.equal(f.target('youtube').children[1].textContent, 'as @Viewer');
  await f.target('youtube').fire('click', { isTrusted: false });
  assert.equal(f.target('youtube').dataset.on, 'true');
  assert.equal(f.target('youtube').dataset.on, 'true');
  await f.send('hello', { isTrusted: false });
  assert.equal(f.youtubeSends.length, 0); assert.equal(f.commands.length, 0);
  await f.send('hello');
  assert.deepEqual(f.youtubeSends, ['hello']);
  assert.deepEqual(Array.from(f.commands.at(-1).targets), ['twitch', 'kick']);
  assert.equal(f.input.value, '');
  assert.equal(f.messages.length, 0, 'successful mixed sends do not add a system status row');
  assert.deepEqual(f.writes, [], 'automatic YouTube selection does not persist a preference');
  await f.select('youtube');
  assert.equal(f.target('youtube').dataset.on, 'false');
  f.ready();
  assert.equal(f.target('youtube').dataset.on, 'false', 'readiness updates preserve manual deselection');
  f.state({ ...READY, available: false, reason: 'busy' }); f.ready();
  assert.equal(f.target('youtube').dataset.on, 'false', 'busy recovery preserves manual deselection');
  f.state({ ...READY, available: false, reason: 'restricted' }); f.ready();
  assert.equal(f.target('youtube').dataset.on, 'false', 'restriction recovery preserves manual deselection');
  f.state({ ...READY, sourceId: 'replacement' });
  assert.equal(f.target('youtube').dataset.on, 'false', 'a new connection retains this channel\'s explicit off choice');
  f.state({ ...READY, accountLabel: '' });
  assert.equal(f.target('youtube').dataset.on, 'false', 'a missing account cannot be selected automatically');
  f.state({ ...READY, sourceId: '' });
  assert.equal(f.target('youtube').dataset.on, 'false', 'a missing source cannot be selected automatically');
  const noYouTube = fixture({ noYouTube: true });
  assert.equal(noYouTube.target('youtube'), undefined);
  const synchronous = fixture({ synchronousState: true });
  assert.equal(synchronous.target('youtube').disabled, false, 'an initial state emitted during construction is safe');
  assert.equal(synchronous.target('youtube').dataset.on, 'true');
  for (const browser of ['chrome', 'firefox']) {
    const access = fixture({ browser });
    access.input.value = 'keep this draft';
    for (const value of ['unknown', 'needed', 'granted', 'denied', 'unsupported', 'error', 'requesting', 'reloading', 'failed', '']) {
      access.state({ ...READY, available: false, reason: 'signed-out', accountLabel: '', access: value });
      const canSetup = browser === 'firefox' && ['needed', 'denied', 'error'].includes(value);
      const canCancel = browser === 'firefox' && ['requesting', 'reloading'].includes(value);
      assert.equal(access.target('youtube').disabled, !(canSetup || canCancel), `${browser}/${value} exposes setup actions only when appropriate`);
      assert.equal(access.target('youtube').children[1].textContent, canCancel ? 'cancel setup' : canSetup ? 'enable sending' : 'sign in on YouTube');
      if (browser === 'firefox' && value) assert.match(access.target('youtube').title, value === 'failed' ? /Remove and add YouTube chat/ : /Firefox/);
      const before = access.accessSetups.length;
      const beforeClose = access.accessCloses.length;
      await access.target('youtube').fire('click', { isTrusted: false });
      assert.equal(access.accessSetups.length, before, 'synthetic clicks cannot open access setup');
      assert.equal(access.accessCloses.length, beforeClose, 'synthetic clicks cannot cancel access setup');
      await access.select('youtube');
      assert.equal(access.accessSetups.length, before + Number(canSetup));
      assert.equal(access.accessCloses.length, beforeClose + Number(canCancel));
      assert.equal(access.target('youtube').dataset.on, 'false', 'opening access setup never selects a destination');
      assert.equal(access.input.value, 'keep this draft');
      assert.deepEqual(access.youtubeSends, []);
      assert.deepEqual(access.commands, []);
      assert.deepEqual(access.writes, []);
    }
    access.state({ ...READY, access: 'needed' });
    const setups = access.accessSetups.length;
    assert.equal(access.target('youtube').dataset.on, 'true', 'a ready composer is selected after access setup');
    assert.equal(access.accessSetups.length, setups);
    access.state({ ...READY, available: false, reason: 'composer-unavailable', access: 'needed' });
    assert.equal(access.target('youtube').dataset.on, 'false', 'setup readiness cannot retain an earlier sending choice');
    const oldSetup = access.target('youtube');
    access.api.destroy(); await oldSetup.fire('click');
    assert.equal(access.accessSetups.length, setups, 'a destroyed setup button cannot open a frame');
  }
  const failedSetup = fixture({ browser: 'firefox', accessSetup: false });
  failedSetup.state({ ...READY, available: false, access: 'needed' });
  await failedSetup.select('youtube');
  assert.match(failedSetup.nodes.get('.fcm-toast').textContent, /could not open.*try again/i);
  assert.equal(failedSetup.target('youtube').dataset.on, 'false');
  const setupReply = fixture({ browser: 'firefox' }); await setupReply.api.mount();
  setupReply.reply('twitch');
  setupReply.state({ ...READY, available: false, access: 'requesting' });
  setupReply.input.value = 'keep reply draft';
  const oldCancel = setupReply.target('youtube');
  await setupReply.select('youtube');
  assert.equal(setupReply.nodes.get('.fcm-targets').dataset.locked, 'true', 'cancelling setup does not cancel a platform-scoped reply');
  assert.equal(setupReply.input.value, 'keep reply draft');
  setupReply.state({ ...READY, available: false, access: 'granted', reason: 'busy' });
  await oldCancel.fire('click');
  assert.equal(setupReply.accessCloses.length, 1, 'stale setup controls cannot cancel a busy native send');
  setupReply.state({ ...READY, access: 'requesting' });
  await setupReply.select('youtube');
  assert.equal(setupReply.accessCloses.length, 1, 'an available composer retains the normal target/reply action');
  setupReply.state({ ...READY, available: false, access: 'reloading' });
  const destroyedCancel = setupReply.target('youtube');
  setupReply.api.destroy(); await destroyedCancel.fire('click');
  assert.equal(setupReply.accessCloses.length, 1);
  const states = fixture();
  states.state({ ...READY, available: false, reason: 'signed-out', accountLabel: '' });
  assert.match(states.target('youtube').children[1].textContent, /sign in/);
  await states.select('youtube');
  assert.equal(states.target('youtube').dataset.on, 'false');
  states.ready();
  states.state({ ...READY, available: false, reason: 'busy' });
  assert.equal(states.target('youtube').dataset.on, 'true', 'a busy interval keeps the same authorized account selected');
  assert.equal(states.target('youtube').disabled, true);
  await states.send(); assert.equal(states.youtubeSends.length, 0);
  states.ready(); assert.equal(states.target('youtube').dataset.on, 'true');
  for (const replacement of [{ ...READY, sourceId: 'other:run:1' }, { ...READY, accountLabel: '@Other' },
    { ...READY, available: false, reason: 'restricted' }]) {
    states.state(replacement);
    assert.equal(states.target('youtube').dataset.on, String(replacement.available), 'only a ready replacement is selected');
    states.ready();
  }
  states.state({ ...READY, accountLabel: '' });
  assert.equal(states.target('youtube').children[1].textContent, 'unavailable');
  await states.select('youtube');
  assert.match(states.nodes.get('.fcm-sendnote').title, /signed-in YouTube account/);
  const staleButton = states.target('youtube');
  states.api.destroy(); states.state(READY); await staleButton.fire('click');
  await states.send(); assert.equal(states.youtubeSends.length, 0);

  const length = fixture(); length.ready();
  for (const text of ['x'.repeat(201), 'text\u0000suffix', 'text\u0085suffix']) {
    await length.send(text);
    assert.equal(length.youtubeSends.length, 0); assert.equal(length.commands.length, 0);
    assert.equal(length.input.value, text, 'invalid mixed sends preserve the original draft without sending elsewhere');
  }
  length.input.value = 'hello'; await length.button.events.get('click')[0]();
  assert.equal(length.youtubeSends.length, 0, 'a missing event cannot authorize YouTube');
  await length.send('x'.repeat(200)); assert.equal(length.youtubeSends[0].length, 200);
  length.input.value = ''; await length.button.fire('click');
  assert.equal(length.youtubeSends.length, 1);
  length.button.disabled = true; await length.send('second');
  assert.equal(length.youtubeSends.length, 1, 'in-flight Send is not submitted twice');

  const only = fixture(); only.ready();
  await only.select('twitch'); await only.select('kick');
  assert.deepEqual(only.writes.map(patch => Array.from(Object.values(patch)[0]['twitch:example'])), [['kick']]);
  await only.select('youtube'); assert.equal(only.target('youtube').dataset.on, 'true', 'cannot disable the only target');
  assert.match(only.nodes.get('.fcm-sendnote').textContent, /sending to YouTube$/);
  await only.send('youtube only');
  assert.deepEqual(only.youtubeSends, ['youtube only']); assert.equal(only.commands.length, 0);
  assert.equal(only.messages.length, 0, 'successful YouTube-only sends do not add a system status row');
  only.state({ available: false, reason: 'composer-unavailable', accountLabel: '', sourceId: '' });
  await only.send('do not reroute');
  assert.equal(only.commands.length, 0); assert.equal(only.input.value, 'do not reroute');

  for (const [emoteHome, reason] of [['conflict', /different platforms/], ['kick', /Kick/]]) {
    const blocked = fixture({ emoteHome }); blocked.ready();
    await blocked.select('kick');
    assert.match(blocked.nodes.get('.fcm-sendnote').textContent, reason);
    await blocked.send('great KEKW');
    assert.match(blocked.nodes.get('.fcm-toast').textContent, reason);
    assert.equal(blocked.input.value, 'great KEKW');
    assert.deepEqual([...blocked.commands, ...blocked.nativeSends, ...blocked.youtubeSends], []);
  }
  const narrowed = fixture({ emoteHome: 'twitch' }); narrowed.ready();
  await narrowed.send('nice Kappa');
  assert.equal(narrowed.youtubeSends.length, 0);
  assert.deepEqual(Array.from(narrowed.commands[0].targets), ['twitch']);
  const native = fixture(); native.ready();
  native.api.setAccounts({ twitch: { connected: false }, kick: { connected: false } });
  await native.send('mixed native');
  assert.deepEqual(native.nativeSends, ['mixed native']); assert.deepEqual(native.youtubeSends, ['mixed native']);

  for (const [outcome, restore] of [['submitted', false], ['not-sent', true], ['uncertain', false]]) {
    const result = fixture({ result: { outcome }, apiResult: { ok: false, reason: 'network' } });
    result.ready(); await result.send('original');
    assert.equal(result.input.value, restore ? 'original' : '', `${outcome} restoration follows confirmed handoff state`);
    assert.equal(result.youtubeSends.length, 1, 'no automatic retry');
    if (outcome === 'uncertain') assert.ok(result.messages.some(text => /could not be confirmed/.test(text)));
  }
  const notSent = fixture({ result: { outcome: 'not-sent' } });
  notSent.ready(); await notSent.select('twitch'); await notSent.select('kick');
  await notSent.send(); assert.match(notSent.nodes.get('.fcm-toast').textContent, /YouTube did not submit/);
  const uncertain = fixture({ send: async () => { throw Error('transport closed'); } });
  uncertain.ready(); await uncertain.select('twitch'); await uncertain.select('kick');
  await uncertain.send(); assert.equal(uncertain.input.value, '');
  assert.match(uncertain.nodes.get('.fcm-toast').textContent, /could not be confirmed/);
  const malformed = fixture({ send: async () => null });
  malformed.ready(); await malformed.send();
  assert.ok(malformed.messages.some(text => /could not be confirmed/.test(text)));

  let finish;
  const pending = fixture({ send: () => new Promise(resolve => { finish = resolve; }) });
  pending.ready();
  const submitted = pending.send('first'); await flush();
  pending.input.value = 'new draft'; finish({ outcome: 'not-sent' }); await submitted;
  assert.equal(pending.input.value, 'new draft', 'a result never overwrites a newer draft');
  const changed = fixture(); changed.ready();
  const dispatched = changed.send('old account'); changed.state({ ...READY, sourceId: 'new:run:1' });
  await dispatched; assert.equal(changed.youtubeSends.length, 0, 'a source switch before dispatch cannot send as the new account');
  const unavailable = fixture(); unavailable.ready();
  const unavailableSend = unavailable.send(); unavailable.state({ ...READY, available: false, reason: 'busy' });
  await unavailableSend; assert.equal(unavailable.youtubeSends.length, 0);
  const replies = fixture(); await replies.api.mount(); replies.ready();
  replies.reply('twitch'); await replies.send('reply only');
  assert.equal(replies.youtubeSends.length, 0, 'a reply never inherits the YouTube selection');
  assert.deepEqual(Array.from(replies.commands.at(-1).targets), ['twitch']);
  replies.reply('kick'); await replies.select('youtube');
  assert.match(replies.nodes.get('.fcm-toast').textContent, /Reply cancelled/);
  await replies.input.fire('keydown', { key: 'Enter', shiftKey: true });
  replies.input.value = 'typed'; await replies.input.fire('keydown', { key: 'Enter' });
  assert.deepEqual(replies.youtubeSends, ['typed']);
  for (const reject of [false, true]) {
    let resolveLate, rejectLate;
    const closing = fixture({ send: () => new Promise((resolve, fail) => { resolveLate = resolve; rejectLate = fail; }) });
    closing.ready();
    const result = closing.send('leaving'); await flush();
    const before = closing.messages.length;
    closing.api.destroy();
    if (reject) rejectLate(Error('gone')); else resolveLate({ outcome: 'uncertain' });
    await result;
    assert.equal(closing.messages.length, before, 'late send results cannot repopulate a destroyed feed');
    assert.equal(closing.input.value, '', 'teardown cannot restore an uncertain draft');
  }
  for (const browser of ['chrome', 'firefox']) {
    const ytReply = fixture({ browser }); await ytReply.api.mount(); ytReply.ready();
    await ytReply.select('youtube');
    ytReply.reply('twitch', 'TwitchViewer', 'tw-parent');
    ytReply.reply('youtube', 'ViewerYT', 'must-not-thread');
    assert.equal(ytReply.target('twitch').dataset.on, 'false');
    assert.equal(ytReply.target('youtube').dataset.on, 'true');
    assert.match(ytReply.nodes.get('.fcm-reply').innerHTML, /ViewerYT.*YouTube/);
    await ytReply.send('@ViewerYT hello');
    assert.deepEqual(ytReply.youtubeSends, ['@ViewerYT hello']);
    assert.equal(ytReply.commands.filter(c => c.cmd === 'send').length, 0, 'YouTube replies never reach Twitch or Kick');
    ytReply.reply('youtube', 'ViewerYT');
    await ytReply.send('@ViewerYT synthetic', { isTrusted: false });
    assert.equal(ytReply.youtubeSends.length, 1);
    await ytReply.send('@ViewerYT ' + 'x'.repeat(200));
    assert.equal(ytReply.youtubeSends.length, 1, 'the mention counts toward the native length limit');
    ytReply.state({ ...READY, available: false, reason: 'restricted' });
    await ytReply.send('@ViewerYT waiting');
    assert.equal(ytReply.input.value, '@ViewerYT waiting');
    assert.equal(ytReply.youtubeSends.length, 1);
    ytReply.ready(); await ytReply.send('@ViewerYT resumed');
    assert.equal(ytReply.youtubeSends.at(-1), '@ViewerYT resumed');
    for (const changedState of [{ ...READY, sourceId: 'new-source' }, { ...READY, accountLabel: '@NewAccount' }]) {
      ytReply.ready(); ytReply.reply('youtube', 'ViewerYT'); ytReply.state(changedState);
      const count = ytReply.youtubeSends.length;
      await ytReply.send('@ViewerYT old reply');
      assert.equal(ytReply.youtubeSends.length, count);
      assert.equal(ytReply.input.value, '@ViewerYT old reply');
      assert.match(ytReply.nodes.get('.fcm-toast').textContent, /Select the recipient again/);
      ytReply.reply('youtube', 'ViewerYT'); await ytReply.send('@ViewerYT checked');
      assert.equal(ytReply.youtubeSends.length, count + 1);
    }
    ytReply.reply('youtube', 'ViewerYT'); ytReply.reply('kick', 'KickViewer');
    await ytReply.send('@KickViewer hello');
    assert.deepEqual(Array.from(ytReply.commands.at(-1).targets), ['kick']);
    ytReply.reply('youtube', 'ViewerYT');
    await ytReply.input.fire('keydown', { key: 'Escape' });
    assert.equal(ytReply.nodes.get('.fcm-reply').classList.contains('fcm-hidden'), true);
    ytReply.api.destroy();
    const unavailableReply = fixture({ browser }); await unavailableReply.api.mount();
    unavailableReply.reply('youtube', 'ViewerYT');
    assert.match(unavailableReply.nodes.get('.fcm-toast').textContent, /signed-in YouTube chat box/);
    await unavailableReply.send('@ViewerYT hello');
    assert.equal(unavailableReply.commands.filter(c => c.cmd === 'send').length, 0);
    assert.equal(unavailableReply.youtubeSends.length, 0);
    const absent = fixture({ browser, noYouTube: true }); await absent.api.mount(); absent.reply('youtube', 'ViewerYT');
    assert.ok(!absent.nodes.get('.fcm-reply').innerHTML);
    absent.reply('unknown', 'Bad');
    assert.ok(!absent.nodes.get('.fcm-reply').innerHTML);
  }
  // Older send paths share the dispatcher with YouTube and remain unchanged.
  const lastBinary = fixture(); await lastBinary.select('twitch'); await lastBinary.select('kick');
  assert.equal(lastBinary.target('kick').dataset.on, 'true');
  const blocked = fixture(); await blocked.select('twitch');
  blocked.api.setAccounts({ twitch: { connected: false }, kick: { connected: false } });
  await blocked.send(); assert.match(blocked.nodes.get('.fcm-toast').textContent, /Connect a Kick account/);
  blocked.api.setStatus('kick', 'idle', ''); await blocked.send();
  assert.match(blocked.nodes.get('.fcm-toast').textContent, /No connected chat/);
  const blockedReply = fixture(); await blockedReply.api.mount();
  blockedReply.api.setAccounts({ twitch: { connected: false }, kick: { connected: false } });
  blockedReply.reply('kick'); await blockedReply.send();
  assert.match(blockedReply.nodes.get('.fcm-toast').textContent, /reply on Kick/);
  blockedReply.api.setStatus('kick', 'idle', ''); await blockedReply.send();
  assert.match(blockedReply.nodes.get('.fcm-toast').textContent, /reply cannot be sent/);
  const threaded = fixture(); await threaded.api.mount(); threaded.reply('twitch', 'OtherViewer', 'parent-id');
  await threaded.send('@OtherViewer hello');
  assert.equal(threaded.commands.at(-1).text, 'hello');
  assert.equal(threaded.commands.at(-1).replies.twitch, 'parent-id');
  for (const platform of ['twitch', 'kick']) {
    const cheer = fixture({ platform, cheer: { total: 100 } });
    await cheer.send('Cheer100 hello');
    assert.equal(cheer.nativeSends.length, platform === 'twitch' ? 1 : 0);
    if (platform === 'kick') assert.match(cheer.nodes.get('.fcm-toast').textContent, /only be sent from a Twitch page/);
  }
  for (const reason of ['cheer-unconfirmed', 'unrecognized', 'rejected']) {
    const failed = fixture({ cheer: { total: 100 }, nativeResult: { ok: false, reason } });
    await failed.select('kick'); await failed.send('Cheer100');
    assert.equal(failed.input.value, reason === 'cheer-unconfirmed' ? '' : 'Cheer100');
    if (reason === 'unrecognized') assert.match(failed.nodes.get('.fcm-toast').textContent, /Could not send to Twitch/);
  }
  const cheerKick = fixture({ platform: 'kick', cheer: { total: 100 } });
  await cheerKick.select('twitch');
  cheerKick.api.setAccounts({ twitch: { connected: false }, kick: { connected: false } });
  await cheerKick.send('Cheer100');
  assert.deepEqual(cheerKick.nativeSends, ['Cheer100'], 'a Kick-only choice is not accidentally sent to Twitch');
  const missing = fixture({ apiMissing: true }); await missing.send();
  assert.equal(missing.input.value, 'hello');
  const detailed = fixture({ apiResult: { ok: false, reason: 'expired', detail: 'Reconnect this account' } });
  await detailed.send(); assert.ok(detailed.messages.some(text => /Reconnect this account/.test(text)));
  console.log('YouTube send-target and composer UI tests passed.');
}

module.exports = run;
module.exports.fixture = fixture;
module.exports.playbackPerformanceChecks = playbackPerformanceChecks;
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
