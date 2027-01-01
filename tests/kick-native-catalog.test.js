const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sections = 'div[id^="emote-picker-section-"]';
const buttons = 'button[data-state] > img[alt][src]';
const tile = (name, id, options = {}) => ({ name, src: `https://files.kick.com/emotes/${id}/fullsize`, ...options });

function section(slug, entries = [], heading = slug) {
  const group = {
    id: 'emote-picker-section-' + slug,
    querySelector(selector) {
      assert.equal(selector, ':scope > span');
      return heading === null ? null : { textContent: heading };
    },
    querySelectorAll(selector) {
      assert.equal(selector, buttons, 'only buttons with native image children');
      return entries.map(entry => ({
        getAttribute(name) { return { alt: entry.name, src: entry.src }[name]; },
        parentElement: {
          closest(query) {
            if (query === sections) return entry.nested ? {} : group;
            return entry.blocked && query.includes(entry.blocked) ? this : null;
          },
          querySelector(query) { return entry.icon && query.includes(entry.icon) ? {} : null; },
        },
      }));
    },
  };
  return group;
}

// The real, closed panel is inert and zero-height. Its streaming placeholder
// has no width, and a previous room's panel can still be mounted offscreen.
function panel(groups, rect = {}, hidden = false) {
  return {
    inert: true,
    getBoundingClientRect: () => ({ width: 320, height: 0, left: 700, right: 1020, top: 600, bottom: 600, ...rect }),
    closest(selector) { assert.equal(selector, '[hidden]'); return hidden ? this : null; },
    querySelectorAll(selector) { assert.equal(selector, sections); return groups; },
  };
}

function run() {
  const F = require('./emote-availability.test').fixture();
  let panels;
  const location = { hostname: 'kick.com', pathname: '/Host' };
  const sandbox = vm.createContext({
    FCM: F, location, window: { innerWidth: 1024, innerHeight: 768 },
    document: { querySelectorAll(selector) {
      assert.equal(selector, '#chat-emotes-picker-panel', 'never inspect sidebar, chat, or other images');
      return panels;
    } },
  });
  sandbox.self = sandbox;
  const filename = path.resolve(__dirname, '../src/content/sites.js');
  vm.runInContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
  function read(copies, channel = 'HOST') {
    panels = copies;
    return JSON.parse(JSON.stringify(F.SITES.kick.nativeEmoteSets(channel)));
  }
  const host = section('Host', [tile('Free', 1)], 'host');
  const old = section('Previous', [tile('Wrong', 2)]);
  const collectibles = section('Collectibles', [tile('Collected', 3)]);
  const other = section('other', [tile('Wave_1', 5), tile('Wave-2', 6)], 'Other');
  const stale = [old, host, other];
  const good = [
    section('Recent', [tile('RecentOnly', 7)], 'Frequently used'),
    collectibles, section('Global', [tile('GlobalOnly', 8)]), host, other,
    section('third-room', [tile('Third', 9)]), section('Emotes', [tile('EmojiOnly', 10)]),
    section('Favorites', [tile('FavoriteOnly', 11)]), section('Favourites', [tile('FavouriteOnly', 12)]),
  ];
  const sets = read([
    panel(stale, { width: 0 }), panel(stale, { right: -10 }), panel(stale, { left: 1090 }),
    panel(stale, { top: 990 }), panel(stale, { bottom: -10 }), panel(stale, {}, true), panel(good),
  ]);
  assert.deepEqual(sets, [
    { id: 'Collectibles', emotes: [{ id: '3', name: 'Collected' }] },
    { slug: 'Other', emotes: [{ id: '5', name: 'Wave_1' }, { id: '6', name: 'Wave-2' }] },
    { slug: 'third-room', emotes: [{ id: '9', name: 'Third' }] },
  ]);
  const store = F.applyKickEmoteAccess(F.parseKickEmotePayload(sets, 'host'), null);
  assert.equal(store.Collected.collectible, true);
  assert.equal(store.Wave_1.owner, 'Other');
  assert.equal(store.Wave_1.selectable, true);
  assert.equal(F.toKickMessage('Wave_1 Third', store), '[emote:5:Wave_1] [emote:9:Third]');

  for (const copies of [[], [panel([])], [panel([collectibles])], [panel(stale)],
    [panel([host, other, host])], [panel(good), panel(good)]]) {
    assert.deepEqual(read(copies), [], 'no ambiguous, missing, or stale room markers');
  }
  assert.deepEqual(read([panel(good)], ''), []);
  location.pathname = '/another';
  assert.deepEqual(read([panel(good)]), [], 'a new URL supersedes the old picker');
  location.pathname = '/popout/host/chat';
  const blocked = [':disabled', '[aria-disabled="true" i]', '[data-disabled]', '[data-locked]',
    '[data-state="locked" i]', '.locked', '[hidden]'];
  const unsafe = [
    ...blocked.map((flag, i) => tile('Blocked' + i, 30 + i, { blocked: flag })),
    tile('Locked', 40, { icon: 'LockClosed' }), tile('Nested', 41, { nested: true }),
    ...['', 'multi word', 'evil]', 'x:y', 'A'.repeat(101), '__proto__', 'toString', 'constructor']
      .map((name, i) => tile(name, 50 + i)),
    tile('InvalidId', 'abc'), tile('WrongHost', 61, { src: 'https://example.com/emotes/61/fullsize' }),
    tile('Query', 62, { src: 'https://files.kick.com/emotes/62/fullsize?spoof' }),
    tile('Wave_1', 63), tile('OtherName', 5),
  ];
  assert.deepEqual(read([panel([host,
    ...['#bad', 'a', 'X'.repeat(31), 'login', '__proto__', 'constructor'].map(key => section(key, [tile('Bad', 70)])),
    section('Hidden', [tile('NoHeading', 71)], null), section('Mismatch', [tile('WrongHeading', 72)], 'Other'),
    other, section('Invalid', unsafe),
  ], { height: 280, top: 320 })]), [sets[1]], 'keep only verified, distinct native codes and IDs');
}

module.exports = { run };
if (require.main === module) run();
