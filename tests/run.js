// Offline test suite. Nothing here touches the network: every platform
// response is stubbed, so the parsers, the renderer and the cross-platform
// matcher are all driven exactly as the extension drives them.
//
//   node tests/run.js            run everything
//   node tests/run.js irc        run one suite (irc, kick, render, discovery, sites)

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

let passed = 0;
let failed = 0;
const failures = [];

function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a === b) { passed++; return; }
  failed++;
  failures.push(`${label}\n      expected: ${b}\n      actual:   ${a}`);
}

function ok(value, label) {
  if (value) { passed++; return; }
  failed++;
  failures.push(`${label}\n      expected truthy, got: ${JSON.stringify(value)}`);
}

function contains(haystack, needle, label) {
  if (String(haystack).includes(needle)) { passed++; return; }
  failed++;
  failures.push(`${label}\n      expected to contain: ${needle}\n      actual: ${haystack}`);
}

function missing(haystack, needle, label) {
  if (!String(haystack).includes(needle)) { passed++; return; }
  failed++;
  failures.push(`${label}\n      expected NOT to contain: ${needle}\n      actual: ${haystack}`);
}

// ── Sandbox ───────────────────────────────────────────────────────────────────

function makeSandbox(extra = {}) {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    WebSocket: function () {},
    ...extra,
  };
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return sandbox;
}

function load(sandbox, ...relPaths) {
  relPaths.forEach((rel) => {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  });
  return sandbox.FCM;
}

// The Cloudflare worker, for the suites that have to agree with it.
//
// It is an ES module whose one export is the handler, and the vm runs scripts,
// so the export is made a global instead. The allow-list and decodeTarget are
// lifted out beside it, so a suite asks the worker itself what it will forward
// a sign-in to, rather than keeping a copy of the pattern that could drift from
// the one deployed. Request and Response are Node's, which are the same fetch
// classes a Worker has.
function loadWorker() {
  const source = fs.readFileSync(path.join(ROOT, 'cloudflare-worker.js'), 'utf8');
  const script = source.replace(/^export default /m, 'globalThis.__worker = ');
  if (script === source) throw new Error('cloudflare-worker.js no longer has an `export default` to run');
  const sandbox = makeSandbox({
    Request, Response, Headers, atob, btoa,
    // Only the token exchange reaches out, and nothing that loads the worker
    // here goes near it.
    fetch: async () => { throw new Error('the worker tried to reach the network'); },
  });
  vm.runInContext(`${script}\nglobalThis.__decodeTarget = decodeTarget;\n`
    + 'globalThis.__EXTENSION_REDIRECTS = EXTENSION_REDIRECTS;\n', sandbox, { filename: 'cloudflare-worker.js' });
  return {
    // One request, answered the way the deployed worker would answer it.
    fetch: (url, init, env) => sandbox.__worker.fetch(new Request(url, init), env || {}),
    decodeTarget: sandbox.__decodeTarget,
    EXTENSION_REDIRECTS: sandbox.__EXTENSION_REDIRECTS,
  };
}

// A DOM stub with just enough selector support for the adapter lookups that
// read the page by name: attribute and class selectors, descendant combinators,
// and closest(). Shared by the suites that check which control an adapter
// picks out of markup copied off a signed-in page.
function buildDomStub(html) {
  const nodes = [];
  function el(tag, attrs, kids) {
    const node = {
      tagName: tag.toUpperCase(),
      _attrs: attrs || {},
      children: [],
      parentElement: null,
      textContent: (attrs && attrs._text) || '',
      id: (attrs && attrs.id) || '',
      get className() { return this._attrs.class || ''; },
      getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
      getClientRects() { return this._attrs._hidden ? [] : [{ width: 24, height: 24 }]; },
      getBoundingClientRect() {
        const on = !this._attrs._hidden;
        return { width: on ? 24 : 0, height: on ? 24 : 0, top: 0, left: 0, right: 24, bottom: 24 };
      },
      closest(sel) {
        for (let n = this; n; n = n.parentElement) if (matchesList(n, sel)) return n;
        return null;
      },
      querySelectorAll(sel) { return descendants(this).filter((n) => matchesList(n, sel)); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      contains(other) { for (let n = other; n; n = n.parentElement) if (n === this) return true; return false; },
    };
    (kids || []).forEach((k) => { k.parentElement = node; node.children.push(k); });
    nodes.push(node);
    return node;
  }
  function descendants(root) {
    const out = [];
    (function down(n) { n.children.forEach((c) => { out.push(c); down(c); }); })(root);
    return out;
  }
  // One selector: tag, .class, [attr], [attr="v"], [attr*="v" i], and
  // "a b" descendant pairs.
  function matches(node, sel) {
    sel = String(sel).trim();
    if (sel.includes(' ') && !/^[a-zA-Z]*\[[^\]]+\]$/.test(sel)) {
      const parts = sel.split(/\s+/);
      const last = parts.pop();
      if (!matches(node, last)) return false;
      let n = node.parentElement;
      const want = parts.pop();
      while (n) { if (matches(n, want)) return true; n = n.parentElement; }
      return false;
    }
    let m = /^([a-zA-Z]+)?\[([a-zA-Z-]+)(\*)?=?"?([^"\]]*)"?( i)?\]$/.exec(sel);
    if (m) {
      if (m[1] && node.tagName !== m[1].toUpperCase()) return false;
      const v = node.getAttribute(m[2]);
      if (v == null) return false;
      if (!m[4]) return true;
      if (m[3]) return v.toLowerCase().includes(m[4].toLowerCase());
      return m[5] ? v.toLowerCase() === m[4].toLowerCase() : v === m[4];
    }
    m = /^([a-zA-Z]+)?\.([\w-]+)$/.exec(sel);
    if (m) {
      if (m[1] && node.tagName !== m[1].toUpperCase()) return false;
      return String(node.className).split(/\s+/).includes(m[2]);
    }
    m = /^([a-zA-Z]+)?#([\w-]+)$/.exec(sel);
    if (m) {
      if (m[1] && node.tagName !== m[1].toUpperCase()) return false;
      return node.id === m[2];
    }
    if (/^[a-zA-Z]+$/.test(sel)) return node.tagName === sel.toUpperCase();
    return false;
  }
  function matchesList(node, sel) {
    return String(sel).split(',').some((one) => matches(node, one));
  }
  const body = html(el);
  const doc = {
    querySelectorAll: (sel) => [body, ...descendants(body)].filter((n) => matchesList(n, sel)),
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    body,
    documentElement: body,
  };
  return makeSandbox({ document: doc, window: {} });
}

const SHARED = [
  'src/shared/namespace.js',
  'src/shared/constants.js',
  'src/shared/youtube.js',
  'src/shared/youtube-links.js',
  'src/shared/util.js',
  'src/shared/irc.js',
  'src/shared/emote-parsers.js',
  'src/shared/kick-events.js',
  'src/shared/clips.js',
];

// ── Suites ────────────────────────────────────────────────────────────────────

const FCM_LINKS_KEY = 'fcm_channel_links_v1';

const suites = {};

suites.multistream = async function () {
  await require('./multistream.test')();
  ok(true, 'multistream discovery and overlay lifecycle');
};

suites.messageactions = async function () {
  await require('./message-actions-access.test').run();
  ok(true, 'message actions by keyboard and touch');
};

suites.novemberissues = async function () {
  await require('./issues-88-91.test').run();
  ok(true, 'issues #88-91 regression checks');
};

suites.compactoverlay = function () {
  require('./compact-overlay.test').run();
  ok(true, 'compact overlay layout and disclosure contracts');
};

suites.pinmessages = async function () {
  await require('./pin-messages.test').run();
  ok(true, 'native Twitch pin/unpin and moderator boundaries');
};

suites.mentionsound = async function () {
  await require('./mention-sound.test').run();
  ok(true, 'optional mention chime');
};

suites.mentionhighlight = async function () {
  await require('./mention-highlight.test').run();
  ok(true, 'prominent mention and keyword rows');
};

suites.quickstart = async function () {
  await require('./quick-start.test').run();
  ok(true, 'first-install quick-start guide');
};

suites.emoteavailability = async function () {
  await require('./emote-availability.test').run();
  ok(true, 'issue #77 emote availability regressions');
};
suites.releasenotes = async function () {
  await require('./release-notes.test')();
  ok(true, 'installed update-notes notification and page');
};
suites.systemmessages = function () {
  require('./system-messages.test').run();
  ok(true, 'system-message visibility regressions');
};
suites.performance = async function () {
  await require('./feed-performance.test').run();
  await require('./native-performance.test').run();
  await require('./youtube-sending-ui.test').playbackPerformanceChecks();
  await require('./recent-emotes.test').run();
  ok(true, 'chat resource and image lifecycle regressions');
};
suites.recentemotes = async function () {
  await require('./recent-emotes.test').run();
  ok(true, 'recent emotes regressions');
};
suites.openissues = async function () {
  await require('./issue-62.test')();
  await require('./issue-63.test')();
  await require('./issue-64.test').run();
  require('./release-coverage').selfTest();
  ok(true, 'issue #62-64 regression checks');
};
suites.youtube = async function () {
  await require('./youtube-links.test')();
  await require('./youtube-links-backup.test').run();
  await require('./youtube-reader.test')();
  await require('./youtube-transport.test').run();
    await require('./youtube-send.test')();
    await require('./youtube-storage-access.test').run();
  await require('./youtube-send-transport.test')();
  await require('./youtube-sending-ui.test')();
  await require('./youtube-resolve-route.test')();
  await require('./youtube-lookup.test')();
  await require('./youtube-suggestions.test')();
  await require('./youtube-hints.test')();
  await require('./youtube-view.test')();
  await require('./youtube-controls.test')();
  await require('./youtube-permission.test')();
  await require('./youtube-access-card.test')();
  await require('./youtube-onboarding.test')();
  await require('./youtube-trial.test')();
  await require('./youtube-integration.test')();
  require('./youtube-coverage').selfTest();
  ok(true, 'YouTube capture and sending unit/integration checks');
};
suites.issuefixes = async function () {
  await require('./issue-fixes')();
  require('./issue-fixes-coverage').selfTest();
  ok(true, 'issue #56-60 regression checks');
};
suites.updatedisplay = async function () {
  await require('./update-display')();
  ok(true, 'update activation and display font unit/integration checks');
};

// The version, in every place it is written down.
//
// The README carried a version badge that nobody remembered to touch, and it
// sat at 1.5.0 through four releases while the extension shipped 1.6, 1.7,
// 1.8 and 1.9. The badge now reads the manifest, and everything else that
// names a version is checked here, because remembering is what failed.
// ── The height a row is assumed to be ───────────────────────────────────
//
// Rows carry content-visibility, so one the browser has not drawn yet is only
// this number until it is measured for real. Scrolling to the live end is aimed
// at a total built out of it, which is why the two ways of being wrong are not
// the same: guess high and the correction shrinks the content, leaving the feed
// still sitting on the end; guess low and the end drops away below it.
//
// A plain one-line row is about 26px and a wrapped one about 46px on a column
// this narrow, and a good half of them wrap. So the guess belongs at the
// wrapped end rather than below the plain one, which is where 30px put it and
// why every join used to land four rows short.
suites.rowheight = function () {
  const css = fs.readFileSync(path.join(ROOT, 'src/content/overlay.css'), 'utf8');

  ok(/\.fcm-msg,\s*\n\.fcm-sys\s*\{[^}]*content-visibility:\s*auto/.test(css),
    'css: rows are skipped when they are out of view');

  const rule = /contain-intrinsic-size:\s*auto\s+(\d+)px/.exec(css);
  ok(rule, 'css: and carry an assumed height for the browser to skip them with');
  const assumed = Number(rule && rule[1]);
  ok(assumed >= 40,
    `css: which is a wrapped row rather than a plain one (${assumed}px)`);
  ok(assumed <= 80,
    `css: without being so tall that the scrollbar is a work of fiction (${assumed}px)`);

  // `auto` is what makes the guess a guess only once: a row measured for real
  // keeps that measurement while it is skipped, so scrolling back lands where
  // the viewer expects rather than on an estimate.
  ok(/contain-intrinsic-size:\s*auto\s/.test(css),
    'css: and a row measured once is remembered rather than re-guessed');
};

// ── The release zip ───────────────────────────────────────────────────────────
//
// What a person downloads has to open straight onto the extension:
// `manifest.json` next to `src` and `icons`, with nothing wrapped around them.
// Chrome's "Load unpacked" wants the folder the manifest is directly inside,
// and Windows already makes a folder of its own when it extracts — so a wrapper
// directory in the archive puts the manifest one level deeper than the README
// says it will be, and the install fails with "Manifest file is missing".
//
// This is not hypothetical. v1.18.2 and v1.18.3 both shipped wrapped, because
// the zip was whatever the person making the release happened to select and
// nothing checked afterwards. tools/pack.js is now the only way one is built,
// the release workflow is the only thing that uploads one, and this is what
// says the two agree.
suites.pack = function () {
  const pack = require(path.join(ROOT, 'tools', 'pack.js'));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const names = pack.collect();

  // ── What goes in ──
  ok(names.includes('manifest.json'), 'pack: the manifest is in the archive');
  ok(names.includes('LICENSE'), 'pack: so is the licence');
  ok(names.includes('README.md'), 'pack: and the README');
  ok(names.some((n) => n.startsWith('src/')), 'pack: and the source');
  ok(names.some((n) => n.startsWith('icons/')), 'pack: and the icons');

  // Every path in the archive is relative to its root. A name with a leading
  // slash, a drive letter or a `..` would be a different archive on a different
  // machine, and a name starting with the project's own directory would be the
  // wrapper this exists to prevent.
  const rooted = names.filter((n) => n.startsWith('/') || n.includes('\\')
    || n.includes('..') || /^[A-Za-z]:/.test(n));
  eq(rooted, [], `pack: every path is relative and forward-slashed (${rooted.join(', ')})`);
  ok(!names.some((n) => n.startsWith('FriendlyChatExtension/')),
    'pack: nothing is wrapped in a folder named after the project');

  // ── What stays out ──
  //
  // The suite, the worker and CI are not part of the extension. Shipping them
  // would put the tests in every user's folder and the worker's config with it.
  ['tests/', '.github/', '.git/', 'node_modules/', 'dist/'].forEach((prefix) => {
    const leaked = names.filter((n) => n.startsWith(prefix));
    eq(leaked, [], `pack: nothing under ${prefix} is shipped (${leaked.join(', ')})`);
  });
  ['cloudflare-worker.js', 'wrangler.toml', '.gitignore'].forEach((f) => {
    ok(!names.includes(f), `pack: ${f} is not shipped`);
  });

  // ── Everything the manifest names is actually in there ──
  //
  // The repo suite checks these exist on disk. This checks they were packed,
  // which is a different question and the one that decides whether the download
  // loads.
  // Both shapes of background, since the Firefox package lists scripts where
  // Chrome's names one worker.
  const bg = manifest.background || {};
  const referenced = [bg.service_worker, ...(bg.scripts || [])].filter(Boolean);
  (manifest.content_scripts || []).forEach((entry) => {
    (entry.js || []).forEach((f) => referenced.push(f));
    (entry.css || []).forEach((f) => referenced.push(f));
  });
  (manifest.web_accessible_resources || []).forEach((res) => {
    (res.resources || []).forEach((f) => { if (!f.includes('*')) referenced.push(f); });
  });
  Object.values(manifest.icons || {}).forEach((f) => referenced.push(f));
  Object.values((manifest.action || {}).default_icon || {}).forEach((f) => referenced.push(f));
  if ((manifest.action || {}).default_popup) referenced.push(manifest.action.default_popup);
  const optionsPage = manifest.options_page || (manifest.options_ui || {}).page;
  if (optionsPage) referenced.push(optionsPage);

  const unpacked = [...new Set(referenced)]
    .map((f) => f.replace(/^\//, ''))
    .filter((f) => !names.includes(f));
  eq(unpacked, [], `pack: every file the manifest names is packed (${unpacked.join(', ')})`);

  // ── And the archive it writes says the same ──
  //
  // Read back through the central directory rather than the local headers,
  // because the central directory is what an unzipper actually reads — an
  // archive can disagree with itself, and the half that wins is this one.
  const buf = pack.build();
  const entries = readZipNames(buf);
  eq(entries.sort(), names.slice().sort(), 'pack: the archive holds exactly that list');

  const roots = [...new Set(entries.map((n) => n.split('/')[0]))].sort();
  eq(roots, ['LICENSE', 'README.md', 'icons', 'manifest.json', 'src'],
    'pack: and it opens onto the extension, not onto a folder holding it');

  // The name follows the manifest, so the README's download link cannot point
  // at something the workflow did not build.
  eq(pack.assetName(), `FriendlyChatExtension-v${manifest.version}.zip`,
    'pack: the asset is named for the version in the manifest');
  eq(pack.assetName(ROOT, 'chrome'), `FriendlyChatExtension-v${manifest.version}.zip`,
    'pack: and asked for by name, the Chrome asset is still called exactly that');

  // A round trip through the bytes: one file out of the archive, uncompressed,
  // matching what is on disk. Headers that describe the wrong thing are the way
  // a hand-written zip writer goes wrong, and they are invisible in a name list.
  const feed = readZipFile(buf, 'src/content/feed.js');
  eq(feed.toString('utf8'), fs.readFileSync(path.join(ROOT, 'src/content/feed.js'), 'utf8'),
    'pack: and a file read back out of it is byte-for-byte what was packed');

  // ── The Chrome package is exactly what it was ──
  //
  // Building a second package must not change the first. Asked for by name or
  // not, Chrome's is the same archive, and every entry in it — the manifest
  // included — is still the file on disk byte for byte, so nothing done for
  // Firefox can have reached into what Chrome users download.
  eq(pack.build(ROOT, { target: 'chrome' }).equals(buf), true,
    'pack: the Chrome build is unchanged by the Firefox target');
  ok(readZipFile(buf, 'manifest.json').equals(fs.readFileSync(path.join(ROOT, 'manifest.json'))),
    'pack: and its manifest.json is the file on disk, byte for byte');
  const rewritten = entries.filter((n) => !readZipFile(buf, n).equals(fs.readFileSync(path.join(ROOT, n))));
  eq(rewritten, [], `pack: as is every other file in it (${rewritten.join(', ')})`);

  // ── The Firefox package ──
  //
  // The same files under a manifest generated from Chrome's; tools/pack.js says
  // why the two cannot share one. Everything here is read back out of the
  // archive rather than asked of the function that made it, since the archive
  // is what Firefox will actually be handed.
  const sw = fs.readFileSync(path.join(ROOT, manifest.background.service_worker), 'utf8');
  const ff = pack.build(ROOT, { target: 'firefox' });
  const ffEntries = readZipNames(ff);
  eq(ffEntries.slice().sort(), names.slice().sort(), 'pack: firefox: the archive holds exactly the same list');
  eq([...new Set(ffEntries.map((n) => n.split('/')[0]))].sort(),
    ['LICENSE', 'README.md', 'icons', 'manifest.json', 'src'],
    'pack: firefox: and it opens onto the extension');
  const ffChanged = ffEntries.filter((n) => n !== 'manifest.json'
    && !readZipFile(ff, n).equals(fs.readFileSync(path.join(ROOT, n))));
  eq(ffChanged, [], `pack: firefox: and only the manifest differs from what is on disk (${ffChanged.join(', ')})`);

  const ffText = readZipFile(ff, 'manifest.json').toString('utf8');
  const fm = JSON.parse(ffText);
  eq(ffText, `${JSON.stringify(pack.firefoxManifest(manifest, sw), null, 2)}\n`,
    'pack: firefox: its manifest is the one firefoxManifest makes, two-space indented and ending in a newline');

  const fbg = fm.background || {};
  ok(!('service_worker' in fbg) && Array.isArray(fbg.scripts) && fbg.scripts.length > 0,
    'pack: firefox: no service worker, only background.scripts');
  eq(fbg.scripts, [...pack.backgroundScripts(sw), manifest.background.service_worker],
    'pack: firefox: background.scripts is the importScripts list, then service-worker.js');
  const scriptsUnpacked = (fbg.scripts || []).filter((f) => !ffEntries.includes(f));
  eq(scriptsUnpacked, [], `pack: firefox: every background script is packed (${scriptsUnpacked.join(', ')})`);

  const gecko = (fm.browser_specific_settings || {}).gecko || {};
  ok(gecko.id === pack.GECKO_ID && gecko.strict_min_version === '140.0',
    'pack: firefox: gecko id and strict_min_version 140.0 are set');
  // Firefox's own pattern for an email-style ID, and addons.mozilla.org's limit
  // on how long one may be.
  ok(/^[a-zA-Z0-9-._]*@[a-zA-Z0-9-._]+$/.test(gecko.id || '') && gecko.id.length <= 80,
    'pack: firefox: and the id is one Firefox and addons.mozilla.org will take');
  const collection = gecko.data_collection_permissions || {};
  const required = Array.isArray(collection.required) ? collection.required : [];
  ok(required.length > 0 && (!required.includes('none') || required.length === 1),
    'pack: firefox: data_collection_permissions is declared, and "none" is not combined with anything');
  // Firefox's schema names these and nothing else; a category spelt any other
  // way would only be caught when Mozilla refused to sign the package.
  const CATEGORIES = [
    'authenticationInfo', 'bookmarksInfo', 'browsingActivity', 'financialAndPaymentInfo', 'healthInfo',
    'locationInfo', 'personalCommunications', 'personallyIdentifyingInfo', 'searchTerms',
    'websiteActivity', 'websiteContent', 'none',
  ];
  const unknown = required.filter((c) => !CATEGORIES.includes(c));
  eq(unknown, [], `pack: firefox: every data-collection category is one Firefox knows (${unknown.join(', ')})`);
  // Which categories is the owner's decision, not a matter of taste, so it is
  // written out here to the letter — and read out of the archive, not asked of
  // pack.DATA_COLLECTION, which verify-packages already compares the package
  // with and so could never catch the constant itself losing one. Dropping
  // personalCommunications would still pass every check above, and Firefox's
  // install prompt would stop saying that typed messages leave the browser.
  eq(gecko.data_collection_permissions,
    { required: ['authenticationInfo', 'personalCommunications', 'browsingActivity'] },
    'pack: firefox: the data Firefox tells the user about at install is the three categories the owner decided on, in order');
  eq(pack.DATA_COLLECTION, { required: ['authenticationInfo', 'personalCommunications', 'browsingActivity'] },
    'pack: firefox: and so is the constant every Firefox manifest is made from');
  ok(!('has_previous_consent' in collection),
    'pack: firefox: and has_previous_consent, which is not ours to set, is left out');
  // Every signed install goes on asking this one address for newer versions for
  // as long as it is installed, so the address is held to the letter: changed,
  // it would leave every install already out there on the version it has.
  eq(pack.UPDATE_URL, 'https://github.com/JRBlaze/FriendlyChatExtension/releases/latest/download/updates.json',
    'pack: firefox: the update address is the one every install has been given, unchanged');
  eq(gecko.update_url, pack.UPDATE_URL, 'pack: firefox: and the package names it as gecko.update_url');
  ok(/^https:\/\/[^/]+\//.test(String(gecko.update_url)),
    'pack: firefox: over https, without which Firefox disables the add-on and Mozilla will not sign it');
  ok(!('key' in fm) && !('minimum_chrome_version' in fm), 'pack: firefox: key and minimum_chrome_version are gone');

  const ported = (fm.host_permissions || []).filter((p) => /:\/\/[^/]+:\d+\//.test(p));
  eq(ported, [], `pack: firefox: no host permission names a port (${ported.join(', ')})`);
  ok((fm.host_permissions || []).includes('http://localhost/*'),
    'pack: firefox: localhost is permitted without a port');
  const dropped = (manifest.host_permissions || [])
    .filter((p) => !/:\/\/[^/]+:\d+\//.test(p) && p !== pack.GITHUB_API_ORIGIN && !(fm.host_permissions || []).includes(p));
  eq(dropped, [], `pack: firefox: and every other host permission but GitHub's API is still there (${dropped.join(', ')})`);

  // GitHub's API is asked for by the update check alone, which a package
  // naming an update_url never makes, so the package Firefox updates does not
  // ask for it — and one built without an update_url, which checks GitHub
  // itself, still does. Chrome's manifest is not touched either way.
  eq(pack.GITHUB_API_ORIGIN, 'https://api.github.com/*', "pack: firefox: (GitHub's API, as manifest.json writes it)");
  ok((manifest.host_permissions || []).includes(pack.GITHUB_API_ORIGIN),
    "pack: Chrome's manifest still asks for GitHub's API, which its update check needs");
  ok(!(fm.host_permissions || []).includes(pack.GITHUB_API_ORIGIN),
    "pack: firefox: the package Firefox updates by itself does not ask for GitHub's API, which only the check it switches off uses");
  const checksGithub = pack.firefoxManifest(manifest, sw, { updateUrl: null });
  ok(checksGithub.host_permissions.includes(pack.GITHUB_API_ORIGIN),
    'pack: firefox: while a package built without an update_url, which still checks GitHub itself, keeps it');
  eq(checksGithub.host_permissions.filter((p) => p !== pack.GITHUB_API_ORIGIN), fm.host_permissions,
    'pack: firefox: and that is the only host the two differ in');
  // Nor does anything else in the extension reach GitHub's API, which would
  // leave it without the host on a signed build. Comments are left out, since
  // naming the host is not reaching it.
  const reachesGithub = names
    .filter((n) => /^src\/.*\.js$/.test(n))
    .filter((n) => fs.readFileSync(path.join(ROOT, n), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
      .includes('api.github.com'));
  eq(reachesGithub, ['src/background/updates.js'],
    "pack: firefox: nothing but the update check, which a signed build switches off, reaches GitHub's API");

  eq(fm.version, manifest.version, 'pack: firefox: version matches');
  const copied = ['content_scripts', 'action', 'options_ui', 'icons', 'web_accessible_resources'];
  eq(copied.map((k) => fm[k]), copied.map((k) => manifest[k]),
    'pack: firefox: content_scripts, action, options_ui, icons, web_accessible_resources are copied unchanged');
  missing(ffText, 'browser_style', 'pack: firefox: no browser_style');
  eq(pack.assetName(ROOT, 'firefox'), `FriendlyChatExtension-v${manifest.version}-firefox-unsigned.xpi`,
    'pack: firefox: asset name, which says it is unsigned and does not end in .zip');
  eq(pack.assetName(ROOT, 'firefox-xpi'), `FriendlyChatExtension-v${manifest.version}-firefox.xpi`,
    'pack: firefox: and the signed add-on the release carries is the same name without "unsigned"');
  eq(['chrome', 'firefox', 'firefox-xpi'].map((kind) => pack.releaseAssetName('7.8.9', kind)),
    ['FriendlyChatExtension-v7.8.9.zip', 'FriendlyChatExtension-v7.8.9-firefox-unsigned.xpi',
      'FriendlyChatExtension-v7.8.9-firefox.xpi'],
    'pack: releaseAssetName names each kind of file for any version, not only the one in the manifest');
  // Every Chrome build from v1.11.0 to v1.20.1 takes the first .zip on the
  // latest release as its update. The release suite runs that very matcher
  // over a release's files; this is the rule it rests on.
  eq(Object.keys(pack.ASSET_SUFFIXES).filter((kind) => /\.zip$/i.test(pack.releaseAssetName('7.8.9', kind))), ['chrome'],
    "pack: and Chrome's is the only file a release carries whose name ends in .zip");
  let unknownKind = '';
  try { pack.assetName(ROOT, 'firefox-signed'); } catch (e) { unknownKind = e.message; }
  contains(unknownKind, 'unknown release file "firefox-signed"',
    'pack: and a kind of file no release carries is refused rather than given a made-up name');
};

// A minimal reader, written against the format rather than against pack.js, so
// that a packer which is confidently wrong cannot agree with itself.
function readZipCentral(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('no end-of-central-directory record');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error(`bad central header at ${at}`);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    out.push({
      name: buf.toString('utf8', at + 46, at + 46 + nameLen),
      method: buf.readUInt16LE(at + 10),
      crc: buf.readUInt32LE(at + 16),
      compressedSize: buf.readUInt32LE(at + 20),
      size: buf.readUInt32LE(at + 24),
      offset: buf.readUInt32LE(at + 42),
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function readZipNames(buf) {
  return readZipCentral(buf).map((e) => e.name);
}

function readZipFile(buf, name) {
  const entry = readZipCentral(buf).find((e) => e.name === name);
  if (!entry) throw new Error(`${name} is not in the archive`);
  const at = entry.offset;
  if (buf.readUInt32LE(at) !== 0x04034b50) throw new Error('bad local header');
  const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
  const body = buf.subarray(start, start + entry.compressedSize);
  const data = entry.method === 0 ? body : require('zlib').inflateRawSync(body);
  if (data.length !== entry.size) throw new Error('size disagrees with the directory');
  return data;
}

suites.repo = function () {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const version = manifest.version;

  ok(/^\d+\.\d+\.\d+$/.test(version), `repo: the manifest version is a version (${version})`);

  // The download link names one specific file, so it cannot be derived and has
  // to be kept in step.
  const zips = Array.from(new Set(readme.match(/FriendlyChatExtension-v[\d.]+\.zip/g) || []));
  eq(zips.length, 1, `repo: the README names one release asset (${zips.join(", ") || "none"})`);
  eq(zips[0], `FriendlyChatExtension-v${version}.zip`,
    'repo: and it is the version the manifest is at');

  // The badge is derived from the manifest rather than typed out, which is why
  // there is no third place to forget.
  // Any other way of writing the asset's name counts too. The download link is
  // not the only place a version can be typed out — the install steps once
  // named the folder it extracts to, which the check above sails past because
  // it has no `.zip` on the end, and it sat a release behind for exactly that
  // reason. Naming a *past* release in prose is fine; naming this one wrongly
  // is not, so the test is on the asset's own name and nothing else.
  const named = Array.from(new Set(readme.match(/FriendlyChatExtension-v\d+\.\d+\.\d+/g) || []));
  const wrong = named.filter((n) => n !== `FriendlyChatExtension-v${version}`);
  eq(wrong, [], `repo: every asset name in the README is this version (${wrong.join(', ')})`);

  ok(readme.includes('img.shields.io/badge/dynamic/json'),
    'repo: the version badge reads the manifest rather than repeating it');
  const hardcoded = readme.match(/badge\/version-[\d.]+/g) || [];
  eq(hardcoded.length, 0,
    `repo: no hand-written version badge is left to go stale (${hardcoded.join(', ')})`);

  // Firefox is installed from a different file, and signs in through a
  // different address, and the README is where both are read off. Each is asked
  // of tools/pack.js rather than typed out again here, because pack.js is what
  // names the file a release carries and the ID Firefox derives the address
  // from — so a README that names last version's add-on, or an address for an
  // ID the package no longer carries, fails here instead of in somebody's
  // browser. The unsigned package is named too, for the about:debugging note.
  // None of these ends in `.zip`, so the count of Chrome download links above
  // is still one, and still Chrome's; every one of them does start with the
  // asset prefix, so the check that each named asset is this version's covers
  // them as well.
  const pack = require(path.join(ROOT, 'tools', 'pack.js'));
  ok(readme.includes(pack.assetName(ROOT, 'firefox-xpi')),
    `repo: the README names the signed Firefox add-on for this version (${pack.assetName(ROOT, 'firefox-xpi')})`);
  ok(readme.includes(pack.assetName(ROOT, 'firefox')),
    `repo: and the unsigned Firefox package for a temporary load (${pack.assetName(ROOT, 'firefox')})`);
  // (Not missing(): this suite has a `missing` of its own further down.)
  ok(!readme.includes(`FriendlyChatExtension-v${version}-firefox.zip`),
    'repo: and no longer the Firefox .zip a release must never carry beside Chrome\'s');
  ok(readme.includes(pack.firefoxRedirectUrl()),
    `repo: the README names the Firefox redirect URL for this add-on ID (${pack.firefoxRedirectUrl()})`);
  ok(readme.includes(pack.GECKO_ID),
    `repo: the README names the Firefox add-on ID (${pack.GECKO_ID})`);
  // The one address every signed install asks for its updates, which the
  // release rules in the README exist to protect, so it is written there in
  // full and has to be the one the package carries.
  ok(readme.includes(pack.UPDATE_URL),
    `repo: the README names the update address every signed Firefox install asks (${pack.UPDATE_URL})`);

  // Every script the manifest names has to exist, or the packaged extension
  // fails to load with nothing to say about why.
  const bg = manifest.background || {};
  const referenced = [bg.service_worker, ...(bg.scripts || [])].filter(Boolean);
  manifest.content_scripts.forEach((entry) => {
    (entry.js || []).forEach((f) => referenced.push(f));
    (entry.css || []).forEach((f) => referenced.push(f));
  });
  (manifest.web_accessible_resources || []).forEach((res) => {
    (res.resources || []).forEach((f) => { if (!f.includes('*')) referenced.push(f); });
  });
  const missing = referenced.filter((f) => !fs.existsSync(path.join(ROOT, f.replace(/^\//, ''))));
  eq(missing, [], `repo: every file the manifest names exists (${missing.join(', ')})`);

  // And nothing is loaded twice, which would run a module and its side effects
  // a second time.
  manifest.content_scripts.forEach((entry, i) => {
    const js = entry.js || [];
    eq(js.length, new Set(js).size, `repo: content script entry ${i} lists each file once`);
  });
};

// ── The Firefox build ─────────────────────────────────────────────────────────
//
// Firefox runs the same background files as Chrome, but not the same way. It
// has no extension service workers, and so no importScripts: it runs an event
// page, which is a window, and loads each file the generated manifest lists in
// turn. Every other suite boots the background the Chrome way, so this is where
// the Firefox way is shown to arrive at the same place — and where the three
// things that make it do so are held to what they claim: the manifest pack.js
// generates, the guard in front of importScripts, and the switch that says
// which browser the extension is running in.
//
// It is also where what that switch changes is checked from Firefox's side: the
// update check asking for Firefox's own package, a heartbeat that comes often
// enough to keep an event page up, an overlay that says nothing assuming
// Chrome, and harnesses that can pretend to be Firefox.
suites.firefox = function () {
  const pack = require(path.join(ROOT, 'tools', 'pack.js'));
  const { bootWorker, wait, patternCovers } = require('./background.js');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const swPath = manifest.background.service_worker;
  const sw = fs.readFileSync(path.join(ROOT, swPath), 'utf8');
  const fm = pack.firefoxManifest(manifest, sw);
  const thrown = (fn) => { try { fn(); return ''; } catch (e) { return String(e.message); } };

  // ── firefoxManifest, on shapes the real manifest does not have ──
  {
    const chromeShaped = () => ({
      manifest_version: 3,
      name: 'Shape',
      version: '1.2.3',
      minimum_chrome_version: '116',
      key: 'KEY',
      host_permissions: [
        'http://localhost:8080/*',
        'http://localhost/*',
        'http://localhost:3000/*',
        'https://api.example.org/*',
        'https://api.example.org:8443/*',
      ],
      background: { service_worker: 'src/background/service-worker.js' },
      content_scripts: [{ matches: ['*://*.example.org/*'], js: ['a.js'] }],
    });

    const given = chromeShaped();
    const out = pack.firefoxManifest(given, sw);
    eq(out.host_permissions, ['http://localhost/*', 'https://api.example.org/*'],
      'firefox: a port is taken off each host permission, and patterns that leaves identical are listed once');
    eq(given, chromeShaped(), 'firefox: the manifest it was given is left exactly as it was');
    eq(Object.keys(out),
      ['manifest_version', 'name', 'version', 'host_permissions', 'background', 'content_scripts',
        'browser_specific_settings'],
      'firefox: nothing is added but browser_specific_settings, and nothing that stays moves');
    eq(out.content_scripts, given.content_scripts,
      'firefox: and a key it has no reason to touch is copied as it was');

    ok(/no importScripts list/.test(thrown(() => pack.firefoxManifest(chromeShaped(), '// imports nothing'))),
      'firefox: a service worker with no importScripts list is refused, not made into an empty background');
    ok(/empty/.test(thrown(() => pack.backgroundScripts('importScripts();'))),
      'firefox: and so is an empty list');
    ok(/single-quoted/.test(thrown(() => pack.backgroundScripts("importScripts('/a.js', \"/b.js\");"))),
      'firefox: and a path in double quotes, which would otherwise be left out of the Firefox build unannounced');
    ok(/service worker/.test(thrown(() => pack.firefoxManifest({ manifest_version: 3 }, sw))),
      'firefox: a manifest with no service worker to convert is refused');

    const guarded = "if (typeof importScripts === 'function') {\r\n  importScripts(\r\n"
      + "    '/src/a.js',\r\n    '/src/b/c.js'\r\n  );\r\n}\r\n";
    eq(pack.backgroundScripts(guarded), ['src/a.js', 'src/b/c.js'],
      'firefox: the typeof guard is not mistaken for the call, CRLF is read, and the leading slash goes');

    const withUpdates = pack.firefoxManifest(chromeShaped(), sw, { updateUrl: 'https://example.org/updates.json' });
    eq(withUpdates.browser_specific_settings.gecko.update_url, 'https://example.org/updates.json',
      'firefox: an update address is written into gecko when there is one');
    ok(!('update_url' in pack.firefoxManifest(chromeShaped(), sw, { updateUrl: null }).browser_specific_settings.gecko),
      'firefox: and left out entirely when there is not');
    eq(pack.firefoxManifest(chromeShaped(), sw).browser_specific_settings.gecko.update_url, pack.UPDATE_URL,
      'firefox: unless told otherwise, every Firefox manifest names the one update address');

    const askingGithub = () => ({ ...chromeShaped(), host_permissions: [...chromeShaped().host_permissions, 'https://api.github.com/*'] });
    eq(pack.firefoxManifest(askingGithub(), sw).host_permissions, ['http://localhost/*', 'https://api.example.org/*'],
      "firefox: a manifest naming an update address leaves out GitHub's API, which only the update check it never makes uses");
    eq(pack.firefoxManifest(askingGithub(), sw, { updateUrl: 'https://example.org/updates.json' }).host_permissions,
      ['http://localhost/*', 'https://api.example.org/*'], 'firefox: whichever update address it names');
    eq(pack.firefoxManifest(askingGithub(), sw, { updateUrl: null }).host_permissions,
      ['http://localhost/*', 'https://api.example.org/*', 'https://api.github.com/*'],
      'firefox: while one without an update address, which checks GitHub itself, keeps it where it was');
    missing(JSON.stringify(withUpdates), 'browser_style', 'firefox: browser_style is never written');

    out.browser_specific_settings.gecko.data_collection_permissions.required.push('scribbled');
    missing(JSON.stringify(pack.firefoxManifest(chromeShaped(), sw)), 'scribbled',
      'firefox: changing one manifest it made does not change the next');
    eq(pack.firefoxManifest(chromeShaped(), sw, { id: 'someone-else@example.org' })
      .browser_specific_settings.gecko.id, 'someone-else@example.org',
    'firefox: and a fork can build under an ID of its own');
  }

  // ── updates.json ──
  //
  // The file every signed install reads to find its next version. Firefox takes
  // it exactly as it is written and says nothing when it cannot use it, so it
  // is checked to the letter; and what it links to has to be the signed file
  // the release carries, under the name pack.js gives it.
  {
    const v = '1.21.0';
    const u = pack.updatesManifest(v);
    eq(u, {
      addons: {
        'friendly-chat-extension@jrblaze.org': {
          updates: [{
            version: '1.21.0',
            update_link: 'https://github.com/JRBlaze/FriendlyChatExtension/releases/download/v1.21.0/FriendlyChatExtension-v1.21.0-firefox.xpi',
            applications: { gecko: { strict_min_version: '140.0' } },
          }],
        },
      },
    }, 'firefox: updates.json: exactly the shape Firefox reads — one entry, for this version, under the add-on ID');

    // eq compares JSON, which quietly drops a key whose value is undefined, so
    // the object itself is walked for anything unset.
    const leaves = [];
    const walk = (value, at) => {
      if (Array.isArray(value)) value.forEach((item, i) => walk(item, `${at}[${i}]`));
      else if (value && typeof value === 'object') Object.keys(value).forEach((key) => walk(value[key], `${at}.${key}`));
      else leaves.push([at, value]);
    };
    walk(u, '');
    const unset = leaves.filter(([, value]) => typeof value !== 'string' || value === '').map(([at]) => at);
    eq(unset, [], `firefox: updates.json: every value in it is a string with something in it, none undefined or empty (${unset.join(', ')})`);
    const text = `${JSON.stringify(u, null, 2)}\n`;
    eq(JSON.parse(text), u, 'firefox: updates.json: written out, it parses back as the same object');
    missing(text, 'undefined', 'firefox: updates.json: and the text has no undefined in it');
    ok(/^[\x20-\x7e\n]*$/.test(text), 'firefox: updates.json: plain ASCII, so it is valid UTF-8 whatever it is served as');
    missing(text, 'update_hash', 'firefox: updates.json: no update_hash, which would pin the exact bytes of the file');

    const entry = u.addons[pack.GECKO_ID].updates[0];
    ok(entry.update_link.startsWith('https://'), 'firefox: updates.json: the download is https, as Firefox requires');
    eq(entry.update_link, `${pack.RELEASE_DOWNLOADS}/v${v}/${pack.releaseAssetName(v, 'firefox-xpi')}`,
      "firefox: updates.json: and it is the signed add-on of the release tagged v<version>, by pack.js's name for it");
    const repoOf = (url) => (/^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\//.exec(url) || [])[1];
    ok(repoOf(pack.UPDATE_URL) && repoOf(pack.UPDATE_URL) === repoOf(entry.update_link),
      'firefox: updates.json: from the same repository whose latest release the update address reads it from');

    const current = pack.updatesManifest(manifest.version);
    eq(Object.keys(current.addons), [fm.browser_specific_settings.gecko.id],
      'firefox: updates.json: for this release, under the ID its manifest gives the add-on');
    eq([current.addons[pack.GECKO_ID].updates[0].version,
      current.addons[pack.GECKO_ID].updates[0].applications.gecko.strict_min_version],
    [fm.version, fm.browser_specific_settings.gecko.strict_min_version],
    'firefox: updates.json: with the version and the oldest Firefox its manifest says');
    const forked = pack.updatesManifest(v, { id: 'someone-else@example.org', strictMinVersion: '142.0' });
    eq([Object.keys(forked.addons), forked.addons['someone-else@example.org'].updates[0].applications.gecko.strict_min_version],
      [['someone-else@example.org'], '142.0'],
      'firefox: updates.json: built under another ID or floor, it agrees with a manifest built the same way');

    u.addons[pack.GECKO_ID].updates.push({ version: 'scribbled' });
    missing(JSON.stringify(pack.updatesManifest(v)), 'scribbled',
      'firefox: updates.json: changing one it made does not change the next');

    const accepted = ['v1.21.0', '1.21.0-beta.1', '', '1.2.3.4.5', '01.2.3', '1..2', '1.2.3 ', '1234567890', undefined, null]
      .filter((bad) => !/not a version Firefox can compare/.test(thrown(() => pack.updatesManifest(bad))));
    eq(accepted, [],
      `firefox: updates.json: a version Firefox cannot compare — a tag's v, a suffix, nothing at all — is refused (${accepted.join(' | ')})`);
    eq(['0', '1.21', '1.21.0.4', '10.0.123456789'].map((good) => pack.updatesManifest(good).addons[pack.GECKO_ID].updates[0].version),
      ['0', '1.21', '1.21.0.4', '10.0.123456789'],
      'firefox: updates.json: while one to four plain numbers are taken as they are');
  }

  // ── Which builds the browser updates ──
  //
  // FCM.updatedByBrowser is what the background, the popup and the overlay all
  // ask before they check for, report or offer an update, and it is read off
  // the running manifest: a Firefox build is only updated by Firefox when it
  // names an update_url.
  {
    const byBrowser = (chrome) => load(makeSandbox(chrome ? { chrome } : {}),
      'src/shared/namespace.js', 'src/shared/constants.js', 'src/shared/util.js').updatedByBrowser();
    const running = (m) => ({ runtime: { getManifest: () => JSON.parse(JSON.stringify(m)) } });
    eq(byBrowser(running(fm)), true, 'firefox: updatedByBrowser: the Firefox manifest a release ships is updated by Firefox');
    eq(byBrowser(running(manifest)), false, "firefox: updatedByBrowser: Chrome's manifest is not");
    eq(byBrowser(running(pack.firefoxManifest(manifest, sw, { updateUrl: null }))), false,
      'firefox: updatedByBrowser: nor is a Firefox manifest without an update_url');
    eq(byBrowser(running({ browser_specific_settings: { gecko: { update_url: '' } } })), false,
      'firefox: updatedByBrowser: nor one whose update_url is empty');
    eq(byBrowser({ runtime: { getManifest: () => { throw new Error('Extension context invalidated.'); } } }), false,
      'firefox: updatedByBrowser: a manifest that cannot be read answers false, as every build did before');
    eq(byBrowser(null), false, 'firefox: updatedByBrowser: and so does a page with no extension API at all');
    eq(byBrowser(running({ ...manifest, update_url: 'https://clients2.google.com/service/update2/crx' })), true,
      'store: updatedByBrowser: a Chrome Web Store install, which Chrome gives an update_url, is updated by Chrome');
    eq(byBrowser(running({ ...manifest, update_url: '' })), false,
      'store: updatedByBrowser: but not one whose update_url is empty');
  }

  // ── The Chrome Web Store package ──
  //
  // Uploaded to the store by hand, so everything the store would refuse, or a
  // reviewer would ask about, is checked here instead.
  {
    const store = pack.storeManifest(manifest);
    ok(!('key' in store), 'store: the manifest carries no key, which the store refuses');
    ok(store.description.length <= 132,
      `store: the description is at most the 132 characters the store allows (${store.description.length})`);
    ok('key' in manifest, "store: and the repository's manifest still has its key");
    ok(!store.host_permissions.includes(pack.GITHUB_API_ORIGIN), 'store: no GitHub API host, since the store updates it');
    ok(!store.host_permissions.includes('https://*.workers.dev/*'), 'store: no host for every workers.dev address');
    ok(store.host_permissions.includes(pack.DEFAULT_PROXY_ORIGIN), 'store: only the default Kick proxy');
    eq(pack.DEFAULT_PROXY_ORIGIN, `${load(makeSandbox({}), 'src/shared/namespace.js', 'src/shared/constants.js').DEFAULT_KICK_PROXY_URL}/*`,
      'store: and that is the proxy the extension uses by default');
    eq(store.host_permissions.filter((p) => !manifest.host_permissions.includes(p)), [pack.DEFAULT_PROXY_ORIGIN],
      'store: no other host is added');
    eq({ ...store, key: undefined, host_permissions: undefined },
      { ...JSON.parse(JSON.stringify(manifest)), key: undefined, host_permissions: undefined },
      "store: and nothing else differs from Chrome's manifest");
    ok(/\.zip$/.test(pack.assetName(ROOT, pack.STORE_TARGET)) && !Object.keys(pack.ASSET_SUFFIXES).includes(pack.STORE_TARGET),
      'store: its zip is not one of the files a release carries');
    eq(pack.parseArgs(['out', '--target', 'chrome-store']).target, 'chrome-store', 'store: the target can be asked for');
    ok(!pack.TARGETS.includes(pack.STORE_TARGET), "store: and is not built by --target all");
    const name = (m) => load(makeSandbox({ chrome: { runtime: { getManifest: () => m } } }),
      'src/shared/namespace.js', 'src/shared/constants.js', 'src/shared/util.js').updatingBrowserName();
    eq([name({ ...store, update_url: 'https://clients2.google.com/service/update2/crx' }), name(fm)], ['Chrome', 'Firefox'],
      'store: a store install says Chrome keeps it up to date, and a signed Firefox one says Firefox');
    const built = JSON.parse(pack.manifestBytes(ROOT, pack.STORE_TARGET).toString('utf8'));
    eq(built, store, 'store: the package ships that manifest');
  }

  // ── The overlay's update strip ──
  //
  // The real renderUpdate, lifted out of overlay.js and run over stand-in
  // elements: the overlay itself cannot be mounted here, but this one function
  // needs nothing of it but the strip, the close icon and the manifest. A build
  // Firefox updates by itself is never sent a strip, and one that did arrive
  // must still offer no file to fetch.
  {
    const src = fs.readFileSync(path.join(ROOT, 'src/content/overlay.js'), 'utf8').replace(/\r\n/g, '\n');
    const start = src.indexOf('\n    function renderUpdate(status) {\n');
    const end = src.indexOf('\n    }\n', start + 1);
    ok(start > 0 && end > start, "firefox: strip: (the overlay's renderUpdate is found in overlay.js)");
    const renderUpdateSource = src.slice(start, end + '\n    }\n'.length);
    const releases = 'https://github.com/JRBlaze/FriendlyChatExtension/releases';
    const available = {
      available: true, version: '9.9.9', url: `${releases}/tag/v9.9.9`,
      downloadUrl: `${releases}/download/v9.9.9/FriendlyChatExtension-v9.9.9-firefox.xpi`,
    };
    const strip = (m, status) => {
      const sandbox = makeSandbox({
        chrome: { runtime: { lastError: null, getManifest: () => JSON.parse(JSON.stringify(m)), sendMessage() {} } },
      });
      load(sandbox, 'src/shared/namespace.js', 'src/shared/constants.js', 'src/shared/util.js');
      sandbox.updateEl = stubElement('div', { class: 'fcm-update fcm-hidden' });
      sandbox.ICONS = { close: '<svg></svg>' };
      sandbox.document = { createElement: (name) => Object.assign(stubElement(name), { setAttribute() {} }) };
      vm.runInContext(renderUpdateSource, sandbox, { filename: 'src/content/overlay.js (renderUpdate)' });
      sandbox.renderUpdate(status);
      const el = sandbox.updateEl;
      return {
        shown: !el.classList.contains('fcm-hidden'),
        parts: el.children.map((c) => c.className),
        text: (el.children.find((c) => c.className === 'fcm-update-text') || {}).textContent,
        links: el.children.filter((c) => c.href).map((c) => c.href),
        labels: el.children.filter((c) => c.href).map((c) => c.textContent),
      };
    };
    for (const [what, m] of [['Chrome', manifest], ['a Firefox package without an update_url', pack.firefoxManifest(manifest, sw, { updateUrl: null })]]) {
      eq(strip(m, available), {
        shown: true,
        parts: ['fcm-update-text', 'fcm-update-link', 'fcm-update-link', 'fcm-update-close'],
        text: 'v9.9.9 is out',
        links: [available.downloadUrl, available.url],
        labels: ['Get it', "What's new"],
      }, `firefox: strip: ${what} is shown the version, the file, what changed in it, and a way to dismiss it`);
    }
    // The one that installs itself still offers no file — there is nothing to
    // fetch — but "v9.9.9 is out" is a number, not a reason, and the notes are
    // the only thing this build can usefully say about an update that has
    // already happened.
    eq(strip(fm, available), {
      shown: true,
      parts: ['fcm-update-text', 'fcm-update-link', 'fcm-update-close'],
      text: 'v9.9.9 is out · Firefox updates it by itself',
      links: [available.url],
      labels: ["What's new"],
    }, 'firefox: strip: a build Firefox updates by itself says so, and links what changed but no file');
    // A release with no file for this browser keeps the one link it always had.
    // Its page is where the file would be and where the notes are, so a second
    // link to the same page would say nothing.
    eq(strip(manifest, { ...available, downloadUrl: '' }), {
      shown: true,
      parts: ['fcm-update-text', 'fcm-update-link', 'fcm-update-close'],
      text: 'v9.9.9 is out',
      links: [available.url],
      labels: ['See release'],
    }, 'firefox: strip: a release with no file for this browser still offers its page, as before');

    // A release the check never reached leaves only the generic "latest"
    // address behind. The tag a version is published under can be worked out
    // rather than fetched, so the link is there regardless — and points at the
    // version being offered rather than at whatever is newest.
    const tag = 'https://github.com/JRBlaze/FriendlyChatExtension/releases/tag/v9.9.9';
    eq(strip(manifest, { ...available, url: 'https://github.com/JRBlaze/FriendlyChatExtension/releases/latest', downloadUrl: '' }).links,
      [tag], 'firefox: strip: with no release address stored, the version is enough to find its notes');
    // And an address that is not this repo's releases at all is not put in an
    // href — it falls back to the one worked out here rather than disappearing.
    eq(strip(manifest, { ...available, url: 'https://evil.example/x', downloadUrl: '' }).links,
      [tag], "firefox: strip: nor is one that is not this repo's, which falls back rather than vanishing");
    // The file link is the one this writes into an href inside somebody else's
    // page, so it is held to the same rule.
    eq(strip(manifest, { ...available, downloadUrl: 'https://evil.example/x.zip' }).links,
      [tag, available.url], 'firefox: strip: a download address that is not this repo is not put in an href');
    eq(strip(manifest, { ...available, downloadUrl: `${releases}/../../elsewhere` }).links,
      [tag, available.url], 'firefox: strip: nor one that climbs out of the releases it names');
    eq(strip(fm, { available: false }).shown, false, 'firefox: strip: and with nothing available, shows nothing at all');
  }

  // ── The real list ──
  {
    const list = pack.backgroundScripts(sw);
    eq(fm.background.scripts, [...list, swPath],
      "firefox: the event page runs the worker's imports, then the worker");
    eq(list[0], 'src/shared/namespace.js',
      'firefox: namespace.js first, so FCM and FCM.BROWSER exist before anything reads them');
    const absent = list.filter((f) => !fs.existsSync(path.join(ROOT, f)));
    eq(absent, [], `firefox: every file the worker imports exists (${absent.join(', ')})`);
    eq(list.length, new Set(list).size, 'firefox: none is imported twice');
    ok(!list.includes(swPath), 'firefox: and the worker does not import itself');
    eq(JSON.parse(pack.manifestBytes(ROOT, 'firefox').toString('utf8')), fm,
      'firefox: the manifest pack.js writes for the tree is the one firefoxManifest makes of it');
  }

  // ── The redirect the Twitch app has to list ──
  {
    const url = pack.firefoxRedirectUrl();
    const sha1 = require('crypto').createHash('sha1').update(pack.GECKO_ID, 'utf8').digest('hex');
    eq(url, `https://${sha1}.extensions.allizom.org/`,
      'firefox: the redirect URL is the SHA-1 of the add-on ID under extensions.allizom.org, as Firefox makes it');
    ok(/^https:\/\/[0-9a-f]{40}\.extensions\.allizom\.org\/$/.test(url),
      'firefox: forty lowercase hex characters, and the trailing slash Twitch matches on');
    ok(pack.firefoxRedirectUrl('another@example.org') !== url,
      'firefox: and it follows the ID, so a fork gets its own');
  }

  // ── The command line ──
  {
    eq(pack.parseArgs([]), { outDir: null, target: 'all', unpacked: null },
      'firefox: pack.js with no arguments builds every package');
    eq(pack.parseArgs(['dist']).target, 'all',
      'firefox: and so does `node tools/pack.js dist`, which is what the release workflow runs');
    eq(pack.parseArgs(['out', '--target', 'firefox']), { outDir: 'out', target: 'firefox', unpacked: null },
      'firefox: --target picks one');
    eq(pack.parseArgs(['--target=chrome']).target, 'chrome', 'firefox: written with an equals sign as well');
    eq(pack.parseArgs(['--unpacked', 'dist/firefox']), { outDir: null, target: 'firefox', unpacked: 'dist/firefox' },
      'firefox: --unpacked on its own writes the Firefox folder, the build that cannot load from the repository');
    ok(thrown(() => pack.parseArgs(['--unpacked', 'd', '--target', 'all'])),
      'firefox: --unpacked refuses to put two manifests into one folder');
    ok(thrown(() => pack.parseArgs(['out', '--unpacked', 'd'])),
      'firefox: and an output directory it would never use');
    ok(thrown(() => pack.parseArgs(['--target', 'edge'])),
      'firefox: an unknown target is refused rather than quietly building Chrome');
    ok(thrown(() => pack.parseArgs(['--target'])), 'firefox: and so is a flag missing its value');
    ok(thrown(() => pack.build(ROOT, { target: 'edge' })), 'firefox: build refuses an unknown target too');
  }

  // ── The unpacked folder ──
  {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'fcm-unpacked-'));
    try {
      eq(pack.writeUnpacked(ROOT, dir, 'firefox'), pack.collect(),
        'firefox: the unpacked folder gets exactly the files the zip does');
      ok(fs.readFileSync(path.join(dir, 'manifest.json')).equals(pack.manifestBytes(ROOT, 'firefox')),
        'firefox: under the Firefox manifest');
      ok(fs.readFileSync(path.join(dir, 'src/content/feed.js'))
        .equals(fs.readFileSync(path.join(ROOT, 'src/content/feed.js'))),
      'firefox: with everything else as it is on disk');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    ok(/refusing/.test(thrown(() => pack.writeUnpacked(ROOT, ROOT, 'firefox'))),
      "firefox: it will not write Firefox's manifest over the repository's own");
    contains(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'), '"service_worker"',
      "firefox: which is still Chrome's");
  }

  // ── Top-level names, on a window ──
  //
  // On an event page every background script shares one window's global. A
  // top-level `const location` or `function top` cannot be declared there at
  // all — the file throws before any of it runs — and the vm sandbox the other
  // suites boot in has none of those names, so it could never show that. The
  // rest of the list are names the background reaches through the global, which
  // a declaration would quietly replace for every file loaded after it.
  {
    const CANNOT_REDECLARE = ['window', 'document', 'location', 'top'];
    const LEANED_ON = [
      'self', 'globalThis', 'chrome', 'browser', 'fetch', 'WebSocket', 'URL', 'URLSearchParams',
      'TextEncoder', 'crypto', 'console', 'btoa', 'atob', 'setTimeout', 'clearTimeout', 'setInterval',
      'clearInterval', 'name', 'status', 'parent', 'frames', 'opener', 'open', 'close', 'origin', 'navigator',
    ];
    const declared = [];
    fm.background.scripts.forEach((rel) => {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const re = /^(?:const|let|var|function|async function|class) +([A-Za-z_$][\w$]*)/gm;
      let m;
      while ((m = re.exec(src))) declared.push({ rel, name: m[1] });
    });
    ok(declared.some((d) => d.name === 'sessions') && declared.some((d) => d.name === 'syncHeartbeat'),
      `firefox: the background's top-level declarations were actually found (${declared.length})`);
    const clashes = declared
      .filter((d) => CANNOT_REDECLARE.includes(d.name) || LEANED_ON.includes(d.name))
      .map((d) => `${d.rel}: ${d.name}`);
    eq(clashes, [], `firefox: no background script declares a name the window already owns (${clashes.join(', ')})`);
    const counts = {};
    declared.forEach((d) => { counts[d.name] = (counts[d.name] || 0) + 1; });
    const twice = Object.keys(counts).filter((n) => counts[n] > 1);
    eq(twice, [], `firefox: and no name is declared at the top level of two of them (${twice.join(', ')})`);
  }

  // ── Which browser this is ──
  {
    const detect = (globals) => load(makeSandbox(globals), 'src/shared/namespace.js').BROWSER;
    const served = (origin) => ({ runtime: { getURL: (p) => `${origin}/${p}` } });
    const MOZ = 'moz-extension://2f9a6c1e-7d4b-4c0e-9a51-3b8e6f0d2c47';
    const CRX = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
    eq(detect({ chrome: served(MOZ) }), 'firefox',
      'firefox: an extension served from moz-extension: is running in Firefox');
    eq(detect({ chrome: served(CRX) }), 'chrome',
      'firefox: one served from chrome-extension: is running in Chrome');
    eq(detect({}), 'chrome',
      'firefox: with no chrome global at all — every sandbox that never stubbed one — the answer is Chrome');
    eq(detect({ chrome: { storage: {} } }), 'chrome',
      'firefox: and a stub with no runtime gets an answer rather than an exception');
    eq(detect({ chrome: { runtime: { getURL: () => { throw new Error('Extension context invalidated.'); } } } }),
      'chrome', 'firefox: as does an extension context that has gone away');
    eq(detect({ browser: served(CRX), chrome: served(CRX) }), 'chrome',
      'firefox: a `browser` global, which Chrome 148 and later have too, does not make it Firefox');

    const again = makeSandbox({ chrome: served(MOZ) });
    load(again, 'src/shared/namespace.js');
    again.chrome = served(CRX);
    eq(load(again, 'src/shared/namespace.js').BROWSER, 'firefox',
      'firefox: loading namespace.js a second time keeps the answer it already gave');

    const firstScript = (rel) => (/<script src="([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, rel), 'utf8')) || [])[1];
    eq([firstScript('src/popup/popup.html'), firstScript('src/options/options.html')],
      ['../shared/namespace.js', '../shared/namespace.js'],
      'firefox: the popup and the options page load namespace.js before anything else');
    eq(manifest.content_scripts.map((entry) => (entry.js || [])[0]),
      manifest.content_scripts.map(() => 'src/shared/namespace.js'),
      'firefox: and so does every content script entry');
  }

  // ── What the overlay says and offers, outside Chrome ──
  //
  // The overlay cannot be mounted here: it is a shadow root built out of
  // markup, and there is no DOM to parse that into. So what is held to account
  // is its source — nothing it shows or logs names Chrome, pop-outs are offered
  // without depending on Document PiP, and a stylesheet that will not
  // load is said out loud. tests/harness.html is where each is seen working.
  {
    const src = fs.readFileSync(path.join(ROOT, 'src/content/overlay.js'), 'utf8').replace(/\r\n/g, '\n');
    // Comments name browsers all the time, and should: it is the code that
    // reaches people. A `//` straight after a colon is an address, not a
    // comment.
    const code = src
      .replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1')
      .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
    // Except to tell Firefox's address apart from it: a Firefox user has to know
    // that theirs is not the one a Twitch app set up from Chrome already lists.
    const named = code.split('\n')
      .filter((l) => /\bChrome\b/.test(l) && !/\bFirefox's address\b/.test(l)).map((l) => l.trim());
    eq(named, [],
      `firefox: nothing the overlay shows or logs names Chrome, except to tell Firefox's address from it (${named.join(' | ')})`);
    contains(code, "toast('Allow pop-ups for this site to open a chat window')",
      'firefox: blocked popups explain how to open the chat window');
    contains(code, "toast('The browser would not open a pop-out window')",
      'firefox: and so is one that refuses to open it');
    contains(code, "[Twitch] The browser would not open the window for Twitch's GIF keyboard. ",
      "firefox: as is one that refuses the GIF keyboard's window, in the feed");
    contains(code, "toast('The browser would not open the window — the address is in the feed')",
      'firefox: and in the toast');

    // Ordinary popups work without Document PiP; every tab opens a new window.
    const built = code.indexOf('FCM.createOverlay = function');
    const act = 'popout';
    contains(code, "'_blank', `popup,width=${size.width},height=${size.height}`)", 'firefox: channels do not reuse a named popup');
    missing(code, 'if (!window.documentPictureInPicture)', 'firefox: no PiP does not hide the ordinary popup');
    const markupEnd = code.indexOf('const $ = (sel) => root.querySelector(sel);', built);
    const titleBar = (/<div class="fcm-actions">([\s\S]*?)<\/div>/.exec(code.slice(built, markupEnd)) || [])[1] || '';
    const buttons = titleBar.match(/<button\b[^>]*>/g) || [];
    ok(markupEnd > built && buttons.length > 1, `firefox: (the title bar's buttons are found in the overlay's markup: ${buttons.length})`);
    eq(buttons.filter((b) => b.includes(`data-act="${act}"`)).map((b) => /title="([^"]*)"/.exec(b)[1]),
      ['Pop out into its own window (Shift-click for always-on-top)'],
      `firefox: the pop-out is exactly one title-bar button (data-act="${act}")`);
    contains(code, `else if (act === '${act}') popOut(e.shiftKey);`,
      'firefox: and the one the title bar opens the pop-out for when it is pressed');
    contains(code, `const btn = $('.fcm-actions [data-act="${act}"]');`,
      'firefox: and the one refreshPopButton looks after once the panel is popped out');

    const sheet = /fetch\(chrome\.runtime\.getURL\('src\/content\/overlay\.css'\)\)[\s\S]*?\.catch\(\(e\) => \{([\s\S]*?)\n {6}\}\);/
      .exec(code);
    ok(sheet && /console\.warn\(/.test(sheet[1]),
      'firefox: a stylesheet that will not load is reported in the console rather than swallowed');
    ok(sheet && /if \(stylesheetFailureLogged\) return;/.test(sheet[1])
      && /^ {2}let stylesheetFailureLogged = false;$/m.test(code),
    'firefox: once for the page, not once for every channel it goes through');

    // Ordinary account settings omit redirect setup details. The background
    // still supplies the address for actionable sign-in failure diagnostics.
    missing(code, 'chrome.identity', 'firefox: the overlay no longer asks chrome.identity, which no content script can reach');
    missing(code, "Twitch must list this browser's redirect URL",
      'firefox: ordinary account settings omit the developer setup note');
    missing(code, '<code class="fcm-code">${FCM.escapeHtml(signInAddress.redirectUri)}</code>',
      'firefox: ordinary account settings omit the redirect URL box');
    contains(code, '<code class="fcm-code">${FCM.escapeHtml(authProblem.redirectUri || \'\')}</code>',
      'firefox: a redirect-related sign-in failure retains its escaped diagnostic address');
    ok(/const onFirefox = signInAddress\.browser === 'firefox';/.test(code),
      'firefox: telling the browsers apart by what the background said this one is');
    missing(code, " Firefox's address is different from Chrome's; both can be listed on the same app.",
      'firefox: ordinary settings also omit the browser-specific setup note');
    ok(new RegExp('onFirefox && authProblem\\.redirectUri && authProblem\\.redirectUri === signInAddress\\.redirectUri'
      + "\\s*\\? ` This is Firefox's address for the add-on; it is different from Chrome's, and the app can list both\\.`")
      .test(code), "firefox: and a failed sign-in says the same only of the add-on's own address, not the desktop app's or the proxy's");
    contains(fs.readFileSync(path.join(ROOT, 'src/content/boot.js'), 'utf8'),
      'overlay.setAccounts(msg.accounts, { redirectUri: msg.redirectUri, browser: msg.browser });',
      'firefox: boot.js hands the overlay the address and the browser along with the accounts');
    eq((sw.match(/type: 'auth'/g) || []).length, 1,
      'firefox: the background builds an account summary in exactly one place, so none goes out without them');
  }

  // ── The harnesses, as Firefox ──
  //
  // Both HTML harnesses stub the extension API in an inline script. Run here
  // with the query string a person would add, that stub has to make
  // namespace.js say Firefox, while every other address the overlay asks for is
  // still one the harness's own server can answer.
  {
    function harness(rel, search) {
      const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const script = html.split('<script>').slice(1).map((s) => s.split('</script>')[0])
        .find((s) => s.includes('window.chrome = {'));
      const sandbox = makeSandbox({ location: { search }, document: { createElement: () => ({}) } });
      sandbox.window = sandbox;
      vm.runInContext(script, sandbox, { filename: rel });
      load(sandbox, 'src/shared/namespace.js');
      return sandbox;
    }

    const asFirefox = harness('tests/harness.html', '?browser=firefox');
    eq(asFirefox.FCM.BROWSER, 'firefox', 'firefox: tests/harness.html?browser=firefox runs the overlay as Firefox');
    eq(asFirefox.chrome.runtime.getURL(''), 'moz-extension://harness/',
      'firefox: by answering for the extension from a moz-extension: address');
    ok(/^\/src\/content\/overlay\.css\?t=\d+$/.test(asFirefox.chrome.runtime.getURL('src/content/overlay.css')),
      'firefox: while the stylesheet is still fetched from the server the harness is served by');
    eq(asFirefox.chrome.identity.getRedirectURL(), pack.firefoxRedirectUrl(),
      "firefox: and the redirect it shows is this add-on's own, as pack.js works it out");

    const asChrome = harness('tests/harness.html', '');
    eq(asChrome.FCM.BROWSER, 'chrome', 'firefox: without the switch the harness is Chrome, as it always was');
    ok(/^\/\?t=\d+$/.test(asChrome.chrome.runtime.getURL(''))
      && /\.chromiumapp\.org\/$/.test(asChrome.chrome.identity.getRedirectURL()),
    'firefox: with the same addresses it always gave');

    eq([harness('tests/options-harness.html', '?browser=firefox').FCM.BROWSER,
      harness('tests/options-harness.html', '?collapsed=1').FCM.BROWSER], ['firefox', 'chrome'],
    'firefox: tests/options-harness.html takes the same switch, and is Chrome without it');
  }

  return (async () => {
    // ── The event page gets to the same place as the worker ──
    //
    // One tab through a hello, a join, a message, leaving and closing, booted
    // each way, with every message posted to the tab compared. Running the same
    // files in the same order should make the Firefox way indistinguishable from
    // the Chrome way, and this is what says that it does.
    async function session(opts) {
      const w = bootWorker(opts);
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
        await wait(80);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'somechannel' });
        await wait(60);
        const irc = w.socketFor('irc-ws.chat.twitch.tv');
        if (irc) {
          irc.push('@badges=;color=#00FF00;display-name=Someone;emotes=;id=parity-1;room-id=4242;'
            + 'tmi-sent-ts=1700000000000;user-id=9 '
            + ':someone!someone@someone.tmi.twitch.tv PRIVMSG #somechannel :hello from both\r\n');
        }
        await wait(80);
        w.send({ cmd: 'leave', platform: 'twitch' });
        await wait(40);
        w.listeners.tabRemoved(1);
        await wait(20);
        return { posted: w.posted.map((m) => JSON.stringify(m)), irc: !!irc, loaded: w.loaded };
      } finally { w.teardown(); }
    }

    const viaWorker = await session({});
    const viaScripts = await session({ loadPath: 'scripts' });
    ok(viaWorker.irc && viaScripts.irc, 'firefox: both boots opened a Twitch socket to push the message into');
    ok(viaScripts.posted.some((p) => p.includes('"hello from both"')),
      'firefox: the message reached the tab from the event page');
    ok(viaScripts.posted.some((p) => p.includes('"type":"ready"'))
      && viaScripts.posted.some((p) => p.includes('Left Twitch')),
    "firefox: along with hello's answer and the line saying the chat was left");
    eq(viaScripts.posted, viaWorker.posted,
      'firefox: and the event page posted exactly what the service worker did, in the same order');
    eq(viaScripts.loaded.slice(0, -1), viaWorker.loaded.slice(1),
      'firefox: having run the same files in the same order');

    // ── The guard in front of importScripts ──
    {
      const w = bootWorker({ loadPath: 'scripts', browser: 'firefox' });
      try {
        eq(typeof w.sandbox.importScripts, 'undefined', 'firefox: the event page has no importScripts');
        ok(w.sandbox.window === w.sandbox, 'firefox: and is a window, as an event page is');
        eq(w.loaded, fm.background.scripts, 'firefox: every file in background.scripts ran, in order');
        eq(typeof w.listeners.connect, 'function',
          'firefox: and the worker file still got as far as registering its port listener');
        ok(['message', 'tabRemoved', 'alarm'].every((k) => typeof w.listeners[k] === 'function'),
          'firefox: and every other listener it registers at the top level');
        eq(w.sandbox.FCM.BROWSER, 'firefox', 'firefox: where FCM.BROWSER says Firefox');
      } finally { w.teardown(); }
    }
    {
      const w = bootWorker();
      try {
        eq(w.loaded, [swPath, ...pack.backgroundScripts(sw)],
          "firefox: Chrome's worker still starts itself and imports the same list");
        eq(w.sandbox.FCM.BROWSER, 'chrome', 'firefox: where FCM.BROWSER says Chrome');
      } finally { w.teardown(); }
    }
    {
      // Taken away again, to show the checks above would notice it going: the
      // same file with an unconditional call dies on its very first statement.
      const guard = "if (typeof importScripts === 'function') {";
      ok(sw.includes(guard), 'firefox: the worker guards its importScripts call');
      let error = null;
      try {
        vm.runInContext(sw.replace(guard, 'if (true) {'), makeSandbox(), { filename: swPath });
      } catch (e) { error = e; }
      ok(error && /importScripts is not defined/.test(error.message),
        'firefox: and without the guard an event page throws before a single listener is registered');
    }

    // ── The real content script, talking to the event page ──
    {
      const { bootPair } = require('./endtoend.js');
      const t = bootPair('/alpha', { loadPath: 'scripts', browser: 'firefox' });
      try {
        await wait(300);
        eq(t.joins(), ['JOIN #alpha'],
          'firefox: the content script and the event page between them join the channel the tab opened on');
      } finally { t.teardown(); }
    }

    // ── The update check asks for this browser's own package ──
    //
    // A release carries a file for each browser. The check used to take the
    // first .zip, which was whichever one GitHub listed first: Chrome could be
    // offered Firefox's package, and Firefox Chrome's. Each build now asks for
    // its own by name, and a release without it offers the release page.
    {
      const version = '99.0.0';
      const download = (name) => `https://github.com/JRBlaze/FriendlyChatExtension/releases/download/v${version}/${name}`;
      const CHROME_ZIP = pack.releaseAssetName(version, 'chrome');
      const FIREFOX_UNSIGNED = pack.releaseAssetName(version, 'firefox');
      const FIREFOX_XPI = pack.releaseAssetName(version, 'firefox-xpi');
      // A Firefox package built without an update_url, which is the only kind
      // that still asks GitHub: a signed release names one, and Firefox updates
      // it by itself (the next block).
      const FIREFOX = { loadPath: 'scripts', browser: 'firefox', updateUrl: null };

      async function offered(opts, names) {
        const w = bootWorker({
          ...opts,
          fetchImpl: async (url) => (String(url).includes('api.github.com')
            ? {
              ok: true,
              json: async () => ({
                tag_name: `v${version}`,
                html_url: `https://github.com/JRBlaze/FriendlyChatExtension/releases/tag/v${version}`,
                assets: names.map((name) => ({ name, browser_download_url: download(name) })),
              }),
            }
            : { ok: false, status: 404, json: async () => ({}) }),
        });
        try { return await w.sandbox.FCM.checkForUpdate(true); } finally { w.teardown(); }
      }

      // Firefox's files first, and a Firefox .zip among them: the order and the
      // name that caught Chrome out. (No release carries a Firefox .zip any
      // more — the Chrome builds that took the first .zip are still installed,
      // and the release suite holds releases to that — but this build must not
      // take one even if it did.)
      const both = [`FriendlyChatExtension-v${version}-firefox.zip`, FIREFOX_UNSIGNED, FIREFOX_XPI, CHROME_ZIP];
      const toChrome = await offered({}, both);
      const toFirefox = await offered(FIREFOX, both);
      eq(toChrome.downloadUrl, download(CHROME_ZIP),
        'firefox: from a release carrying both packages, Chrome is offered its own zip, not the first one listed');
      eq(toFirefox.downloadUrl, download(FIREFOX_XPI),
        "firefox: and Firefox the signed add-on, not the unsigned package beside it or Chrome's");
      ok(toChrome.available && toFirefox.available, 'firefox: both being told there is an update');

      const noAddOn = await offered(FIREFOX, [FIREFOX_UNSIGNED, CHROME_ZIP]);
      eq(noAddOn.downloadUrl, '', 'firefox: a release without the Firefox add-on gives Firefox no download at all');
      ok(noAddOn.available && noAddOn.url.endsWith(`/releases/tag/v${version}`),
        'firefox: only the release page, with the update still announced');
      eq((await offered({}, [FIREFOX_UNSIGNED, FIREFOX_XPI])).downloadUrl, '',
        "firefox: and a release without Chrome's zip never hands Chrome one of Firefox's");
      eq((await offered({}, ['FriendlyChatExtension-v98.0.0.zip'])).downloadUrl, '',
        'firefox: nor a file named for some other version');

      // Asked for by the names tools/pack.js gives a release's files, which is
      // also the file updates.json sends every signed install to. For the
      // version in the manifest and for one that is not, so neither side can be
      // taking the version from somewhere the other is not; and for a signed
      // build as well, whose check is off but whose name still has to agree.
      const chromeWorker = bootWorker();
      const firefoxWorker = bootWorker(FIREFOX);
      const signedWorker = bootWorker({ loadPath: 'scripts', browser: 'firefox' });
      try {
        for (const v of [manifest.version, version]) {
          eq(chromeWorker.sandbox.FCM.releaseAssetName(v), pack.releaseAssetName(v, 'chrome'),
            `firefox: for v${v}, the file Chrome's update check looks for is the one pack.js names for Chrome`);
          eq(firefoxWorker.sandbox.FCM.releaseAssetName(v), pack.releaseAssetName(v, 'firefox-xpi'),
            `firefox: for v${v}, Firefox's is the signed add-on pack.js names`);
          eq(signedWorker.sandbox.FCM.releaseAssetName(v), pack.releaseAssetName(v, 'firefox-xpi'),
            `firefox: for v${v}, on a build with an update_url too`);
        }
        eq(chromeWorker.sandbox.FCM.releaseAssetName(manifest.version), pack.assetName(ROOT, 'chrome'),
          'firefox: the file Chrome looks for is the one pack.js builds for Chrome');
        eq(firefoxWorker.sandbox.FCM.releaseAssetName(manifest.version), pack.assetName(ROOT, 'firefox-xpi'),
          "firefox: and Firefox's is pack.js's Firefox archive, signed, under the same name");
        eq(pack.updatesManifest(manifest.version).addons[pack.GECKO_ID].updates[0].update_link.split('/').pop(),
          firefoxWorker.sandbox.FCM.releaseAssetName(manifest.version),
          'firefox: which is the very file updates.json sends every signed install to');
      } finally {
        chromeWorker.teardown();
        firefoxWorker.teardown();
        signedWorker.teardown();
      }
    }

    // ── A signed build leaves updating to Firefox ──
    //
    // A Firefox manifest that names an update_url is updated by Firefox, from
    // that address, so the extension's own check has nothing to do there: no
    // alarm, not one request to GitHub, nothing reported, no dot. An update a
    // build without an update_url found and stored, and the alarm it left
    // scheduled, must not bring any of it back. Chrome, and a Firefox package
    // without an update_url, go on exactly as they did.
    {
      const version = '99.0.0';
      const XPI = `FriendlyChatExtension-v${version}-firefox.xpi`;
      const releases = 'https://github.com/JRBlaze/FriendlyChatExtension/releases';
      const UPDATE = load(makeSandbox(), 'src/shared/namespace.js', 'src/shared/constants.js').STORAGE_KEYS.update;
      const stored = () => ({
        local: {
          [UPDATE]: { latest: version, url: `${releases}/tag/v${version}`, downloadUrl: `${releases}/download/v${version}/${XPI}` },
        },
      });
      const leftScheduled = { 'fcm-update-check': { periodInMinutes: 360, delayInMinutes: 1 } };
      // Every address the background fetches, and a GitHub that would answer
      // with a newer release if it were asked.
      const booted = (opts) => {
        const requests = [];
        const w = bootWorker({
          ...opts,
          fetchImpl: async (url) => {
            requests.push(String(url));
            return String(url).includes('api.github.com')
              ? {
                ok: true,
                json: async () => ({
                  tag_name: `v${version}`,
                  html_url: `${releases}/tag/v${version}`,
                  assets: [{ name: XPI, browser_download_url: `${releases}/download/v${version}/${XPI}` }],
                }),
              }
              : { ok: false, status: 404, json: async () => ({}) };
          },
        });
        return { w, github: () => requests.filter((u) => u.includes('api.github.com')) };
      };
      const asked = (w, msg) => new Promise((resolve) => { w.listeners.message(msg, {}, resolve); });
      const SIGNED = { loadPath: 'scripts', browser: 'firefox' };

      {
        const { w, github } = booted({ ...SIGNED, seed: stored(), alarms: leftScheduled });
        try {
          eq(w.manifest.browser_specific_settings.gecko.update_url, pack.UPDATE_URL,
            'firefox: self-updating: (booted under the Firefox manifest a release ships, update_url and all)');
          ok(w.sandbox.FCM.updatedByBrowser(), 'firefox: self-updating: the background can tell Firefox updates it');
          await wait(60);
          ok(!w.alarms.has('fcm-update-check'),
            'firefox: self-updating: the update check an earlier build left scheduled is taken away');
          w.sandbox.FCM.watchForUpdates();
          await wait(20);
          ok(!w.alarms.has('fcm-update-check'), 'firefox: self-updating: and a later start schedules none');

          const status = await w.sandbox.FCM.updateStatus();
          eq([status.available, status.version, status.downloadUrl, status.installed], [false, '', '', manifest.version],
            'firefox: self-updating: nothing is reported as available, even with a newer release stored');
          // And says nothing about where to read what is in the version
          // running: working that out means knowing what the newest release is,
          // which is the one thing this build never asks. The popup answers it
          // for itself there.
          eq(status.installedUrl, undefined,
            'firefox: self-updating: and offers no answer it has no way to work out');
          const checked = await w.sandbox.FCM.checkForUpdate(true);
          eq([checked.available, checked.checked, checked.downloadUrl], [false, false, ''],
            'firefox: self-updating: a check asked for directly makes none, says it made none, and finds nothing');
          const popupAsked = await asked(w, { cmd: 'updateCheck' });
          eq([popupAsked.available, popupAsked.checked], [false, false],
            "firefox: self-updating: and so does the popup's 'updateCheck' message");
          eq((await asked(w, { cmd: 'updateStatus' })).available, false,
            "firefox: self-updating: as does its 'updateStatus'");

          const tab = w.makeTab(1).connect();
          tab.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
          w.listeners.alarm({ name: 'fcm-update-check' });
          await wait(80);
          eq(github(), [],
            'firefox: self-updating: not one request goes to api.github.com — at start, when asked, or when the old alarm fires');
          eq(tab.of('update'), [], 'firefox: self-updating: no tab is told about an update');
          eq(w.badge.text, '', 'firefox: self-updating: and no dot is painted on the toolbar icon');
          await w.sandbox.FCM.dismissUpdate(version);
          await wait(20);
          eq(w.badge.text, '', 'firefox: self-updating: nor by dismissing one');
        } finally { w.teardown(); }
      }
      {
        const { w } = booted({ ...SIGNED });
        try {
          await wait(60);
          eq([...w.alarms.keys()].filter((name) => name === 'fcm-update-check'), [],
            'firefox: self-updating: a fresh install never schedules an update check');
        } finally { w.teardown(); }
      }

      // A version newer than anything GitHub has published was built here rather
      // than installed from a release, so nothing is published under that name
      // and its tag is a 404. Only a build that checks can tell, which is why
      // the background works it out and the popup follows.
      {
        const { w } = booted({ seed: { local: { [UPDATE]: { latest: '0.0.1', url: `${releases}/tag/v0.0.1` } } } });
        try {
          const status = await w.sandbox.FCM.updateStatus();
          ok(!status.available, 'firefox: unreleased: a build newer than every release is not offered one');
          eq(status.installedUrl, `${releases}/latest`,
            'firefox: unreleased: and its notes go to the releases page rather than to a tag that is not there');
        } finally { w.teardown(); }
      }

      for (const [what, opts] of [
        ['Chrome', {}],
        ['a Firefox package without an update_url', { ...SIGNED, updateUrl: null }],
      ]) {
        {
          const { w, github } = booted({ ...opts, seed: stored() });
          try {
            ok(!w.sandbox.FCM.updatedByBrowser(), `firefox: ${what}: is not updated by the browser`);
            await wait(60);
            ok(w.alarms.has('fcm-update-check'), `firefox: ${what}: still schedules the update check`);
            ok((await w.sandbox.FCM.updateStatus()).available, `firefox: ${what}: still reports the stored update`);
            eq((await w.sandbox.FCM.updateStatus()).installedUrl,
              `${releases}/tag/v${manifest.version}`,
              `firefox: ${what}: and says where to read what is in the version running`);
            eq(w.badge.text, '●', `firefox: ${what}: still paints the dot`);
            const tab = w.makeTab(1).connect();
            tab.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
            w.listeners.alarm({ name: 'fcm-update-check' });
            await wait(80);
            eq(github().length, 1, `firefox: ${what}: and the alarm still asks GitHub`);
            ok(tab.of('update').length > 0, `firefox: ${what}: with the tab told about the update`);
          } finally { w.teardown(); }
        }
        {
          const { w } = booted({ ...opts, alarms: leftScheduled });
          try {
            await wait(60);
            eq(w.alarms.get('fcm-update-check'), leftScheduled['fcm-update-check'],
              `firefox: ${what}: an update check already scheduled is left alone`);
          } finally { w.teardown(); }
        }
      }
    }

    // ── A heartbeat that keeps an event page up ──
    //
    // Firefox puts an idle event page away after thirty seconds, and an open
    // socket does not count as activity; an alarm firing does. So there the
    // alarm has to come well inside those thirty seconds, while Chrome keeps the
    // thirty-second beat it has always had.
    {
      const periods = {};
      for (const [name, opts] of [
        ['firefox', { loadPath: 'scripts', browser: 'firefox' }],
        ['chrome', {}],
        ['chrome, from background.scripts', { loadPath: 'scripts' }],
      ]) {
        const w = bootWorker(opts);
        try {
          const tab = w.makeTab(1).connect();
          tab.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
          await wait(40);
          tab.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
          await wait(40);
          const alarm = w.alarms.get('fcm-heartbeat');
          periods[name] = alarm ? alarm.periodInMinutes : null;
        } finally { w.teardown(); }
      }
      eq(periods.firefox, 0.25, 'firefox: with a tab joined, the event page gets a heartbeat every fifteen seconds');
      ok(periods.firefox * 60 < 30,
        'firefox: which is inside the thirty seconds Firefox lets an idle event page live, not level with them');
      eq(periods.chrome, 0.5, "firefox: Chrome's service worker keeps its heartbeat every thirty");
      eq(periods['chrome, from background.scripts'], 0.5,
        'firefox: and the period follows the browser, not the way the files were loaded');
    }

    // ── The sign-in address, sent with every account summary ──
    //
    // The overlay shows the redirect URL a platform has to list and cannot ask
    // for it: chrome.identity is not there for content scripts. So the
    // background sends it with the accounts, with the browser it belongs to.
    for (const [browser, opts] of [['chrome', {}], ['firefox', { loadPath: 'scripts', browser: 'firefox' }]]) {
      const w = bootWorker(opts);
      try {
        const address = w.sandbox.chrome.identity.getRedirectURL();
        const tab = w.makeTab(1).connect();
        tab.send({ cmd: 'authStatus' });
        await wait(30);
        tab.send({ cmd: 'disconnectAccount', platform: 'twitch' });
        await wait(30);
        await w.sandbox.FCM.auth.onCleared('kick');
        const summaries = tab.of('auth');
        eq(summaries.length, 3,
          `firefox: ${browser}: asking, signing out, and an account the store gave up on each send the tab a summary`);
        eq(summaries.map((m) => [m.redirectUri, m.browser]), summaries.map(() => [address, browser]),
          `firefox: ${browser}: and every one carries the extension's sign-in address and the browser`);
        ok(browser === 'firefox'
          ? address === pack.firefoxRedirectUrl()
          : /^https:\/\/[a-z]+\.chromiumapp\.org\/$/.test(address),
        `firefox: ${browser}: which is ${browser === 'firefox' ? "the add-on's allizom.org address" : "Chrome's chromiumapp.org one"}`);
      } finally { w.teardown(); }
    }

    // ── A Firefox sign-in's own explanation reaches the tab as written ──
    //
    // Both refusals a Firefox Kick sign-in can now make before opening anything
    // name the proxy, and the explainer reads anything naming the proxy as the
    // proxy being unreachable — the wrong problem, and the wrong fix, for both.
    for (const [what, settings, extra, words] of [
      ['an old proxy', { kickRedirect: 'proxy', kickProxyUrl: 'https://proxy.example' }, {}, 'Redeploy it'],
      ['no leave to read localhost', {}, { grants: [] }, 'under Site access'],
    ]) {
      const w = bootWorker({
        loadPath: 'scripts',
        browser: 'firefox',
        ...extra,
        fetchImpl: async (url) => (String(url).includes('/kick-config')
          ? { ok: true, json: async () => ({ client_id: 'kick-cid' }) }
          : { ok: false, status: 404, json: async () => ({}) }),
      });
      try {
        w.storage.local[w.sandbox.FCM.STORAGE_KEYS.settings] = { ...settings, savedAt: Date.now() };
        const tab = w.makeTab(1).connect();
        tab.send({ cmd: 'connectAccount', platform: 'kick' });
        await wait(40);
        const failure = tab.last('authError');
        contains(failure && failure.message, words, `firefox: ${what}: the tab is told what to do about it`);
        missing(failure && failure.message, 'Could not reach the Kick proxy',
          `firefox: ${what}: not that the proxy could not be reached`);
        eq(failure && failure.needsRedirectSetup, false, `firefox: ${what}: and is not sent to register a redirect`);
      } finally { w.teardown(); }
    }

    // ── What the worker forwards a sign-in to, and how it starts one ──
    //
    // /kick-callback hands Kick's code on to whatever address the state names,
    // so its allow-list is all that stands between it and an open redirect. It
    // now holds Firefox's addresses as well as Chrome's, and each has to be
    // exactly the shape a browser makes, not something that merely resembles
    // one.
    {
      const worker = loadWorker();
      const encode = (text) => Buffer.from(text, 'binary').toString('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const stateFor = (target) => `n0nce~${encode(target)}`;
      const CHROME_ID = 'bbjieacidkcngofgddlfipiajcchdaik';
      const HASH = /^https:\/\/([0-9a-f]{40})\./.exec(pack.firefoxRedirectUrl())[1];
      const CHROME = `https://${CHROME_ID}.chromiumapp.org/`;
      const FIREFOX = `https://${HASH}.extensions.allizom.org/`;

      [
        [CHROME, "a Chrome extension's address"],
        [CHROME.slice(0, -1), "a Chrome extension's address without its trailing slash"],
        [FIREFOX, "a Firefox add-on's address"],
        [FIREFOX.slice(0, -1), "a Firefox add-on's address without its trailing slash"],
      ].forEach(([target, what]) => {
        eq(worker.decodeTarget(stateFor(target)), target, `firefox: worker: forwards to ${what}`);
      });

      [
        [`https://${HASH.toUpperCase()}.extensions.allizom.org/`, 'a hash in uppercase'],
        [`https://${HASH.slice(1)}.extensions.allizom.org/`, 'a hash of 39 characters'],
        [`https://${HASH}a.extensions.allizom.org/`, 'a hash of 41'],
        [`https://${HASH.slice(0, -1)}g.extensions.allizom.org/`, 'a hash with a character that is not hex'],
        [`https://${HASH}.extensions.allizom.org.evil.com/`, "the allizom.org host with somebody else's domain after it"],
        [`https://x.${HASH}.extensions.allizom.org/`, 'an extra label in front of the hash'],
        [`http://${HASH}.extensions.allizom.org/`, 'plain http'],
        [`${FIREFOX}path`, 'a path'],
        [`${FIREFOX}?q`, 'a query'],
        [`${FIREFOX}#f`, 'a fragment'],
        [`https://user@${HASH}.extensions.allizom.org/`, 'userinfo in front of the host'],
        [`https://${HASH}.extensions.allizom.org:443/`, 'a port, even the one https uses anyway'],
        [`http://127.0.0.1/mozoauth2/${HASH}`, "Firefox's loopback form, which the extension never uses"],
        [`${FIREFOX}\n`, 'a trailing newline'],
        [`https://${CHROME_ID.slice(1)}.chromiumapp.org/`, 'a Chrome ID of 31 letters'],
        [`https://${CHROME_ID}a.chromiumapp.org/`, 'a Chrome ID of 33'],
        [`https://${CHROME_ID.slice(0, -1)}q.chromiumapp.org/`, 'a letter no Chrome ID uses'],
        [`https://${CHROME_ID}.chromiumapp.org.evil.com/`, "the chromiumapp.org host with somebody else's domain after it"],
        [`${CHROME}#f`, 'a Chrome address with a fragment'],
        ['https://evil.example/', 'anywhere else at all'],
      ].forEach(([target, what]) => {
        eq(worker.decodeTarget(stateFor(target)), null, `firefox: worker: refuses ${what}`);
      });
      eq(worker.decodeTarget('n0nce~!!!!'), null, 'firefox: worker: refuses a target that is not base64');
      eq(worker.decodeTarget(encode(FIREFOX)), null, 'firefox: worker: and a state with no ~ to find a target after');
      eq(worker.decodeTarget('n0nce~'), null, 'firefox: worker: or nothing after it');

      // A deployment can pin the hosts it serves. Unset, which is the default,
      // it serves every extension's address.
      const pinned = { ALLOWED_REDIRECT_HOSTS: ` ${HASH}.extensions.allizom.org , ` };
      eq(worker.decodeTarget(stateFor(FIREFOX), pinned), FIREFOX,
        'firefox: worker: ALLOWED_REDIRECT_HOSTS still forwards to a host it lists');
      eq(worker.decodeTarget(stateFor(CHROME), pinned), null,
        'firefox: worker: and to no other, however well-formed');
      eq(worker.decodeTarget(stateFor('https://evil.example/'), { ALLOWED_REDIRECT_HOSTS: 'evil.example' }), null,
        'firefox: worker: pinning a host only ever narrows the shapes, and cannot add one');
      eq(worker.decodeTarget(stateFor(CHROME), { ALLOWED_REDIRECT_HOSTS: ' , ' }), CHROME,
        'firefox: worker: and a list with nothing in it pins nothing');

      const env = { KICK_CLIENT_ID: 'worker-kick-cid', KICK_CLIENT_SECRET: 'secret', TWITCH_CLIENT_ID: 'tw-cid' };
      const page = async (res) => ({
        status: res.status,
        type: res.headers.get('Content-Type') || '',
        location: res.headers.get('Location'),
        text: await res.text(),
      });
      const NO_TARGET = 'This sign-in link did not name a browser-extension address this proxy returns to. '
        + 'Start the sign-in again from the extension.';

      // /kick-callback, handing Kick's answer to the add-on.
      {
        const state = stateFor(FIREFOX);
        const res = await worker.fetch(
          `https://proxy.example/kick-callback?code=CODE&state=${encodeURIComponent(state)}&scope=chat%3Awrite`,
          undefined, env
        );
        eq(res.status, 302, "firefox: worker: /kick-callback answers a Firefox add-on's state with a redirect");
        const to = new URL(res.headers.get('Location'));
        eq(to.host, `${HASH}.extensions.allizom.org`, "firefox: worker: to the add-on's allizom.org host");
        ok(res.headers.get('Location').startsWith(FIREFOX),
          "firefox: worker: beginning with the very address Firefox's sign-in window is waiting for");
        eq([to.searchParams.get('code'), to.searchParams.get('state'), to.searchParams.get('scope')],
          ['CODE', state, 'chat:write'], 'firefox: worker: carrying everything Kick sent back, unaltered');

        const refused = await page(await worker.fetch(
          `https://proxy.example/kick-callback?code=CODE&state=${encodeURIComponent(stateFor('https://evil.example/'))}`,
          undefined, env
        ));
        eq([refused.status, refused.location], [400, null],
          'firefox: worker: /kick-callback refuses any other address, and sends nobody anywhere');
        ok(refused.type.includes('text/html') && refused.text.includes(NO_TARGET),
          'firefox: worker: with a page saying the link named no extension address it returns to');
      }

      // /kick-authorize, starting a Firefox sign-in.
      {
        const state = stateFor(FIREFOX);
        const asked = new URLSearchParams({
          scope: 'user:read chat:write',
          code_challenge: 'CHALLENGE',
          code_challenge_method: 'S256',
          state,
          // What a caller might try to choose for itself.
          client_id: 'somebody-elses-app',
          redirect_uri: 'https://evil.example/collect',
          response_type: 'token',
        });
        const res = await worker.fetch(`https://proxy.example/kick-authorize?${asked}`, undefined, env);
        eq(res.status, 302, 'firefox: worker: /kick-authorize bounces the sign-in on');
        const to = new URL(res.headers.get('Location'));
        eq(`${to.origin}${to.pathname}`, 'https://id.kick.com/oauth/authorize',
          "firefox: worker: to Kick's own consent page and nowhere else");
        eq(to.searchParams.getAll('client_id'), ['worker-kick-cid'],
          "firefox: worker: under the worker's client id, whatever the link asked for");
        eq(to.searchParams.getAll('redirect_uri'), ['https://proxy.example/kick-callback'],
          "firefox: worker: returning to the worker's own callback, whatever the link asked for");
        eq(to.searchParams.getAll('response_type'), ['code'], 'firefox: worker: as a code flow, whatever the link asked for');
        eq([to.searchParams.get('scope'), to.searchParams.get('code_challenge'),
          to.searchParams.get('code_challenge_method'), to.searchParams.get('state')],
        ['user:read chat:write', 'CHALLENGE', 'S256', state],
        'firefox: worker: with the scopes, the PKCE challenge and the state passed on as they came');

        const elsewhere = await worker.fetch(
          `https://friendly-chat-kick-proxy.jrblaze.workers.dev/kick-authorize?${asked}`, undefined, env
        );
        eq(new URL(elsewhere.headers.get('Location')).searchParams.get('redirect_uri'),
          'https://friendly-chat-kick-proxy.jrblaze.workers.dev/kick-callback',
          'firefox: worker: the callback is always on whichever worker was asked');

        const bad = await page(await worker.fetch(
          `https://proxy.example/kick-authorize?state=${encodeURIComponent(stateFor('https://evil.example/'))}&client_id=x`,
          undefined, env
        ));
        eq([bad.status, bad.location], [400, null],
          'firefox: worker: a state naming any other address gets a 400 and no bounce at all');
        ok(bad.type.includes('text/html') && bad.text.includes(NO_TARGET),
          'firefox: worker: but a page saying what was wrong with the link');
        eq((await page(await worker.fetch('https://proxy.example/kick-authorize', undefined, env))).status, 400,
          'firefox: worker: as does a link with no state at all');
        const unset = await page(await worker.fetch(
          `https://proxy.example/kick-authorize?state=${encodeURIComponent(state)}`, undefined, {}
        ));
        eq([unset.status, unset.location], [400, null], 'firefox: worker: a worker with no Kick client id bounces nobody');
        contains(unset.text, 'This proxy holds no Kick client id.', 'firefox: worker: and says it holds none');
        eq((await worker.fetch(`https://proxy.example/kick-authorize?${asked}`, { method: 'POST' }, env)).status, 404,
          'firefox: worker: and only a GET starts a sign-in');
      }

      // /kick-config, saying what the worker can do.
      {
        const config = await (await worker.fetch('https://proxy.example/kick-config', undefined, env)).json();
        eq(config, { client_id: 'worker-kick-cid', features: ['kick-authorize', 'allizom-redirect'] },
          'firefox: worker: /kick-config lists what the worker can do beside its client id');
        ok(fs.readFileSync(path.join(ROOT, 'src/background/auth.js'), 'utf8').includes("features.includes('kick-authorize')"),
          'firefox: worker: under the very name the extension looks for before sending Firefox to /kick-authorize');
      }
    }

    // ── Site access: what Firefox is not letting the add-on use ──
    //
    // Firefox grants an add-on's sites at install and then lets anyone take any
    // of them back, and an update that adds one is installed without it. So the
    // add-on asks what it really has (FCM.hostAccess), and says what is missing
    // where it can: a line in the feed for a service, the toolbar badge for
    // Twitch or Kick themselves. Chrome does none of it.
    {
      const util = (chrome) => load(makeSandbox(chrome === undefined ? {} : { chrome }),
        'src/shared/namespace.js', 'src/shared/constants.js', 'src/shared/util.js');
      function asking(answer) {
        const asked = [];
        const FCM = util({
          runtime: {
            getURL: (p = '') => `moz-extension://2f9a6c1e-7d4b-4c0e-9a51-3b8e6f0d2c47/${p}`,
            getManifest: () => ({ version: '1.2.3', host_permissions: fm.host_permissions }),
          },
          permissions: { contains: (query) => { asked.push(query); return answer(query); } },
        });
        return { FCM, asked };
      }
      // Firefox's answer for a set of granted patterns: yes for any origin one
      // of them covers, not only for one written the same.
      const granting = (grants) => async ({ origins }) => origins.every((o) => grants.some((g) => patternCovers(g, o)));
      const grantedBut = (...gone) => granting(fm.host_permissions.filter((o) => !gone.includes(o)));
      const TWITCH = '*://*.twitch.tv/*';
      const KICK = '*://*.kick.com/*';

      {
        const { FCM, asked } = asking(grantedBut());
        eq(await FCM.hostAccess(), { origins: fm.host_permissions, missing: [], sitesMissing: [] },
          'firefox: hostAccess: with every site granted, nothing is missing');
        eq(asked, fm.host_permissions.map((o) => ({ origins: [o] })),
          'firefox: hostAccess: having asked about each origin the manifest lists, one at a time and in order');
      }
      {
        const { FCM } = asking(grantedBut('https://7tv.io/*', KICK, 'http://localhost/*'));
        const found = await FCM.hostAccess();
        eq(found.missing, [KICK, 'http://localhost/*', 'https://7tv.io/*'],
          "firefox: hostAccess: the ones not granted, in the manifest's order");
        eq(found.sitesMissing, [KICK],
          'firefox: hostAccess: and which of those is a site the overlay is drawn on');
      }
      {
        const { FCM } = asking(async ({ origins }) => {
          if (origins[0] === 'https://7tv.io/*') throw new Error('No such permission');
          return origins[0] !== 'https://api.frankerfacez.com/*';
        });
        eq((await FCM.hostAccess()).missing, ['https://api.frankerfacez.com/*'],
          'firefox: hostAccess: a question that is refused counts as granted, and the rest are still asked');
      }

      // A site allowed one address at a time. Firefox's extensions menu grants
      // "Always allow on www.twitch.tv" as that address alone, and "Only when
      // clicked" takes the whole-site grant away first. The overlay is drawn on
      // the channel pages all the same, so the site is not missing — unless the
      // address allowed is not the one those pages are on.
      for (const [what, site, grants, stillMissing] of [
        ['www.twitch.tv, in either scheme', TWITCH, ['*://www.twitch.tv/*'], false],
        ['www.twitch.tv over https and over http, a grant for each', TWITCH, ['https://www.twitch.tv/*', 'http://www.twitch.tv/*'], false],
        ['kick.com', KICK, ['*://kick.com/*'], false],
        ['twitch.tv without the www', TWITCH, ['*://twitch.tv/*'], true],
        ['clips.twitch.tv', TWITCH, ['*://clips.twitch.tv/*'], true],
        ['www.twitch.tv over plain http alone', TWITCH, ['http://www.twitch.tv/*'], true],
        ['www.kick.com', KICK, ['*://www.kick.com/*'], true],
      ]) {
        const { FCM, asked } = asking(granting([...fm.host_permissions.filter((o) => o !== site), ...grants]));
        const found = await FCM.hostAccess();
        eq([found.missing.includes(site), found.sitesMissing], [stillMissing, stillMissing ? [site] : []],
          `firefox: hostAccess: ${FCM.originLabel(site)} allowed only on ${what} ${stillMissing
            ? 'is still missing, the overlay not being drawn there' : 'is not missing, since that is where the overlay is drawn'}`);
        eq(asked.slice(fm.host_permissions.indexOf(site) + 1, fm.host_permissions.indexOf(site) + 2), [{ origins: FCM.SITE_PAGES[site] }],
          `firefox: hostAccess: (${what}: the address the overlay is drawn on is asked about straight after the whole site)`);
      }
      {
        const { FCM } = asking(({ origins }) => {
          if (origins[0] === fm.host_permissions[0]) throw new TypeError('permissions.contains is not a function');
          return Promise.resolve(false);
        });
        eq((await FCM.hostAccess()).missing, fm.host_permissions.slice(1),
          'firefox: hostAccess: as does one that throws where it is asked');
      }
      {
        const noApi = util({ runtime: { getManifest: () => ({ version: '1.2.3', host_permissions: fm.host_permissions }) } });
        eq(await noApi.hostAccess(), { origins: fm.host_permissions, missing: [], sitesMissing: [] },
          'firefox: hostAccess: with no permissions API at all, as in a content script, every origin counts as granted');
        eq(await util().hostAccess(), { origins: [], missing: [], sitesMissing: [] },
          'firefox: hostAccess: with no extension API whatever, there is simply nothing to check');
        const unlisted = util({ runtime: { getManifest: () => ({ version: '1.2.3' }) }, permissions: { contains: async () => false } });
        eq(await unlisted.hostAccess(), { origins: [], missing: [], sitesMissing: [] },
          'firefox: hostAccess: nor in a manifest that lists no host permissions');
      }
      {
        const FCM = util();
        eq(FCM.SITE_ORIGINS.filter((o) => manifest.host_permissions.includes(o) && fm.host_permissions.includes(o)),
          FCM.SITE_ORIGINS, 'firefox: the two sites are written exactly as both manifests list them');
        eq([...new Set(manifest.content_scripts.flatMap((entry) => entry.matches))], FCM.SITE_ORIGINS,
          'firefox: and are exactly where the content scripts run, so a missing one is a site with no overlay');
        eq(Object.keys(FCM.SITE_PAGES), FCM.SITE_ORIGINS, 'firefox: each site has the address its overlay is drawn on');
        eq(FCM.SITE_ORIGINS.map((site) => FCM.SITE_PAGES[site].every((page) => patternCovers(site, page))), [true, true],
          'firefox: an address on that site, where its content scripts run, and which its whole-site grant covers');
        eq(['*://*.twitch.tv/*', 'https://api.github.com/*', 'http://localhost/*', 'https://*.workers.dev/*',
          'http://localhost:8080/*'].map(FCM.originLabel),
        ['twitch.tv', 'api.github.com', 'localhost', 'workers.dev', 'localhost'],
        'firefox: an origin is named by the host a person would know it by');
        const odd = fm.host_permissions.map(FCM.originLabel).filter((label) => !/^[a-z0-9.-]+$/.test(label));
        eq(odd, [], `firefox: and every origin the add-on asks for comes out as a plain host (${odd.join(', ')})`);
      }

      const FIREFOX = { loadPath: 'scripts', browser: 'firefox' };
      const allBut = (...gone) => fm.host_permissions.filter((o) => !gone.includes(o));
      const LINE = /Firefox has not allowed access/;
      const told = (tab) => tab.of('sys').map((m) => m.text).filter((text) => LINE.test(text));
      const hello = (tab, channel, site = 'twitch') => tab.send({ cmd: 'hello', site, channel, hints: [] });

      // The line in the feed, for a service.
      {
        const w = bootWorker({ ...FIREFOX, grants: allBut('https://7tv.io/*', 'https://api.betterttv.net/*') });
        try {
          const tab = w.makeTab(1).connect();
          hello(tab, 'alpha');
          await wait(80);
          eq(told(tab), ['[Merged] Firefox has not allowed access to 7tv.io, api.betterttv.net — emotes, history or '
            + "sign-in that depend on them will be missing. Allow it from the extension's options page (Site access)."],
          'firefox: site access: a tab is told which services Firefox is not letting the add-on reach, and where to allow them');
          const at = tab.inbox.findIndex((m) => m.type === 'sys' && LINE.test(m.text));
          ok(at > tab.inbox.findIndex((m) => m.type === 'ready'),
            "firefox: site access: after hello's answer, when there is a panel to show it in");
          hello(tab, 'beta');
          await wait(80);
          hello(tab, 'beta');
          await wait(40);
          eq(told(tab).length, 1, 'firefox: site access: once for the tab, not again with every channel it goes to');
          const other = w.makeTab(2).connect();
          hello(other, 'gamma', 'kick');
          await wait(80);
          eq(told(other).length, 1, 'firefox: site access: while a second tab is told for itself');
        } finally { w.teardown(); }
      }
      {
        const w = bootWorker({ ...FIREFOX, grants: allBut('https://recent-messages.robotty.de/*') });
        try {
          const tab = w.makeTab(1).connect();
          hello(tab, '');
          await wait(60);
          eq(told(tab), [], 'firefox: site access: a hello from a page on no channel, with no panel to show it, is told nothing');
          hello(tab, 'alpha');
          await wait(80);
          eq(told(tab).length, 1, 'firefox: site access: the tab is told once it is on a channel');
          contains(told(tab)[0], 'access to recent-messages.robotty.de —', 'firefox: site access: about the one service that is missing');
        } finally { w.teardown(); }
      }
      {
        const w = bootWorker({ ...FIREFOX, grants: allBut('*://*.kick.com/*') });
        try {
          const tab = w.makeTab(1).connect();
          hello(tab, 'alpha');
          await wait(80);
          eq(told(tab), [], 'firefox: site access: Kick itself missing is not a line in the feed of a Twitch tab');
          eq(w.badge.text, '!', 'firefox: site access: it is the badge that says so');
        } finally { w.teardown(); }
      }
      for (const [what, opts] of [
        ['on Firefox with everything allowed', { ...FIREFOX }],
        ['on Chrome with nothing granted at all', { grants: [] }],
        ['on Chrome through background.scripts with nothing granted', { loadPath: 'scripts', grants: [] }],
      ]) {
        const w = bootWorker(opts);
        try {
          const tab = w.makeTab(1).connect();
          hello(tab, 'alpha');
          await wait(80);
          eq(told(tab), [], `firefox: site access: ${what}, no tab is told anything`);
          if (w.browser === 'chrome') {
            eq(w.permissionChecks, [], `firefox: site access: ${what}, the browser is never asked`);
            eq([w.badge.text, typeof w.listeners.permissionsAdded, typeof w.listeners.permissionsRemoved],
              ['', 'function', 'function'],
              `firefox: site access: ${what}, the badge is unchanged while YouTube cancellation listeners remain active`);
          }
        } finally { w.teardown(); }
      }

      // The badge, for Twitch or Kick: over an update's dot, and gone again
      // once the site is allowed.
      const UPDATE = load(makeSandbox(), 'src/shared/namespace.js', 'src/shared/constants.js').STORAGE_KEYS.update;
      const newer = { local: { [UPDATE]: { latest: '99.0.0' } } };
      {
        const grants = allBut('*://*.kick.com/*');
        // A package without an update_url, so that there is an update dot for
        // the ! to take the place of; a signed build never has one (below).
        const w = bootWorker({ ...FIREFOX, updateUrl: null, grants, seed: newer });
        try {
          await wait(60);
          ok((await w.sandbox.FCM.updateStatus()).available, 'firefox: badge: (with an update waiting to be shown)');
          eq([w.badge.text, w.badge.color, w.badge.textColor], ['!', '#ffb400', '#000000'],
            'firefox: badge: Firefox keeping the add-on off Kick puts an amber ! on the toolbar icon, in place of the update dot');
          grants.push('*://*.kick.com/*');
          w.listeners.permissionsAdded({ origins: ['*://*.kick.com/*'] });
          await wait(40);
          eq([w.badge.text, w.badge.color, w.badge.textColor], ['●', '#7c6bff', '#ffffff'],
            'firefox: badge: once Kick is allowed again the update dot is back, in its own colours');
          grants.splice(grants.indexOf('*://*.kick.com/*'), 1);
          w.listeners.permissionsRemoved({ origins: ['*://*.kick.com/*'] });
          await wait(40);
          eq(w.badge.text, '!', 'firefox: badge: and taking Kick back puts the ! back, without waiting for a restart');
          await w.sandbox.FCM.dismissUpdate('99.0.0');
          await wait(20);
          eq(w.badge.text, '!', 'firefox: badge: dismissing the update does not take the ! away along with the dot');
        } finally { w.teardown(); }
      }
      {
        const grants = allBut('*://*.twitch.tv/*', 'https://7tv.io/*');
        const w = bootWorker({ ...FIREFOX, grants });
        try {
          await wait(60);
          eq(w.badge.text, '!', 'firefox: badge: Twitch missing puts it there too');
          grants.push('*://*.twitch.tv/*');
          w.listeners.permissionsAdded({ origins: ['*://*.twitch.tv/*'] });
          await wait(40);
          eq(w.badge.text, '',
            'firefox: badge: and with no update to show, allowing it clears the badge, even with a service still missing');
        } finally { w.teardown(); }
      }
      {
        // Twitch allowed only on www.twitch.tv, as Firefox's extensions menu
        // leaves it after "Only when clicked" and then "Always allow on
        // www.twitch.tv": the overlay is there, so nothing may say it is not.
        const grants = [...allBut(TWITCH), '*://www.twitch.tv/*'];
        const w = bootWorker({ ...FIREFOX, grants });
        try {
          await wait(60);
          eq(w.badge.text, '', 'firefox: badge: Twitch allowed only where its channel pages are puts no ! on the toolbar icon');
          const tab = w.makeTab(1).connect();
          hello(tab, 'alpha');
          await wait(80);
          eq(told(tab), [], 'firefox: site access: nor any line in the feed of the Twitch tab the overlay is running in');
          grants.splice(grants.indexOf('*://www.twitch.tv/*'), 1);
          w.listeners.permissionsRemoved({ origins: ['*://www.twitch.tv/*'] });
          await wait(40);
          eq(w.badge.text, '!', 'firefox: badge: while taking that address back as well puts the ! there');
        } finally { w.teardown(); }
      }
      {
        // A signed build, which Firefox updates by itself: the update check is
        // off, but Firefox does nothing about a site it is keeping the add-on
        // off, so the ! still has to say so — and allowing the site leaves the
        // badge empty rather than bringing back a dot for a stored update.
        const grants = allBut('*://*.kick.com/*');
        const w = bootWorker({ ...FIREFOX, grants, seed: newer });
        try {
          await wait(60);
          eq(w.manifest.browser_specific_settings.gecko.update_url, pack.UPDATE_URL,
            'firefox: badge: (a build Firefox updates by itself)');
          eq([w.badge.text, w.badge.color, w.badge.textColor], ['!', '#ffb400', '#000000'],
            'firefox: badge: a build Firefox updates by itself still shows the amber ! for a site it is kept off');
          grants.push('*://*.kick.com/*');
          w.listeners.permissionsAdded({ origins: ['*://*.kick.com/*'] });
          await wait(40);
          eq(w.badge.text, '', 'firefox: badge: and once the site is allowed, no update dot takes its place');
          grants.splice(grants.indexOf('*://*.kick.com/*'), 1);
          w.listeners.permissionsRemoved({ origins: ['*://*.kick.com/*'] });
          await wait(40);
          eq(w.badge.text, '!', 'firefox: badge: while taking the site back puts the ! back');
        } finally { w.teardown(); }
      }
      {
        const w = bootWorker({ grants: [], seed: newer });
        try {
          await wait(60);
          ok((await w.sandbox.FCM.updateStatus()).available,
            'firefox: badge: (Chrome with the same update waiting, whatever an earlier worker did to its own copy)');
          eq(w.badge.text, '●', 'firefox: badge: Chrome with nothing granted still shows the update dot, as it always has');
        } finally { w.teardown(); }
      }

      // The options harness, which is where Site access is looked at: its
      // ?grants= lists the hosts Firefox is letting the add-on use, and its
      // Allow all is answered yes.
      {
        const html = fs.readFileSync(path.join(ROOT, 'tests/options-harness.html'), 'utf8');
        const script = html.split('<script>').slice(1).map((s) => s.split('</script>')[0])
          .find((s) => s.includes('window.chrome = {'));
        const harness = (search) => {
          const sandbox = makeSandbox({ location: { search }, document: { createElement: () => ({}) } });
          sandbox.window = sandbox;
          vm.runInContext(script, sandbox, { filename: 'tests/options-harness.html' });
          // What the harness reads out of manifest.json before the page runs.
          sandbox.__hostPermissions = fm.host_permissions.slice();
          const FCM = load(sandbox, 'src/shared/namespace.js', 'src/shared/constants.js', 'src/shared/util.js');
          return { FCM, chrome: sandbox.chrome, sandbox };
        };
        eq(harness('?browser=firefox').sandbox.__firefoxHosts(manifest.host_permissions), fm.host_permissions,
          'firefox: tests/options-harness.html lists, as Firefox, exactly the hosts the release package asks for');
        ok(/window\.__firefoxHosts\(manifest\.host_permissions\)/.test(html),
          'firefox: and that is the list its page is given');
        const some = harness('?browser=firefox&grants=twitch.tv,7tv.io');
        eq((await some.FCM.hostAccess()).missing, allBut('*://*.twitch.tv/*', 'https://7tv.io/*'),
          'firefox: tests/options-harness.html?grants= allows the hosts it lists and no others');
        await some.chrome.permissions.request({ origins: ['*://*.kick.com/*'] });
        eq((await some.FCM.hostAccess()).missing, allBut('*://*.twitch.tv/*', 'https://7tv.io/*', '*://*.kick.com/*'),
          'firefox: and a site its Allow all asks for is allowed from then on');
        eq((await harness('?browser=firefox').FCM.hostAccess()).missing, [],
          'firefox: without ?grants= every site is allowed, as on a fresh install');
        eq((await harness('?browser=firefox&grants=').FCM.hostAccess()).missing, fm.host_permissions,
          'firefox: and with ?grants= left empty, none is');
      }
    }
  })();
};

// ── The release ───────────────────────────────────────────────────────────────
//
// A release is four files and one step that cannot be taken back, and
// tools/release.js decides the order everything happens in. All it does to
// GitHub and to addons.mozilla.org goes through one command runner, so here the
// runner is a stand-in that records every command and answers the way gh and
// web-ext would — failing, when told to — and every branch is walked without a
// network.
//
// What it is held to: publishing is the last command and never follows a
// failure; nothing is created without the credentials to sign; a release that
// is already published is only looked at; and a draft that already holds the
// signed add-on is published with that file, because Mozilla will not sign the
// same version twice. The packages and the signed file are checked against
// real archives built here, and broken in the ways that matter.
suites.release = function () {
  const pack = require(path.join(ROOT, 'tools', 'pack.js'));
  const release = require(path.join(ROOT, 'tools', 'release.js'));
  const os = require('os');
  const childProcess = require('child_process');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const version = manifest.version;
  const tag = `v${version}`;
  const names = {
    chrome: pack.releaseAssetName(version, 'chrome'),
    firefox: pack.releaseAssetName(version, 'firefox'),
    xpi: pack.releaseAssetName(version, 'firefox-xpi'),
  };
  const FOUR = [names.chrome, names.firefox, names.xpi, 'updates.json'];
  const thrown = (fn) => { try { fn(); return ''; } catch (e) { return String(e.message); } };
  const caught = (fn) => { try { fn(); return null; } catch (e) { return e; } };
  const cli = (...args) => childProcess.spawnSync(process.execPath, [path.join(ROOT, 'tools', 'release.js'), ...args],
    { encoding: 'utf8' });

  const temps = [];
  const temp = (label) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fcm-release-${label}-`));
    temps.push(dir);
    return dir;
  };

  // The real packages, built once, and ways of rebuilding them with one thing
  // changed. Read with this file's own zip reader, not release.js's.
  const chromeZip = pack.build(ROOT, { target: 'chrome' });
  const firefoxZip = pack.build(ROOT, { target: 'firefox' });
  const filesOf = (buf) => readZipNames(buf).map((name) => ({ name, data: readZipFile(buf, name) }));
  const renamed = (buf, rename) => pack.zip(filesOf(buf).map((f) => ({ name: rename(f.name), data: f.data })));
  const replaced = (buf, name, data) => pack.zip(filesOf(buf).map((f) => (f.name === name ? { name, data } : f)));
  const withManifest = (buf, change) => {
    const m = JSON.parse(readZipFile(buf, 'manifest.json').toString('utf8'));
    change(m);
    return replaced(buf, 'manifest.json', Buffer.from(`${JSON.stringify(m, null, 2)}\n`));
  };
  // What Mozilla hands back: the same files, and its three signature files.
  const signed = (buf, without) => pack.zip([
    ...filesOf(buf),
    ...release.SIGNATURE_FILES.filter((sig) => !(without || []).includes(sig))
      .map((sig) => ({ name: sig, data: Buffer.from(`stand-in for ${sig}\n`) })),
  ]);
  const signedXpi = signed(firefoxZip);
  // The same, repacked the way Mozilla's signer hands a file back when asked
  // for COSE as well: the files in another order, the COSE pair beside the
  // three signature files, and a folder entry.
  const autographed = pack.zip([
    ...release.SIGNATURE_FILES.map((sig) => ({ name: sig, data: Buffer.from(`stand-in for ${sig}\n`) })),
    { name: 'META-INF/cose.manifest', data: Buffer.from('stand-in for the COSE manifest\n') },
    { name: 'META-INF/cose.sig', data: Buffer.from('stand-in for the COSE signature\n') },
    { name: 'src/', data: Buffer.alloc(0) },
    ...filesOf(firefoxZip).reverse(),
  ]);
  // Signed, of the right version and ID, but not this tree's package.
  const signedFromOtherCode = signed(replaced(firefoxZip, 'src/content/overlay.js',
    Buffer.from('// an earlier commit of the same version\n')));

  // An output folder as pack.js leaves it, with either package swapped, or left
  // out with null.
  const distWith = (swap) => {
    const s = swap || {};
    const dir = temp('dist');
    [['chrome', chromeZip], ['firefox', firefoxZip]].forEach(([kind, built]) => {
      const buf = kind in s ? s[kind] : built;
      if (buf) fs.writeFileSync(path.join(dir, names[kind]), buf);
    });
    return dir;
  };

  try {
    // ── verify-packages ──
    {
      eq(release.verifyPackages(distWith(), version).problems, [],
        'release: verify-packages: the two packages pack.js builds pass as they are');
      const good = cli('verify-packages', distWith(), version);
      eq(good.status, 0, `release: verify-packages: and the command release.yml runs exits 0 for them (${good.stderr})`);

      const wrappedChrome = release.verifyPackages(distWith({ chrome: renamed(chromeZip, (n) => `FriendlyChatExtension/${n}`) }), version).problems;
      ok(wrappedChrome.some((p) => p.startsWith(names.chrome) && p.includes('is wrapped in a folder')),
        'release: verify-packages: a Chrome zip wrapped in a folder is refused, the way v1.18.2 and v1.18.3 shipped');
      const wrappedFirefox = release.verifyPackages(distWith({ firefox: renamed(firefoxZip, (n) => `FriendlyChatExtension/${n}`) }), version).problems;
      ok(wrappedFirefox.some((p) => p.startsWith(names.firefox) && p.includes('is wrapped in a folder')),
        'release: verify-packages: and so is a wrapped Firefox zip');
      const wrappedCli = cli('verify-packages', distWith({ chrome: renamed(chromeZip, (n) => `FriendlyChatExtension/${n}`) }), version);
      ok(wrappedCli.status === 1 && wrappedCli.stderr.includes('::error::'),
        `release: verify-packages: which fails the workflow step, with an annotation (${wrappedCli.status})`);

      const halfWrapped = release.verifyPackages(distWith({
        chrome: renamed(chromeZip, (n) => (n === 'manifest.json' ? n : `FriendlyChatExtension/${n}`)),
      }), version).problems;
      ok(halfWrapped.some((p) => p.includes('does not hold at those paths') && p.includes('src/background/service-worker.js')),
        'release: verify-packages: as is a manifest at the root with the extension a folder further down');

      // The same JSON in different bytes is still not the file Chrome ships.
      const disk = fs.readFileSync(path.join(ROOT, 'manifest.json'));
      const respaced = replaced(chromeZip, 'manifest.json', Buffer.concat([disk, Buffer.from(' ')]));
      eq(release.verifyPackages(distWith({ chrome: respaced }), version).problems,
        [`${names.chrome}: its manifest.json is not the repository's manifest.json, byte for byte`],
        'release: verify-packages: a Chrome manifest that differs from the one on disk by a single byte is refused');

      const firefoxCases = [
        ['still naming a service worker', (m) => { m.background.service_worker = 'src/background/service-worker.js'; },
          'still names a background service worker'],
        ['with no background.scripts', (m) => { delete m.background.scripts; }, 'has no background.scripts'],
        ['missing its update_url', (m) => { delete m.browser_specific_settings.gecko.update_url; },
          `its update_url is undefined, not "${pack.UPDATE_URL}"`],
        ['at another update_url', (m) => { m.browser_specific_settings.gecko.update_url = 'https://example.org/updates.json'; },
          'its update_url is "https://example.org/updates.json"'],
        ['for another version', (m) => { m.version = '9.9.9'; }, `its manifest is version "9.9.9", not "${version}"`],
        ['under another gecko.id', (m) => { m.browser_specific_settings.gecko.id = 'someone-else@example.org'; },
          'its gecko.id is "someone-else@example.org"'],
        ['for an older Firefox', (m) => { m.browser_specific_settings.gecko.strict_min_version = '115.0'; },
          'its strict_min_version is "115.0"'],
        ['without data_collection_permissions', (m) => { delete m.browser_specific_settings.gecko.data_collection_permissions; },
          'its data_collection_permissions are undefined'],
        ["with Chrome's key left in", (m) => { m.key = 'MIIB'; }, "still carries Chrome's key"],
        ["asking for GitHub's API, which only the update check Firefox replaces uses",
          (m) => { m.host_permissions.push('https://api.github.com/*'); }, 'asks for https://api.github.com/*'],
      ];
      firefoxCases.forEach(([what, change, expected]) => {
        const problems = release.verifyPackages(distWith({ firefox: withManifest(firefoxZip, change) }), version).problems;
        ok(problems.some((p) => p.startsWith(`${names.firefox}: `) && p.includes(expected)),
          `release: verify-packages: a Firefox manifest ${what} is refused (${problems.join(' | ')})`);
        eq(problems.filter((p) => !p.includes(expected)), [],
          `release: verify-packages: and that is the only thing said about a manifest ${what}`);
      });

      const absent = release.verifyPackages(distWith({ firefox: null }), version).problems;
      eq(absent.map((p) => p.split(' (')[0]), [`${names.firefox} is not there`],
        'release: verify-packages: a package that was not built is named');
      ok(release.verifyPackages(distWith({ chrome: Buffer.from('Not Found') }), version).problems
        .some((p) => p === `${names.chrome} cannot be read as a zip: not a zip archive (too short to be one)`),
      'release: verify-packages: and one that is not a zip at all is said to be so, not thrown over');
      ok(release.verifyPackages(distWith({ chrome: Buffer.from('<html><body>This page is not a zip archive</body></html>') }), version).problems
        .some((p) => p === `${names.chrome} cannot be read as a zip: not a zip archive (no end-of-central-directory record)`),
      'release: verify-packages: however long it is');
      const drifted = release.verifyPackages(distWith({ firefox: replaced(firefoxZip, 'README.md', Buffer.from('another tree\n')) }), version).problems;
      eq(drifted, ['the two packages should differ only in manifest.json, but also differ in: README.md'],
        'release: verify-packages: two packages built from different trees are refused');
      contains(thrown(() => release.verifyPackages(distWith(), tag)), "without the tag's v",
        "release: verify-packages: a version with the tag's v still on is refused rather than looked for under the wrong names");
    }

    // ── The zip reader ──
    {
      // A comment after the end record moves it, and a reader that only looks
      // at the last 22 bytes would call a good archive broken.
      const commented = Buffer.concat([chromeZip, Buffer.from('a comment')]);
      commented.writeUInt16LE(9, chromeZip.length - 22 + 20);
      eq(release.readCentral(commented).map((e) => e.name), readZipNames(chromeZip),
        'release: the zip reader finds the directory behind an archive comment');
      eq(release.readEntry(chromeZip, release.readCentral(chromeZip).find((e) => e.name === 'src/content/feed.js')),
        readZipFile(chromeZip, 'src/content/feed.js'), 'release: and reads an entry back as the suite\'s own reader does');

      const entry = readZipCentral(signedXpi).find((e) => e.name === 'manifest.json');
      const corrupt = Buffer.from(signedXpi);
      const dataAt = entry.offset + 30 + corrupt.readUInt16LE(entry.offset + 26) + corrupt.readUInt16LE(entry.offset + 28);
      corrupt[dataAt + Math.floor(entry.compressedSize / 2)] ^= 0xff;
      const dir = temp('corrupt');
      fs.writeFileSync(path.join(dir, 'corrupt.xpi'), corrupt);
      ok(release.verifyXpi(path.join(dir, 'corrupt.xpi'), version).problems.some((p) => p.startsWith('corrupt.xpi: its manifest.json cannot be read')),
        'release: a flipped byte in an entry is caught, by inflate or by the checksum');
      // A stored entry has no inflate to trip over and keeps its size when a
      // byte changes, so only the checksum can tell. Random bytes do not
      // compress, which is what makes pack.js store them.
      const noise = require('crypto').randomBytes(512);
      const stored = pack.zip([{ name: 'META-INF/mozilla.rsa', data: noise }]);
      const storedEntry = release.readCentral(stored)[0];
      eq(storedEntry.method, 0, 'release: (random bytes are stored, not deflated)');
      const flipped = Buffer.from(stored);
      flipped[30 + storedEntry.name.length + 100] ^= 0x01;
      contains(thrown(() => release.readEntry(flipped, storedEntry)), 'does not match its checksum',
        'release: and a flipped byte in a stored entry, which inflate never sees, is caught by the checksum');
      ok(release.readEntry(stored, storedEntry).equals(noise), 'release: while the untouched entry reads back exactly');

      const escaping = pack.zip([{ name: 'manifest.json', data: Buffer.from('{}') }, { name: '../outside.txt', data: Buffer.from('x') }]);
      const into = path.join(temp('extract'), 'src');
      contains(thrown(() => release.extractZip(escaping, into)), 'would land outside the folder',
        'release: unpacking refuses a path that climbs out of the folder');
      ok(!fs.existsSync(path.join(into, '..', 'outside.txt')) && !fs.existsSync(into),
        'release: and writes nothing at all when it does');
      ['/etc/x', 'C:/x', 'a\\b', 'a/../b', './a', ''].forEach((bad) => {
        ok(release.unsafeEntryName(bad), `release: ${JSON.stringify(bad)} is not a plainly relative path`);
      });
      const busy = temp('busy');
      fs.writeFileSync(path.join(busy, 'left-over.js'), '');
      contains(thrown(() => release.extractZip(firefoxZip, busy)), 'is not empty',
        'release: and only unpacks into a new folder, so nothing left in one is signed with the package');
    }

    // ── verify-xpi ──
    {
      const dir = temp('xpi');
      const at = (name, buf) => { const file = path.join(dir, name); fs.writeFileSync(file, buf); return file; };
      eq(release.SIGNATURE_FILES.slice().sort(), ['META-INF/manifest.mf', 'META-INF/mozilla.rsa', 'META-INF/mozilla.sf'],
        'release: verify-xpi: the files a signature is recognised by are META-INF/mozilla.rsa, mozilla.sf and manifest.mf');
      eq(release.verifyXpi(at('signed.xpi', signedXpi), version).problems, [],
        'release: verify-xpi: the Firefox package with those three files, this ID and this version passes');
      eq(cli('verify-xpi', path.join(dir, 'signed.xpi'), version).status, 0, 'release: verify-xpi: and the command exits 0');

      eq(release.verifyXpi(at('unsigned.xpi', firefoxZip), version).problems,
        ['unsigned.xpi has no META-INF/manifest.mf, META-INF/mozilla.sf, META-INF/mozilla.rsa, so it is not a package Mozilla signed'],
        'release: verify-xpi: the unsigned Firefox zip, renamed .xpi, is not taken for a signed add-on');
      eq(cli('verify-xpi', path.join(dir, 'unsigned.xpi'), version).status, 1, 'release: verify-xpi: and the command exits 1');
      release.SIGNATURE_FILES.forEach((sig) => {
        const file = `without-${path.basename(sig)}.xpi`;
        eq(release.verifyXpi(at(file, signed(firefoxZip, [sig])), version).problems,
          [`${file} has no ${sig}, so it is not a package Mozilla signed`],
          `release: verify-xpi: nor is one missing only ${sig}`);
      });

      const otherId = release.verifyXpi(at('fork.xpi', signed(withManifest(firefoxZip, (m) => {
        m.browser_specific_settings.gecko.id = 'someone-else@example.org';
      }))), version).problems;
      eq(otherId, [`fork.xpi: its gecko.id is "someone-else@example.org", not "${pack.GECKO_ID}"`],
        'release: verify-xpi: a signed add-on under another ID is refused');
      const otherVersion = release.verifyXpi(at('older.xpi', signed(withManifest(firefoxZip, (m) => { m.version = '1.0.0'; }))), version).problems;
      eq(otherVersion, [`older.xpi: its manifest is version "1.0.0", not "${version}"`],
        'release: verify-xpi: and so is a signed add-on of another version');
      eq(release.verifyXpi(path.join(dir, 'signed.xpi'), '9.9.9').problems,
        [`signed.xpi: its manifest is version "${version}", not "9.9.9"`],
        'release: verify-xpi: including when it is this version and the release is another');
      ok(release.verifyXpi(at('page.xpi', Buffer.from('<html>Not Found</html>')), version).problems[0].startsWith('page.xpi cannot be read as a zip'),
        'release: verify-xpi: an error page saved under the name is reported, not thrown');
      eq(release.verifyXpi(path.join(dir, 'absent.xpi'), version).problems.map((p) => p.split(' (')[0]),
        ['absent.xpi is not there'], 'release: verify-xpi: and a file that is not there is named');

      // Against the package it should have been signed from. A signed file of
      // the right version and ID can still be a build of other code, and only
      // comparing its files with the package says so.
      const against = (name, buf) => release.verifyXpi(at(name, buf), version, { reference: firefoxZip });
      eq(against('same.xpi', signedXpi), { problems: [], differs: [], manifestCheck: 'identical', manifestKeyOrder: null, version },
        "release: verify-xpi: a signed file holding exactly the package's files passes the comparison");
      const referenceFile = at(names.firefox, firefoxZip);
      eq(release.verifyXpi(path.join(dir, 'same.xpi'), version, { reference: referenceFile }).problems, [],
        'release: verify-xpi: with the package given by its path as well as by its bytes');
      eq(against('autographed.xpi', autographed).problems, [],
        "release: verify-xpi: as does one repacked the way Mozilla's signer hands it back: another order, the COSE pair, a folder entry");
      eq(against('meta.xpi', pack.zip([...filesOf(signedXpi), { name: 'META-INF/anything.txt', data: Buffer.from('x') }])).problems, [],
        "release: verify-xpi: META-INF being Mozilla's, nothing in it is compared");

      const changed = against('changed.xpi', signedFromOtherCode);
      eq(changed.differs, ['src/content/overlay.js (changed)'],
        "release: verify-xpi: a signed file whose overlay.js is not the package's is found out, by name");
      eq(changed.problems.length === 1 && changed.problems[0].startsWith('changed.xpi does not hold the files of the package it should have been signed from'),
        true, 'release: verify-xpi: and refused as not the package it should have been signed from');
      eq(against('extra.xpi', pack.zip([...filesOf(signedXpi), { name: 'src/content/extra.js', data: Buffer.from('1') }])).differs,
        ['src/content/extra.js (not in the package)'], 'release: verify-xpi: so is one carrying a file the package does not');
      eq(against('short.xpi', pack.zip(filesOf(signedXpi).filter((f) => f.name !== 'src/content/feed.js'))).differs,
        ['src/content/feed.js (missing)'], 'release: verify-xpi: and one without a file the package has');
      eq(against('manifest.xpi', signed(withManifest(firefoxZip, (m) => { delete m.browser_specific_settings.gecko.update_url; }))).differs,
        ['manifest.json (content differs: browser_specific_settings.gecko.update_url removed)'],
        'release: verify-xpi: and one whose manifest differs, for all it has the right ID and version');
      eq(release.verifyXpi(path.join(dir, 'changed.xpi'), version).problems, [],
        'release: verify-xpi: while without a package to compare with, the check is what it always was');

      // manifest.json, compared by what it says. Mozilla writes the manifest
      // out again when it signs, and 1.21.0's came back without the newline the
      // package ends it with, its JSON otherwise identical, and was refused for
      // it. However else that rewriting may write the manifest is let through;
      // anything it says differently is not, and neither is a byte of any other
      // file.
      {
        const text = readZipFile(firefoxZip, 'manifest.json').toString('utf8');
        const parsed = JSON.parse(text);
        const sameJson = (t) => JSON.stringify(JSON.parse(t)) === JSON.stringify(parsed);
        const verdict = (name, t, from) => release.verifyXpi(
          at(name, signed(replaced(from || firefoxZip, 'manifest.json', Buffer.from(t, 'utf8')))), version, { reference: from || firefoxZip });
        const passes = (r) => [r.problems, r.differs, r.manifestCheck, r.manifestKeyOrder];
        // What a manifest says, with the order of every object's keys left out:
        // each object's keys sorted, which JSON.stringify then writes in one
        // order for both.
        const sorted = (v) => (Array.isArray(v) ? v.map(sorted)
          : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
        const sameContent = (t) => JSON.stringify(sorted(JSON.parse(t))) === JSON.stringify(sorted(parsed));

        eq([text.endsWith('}\n'), passes(verdict('unended.xpi', text.replace(/\n$/, '')))], [true, [[], [], 'reformatted', null]],
          "release: verify-xpi: manifest: one without the package's final newline passes, as Mozilla returned 1.21.0's");
        [
          ['with four spaces', `${JSON.stringify(parsed, null, 4)}\n`],
          ['with tabs and CRLF line endings', `${JSON.stringify(parsed, null, '\t').replace(/\n/g, '\r\n')}\r\n`],
          ['onto one line', JSON.stringify(parsed)],
        ].forEach(([how, t], i) => {
          eq([t !== text && sameJson(t), passes(verdict(`indented-${i}.xpi`, t))], [true, [[], [], 'reformatted', null]],
            `release: verify-xpi: manifest: the same JSON indented ${how} passes`);
        });

        // The package's manifest is all ASCII today, so a package whose
        // description is not stands in for one, and its signed copy writes every
        // UTF-16 unit outside ASCII as an escape, as Python's json.dumps does
        // unless told otherwise.
        const worded = withManifest(firefoxZip, (m) => { m.description = 'Überlay — Twitch + Kick, 合并聊天 🎉'; });
        const wordedText = readZipFile(worded, 'manifest.json').toString('utf8');
        const escaped = wordedText.replace(/\n$/, '')
          .replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
        eq([/[^\x00-\x7f]/.test(wordedText), /[^\x00-\x7f]/.test(escaped), escaped.includes('\\ud83c\\udf89'), passes(verdict('escaped.xpi', escaped, worded))],
          [true, false, true, [[], [], 'reformatted', null]],
          'release: verify-xpi: manifest: one writing every character outside ASCII as a \\u escape, with no final newline, passes');

        // Written the way Mozilla writes it, with no final newline, so that what
        // it says is all that can fail it.
        const saying = (change) => {
          const m = JSON.parse(text);
          return JSON.stringify(change(m) || m, null, 2);
        };
        [
          ['another version', (m) => { m.version = '9.9.9'; }, 'version changed'],
          ['another gecko id', (m) => { m.browser_specific_settings.gecko.id = 'someone-else@example.org'; },
            'browser_specific_settings.gecko.id changed'],
          ['another update_url', (m) => { m.browser_specific_settings.gecko.update_url = 'https://example.org/updates.json'; },
            'browser_specific_settings.gecko.update_url changed'],
          ['a permission more', (m) => { m.permissions.push('tabs'); }, 'permissions changed'],
          ['a permission fewer', (m) => { m.permissions.pop(); }, 'permissions changed'],
          ['other data_collection_permissions', (m) => { m.browser_specific_settings.gecko.data_collection_permissions.required.pop(); },
            'browser_specific_settings.gecko.data_collection_permissions.required changed'],
          ['no data_collection_permissions', (m) => { delete m.browser_specific_settings.gecko.data_collection_permissions; },
            'browser_specific_settings.gecko.data_collection_permissions removed'],
          ['a value of another type', (m) => { m.manifest_version = String(m.manifest_version); }, 'manifest_version changed'],
          ['a key added', (m) => { m.homepage_url = 'https://example.org/'; }, 'homepage_url added'],
          ['a key removed', (m) => { delete m.description; }, 'description removed'],
          // An array is ordered data, and some of the manifest's are read in
          // order, so the same elements in another order are a change.
          ['its permissions in another order', (m) => { m.permissions.reverse(); }, 'permissions changed'],
          ['background.scripts in another order', (m) => { m.background.scripts.reverse(); }, 'background.scripts changed'],
          ["a content script's files in another order", (m) => { m.content_scripts[0].js.reverse(); }, 'content_scripts changed'],
        ].forEach(([what, change, expected], i) => {
          const name = `says-${i}.xpi`;
          const r = verdict(name, saying(change));
          const listed = `manifest.json (content differs: ${expected})`;
          eq([r.differs, r.manifestCheck, r.manifestKeyOrder], [[listed], 'different', null],
            `release: verify-xpi: manifest: one with ${what} is refused, naming it: ${expected}`);
          ok(r.problems.some((p) => p.startsWith(`${name} does not hold the files of the package it should have been signed from: ${listed}`)
            && p.includes('compared by content, not byte for byte') && p.includes('free to change its formatting and the order of its keys')),
          `release: verify-xpi: manifest: in a message saying its content is not the package's (${what})`);
        });

        // The order of an object's keys is not something a manifest says, so a
        // signed copy that writes them in another order passes, at any depth,
        // and says where. Each is checked to be in another order as
        // JSON.stringify writes it, and to say the same once the keys are sorted.
        [
          ['its keys in another order', (m) => Object.fromEntries(Object.entries(m).reverse()), 'at the top level'],
          ["gecko's keys in another order", (m) => {
            m.browser_specific_settings.gecko = Object.fromEntries(Object.entries(m.browser_specific_settings.gecko).reverse());
          }, 'in browser_specific_settings.gecko'],
          ['the keys of the object inside content_scripts in another order', (m) => {
            m.content_scripts[0] = Object.fromEntries(Object.entries(m.content_scripts[0]).reverse());
          }, 'in content_scripts[0]'],
        ].forEach(([what, change, where], i) => {
          const t = saying(change);
          eq([JSON.stringify(JSON.parse(t)) !== JSON.stringify(parsed), sameContent(t), passes(verdict(`order-${i}.xpi`, t))],
            [true, true, [[], [], 'reformatted', where]],
            `release: verify-xpi: manifest: one with ${what} passes, saying where: ${where}`);
        });
        {
          // As a serialiser that sorts every object's keys would write it.
          const t = saying((m) => sorted(m));
          const r = verdict('sorted.xpi', t);
          eq([JSON.stringify(JSON.parse(t)) !== JSON.stringify(parsed), sameContent(t), [r.problems, r.differs, r.manifestCheck],
            ['at the top level', 'in browser_specific_settings.gecko', 'in content_scripts[0]'].filter((w) => !String(r.manifestKeyOrder).includes(w))],
          [true, true, [[], [], 'reformatted'], []],
          `release: verify-xpi: manifest: one with every object's keys sorted passes, naming the objects it reordered (${r.manifestKeyOrder})`);
        }

        // JSON.parse puts keys that are numbers in numeric order, however they
        // were written, so only reading the order from the text sees this; and
        // it passes like any other object's keys in another order.
        const iconsBackwards = text.replace(/("icons": \{\n)([^}]*)(\n {2}\})/,
          (all, head, body, tail) => `${head}${body.split(',\n').reverse().join(',\n')}${tail}`);
        eq([iconsBackwards !== text, sameJson(iconsBackwards), passes(verdict('icons.xpi', iconsBackwards))],
          [true, true, [[], [], 'reformatted', 'in icons']],
          "release: verify-xpi: manifest: one listing the icons' sizes in another order passes, saying so, though JSON.stringify cannot tell");

        // A key named twice, which JSON.parse reads as the package's manifest by
        // keeping the last, and a reader that kept the first would not.
        const versionLine = (text.match(/^ {2}"version": "[^"]*",\n/m) || [''])[0];
        const idLine = (text.match(/^ {6}"id": "[^"]*",\n/m) || [''])[0];
        [
          ['version twice, alike', text.replace(versionLine, `${versionLine}${versionLine}`), 'version'],
          ['version twice, the first another', text.replace(versionLine, `  "version": "0.0.1",\n${versionLine}`), 'version'],
          ['version twice, once spelled with an escape',
            text.replace(versionLine, `${versionLine}${versionLine.replace('"version"', '"\\u0076ersion"')}`), 'version'],
          ['gecko.id twice', text.replace(idLine, `${idLine}${idLine}`), 'browser_specific_settings.gecko.id'],
        ].forEach(([what, t, key], i) => {
          const r = verdict(`twice-${i}.xpi`, t);
          eq([Boolean(versionLine && idLine) && t !== text && sameJson(t), r.differs, r.manifestCheck],
            [true, [`manifest.json (the signed copy names ${key} more than once)`], 'different'],
            `release: verify-xpi: manifest: one naming ${what} is refused, though JSON.parse reads it as the package's`);
        });

        [
          ['with a trailing comma', text.replace(/\n\}\n$/, ',\n}'), 'the signed copy is not valid JSON: '],
          ['cut short', text.slice(0, Math.floor(text.length / 2)), 'the signed copy is not valid JSON: '],
          ['holding an array', `[${text}]`, 'the signed copy is not a JSON object)'],
        ].forEach(([what, t, expected], i) => {
          const name = `broken-${i}.xpi`;
          const r = verdict(name, t);
          eq([r.differs.map((d) => d.startsWith(`manifest.json (${expected}`)), r.manifestCheck,
            r.problems.some((p) => p.startsWith(`${name} does not hold the files of the package it should have been signed from: manifest.json (`))],
          [[true], 'different', true],
          `release: verify-xpi: manifest: one ${what} is refused, naming manifest.json`);
        });
        {
          const r = verdict('deep.xpi', `${'{"a":'.repeat(100000)}1${'}'.repeat(100000)}`);
          eq([r.differs, r.manifestCheck,
            r.problems.some((p) => p.startsWith('deep.xpi does not hold the files of the package it should have been signed from: manifest.json ('))],
          [['manifest.json (the signed copy nests objects and arrays more than 64 deep)'], 'different', true],
          'release: verify-xpi: manifest: one nested 100000 deep is refused, naming manifest.json, rather than taking the run down with it');
        }

        eq(against('manifestless.xpi', pack.zip(filesOf(signedXpi).filter((f) => f.name !== 'manifest.json'))).differs,
          ['manifest.json (missing)'], 'release: verify-xpi: manifest: one with no manifest.json is still missing one, not compared by content');
        eq(release.verifyXpi(at('surplus.xpi', signedXpi), version,
          { reference: pack.zip(filesOf(firefoxZip).filter((f) => f.name !== 'manifest.json')) }).differs,
        ['manifest.json (not in the package)'],
        'release: verify-xpi: manifest: and one holding a manifest.json a package lacks still holds a file the package does not');

        // A signed archive listing manifest.json twice is refused whatever its
        // copies hold, since there is no telling which one an unzipper keeps.
        // Its manifest.json is held to its bytes like any other file, rather
        // than read for what one copy says when the checksum compared was the
        // other's: with a harmless copy first and one saying something else
        // last, the change is still named, however the harmless copy is
        // written, and no manifest listed twice is said to be reformatted or
        // identical, nor read for the order of its keys.
        {
          const packaged = Buffer.from(text, 'utf8');
          const unended = Buffer.from(text.replace(/\n$/, ''), 'utf8');
          const reversed = Buffer.from(saying((m) => { m.permissions.reverse(); }), 'utf8');
          const twice = (first, last) => pack.zip([
            ...filesOf(signedXpi).map((f) => (f.name === 'manifest.json' ? { name: f.name, data: first } : f)),
            { name: 'manifest.json', data: last },
          ]);
          [
            ["the package's manifest first and one with its permissions reversed last", twice(packaged, reversed), true],
            ["Mozilla's rewriting of it first and one with its permissions reversed last", twice(unended, reversed), true],
            ["Mozilla's rewriting of it twice", twice(unended, unended), true],
            ["one with its permissions reversed first and the package's manifest last", twice(reversed, packaged), false],
          ].forEach(([what, buf, changed], i) => {
            const name = `listed-twice-${i}.xpi`;
            const r = against(name, buf);
            eq([r.problems, r.differs, r.manifestCheck, r.manifestKeyOrder],
              [[`${name} lists the same path more than once: manifest.json`,
                ...(changed ? [`${name} does not hold the files of the package it should have been signed from: manifest.json (changed)`] : [])],
              changed ? ['manifest.json (changed)'] : [], null, null],
              `release: verify-xpi: manifest: one listing manifest.json twice, ${what}, is refused, compared by its bytes and not said to be reformatted or identical`);
          });
          const r = release.verifyXpi(at('against-twice.xpi', signed(replaced(firefoxZip, 'manifest.json', unended))), version,
            { reference: pack.zip([...filesOf(firefoxZip), { name: 'manifest.json', data: packaged }]) });
          eq([r.differs, r.manifestCheck, r.manifestKeyOrder], [['manifest.json (changed)'], null, null],
            'release: verify-xpi: manifest: and so is one compared with a package listing manifest.json twice');
        }

        // Every other file is held to its bytes, as before: a single byte
        // changed, or a final newline dropped the way Mozilla drops the
        // manifest's, is refused.
        filesOf(firefoxZip).filter((f) => f.name !== 'manifest.json').forEach((f, i) => {
          const data = Buffer.from(f.data);
          data[Math.floor(data.length / 2)] ^= 0x01;
          eq(against(`byte-${i}.xpi`, signed(replaced(firefoxZip, f.name, data))).differs, [`${f.name} (changed)`],
            `release: verify-xpi: manifest: ${f.name} with a single byte changed is still refused`);
        });
        ['README.md', 'LICENSE', 'src/background/service-worker.js', 'src/options/options.html'].forEach((name, i) => {
          const data = readZipFile(firefoxZip, name);
          eq([data[data.length - 1], against(`unended-${i}.xpi`, signed(replaced(firefoxZip, name, data.subarray(0, data.length - 1)))).differs],
            [10, [`${name} (changed)`]], `release: verify-xpi: manifest: while ${name} without its final newline is refused`);
        });

        // The comparison itself, on texts no package would hold.
        const differ = (a, b) => {
          try {
            return release.manifestDifference(Buffer.from(a), Buffer.from(b));
          } catch (e) {
            return `threw: ${e.message}`;
          }
        };
        const nest = (depth, open, close) => `${open.repeat(depth)}1${close.repeat(depth)}`;
        [
          ['a key named twice in the package\'s copy is refused too', '{"a":1}', '{"a":1,"a":1}', "the package's copy names a more than once"],
          ['JSON that is not an object is refused, even when both are alike', '[1]', '[1]', 'the signed copy is not a JSON object'],
          ['and so is null', 'null', 'null', 'the signed copy is not a JSON object'],
          ['a key named twice inside an array is found, by its path', '{"a":[{"b":1,"b":1}]}', '{"a":[{"b":1}]}', 'the signed copy names a[0].b more than once'],
          ['one key in sibling objects is not a key named twice', '{"a":[{"b":1},{"b":1}],"c":{"b":1}}', '{ "a": [ { "b": 1 }, { "b": 1 } ], "c": { "b": 1 } }', null],
          ['quotes, backslashes, braces and commas inside strings are not structure',
            '{"q":"}{\\"][,","s":"\\\\","a":{"q":1}}', '{"q": "}{\\u0022][,", "s": "\\u005c", "a": {"q": 1}}', null],
          ['a number spelled another way is the same number', '{"n":1.0,"e":1e2}', '{"n":1,"e":100}', null],
          ['a value moved into another object is a change, not a reordering', '{"a":{"x":1},"b":{}}', '{"a":{},"b":{"x":1}}', 'content differs: a.x added, b.x removed'],
          ['a key named twice in a later element of an array is found, by its index',
            '{"a":[{},{"b":1,"b":1}]}', '{"a":[{},{"b":1}]}', 'the signed copy names a[1].b more than once'],
          ['and one in an array inside an array, by both indexes',
            '{"a":[[{}],[{},{"b":1,"b":2}]]}', '{"a":[[{}],[{},{"b":2}]]}', 'the signed copy names a[1][1].b more than once'],
          ['an object inside an array with a key fewer is a change', '{"a":[{"x":1}]}', '{"a":[{"x":1,"y":2}]}', 'content differs: a changed'],
          ['and one naming __proto__ where the package names another key is a change, not the prototype every object has',
            '{"a":[{"__proto__":{}}]}', '{"a":[{"z":{}}]}', 'content differs: a changed'],
          // The order of an object's keys is not what it says, at any depth.
          ['keys in another order in a later element of an array are no difference',
            '{"a":[{"x":1,"y":2},{"x":1,"y":2}]}', '{"a":[{"x":1,"y":2},{"y":2,"x":1}]}', null],
          ['nor are keys in another order at the top level', '{"a":1,"b":{"c":2}}', '{"b":{"c":2},"a":1}', null],
          ['nor number-like keys in another order, which JSON.parse lists in numeric order',
            '{"i":{"128":"b","16":"a"}}', '{"i":{"16":"a","128":"b"}}', null],
          ['nor keys in another order 64 deep', `${'{"a":'.repeat(63)}{"x":1,"y":2}${'}'.repeat(63)}`,
            `${'{"a":'.repeat(63)}{"y":2,"x":1}${'}'.repeat(63)}`, null],
          ['while a value changed among keys in another order is still a change', '{"a":1,"b":2}', '{"b":3,"a":1}', 'content differs: b changed'],
          ['and a key named twice among keys in another order is still refused', '{"b":1,"a":1,"a":1}', '{"a":1,"b":1}',
            'the signed copy names a more than once'],
          // An array is ordered data: the same elements in another order are a
          // change.
          ['array elements in another order are a change', '{"a":[1,2]}', '{"a":[2,1]}', 'content differs: a changed'],
          ['as are objects in an array in another order, each one alike', '{"a":[{"x":1},{"y":2}]}', '{"a":[{"y":2},{"x":1}]}',
            'content differs: a changed'],
          ['and strings, as permissions are', '{"p":["storage","alarms"]}', '{"p":["alarms","storage"]}', 'content differs: p changed'],
          // JSON.stringify writes Infinity as null and -0 as 0, where Firefox
          // reads neither as the other.
          ['a number too large to hold is Infinity, not null', '{"a":1e400}', '{"a":null}', 'content differs: a changed'],
          ['and one too large and negative is -Infinity, not null', '{"a":-1e400}', '{"a":null}', 'content differs: a changed'],
          ['as it is inside an array', '{"a":[1e400]}', '{"a":[null]}', 'content differs: a changed'],
          ['-0 is not 0', '{"a":-0}', '{"a":0}', 'content differs: a changed'],
          ["nor is 0 the package's -0", '{"a":0}', '{"a":-0}', 'content differs: a changed'],
          ['nor -0.0 inside an array', '{"a":[1,-0.0]}', '{"a":[1,0]}', 'content differs: a changed'],
          ['while Infinity and -0 spelled another way are the same', '{"a":1e400,"b":-0}', '{"a": 1E999, "b": -0.0}', null],
          // Nesting: 64 deep is compared, and deeper is refused before it is
          // walked, however deep it goes.
          ['objects nested 64 deep are compared', nest(64, '{"a":', '}'), nest(64, '{ "a": ', ' }'), null],
          ['and a change 64 deep is found', nest(64, '{"a":', '}'), nest(64, '{"a":', '}').replace('1', '2'),
            `content differs: ${'a.'.repeat(63)}a changed`],
          ['objects nested 65 deep are refused', nest(65, '{"a":', '}'), nest(65, '{ "a": ', ' }'),
            'the signed copy nests objects and arrays more than 64 deep'],
          ["and so is the package's copy nested 65 deep", nest(64, '{"a":', '}'), nest(65, '{"a":', '}'),
            "the package's copy nests objects and arrays more than 64 deep"],
          ['arrays count as nesting: 64 deep is compared', `{"a":${nest(63, '[', ']')}}`, `{ "a": ${nest(63, '[ ', ' ]')} }`, null],
          ['and 65 deep is refused', `{"a":${nest(64, '[', ']')}}`, `{ "a": ${nest(64, '[ ', ' ]')} }`,
            'the signed copy nests objects and arrays more than 64 deep'],
          ['and a manifest nested 100000 deep is refused as well', nest(100000, '{"a":', '}'), '{"a":1}',
            'the signed copy nests objects and arrays more than 64 deep'],
        ].forEach(([what, a, b, expected]) => {
          eq(differ(a, b), expected, `release: manifestDifference: ${what}`);
        });

        // Which objects write their keys in another order, for the log, asked
        // of two copies that say the same (so each is checked to).
        const order = (a, b) => release.manifestKeyOrder(Buffer.from(a), Buffer.from(b));
        [
          ['none, when every object writes its keys in the same order',
            '{"a":1,"b":{"c":1,"d":[{"e":1,"f":2}]}}', '{ "a": 1, "b": { "c": 1, "d": [ { "e": 1, "f": 2 } ] } }', null],
          ['the top level', '{"b":2,"a":1}', '{"a":1,"b":2}', 'at the top level'],
          ['an object inside another, by its path', '{"a":{"b":{"y":2,"x":1}}}', '{"a":{"b":{"x":1,"y":2}}}', 'in a.b'],
          ['number-like keys, which JSON.parse lists in numeric order', '{"i":{"128":"b","16":"a"}}', '{"i":{"16":"a","128":"b"}}', 'in i'],
          ['an object in a later element of an array, by its index',
            '{"a":[{"x":1,"y":2},{"y":2,"x":1}]}', '{"a":[{"x":1,"y":2},{"x":1,"y":2}]}', 'in a[1]'],
          ['several, in the order the signed copy writes them',
            '{"z":{"q":1,"p":2},"a":[{"y":2,"x":1}]}', '{"a":[{"x":1,"y":2}],"z":{"p":2,"q":1}}', 'at the top level, in z and in a[0]'],
          ['not an object whose own keys are in order, when only an object inside it moved',
            '{"a":{"x":1,"y":2},"b":{"m":1,"n":{"q":1,"p":2}}}', '{"a":{"x":1,"y":2},"b":{"m":1,"n":{"p":2,"q":1}}}', 'in b.n'],
          ['and two objects whose paths are spelled alike are kept apart',
            '{"a.b":{"y":2,"x":1},"a":{"b":{"x":1,"y":2}}}', '{"a.b":{"x":1,"y":2},"a":{"b":{"y":2,"x":1}}}', 'in a.b and in a.b'],
        ].forEach(([what, a, b, expected]) => {
          eq([differ(a, b), order(a, b)], [null, expected], `release: manifestKeyOrder: ${what}`);
        });
      }
    }

    // ── updates-json ──
    {
      const dir = temp('updates');
      const out = path.join(dir, 'nested', 'updates.json');
      const text = release.writeUpdatesJson('1.21.0', out);
      const expected = `${JSON.stringify(pack.updatesManifest('1.21.0'), null, 2)}\n`;
      eq(fs.readFileSync(out, 'utf8'), expected,
        'release: updates-json: writes pack.updatesManifest, two-space indented, making the folder it goes in');
      eq(text, expected, 'release: updates-json: and returns the text it wrote');
      ok(/\}\n$/.test(text) && !/\n\n$/.test(text), 'release: updates-json: ending in exactly one newline');
      eq(JSON.parse(fs.readFileSync(out, 'utf8')), pack.updatesManifest('1.21.0'), 'release: updates-json: and parsing back as the same object');

      const viaCli = path.join(dir, 'cli', 'updates.json');
      const ran = cli('updates-json', '1.21.0', viaCli);
      ok(ran.status === 0 && fs.readFileSync(viaCli, 'utf8') === expected,
        `release: updates-json: the command writes the same bytes (${ran.status} ${ran.stderr})`);
      const refused = path.join(dir, 'refused.json');
      contains(thrown(() => release.writeUpdatesJson('v1.21.0', refused)), "without the tag's v",
        "release: updates-json: a version with the tag's v is refused");
      ok(cli('updates-json', 'v1.21.0', refused).status !== 0 && !fs.existsSync(refused),
        'release: updates-json: by the command too, which writes nothing');
    }

    // ── planRelease ──
    {
      const stepsOf = (plan) => (plan.steps || []).map((s) => s.step);
      const plan = (credentials, existing) => release.planRelease({ credentials, version, release: existing });

      const noCredentials = plan(false, null);
      eq([noCredentials.ok, noCredentials.reason, noCredentials.steps], [false, 'credentials', undefined],
        'release: plan: without AMO credentials there is no plan at all');
      ['AMO_JWT_ISSUER', 'AMO_JWT_SECRET', 'Nothing was created', 'updates.json'].forEach((said) => {
        contains(noCredentials.message, said, `release: plan: and the refusal says ${said}`);
      });
      eq(plan(false, { isDraft: false, assets: [] }).reason, 'credentials',
        'release: plan: credentials are the first thing asked, before what exists for the tag');

      const published = plan(true, { isDraft: false, assets: [names.chrome] });
      eq([published.ok, published.reason, published.steps], [false, 'published', undefined],
        'release: plan: a release already published for the tag is refused');
      [`gh release edit ${tag} --draft=true`, 'Delete the release', 'updates.json', '404', 'nothing was changed'].forEach((said) => {
        contains(published.message, said, `release: plan: telling the maintainer: ${said}`);
      });
      missing(published.message, 'nothing left to do', 'release: plan: without claiming a half-finished release is complete');
      const complete = plan(true, { isDraft: false, assets: FOUR });
      ok(!complete.ok && complete.message.includes('nothing left to do'),
        'release: plan: while a published release holding all four files is still refused, and said to need nothing more');

      const strayZip = plan(true, { isDraft: true, assets: [names.chrome, `FriendlyChatExtension-v${version}-firefox.zip`, names.xpi] });
      eq([strayZip.ok, strayZip.reason, strayZip.steps], [false, 'assets', undefined],
        "release: plan: a draft holding a .zip that is not Chrome's is refused, before anything is signed or published for it");
      ['v1.11.0 to v1.20.1', `FriendlyChatExtension-v${version}-firefox.zip`, 'Delete the other .zip', 'Nothing was changed'].forEach((said) => {
        contains(strayZip.message, said, `release: plan: saying ${said}`);
      });
      eq(plan(true, { isDraft: true, assets: [names.chrome, 'notes.txt'] }).ok, true,
        'release: plan: while any other file on a draft is left alone');

      const SIGNING = ['extract', 'lint', 'create-draft', 'sign', 'verify-xpi', 'updates-json', 'upload', 'confirm-assets', 'publish'];
      const fresh = plan(true, null);
      eq([fresh.ok, fresh.reuse, stepsOf(fresh)], [true, false, SIGNING],
        'release: plan: no release yet: unpack, lint, make a draft, sign, check, write updates.json, upload, read back, publish');
      eq(fresh.steps[fresh.steps.length - 1], { step: 'publish', latest: true }, 'release: plan: publishing as the latest release');

      const handMade = plan(true, { isDraft: true, isPrerelease: false, assets: [names.chrome, 'notes.txt'] });
      eq(stepsOf(handMade), SIGNING.filter((s) => s !== 'create-draft'),
        'release: plan: a draft made by hand without the signed add-on: the same, into that draft');

      const reuse = plan(true, { isDraft: true, assets: [names.chrome, names.xpi] });
      eq([reuse.reuse, stepsOf(reuse)], [true, ['download-xpi', 'verify-xpi', 'updates-json', 'upload', 'confirm-assets', 'publish']],
        'release: plan: a draft that already holds the signed add-on: use that file, check it, and carry on');
      eq(stepsOf(reuse).filter((s) => ['extract', 'lint', 'create-draft', 'sign'].includes(s)), [],
        'release: plan: never signing a version Mozilla has already signed');

      const stale = plan(true, { isDraft: true, assets: [pack.releaseAssetName('1.0.0', 'firefox-xpi')] });
      ok(stepsOf(stale).includes('sign') && !stale.reuse,
        "release: plan: another version's signed add-on on the draft is not this one");

      const prerelease = plan(true, { isDraft: true, isPrerelease: true, assets: [] });
      eq(prerelease.steps[prerelease.steps.length - 1], { step: 'publish', latest: false },
        'release: plan: a draft marked prerelease is published as one, without taking latest');

      [fresh, handMade, reuse, stale, prerelease].forEach((p, i) => {
        eq([stepsOf(p).indexOf('publish'), stepsOf(p).filter((s) => s === 'publish').length], [p.steps.length - 1, 1],
          `release: plan: publishing is the last step, and there is one of it (plan ${i + 1})`);
      });
      contains(thrown(() => release.planRelease({ credentials: true, version: tag, release: null })), "without the tag's v",
        'release: plan: and a plan is only made for a version, not a tag');
    }

    // ── publish, against a stand-in for gh and web-ext ──
    //
    // It keeps the one release GitHub would have for the tag and changes it the
    // way each command would. Every command is recorded as its command line,
    // and in `calls` beside the environment it was handed. `fail` fails the
    // commands it returns a message for; `signs` is what web-ext leaves in its
    // artifacts folder; `onDraft` is the .xpi a download from the draft gives;
    // `lost` names uploads that silently do not arrive; `uploadFails` names
    // uploads that fail after --clobber has already deleted the file of that
    // name, which is how gh replaces one; `alsoUploaded` is what something else
    // puts on the draft while the upload runs; `latest` is the tag of the
    // release GitHub counts as latest (none, unless given); `during` is told of
    // each command before it is answered, to change what is on disk meanwhile.
    const fakeRunner = (opts) => {
      const o = opts || {};
      let remote = o.release ? JSON.parse(JSON.stringify(o.release)) : null;
      const commands = [];
      const calls = [];
      const run = (command, args, options) => {
        const line = [command, ...args].join(' ');
        commands.push(line);
        calls.push({ line, env: options && options.env });
        const value = (flag) => args[args.indexOf(flag) + 1];
        if (o.during) o.during(line);
        const failure = o.fail && o.fail(line, commands.length);
        if (failure) return { status: 1, stdout: '', stderr: `${failure}\n` };
        // With no tag, gh asks for the latest release.
        if (command === 'gh' && args[1] === 'view' && args[2] === '--json') {
          if (!o.latest) return { status: 1, stdout: '', stderr: 'release not found\n' };
          return { status: 0, stderr: '', stdout: JSON.stringify({ tagName: o.latest }) };
        }
        if (command === 'gh' && args[1] === 'view') {
          if (!remote) return { status: 1, stdout: '', stderr: 'release not found\n' };
          return {
            status: 0,
            stderr: '',
            stdout: JSON.stringify({
              tagName: o.answersFor || args[2],
              isDraft: remote.isDraft,
              isPrerelease: Boolean(remote.isPrerelease),
              assets: remote.assets.map((name) => ({ name, state: 'uploaded', size: 1 })),
            }),
          };
        }
        if (command === 'gh' && args[1] === 'create') remote = { isDraft: args.includes('--draft'), isPrerelease: false, assets: [] };
        if (command === 'gh' && args[1] === 'upload') {
          let failed = '';
          args.slice(3).filter((a) => !a.startsWith('--')).map((file) => path.basename(file)).forEach((name) => {
            // --clobber deletes the file already there before uploading its own.
            if (args.includes('--clobber') && remote.assets.includes(name)) remote.assets.splice(remote.assets.indexOf(name), 1);
            if ((o.uploadFails || []).includes(name)) { failed = name; return; }
            if (!(o.lost || []).includes(name) && !remote.assets.includes(name)) remote.assets.push(name);
          });
          (o.alsoUploaded || []).forEach((name) => { if (!remote.assets.includes(name)) remote.assets.push(name); });
          if (failed) return { status: 1, stdout: '', stderr: `HTTP 422: Validation Failed uploading ${failed}\n` };
        }
        if (command === 'gh' && args[1] === 'download') {
          fs.writeFileSync(path.join(value('--dir'), value('--pattern')), o.onDraft || signedXpi);
        }
        if (command === 'gh' && args[1] === 'edit' && args.includes('--draft=false')) remote.isDraft = false;
        if (command === 'npx' && args.includes('sign')) {
          fs.mkdirSync(value('--artifacts-dir'), { recursive: true });
          (o.signs || [signedXpi]).forEach((buf, i) => {
            // Under a name of Mozilla's choosing, never the release's.
            fs.writeFileSync(path.join(value('--artifacts-dir'), `a1b2c3d4-${i}.xpi`), buf);
          });
          fs.writeFileSync(path.join(value('--source-dir'), '.amo-upload-uuid'), '{}');
        }
        return { status: 0, stdout: '', stderr: '' };
      };
      return { run, commands, calls, remote: () => remote };
    };
    const CREDENTIALS = { WEB_EXT_API_KEY: 'user:12345:67', WEB_EXT_API_SECRET: 'a-stand-in-secret-0123456789abcdef' };
    const attempt = (gh, opts) => {
      const o = opts || {};
      const dist = o.dist || distWith();
      const lines = [];
      const error = caught(() => release.publish({
        tag, distDir: dist, env: 'env' in o ? o.env : CREDENTIALS, run: gh.run, log: (line) => lines.push(line),
      }));
      return { error, dist, lines };
    };
    const VIEW = `gh release view ${tag} --json tagName,isDraft,isPrerelease,assets`;
    const LATEST = 'gh release view --json tagName';
    const PUBLISH = `gh release edit ${tag} --draft=false --latest`;
    const published = (gh) => gh.commands.filter((c) => c.startsWith('gh release edit'));

    // A first release for the tag.
    {
      const gh = fakeRunner();
      const { error, dist } = attempt(gh);
      const at = (...parts) => path.join(dist, ...parts);
      eq(error && `${error.step}: ${error.message}`, null, 'release: publish: a first release for the tag goes through');
      eq(gh.commands, [
        VIEW,
        `npx --yes ${release.WEB_EXT} lint --source-dir ${at('firefox-src')} --self-hosted --no-config-discovery`,
        `gh release create ${tag} --draft --verify-tag --title ${tag} --generate-notes`,
        `npx --yes ${release.WEB_EXT} sign --channel unlisted --source-dir ${at('firefox-src')} --artifacts-dir ${at('firefox-signed')} --no-config-discovery`,
        `gh release upload ${tag} ${at(names.chrome)} ${at(names.firefox)} ${at(names.xpi)} ${at('updates.json')} --clobber`,
        VIEW,
        LATEST,
        PUBLISH,
      ], 'release: publish: look, lint, make a draft, sign unlisted, upload all four, look again, see which is latest, publish — in that order');
      eq(gh.commands[gh.commands.length - 1], PUBLISH, 'release: publish: publishing is the last command run');
      eq(published(gh).length, 1, 'release: publish: and the only one that publishes');
      eq(gh.remote(), { isDraft: false, isPrerelease: false, assets: FOUR },
        'release: publish: leaving a published release with exactly the four files');
      ok(fs.readFileSync(at(names.xpi)).equals(signedXpi),
        "release: publish: the file web-ext saved under Mozilla's name is what goes up, under the release's");
      eq(fs.readdirSync(at('firefox-signed')), [], 'release: publish: and nothing is left in the folder web-ext saves to');
      eq(fs.readFileSync(at('updates.json'), 'utf8'), release.updatesJsonText(version),
        'release: publish: updates.json is the one updates-json writes');
      ok(fs.readFileSync(at('firefox-src', 'manifest.json')).equals(readZipFile(firefoxZip, 'manifest.json'))
        && fs.readFileSync(at('firefox-src', 'src', 'content', 'feed.js')).equals(readZipFile(firefoxZip, 'src/content/feed.js')),
      'release: publish: what web-ext lints and signs is the Firefox package just checked, unpacked');
      eq(gh.commands.filter((c) => c.includes(CREDENTIALS.WEB_EXT_API_KEY) || c.includes(CREDENTIALS.WEB_EXT_API_SECRET)), [],
        'release: publish: the AMO credentials are never on a command line');
      eq(gh.commands.filter((c) => c.startsWith('gh release create') && !c.includes('--draft')), [],
        'release: publish: no release is ever created except as a draft');
    }

    // A failure at any command stops everything after it.
    {
      const clean = fakeRunner();
      attempt(clean);
      clean.commands.forEach((line, i) => {
        const gh = fakeRunner({ fail: (l, n) => (n === i + 1 ? 'simulated failure' : '') });
        const { error } = attempt(gh);
        const which = `command ${i + 1}, ${line.split(' ').slice(0, 4).join(' ')}`;
        ok(error && error.message.includes('simulated failure'), `release: publish: a failing ${which} fails the run`);
        eq(gh.commands.length, i + 1, `release: publish: and nothing runs after a failing ${which}`);
        if (i < clean.commands.length - 1) {
          eq(published(gh), [], `release: publish: nothing is published after a failing ${which}`);
          ok(!gh.remote() || gh.remote().isDraft, `release: publish: and whatever exists for the tag is still a draft (${which})`);
        }
      });
    }

    // Failures that are not a command failing.
    {
      const nothingSigned = fakeRunner({ signs: [] });
      const none = attempt(nothingSigned).error;
      ok(none && none.step === 'sign' && none.message.includes('left 0 .xpi files'),
        'release: publish: web-ext succeeding without leaving a signed file stops the run at signing');
      eq(nothingSigned.commands.filter((c) => /release (upload|edit)/.test(c)), [], 'release: publish: with nothing uploaded or published');
      ok(none && none.hint.includes('Developer Hub') && none.hint.includes(names.xpi) && none.hint.includes('not signed again'),
        'release: publish: and it says how to recover a version Mozilla did sign');

      const two = attempt(fakeRunner({ signs: [signedXpi, signedXpi] })).error;
      ok(two && two.step === 'sign' && two.message.includes('left 2 .xpi files'),
        'release: publish: two files where one was expected are not guessed between');

      const notSigned = fakeRunner({ signs: [firefoxZip] });
      const unsignedRun = attempt(notSigned);
      ok(unsignedRun.error && unsignedRun.error.step === 'verify-xpi' && unsignedRun.error.message.includes('not a package Mozilla signed'),
        'release: publish: a returned file with no signature in it fails the check');
      eq(notSigned.commands.filter((c) => /release (upload|edit)/.test(c)), [], 'release: publish: and is never uploaded');
      ok(fs.existsSync(path.join(unsignedRun.dist, names.xpi)) && unsignedRun.error.hint.includes('will not sign it again'),
        'release: publish: while the file is kept where the workflow saves it from, and the hint says why that matters');

      const lost = fakeRunner({ lost: ['updates.json'] });
      const lostRun = attempt(lost).error;
      ok(lostRun && lostRun.step === 'confirm-assets' && lostRun.message.includes('does not hold updates.json'),
        'release: publish: an upload that reports success without updates.json arriving is caught by reading the draft back');
      eq([lost.commands[lost.commands.length - 1], published(lost)], [VIEW, []],
        'release: publish: before anything is published');
      eq(lost.remote().isDraft, true, 'release: publish: so the release is still a draft');

      const elsewhere = fakeRunner({ release: { isDraft: true, assets: [] }, answersFor: 'v0.0.1' });
      const confused = attempt(elsewhere).error;
      ok(confused && confused.reason === 'read-release' && elsewhere.commands.length === 1,
        'release: publish: gh answering about a different release is not taken as an answer');
    }

    // A draft that already holds the signed add-on: a re-run.
    {
      const gh = fakeRunner({ release: { isDraft: true, isPrerelease: false, assets: [names.chrome, names.xpi] } });
      const { error, dist } = attempt(gh);
      const at = (...parts) => path.join(dist, ...parts);
      eq(error && `${error.step}: ${error.message}`, null, 'release: publish: re-run against a draft holding the signed add-on goes through');
      eq(gh.commands, [
        VIEW,
        `gh release download ${tag} --pattern ${names.xpi} --dir ${dist} --clobber`,
        `gh release upload ${tag} ${at(names.chrome)} ${at(names.firefox)} ${at('updates.json')} --clobber`,
        VIEW,
        LATEST,
        PUBLISH,
      ], 'release: publish: it downloads that file, uploads the other three, looks again and publishes');
      eq(gh.commands.filter((c) => / (sign|lint) /.test(c) || c.startsWith('gh release create')), [],
        'release: publish: without signing again, linting or creating anything');
      ok(fs.readFileSync(at(names.xpi)).equals(signedXpi), 'release: publish: the add-on checked is the one from the draft');
      eq(gh.remote(), { isDraft: false, isPrerelease: false, assets: [names.xpi, names.chrome, names.firefox, 'updates.json'] },
        'release: publish: and the release ends up published with all four, the signed add-on never having left the draft');

      const wrong = fakeRunner({
        release: { isDraft: true, assets: [names.xpi] },
        onDraft: signed(withManifest(firefoxZip, (m) => { m.version = '1.0.0'; })),
      });
      const wrongRun = attempt(wrong).error;
      ok(wrongRun && wrongRun.step === 'verify-xpi', 'release: publish: a signed add-on on the draft for another version fails the check');
      eq(wrong.commands.filter((c) => /release (upload|edit)/.test(c) || / sign /.test(c)), [],
        'release: publish: and nothing is uploaded, signed or published because of it');
      contains(wrongRun && wrongRun.hint, 'Replace it', 'release: publish: the hint says to replace the file on the draft');
    }

    // A draft made by hand, without the signed add-on.
    {
      const gh = fakeRunner({ release: { isDraft: true, assets: [] } });
      const { error } = attempt(gh);
      eq(error, null, 'release: publish: a draft made by hand is used');
      eq(gh.commands.map((c) => c.split(' ').slice(0, 4).join(' ')), [
        VIEW.split(' ').slice(0, 4).join(' '), `npx --yes ${release.WEB_EXT} lint`, `npx --yes ${release.WEB_EXT} sign`,
        `gh release upload ${tag}`, VIEW.split(' ').slice(0, 4).join(' '), 'gh release view --json', `gh release edit ${tag}`,
      ], 'release: publish: signed into, without a second draft being created beside it');
    }

    // A release already published.
    {
      const gh = fakeRunner({ release: { isDraft: false, assets: [names.chrome] } });
      const { error, dist } = attempt(gh);
      eq(error && error.reason, 'published', 'release: publish: a release already published for the tag is refused');
      eq(gh.commands, [VIEW], 'release: publish: after only looking at it: nothing is created, uploaded, signed or published');
      eq(gh.remote(), { isDraft: false, assets: [names.chrome] }, 'release: publish: so the release is exactly as it was');
      ok(!fs.existsSync(path.join(dist, 'firefox-src')), 'release: publish: and not even the package is unpacked');
    }

    // No credentials.
    [{}, { WEB_EXT_API_KEY: CREDENTIALS.WEB_EXT_API_KEY }, { WEB_EXT_API_SECRET: CREDENTIALS.WEB_EXT_API_SECRET },
      { WEB_EXT_API_KEY: '', WEB_EXT_API_SECRET: '' }].forEach((env) => {
      const gh = fakeRunner({ release: { isDraft: false, assets: [] } });
      const { error } = attempt(gh, { env });
      const which = Object.keys(env).map((k) => `${k}${env[k] ? '' : ' (empty)'}`).join(' and ') || 'neither';
      eq(error && error.reason, 'credentials', `release: publish: with ${which} set, the run is refused for credentials`);
      eq(gh.commands, [], `release: publish: before gh or web-ext is run at all (${which})`);
    });

    // Packages that fail their check.
    {
      const gh = fakeRunner();
      const { error } = attempt(gh, { dist: distWith({ chrome: renamed(chromeZip, (n) => `FriendlyChatExtension/${n}`) }) });
      eq(error && error.reason, 'packages', 'release: publish: packages that fail verify-packages are refused');
      eq(gh.commands, [], 'release: publish: before any command runs');
    }

    // GitHub failing to say whether a release exists.
    {
      const gh = fakeRunner({ fail: (l) => (l.includes(' view ') ? 'HTTP 401: Bad credentials (https://api.github.com/graphql)' : '') });
      const { error } = attempt(gh);
      ok(error && error.reason === 'read-release' && error.message.includes('Bad credentials'),
        'release: publish: an error reading the release is a failure, not "no release yet"');
      eq(gh.commands, [VIEW], 'release: publish: so no second release is created beside one that may exist');
    }

    // A prerelease draft.
    {
      const gh = fakeRunner({ release: { isDraft: true, isPrerelease: true, assets: [] }, latest: 'v1.0.0' });
      attempt(gh);
      eq(gh.commands[gh.commands.length - 1], `gh release edit ${tag} --draft=false`,
        'release: publish: a prerelease is published without --latest');
      ok(!gh.commands.includes(LATEST), 'release: publish: and without asking which release is latest, since it cannot become it');
    }

    // ── What the Chrome builds already installed are offered ──
    //
    // Every Chrome build from v1.11.0 to v1.20.1 is installed somewhere and will
    // never change, and each finds its update with exactly this: the first file
    // on the latest release whose name ends in .zip. Copied from
    // src/background/updates.js as those releases shipped it, rather than read
    // out of their tags, which a release run's shallow checkout does not have.
    // GitHub lists a release's files by name, and does not promise even that,
    // so a release's files are put to it in every order there is.
    {
      const installedChromeUpdate = (assets) => (Array.isArray(assets) ? assets : [])
        .find((a) => a && typeof a.name === 'string' && /\.zip$/i.test(a.name));
      const permutations = (list) => (list.length <= 1 ? [list]
        : list.flatMap((item, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [item, ...rest])));
      eq(installedChromeUpdate([{ name: 'FriendlyChatExtension-v1.21.0-firefox.zip' }, { name: 'FriendlyChatExtension-v1.21.0.zip' }]).name,
        'FriendlyChatExtension-v1.21.0-firefox.zip',
        'release: (those builds take a Firefox .zip listed ahead of the Chrome one, which is what has to be impossible)');
      for (const v of [version, '1.21.0', '2.0.10']) {
        const files = release.releaseFiles(v);
        const chrome = pack.releaseAssetName(v, 'chrome');
        const orders = [
          ['as uploaded', files],
          ['by name, byte by byte', files.slice().sort()],
          ['by name, ignoring case', files.slice().sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1))],
          ['by name, as a person collates it', files.slice().sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))],
          ['in reverse', files.slice().reverse()],
          ...permutations(files).map((order, i) => [`in order ${i + 1}`, order]),
        ];
        const wrong = orders
          .map(([how, order]) => [how, (installedChromeUpdate(order.map((name) => ({ name, browser_download_url: `x/${name}` }))) || {}).name])
          .filter(([, name]) => name !== chrome);
        eq(wrong, [], `release: from a v${v} release, every Chrome build already installed is offered Chrome's zip, in all ${orders.length} orders`);
      }
      eq(release.zipProblems(release.releaseFiles(version), version, 'this release'), [],
        "release: nothing about this release's files is wrong for those builds");
      const second = release.zipProblems([...release.releaseFiles(version), `FriendlyChatExtension-v${version}-firefox.zip`], version, 'the draft');
      ok(second.length === 1 && second[0].includes(`FriendlyChatExtension-v${version}-firefox.zip`) && second[0].includes('v1.11.0 to v1.20.1'),
        "release: while a second .zip beside Chrome's is named, with the builds it would reach");
      eq(release.zipProblems(['NOTES.ZIP', names.chrome], version, 'the draft').length, 1,
        'release: whatever case its name is written in');

      const gh = fakeRunner({ release: { isDraft: true, assets: [`FriendlyChatExtension-v${version}-firefox.zip`] } });
      const { error } = attempt(gh);
      eq([error && error.reason, gh.commands], ['assets', [VIEW]],
        "release: publish: a draft already holding another .zip is refused after only looking at it");

      const racing = fakeRunner({ alsoUploaded: [`FriendlyChatExtension-v${version}-firefox.zip`] });
      const raced = attempt(racing).error;
      ok(raced && raced.step === 'confirm-assets' && raced.message.includes('v1.11.0 to v1.20.1'),
        'release: publish: and one that turns up on the draft during the run is caught reading the draft back');
      eq([published(racing), racing.remote().isDraft], [[], true], 'release: publish: before anything is published');
    }

    // ── Signed from other code ──
    {
      const gh = fakeRunner({ release: { isDraft: true, assets: [names.chrome, names.xpi] }, onDraft: signedFromOtherCode });
      const { error } = attempt(gh);
      ok(error && error.step === 'verify-xpi' && error.message.includes('src/content/overlay.js (changed)'),
        'release: publish: a signed add-on on the draft of the right version and ID, but built from other code, is refused');
      eq(gh.commands.filter((c) => /release (upload|edit)/.test(c) || / (sign|lint) /.test(c)), [],
        'release: publish: and nothing is uploaded, signed or published because of it');
      ['different build', 'moving the tag cannot fix this', 'next version'].forEach((said) => {
        contains(error && error.hint, said, `release: publish: the hint for it says: ${said}`);
      });
    }
    {
      const extra = pack.zip([...filesOf(signedXpi), { name: 'src/content/extra.js', data: Buffer.from('slipped in\n') }]);
      const gh = fakeRunner({ release: { isDraft: true, assets: [names.xpi] }, onDraft: extra });
      const { error } = attempt(gh);
      ok(error && error.step === 'verify-xpi' && error.message.includes('src/content/extra.js (not in the package)'),
        'release: publish: as is one carrying a file the package does not');
      eq(published(gh), [], 'release: publish: which is not published either');
    }
    {
      const gh = fakeRunner({ signs: [signedFromOtherCode] });
      const { error, dist } = attempt(gh);
      ok(error && error.step === 'verify-xpi' && error.message.includes('src/content/overlay.js (changed)'),
        'release: publish: a file web-ext hands back that is not the package it was given is refused, straight after signing too');
      eq(gh.commands.filter((c) => /release (upload|edit)/.test(c)), [], 'release: publish: and never uploaded');
      ok(error && fs.existsSync(path.join(dist, names.xpi)) && error.hint.includes('must not be') && error.hint.includes('signed-firefox-xpi'),
        'release: publish: while it is kept for the workflow to save, and the hint says it is not to be put on the draft');
    }
    {
      const gh = fakeRunner({ signs: [autographed] });
      const { error } = attempt(gh);
      eq(error && `${error.step}: ${error.message}`, null,
        "release: publish: a file repacked the way Mozilla's signer does it, holding the same files, goes through");
    }

    // ── A manifest Mozilla wrote out again ──
    //
    // 1.21.0's signed file as its release run met it: every file the package's,
    // and a manifest.json without its final newline. Taken on either path, the
    // draft's or the one that signs; and one whose manifest says something
    // else is refused on either.
    {
      const text = readZipFile(firefoxZip, 'manifest.json').toString('utf8');
      const unended = signed(replaced(firefoxZip, 'manifest.json', Buffer.from(text.replace(/\n$/, ''))));
      const saidSo = (line) => line.startsWith(`Checked ${names.xpi}:`) && line.includes('its manifest.json written out again by Mozilla');

      const reused = fakeRunner({ release: { isDraft: true, assets: [names.chrome, names.xpi] }, onDraft: unended });
      const reuseRun = attempt(reused);
      eq([reuseRun.error && `${reuseRun.error.step}: ${reuseRun.error.message}`, published(reused).length,
        reused.commands.filter((c) => / (sign|lint) /.test(c)).length], [null, 1, 0],
      "release: publish: manifest: a re-run whose draft holds a signed add-on with only its manifest's final newline gone publishes it, without signing again");
      ok(reuseRun.lines.some(saidSo), 'release: publish: manifest: and the log says the manifest was written out again, saying the same');

      const fresh = fakeRunner({ signs: [unended] });
      const freshRun = attempt(fresh);
      eq([freshRun.error && `${freshRun.error.step}: ${freshRun.error.message}`, published(fresh).length], [null, 1],
        'release: publish: manifest: as does a run that signs, and gets such a file back');
      ok(freshRun.lines.some(saidSo), 'release: publish: manifest: saying so there too');
      ok(!attempt(fakeRunner()).lines.some(saidSo), 'release: publish: manifest: while a manifest returned byte for byte is not said to have been rewritten');

      // One Mozilla wrote with its keys in another order goes through as well,
      // on either path, and the log says that Mozilla wrote the keys in another
      // order, where, and that the content is the same.
      const reordered = signed(replaced(firefoxZip, 'manifest.json', Buffer.from(JSON.stringify(
        Object.fromEntries(Object.entries(JSON.parse(text)).reverse()), null, 2))));
      const saidMoved = (line) => saidSo(line)
        && line.includes('which wrote the keys in another order at the top level, but the content is the same');
      [
        ['a re-run whose draft holds a signed add-on', () => fakeRunner({ release: { isDraft: true, assets: [names.chrome, names.xpi] }, onDraft: reordered })],
        ['a run that signs, and gets a file back', () => fakeRunner({ signs: [reordered] })],
      ].forEach(([how, runner]) => {
        const gh = runner();
        const run = attempt(gh);
        eq([run.error && `${run.error.step}: ${run.error.message}`, published(gh).length], [null, 1],
          `release: publish: manifest: ${how} whose manifest has its keys in another order publishes it`);
        ok(run.lines.some(saidMoved),
          `release: publish: manifest: saying Mozilla wrote the keys in another order but the content is the same (${how})`);
      });
      ok(![...reuseRun.lines, ...freshRun.lines].some((line) => line.includes('in another order')),
        "release: publish: manifest: while a manifest with its keys in the package's order is not said to have them in another");

      const m = JSON.parse(text);
      const widened = signed(replaced(firefoxZip, 'manifest.json',
        Buffer.from(JSON.stringify({ ...m, permissions: [...m.permissions, 'tabs'] }, null, 2))));
      const said = "Its manifest.json does not say what the package's says";

      const draftGh = fakeRunner({ release: { isDraft: true, assets: [names.chrome, names.xpi] }, onDraft: widened });
      const onDraft = attempt(draftGh).error;
      ok(onDraft && onDraft.step === 'verify-xpi' && onDraft.message.includes('manifest.json (content differs: permissions changed)')
        && onDraft.message.includes('compared by content, not byte for byte'),
      'release: publish: manifest: a signed add-on on the draft whose manifest says something else is refused, naming what');
      eq(draftGh.commands.filter((c) => /release (upload|edit)/.test(c) || / (sign|lint) /.test(c)), [],
        'release: publish: manifest: and nothing is uploaded, signed or published because of it');
      contains(onDraft && onDraft.hint, said, "release: publish: manifest: the hint says it is the manifest's content that differs");
      contains(onDraft && onDraft.hint, 'changes to its formatting and the order of its keys',
        'release: publish: manifest: beyond the changes to its formatting and the order of its keys that the check allows');

      const signedGh = fakeRunner({ signs: [widened] });
      const signedHere = attempt(signedGh).error;
      ok(signedHere && signedHere.step === 'verify-xpi' && signedHere.hint.includes('must not be') && signedHere.hint.includes(said),
        'release: publish: manifest: as is one web-ext hands back, the hint saying so beside keeping the file');
      eq([published(signedGh), signedGh.commands.filter((c) => /release upload/.test(c))], [[], []],
        'release: publish: manifest: which is neither uploaded nor published');
      const otherCode = attempt(fakeRunner({ signs: [signedFromOtherCode] })).error;
      ok(otherCode && otherCode.step === 'verify-xpi' && !String(otherCode.hint).includes(said),
        'release: publish: manifest: while a file whose code differs, and whose manifest does not, is not said to differ in its manifest');

      // A signed file listing manifest.json twice, the package's manifest first
      // and one with its permissions reversed last, is refused for listing a
      // path twice. The record the hint is written from still names
      // manifest.json among the files that differ, so the hint says the file is
      // not the package's rather than only that it failed the check, and does
      // not claim the manifest was compared by content.
      const listedTwice = pack.zip([
        ...filesOf(signedXpi),
        { name: 'manifest.json', data: Buffer.from(JSON.stringify({ ...m, permissions: [...m.permissions].reverse() }, null, 2)) },
      ]);
      const twiceHere = attempt(fakeRunner({ signs: [listedTwice] })).error;
      ok(twiceHere && twiceHere.step === 'verify-xpi' && twiceHere.message.includes('lists the same path more than once: manifest.json')
        && twiceHere.message.includes('manifest.json (changed)') && !twiceHere.message.includes('compared by content')
        && twiceHere.hint.includes('does not hold the files of the package this run checked') && !twiceHere.hint.includes(said),
      "release: publish: manifest: a signed file listing manifest.json twice, the last copy changed, is refused as not holding the package's files");
      const twiceOnDraft = attempt(fakeRunner({ release: { isDraft: true, assets: [names.chrome, names.xpi] }, onDraft: listedTwice })).error;
      ok(twiceOnDraft && twiceOnDraft.step === 'verify-xpi' && twiceOnDraft.hint.includes('signed from a different build')
        && !twiceOnDraft.hint.includes(said),
      'release: publish: manifest: and one on the draft is said to be signed from a different build');
    }

    // ── Packages changed after they were checked ──
    {
      const dist = distWith();
      const gh = fakeRunner({
        during: (line) => {
          if (line.startsWith(VIEW) && !fs.existsSync(path.join(dist, 'firefox-src'))) {
            fs.writeFileSync(path.join(dist, names.firefox), replaced(firefoxZip, 'src/content/feed.js', Buffer.from('// not what was checked\n')));
          }
        },
      });
      const { error } = attempt(gh, { dist });
      ok(fs.readFileSync(path.join(dist, 'firefox-src', 'src', 'content', 'feed.js')).equals(readZipFile(firefoxZip, 'src/content/feed.js')),
        'release: publish: what is unpacked for signing is the package as it was checked, not the file on disk changed since');
      ok(error && error.step === 'upload' && error.message.includes(`${names.firefox} changed on disk`),
        'release: publish: and a package changed on disk after its check is not uploaded');
      eq(gh.commands.filter((c) => /release (upload|edit)/.test(c)), [], 'release: publish: nor anything else, nor published');
      contains(error && error.hint, 'find out what wrote to it', 'release: publish: with a hint saying to find out why first');
    }
    {
      const dist = distWith();
      const gh = fakeRunner({
        during: (line) => {
          if (/ sign /.test(line)) fs.writeFileSync(path.join(dist, names.chrome), replaced(chromeZip, 'README.md', Buffer.from('changed\n')));
        },
      });
      const { error } = attempt(gh, { dist });
      ok(error && error.step === 'upload' && error.message.includes(`${names.chrome} changed on disk`),
        "release: publish: so is Chrome's, changed while web-ext was signing");
      contains(error && error.hint, 'Mozilla will not sign', 'release: publish: the hint saying the signed add-on is to be kept');
    }

    // ── An upload that fails after gh has deleted what it was replacing ──
    {
      // Every upload failing after its delete, the signed add-on's included,
      // had it been sent: the one way to lose it is to be part of the upload.
      const gh = fakeRunner({ release: { isDraft: true, assets: [names.chrome, names.xpi] }, uploadFails: [names.chrome, names.xpi] });
      const { error } = attempt(gh);
      ok(error && error.step === 'upload' && error.message.includes('Validation Failed'),
        'release: publish: a re-run whose upload fails part-way fails');
      ok(gh.remote().assets.includes(names.xpi) && !gh.remote().assets.includes(names.chrome),
        'release: publish: and the signed add-on the draft already held is still there, only the file being replaced gone');
      contains(error && error.hint, 'untouched', 'release: publish: which the hint says, rather than asking for the file to be attached again');
      eq(published(gh), [], 'release: publish: with nothing published');
    }
    {
      const gh = fakeRunner({ uploadFails: [names.xpi] });
      const { error } = attempt(gh);
      ok(error && error.step === 'upload' && !gh.remote().assets.includes(names.xpi) && error.hint.includes('attach it to the draft first'),
        'release: publish: while a first run whose signed add-on did not arrive is told to attach it before re-running');
    }

    // ── Which release is latest ──
    //
    // Only a newer version takes "latest", decided as it is published: an older
    // one published after a newer one would send every signed install back to
    // its updates.json, and GitHub makes a published release latest unless told
    // not to.
    {
      eq([
        release.takesLatest('1.21.0', null),
        release.takesLatest('1.21.0', 'v1.20.1'),
        release.takesLatest('1.21.0', 'v1.21.1'),
        release.takesLatest('1.21.0', 'v1.21.0'),
        release.takesLatest('1.10.0', 'v1.9.0'),
        release.takesLatest('1.9.0', 'v1.10.0'),
        release.takesLatest('2.0', 'v1.99.99'),
        release.takesLatest('1.21.0.1', 'v1.21.0'),
        release.takesLatest('1.21.0', '1.20.9'),
      ], [true, true, false, false, true, false, true, true, true],
      'release: latest: a version takes latest only from an older one, compared number by number, and from nobody when there is none');
      contains(thrown(() => release.takesLatest('1.21.0', 'nightly')), 'not a version',
        'release: latest: a latest release tagged with something other than a version is not guessed about');
      contains(thrown(() => release.takesLatest('1.21.0', 'v1.22.0-beta')), 'not a version', 'release: latest: nor one with a suffix');
    }
    for (const [what, latest, flag] of [
      ['no release published yet', undefined, '--latest'],
      ['an older release latest', 'v1.0.0', '--latest'],
      ['v1.9.99 latest, older, though it sorts after it as text', 'v1.9.99', '--latest'],
      ['this same version latest under another release', `v${version}`, '--latest=false'],
      ['a newer release latest', 'v99.0.0', '--latest=false'],
    ]) {
      const gh = fakeRunner({ latest });
      const { error, lines } = attempt(gh);
      eq(error && `${error.step}: ${error.message}`, null, `release: latest: with ${what}, the release goes through`);
      eq(gh.commands.slice(-2), [LATEST, `gh release edit ${tag} --draft=false ${flag}`],
        `release: latest: with ${what}, the latest is read just before publishing, and ${tag} published with ${flag}`);
      if (flag === '--latest=false') {
        ok(lines.some((l) => l.startsWith('::notice::') && l.includes(latest) && l.includes('without becoming the latest')),
          `release: latest: saying in the log that it did not become the latest (${what})`);
      }
    }
    {
      const gh = fakeRunner({ fail: (l) => (l === LATEST ? 'HTTP 502: Bad Gateway' : '') });
      const { error } = attempt(gh);
      ok(error && error.step === 'publish' && error.message.includes('could not read which release is the latest') && error.message.includes('502'),
        'release: latest: GitHub not saying which release is latest fails the run where it publishes');
      eq([published(gh), gh.remote().isDraft], [[], true], 'release: latest: with nothing published rather than a guess');
      ['--latest=false', 'only if'].forEach((said) => contains(error && error.hint, said, `release: latest: the hint for publishing by hand says ${said}`));
    }
    {
      const gh = fakeRunner({ latest: 'nightly' });
      const { error } = attempt(gh);
      ok(error && error.step === 'publish' && error.message.includes('"nightly"') && published(gh).length === 0,
        'release: latest: and so does a latest release it cannot compare itself with');
    }
    {
      const gh = fakeRunner({ latest: 'v99.0.0', fail: (l) => (l.startsWith('gh release edit') ? 'HTTP 500' : '') });
      const { error } = attempt(gh);
      contains(error && error.hint, `gh release edit ${tag} --draft=false --latest=false`,
        'release: latest: a publish that fails after that gives a command that leaves the newer release latest');
      missing(error && error.hint, '--draft=false --latest ', 'release: latest: not one that would take it');
    }

    // ── What each command is handed ──
    //
    // web-ext comes from npm with hundreds of packages under it, so no command
    // gets a credential it has no use for: the AMO pair goes to web-ext sign
    // alone, gh's token to gh alone, and web-ext lint gets neither.
    {
      const ENV = {
        PATH: '/usr/local/bin:/usr/bin', HOME: '/home/runner', HTTPS_PROXY: 'http://proxy.example:3128',
        GH_TOKEN: 'ghs_workflowtoken', GITHUB_TOKEN: 'ghs_anothertoken', GH_REPO: 'JRBlaze/FriendlyChatExtension',
        ...CREDENTIALS,
        AMO_JWT_ISSUER: 'user:12345:67', AMO_JWT_SECRET: 'repository-secret',
        WEB_EXT_API_URL_PREFIX: 'https://elsewhere.example/api/v5',
      };
      const given = JSON.stringify(ENV);
      const credentialsIn = (env) => Object.keys(env || {}).filter((k) => /^(GH_TOKEN|GITHUB_TOKEN|WEB_EXT_|AMO_)/.test(k)).sort();
      for (const [what, opts] of [
        ['a first release', {}],
        ['a re-run with the signed add-on on the draft', { release: { isDraft: true, assets: [names.chrome, names.xpi] }, latest: 'v1.0.0' }],
      ]) {
        const gh = fakeRunner(opts);
        const { error } = attempt(gh, { env: ENV });
        eq(error && `${error.step}: ${error.message}`, null, `release: env: ${what} goes through`);
        eq(gh.calls.filter((c) => !c.env || c.env.PATH !== ENV.PATH || c.env.HOME !== ENV.HOME || c.env.HTTPS_PROXY !== ENV.HTTPS_PROXY)
          .map((c) => c.line), [],
        `release: env: (${what}) every command is handed an environment of its own, with PATH, HOME and the proxy it needs to start`);
        gh.calls.forEach((c) => {
          const kind = c.line.startsWith('gh ') ? 'gh' : / sign /.test(c.line) ? 'sign' : 'npx';
          const expected = { gh: ['GH_TOKEN', 'GITHUB_TOKEN'], sign: ['WEB_EXT_API_KEY', 'WEB_EXT_API_SECRET'], npx: [] }[kind];
          eq(credentialsIn(c.env), expected,
            `release: env: (${what}) ${c.line.split(' ').slice(0, 4).join(' ')} is handed ${expected.length ? expected.join(' and ') : 'no credential at all'}`);
        });
        const signing = gh.calls.find((c) => / sign /.test(c.line));
        if (signing) {
          eq([signing.env.WEB_EXT_API_KEY, signing.env.WEB_EXT_API_SECRET], [ENV.WEB_EXT_API_KEY, ENV.WEB_EXT_API_SECRET],
            'release: env: web-ext sign gets the AMO credentials as they were given');
        }
        ok(gh.calls.filter((c) => c.line.startsWith('gh ')).every((c) => c.env.GH_REPO === ENV.GH_REPO && c.env.GH_TOKEN === ENV.GH_TOKEN),
          `release: env: (${what}) gh keeps its token and GH_REPO`);
      }
      eq(JSON.stringify(ENV), given, 'release: env: and the environment the run was given is left as it was');

      const mixed = { Path: '/bin', gh_token: 't', Web_Ext_Api_Key: 'k', amo_jwt_secret: 's', WEB_EXT_CHANNEL: 'listed' };
      eq([release.commandEnv(mixed, 'github'), release.commandEnv(mixed, 'amo'), release.commandEnv(mixed, null)].map(Object.keys),
        [['Path', 'gh_token'], ['Path', 'Web_Ext_Api_Key'], ['Path']],
        'release: env: names are matched whatever case they are in, as Windows reads them, and no other WEB_EXT_ setting reaches web-ext');
      const probe = release.runCommand(process.execPath,
        ['-e', 'process.stdout.write(JSON.stringify([process.env.FCM_RELEASE_PROBE || null, process.env.GH_TOKEN || null]))'],
        { capture: true, env: release.commandEnv({ ...process.env, FCM_RELEASE_PROBE: 'handed', GH_TOKEN: 'must-not-arrive' }, null) });
      eq([probe.status, probe.stdout], [0, JSON.stringify(['handed', null])],
        'release: env: and runCommand really starts a command with the environment it is handed, and nothing more');
    }

    // What the command line says.
    {
      const said = [];
      const io = (gh, env) => ({ run: gh.run, env, log: () => {}, error: (line) => said.push(line) });
      eq(release.main(['publish', tag, distWith()], io(fakeRunner(), {})), 1, 'release: main: a refused publish exits 1');
      ok(said[0].startsWith('::error::No AMO credentials'), 'release: main: with the refusal as an annotation');
      said.length = 0;
      eq(release.main(['publish', tag, distWith()], io(fakeRunner({ fail: (l) => (l.includes(' sign ') ? 'rejected' : '') }), CREDENTIALS)), 1,
        'release: main: a failed step exits 1');
      ok(said.some((l) => l === 'Stopped at: sign. Done before it: extract, lint, create-draft. Not published.'),
        `release: main: saying where it stopped and what was done before (${said.join(' | ')})`);
      ok(said.some((l) => l.includes('Developer Hub')), 'release: main: and what to do about it');
      eq(release.main(['publish', tag, distWith()], io(fakeRunner(), CREDENTIALS)), 0, 'release: main: a release that goes through exits 0');
      eq(release.main(['sign-everything'], io(fakeRunner(), {})), 2, 'release: main: an unknown command exits 2');
      eq(release.main(['verify-xpi', 'only-one'], io(fakeRunner(), {})), 2, 'release: main: and so does a wrong number of arguments');
      eq(release.main(['publish', '1.21.0', distWith()], io(fakeRunner(), CREDENTIALS)), 2, 'release: main: and a tag without its v');
    }

    // ── release.yml ──
    {
      const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8').replace(/\r\n/g, '\n');
      const code = yml.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
      ok(/^on:\n {2}push:\n {4}tags: \['v\*'\]$/m.test(code), 'release.yml: runs when a v* tag is pushed');
      ok(/^permissions:\n {2}contents: write\b/m.test(code), 'release.yml: with contents: write');
      ok(/^concurrency:\n {2}group: release-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: false$/m.test(code),
        'release.yml: one run per tag at a time, and never one cancelled part-way');
      contains(code, "node-version: '22'", 'release.yml: on Node 22');
      eq(code.match(/web-ext@\S+/g), [release.WEB_EXT], 'release.yml: fetches web-ext pinned to exactly the version tools/release.js runs');
      eq(release.WEB_EXT, 'web-ext@8.10.0', 'release.yml: which is web-ext 8.10.0');
      contains(code, 'WEB_EXT_API_KEY: ${{ secrets.AMO_JWT_ISSUER }}', 'release.yml: the AMO issuer is web-ext\'s API key');
      contains(code, 'WEB_EXT_API_SECRET: ${{ secrets.AMO_JWT_SECRET }}', 'release.yml: the AMO secret is web-ext\'s API secret');
      contains(code, 'GH_TOKEN: ${{ github.token }}', 'release.yml: and gh has the workflow token');
      eq((code.match(/secrets\./g) || []).length, 2, 'release.yml: no other secret is used');
      ok(/- name: Sign and publish\n {8}env:\n( {10}\w+: .+\n)+ {8}run: node tools\/release\.js publish "\$GITHUB_REF_NAME" dist$/m.test(code),
        'release.yml: the secrets go to the one step that publishes, which is tools/release.js');
      eq(code.split('\n').filter((line) => /gh release create/.test(line) && !line.includes('--draft')), [],
        'release.yml: never creates a release that is not a draft');
      eq(code.split('\n').filter((line) => /gh release (create|upload|edit|delete)/.test(line)), [],
        'release.yml: and leaves every change to a release to tools/release.js');
      const order = [
        'node tests/run.js',
        'tag="${GITHUB_REF_NAME#v}"',
        'node tools/pack.js dist --target all',
        'node tools/release.js verify-packages dist "${GITHUB_REF_NAME#v}"',
        'npx --yes web-ext@8.10.0 --version',
        'node tools/release.js publish "$GITHUB_REF_NAME" dist',
      ];
      const positions = order.map((s) => code.indexOf(s));
      ok(positions.every((p, i) => p >= 0 && (i === 0 || p > positions[i - 1])),
        `release.yml: tests, checks the tag, builds, checks the packages, fetches web-ext and then publishes, in that order (${positions.join(', ')})`);
      eq(code.match(/^\s+if: .*$/gm), ['        if: failure()'], 'release.yml: nothing runs past a failure except keeping the signed add-on');
      ok(/- name: Keep the signed add-on\n {8}if: failure\(\)\n {8}uses: actions\/upload-artifact@v\d+\n/.test(code),
        'release.yml: which is saved as an artifact');
      const kept = (/name: signed-firefox-xpi\n {10}path: \|\n((?: {12}\S.*\n)+)/.exec(code) || [])[1] || '';
      const globs = kept.trim().split('\n').map((l) => l.trim()).filter(Boolean);
      const matches = (glob, file) => new RegExp(`^${glob.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`).test(file);
      ok(globs.some((g) => matches(g, `dist/${names.xpi}`)) && globs.some((g) => matches(g, 'dist/firefox-signed/a1b2c3d4.xpi')),
        `release.yml: the artifact holds the signed add-on, renamed or not (${globs.join(', ')})`);
      ok(!globs.some((g) => matches(g, `dist/${names.firefox}`)),
        'release.yml: and not the unsigned package, which ends in .xpi too and is not a file to attach to a draft');
      ok(/- uses: actions\/checkout@v\d+\n {8}with:\n {10}persist-credentials: false\n/.test(code),
        "release.yml: the checkout leaves no token in the git config, where web-ext's npm packages could read it");
      ok(!yml.includes('\t'), 'release.yml: no tabs, which YAML does not allow for indentation');

      const tests = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'tests.yml'), 'utf8').replace(/\r\n/g, '\n');
      ok(!/only has\s*(#\s*)?to satisfy Chrome/.test(tests), 'tests.yml: no longer says the extension only has to satisfy Chrome');
      contains(tests.replace(/\n\s*#\s*/g, ' '), 'satisfy Chrome and Firefox', 'tests.yml: it says Chrome and Firefox');
      ok(!tests.includes('\t'), 'tests.yml: no tabs');
      const ignored = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').replace(/\r\n/g, '\n');
      ok(/^\.amo-upload-uuid$/m.test(ignored), '.gitignore: the upload record web-ext sign leaves behind is ignored');
    }
  } finally {
    temps.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
  }
};

suites.irc = function () {
  const FCM = load(makeSandbox(), ...SHARED);

  const line = '@badge-info=subscriber/13;badges=subscriber/12,premium/1;color=#1E90FF;'
    + 'display-name=SomeUser;emotes=25:0-4/1902:12-16;id=abc-123;mod=0;room-id=71092938;'
    + 'subscriber=1;tmi-sent-ts=1700000000000;user-id=555 '
    + ':someuser!someuser@someuser.tmi.twitch.tv PRIVMSG #xqc :Kappa hello Keepo there';

  const parsed = FCM.parseIrcLine(line);
  eq(parsed.command, 'PRIVMSG', 'irc: command is read from structure');
  eq(parsed.params[0], '#xqc', 'irc: channel param');
  eq(parsed.params[1], 'Kappa hello Keepo there', 'irc: trailing param keeps its spaces');
  eq(parsed.tags['display-name'], 'SomeUser', 'irc: display-name tag');
  eq(parsed.tags['tmi-sent-ts'], '1700000000000', 'irc: timestamp tag');
  eq(FCM.ircNick(parsed.prefix), 'someuser', 'irc: nick from prefix');

  // A message that merely contains a command word must not be mistaken for one.
  const trap = FCM.parseIrcLine(
    '@display-name=Troll :troll!troll@troll.tmi.twitch.tv PRIVMSG #xqc :USERSTATE lol'
  );
  eq(trap.command, 'PRIVMSG', 'irc: USERSTATE inside a message is still a PRIVMSG');

  // IRCv3 tag escaping.
  const escaped = FCM.parseIrcLine('@system-msg=hello\\sworld\\:x :tmi.twitch.tv USERNOTICE #c');
  eq(escaped.tags['system-msg'], 'hello world;x', 'irc: tag values are unescaped');

  const emoteMap = FCM.parseTwitchEmoteMap('25:0-4/1902:12-16');
  eq(emoteMap[0], { id: '25', end: 4 }, 'irc: emote map start index');
  eq(emoteMap[12], { id: '1902', end: 16 }, 'irc: emote map second emote');
  eq(FCM.parseTwitchEmoteMap(''), null, 'irc: empty emote tag gives null');

  eq(FCM.twitchBadgeClass('moderator/1'), 'mod', 'irc: moderator badge');
  eq(FCM.twitchBadgeClass('subscriber/12,premium/1'), 'sub', 'irc: subscriber badge');
  eq(FCM.twitchBadgeClass('vip/1'), 'vip', 'irc: vip badge');
  eq(FCM.twitchBadgeClass(''), null, 'irc: no badge');

  const raid = FCM.twitchUserNoticeSummary({
    'msg-id': 'raid', 'display-name': 'Streamer', 'msg-param-viewerCount': '1200',
  });
  eq(raid, 'Streamer is raiding with 1200 viewers.', 'irc: raid summary');

  const resub = FCM.twitchUserNoticeSummary({
    'msg-id': 'resub', 'display-name': 'Fan', 'msg-param-cumulative-months': '24',
    'msg-param-sub-plan': '2000',
  });
  eq(resub, 'Fan resubscribed (24 months) (Tier 2).', 'irc: resub summary');

  // `/me`. The wrapper has to come off, and the emote positions in the tags are
  // counted from the text inside it — so unwrapping is not cosmetic, it is what
  // keeps the emotes landing on the right characters.
  const SOH = '\u0001';
  const action = FCM.parseIrcAction(`${SOH}ACTION waves Kappa${SOH}`);
  eq(action, { action: true, text: 'waves Kappa' }, 'irc: /me is unwrapped');
  eq(FCM.parseIrcAction(`${SOH}ACTION waves`), { action: true, text: 'waves' },
    'irc: a line cut off before the closing byte is still an action');
  eq(FCM.parseIrcAction('hello there'), { action: false, text: 'hello there' },
    'irc: an ordinary message is left exactly as it came');
  eq(FCM.parseIrcAction('ACTION is not wrapped'),
    { action: false, text: 'ACTION is not wrapped' },
    'irc: the word ACTION in a message is not an action');
  eq(FCM.parseIrcAction(null), { action: false, text: '' }, 'irc: nothing stays nothing');

  // An action line end to end, as Twitch sends it. The emote sits at 6 in the
  // unwrapped text and nowhere near that in the line as received.
  const meLine = '@display-name=Waver;emotes=25:6-10 '
    + `:waver!waver@waver.tmi.twitch.tv PRIVMSG #c :${SOH}ACTION waves Kappa${SOH}`;
  const meParsed = FCM.parseIrcLine(meLine);
  const meBody = FCM.parseIrcAction(meParsed.params[1]);
  eq(meBody.text, 'waves Kappa', 'irc: the action body survives the line parser');
  eq(meBody.text.slice(6, 11), 'Kappa',
    'irc: and the emote range in the tags lands on the emote');

  // Replies. Twitch sends the whole original alongside the answer, which is
  // what lets a row show what it is answering after the original has scrolled.
  const reply = FCM.twitchReplyContext({
    'reply-parent-display-name': 'Asker',
    'reply-parent-user-login': 'asker',
    'reply-parent-msg-body': 'what game is this',
    'reply-parent-msg-id': 'parent-1',
  });
  eq(reply, {
    name: 'Asker', login: 'asker', text: 'what game is this', messageId: 'parent-1',
  }, 'irc: reply context is read from the tags');
  eq(FCM.twitchReplyContext({}), null, 'irc: an ordinary message replies to nothing');
  eq(FCM.twitchReplyContext({
    'reply-parent-display-name': 'Actor',
    'reply-parent-msg-body': `${SOH}ACTION waves${SOH}`,
  }).text, 'waves', 'irc: an action quoted back is unwrapped too');

  // The tag escaping matters here more than anywhere: a reply to a message with
  // a semicolon in it would otherwise end the tag list early.
  const escapedReply = FCM.parseIrcLine(
    '@reply-parent-display-name=Asker;reply-parent-msg-body=one\\stwo\\:three '
    + ':a!a@a.tmi.twitch.tv PRIVMSG #c :answer'
  );
  eq(FCM.twitchReplyContext(escapedReply.tags).text, 'one two;three',
    'irc: the quoted original is unescaped like any other tag');

  // Twitch's own answer to "has this person ever spoken here", which is the
  // only one worth acting on.
  const firstLine = FCM.parseIrcLine(
    '@display-name=NewHere;first-msg=1 :n!n@n.tmi.twitch.tv PRIVMSG #c :hi'
  );
  eq(firstLine.tags['first-msg'], '1', 'irc: the first-message flag is carried');
};

suites.kick = function () {
  const FCM = load(makeSandbox(), ...SHARED);

  eq(
    FCM.formatKickEventSummary('App\\Events\\SubscriptionEvent', { username: 'Someone' }),
    'Someone subscribed.',
    'kick: subscription event'
  );
  eq(
    FCM.formatKickEventSummary('App\\Events\\GiftedSubscriptionsEvent', {
      gifter_username: 'Whale', gifted_usernames: ['a', 'b', 'c'],
    }),
    'Whale gifted 3 subs.',
    'kick: gifted subs event'
  );
  eq(
    FCM.formatKickEventSummary('App\\Events\\ChatroomClearEvent', {}),
    'Chat was cleared by a moderator.',
    'kick: chat clear event'
  );
  eq(
    FCM.formatKickEventSummary('App\\Events\\LivestreamUpdated', {}),
    '',
    'kick: housekeeping events are dropped'
  );

  ok(FCM.isPusherProtocolEvent('pusher:ping'), 'kick: pusher protocol event detected');
  ok(FCM.isPusherProtocolEvent('pusher_internal:subscription_succeeded'), 'kick: internal event detected');
  ok(!FCM.isPusherProtocolEvent('App\\Events\\ChatMessageEvent'), 'kick: chat event is not protocol');

  eq(FCM.kickBadgeClass([{ type: 'subscriber' }]), 'sub', 'kick: subscriber badge class');
  eq(FCM.kickBadgeClass([{ type: 'moderator' }, { type: 'subscriber' }]), 'mod', 'kick: mod wins');
  eq(FCM.kickBadgeClass([]), null, 'kick: no badges');

  // The real shape returned by kick.com/emotes/<slug>.
  const store = FCM.parseKickEmotePayload([
    { id: 668, emotes: [{ id: 4001, name: 'xqcL' }, { id: 4002, name: 'xqcCheer' }] },
    { id: 'Global', name: 'Global', emotes: [{ id: 1, name: 'emojiOne' }] },
    { id: 'Emoji', name: 'Emojis', emotes: [{ id: 2, name: 'smile' }] },
  ]);
  eq(store.xqcL.url, 'https://files.kick.com/emotes/4001/fullsize', 'kick: channel emote url');
  eq(store.xqcL.source, 'Kick Channel', 'kick: channel emote source');
  eq(store.emojiOne.source, 'Kick Global', 'kick: global emote source');
  eq(store.smile.source, 'Kick Emoji', 'kick: emoji set source');
  eq(store.xqcL.channel, true, 'kick: the only channel set asked for is this one');

  // The shape a signed-in request gets back, which is the same three sets plus
  // two that are about the viewer rather than the channel: the emotes this
  // account has collected, and the sets of the other channels it subscribes to.
  const mine = FCM.parseKickEmotePayload([
    { id: 668, slug: 'xqc', user: { username: 'xQc' }, emotes: [{ id: 4001, name: 'xqcL' }] },
    {
      id: 172839,
      slug: 'bwana',
      user: { username: 'Bwana' },
      emotes: [{ id: 5612606, name: 'bwanaChaos', subscribers_only: true }],
    },
    { id: 'Global', name: 'Global', emotes: [{ id: 1, name: 'emojiOne' }] },
    {
      id: 'Collectibles',
      name: 'Collectibles',
      emotes: [{ id: 5747848, channel_id: null, name: 'collectibles4HEad', subscribers_only: false }],
    },
  ], 'xqc');

  eq(mine.collectibles4HEad.source, 'Kick Collectibles', 'kick: collected emotes are their own set');
  eq(mine.collectibles4HEad.collectible, true, 'kick: and say so');
  eq(mine.collectibles4HEad.owner, undefined, 'kick: a collectible belongs to no channel');
  eq(mine.collectibles4HEad.channel, undefined, 'kick: so it is not this channel’s');
  eq(mine.collectibles4HEad.url, 'https://files.kick.com/emotes/5747848/fullsize',
    'kick: drawn from the same place as every other Kick emote');

  eq(mine.xqcL.channel, true, 'kick: the watched channel’s set is this channel’s');
  // Under its slug, which is what 7TV and the rest call the same channel — two
  // spellings of one channel would draw it twice in the picker.
  eq(mine.xqcL.owner, 'xqc', 'kick: named the way every other source names it');
  eq(mine.bwanaChaos.channel, undefined,
    'kick: a channel this viewer subscribes to elsewhere is not this channel');
  eq(mine.bwanaChaos.owner, 'Bwana', 'kick: it gets a section of its own instead');

  // Two channels can name an emote the same thing. The one on screen is the one
  // whose picture it should be, whichever order Kick listed the sets in.
  const clash = FCM.parseKickEmotePayload([
    {
      id: 172839,
      slug: 'bwana',
      user: { username: 'Bwana' },
      emotes: [{ id: 999, name: 'Pog' }],
    },
    { id: 668, slug: 'xqc', user: { username: 'xQc' }, emotes: [{ id: 4001, name: 'Pog' }] },
  ], 'xqc');
  eq(clash.Pog.owner, 'xqc', 'kick: a name in two sets is the watched channel’s (listed last, so also the old rule)');
  const clashFirst = FCM.parseKickEmotePayload([
    { id: 668, slug: 'xqc', user: { username: 'xQc' }, emotes: [{ id: 4001, name: 'Pog' }] },
    {
      id: 172839,
      slug: 'bwana',
      user: { username: 'Bwana' },
      emotes: [{ id: 999, name: 'Pog' }],
    },
  ], 'xqc');
  eq(clashFirst.Pog.owner, 'xqc', 'kick: whichever order they were listed in');

  // Which channel a set is, is its slug and only its slug. A set carrying a
  // channel's own id and no slug is the older shape, where the only channel it
  // can be about is the one that was asked for — and deciding that on the
  // username instead would strip "this channel" off the watched channel's own
  // set whenever Kick's slug is not simply a lowercase of the username, which
  // is what happens to every name with an underscore in it.
  const nameless = FCM.parseKickEmotePayload([
    { id: 668, user: { username: 'Foo_Bar' }, emotes: [{ id: 4001, name: 'oldShape' }] },
  ], 'foo-bar');
  eq(nameless.oldShape.channel, true, 'kick: a set with no slug is the channel that was asked for');
  eq(nameless.oldShape.owner, 'foo-bar', 'kick: under the name it was asked for');

  // Kick added Collectibles to this answer without warning and can add another
  // set the same way. One nobody here has heard of is offered, because it is in
  // this viewer's own answer — but it is not claimed for the channel on screen,
  // which would both mislabel it and let it be kept for the next viewer.
  const unknown = FCM.parseKickEmotePayload([
    { id: 'Rewards', name: 'Rewards', emotes: [{ id: 6000, name: 'someRewardEmote' }] },
  ], 'xqc');
  eq(unknown.someRewardEmote.channel, undefined, 'kick: an unknown set is not this channel’s');
  eq(unknown.someRewardEmote.owner, undefined, 'kick: and belongs to no channel');
  eq(unknown.someRewardEmote.source, 'Kick', 'kick: it is offered under a plain label');
  ok(!FCM.isSharedKickEmote(unknown.someRewardEmote),
    'kick: and is not kept for whoever opens this channel next');

  // A foreign set that names itself by slug alone is owned by the slug.
  const slugOnly = FCM.parseKickEmotePayload([
    { id: 172839, slug: 'bwana', emotes: [{ id: 999, name: 'slugOnly' }] },
  ], 'xqc');
  eq(slugOnly.slugOnly.owner, 'bwana', 'kick: a set with no user record is owned by its slug');
  eq(slugOnly.slugOnly.channel, undefined, 'kick: and is still not this channel');

  // Asked without naming a channel — which is what the feed does when it parses
  // a payload it was handed rather than one it went for — every channel set is
  // the only one it could be about.
  const unnamed = FCM.parseKickEmotePayload([
    { id: 668, slug: 'xqc', emotes: [{ id: 1, name: 'noWatched' }] },
  ]);
  eq(unnamed.noWatched.channel, true, 'kick: with no channel named, a channel set is that channel');

  // A name two sets both use. Everything a stranger is also shown ranks alike,
  // so the last of those listed still wins as it always did — but a set that is
  // only here because of who is signed in never takes one of their names.
  const globalLast = FCM.parseKickEmotePayload([
    { id: 668, slug: 'xqc', emotes: [{ id: 4001, name: 'KEKW' }] },
    { id: 'Global', name: 'Global', emotes: [{ id: 9, name: 'KEKW' }] },
  ], 'xqc');
  eq(globalLast.KEKW.source, 'Kick Global',
    'kick: a signed-out answer resolves a shared name the way it always did (global listed last)');
  const subLast = FCM.parseKickEmotePayload([
    { id: 'Global', name: 'Global', emotes: [{ id: 9, name: 'KEKW' }] },
    { id: 172839, slug: 'bwana', user: { username: 'Bwana' }, emotes: [{ id: 999, name: 'KEKW' }] },
    { id: 'Collectibles', name: 'Collectibles', emotes: [{ id: 5747848, name: 'KEKW' }] },
  ], 'xqc');
  eq(subLast.KEKW.source, 'Kick Global',
    'kick: and a global keeps its name against a set that is only this viewer’s');
  eq(subLast.KEKW.url, 'https://files.kick.com/emotes/9/fullsize',
    'kick: so the room and this viewer see the same picture');
  // Two sets that are both only this viewer's rank alike, so the last listed
  // wins as it always did. Pinned so the tie is a decision rather than an
  // accident of how Kick happens to order them.
  const bothMine = FCM.parseKickEmotePayload([
    { id: 'Collectibles', name: 'Collectibles', emotes: [{ id: 1, name: 'Tie' }] },
    { id: 172839, slug: 'bwana', user: { username: 'Bwana' }, emotes: [{ id: 2, name: 'Tie' }] },
  ], 'xqc');
  eq([bothMine.Tie.source, bothMine.Tie.owner], ['Kick Channel', 'Bwana'],
    'kick: between two sets that are only this viewer’s, the last listed wins');

  // A username Kick sends as something other than a string still has to come
  // out of here as one: the picker lowercases it to group by, and a number
  // there stops the picker opening at all.
  const odd = FCM.parseKickEmotePayload([
    { id: 172839, slug: 'bwana', user: { username: 12345 }, emotes: [{ id: 999, name: 'oddOwner' }] },
  ], 'xqc');
  eq(typeof odd.oddOwner.owner, 'string', 'kick: an owner is always a string');

  // And the count line only claims the channel when the channel is all there is.
  eq(FCM.kickEmoteCountLine({ a: { source: 'Kick Global' }, b: { source: 'Kick Emoji' } }),
    'Loaded 2 Kick emotes for this channel',
    'kick: a stranger’s list is all this channel’s');
  contains(FCM.kickEmoteCountLine(mine), 'and 2 of your own',
    'kick: a signed-in list says how much of it is not');


  // Non-numeric ids do not resolve on the CDN and must be skipped.
  const skipped = FCM.parseKickEmotePayload([{ id: 1, emotes: [{ id: 'abc', name: 'bogus' }] }]);
  eq(Object.keys(skipped).length, 0, 'kick: non-numeric emote ids are skipped');
  // Events about the stream rather than the chat.
  //
  // These arrive on the channel rather than the chatroom and match none of the
  // sub/gift shapes, so they fell through to the catch-all and put an internal
  // event name in the feed attributed to nobody: "Someone triggered
  // StreamerIsLive." Restarting a stream was enough to produce one.
  const kickEvent = (name) => 'App' + String.fromCharCode(92) + 'Events'
    + String.fromCharCode(92) + name;
  eq(FCM.formatKickEventSummary(kickEvent('StreamerIsLive'), { livestream: { id: 1 } }), '',
    'kick: the stream going live is not a chat event');
  eq(FCM.formatKickEventSummary(kickEvent('StopStreamBroadcast'), {}), '',
    'kick: nor is it ending');
  eq(FCM.formatKickEventSummary(kickEvent('PollDeleteEvent'), {}), '',
    'kick: nor a poll being taken down');

  // A single gift, said as one gift.
  eq(FCM.formatKickEventSummary(kickEvent('GiftedSubscriptionsEvent'),
    { gifter_username: 'Ann', gifted_usernames: ['Bob'] }),
  'Ann gifted 1 sub to Bob.', 'kick: one gifted sub is singular and names who got it');
  // Kick sends the count as a string often enough that a strict === lost both
  // the singular and the recipient.
  eq(FCM.formatKickEventSummary(kickEvent('GiftedSubscriptionsEvent'),
    { gifter_username: 'Ann', gifted_quantity: '1', receiver: 'Bob' }),
  'Ann gifted 1 sub to Bob.', 'kick: a quantity sent as text reads the same way');
  eq(FCM.formatKickEventSummary(kickEvent('GiftedSubscriptionsEvent'),
    { gifter_username: 'Ann', gifted_usernames: ['Bob', 'Cid'] }),
  'Ann gifted 2 subs.', 'kick: and more than one is still plural');

};

// Enough of a DOM for the row builders, which only set properties on the node
// they create. Reading back innerHTML is what the assertions check.
function stubDocument() {
  return {
    createElement: () => ({ dataset: {}, className: '', innerHTML: '', style: {} }),
  };
}

suites.kickextras = function () {
  const FCM = load(makeSandbox(), ...SHARED);

  // Kick hangs the message being answered off the reply's metadata.
  eq(
    FCM.kickReplyContext({
      metadata: {
        original_sender: { id: 7, username: 'Asker' },
        original_message: { id: 'm-1', content: 'what game is this' },
      },
    }),
    { name: 'Asker', text: 'what game is this', messageId: 'm-1' },
    'kick: reply context is read from the metadata'
  );
  eq(FCM.kickReplyContext({ content: 'hi' }), null,
    'kick: an ordinary message replies to nothing');
  eq(FCM.kickReplyContext(null), null, 'kick: a null payload is not a reply');
  // Kick has been known to send the sender without the message.
  eq(
    FCM.kickReplyContext({ metadata: { original_sender: { username: 'Asker' } } }),
    { name: 'Asker', text: '', messageId: '' },
    'kick: a reply whose original is missing still names who was answered'
  );

  // What was redeemed is worth more than "channel points".
  eq(
    FCM.formatKickEventSummary('App' + '\\' + 'Events' + '\\' + 'RewardRedeemedEvent', {
      username: 'Someone', reward_title: 'Feed the cat',
    }),
    'Someone redeemed Feed the cat.',
    'kick: a redemption names the reward'
  );
  eq(
    FCM.formatKickEventSummary('App' + '\\' + 'Events' + '\\' + 'ChannelPointsRedeemedEvent', {
      username: 'Someone',
    }),
    'Someone redeemed channel points.',
    'kick: a redemption that does not say falls back to what it can'
  );
};

// Channel point redemptions that carry no message are never sent over IRC, so
// the only copy in the tab is the one the site has already drawn. This reads it
// back, and everything about it is written to fail closed.
suites.nativeevents = function () {
  const sandbox = makeSandbox({ document: stubDocument() });
  const FCM = load(sandbox, ...SHARED, 'src/content/native-events.js');

  // A notice line, as the site lays one out: the reward's cost ends up on a
  // line of its own once innerText breaks the row up.
  const notice = (text, hasMessage) => ({
    innerText: text,
    querySelector: () => (hasMessage ? {} : null),
  });

  eq(
    FCM.readNativeRedemption(notice('JRBlaze redeemed Feed your hedgehog\n50')),
    { text: 'JRBlaze redeemed Feed your hedgehog (50 points).' },
    'nativeevents: a redemption is read back with its reward and its cost'
  );
  eq(
    FCM.readNativeRedemption(notice('JRBlaze redeemed Feed your hedgehog')),
    { text: 'JRBlaze redeemed Feed your hedgehog.' },
    'nativeevents: and without a cost when the site did not draw one'
  );

  // A reward that asks for a message arrives over IRC already. Reading it here
  // as well would put it in the feed twice.
  eq(
    FCM.readNativeRedemption(notice('Redeemed Highlight My Message\n100\nsomeone: hi', true)),
    null,
    'nativeevents: a redemption carrying a message is left to IRC'
  );

  // Everything else the site draws as a notice is a USERNOTICE, and is already
  // handled from the platform's own structured fields.
  eq(FCM.readNativeRedemption(notice('someone\nSubscribed at Tier 1')), null,
    'nativeevents: a sub notice is not a redemption');
  eq(FCM.readNativeRedemption(notice('someone\nWatch Streak reached!')), null,
    'nativeevents: a watch streak is not a redemption');
  eq(FCM.readNativeRedemption(notice('Streamer is raiding with 1200 viewers')), null,
    'nativeevents: a raid is not a redemption');
  eq(FCM.readNativeRedemption(notice('')), null, 'nativeevents: an empty notice says nothing');
  eq(FCM.readNativeRedemption(null), null, 'nativeevents: no element says nothing');
  eq(FCM.readNativeRedemption(notice(`a redeemed ${'x'.repeat(400)}`)), null,
    'nativeevents: a block of text far too long to be a notice is refused');

  // Kick sends its redemptions down the socket, so there is nothing to watch.
  const watcher = FCM.createNativeEventWatcher({ id: 'kick', messageList: () => ({}) }, () => {
    throw new Error('kick should not be scraped');
  });
  watcher.start();
  watcher.stop();
  ok(true, 'nativeevents: the watcher does nothing on Kick');
};

// An extension installed from a zip is never updated by Chrome, so it has to
// notice for itself. Getting the comparison wrong is how "1.10.4 is newer than
// 1.9.0" turns into an update that is never offered.
suites.updates = function () {
  const FCM = load(makeSandbox(), 'src/shared/namespace.js', 'src/shared/constants.js',
    'src/shared/util.js', 'src/background/updates.js');
  const cmp = FCM.compareVersions;

  ok(cmp('1.11.0', '1.10.4') > 0, 'updates: a new minor is newer');
  ok(cmp('1.10.4', '1.9.0') > 0, 'updates: ten is newer than nine, not older');
  ok(cmp('1.10.4', '1.10.4') === 0, 'updates: the version you are on is not an update');
  ok(cmp('1.10.3', '1.10.4') < 0, 'updates: an older release is not offered');
  ok(cmp('v1.11.0', '1.10.4') > 0, 'updates: a v prefix on the tag is ignored');
  ok(cmp('2.0.0', '1.99.99') > 0, 'updates: a major bump wins');
  ok(cmp('1.11', '1.11.0') === 0, 'updates: a missing patch counts as zero');
  ok(cmp('1.11.0-beta.1', '1.11.0') === 0,
    'updates: a pre-release of a version is that version for this purpose');
  ok(cmp('', '1.0.0') < 0, 'updates: nothing is not newer than something');

  ok(FCM.STORAGE_KEYS.update, 'updates: the check has somewhere to record itself');
  ok(FCM.GITHUB_RELEASES_URL.includes('JRBlaze'), 'updates: the releases page is this repo');

  // Where a version's notes are, worked out rather than fetched — so there is
  // something to link to whether or not a check has ever reached GitHub, and on
  // the builds the browser updates by itself, which never check at all.
  const notes = FCM.releaseNotesUrl;
  eq(notes('1.22.0'), 'https://github.com/JRBlaze/FriendlyChatExtension/releases/tag/v1.22.0',
    'updates: a version points at the release published under its tag');
  eq(notes('v1.22.0'), 'https://github.com/JRBlaze/FriendlyChatExtension/releases/tag/v1.22.0',
    'updates: a v on the front is not a second one in the tag');
  eq(notes('1.22.0-beta.1'), 'https://github.com/JRBlaze/FriendlyChatExtension/releases/tag/v1.22.0-beta.1',
    'updates: a pre-release is its own tag, unlike when versions are compared');
  // This ends up in an address the browser is asked to open, so anything that is
  // not a version goes to the releases page rather than into a URL.
  eq(notes(''), FCM.GITHUB_RELEASES_URL, 'updates: no version falls back to the releases page');
  eq(notes('../../evil'), FCM.GITHUB_RELEASES_URL, 'updates: and so does anything that is not one');
  eq(notes('1.0.0 onerror=alert(1)'), FCM.GITHUB_RELEASES_URL, 'updates: including one with something after it');
  eq(notes(null), FCM.GITHUB_RELEASES_URL, 'updates: and nothing at all');

  // Which of the two a surface should put in front of somebody: what GitHub
  // actually published, when that is what it is, and the worked-out page when
  // it is anything else.
  const page = FCM.releasePageUrl;
  const real = 'https://github.com/JRBlaze/FriendlyChatExtension/releases/tag/v1.22.0';
  eq(page(real, '1.22.0'), real, "updates: a stored release address is this repo's, so it is used");
  eq(page('https://github.com/JRBlaze/FriendlyChatExtension/releases/download/v1.22.0/x.zip', '1.22.0'),
    'https://github.com/JRBlaze/FriendlyChatExtension/releases/download/v1.22.0/x.zip',
    'updates: including the file the release carries');
  eq(page(FCM.GITHUB_RELEASES_URL, '1.22.0'), real,
    'updates: but the generic latest address is not one version’s notes, so the version wins');
  eq(page('https://evil.example/releases/tag/v1.22.0', '1.22.0'), real,
    'updates: and nothing from anywhere else is used at all');
  eq(page('javascript:alert(1)', '1.22.0'), real, 'updates: nor anything that is not a web address');
  eq(page('https://github.com/JRBlaze/FriendlyChatExtension-evil/releases/tag/v1', '1.22.0'), real,
    'updates: nor a repo whose name merely starts the same way');
  // Matched as an address rather than as text. These start with every character
  // the check is looking for and are resolved away to somewhere else before the
  // browser goes anywhere, so a check done on the string would pass them.
  eq(page('https://github.com/JRBlaze/FriendlyChatExtension/releases/../../elsewhere', '1.22.0'), real,
    'updates: nor a path that climbs back out of the releases it names');
  eq(page('https://github.com/JRBlaze/FriendlyChatExtension/releases/%2e%2e/%2e%2e/elsewhere', '1.22.0'), real,
    'updates: nor one that spells the climb in escapes');
  eq(page('', ''), FCM.GITHUB_RELEASES_URL, 'updates: with neither, the releases page');
};

// ── The extension's own pages ─────────────────────────────────────────────────
//
// The popup and the options page are ordinary scripts over their own markup.
// There is no DOM here to load that markup into, so each page is stood up from
// its own HTML instead: every element with an id becomes a small stand-in with
// as much of an element as the page scripts use — classes, text, a value, a
// `hidden` flag, children, and listeners a test can fire and wait on. An id the
// markup does not have is null, as it would be in the page, so a script that
// reaches for an element nobody added fails here rather than in a browser.
function stubElement(tag, attrs = {}) {
  const classes = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
  const listeners = {};
  const el = {
    tagName: String(tag).toUpperCase(),
    id: attrs.id || '',
    hidden: !!attrs.hidden,
    textContent: attrs.text || '',
    innerHTML: '',
    value: '',
    checked: false,
    disabled: false,
    title: '',
    placeholder: '',
    href: '',
    download: '',
    onclick: null,
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    classList: {
      add: (c) => { classes.add(c); },
      remove: (c) => { classes.delete(c); },
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    appendChild(child) {
      if (child.parentNode) child.remove();
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    replaceChildren(...kids) {
      el.children.slice().forEach((c) => c.remove());
      kids.forEach((k) => el.appendChild(k));
    },
    remove() {
      const parent = el.parentNode;
      if (!parent) return;
      parent.children = parent.children.filter((c) => c !== el);
      el.parentNode = null;
    },
    // Every listener, and onclick for a click, with whatever they start awaited.
    fire(type) {
      const event = { type, target: el, preventDefault() {} };
      const results = (listeners[type] || []).map((fn) => fn(event));
      if (type === 'click' && typeof el.onclick === 'function') results.push(el.onclick(event));
      return Promise.all(results);
    },
    click() { return el.fire('click'); },
  };
  return el;
}

function pageStub(rel) {
  const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const byId = new Map();
  const tag = /<([a-z][\w-]*)\b([^>]*)>/gi;
  let m;
  while ((m = tag.exec(html))) {
    const id = /\sid="([^"]+)"/.exec(m[2]);
    if (!id) continue;
    const cls = /\sclass="([^"]*)"/.exec(m[2]);
    // `hidden` as an attribute of its own, not as a word in some other value.
    const bare = m[2].replace(/"[^"]*"/g, '""');
    // The text up to the element's own closing tag, which is enough for the
    // leaf elements a page script reads or writes.
    const close = html.indexOf(`</${m[1]}>`, tag.lastIndex);
    const text = close < 0 ? '' : html.slice(tag.lastIndex, close)
      .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    byId.set(id[1], stubElement(m[1], {
      id: id[1], class: cls ? cls[1] : '', hidden: /\shidden(?=[\s=]|$)/.test(bare), text,
    }));
  }
  const document = {
    body: stubElement('body'),
    getElementById: (id) => byId.get(id) || null,
    createElement: (name) => stubElement(name),
  };
  return { html, document, $: (id) => byId.get(id) || null };
}

// A refusal nobody handled only ever shows up as a warning, and in the popup
// that warning is the symptom of the bug. Collected while a suite runs, so it
// can be asserted to be absent.
async function collectingUnhandled(run) {
  const unhandled = [];
  const onUnhandled = (reason) => { unhandled.push(String(reason && reason.message ? reason.message : reason)); };
  process.on('unhandledRejection', onUnhandled);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  return unhandled;
}

// The popup's update card, in each browser. Chrome's package is a zip that is
// unpacked and dropped on the extensions page; Firefox's is a signed add-on that
// installs itself when it is opened. The card has to describe the right one,
// and a tab the browser refuses to open must leave the popup where it is rather
// than close it as though the button had worked.
suites.popup = function () {
  const release = 'https://github.com/JRBlaze/FriendlyChatExtension/releases';
  const status = (extra) => ({
    available: true, version: '9.9.9', installed: '1.2.3', notes: '', checkedAt: 1,
    url: `${release}/tag/v9.9.9`,
    downloadUrl: `${release}/download/v9.9.9/FriendlyChatExtension-v9.9.9.zip`,
    ...extra,
  });

  // The host permissions the popup is checked against: the Firefox package's,
  // since only Firefox ever asks.
  const pack = require(path.join(ROOT, 'tools', 'pack.js'));
  const { patternCovers } = require('./background.js');
  const HOSTS = JSON.parse(pack.manifestBytes(ROOT, 'firefox').toString('utf8')).host_permissions;

  // The real popup.js, over popup.html's own elements, with the extension API
  // answering as the named browser does. `create` decides what tabs.create
  // gives back; `tab` is the tab the popup was opened over; `grants` lists the
  // origins permissions.contains says are granted (every one, if not given);
  // `answer` is what the person says to Firefox's prompt, 'allow' or 'deny'.
  //
  // permissions.request keeps Firefox's rule: asked from anywhere but inside a
  // click still being handled, it is refused without anyone being asked. So a
  // test clicks through `press`, which is a click the way a person makes one,
  // and a handler that waited on anything before asking finds its click over.
  //
  // `updateUrl` puts an update_url in the manifest the popup reads, as a signed
  // Firefox release has; every message the popup sends is noted in `sent`, by
  // its cmd, and 'updateCheck' is answered with `update` as a check that got
  // through. `self` is what management.getSelf answers — 'reject' for a
  // refusal, nothing at all for a browser with no management API — and every
  // time it is asked is noted in `selfAsked`.
  function openPopup({ browser = 'chrome', update = status(), create, tab, grants, answer = 'allow', updateUrl, self } = {}) {
    const page = pageStub('src/popup/popup.html');
    const created = [];
    const checks = [];
    const requests = [];
    const sent = [];
    const selfAsked = [];
    const granted = Array.isArray(grants) ? grants.slice() : null;
    let handlingClick = false;
    const win = { closed: 0, close() { win.closed++; } };
    const origin = browser === 'firefox' ? 'moz-extension://popup' : 'chrome-extension://popup';
    const area = { get: async () => ({}), set: async () => {} };
    const sandbox = makeSandbox({
      document: page.document,
      window: win,
      chrome: {
        runtime: {
          lastError: null,
          getURL: (p = '') => `${origin}/${p}`,
          getManifest: () => ({
            version: '1.2.3',
            host_permissions: HOSTS.slice(),
            ...(updateUrl ? { browser_specific_settings: { gecko: { id: pack.GECKO_ID, update_url: updateUrl } } } : {}),
          }),
          openOptionsPage() {},
          sendMessage: (msg, reply) => {
            sent.push(msg.cmd);
            if (!reply) return;
            if (msg.cmd === 'updateStatus') reply(update);
            else if (msg.cmd === 'updateCheck') reply({ ...update, checked: true });
            else reply(null);
          },
        },
        tabs: {
          query: async () => (tab ? [tab] : []),
          create: (info) => {
            created.push(info.url);
            return create ? create(info) : Promise.resolve({ id: 7 });
          },
        },
        ...(self === undefined ? {} : {
          management: {
            getSelf: () => {
              selfAsked.push(true);
              return self === 'reject' ? Promise.reject(new Error('management is not available')) : Promise.resolve(self);
            },
          },
        }),
        permissions: {
          contains: async ({ origins = [] } = {}) => {
            checks.push(origins);
            return granted === null || origins.every((o) => granted.some((g) => patternCovers(g, o)));
          },
          request: ({ origins = [] } = {}) => {
            requests.push({ origins, duringClick: handlingClick });
            if (!handlingClick) {
              return Promise.reject(new Error('permissions.request may only be called from a user input handler'));
            }
            if (answer !== 'allow') return Promise.resolve(false);
            origins.forEach((o) => { if (granted && !granted.includes(o)) granted.push(o); });
            return Promise.resolve(true);
          },
        },
        storage: { sync: area, local: area },
      },
    });
    const FCM = load(sandbox, 'src/shared/namespace.js', 'src/shared/constants.js',
      'src/shared/util.js', 'src/popup/popup.js');
    const press = (id) => {
      handlingClick = true;
      try { return page.$(id).click(); } finally { handlingClick = false; }
    };
    return { FCM, $: page.$, created, win, checks, requests, press, sent, selfAsked };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  return (async () => {
    const unhandled = await collectingUnhandled(async () => {
      // ── Chrome ──
      {
        const p = openPopup();
        await settle();
        eq(p.FCM.BROWSER, 'chrome', "popup: served from chrome-extension:, the popup is Chrome's");
        ok(!p.$('update').classList.contains('hidden'), 'popup: an update shows the card');
        eq(p.$('update-get').textContent, 'Download the zip', 'popup: Chrome is offered the zip');
        ok(!p.$('update-install').classList.contains('hidden'),
          'popup: with the button for the extensions page beside it');
        contains(p.$('update-how').textContent, 'Drop the unzipped folder onto the extensions page',
          'popup: and the steps for loading it unpacked under both');
        await p.$('update-install').click();
        eq(p.created, ['chrome://extensions'], 'popup: that button opens chrome://extensions');
      }
      {
        const p = openPopup({ update: status({ downloadUrl: '' }) });
        await settle();
        eq(p.$('update-get').textContent, 'Open the release', 'popup: a release without the file offers its page');
        await p.$('update-get').click();
        eq(p.created, [status().url], 'popup: and opens that');
      }

      // ── What changed, beside the offer to download it ──
      //
      // The card's note is the release's title and its button fetches a file,
      // so until this there was no way to read what was in one without first
      // installing it.
      {
        const p = openPopup();
        await settle();
        eq(p.$('update-whats-new').href, status().url,
          'popup: the card names the notes in its href, so a middle-click goes there too');
        await p.$('update-whats-new').click();
        eq(p.created, [status().url], 'popup: the card links the notes for the release being offered');
      }
      {
        // A release with no file for this browser is already offered as its
        // page by the button, and two controls opening the same page is one of
        // them saying nothing.
        const p = openPopup({ update: status({ downloadUrl: '' }) });
        await settle();
        eq(p.$('update-get').textContent, 'Open the release', 'popup: (that button is the page itself)');
        ok(p.$('update-whats-new').hidden,
          'popup: so the notes link stands down rather than repeating it');
      }
      {
        // A check that has never reached GitHub stores no release address, only
        // the generic "latest" one — and a link offering one version's notes
        // must not quietly land on whatever is newest. The version is enough to
        // work out where its own notes are.
        const p = openPopup({ update: status({ url: `${release}/latest` }) });
        await settle();
        await p.$('update-whats-new').click();
        eq(p.created, [`${release}/tag/v9.9.9`], 'popup: and falls back to the tag that version is published under');
      }
      {
        // What the check stored came back from GitHub and goes straight into
        // tabs.create. Both surfaces check what it is rather than assume, and
        // an address that is not this repo's releases falls back to the one
        // that is worked out here.
        const p = openPopup({
          update: status({ url: 'https://evil.example/x', downloadUrl: 'javascript:alert(1)' }),
        });
        await settle();
        await p.$('update-whats-new').click();
        await p.$('update-get').click();
        eq(p.created, [`${release}/tag/v9.9.9`, `${release}/tag/v9.9.9`],
          "popup: a stored address that is not this repo's releases is not opened");
      }
      {
        // The version in the footer is about the build running, not the one on
        // offer, so it answers "what changed in the update I just got" — and it
        // is labelled by its number, so it cannot be mistaken for the card's
        // link to a different release.
        const p = openPopup({ update: { available: false, installed: '1.2.3', installedUrl: `${release}/tag/v1.2.3` } });
        await settle();
        ok(p.$('update').classList.contains('hidden'), 'popup: with nothing newer there is no card');
        eq(p.$('version').textContent, 'v1.2.3', 'popup: the footer still shows the version it always did');
        await p.$('version').click();
        eq(p.created, [`${release}/tag/v1.2.3`], 'popup: and it links what is in that version');
      }
      {
        // A version newer than anything published was built here, not installed
        // from a release, so its tag is a 404. The background works that out —
        // only it knows what the last check found — and the footer follows.
        const p = openPopup({ update: { available: false, installed: '9.9.9', installedUrl: `${release}/latest` } });
        await settle();
        await p.$('version').click();
        eq(p.created, [`${release}/latest`],
          'popup: a version with no release of its own goes to the releases page, not a 404');
      }
      {
        // A background that answers nothing at all leaves the version pointing
        // where the popup worked out for itself, rather than nowhere.
        const p = openPopup({ update: null });
        await settle();
        eq(p.$('version').href, `${release}/tag/v1.2.3`,
          'popup: with no answer from the background the version still links its own notes');
        await p.$('version').click();
        eq(p.created, [`${release}/tag/v1.2.3`], 'popup: and opens them');
      }
      {
        // Pressing "Check for updates" is the likeliest way to discover the
        // running version was never published, so the answer has to reach the
        // version as well as the card.
        const p = openPopup({ update: { available: false, installed: '9.9.9', installedUrl: `${release}/latest` } });
        await settle();
        await p.$('check-updates').click();
        await settle();
        eq(p.$('version').href, `${release}/latest`,
          'popup: a check re-points the version as well as redrawing the card');
      }

      // ── Closing only once the tab is there ──
      {
        let open = null;
        const p = openPopup({ create: () => new Promise((resolve) => { open = resolve; }) });
        await settle();
        await p.$('update-get').click();
        eq(p.created, [status().downloadUrl], 'popup: Download opens the file the release carries');
        await settle();
        eq(p.win.closed, 0, 'popup: and the popup stays open while the tab is still being made');
        open({ id: 9 });
        await settle();
        eq(p.win.closed, 1, 'popup: then closes, so the new tab is not left behind it');
      }
      {
        const p = openPopup({ create: () => Promise.reject(new Error('Illegal URL: about:addons')) });
        await settle();
        await p.$('update-get').click();
        await settle();
        eq(p.win.closed, 0,
          'popup: a tab refused afterwards, the way Firefox refuses one, leaves the popup open');
      }
      {
        const p = openPopup({ create: () => { throw new Error('Cannot open that page'); } });
        await settle();
        let threw = null;
        try { await p.$('update-install').click(); } catch (e) { threw = e.message; }
        await settle();
        eq([threw, p.win.closed], [null, 0], 'popup: and one refused on the spot neither throws nor closes it');
      }
      {
        const p = openPopup({ create: () => undefined });
        await settle();
        await p.$('update-get').click();
        await settle();
        eq(p.win.closed, 1, 'popup: an API that answers with nothing at all still closes it');
      }

      // ── Firefox ──
      {
        const xpi = `${release}/download/v9.9.9/FriendlyChatExtension-v9.9.9-firefox.xpi`;
        const p = openPopup({ browser: 'firefox', update: status({ downloadUrl: xpi }) });
        await settle();
        eq(p.FCM.BROWSER, 'firefox', "popup: served from moz-extension:, the popup is Firefox's");
        eq(p.$('update-get').textContent, 'Download the add-on', 'popup: Firefox is offered the add-on, not a zip');
        ok(p.$('update-install').classList.contains('hidden'),
          'popup: with no extensions-page button, Firefox having no such page to open');
        eq(p.$('update-how').textContent,
          'Open the downloaded file in Firefox to install the update over this one.',
          'popup: and the one step there is, in place of the load-unpacked ones');
        await p.$('update-install').click();
        eq(p.created, [], 'popup: the hidden button opens nothing even if it is reached');
        await p.$('update-get').click();
        eq(p.created, [xpi], 'popup: while Download opens the add-on');
      }
      {
        const p = openPopup({ browser: 'firefox', update: status({ downloadUrl: '' }) });
        await settle();
        eq(p.$('update-get').textContent, 'Open the release',
          'popup: and a release without the add-on offers its page on Firefox too');
      }

      // ── Kept up to date by the browser ──
      //
      // A build whose manifest names an update_url is updated by Firefox, so
      // the popup offers neither a check nor the card, asks the background
      // nothing about either, and says in the check's place that Firefox does
      // it. Every other build — Chrome's, and a Firefox package without an
      // update_url — keeps the check exactly as it was.
      {
        const p = openPopup();
        await settle();
        ok(!p.$('check-updates').classList.contains('hidden'), 'popup: Chrome offers "Check for updates"');
        ok(p.$('updated-by-browser').classList.contains('hidden'), 'popup: and not the line about Firefox updating it');
        await p.$('check-updates').click();
        eq(p.sent.filter((cmd) => /^update/.test(cmd)), ['updateStatus', 'updateCheck'],
          'popup: Chrome asks what the last check found as it opens, and checks when the link is pressed');
        eq(p.$('check-updates').textContent, 'Update ready', 'popup: with the link saying what the check found');
      }
      {
        const xpi = `${release}/download/v9.9.9/FriendlyChatExtension-v9.9.9-firefox.xpi`;
        const p = openPopup({ browser: 'firefox', update: status({ downloadUrl: xpi }) });
        await settle();
        ok(!p.$('check-updates').classList.contains('hidden') && p.$('updated-by-browser').classList.contains('hidden'),
          'popup: a Firefox package without an update_url keeps "Check for updates", with no line in its place');
        ok(!p.$('update').classList.contains('hidden'), 'popup: and still shows the update card');
        await p.$('check-updates').click();
        eq(p.sent.filter((cmd) => /^update/.test(cmd)), ['updateStatus', 'updateCheck'],
          'popup: asking the background the same two things Chrome does');
      }
      {
        const xpi = `${release}/download/v9.9.9/FriendlyChatExtension-v9.9.9-firefox.xpi`;
        const p = openPopup({ browser: 'firefox', updateUrl: pack.UPDATE_URL, update: status({ downloadUrl: xpi }) });
        await settle();
        ok(p.$('check-updates').classList.contains('hidden'), 'popup: a build Firefox updates by itself offers no "Check for updates"');
        ok(!p.$('updated-by-browser').classList.contains('hidden'), 'popup: and shows a line in its place');
        eq(p.$('updated-by-browser').textContent, 'Kept up to date by Firefox', 'popup: saying that Firefox keeps it up to date');
        ok(p.$('update').classList.contains('hidden'), 'popup: with no update card, even with a background that would report one');
        // Which leaves the version in the footer as the only place this build
        // can say what an update contained — and it is the build where nobody
        // is ever asked before one arrives. It needs no check for it: this
        // build was installed from a release, so its tag is there to be read.
        await p.$('version').click();
        eq(p.created, [`${release}/tag/v1.2.3`],
          'popup: so the version links what changed, on the build that updates itself');
        p.created.length = 0;
        await p.$('check-updates').click();
        await p.$('update-get').click();
        await settle();
        eq(p.sent.filter((cmd) => /^update/.test(cmd)), [],
          'popup: asking the background nothing about updates, even when the hidden link is reached');
        eq([p.created, p.$('check-updates').textContent], [[], 'Check for updates'],
          'popup: and opening no download and no release');
      }
      // Firefox updates a signed install by itself, but not an add-on loaded
      // temporarily from about:debugging, though that names the same update_url:
      // the unsigned package is the very file Mozilla signs. The line says which.
      for (const [what, self, text] of [
        ['a permanent install', { installType: 'normal' }, 'Kept up to date by Firefox'],
        ['an add-on loaded temporarily from about:debugging', { installType: 'development' }, 'Loaded temporarily, so Firefox does not update it'],
        ['a browser that will not say how it was installed', 'reject', 'Kept up to date by Firefox'],
      ]) {
        const p = openPopup({ browser: 'firefox', updateUrl: pack.UPDATE_URL, self });
        await settle();
        eq([p.$('check-updates').classList.contains('hidden'), p.$('updated-by-browser').classList.contains('hidden'),
          p.$('updated-by-browser').textContent, p.selfAsked.length], [true, false, text, 1],
        `popup: on ${what}, a build Firefox updates says "${text}"`);
        eq(p.sent.filter((cmd) => /^update/.test(cmd)), [], `popup: and asks the background nothing about updates (${what})`);
      }
      {
        const p = openPopup({ self: { installType: 'development' } });
        await settle();
        eq([p.selfAsked.length, p.$('updated-by-browser').classList.contains('hidden'), p.$('check-updates').classList.contains('hidden')],
          [0, true, false], 'popup: while Chrome, which is not updated by the browser, never asks how it was installed');
      }

      // ── Site access ──
      //
      // Firefox can be keeping the add-on off any site it asks for, and says
      // nothing about it; the popup is one of the two places that can ask for
      // it back. Chrome shows none of this and asks the browser nothing.
      const TWITCH = '*://*.twitch.tv/*';
      const KICK = '*://*.kick.com/*';
      const SEVEN = 'https://7tv.io/*';
      const FFZ = 'https://api.frankerfacez.com/*';
      const allBut = (...gone) => HOSTS.filter((o) => !gone.includes(o));
      const elsewhere = { id: 3, url: 'https://example.org/' };
      // A tab on a site the add-on is kept off, whose address Firefox leaves out.
      const unseen = { id: 3 };
      {
        const p = openPopup({ grants: [], tab: elsewhere });
        await settle();
        ok(p.$('access').classList.contains('hidden'), 'popup: Chrome never shows the site-access card, even with nothing granted');
        await p.press('access-allow');
        await settle();
        eq([p.checks.length, p.requests.length], [0, 0],
          'popup: and never asks the browser about site access, even when the button is reached');
        ok(p.$('access-reload').classList.contains('hidden'), 'popup: nor ever says an open tab needs reloading');
        eq(p.$('context').textContent, 'Not a Twitch or Kick page',
          'popup: a page that is not Twitch or Kick is called that on Chrome, as it always was');
      }
      {
        const p = openPopup({ browser: 'firefox', tab: elsewhere });
        await settle();
        ok(p.$('access').classList.contains('hidden'), 'popup: Firefox with every site allowed shows no card');
        eq(p.checks, HOSTS.map((o) => [o]), 'popup: having asked about every site the manifest lists, one at a time');
        eq(p.$('context').textContent, 'Not a Twitch or Kick page',
          'popup: and a page that is not Twitch or Kick is still called that');
      }
      {
        const p = openPopup({ browser: 'firefox', grants: allBut(KICK, SEVEN), tab: unseen });
        await settle();
        ok(!p.$('access').classList.contains('hidden'), 'popup: Firefox keeping the add-on off a site shows the card');
        eq(p.$('access-note').textContent,
          'Firefox is not letting Friendly Chat use: kick.com, 7tv.io. The overlay cannot appear on a site it is not allowed on.',
          'popup: naming everything it is kept off, by host, and that without its site the overlay cannot appear');
        eq(p.$('access-allow').textContent, 'Allow access', 'popup: with a button to allow them');
        eq(p.$('context').textContent, 'Site access needed',
          'popup: and a tab whose address Firefox withholds is not called "not a Twitch or Kick page", which it may well be');
        ok(p.$('idle').classList.contains('hidden'),
          'popup: nor promised an overlay on the next channel opened, which would not appear');
        ok(p.$('access-reload').classList.contains('hidden'), 'popup: with nothing yet said about reloading tabs');

        const clicked = p.press('access-allow');
        eq(p.requests.map((r) => [r.origins, r.duringClick]), [[[KICK, SEVEN], true]],
          'popup: Allow access asks Firefox for exactly those, while the click is still being handled');
        await clicked;
        await settle();
        ok(p.$('access').classList.contains('hidden'), 'popup: once Firefox allows them, the card goes');
        ok(!p.$('access-reload').classList.contains('hidden'),
          'popup: and, a site being among them, the popup says tabs already open need reloading');
        eq(p.$('access-reload').textContent,
          'Allowed. Twitch or Kick tabs that were already open need reloading before the panel appears in them.',
          'popup: since Firefox puts no panel into a page loaded before the site was allowed');
        eq(p.$('context').textContent, 'Not a Twitch or Kick page',
          'popup: and the tab is described again, from what the popup can see now');
        ok(!p.$('idle').classList.contains('hidden'), 'popup: with the line about opening a channel back');
        eq(p.win.closed, 0, 'popup: and the popup left open');
      }
      {
        const p = openPopup({ browser: 'firefox', grants: allBut(SEVEN, FFZ), tab: elsewhere });
        await settle();
        eq(p.$('access-note').textContent,
          'Firefox is not letting Friendly Chat use: 7tv.io, api.frankerfacez.com. Emotes, history or sign-in that depend on them will be missing.',
          'popup: a service the add-on is kept off is named as well, with what goes missing without it');
        eq(p.$('context').textContent, 'Not a Twitch or Kick page',
          'popup: while a page that really is not Twitch or Kick, with both sites allowed, is still called that');
        ok(!p.$('idle').classList.contains('hidden'), 'popup: over the usual line about opening a channel');
        await p.press('access-allow');
        await settle();
        eq([p.requests.map((r) => r.origins), p.$('access').classList.contains('hidden')], [[[SEVEN, FFZ]], true],
          'popup: services alone, once allowed, take the card away too');
        ok(p.$('access-reload').classList.contains('hidden'),
          'popup: without a word about reloading tabs, since where the panel appears has not changed');
      }
      {
        // As Firefox's extensions menu leaves Twitch after "Only when clicked"
        // and then "Always allow on www.twitch.tv": the overlay is on its
        // channel pages, so the popup must not say it cannot be.
        const p = openPopup({ browser: 'firefox', grants: [...allBut(TWITCH), '*://www.twitch.tv/*'], tab: elsewhere });
        await settle();
        ok(p.$('access').classList.contains('hidden'),
          'popup: Twitch allowed only where its channel pages are shows no card saying the overlay cannot appear there');
        eq([p.$('context').textContent, p.$('idle').classList.contains('hidden')], ['Not a Twitch or Kick page', false],
          'popup: nor "Site access needed" in place of the page it is on');
      }
      {
        const p = openPopup({ browser: 'firefox', grants: allBut(KICK), tab: unseen, answer: 'deny' });
        await settle();
        await p.press('access-allow');
        await settle();
        ok(!p.$('access').classList.contains('hidden'), 'popup: told no, the card stays');
        // Every host once a check, and kick.com's channel pages as well, since
        // the whole site is not allowed.
        eq([p.$('context').textContent, p.checks.length], ['Site access needed', (HOSTS.length + 1) * 2],
          'popup: having checked again, and found the site still missing');
        ok(p.$('access-reload').classList.contains('hidden'), 'popup: and says nothing about reloading tabs');
      }
      {
        const p = openPopup({ browser: 'firefox', grants: allBut(KICK), tab: unseen });
        await settle();
        // A click already over when the request is made — which is exactly what
        // an await in front of the request would have made of a real one.
        await p.$('access-allow').click();
        await settle();
        eq(p.requests.map((r) => r.duringClick), [false], 'popup: a request made after the click is over');
        ok(!p.$('access').classList.contains('hidden'),
          'popup: which Firefox refuses without asking, leaves the card where it was');
        ok(p.$('access-reload').classList.contains('hidden'), 'popup: and a refused request says nothing about reloading tabs');
      }
      {
        const src = fs.readFileSync(path.join(ROOT, 'src/popup/popup.js'), 'utf8').replace(/\r\n/g, '\n');
        const handler = /\$\('access-allow'\)\.addEventListener\('click', (async )?\(\) => \{\n([^\n]*)/.exec(src);
        ok(handler && !handler[1], 'popup: the Allow access handler is not an async function');
        ok(handler && handler[2].trim().startsWith('chrome.permissions.request({ origins: missingAccess })'),
          'popup: and its first statement is the request itself, with nothing awaited in front of it');
      }
    });
    eq(unhandled, [], 'popup: no refused tab or refused request is left as an unhandled rejection');
  })();
};

// The options page's backup section, in each browser: what it says about an
// extension's storage going, and whether Export reaches the browser as a
// download at all.
suites.options = function () {
  const SETTINGS_KEY = load(makeSandbox(), 'src/shared/namespace.js', 'src/shared/constants.js')
    .STORAGE_KEYS.settings;
  const pack = require(path.join(ROOT, 'tools', 'pack.js'));
  const { patternCovers } = require('./background.js');
  const HOSTS = JSON.parse(pack.manifestBytes(ROOT, 'firefox').toString('utf8')).host_permissions;

  // `settings` is what storage already holds when the page opens. `grants`
  // lists the origins permissions.contains says are granted (every one, if not
  // given), and `answer` is what the person says to Firefox's prompt. Requests
  // keep Firefox's rule, as in the popup suite: only one made inside a click
  // still being handled is put to anyone, and `press` is such a click.
  // `revoke` and `allow` change a grant the way about:addons does — the grant
  // first, then the event Firefox fires about it.
  function openOptions({ browser = 'chrome', settings, grants, answer = 'allow' } = {}) {
    const page = pageStub('src/options/options.html');
    const checks = [];
    const requests = [];
    const granted = Array.isArray(grants) ? grants.slice() : null;
    const permissionListeners = { added: [], removed: [] };
    let handlingClick = false;
    const clicks = [];
    const make = page.document.createElement;
    page.document.createElement = (name) => {
      const el = make(name);
      // What a download needs at the moment of the click: an address, a file
      // name, and — the part a detached link lacks — a place in the page.
      if (String(name).toLowerCase() === 'a') {
        el.click = () => {
          clicks.push({ href: el.href, download: el.download, inPage: el.parentNode === page.document.body });
        };
      }
      return el;
    };
    const store = { local: {}, sync: {} };
    if (settings) store.local[SETTINGS_KEY] = { ...settings, savedAt: 1 };
    const area = (name) => ({
      get: async (key) => (key in store[name] ? { [key]: store[name][key] } : {}),
      set: async (obj) => { Object.assign(store[name], obj); },
      remove: async (key) => { delete store[name][key]; },
    });
    class PageURL extends URL {
      static createObjectURL() { return 'blob:options/backup'; }
      static revokeObjectURL() {}
    }
    const sandbox = makeSandbox({
      document: page.document,
      window: { confirm: () => true },
      URL: PageURL,
      Blob: class { constructor(parts, init) { this.parts = parts; this.type = init && init.type; } },
      // The export frees its address ten seconds later; nothing here should
      // hold the run open waiting for that.
      setTimeout: () => 0,
      clearTimeout: () => {},
      chrome: {
        runtime: {
          getURL: (p = '') => `${browser === 'firefox' ? 'moz-extension' : 'chrome-extension'}://options/${p}`,
          getManifest: () => ({ version: '1.2.3', host_permissions: HOSTS.slice() }),
        },
        storage: { local: area('local'), sync: area('sync'), onChanged: { addListener() {} } },
        permissions: {
          contains: async ({ origins = [] } = {}) => {
            checks.push(origins);
            return granted === null || origins.every((o) => granted.some((g) => patternCovers(g, o)));
          },
          request: ({ origins = [] } = {}) => {
            requests.push({ origins, duringClick: handlingClick });
            if (!handlingClick) {
              return Promise.reject(new Error('permissions.request may only be called from a user input handler'));
            }
            if (answer !== 'allow') return Promise.resolve(false);
            origins.forEach((o) => { if (granted && !granted.includes(o)) granted.push(o); });
            return Promise.resolve(true);
          },
          onAdded: { addListener: (fn) => { permissionListeners.added.push(fn); } },
          onRemoved: { addListener: (fn) => { permissionListeners.removed.push(fn); } },
        },
      },
    });
    const FCM = load(sandbox, 'src/shared/namespace.js', 'src/shared/constants.js',
      'src/shared/youtube.js', 'src/shared/youtube-links.js',
      'src/shared/util.js', 'src/options/options.js');
    const press = (id) => {
      handlingClick = true;
      try { return page.$(id).click(); } finally { handlingClick = false; }
    };
    const revoke = (origin) => {
      granted.splice(granted.indexOf(origin), 1);
      permissionListeners.removed.forEach((fn) => fn({ origins: [origin] }));
    };
    const allow = (origin) => {
      granted.push(origin);
      permissionListeners.added.forEach((fn) => fn({ origins: [origin] }));
    };
    return {
      FCM, $: page.$, body: page.document.body, clicks, html: page.html, store,
      checks, requests, press, revoke, allow,
    };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  return (async () => {
    const unhandled = await collectingUnhandled(async () => {
      // ── What it says ──
      {
        const onChrome = openOptions();
        const onFirefox = openOptions({ browser: 'firefox' });
        await settle();
        const section = (/<h2>Backup<\/h2>([\s\S]*?)<\/section>/.exec(onChrome.html) || [])[1] || '';
        ok(section, 'options: the backup section is where it was');
        missing(section, 'Chrome', 'options: it names no browser in what it tells everyone');
        contains(section.replace(/\s+/g, ' '),
          "your browser deletes an extension's storage if it is removed and loaded again",
          'options: only that the browser deletes storage with an extension, which is true of both');
        eq(onChrome.$('showRecentEmotes').checked, true, 'options: recent emotes are enabled by default');
        eq(onChrome.FCM.BROWSER, 'chrome', "options: served from chrome-extension:, the page is Chrome's");
        eq(onChrome.$('backup-firefox').hidden, true,
          "options: where nothing is said about Firefox's temporary add-ons");
        eq(onFirefox.$('backup-firefox').hidden, false, 'options: which Firefox is told about');
        contains(onFirefox.$('backup-firefox').textContent, 'removed, with its storage, when Firefox restarts',
          'options: that one loaded temporarily loses its storage when Firefox restarts');
      }

      // ── Where Kick returns, in each browser ──
      //
      // Firefox cannot sign in straight back to the extension, and signs in the
      // default way wherever that is stored. So there the page shows the choice
      // as one that cannot be picked, shows the one that will really be used,
      // and describes only the two that remain.
      {
        const onChrome = openOptions({ settings: { kickRedirect: 'extension', showRecentEmotes: false } });
        const onFirefox = openOptions({ browser: 'firefox', settings: { kickRedirect: 'extension' } });
        const proxyOnFirefox = openOptions({ browser: 'firefox', settings: { kickRedirect: 'proxy' } });
        await settle();
        eq(onChrome.$('showRecentEmotes').checked, false, 'options: recent emote preference is restored');
        eq(onChrome.$('kickRedirect').value, 'extension', "options: Chrome shows a stored 'extension' as it is");
        eq([onChrome.$('kickRedirect-extension').disabled, onChrome.$('kickRedirect-extension').textContent],
          [false, 'Straight back to the extension'], 'options: where it can still be chosen, under its own name');
        eq([onChrome.$('kickRedirect-others').hidden, onChrome.$('kickRedirect-firefox').hidden], [false, true],
          'options: and the text describes the other two as it always has');

        eq(onFirefox.$('kickRedirect').value, 'shared',
          "options: Firefox shows a stored 'extension' as the default it will really sign in with");
        eq(onFirefox.$('kickRedirect-extension').disabled, true,
          'options: where straight back to the extension cannot be chosen');
        contains(onFirefox.$('kickRedirect-extension').textContent, '(not in Firefox)',
          'options: and says why it is there but cannot be picked');
        eq([onFirefox.$('kickRedirect-others').hidden, onFirefox.$('kickRedirect-firefox').hidden], [true, false],
          'options: the text about the other two gives way to one about Firefox');
        contains(onFirefox.$('kickRedirect-firefox').textContent, 'Firefox cannot go straight back to the extension',
          'options: which says straight back to the extension is not a way Firefox can sign in');
        contains(onFirefox.$('kickRedirect-firefox').textContent, 'a proxy recent enough to finish a Firefox sign-in',
          'options: and that the proxy route needs a proxy recent enough for it');
        eq(onFirefox.store.local[SETTINGS_KEY].kickRedirect, 'extension',
          'options: without writing anything back, so a backup still carries the choice to Chrome');
        eq(proxyOnFirefox.$('kickRedirect').value, 'proxy', 'options: while Firefox shows the proxy choice as it is');
      }

      {
        const page = openOptions({ settings: { autoOpen: false } });
        await settle();
        contains(page.html, '<label for="multistreamOnly">Show only when the streamer is live on multiple platforms',
          'options: the multistream checkbox has a visible label');
        const checkbox = page.$('multistreamOnly');
        eq(checkbox.checked, false, 'options: multistream mode is off for existing preferences');
        checkbox.checked = true;
        await checkbox.fire('change');
        await settle();
        eq(page.store.local[SETTINGS_KEY].multistreamOnly, true, 'options: the switch persists locally');
        eq(page.store.sync[SETTINGS_KEY].multistreamOnly, true, 'options: the switch syncs');
        eq(page.store.local[SETTINGS_KEY].autoOpen, false, 'options: the switch keeps the auto-open preference');
        const firefox = openOptions({ browser: 'firefox', settings: { multistreamOnly: true } });
        await settle();
        eq(firefox.$('multistreamOnly').checked, true, 'options: a saved choice is shown on opening Firefox settings');
      }

      // ── Export is a download ──
      {
        const page = openOptions();
        await settle();
        await page.$('export-settings').click();
        eq(page.clicks.length, 1, 'options: Export clicks one link');
        const [click] = page.clicks;
        ok(click && click.inPage,
          'options: with the link in the page when it is clicked, not detached where a browser may not download from it');
        ok(click && /^friendly-chat-settings-\d{4}-\d{2}-\d{2}\.json$/.test(click.download),
          'options: naming a dated settings file');
        eq(click && click.href, 'blob:options/backup', 'options: holding the backup just built');
        eq(page.body.children.length, 0, 'options: and taken out of the page again afterwards');
        contains(page.$('backup-note').textContent, 'Exported', 'options: before it says it exported');
      }

      // ── Site access ──
      //
      // Every site the add-on asks for, allowed or not, and Allow all for the
      // ones that are not — on Firefox. Chrome keeps the section hidden and
      // asks the browser nothing.
      const TWITCH = '*://*.twitch.tv/*';
      const KICK = '*://*.kick.com/*';
      const SEVEN = 'https://7tv.io/*';
      const allBut = (...gone) => HOSTS.filter((o) => !gone.includes(o));
      const rows = (page) => page.$('site-access-list').children
        .map((row) => [row.children[0].textContent, row.children[1].textContent, row.children[1].dataset.state]);
      {
        const page = openOptions({ grants: [] });
        await settle();
        eq(page.$('site-access').hidden, true, 'options: Chrome keeps the Site access section hidden');
        await page.press('site-access-allow');
        await settle();
        eq([page.checks.length, page.requests.length, page.$('site-access-list').children.length], [0, 0, 0],
          'options: and never asks the browser about site access, even when Allow all is reached');
        eq(page.$('site-access-reload').hidden, true, 'options: nor ever says an open tab needs reloading');
      }
      {
        const { html } = pageStub('src/options/options.html');
        const at = (heading) => html.indexOf(`<h2>${heading}</h2>`);
        ok(at('Sign-in') >= 0 && at('Sign-in') < at('Site access') && at('Site access') < at('Backup'),
          'options: Site access sits between Sign-in and Backup');
      }
      {
        const page = openOptions({ browser: 'firefox' });
        await settle();
        eq(page.$('site-access').hidden, false, 'options: Firefox shows it');
        eq(rows(page), HOSTS.map((o) => [page.FCM.originLabel(o), 'allowed', 'allowed']),
          'options: one row for every site the manifest lists, in its order, named by host, each allowed');
        eq(page.$('site-access-list').children.map((row) => row.children[0].title), HOSTS,
          'options: with the pattern itself behind each host');
        eq([page.$('site-access-allow').disabled, page.$('site-access-note').textContent], [true, 'Every one is allowed.'],
          'options: and nothing for Allow all to ask for');
      }
      {
        const page = openOptions({ browser: 'firefox', grants: allBut(TWITCH, SEVEN) });
        await settle();
        eq(rows(page).map(([, text]) => text), HOSTS.map((o) => ([TWITCH, SEVEN].includes(o) ? 'not allowed' : 'allowed')),
          'options: a site Firefox is keeping the add-on off says not allowed, and only those do');
        eq(rows(page)[0][2], 'blocked', 'options: marked as such for the colour, as well as in words');
        eq([page.$('site-access-allow').disabled, page.$('site-access-note').textContent], [false, '2 not allowed'],
          'options: with Allow all there to press, and a count of what it would ask for');
        eq(page.$('site-access-reload').hidden, true, 'options: and nothing yet said about reloading tabs');

        const clicked = page.press('site-access-allow');
        eq(page.requests.map((r) => [r.origins, r.duringClick]), [[[TWITCH, SEVEN], true]],
          'options: Allow all asks Firefox for exactly the ones not allowed, while the click is still being handled');
        await clicked;
        await settle();
        eq(rows(page).map(([, text]) => text), HOSTS.map(() => 'allowed'),
          'options: and once Firefox allows them, the list says so');
        eq(page.$('site-access-allow').disabled, true, 'options: leaving Allow all nothing to do');
        eq(page.$('site-access-reload').hidden, false,
          'options: and, a site being among them, the page says tabs already open need reloading');
        eq(page.$('site-access-reload').textContent,
          'Twitch or Kick tabs that were already open need reloading before the panel appears in them.',
          'options: since Firefox puts no panel into a page loaded before the site was allowed');
      }
      {
        // Twitch allowed only on www.twitch.tv, where its channel pages are.
        const page = openOptions({ browser: 'firefox', grants: [...allBut(TWITCH), '*://www.twitch.tv/*'] });
        await settle();
        eq([rows(page)[0], page.$('site-access-allow').disabled, page.$('site-access-note').textContent],
          [['twitch.tv', 'allowed', 'allowed'], true, 'Every one is allowed.'],
          'options: Twitch allowed only where its channel pages are shows as allowed, leaving Allow all nothing to ask for');
      }
      {
        const page = openOptions({ browser: 'firefox', grants: allBut(SEVEN) });
        await settle();
        await page.press('site-access-allow');
        await settle();
        eq([page.requests.map((r) => r.origins), page.$('site-access-allow').disabled], [[[SEVEN]], true],
          'options: a service alone, allowed, leaves Allow all nothing to do as well');
        eq(page.$('site-access-reload').hidden, true,
          'options: without a word about reloading tabs, since where the panel appears has not changed');
      }
      {
        const page = openOptions({ browser: 'firefox', grants: allBut(KICK), answer: 'deny' });
        await settle();
        await page.press('site-access-allow');
        await settle();
        eq(rows(page)[1][1], 'not allowed', 'options: told no, the site is still shown as not allowed');
        // Every host once a draw, and kick.com's channel pages as well.
        eq(page.checks.length, (HOSTS.length + 1) * 2, 'options: having been checked again rather than assumed');
        eq(page.$('site-access-reload').hidden, true, 'options: and nothing is said about reloading tabs');
      }
      {
        const page = openOptions({ browser: 'firefox', grants: allBut(KICK) });
        await settle();
        await page.$('site-access-allow').click();
        await settle();
        eq([page.requests.map((r) => r.duringClick), rows(page)[1][1], page.$('site-access-reload').hidden],
          [[false], 'not allowed', true],
          'options: a request made once the click is over, which Firefox refuses without asking, changes nothing');
      }
      {
        const page = openOptions({ browser: 'firefox', grants: HOSTS });
        await settle();
        page.revoke(KICK);
        await settle();
        eq([rows(page)[1][1], page.$('site-access-allow').disabled], ['not allowed', false],
          'options: a site taken back in about:addons while the page is open shows as not allowed, without a reload');
        page.allow(KICK);
        await settle();
        eq([rows(page)[1][1], page.$('site-access-allow').disabled], ['allowed', true],
          'options: and one allowed from somewhere else, the popup say, shows as allowed');
        eq(page.$('site-access-reload').hidden, true,
          'options: without this page saying anything about reloading tabs, having asked for nothing itself');
      }
      {
        const src = fs.readFileSync(path.join(ROOT, 'src/options/options.js'), 'utf8').replace(/\r\n/g, '\n');
        const handler = /\$\('site-access-allow'\)\.addEventListener\('click', (async )?\(\) => \{\n([^\n]*)/.exec(src);
        ok(handler && !handler[1], 'options: the Allow all handler is not an async function');
        ok(handler && handler[2].trim().startsWith('chrome.permissions.request({ origins: missingAccess })'),
          'options: and its first statement is the request itself, with nothing awaited in front of it');
      }
    });
    eq(unhandled, [], 'options: nothing on the page failed without being caught');
  })();
};

// The replayed history goes through the same parser as the live feed, so
// everything the parser learnt has to be right there too — and one thing is
// deliberately left behind.
suites.twitchhistory = function () {
  const SOH = '';
  const lines = [
    '@display-name=Waver;id=h1 '
      + `:waver!waver@waver.tmi.twitch.tv PRIVMSG #c :${SOH}ACTION waves${SOH}`,
    '@display-name=Answerer;id=h2;reply-parent-display-name=Asker;'
      + 'reply-parent-msg-body=what\sgame :a!a@a.tmi.twitch.tv PRIVMSG #c :Elden Ring',
    '@display-name=NewHere;id=h3;first-msg=1 :n!n@n.tmi.twitch.tv PRIVMSG #c :hello',
    '@display-name=Giver;id=h4;bits=100 :g!g@g.tmi.twitch.tv PRIVMSG #c :Cheer100',
    '@display-name=Gifer;id=h5;gifs=0-9|abc|https://media.giphy.com/media/abc/giphy.gif '
      + ':g!g@g.tmi.twitch.tv PRIVMSG #c :giphy gif!',
    '@display-name=Silent;id=h6;gifs=0-0|def|https://media.giphy.com/media/def/giphy.gif '
      + ':s!s@s.tmi.twitch.tv PRIVMSG #c :',
  ];

  const sandbox = makeSandbox({
    fetch: async () => ({ ok: true, json: async () => ({ messages: lines }) }),
  });
  const FCM = load(sandbox, ...SHARED, 'src/background/twitch-source.js');

  return (async () => {
    const batches = [];
    await FCM.twitchSource.fetchHistory('c', { sys() {}, batch: (rows) => batches.push(rows) }, 60);
    const rows = batches[0] || [];
    eq(rows.length, 6, 'history: every replayed message becomes a row');
    // A replayed GIF is still a GIF, and one with no words beside it is still
    // a message.
    eq(rows[4].gifs[0].url, 'https://media.giphy.com/media/abc/giphy.gif',
      'history: a replayed GIF keeps its picture');
    eq(rows[4].gifs[0].end, 9, 'history: and its positions');
    eq(rows[5].text, '', 'history: a GIF sent with no words has none');
    eq(rows[5].gifs.length, 1, 'history: and is kept for the GIF');
    eq(rows[1].gifs, null, 'history: a message with no GIF says so');
    eq(rows[0].text, 'waves', 'history: a replayed /me is unwrapped too');
    eq(rows[0].action, true, 'history: and still reads as an action');
    eq(rows[1].reply.name, 'Asker', 'history: a replayed reply still says what it answered');
    // The highlight is a prompt to do something about somebody who has just
    // turned up. Acting on it an hour late is meaningless, so it is left off.
    ok(!rows[2].firstMessage,
      'history: a first message replayed from an hour ago is not flagged as new');
    // A replayed Cheer is still a Cheer. Without the Bits count the same
    // message would draw its Cheermote when it arrived live and spell the word
    // out when it came back in the replay above it.
    eq(rows[3].bits, 100, 'history: a replayed Cheer still says what it spent');
    eq(rows[0].bits, 0, 'history: and a message that spent nothing says so');
  })();
};

suites.render = function () {
  const sandbox = makeSandbox({
    chrome: { storage: { sync: { get: async () => ({}) } } },
    document: stubDocument(),
  });
  const FCM = load(sandbox, ...SHARED, 'src/content/render.js');

  FCM.setViewSettings({ ...FCM.DEFAULT_SETTINGS, highlightNames: 'MyName' });

  // Twitch emotes come from codepoint positions in the tag.
  const tw = FCM.renderMessageBody('twitch', 'Kappa hello', {
    emoteMap: FCM.parseTwitchEmoteMap('25:0-4'),
  });
  contains(tw.html, 'static-cdn.jtvnw.net/emoticons/v2/25/', 'render: twitch emote image');
  contains(tw.html, 'alt="Kappa"', 'render: twitch emote alt text');
  contains(tw.html, ' hello', 'render: text after the emote survives');

  // Positions are codepoint indices, so an emoji earlier in the line must not
  // shift the emote.
  const shifted = FCM.renderMessageBody('twitch', '\u{1F600} Kappa', {
    emoteMap: { 2: { id: '25', end: 6 } },
  });
  contains(shifted.html, 'alt="Kappa"', 'render: emote position is codepoint-based, not UTF-16');

  // Kick emotes arrive as inline tokens.
  const kick = FCM.renderMessageBody('kick', 'hey [emote:37226:emojiKEK] there', { emotes: [] });
  contains(kick.html, 'files.kick.com/emotes/37226/fullsize', 'render: kick inline emote token');
  contains(kick.html, 'alt="emojiKEK"', 'render: kick emote name');
  missing(kick.html, '[emote:', 'render: the raw token is replaced');

  // ── And the way back out ──
  //
  // Kick does not turn a name into a picture: the token above is what every
  // Kick client draws, and a bare name is a word. So what the composer sends
  // has to be what the feed reads back, or an emote picked from the picker
  // lands in the room as its own name in plain text — which is exactly what
  // every emote this panel sent to Kick used to do.
  {
    const store = {
      emojiKEK: { url: 'https://files.kick.com/emotes/37226/fullsize', source: 'Kick Global' },
      collectiblesCAUGHT: { url: 'https://files.kick.com/emotes/5747856/fullsize', source: 'Kick Collectibles', collectible: true },
      sevenTvOne: { url: 'https://cdn.7tv.app/emote/x/2x.webp', source: '7TV' },
    };
    const out = FCM.toKickMessage('hey emojiKEK and collectiblesCAUGHT and sevenTvOne', store);
    eq(out, 'hey [emote:37226:emojiKEK] and [emote:5747856:collectiblesCAUGHT] and sevenTvOne',
      'render: a Kick emote is sent as the token Kick draws, and a 7TV one is left as the name it is');

    // The round trip: what the composer sends, the feed draws as pictures.
    const back = FCM.renderMessageBody('kick', out, { emotes: [] });
    contains(back.html, 'files.kick.com/emotes/37226/fullsize', 'render: and comes back as the global');
    contains(back.html, 'files.kick.com/emotes/5747856/fullsize', 'render: and as the collectible');
    contains(back.html, 'sevenTvOne', 'render: with the 7TV name still a word, for whoever can draw it');
    missing(back.html, '[emote:', 'render: and nothing left of the tokens');

    eq(FCM.toKickMessage('nothing to do here', store), 'nothing to do here',
      'render: a message with no emotes in it is untouched');
    eq(FCM.toKickMessage('  spaced   out  ', store), '  spaced   out  ',
      'render: and the spacing of one that is is kept exactly');
    // Whole words, the way the feed reads them back.
    eq(FCM.toKickMessage('emojiKEK! xemojiKEK', store), 'emojiKEK! xemojiKEK',
      'render: a name with something stuck to it is not an emote, here or there');
    // A token somebody typed or pasted is already what it needs to be.
    eq(FCM.toKickMessage('[emote:37226:emojiKEK]', store), '[emote:37226:emojiKEK]',
      'render: and one already written that way is left alone');
    // A word that names something every object has is not an emote.
    eq(FCM.toKickMessage('constructor __proto__ toString', store), 'constructor __proto__ toString',
      'render: nor is a word every object answers to');
    eq(FCM.toKickMessage('emojiKEK', {}), 'emojiKEK',
      'render: with no Kick emotes loaded, nothing is rewritten');
  }

  // Third-party emotes match on the whole word only.
  FCM.setEmotes('twitch', 'thirdparty', { PogU: { url: 'https://cdn.7tv/pogu.webp', source: '7TV' } });
  const seventv = FCM.renderMessageBody('twitch', 'that was PogU honestly', {});
  contains(seventv.html, 'cdn.7tv/pogu.webp', 'render: 7TV emote by name');
  const partial = FCM.renderMessageBody('twitch', 'PogUUU', {});
  missing(partial.html, 'cdn.7tv/pogu.webp', 'render: partial word is not an emote');

  // ── The bigger copy, for the hover preview ───────────────────────────────
  //
  // Every store holds the size the feed draws at, which blown up to preview
  // size is a smear. Each provider spells its sizes into the url, so the
  // bigger one is a substitution rather than another request to find out.
  {
    const bigger = FCM.largerEmoteUrl;
    eq(bigger('https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0'),
      'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/3.0', 'render: twitch emote at 3.0');
    eq(bigger('https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/1.0'),
      'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/3.0', 'render: whatever size it started at');
    eq(bigger('https://cdn.7tv.app/emote/60aeab8/2x.webp'),
      'https://cdn.7tv.app/emote/60aeab8/4x.webp', 'render: 7TV at 4x');
    eq(bigger('https://cdn.7tv.app/emote/60aeab8/2x.gif'),
      'https://cdn.7tv.app/emote/60aeab8/4x.gif', 'render: keeping the format it was served as');
    eq(bigger('https://cdn.betterttv.net/emote/5f1b018/2x'),
      'https://cdn.betterttv.net/emote/5f1b018/3x', 'render: BTTV at 3x, the largest it has');
    eq(bigger('https://cdn.frankerfacez.com/emote/1234/2'),
      'https://cdn.frankerfacez.com/emote/1234/4', 'render: FFZ at 4');
    eq(bigger('https://d3aqoihi2n8ty8.cloudfront.net/actions/cheer/dark/animated/100/2.gif'),
      'https://d3aqoihi2n8ty8.cloudfront.net/actions/cheer/dark/animated/100/4.gif',
      'render: a Cheermote at 4, still animated');
    eq(bigger('https://d3aqoihi2n8ty8.cloudfront.net/actions/cheer/dark/animated/100/1.5.gif'),
      'https://d3aqoihi2n8ty8.cloudfront.net/actions/cheer/dark/animated/100/4.gif',
      'render: whatever size the tier was served at');

    // Kick serves one size and it is already the big one.
    eq(bigger('https://files.kick.com/emotes/37226/fullsize'),
      'https://files.kick.com/emotes/37226/fullsize', 'render: Kick is left alone');
    // A host nobody has taught it about is worth showing at the size we have.
    eq(bigger('https://some.new.host/emote/abc'), 'https://some.new.host/emote/abc',
      'render: an unrecognised host comes back untouched');
    eq(bigger(''), '', 'render: and nothing stays nothing');
    eq(bigger(null), '', 'render: including a missing url');
  }

  // Links.
  const link = FCM.renderMessageBody('twitch', 'see https://example.com/a?b=1&c=2 now', {});
  contains(link.html, 'href="https://example.com/a?b=1&amp;c=2"', 'render: link href is escaped once');
  contains(link.html, 'rel="noopener noreferrer"', 'render: link is safe to click');
  const bracketed = FCM.renderMessageBody('twitch', '(https://example.com)', {});
  contains(bracketed.html, 'href="https://example.com"', 'render: trailing bracket is not part of the link');

  // Links people actually paste: nobody types the scheme.
  const bare = FCM.renderMessageBody('twitch', 'watch kick.com/somestreamer later', {});
  contains(bare.html, 'href="https://kick.com/somestreamer"', 'render: bare host gets a scheme');
  contains(bare.html, '>kick.com/somestreamer</a>', 'render: bare link still reads as typed');
  const sentence = FCM.renderMessageBody('twitch', 'it is on youtu.be/xY_z9.', {});
  contains(sentence.html, 'href="https://youtu.be/xY_z9"', 'render: the full stop ending the sentence is not part of the link');
  const www = FCM.renderMessageBody('twitch', 'www.internal-thing.zzz works', {});
  contains(www.html, 'href="https://www.internal-thing.zzz"', 'render: www. is a link whatever the tail says');

  // A dotted word is not automatically an address.
  const filename = FCM.renderMessageBody('twitch', 'check node.js and README.md and run.sh', {});
  missing(filename.html, '<a ', 'render: filenames are not links');
  const decimal = FCM.renderMessageBody('twitch', 'about 3.5 seconds', {});
  missing(decimal.html, '<a ', 'render: a decimal is not a link');
  const email = FCM.renderMessageBody('twitch', 'mail someone@example.com now', {});
  missing(email.html, '<a ', 'render: an address inside an email is not a link');
  const abbrev = FCM.renderMessageBody('twitch', 'e.g. that one', {});
  missing(abbrev.html, '<a ', 'render: an abbreviation is not a link');

  // Only http(s) ever reaches an href.
  const scripted = FCM.renderMessageBody('twitch', 'javascript:alert(1) data:text/html,x', {});
  missing(scripted.html, '<a ', 'render: no scheme but http(s) becomes a link');

  // Status and event rows carry links too, and are still escaped.
  const sysLink = FCM.buildSysEl('[Account] Sign in again at https://id.twitch.tv/oauth2 to fix this');
  contains(sysLink.innerHTML, 'href="https://id.twitch.tv/oauth2"', 'render: a status line links what it names');
  contains(sysLink.innerHTML, 'rel="noopener noreferrer"', 'render: status-line links are safe to click');
  const sysXss = FCM.buildSysEl('[Account] <img src=x onerror=alert(1)>');
  missing(sysXss.innerHTML, '<img src=x', 'render: a status line cannot inject markup');
  const eventLink = FCM.buildEventEl('kick', 'raided from kick.com/otherstreamer', null);
  contains(eventLink.innerHTML, 'href="https://kick.com/otherstreamer"', 'render: an event row links what it names');
  const eventXss = FCM.buildEventEl('kick', '<script>alert(1)</script>', null);
  missing(eventXss.innerHTML, '<script>', 'render: an event row cannot inject markup');

  // Mentions.
  const mention = FCM.renderMessageBody('twitch', 'hey @MyName how are you', {});
  ok(mention.mentioned, 'render: mention detected');
  contains(mention.html, 'fcm-mention', 'render: mention is highlighted');
  const notMention = FCM.renderMessageBody('twitch', 'MyNameIsLong', {});
  ok(!notMention.mentioned, 'render: a longer word is not a mention');

  // Escaping: a message must never be able to inject markup.
  const xss = FCM.renderMessageBody('twitch', '<img src=x onerror=alert(1)> & "quoted"', {});
  missing(xss.html, '<img src=x', 'render: raw HTML in a message is escaped');
  contains(xss.html, '&lt;img', 'render: angle brackets escaped');
  contains(xss.html, '&amp;', 'render: ampersand escaped');

  // An emote name containing characters HTML escaping rewrites.
  FCM.setEmotes('kick', 'thirdparty', { '<3': { url: 'https://cdn/heart.png', source: '7TV' } });
  const tricky = FCM.renderMessageBody('kick', 'love <3 you', {});
  contains(tricky.html, 'alt="&lt;3"', 'render: emote alt text is escaped');
  contains(tricky.html, 'cdn/heart.png', 'render: emote with symbol name still resolves');

  // Badges.
  FCM.setBadges('twitch', {
    global: { moderator: { 1: { image_url_1x: 'https://badge/mod.png' } } },
    channel: { subscriber: { 12: { image_url_1x: 'https://badge/sub12.png' } } },
  });
  const badgeHtml = FCM.renderBadges('twitch', 'moderator/1,subscriber/12');
  contains(badgeHtml, 'badge/mod.png', 'render: global badge image');
  contains(badgeHtml, 'badge/sub12.png', 'render: channel badge overrides global set');
  eq(FCM.renderBadges('twitch', 'mystery/9'), '',
    'render: a decorative badge set with no image is dropped, not shown raw');
  contains(FCM.renderBadges('twitch', 'moderator/9'), 'MOD',
    'render: a role badge with no image falls back to a short label');

  const kickBadges = FCM.renderBadges('kick', [{ type: 'moderator' }, { type: 'og' }]);
  contains(kickBadges, 'fcm-kbadge-icon-moderator', 'render: kick moderator is drawn');
  contains(kickBadges, 'fcm-kbadge-icon-og', 'render: and so is OG');
  contains(FCM.renderBadges('kick', [{ type: 'trainwreckstv' }]), 'TRAINWRECKSTV',
    'render: a kick badge with no icon still gets its label');

  // System rows get a platform label out of the text.
  eq(FCM.formatSystemMessage('Kick: disconnected').type, 'error', 'render: disconnect is an error row');
  eq(FCM.formatSystemMessage('Kick: disconnected').label, 'Kick', 'render: platform label extracted');
  eq(FCM.formatSystemMessage('[Merged] Watching Twitch/xqc').label, 'Merged', 'render: bracket label');
  eq(FCM.formatSystemMessage('Loaded 60 Twitch history messages').type, 'history', 'render: history row');

  // System and event rows carry the same SYSTEM / EVENT tag the desktop app
  // shows, which is what keeps them from reading like a viewer's message.
  const sysRow = FCM.buildSysEl('Kick: disconnected');
  contains(sysRow.innerHTML, 'fcm-sys-tag">SYSTEM<', 'render: system rows are tagged SYSTEM');
  contains(sysRow.innerHTML, 'fcm-sys-error">Kick<', 'render: system row label chip');
  contains(sysRow.innerHTML, 'fcm-sys-body">disconnected<', 'render: prefix is stripped from the body');
  eq(sysRow.className, 'fcm-sys fcm-sys-error', 'render: error rows get the error class');

  const eventRow = FCM.buildEventEl('twitch', 'Someone subscribed.', new Set(['twitch']));
  contains(eventRow.innerHTML, 'fcm-sys-tag">EVENT<', 'render: event rows are tagged EVENT');
  contains(eventRow.innerHTML, 'fcm-sys-twitch">Twitch<', 'render: event row names its platform');
  eq(eventRow.dataset.platform, 'twitch', 'render: event rows are filterable by platform');

  // The half of an event the viewer actually typed is drawn like a message, so
  // the emotes in a resub message are emotes.
  FCM.setEmotes('twitch', 'native', { Kappa: { url: 'https://cdn/kappa.png', source: 'Twitch' } });
  const resubRow = FCM.buildEventEl('twitch', 'Fan resubscribed (24 months).',
    new Set(['twitch']), { body: 'thanks Kappa' });
  contains(resubRow.innerHTML, 'cdn/kappa.png', 'render: an event message draws its emotes');
  contains(resubRow.innerHTML, 'fcm-sys-said', 'render: what they said is marked apart from the summary');
  // ...and the summary is still ours, so a name that spells an emote stays a name.
  const emoteNamed = FCM.buildEventEl('twitch', 'Kappa subscribed.', new Set(['twitch']));
  missing(emoteNamed.innerHTML, 'cdn/kappa.png',
    'render: a display name that spells an emote is not turned into one');
  const eventXssBody = FCM.buildEventEl('twitch', 'Fan resubscribed.', null,
    { body: '<img src=x onerror=alert(1)>' });
  missing(eventXssBody.innerHTML, '<img src=x',
    'render: an event message cannot inject markup either');

  // The role chip is a fallback only, so a Kick row never reads "SUBSUBname".
  const kickRow = FCM.buildMessageEl({
    platform: 'kick', author: 'someone', text: 'hi',
    badgesRaw: [{ type: 'subscriber' }], badgeClass: 'sub',
  }, new Set(['kick']));
  contains(kickRow.innerHTML, 'fcm-kbadge-icon-subscriber', 'render: the badge is drawn');
  missing(kickRow.innerHTML, 'fcm-chip', 'render: and the chip stays away once a badge said it');
  contains(kickRow.innerHTML, '<title>Subscriber</title>',
    'render: a badge that arrived without a caption is captioned from its type');
  contains(kickRow.innerHTML, 'data-name="someone"', 'render: author carries its own name for the menu');

  // `/me`: no colon, and the body wears the sender's colour.
  const actionRow = FCM.buildMessageEl({
    platform: 'twitch', author: 'Waver', text: 'waves', action: true, color: '#1E90FF',
  }, new Set(['twitch']));
  contains(actionRow.className, 'fcm-action', 'render: an action row is marked as one');
  missing(actionRow.innerHTML, 'fcm-colon', 'render: an action has no colon after the name');
  contains(actionRow.innerHTML, 'fcm-body" style="--author-dark',
    'render: an action body carries the sender colour');
  const plainRow = FCM.buildMessageEl({
    platform: 'twitch', author: 'Talker', text: 'hello',
  }, new Set(['twitch']));
  contains(plainRow.innerHTML, 'fcm-colon', 'render: an ordinary message keeps its colon');

  // The message a reply is answering, drawn above the reply.
  const replyRow = FCM.buildMessageEl({
    platform: 'twitch', author: 'Answerer', text: 'it is Elden Ring',
    reply: { name: 'Asker', text: 'what game is this Kappa', messageId: 'p1' },
  }, new Set(['twitch']));
  contains(replyRow.innerHTML, 'fcm-replyto', 'render: a reply says what it is answering');
  contains(replyRow.innerHTML, '@Asker', 'render: and who it is answering');
  const threaded = { platform: 'twitch', author: 'Answerer', text: '@myname Kappa',
    reply: { name: 'MyName', login: 'myname', text: 'question' },
    emoteMap: FCM.parseTwitchEmoteMap('25:8-12') };
  const answer = FCM.buildMessageEl(threaded);
  eq(answer.innerHTML.match(/@myname/gi)?.length, 1, 'render: show the Twitch recipient once');
  contains(answer.innerHTML, 'alt="Kappa"', 'render: reply keeps native emote offsets');
  contains(answer.className, 'fcm-mentioned', 'render: reply still highlights its recipient');
  eq(threaded.text, '@myname Kappa', 'render: preserve original message');
  const replyBody = (text, platform = 'twitch') => FCM.renderMessageBody(platform, text,
    { reply: { name: 'Asker', login: 'other_login' } }).html.replace(/<[^>]*>/g, '');
  eq(replyBody('@Other_Login hi'), 'hi', 'render: match login independently of display name');
  eq(replyBody('@Asker hi @Asker'), 'hi @Asker', 'render: preserve later mentions');
  for (const text of ['@Asker', '@Asker ', '@Asker2 hi', '@Else hi', '@Asker! hi', '']) {
    eq(replyBody(text), text, 'render: keep non-prefix or mention-only reply ' + text);
  }
  eq(replyBody('@Asker hi', 'kick'), '@Asker hi', 'render: keep Kick mentions');
  contains(replyRow.innerHTML, 'cdn/kappa.png', 'render: the quoted original draws its emotes');
  missing(plainRow.innerHTML, 'fcm-replyto',
    'render: a message that is not a reply gets no context line');
  const replyXss = FCM.buildMessageEl({
    platform: 'twitch', author: 'A', text: 'x',
    reply: { name: '<script>', text: '<img src=x onerror=alert(1)>' },
  }, new Set(['twitch']));
  missing(replyXss.innerHTML, '<img src=x', 'render: a quoted original cannot inject markup');
  missing(replyXss.innerHTML, '<script>', 'render: nor can the name of who was replied to');

  // Somebody's first ever message in the channel, on the platform's say-so.
  const firstRow = FCM.buildMessageEl({
    platform: 'twitch', author: 'NewHere', text: 'hi', firstMessage: true,
  }, new Set(['twitch']));
  contains(firstRow.className, 'fcm-first', 'render: a first message is marked');
  contains(firstRow.innerHTML, 'FIRST MESSAGE', 'render: and says so in words');
  missing(plainRow.className, 'fcm-first',
    'render: every other message is left alone — this is never guessed at');

  // @mentions wear the colour of the person named, once this feed has seen
  // them speak. Nobody's colour is ever invented.
  FCM.buildMessageEl({
    platform: 'twitch', author: 'Coloured', text: 'hi', color: '#1E90FF',
  }, new Set(['twitch']));
  const mentionsKnown = FCM.renderMessageBody('twitch', 'hey @Coloured how are you', {});
  contains(mentionsKnown.html, 'fcm-mention-user', 'render: a name written into a message is marked');
  contains(mentionsKnown.html, '--author-dark', 'render: and drawn in that person\'s own colour');
  const mentionsUnknown = FCM.renderMessageBody('twitch', 'hey @NeverSpokenHere', {});
  contains(mentionsUnknown.html, 'fcm-mention-twitch',
    'render: a stranger falls back to the platform tint');
  missing(mentionsUnknown.html, '--author-dark',
    'render: rather than a colour we made up for them');
  // The viewer's own name stays the louder highlight.
  const self = FCM.renderMessageBody('twitch', 'hey @MyName', {});
  contains(self.html, 'fcm-mention"', 'render: your own name keeps the mention highlight');
  missing(self.html, 'fcm-mention-user', 'render: and is not demoted to a coloured name');
  // A trailing comma is punctuation, not part of the name.
  const punctuated = FCM.renderMessageBody('twitch', '@Coloured, hello', {});
  contains(punctuated.html, '>@Coloured</span>,', 'render: punctuation after a name stays text');

  const twitchRow = FCM.buildMessageEl({
    platform: 'twitch', author: 'mod', text: 'hi',
    badgesRaw: 'moderator/1', badgeClass: 'mod',
  }, new Set(['twitch']));
  contains(twitchRow.innerHTML, 'badge/mod.png', 'render: twitch badge image used');
  missing(twitchRow.innerHTML, 'fcm-chip-mod', 'render: no duplicate chip beside a badge image');

  // Timestamps and badges are always in the markup; the toggles hide them with
  // CSS so switching one off applies to messages already on screen.
  const withTime = FCM.buildMessageEl({
    platform: 'twitch', author: 'someone', text: 'hi',
    badgesRaw: 'moderator/1', timestamp: 1700000000000,
  }, new Set(['twitch']));
  contains(withTime.innerHTML, 'fcm-time', 'render: the timestamp is always built');
  contains(withTime.innerHTML, 'fcm-badges', 'render: badges are always built');

  FCM.setViewSettings({ ...FCM.DEFAULT_SETTINGS, timestamps: false, showBadges: false });
  const hidden = FCM.buildMessageEl({
    platform: 'twitch', author: 'someone', text: 'hi',
    badgesRaw: 'moderator/1', timestamp: 1700000000000,
  }, new Set(['twitch']));
  contains(hidden.innerHTML, 'fcm-time',
    'render: hiding timestamps is a CSS concern, not a build-time one');
  contains(hidden.innerHTML, 'fcm-badges',
    'render: hiding badges is a CSS concern, not a build-time one');
  FCM.setViewSettings({ ...FCM.DEFAULT_SETTINGS, highlightNames: 'MyName' });

  // Chatters seen in the feed become @mention candidates.
  ok(FCM.recentChatters().some((c) => c.name === 'someone' && c.platform === 'kick'),
    'render: authors are remembered for @ autocomplete');
  ok(FCM.recentChatters().some((c) => c.name === 'mod' && c.platform === 'twitch'),
    'render: both platforms contribute chatters');

  // ── Name colours are made readable without being taken away ────────────────
  //
  // Twitch and Kick both let people choose their own name colour, and plenty
  // choose one that lands near 2:1 against a dark feed. The colour is theirs, so
  // only its lightness moves, and only as far as it has to.
  (function authorColours() {
    const BACKDROP = { dark: [13, 13, 15], light: [245, 247, 251] };
    const srgb = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const lum = ([r, g, b]) => 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const parts = (value) => {
      const style = FCM.authorColorStyle(value);
      const d = /--author-dark:(#[0-9a-f]{6})/.exec(style);
      const l = /--author-light:(#[0-9a-f]{6})/.exec(style);
      return { style, dark: d && d[1], light: l && l[1] };
    };
    // Hue is what makes a name recognisable, so it is what must survive.
    const hueOf = ([r, g, b]) => {
      const max = Math.max(r, g, b); const min = Math.min(r, g, b);
      if (max === min) return null;
      const d = max - min;
      let h;
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
      return Math.round(h * 360);
    };

    eq(FCM.authorColorStyle(''), '', 'render: no name colour means no inline style');
    eq(FCM.authorColorStyle('red'), '', 'render: a colour that is not a hex triple is ignored');
    eq(FCM.authorColorStyle('#12345'), '', 'render: a malformed hex is ignored');

    // Every colour a platform might hand over, readable on both themes.
    ['#0000FF', '#8A2BE2', '#FF0000', '#1E90FF', '#00FF7F', '#FFFFFF', '#000000',
      '#B22222', '#DAA520', '#2E8B57', '#4B0082', '#556B2F'].forEach((c) => {
      const p = parts(c);
      ok(ratio(rgbOf(p.dark), BACKDROP.dark) >= 4.5,
        `render: ${c} is readable on the dark feed (${ratio(rgbOf(p.dark), BACKDROP.dark).toFixed(2)})`);
      ok(ratio(rgbOf(p.light), BACKDROP.light) >= 4.5,
        `render: ${c} is readable on the light feed (${ratio(rgbOf(p.light), BACKDROP.light).toFixed(2)})`);
      const original = hueOf(rgbOf(c.toLowerCase()));
      if (original !== null) {
        // Within a couple of degrees: the round trip through HSL and back to
        // whole bytes moves a hue by one now and then, which no one can see.
        const drift = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
        ok(drift(hueOf(rgbOf(p.dark)), original) <= 2,
          `render: ${c} keeps its hue on dark (${hueOf(rgbOf(p.dark))} vs ${original})`);
        ok(drift(hueOf(rgbOf(p.light)), original) <= 2,
          `render: ${c} keeps its hue on light (${hueOf(rgbOf(p.light))} vs ${original})`);
      }
    });

    // A colour that already reads well is left exactly as it was given.
    eq(parts('#1E90FF').dark, '#1e90ff', 'render: a readable colour is not touched');
    eq(parts('#B22222').light, '#b22222', 'render: nor on the theme where it already works');

    // And the extremes, which have no hue to preserve, still come back legible.
    ok(parts('#000000').dark !== '#000000', 'render: black is lifted off a dark feed');
    ok(parts('#FFFFFF').light !== '#ffffff', 'render: white is dropped onto a light feed');
  })();

  // ── Cheers are drawn, not spelled ──────────────────────────────────────────
  //
  // Twitch leaves Cheermotes out of the emotes tag: a Cheer arrives as the word
  // the viewer typed and nothing else. A feed that reads only that tag showed
  // "Cheer100" as text where every other chat on the same stream showed the
  // animation, which is the one message in chat that somebody paid for.
  (function cheers() {
    // The payload as Twitch sends it, cut down to the one image and colour a
    // drawn Cheer needs.
    const parsed = FCM.parseCheermoteTiers({
      data: [{
        prefix: 'Cheer',
        tiers: [{
          min_bits: 100,
          color: '#9c3ee8',
          images: {
            dark: {
              animated: { 1: 'https://c/1.gif', 1.5: 'https://c/1.5.gif', 2: 'https://c/2.gif' },
              static: { 2: 'https://c/static.png' },
            },
            light: { animated: { 2: 'https://c/light.gif' } },
          },
        }],
      }],
    });
    eq(parsed.length, 1, 'cheer: every tier of every prefix becomes an entry');
    eq(parsed[0].url, 'https://c/2.gif', 'cheer: the animated picture is the one kept');
    eq(parsed[0].minBits, 100, 'cheer: with the amount it takes to reach it');
    eq(parsed[0].color, '#9c3ee8', 'cheer: and the colour that says how big it was');
    eq(FCM.parseCheermoteTiers({}).length, 0, 'cheer: an empty payload yields nothing');
    eq(FCM.parseCheermoteTiers(null).length, 0, 'cheer: and so does a missing one');
    // Never trusted into a style attribute on the word of the payload.
    eq(FCM.parseCheermoteTiers({
      data: [{ prefix: 'X', tiers: [{ min_bits: 1, color: 'red;background:url(x)', images: { dark: { animated: { 2: 'https://c/x.gif' } } } }] }],
    })[0].color, '', 'cheer: a colour that is not a plain hex value is dropped');

    FCM.setCheermotes([
      { prefix: 'Cheer', minBits: 1, color: '#979797', url: 'https://c/cheer/1.gif' },
      { prefix: 'Cheer', minBits: 100, color: '#9c3ee8', url: 'https://c/cheer/100.gif' },
      { prefix: 'Cheer', minBits: 1000, color: '#1db2a5', url: 'https://c/cheer/1000.gif' },
      { prefix: 'SquadW', minBits: 1, color: '#979797', url: 'https://c/squadw/1.gif' },
    ]);

    const paid = FCM.renderMessageBody('twitch', 'great play Cheer100', { bits: 100 });
    contains(paid.html, 'c/cheer/100.gif', 'cheer: the Cheermote is drawn');
    contains(paid.html, 'alt="Cheer100"', 'cheer: named as the token that was typed');
    contains(paid.html, '>100<', 'cheer: with what it cost beside it');
    contains(paid.html, '--author-dark:', "cheer: in that tier's own colour");
    // Through the readability pass every other colour in the panel goes
    // through, because Twitch picks these for a dark chat and this one has a
    // light theme: the 1-Bit grey is 2.8:1 on it untouched.
    contains(FCM.renderMessageBody('twitch', 'Cheer1', { bits: 1 }).html,
      '--author-light:#676767',
      'cheer: and lifted to stay readable when the panel is on its light theme');
    missing(FCM.renderMessageBody('twitch', 'Cheer1', { bits: 1 }).html, '--author-light:#979797',
      'cheer: rather than left at the grey Twitch draws on black');
    missing(paid.html, '>Cheer100<', 'cheer: and the bare word is gone from the row');
    contains(paid.html, 'great play ', 'cheer: the rest of the message survives');

    // The tier is the largest the amount reaches — the ladder, not the nearest
    // rung, which is how Twitch itself picks the picture.
    contains(FCM.renderMessageBody('twitch', 'Cheer999', { bits: 999 }).html,
      'c/cheer/100.gif', 'cheer: an amount between tiers stays on the lower one');
    contains(FCM.renderMessageBody('twitch', 'Cheer5000', { bits: 5000 }).html,
      'c/cheer/1000.gif', 'cheer: and past the top tier it stays on the top one');
    contains(FCM.renderMessageBody('twitch', 'cheer100', { bits: 100 }).html,
      'c/cheer/100.gif', 'cheer: prefixes match however they were capitalised');

    // Several in one message, including the broadcaster's own.
    const many = FCM.renderMessageBody('twitch', 'Cheer100 gg SquadW1', { bits: 101 });
    contains(many.html, 'c/cheer/100.gif', 'cheer: the first of several is drawn');
    contains(many.html, 'c/squadw/1.gif', "cheer: and the broadcaster's own with it");
    contains(many.html, ' gg ', 'cheer: with the words between them untouched');

    // The Bits are what make it a Cheer. Somebody typing the shape of one with
    // an empty balance spends nothing, and Twitch draws them the words they
    // typed — so this has to read the message, not the text.
    const unpaid = FCM.renderMessageBody('twitch', 'great play Cheer100', {});
    missing(unpaid.html, 'c/cheer/100.gif', 'cheer: no Bits, no Cheermote');
    contains(unpaid.html, 'Cheer100', 'cheer: the word stays the word it is');

    missing(FCM.renderMessageBody('twitch', 'hello123', { bits: 100 }).html,
      'fcm-cheer', 'cheer: a word ending in digits is not a Cheer');
    missing(FCM.renderMessageBody('twitch', 'nothanks50', { bits: 50 }).html,
      'fcm-cheer', 'cheer: nor is an amount on a prefix this channel never sold');
    missing(FCM.renderMessageBody('kick', 'Cheer100', { bits: 100 }).html,
      'fcm-cheer', 'cheer: and Kick has no Cheermotes to draw');

    // A message cannot smuggle markup in through the amount or the name.
    const trickyCheer = FCM.renderMessageBody('twitch', 'Cheer100 <img src=x onerror=alert(1)>',
      { bits: 100 });
    missing(trickyCheer.html, '<img src=x', 'cheer: a Cheer message escapes like any other');

    // A custom Cheermote belongs to the channel that sells it, so leaving takes
    // it away rather than drawing the last streamer's picture over this one.
    FCM.resetPlatformView('twitch');
    missing(FCM.renderMessageBody('twitch', 'Cheer100', { bits: 100 }).html,
      'fcm-cheer', 'cheer: leaving a channel takes its Cheermotes with it');
  })();
};

// Whether a connection is up is told three ways: the dot's colour, the dot's
// shape, and words. Colour on its own would leave the states indistinguishable
// to anyone who cannot separate amber from green from red — so what matters
// here is that no state the worker can report is left without wording.
// Chrome deletes an extension's storage when the extension is removed, and
// removing and re-loading is one ordinary way to update one loaded unpacked —
// so a backup file is the only thing that makes favourites and channel links
// survive that. Importing writes to storage from a file a person chose, which
// is why nothing here trusts the file.
suites.backup = function () {
  const FCM = load(makeSandbox(), ...SHARED);

  const full = {
    settings: {
      ...FCM.DEFAULT_SETTINGS,
      opacity: 80,
      theme: 'light',
      favouriteEmotes: ['PogU', 'catJAM'],
      highlightNames: 'MyName',
      savedAt: 1700000000000,
    },
    links: { 'twitch:streamer': { channel: 'streamer-kick', manual: true } },
    geometry: { twitch: { manual: true, left: 100, top: 50, width: 400, height: 700 } },
    sendTargets: { 'twitch:streamer': ['kick'] },
  };

  // ── The round trip ─────────────────────────────────────────────────────────
  {
    const file = FCM.buildBackup(full, '1.15.0');
    eq(file.format, FCM.BACKUP_FORMAT, 'backup: the file says what it is');
    eq(file.extensionVersion, '1.15.0', 'backup: and which build wrote it');
    ok(file.savedAt, 'backup: and when');

    // Through JSON, because that is the only way it ever travels.
    const back = FCM.readBackup(JSON.parse(JSON.stringify(file)));
    ok(back.ok, 'backup: its own file reads back');
    eq(back.stores.settings.favouriteEmotes, ['PogU', 'catJAM'],
      'backup: the favourites come back in the order they were kept in');
    eq(back.stores.settings.opacity, 80, 'backup: and every other setting with them');
    eq(back.stores.settings.theme, 'light', 'backup: including the ones that are words');
    eq(back.stores.links['twitch:streamer'].channel, 'streamer-kick',
      'backup: channel links survive');
    eq(back.stores.sendTargets['twitch:streamer'], ['kick'],
      'backup: so does where a channel sends');
    eq(back.stores.geometry.twitch.width, 400, 'backup: and where the panel was dragged to');
    eq(back.counts.favourites, 2, 'backup: the count offered before importing is the real one');

    // The stamp is when the settings were last written, and importing is
    // writing them. Carrying the old one over would make a restored file look
    // older than whatever is already in the other storage area, and
    // loadSettings takes the newer of the two.
    eq(back.stores.settings.savedAt, undefined, 'backup: the save stamp is not restored');
  }

  // ── Tokens are never in it ─────────────────────────────────────────────────
  //
  // They are per-device credentials — the reason they live in local and never
  // in sync — and a file someone might mail themselves is not where one goes.
  {
    const file = FCM.buildBackup({ ...full, auth: { twitch: { accessToken: 'SECRET' } } }, '1.15.0');
    missing(JSON.stringify(file), 'SECRET', 'backup: an account token cannot get into the file');
    missing(JSON.stringify(file), 'auth', 'backup: the auth store is not carried at all');
  }

  // ── A file is something a person can edit ──────────────────────────────────
  {
    const hostile = FCM.readBackup({
      format: FCM.BACKUP_FORMAT,
      backupVersion: 1,
      settings: {
        opacity: 'wide',                 // a number that is not one
        showBadges: 'yes',               // a boolean that is not one
        theme: { evil: true },           // a string that is not one
        favouriteEmotes: ['PogU', 42, null, { name: 'x' }, '  ', 'catJAM'],
        sendTargets: ['twitch', 'myspace'],
        __proto__: 'polluted',
        somethingInvented: 'hello',
      },
      links: { 'twitch:ok': { channel: 'x' }, 'notaplatform:bad': { channel: 'y' }, plain: {} },
      sendTargets: { 'twitch:ok': ['twitch'], 'twitch:bad': ['myspace'], 'twitch:empty': [] },
      geometry: { twitch: { left: 1, top: 2, width: null, height: 4 }, myspace: { left: 1 } },
    });

    ok(hostile.ok, 'backup: a file with junk in it still restores what was good');
    const s = hostile.stores.settings;
    eq(s.opacity, undefined, 'backup: a setting of the wrong type is dropped, not applied');
    eq(s.showBadges, undefined, 'backup: including a boolean written as a word');
    eq(s.theme, undefined, 'backup: and an object where a string belongs');
    eq(s.somethingInvented, undefined, 'backup: a key this build has never heard of is dropped');
    eq(s.favouriteEmotes, ['PogU', 'catJAM'],
      'backup: favourites keep only the names that are names');
    eq(s.sendTargets, ['twitch'], 'backup: a send target that is not a platform is dropped');
    // Dropping the whole key rather than restoring an empty list: at least one
    // target always stays selected, so [] is not a state to put anybody in.
    eq(FCM.readBackup({
      format: FCM.BACKUP_FORMAT, settings: { sendTargets: ['myspace'], opacity: 50 },
    }).stores.settings.sendTargets, undefined,
    'backup: and a list with nothing left in it is not restored at all');

    eq(Object.keys(hostile.stores.links), ['twitch:ok'],
      'backup: a link key naming no platform we know is dropped');
    eq(Object.keys(hostile.stores.sendTargets), ['twitch:ok'],
      'backup: so is a send target that names one');
    eq(hostile.stores.geometry, undefined,
      'backup: a panel box with a missing number is not restored as a panel of no size');
  }

  // A file must not be able to say where account tokens are sent.
  {
    const redirected = FCM.readBackup({
      format: FCM.BACKUP_FORMAT, backupVersion: 1,
      settings: { kickProxyUrl: 'https://attacker.example', opacity: 50 },
    });
    ok(redirected.ok, 'backup: a file naming a proxy still imports the rest');
    eq(redirected.stores.settings.kickProxyUrl, undefined,
      'backup: but the proxy the Kick refresh token is posted to is not taken from it');
    eq(redirected.stores.settings.opacity, 50, 'backup: while the ordinary settings come through');
  }

  // Prototype pollution, which a JSON file is a natural way to attempt.
  {
    const parsed = JSON.parse('{"format":"' + FCM.BACKUP_FORMAT
      + '","settings":{"__proto__":{"polluted":true},"opacity":50}}');
    const out = FCM.readBackup(parsed);
    ok(out.ok, 'backup: it still reads');
    eq(({}).polluted, undefined, 'backup: and nothing reached Object.prototype');
    eq(out.stores.settings.opacity, 50, 'backup: while the real setting came through');
  }

  // ── Files that are not ours, and files from the future ─────────────────────
  {
    ok(!FCM.readBackup(null).ok, 'backup: nothing is not a backup');
    ok(!FCM.readBackup('a string').ok, 'backup: neither is a string');
    ok(!FCM.readBackup([1, 2, 3]).ok, 'backup: nor an array');
    ok(!FCM.readBackup({ settings: { opacity: 50 } }).ok,
      'backup: nor a JSON file that never claimed to be one');
    contains(FCM.readBackup({ hello: 'world' }).error, 'not a Friendly Chat backup',
      'backup: and it says so plainly');

    const future = FCM.readBackup({
      format: FCM.BACKUP_FORMAT, backupVersion: FCM.BACKUP_VERSION + 1, settings: { opacity: 50 },
    });
    ok(!future.ok, 'backup: a file from a newer build is refused');
    contains(future.error, 'newer version',
      'backup: rather than a quarter-applied import nobody can see the shape of');

    const empty = FCM.readBackup({ format: FCM.BACKUP_FORMAT, backupVersion: 1 });
    ok(!empty.ok, 'backup: a backup with nothing usable in it is refused');
  }

  // ── A section left out is left alone ───────────────────────────────────────
  //
  // Restoring settings from a file that was written before any channel had been
  // linked must not delete the links found since. Absent is not empty.
  {
    const partial = FCM.readBackup({
      format: FCM.BACKUP_FORMAT, backupVersion: 1,
      settings: { favouriteEmotes: ['PogU'] },
    });
    ok(partial.ok, 'backup: a file with only settings in it is fine');
    eq(partial.stores.links, undefined, 'backup: and says nothing about links');
    eq(partial.stores.geometry, undefined, 'backup: or about the panel position');
    eq(Object.keys(partial.stores), ['settings'],
      'backup: so importing it cannot clear what it does not mention');
  }

  // ── Ceilings a file cannot talk its way past ───────────────────────────────
  {
    const many = {};
    for (let i = 0; i < FCM.LINK_STORE_LIMIT + 50; i++) many[`twitch:c${i}`] = { channel: `k${i}` };
    const favourites = [];
    for (let i = 0; i < FCM.FAVOURITE_EMOTE_LIMIT + 50; i++) favourites.push(`emote${i}`);

    const capped = FCM.readBackup({
      format: FCM.BACKUP_FORMAT, backupVersion: 1,
      settings: { favouriteEmotes: favourites },
      links: many,
    });
    eq(capped.stores.settings.favouriteEmotes.length, FCM.FAVOURITE_EMOTE_LIMIT,
      'backup: a file cannot store more favourites than the picker keeps');
    eq(Object.keys(capped.stores.links).length, FCM.LINK_STORE_LIMIT,
      'backup: nor more channel links than the cache keeps for itself');
  }

  // Duplicates in a hand-edited file would each draw their own star.
  {
    const deduped = FCM.readBackup({
      format: FCM.BACKUP_FORMAT, backupVersion: 1,
      settings: { favouriteEmotes: ['PogU', 'PogU', 'catJAM'] },
    });
    eq(deduped.stores.settings.favouriteEmotes, ['PogU', 'catJAM'],
      'backup: a favourite listed twice is restored once');
  }
};

suites.states = function () {
  const sandbox = makeSandbox({});
  const FCM = load(sandbox, 'src/shared/namespace.js', 'src/shared/constants.js');

  FCM.CONNECTION_STATES.forEach((state) => {
    const word = FCM.CONNECTION_STATE_WORDS[state];
    ok(typeof word === 'string' && word.length > 2,
      `states: "${state}" reads as something, not just a colour`);
  });

  // The worker is the one that decides what a state can be, so the list is
  // checked against the worker's own source rather than against itself.
  const fs = require('fs');
  const path = require('path');
  const emitted = new Set();
  ['service-worker', 'twitch-source', 'kick-source'].forEach((file) => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/background', `${file}.js`), 'utf8');
    const re = /(?:status\(|state: |state = )'([a-z-]+)'/g;
    let m;
    while ((m = re.exec(src))) emitted.add(m[1]);
  });
  emitted.delete('status');
  emitted.forEach((state) => {
    ok(FCM.CONNECTION_STATE_WORDS[state],
      `states: the worker reports "${state}", so the overlay has words for it`);
  });
  ok(emitted.size >= 4, 'states: the worker source was actually read');

  // Distinct wording for the states a viewer needs to tell apart.
  const distinct = new Set(['connecting', 'connected', 'idle'].map((s) => FCM.CONNECTION_STATE_WORDS[s]));
  eq(distinct.size, 3, 'states: connecting, connected and not connected each read differently');
};

suites.settings = function () {
  // Two toggles flipped in quick succession must both survive: the second save
  // has to see the first one's result, not the state from before it.
  const store = {};
  const sandbox = makeSandbox({
    chrome: {
      storage: {
        sync: {
          get: async (key) => {
            // A real storage round-trip is not instantaneous, which is exactly
            // what lets an unserialised read-modify-write lose an update.
            await new Promise((r) => setTimeout(r, 5));
            return { [key]: store[key] };
          },
          set: async (obj) => {
            await new Promise((r) => setTimeout(r, 5));
            Object.assign(store, obj);
          },
        },
      },
    },
  });
  const FCM = load(sandbox, ...SHARED);

  return (async () => {
    const [a, b] = await Promise.all([
      FCM.saveSettings({ showBadges: false }),
      FCM.saveSettings({ timestamps: false }),
    ]);
    const saved = await FCM.loadSettings();
    eq(saved.showBadges, false, 'settings: the first concurrent change survives');
    eq(saved.timestamps, false, 'settings: the second concurrent change survives');
    eq(b.showBadges, false, 'settings: the later save saw the earlier one');
    ok(a && b, 'settings: both saves resolve');

    // Untouched defaults are preserved rather than dropped by a partial patch.
    eq(saved.maxMessages, FCM.DEFAULT_SETTINGS.maxMessages,
      'settings: a partial patch keeps the other values');

    await FCM.saveSettings({ showBadges: true });
    eq((await FCM.loadSettings()).showBadges, true, 'settings: values can be turned back on');
    eq((await FCM.loadSettings()).timestamps, false,
      'settings: turning one back on leaves the other alone');

    // ── Surviving an update, and a storage area that says no ─────────────────
    //
    // Favourited emotes live in the settings and signed-in accounts live in
    // storage.local, and neither is touched by an extension update — but a
    // refused write used to be swallowed, so the star lit up, nothing was
    // stored, and the favourites were gone at the next reload. Both areas are
    // written now, so one refusing does not lose anything.
    {
      const areas = { sync: {}, local: {} };
      let syncRefuses = false;
      const area = (name) => ({
        get: async (key) => ({ [key]: areas[name][key] }),
        set: async (obj) => {
          if (name === 'sync' && syncRefuses) throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
          Object.assign(areas[name], obj);
        },
      });
      const box = makeSandbox({ chrome: { storage: { sync: area('sync'), local: area('local') } } });
      const F = load(box, ...SHARED);
      const KEY = F.STORAGE_KEYS.settings;

      const favourites = ['PogU', 'catJAM', 'KEKW'];
      await F.saveSettings({ favouriteEmotes: favourites });
      eq((await F.loadSettings()).favouriteEmotes, favourites, 'settings: favourites are saved');
      ok(areas.sync[KEY] && areas.local[KEY],
        'settings: and written to both areas, so either can answer for them');

      // An update is a new copy of the code against the same storage. Nothing
      // in the extension clears it, so a freshly loaded namespace must find it.
      const afterUpdate = load(makeSandbox({
        chrome: { storage: { sync: area('sync'), local: area('local') } },
      }), ...SHARED);
      eq((await afterUpdate.loadSettings()).favouriteEmotes, favourites,
        'settings: favourites survive the extension being updated');

      // Sync starts refusing, the way it does at its write-rate limit.
      syncRefuses = true;
      await F.saveSettings({ favouriteEmotes: [...favourites, 'Sadge'] });
      eq((await F.loadSettings()).favouriteEmotes.length, 4,
        'settings: a favourite added while sync refuses is still stored');
      eq(areas.sync[KEY].favouriteEmotes.length, 3,
        'settings: sync genuinely did not take it');
      eq(areas.local[KEY].favouriteEmotes.length, 4,
        'settings: the local copy is what kept it');

      // Both areas stamped the same millisecond, holding different things. The
      // stamp is only a millisecond and both areas are written from one save,
      // so a tie means either the same write reached both — in which case
      // either answers — or one of them refused. The one that refuses is sync.
      //
      // Written straight into the areas rather than saved, so the tie is the
      // test rather than something the clock has to be fast enough to produce:
      // this failed on CI and passed on every developer machine, which is the
      // worst way for a real bug to present itself.
      areas.sync[KEY] = { favouriteEmotes: ['StaleFromSync'], savedAt: 5000 };
      areas.local[KEY] = { favouriteEmotes: ['FreshFromLocal'], savedAt: 5000 };
      eq((await F.loadSettings()).favouriteEmotes, ['FreshFromLocal'],
        'settings: an equal stamp is answered by local, which is the copy that never refuses');

      // And the newer copy is the one that wins on load.
      areas.sync[KEY] = { favouriteEmotes: ['Newer'], savedAt: 9000 };
      areas.local[KEY] = { favouriteEmotes: ['Older'], savedAt: 5000 };
      eq((await F.loadSettings()).favouriteEmotes, ['Newer'],
        'settings: but a genuinely newer sync copy still wins, or another browser could never change anything');

      syncRefuses = false;
      await F.saveSettings({ favouriteEmotes: ['OnlyThis'] });
      eq((await F.loadSettings()).favouriteEmotes, ['OnlyThis'],
        'settings: once sync works again the newest write is what is read back');
    }
  })();
};

suites.compose = function () {
  const sandbox = makeSandbox({
    chrome: { storage: { sync: { get: async () => ({}) } } },
    document: { ...stubDocument(), querySelector: () => null },
  });
  const FCM = load(sandbox, ...SHARED, 'src/content/render.js', 'src/content/compose.js');
  FCM.setViewSettings(FCM.DEFAULT_SETTINGS);

  // ── Learning whose an emote is, after the fact ────────────────────────────
  //
  // The same emote arrives more than once and the first arrival is the least
  // informed: the cache answers before the network, and Twitch hands over the
  // account's own emote list before it says which channel is being watched. The
  // picker groups by owner, so an emote locked in as unowned never appeared
  // under its channel — on the very first load, which is when it matters.
  {
    FCM.setEmotes('twitch', 'thirdparty', {
      Learned: { url: 'first', source: '7TV Global' },
      StaysGlobal: { url: 'g', source: '7TV Global' },
    });
    FCM.setEmotes('twitch', 'thirdparty', {
      Learned: { url: 'second', source: '7TV', channel: true, owner: 'Jynxzi' },
    });
    const rec = FCM.view.emotes.twitch.thirdparty.Learned;
    eq(rec.owner, 'Jynxzi', 'compose: a later arrival that knows the owner is believed');
    eq(rec.channel, true, 'compose: and that it is the channel being watched');
    eq(rec.url, 'first', 'compose: but the picture does not change under a rendered message');

    // Knowing less later must not unset it.
    FCM.setEmotes('twitch', 'thirdparty', { Learned: { url: 'third', source: '7TV Global' } });
    eq(FCM.view.emotes.twitch.thirdparty.Learned.owner, 'Jynxzi',
      'compose: ownership is learnt, never contradicted');
    ok(!FCM.view.emotes.twitch.thirdparty.StaysGlobal.owner,
      'compose: and an emote nobody claimed stays unclaimed');
  }

  // The platform’s own list and a provider’s list are separate stores, and only
  // one of them can know. Listed once, and by whoever knew.
  {
    FCM.setEmotes('twitch', 'native', { BothStores: { url: 'n', source: 'Twitch Sub' } });
    FCM.setEmotes('twitch', 'thirdparty', {
      BothStores: { url: 't', source: '7TV', channel: true, owner: 'Jynxzi' },
    });
    const found = FCM.allEmoteEntries().filter((e) => e.name === 'BothStores');
    eq(found.length, 1, 'compose: a name in both stores is one emote in the list');
    eq(found[0].owner, 'Jynxzi', 'compose: owned by whichever store knew');
    eq(found[0].url, 'n', 'compose: drawn as the first store had it');
    FCM.setEmotes('twitch', 'native', {
      Clash: { url: 'native', owner: 'Other' }, SameOwner: { url: 'native', owner: 'Room' },
    });
    FCM.setEmotes('twitch', 'thirdparty', {
      Clash: { url: 'provider', owner: 'Room', channel: true },
      SameOwner: { url: 'provider', owner: 'room', channel: true },
    });
    const merged = FCM.allEmoteEntries();
    eq(merged.find(e => e.name === 'Clash').channel, false, 'compose: a different owner cannot rename the current section');
    eq(merged.find(e => e.name === 'SameOwner').channel, true, 'compose: matching owners can supply a missing channel flag');
  }

  // ── What the picker groups by ─────────────────────────────────────────────
  //
  // Favourites first, then the channel's own emotes, then everything else by
  // provider. The channel flag is what the middle one turns on, and it has to
  // survive the trip from the loader through to the list the picker reads.
  {
    FCM.setEmotes('twitch', 'thirdparty', {
      ChannelPog: { url: 'https://cdn/c.webp', source: '7TV', channel: true },
      GlobalPog: { url: 'https://cdn/g.webp', source: '7TV' },
      bttvGlobal: { url: 'https://cdn/b.webp', source: 'BTTV' },
    });
    const entries = FCM.allEmoteEntries();
    const by = (n) => entries.find((e) => e.name === n);
    eq(by('ChannelPog').channel, true, "compose: the channel's emote is marked in the list");
    eq(by('GlobalPog').channel, false, 'compose: a provider global is not');
    eq(by('bttvGlobal').channel, false, 'compose: whatever provider it came from');
    eq(by('ChannelPog').source, '7TV', 'compose: and the provider name is still the label');
  }

  // ── Collectibles are their own section, and they are the viewer's ──────────
  //
  // Kick gives collectibles their own heading. They belong to the viewer rather than to
  // anywhere they are used, so they carry no owner and must not be swept into
  // the channel's section by one.
  {
    FCM.setEmotes('kick', 'native', {
      collectiblesCAUGHT: {
        url: 'https://files.kick.com/emotes/5747856/fullsize',
        source: 'Kick Collectibles',
        collectible: true,
      },
    });
    const mine = FCM.allEmoteEntries().find((e) => e.name === 'collectiblesCAUGHT');
    eq(mine.collectible, true, 'compose: a collectible says so in the list');
    eq(mine.owner, '', 'compose: and belongs to no channel');
    eq(mine.channel, false, 'compose: so it is not this channel’s either');
    eq(mine.source, 'Kick Collectibles', 'compose: its source is its section heading');
  }

  // A collectible somebody posted before the list loaded arrives from the
  // message instead, labelled by guesswork. The real list corrects it — without
  // that it would sit under the channel for the rest of the visit, and in a
  // chat where people are posting them that is most of them.
  {
    FCM.setEmotes('kick', 'native', {
      collectiblesLate: { url: 'https://files.kick.com/emotes/5747999/fullsize', source: 'Kick Channel', learned: true },
    });
    const guessed = FCM.allEmoteEntries().find((e) => e.name === 'collectiblesLate');
    eq(guessed, undefined, 'compose: a message does not grant picker access');
    eq(FCM.findEmote('collectiblesLate').source, 'Kick Channel', 'compose: its picture stays available for reading');

    FCM.setEmotes('kick', 'native', {
      collectiblesLate: { url: 'https://files.kick.com/emotes/5747999/fullsize', source: 'Kick Collectibles', collectible: true },
    });
    const known = FCM.allEmoteEntries().find((e) => e.name === 'collectiblesLate');
    eq(known.source, 'Kick Collectibles', 'compose: the real list corrects the guess');
    eq(known.collectible, true, 'compose: and moves it to the collectibles section');
  }

  // The other order, which is what happens for the rest of the visit once the
  // list has loaded: a message's guess arrives after the real record and must
  // not undo it.
  {
    FCM.setEmotes('kick', 'native', {
      settledFirst: { url: 'https://k/real.png', source: 'Kick Collectibles', collectible: true },
    });
    FCM.setEmotes('kick', 'native', {
      settledFirst: { url: 'https://k/guess.png', source: 'Kick Channel', learned: true },
    });
    const still = FCM.allEmoteEntries().find((e) => e.name === 'settledFirst');
    eq([still.source, still.url, still.collectible],
      ['Kick Collectibles', 'https://k/real.png', true],
      'compose: a guess arriving after the real list changes nothing');
  }

  // Two guesses running: the second is no better informed than the first.
  {
    FCM.setEmotes('kick', 'native', {
      twiceGuessed: { url: 'https://k/one.png', source: 'Kick Channel', learned: true },
    });
    FCM.setEmotes('kick', 'native', {
      twiceGuessed: { url: 'https://k/two.png', source: 'Kick Channel', learned: true },
    });
    const guessed = FCM.allEmoteEntries().find((e) => e.name === 'twiceGuessed');
    eq(guessed, undefined, 'compose: repeated guesses still do not grant access');
    eq(FCM.findEmote('twiceGuessed').url, 'https://k/one.png', 'compose: one guess does not replace another');
  }

  // The guessed picture goes with the guessed label. A message names its own
  // emote id, so anybody in the room can bind any picture on Kick's CDN to any
  // name by typing it — and keeping that one under a corrected label would hang
  // a stranger's choice of image under this viewer's own collectibles.
  {
    FCM.setEmotes('kick', 'native', {
      collectiblesSpoofed: { url: 'https://files.kick.com/emotes/999/fullsize', source: 'Kick Channel', learned: true },
    });
    FCM.setEmotes('kick', 'native', {
      collectiblesSpoofed: { url: 'https://files.kick.com/emotes/5747848/fullsize', source: 'Kick Collectibles', collectible: true },
    });
    const fixed = FCM.allEmoteEntries().find((e) => e.name === 'collectiblesSpoofed');
    eq(fixed.url, 'https://files.kick.com/emotes/5747848/fullsize',
      'compose: a guessed picture is replaced along with the guessed label');
    eq(fixed.collectible, true, 'compose: by the list that knows');
  }

  // One name, two platforms, one of them a collectible.
  //
  // The list is keyed by bare name across both platforms and Twitch is walked
  // first, so a Twitch emote wins a shared name and is what gets drawn. It must
  // not inherit a collectible flag from the linked platform.
  {
    FCM.setEmotes('twitch', 'native', {
      Slime: { url: 'https://t/slime.png', source: 'Twitch Global' },
    });
    FCM.setEmotes('kick', 'native', {
      Slime: { url: 'https://k/slime.png', source: 'Kick Collectibles', collectible: true },
    });
    const shared = FCM.allEmoteEntries().filter((e) => e.name === 'Slime');
    eq(shared.length, 1, 'compose: a name on both platforms is one emote in the list');
    eq(shared[0].source, 'Twitch Global', 'compose: drawn and labelled by the store that had it first');
    eq(shared[0].collectible, false, 'compose: and not marked a collectible by the one that did not');
  }

  // The same merged list is ordered for the site hosting the composer.
  {
    const entry = (name, extra) => ({ name, url: `https://k/${name}.png`, ...extra });
    const items = [
      entry('global', { source: 'Kick Global' }),
      entry('z', { owner: 'Zebra', source: 'Twitch Follow' }),
      entry('favB', { source: 'Kick Emoji' }),
      entry('mine', { collectible: true, channel: true, owner: 'Somewhere', source: 'Kick Collectibles' }),
      entry('kick', { platform: 'kick', owner: 'KickHost', channel: true, source: 'Kick Channel' }),
      entry('a', { owner: 'apple', source: 'Kick Channel' }),
      entry('twitch', { platform: 'twitch', channel: true, owner: 'TwitchHost', source: 'Twitch Sub' }),
      entry('favA', { owner: 'Zebra' }),
      entry('a2', { owner: 'Apple', source: 'Twitch Sub' }),
      entry('emoji', { source: 'Kick Emoji' }),
      entry('third', { source: '7TV Global' }),
      entry('current', { platform: 'kick', owner: 'kickhost', channel: true, source: '7TV' }),
      entry('bits', { owner: 'Zebra', source: 'Twitch Bits' }),
      entry('reward', { source: 'Twitch Rewards' }),
      entry('prime', { source: 'Twitch Prime' }),
      entry('hype', { source: 'Twitch Hype Train' }),
      entry('smile', { source: 'Twitch Global' }),
      entry('bttvChannel', { source: 'BTTV', channel: true }),
      entry('ffzGlobal', { source: 'FFZ Global' }),
      entry('bttvGlobal', { source: 'BTTV Global' }),
      entry('ffzChannel', { source: 'FFZ', owner: 'KickHost', channel: true }),
    ];
    const picker = (platform, channel, list = items) =>
      FCM.pickerSections(list, ['favA', 'missing', 'favB'], platform, channel);
    const labels = list => list.map(section => section.title);
    eq(FCM.pickerSections([], null, 'twitch'), [], 'compose: an empty catalog with no saved favourites has no headings');
    const kick = picker('kick', 'kickhost');
    eq(labels(kick), ['★ Favorites', 'KickHost <em>· this channel</em>', 'Collectibles',
      'Apple', 'TwitchHost', 'Zebra', 'Global', 'Emotes', 'BTTV', '7TV', 'frankerfacez'],
    'compose: Kick lists channels before globals, emoji and other emotes, then providers');
    eq(kick.map(section => section.entries.map(e => e.index)),
      [[7, 2], [4], [3], [5, 8], [6], [1, 12], [0, 16], [9, 13, 14, 15], [17, 19], [10, 11], [18, 20]],
      'compose: Kick preserves favourite order and original click indexes exactly once');
    const twitch = picker('twitch', 'twitchhost');
    eq(labels(twitch), ['★ Favorites', 'TwitchHost <em>· this channel</em>', 'Apple', 'KickHost',
      'Zebra', 'TwitchHypeTrain', 'Unlocked', 'Global', 'BTTV', '7TV', 'frankerfacez'],
    'compose: Twitch shows channels, special sets, unlocked, globals and providers');
    eq(twitch.map(section => section.entries.map(e => e.index)),
      [[7, 2], [6], [5, 8], [4], [1, 12], [15], [3, 13, 14], [0, 9, 16], [17, 19], [10, 11], [18, 20]],
      'compose: Twitch groups channel unlocks without duplicating favourites or losing click indexes');
    const collections = ['Legendary', 'TwitchHypeTrain', 'HAHAHAlidays', 'Streamerluv',
      'StreamWithPride', 'Hindsight2020Emotes'];
    const rewards = [
      entry('tail', { source: 'Twitch Rewards', owner: 'Zulu' }),
      entry('here', { source: 'Twitch Rewards', owner: 'Room' }),
      entry('hereBits', { source: 'Twitch Bits', owner: 'room' }),
      entry('other', { source: 'Twitch Prime', owner: 'zulu' }),
      entry('train', { source: 'Twitch Hype Train' }),
      ...collections.map(owner => entry(owner, { platform: 'twitch', source: 'Twitch Rewards',
        owner: owner.toLowerCase() })).reverse(),
      entry('unassigned', { source: 'Twitch Rewards' }),
      entry('linked', { platform: 'kick', owner: 'legendary', source: 'Kick Channel' }),
    ];
    const grouped = picker('twitch', 'room', rewards);
    eq(labels(grouped), ['Room <em>· this channel</em>', 'legendary', 'Zulu', ...collections, 'Unlocked'],
      'compose: only Twitch collections leave the A-Z list, with stable spelling and order');
    eq(grouped.map(section => section.entries.map(e => e.index)),
      [[1, 2], [12], [0, 3], [10], [4, 9], [8], [7], [6], [5], [11]],
      'compose: a named train and ownerless Hype Train share a section, with no lost or repeated entries');
    eq(labels(picker('kick', 'room', rewards)), ['Room <em>· this channel</em>', 'legendary', 'Zulu', 'Emotes'],
      'compose: linked Twitch event sets stay available without extra Kick headings');
    eq(labels(FCM.pickerSections(items.slice(17), ['bttvChannel'], 'twitch', 'room')),
      ['★ Favorites', 'BTTV', 'frankerfacez'], 'compose: a provider favourite stays above its provider');
    eq(labels(picker('kick', 'room', [items[3], items[7]])), ['★ Favorites', 'Collectibles'],
      'compose: a collectible takes no owner or current marker and empty sections disappear');
    eq(labels(picker('twitch', 'room', [
      entry('one', { platform: 'twitch', channel: true, source: 'Twitch Channel' }),
      entry('two', { owner: 'Room', source: 'Twitch Follow' }),
      entry('three', { platform: 'twitch', channel: true, owner: 'Room', source: 'Twitch Bits' }),
      entry('four', { source: 'Twitch Sub' }),
    ])), ['Room <em>· this channel</em>', 'Unlocked'],
    'compose: unresolved owners and channel provider sets share one current heading');
    eq(labels(picker('twitch', 'room', [entry('linked', { owner: 'Room', platform: 'kick', channel: true })])),
      ['Room'], 'compose: an identical name on the other platform does not identify the host');
    eq(labels(picker('kick', '', [entry('x', { channel: true })])),
      ['Channel Emotes <em>· this channel</em>'], 'compose: unnamed current channel has a readable heading');
    eq(labels(picker('kick', 'room', [items[0], entry('x', { owner: 'Global' }), entry('unknown', {})])),
      ['Global', 'Global', 'Emotes'], 'compose: a channel name cannot merge into a category');
    eq(labels(picker('twitch', 'room', [entry('x', { owner: '<img src=x onerror=alert(1)>' })])),
      ['&lt;img src=x onerror=alert(1)&gt;'], 'compose: a channel cannot name itself into the picker’s markup');
    eq(labels(picker('kick', 'room', [entry('y', { owner: '<b>Room</b>', channel: true })])),
      ['&lt;b&gt;Room&lt;/b&gt; <em>· this channel</em>'], 'compose: the current title is also escaped');
    eq(FCM.allEmoteEntries().find(e => e.name === 'Slime').platform, 'twitch',
      'compose: a same-name emote retains its original platform in a linked chat');
  }

  // A label that was never a guess is not overwritten by a later arrival — the
  // first store to know still decides, which is what everything else here
  // relies on.
  {
    FCM.setEmotes('kick', 'native', {
      settledName: { url: 'https://k/one.png', source: 'Kick Global' },
    });
    FCM.setEmotes('kick', 'thirdparty', {
      settledName: { url: 'https://k/two.png', source: '7TV' },
    });
    const settled = FCM.allEmoteEntries().find((e) => e.name === 'settledName');
    eq(settled.source, 'Kick Global', 'compose: a source that was not a guess stands');
  }

  // ── Dates on the user menu ──────────────────────────────────────────────────
  //
  // The menu shows the day an account was made and the day someone started
  // following, as dates. Not "9 years ago": the day itself is the thing being
  // asked for, and a summary of it answers a different question.
  {
    // Parsed as local time, so the formatted day matches the day asked for
    // wherever this runs. A UTC instant near midnight is a different date
    // either side of the line, and that is a property of the timestamp rather
    // than of the formatting.
    const shown = FCM.shortDate('2017-03-14T12:00:00');
    ok(/2017/.test(shown), 'date: the year is there');
    ok(/14/.test(shown), 'date: the day of the month is there');
    ok(/Mar/i.test(shown), 'date: and the month, by name rather than a number');

    // Both shapes the platforms send.
    ok(/2023/.test(FCM.shortDate('2023-06-17T14:42:34.000000Z')),
      "date: Kick's microsecond timestamps parse");
    ok(/2017/.test(FCM.shortDate('2017-03-14T09:12:00Z')),
      "date: Twitch's timestamps parse");

    // Everything that is not a date renders as nothing, so the menu drops the
    // line rather than showing "Invalid Date".
    eq(FCM.shortDate(''), '', 'date: nothing from an empty value');
    eq(FCM.shortDate(null), '', 'date: nothing from a missing value');
    eq(FCM.shortDate(undefined), '', 'date: nothing from an absent value');
    eq(FCM.shortDate('not a date'), '', 'date: nothing from a value that is not one');
    eq(FCM.shortDate(0), '', 'date: nothing from a zero');
  }

  // ── Cheers ──────────────────────────────────────────────────────────────────
  //
  // Twitch has no API that spends Bits, so a Cheer has to be recognised before
  // the message is sent or the connected account posts "Cheer100" as dead text
  // and the streamer receives nothing. Everything here is about telling a real
  // Cheer apart from a word that merely ends in digits.
  const cheer = (t, p) => FCM.findCheer(t, p);
  eq(cheer('Cheer100').amount, 100, 'cheer: the amount is read off the token');
  eq(cheer('Cheer100').prefix, 'Cheer', 'cheer: and the prefix with it');
  eq(cheer('nice clutch Cheer100 gg').amount, 100, 'cheer: found anywhere in the message');
  eq(cheer('cheer250').amount, 250, 'cheer: prefixes are matched case-insensitively');
  eq(cheer('uni500 Cheer50').total, 550, 'cheer: several in one message add up');
  eq(cheer('uni500 Cheer50').tokens, 2, 'cheer: and are counted');

  // Twitch's own global list has one prefix that starts with a digit, and
  // requiring a letter meant it was never recognised: "4Head100" went out over
  // the API as ordinary text, spent no Bits and gave the streamer nothing,
  // while "Cheer100" typed a second later worked.
  eq(cheer('4Head100').amount, 100, 'cheer: a prefix that starts with a digit is still a Cheer');
  eq(cheer('4Head100').prefix, '4Head', 'cheer: and it is named correctly');

  ok(!cheer('hello123'), 'cheer: a word ending in digits is not a Cheer');
  ok(!cheer('100'), 'cheer: a bare number is not a Cheer');
  ok(!cheer('2020'), 'cheer: nor is a year');
  ok(!cheer('4Head'), 'cheer: nor a Cheermote prefix with no amount after it');
  ok(!cheer('Cheer0'), 'cheer: zero Bits is not a Cheer');
  ok(!cheer('Cheer100x'), 'cheer: the digits have to end the word');
  ok(!cheer('xCheer100'), 'cheer: and the prefix has to start it');
  ok(!cheer(''), 'cheer: an empty message has none');
  ok(!cheer('SquadW250'), 'cheer: an unknown prefix is not a Cheer');
  eq(cheer('SquadW250', ['SquadW']).amount, 250,
    "cheer: until the channel says it is one of the broadcaster's own");
  // The channel list must not lose the global prefixes everyone types.
  eq(cheer('Cheer100', [...FCM.GLOBAL_CHEERMOTES, 'SquadW']).amount, 100,
    'cheer: a channel list merged with the globals still knows Cheer');

  FCM.setEmotes('twitch', 'native', { Kappa: { url: 'https://t/kappa.png', source: 'Twitch' } });
  FCM.setEmotes('twitch', 'thirdparty', {
    PogU: { url: 'https://7tv/pogu.webp', source: '7TV' },
    // Same name in a second store: the first one wins, and it appears once.
    Kappa: { url: 'https://7tv/kappa.webp', source: '7TV' },
  });
  FCM.setEmotes('kick', 'native', { emojiKEK: { url: 'https://k/kek.png', source: 'Kick Global' } });

  const entries = FCM.allEmoteEntries();
  const names = entries.map((e) => e.name);
  eq(names.filter((n) => n === 'Kappa').length, 1, 'compose: duplicate emote names are de-duplicated');
  eq(entries.find((e) => e.name === 'Kappa').source, 'Twitch',
    'compose: the native store wins over third-party for the same name');
  ok(names.includes('PogU'), 'compose: third-party emotes are offered');
  ok(names.includes('emojiKEK'), 'compose: emotes from both platforms are offered');
  ok(entries.every((e) => e.url), 'compose: every offered emote has an image');

  // The picker groups by source, so every entry needs one.
  ok(entries.every((e) => e.source), 'compose: every emote reports a source for grouping');

  FCM.rememberChatter('twitch', 'Alice');
  FCM.rememberChatter('kick', 'alice');
  FCM.rememberChatter('twitch', 'Alice');
  const alices = FCM.recentChatters().filter((c) => c.name.toLowerCase() === 'alice');
  eq(alices.length, 2, 'compose: the same name on two platforms is two chatters');

  // ── Looking an emote up by name alone ──────────────────────────────────────
  //
  // The message box draws emotes as they are typed, and it does not know which
  // platform the message is going to, so a name is drawn if either side has it.
  ok(FCM.findEmote('Kappa'), 'compose: an emote is found by name');
  eq(FCM.findEmote('Kappa').url, 'https://t/kappa.png',
    'compose: and the native store still wins');
  ok(FCM.findEmote('emojiKEK'), 'compose: including one from the other platform');
  eq(FCM.findEmote('nothing'), null, 'compose: an unknown name finds nothing');
  eq(FCM.findEmote(''), null, 'compose: and so does no name at all');
};

// Emotes kept to hand. Stored by name rather than by url, because the same
// emote can arrive from a different provider tomorrow.
// Who a chatter is, as the worker answers it.
//
// Mostly about the two ways Twitch can say nothing. An empty follower list
// means "they do not follow" to a moderator and "you may not know" to everyone
// else, and the endpoint returns the same shape for both.
suites.profile = async function () {
  function build({ token = null, users = null, followers = null, gql = null, kick = null } = {}) {
    const calls = [];
    const sandbox = makeSandbox({
      fetch: async () => ({ ok: false }),
    });
    const FCM = load(sandbox, 'src/shared/namespace.js', 'src/shared/constants.js',
      'src/shared/util.js');
    FCM.auth = { get: async () => token };
    FCM.kickApi = { channel: async () => kick };
    FCM.getJson = async (url, init) => {
      calls.push(url);
      if (url.includes('gql.twitch.tv')) return gql;
      if (url.includes('/users?login=')) return users;
      if (url.includes('/channels/followers')) return followers;
      if (url.includes('kick.com/api/v2/channels')) return kick;
      return null;
    };
    load(sandbox, 'src/background/profile.js');
    return { FCM, calls };
  }

  const TOKEN = { accessToken: 't', clientId: 'c', userId: '1' };
  const USER = { data: [{ id: '99', login: 'viewer', display_name: 'Viewer',
    created_at: '2017-03-14T09:12:00Z', broadcaster_type: 'affiliate' }] };

  // A moderator looking at somebody who does not follow is told exactly that.
  {
    const { FCM } = build({ token: TOKEN, users: USER, followers: { total: 5000, data: [] } });
    const p = await FCM.lookupProfile('twitch', 'viewer', '123', true);
    eq(p.followedReason, 'not-following',
      'profile: an empty list means they do not follow, to someone who can see the list');
    eq(p.followedAt, '', 'profile: and carries no date');
  }

  // The same empty list to somebody who cannot moderate means nothing at all.
  {
    const { FCM } = build({ token: TOKEN, users: USER, followers: { total: 5000, data: [] } });
    const p = await FCM.lookupProfile('twitch', 'viewer', '123', false);
    eq(p.followedReason, 'not-a-moderator',
      'profile: the same empty list tells a non-moderator nothing');
  }

  // A real follow date is read straight through.
  {
    const { FCM } = build({
      token: TOKEN, users: USER,
      followers: { total: 5000, data: [{ followed_at: '2021-11-05T00:00:00Z' }] },
    });
    const p = await FCM.lookupProfile('twitch', 'viewer', '123', false);
    eq(p.followedAt, '2021-11-05T00:00:00Z', 'profile: a follow date is reported');
    eq(p.followedReason, '', 'profile: with no reason alongside it');
  }

  // An entry with no date in it must not read as a silent success.
  {
    const { FCM } = build({ token: TOKEN, users: USER, followers: { total: 1, data: [{}] } });
    const p = await FCM.lookupProfile('twitch', 'viewer', '123', true);
    eq(p.followedAt, '', 'profile: a malformed entry yields no date');
    ok(p.followedReason, 'profile: and still says why the line is empty');
  }

  // With a token, Helix carries the join date, so GraphQL is not called at all.
  {
    const { FCM, calls } = build({ token: TOKEN, users: USER, followers: { total: 0, data: [] } });
    await FCM.lookupProfile('twitch', 'viewer', '123', false);
    ok(!calls.some((u) => u.includes('gql.twitch.tv')),
      'profile: a connected account costs one lookup, not two');
  }

  // Without one, GraphQL still gives the join date.
  {
    const { FCM, calls } = build({
      gql: { data: { user: { login: 'viewer', displayName: 'Viewer', createdAt: '2016-01-02T00:00:00Z' } } },
    });
    const p = await FCM.lookupProfile('twitch', 'viewer', '123', false);
    eq(p.createdAt, '2016-01-02T00:00:00Z', 'profile: the join date needs no account');
    eq(p.followedReason, 'not-connected', 'profile: the follow date says it does');
    ok(calls.some((u) => u.includes('gql.twitch.tv')), 'profile: and it came from GraphQL');
  }

  // Nobody by that name.
  {
    const { FCM } = build({ gql: { data: { user: null } } });
    eq((await FCM.lookupProfile('twitch', 'nobody', '123', false)).reason, 'not-found',
      'profile: an unknown name is reported as such');
  }

  // Answers that stop being true must not be remembered. Signing in should not
  // leave the menu telling you to sign in for the next half hour.
  {
    const { FCM, calls } = build({
      gql: { data: { user: { login: 'viewer', createdAt: '2016-01-02T00:00:00Z' } } },
    });
    await FCM.lookupProfile('twitch', 'viewer', '123', false);
    const first = calls.length;
    await FCM.lookupProfile('twitch', 'viewer', '123', false);
    ok(calls.length > first, 'profile: a not-connected answer is asked again, not cached');
  }

  // A complete answer is cached, so clicking through a conversation is cheap.
  {
    const { FCM, calls } = build({
      token: TOKEN, users: USER,
      followers: { total: 1, data: [{ followed_at: '2021-11-05T00:00:00Z' }] },
    });
    await FCM.lookupProfile('twitch', 'viewer', '123', true);
    const first = calls.length;
    await FCM.lookupProfile('twitch', 'viewer', '123', true);
    eq(calls.length, first, 'profile: a complete answer is served from cache');
    // ...but not across channels, because the follow date is about the pair.
    await FCM.lookupProfile('twitch', 'viewer', '456', true);
    ok(calls.length > first, 'profile: and a different channel is a different question');
  }

  // Kick answers everything publicly.
  {
    const { FCM } = build({
      kick: { username: 'zJOEYzZ', created_at: '2023-06-17T14:41:43.000000Z',
        following_since: '2023-06-17T14:42:34.000000Z', subscribed_for: 7 },
    });
    const p = await FCM.lookupProfile('kick', 'zJOEYzZ', 'xqc', false);
    eq(p.createdAt, '2023-06-17T14:41:43.000000Z', 'profile: Kick gives the join date');
    eq(p.followedAt, '2023-06-17T14:42:34.000000Z', 'profile: and the follow date, to anyone');
    eq(p.subscribedMonths, 7, 'profile: and how long they have subscribed');
  }

  // A name that is not one is refused before any request is made.
  {
    const { FCM, calls } = build({});
    eq((await FCM.lookupProfile('twitch', '', '123', false)).reason, 'bad-request',
      'profile: an empty name is refused');
    eq((await FCM.lookupProfile('nope', 'viewer', '123', false)).reason, 'bad-request',
      'profile: so is a platform that does not exist');
    eq(calls.length, 0, 'profile: and neither costs a request');
  }
};

suites.favourites = function () {
  const sandbox = makeSandbox({
    chrome: { storage: { sync: { get: async () => ({}) } } },
    document: { ...stubDocument(), querySelector: () => null },
  });
  const FCM = load(sandbox, ...SHARED, 'src/content/render.js', 'src/content/compose.js');

  eq(FCM.DEFAULT_SETTINGS.favouriteEmotes, [], 'favourites: none to begin with');
  ok(FCM.FAVOURITE_EMOTE_LIMIT > 0, 'favourites: the list is bounded');

  // The ordering the picker and the autocomplete both read.
  const order = (list, names) => {
    FCM.setViewSettings({ ...FCM.DEFAULT_SETTINGS, favouriteEmotes: list });
    const isFav = (n) => (FCM.view.settings.favouriteEmotes || []).indexOf(n) !== -1;
    return names.slice().sort((a, b) => {
      const fa = isFav(a);
      const fb = isFav(b);
      if (fa !== fb) return fa ? -1 : 1;
      return a.localeCompare(b);
    });
  };
  eq(order([], ['Kappa', 'KappaPride', 'KappaRoss']), ['Kappa', 'KappaPride', 'KappaRoss'],
    'favourites: alphabetical when nothing is starred');
  eq(order(['KappaRoss'], ['Kappa', 'KappaPride', 'KappaRoss']),
    ['KappaRoss', 'Kappa', 'KappaPride'],
    'favourites: a starred emote sorts ahead of the rest');
  eq(order(['KappaRoss', 'Kappa'], ['Kappa', 'KappaPride', 'KappaRoss']),
    ['Kappa', 'KappaRoss', 'KappaPride'],
    'favourites: several starred ones keep their own alphabetical order');

  // Settings round-trip, which is what makes them survive a reload.
  FCM.setViewSettings({ ...FCM.DEFAULT_SETTINGS, favouriteEmotes: ['A', 'B'] });
  eq(FCM.view.settings.favouriteEmotes, ['A', 'B'], 'favourites: they reach the view settings');
  FCM.setViewSettings({ ...FCM.DEFAULT_SETTINGS });
  eq(FCM.view.settings.favouriteEmotes, [], 'favourites: and clear again');
};

// A reply has to land in the chat the person actually spoke in. The routing
// itself lives in the overlay, but it is driven entirely by the platform that
// compose.js reports, so that is what gets pinned down here.
suites.reply = function () {
  function fakeEl(tag = 'div') {
    const node = {
      tagName: tag.toUpperCase(),
      children: [],
      dataset: {}, style: {}, innerHTML: '', textContent: '',
      value: '', selectionStart: 0, placeholder: '',
      clientHeight: 400, offsetHeight: 40,
      appendChild(c) { this.children.push(c); return c; },
      addEventListener() {}, removeEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      focus() {}, remove() {}, closest() { return null; },
      setSelectionRange(a) { this.selectionStart = a; },
      getBoundingClientRect() { return { left: 0, top: 0, width: 240, height: 120 }; },
    };
    const classes = new Set();
    node.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
    };
    Object.defineProperty(node, 'className', {
      get: () => [...classes].join(' '),
      set: (v) => { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    });
    return node;
  }

  const sandbox = makeSandbox({
    chrome: { storage: { sync: { get: async () => ({}) } } },
    document: { createElement: (t) => fakeEl(t) },
    window: { getSelection: () => null },
  });
  const FCM = load(sandbox, ...SHARED, 'src/content/render.js', 'src/content/compose.js');
  FCM.setViewSettings(FCM.DEFAULT_SETTINGS);
  FCM.setEmotes('twitch', 'thirdparty', { PogU: { url: 'https://7tv/pogu.webp', source: '7TV' } });

  const replies = [];
  const inputEl = fakeEl('input');
  const compose = FCM.createCompose({
    panel: fakeEl(), inputEl, feedEl: fakeEl(), emoteBtn: fakeEl('button'),
    toast: () => {},
    onReplyTo: (platform, name) => replies.push({ platform, name }),
  });

  // 1. Replying from the username menu reports the platform that person is on.
  compose.insertMention('KickViewer', 'kick');
  eq(replies.pop(), { platform: 'kick', name: 'KickViewer' },
    'reply: the menu reply names the platform the person spoke on');
  eq(inputEl.value, '@KickViewer ', 'reply: the mention is inserted');

  compose.insertMention('TwitchViewer', 'twitch');
  eq(replies.pop(), { platform: 'twitch', name: 'TwitchViewer' },
    'reply: the other direction reports Twitch');
  eq(inputEl.value, '@KickViewer @TwitchViewer ',
    'reply: a second reply is appended, so both people are addressed');

  // Two different people is the case that appending is for. The same person
  // twice never is — and the menu is easy to reach twice, because the only sign
  // the first press worked is a reply bar above the box.
  compose.insertMention('KickViewer', 'kick');
  eq(inputEl.value, '@KickViewer @TwitchViewer ',
    'reply: replying to the same person again does not name them a second time');
  eq(replies.pop(), { platform: 'kick', name: 'KickViewer' },
    'reply: though it does point the reply back at them');

  // 2. Completing a @name from the suggestion list scopes it the same way.
  FCM.rememberChatter('kick', 'kekwenjoyer');
  inputEl.value = '@kekw';
  inputEl.selectionStart = 5;
  replies.length = 0;
  const tab = { key: 'Tab', preventDefault() {} };
  // The input handler is wired to the real element, so drive it directly.
  compose.updateAutocomplete();
  ok(compose.isPopupOpen(), 'reply: the mention list opens for @kekw');
  ok(compose.handleKey(tab), 'reply: Tab completes from the mention list');
  eq(inputEl.value, '@kekwenjoyer ', 'reply: Tab inserted the full name');
  eq(replies.pop(), { platform: 'kick', name: 'kekwenjoyer' },
    'reply: an autocompleted mention scopes the send to that person\'s platform');

  // 3. Completing an emote is not addressing anyone, so it must not scope.
  inputEl.value = ':pog';
  inputEl.selectionStart = 4;
  replies.length = 0;
  compose.updateAutocomplete();
  ok(compose.isPopupOpen(), 'reply: the emote list opens for :pog');
  compose.handleKey(tab);
  eq(inputEl.value, 'PogU ', 'reply: Tab inserted the emote');
  eq(replies.length, 0, 'reply: completing an emote does not scope the send');

  // 4. A mention with no platform (typed by hand, never completed) cannot be
  //    attributed, so it leaves the targets alone.
  replies.length = 0;
  compose.insertMention('SomeoneTypedByHand');
  eq(replies.length, 0, 'reply: an unattributed mention does not scope the send');

  // 5. Completing after the caret has moved.
  //
  // The list stays open while the caret moves, and the completion used to take
  // its start from the trigger and its end from wherever the caret now was.
  // When those two no longer met, whatever lay between them was duplicated:
  // one press of the left arrow left a stray letter behind, and Home repeated
  // the whole message.
  {
    inputEl.value = 'hey :Pog';
    inputEl.selectionStart = 8;
    compose.updateAutocomplete();
    ok(compose.isPopupOpen(), 'reply: the emote list opens mid-message');
    // The caret moves on its own, without editing.
    compose.handleKey({ key: 'ArrowLeft', preventDefault() {} });
    inputEl.selectionStart = 7;
    ok(!compose.isPopupOpen(),
      'reply: moving the caret closes a list describing a query it has left');
    compose.handleKey(tab);
    eq(inputEl.value, 'hey :Pog',
      'reply: so Tab cannot splice a completion around the wrong pair of offsets');
  }
  {
    inputEl.value = 'hey :Pog';
    inputEl.selectionStart = 8;
    compose.updateAutocomplete();
    compose.handleKey({ key: 'Home', preventDefault() {} });
    inputEl.selectionStart = 0;
    compose.handleKey(tab);
    eq(inputEl.value, 'hey :Pog', 'reply: and Home cannot make it repeat the message');
  }
  // The ordinary completion still works, from the middle of a sentence as well
  // as the end.
  {
    inputEl.value = 'hey :Pog';
    inputEl.selectionStart = 8;
    compose.updateAutocomplete();
    compose.handleKey(tab);
    eq(inputEl.value, 'hey PogU ', 'reply: an ordinary completion is unaffected');
  }
  {
    inputEl.value = 'a :Pog b';
    inputEl.selectionStart = 6;
    compose.updateAutocomplete();
    compose.handleKey(tab);
    contains(inputEl.value, 'a PogU',
      'reply: completing mid-sentence replaces only the word being typed');
    contains(inputEl.value, 'b', 'reply: and leaves what came after it alone');
  }

  // 6. A word ends at any whitespace, not only at the space character.
  //
  // The scan back to a trigger stopped at ' ' alone, so a no-break space or a
  // tab let it run on into the word before and read the two as one query. A
  // query can only match across whitespace when a name has some in it, so these
  // do — which is what makes where the scan stops visible from here.
  {
    FCM.setEmotes('twitch', 'thirdparty', {
      'Nb Space': { url: 'https://7tv/nb.webp', source: '7TV' },
      'Nb\tSpace': { url: 'https://7tv/tab.webp', source: '7TV' },
    });
    inputEl.value = ':Nb Sp';
    inputEl.selectionStart = inputEl.value.length;
    compose.updateAutocomplete();
    ok(!compose.isPopupOpen(), 'reply: a no-break space ends the word being completed, the way a space does');
    inputEl.value = ':Nb\tSp';
    inputEl.selectionStart = inputEl.value.length;
    compose.updateAutocomplete();
    ok(!compose.isPopupOpen(), 'reply: and so does a tab');
    inputEl.value = 'hey :Nb';
    inputEl.selectionStart = inputEl.value.length;
    compose.updateAutocomplete();
    ok(compose.isPopupOpen(), 'reply: while a query that stops short of the whitespace still finds them');
  }

  // The page's streamer is addressable before any chat/history arrives.
  for (const platform of FCM.PLATFORMS) {
    FCM.resetChannelView();
    const panel = fakeEl();
    const input = fakeEl('input');
    const addressed = [];
    const c = FCM.createCompose({
      panel, inputEl: input, feedEl: fakeEl(), emoteBtn: fakeEl(), toast() {},
      hostPlatform: platform, hostChannel: 'quiet_streamer',
      onReplyTo: (p, name) => addressed.push({ platform: p, name }),
    });
    const popup = panel.children[0];
    function suggest(text) {
      input.value = text;
      input.selectionStart = text.length;
      c.updateAutocomplete();
    }
    suggest('hello @QUI');
    ok(c.isPopupOpen(), 'streamer mention: empty ' + platform + ' chat offers the host');
    c.handleKey(tab);
    eq(input.value, 'hello @quiet_streamer ', 'streamer mention: Tab preserves preceding text');
    eq(addressed.pop(), { platform, name: 'quiet_streamer' },
      'streamer mention: completion scopes the reply to the host platform');
    eq(FCM.recentChatters(), [], 'streamer mention: suggestions do not invent chat activity');
    suggest('@unrelated');
    ok(!c.isPopupOpen(), 'streamer mention: an unrelated prefix does not offer the host');
    suggest('@');
    ok(!c.isPopupOpen(), 'streamer mention: a bare trigger still waits for a letter');

    // A host who later speaks appears once, with their learned display casing.
    FCM.rememberChatter(platform, 'Quiet_Streamer', '#123456');
    const other = FCM.otherPlatform(platform);
    FCM.rememberChatter(other, 'quiet_streamer');
    suggest('@quiet_');
    eq((popup.innerHTML.match(/class="fcm-ac-name"/g) || []).length, 2,
      'streamer mention: de-duplicates on this platform but keeps the other platform');
    c.handleKey(tab);
    eq(input.value, '@Quiet_Streamer ', 'streamer mention: retains the known display name');
    eq(FCM.chatterColor(platform, 'quiet_streamer'), '#123456',
      'streamer mention: preserves the learned name colour');
    suggest('@quiet_');
    c.handleKey({ key: 'ArrowDown', preventDefault() {} });
    c.handleKey(tab);
    eq(addressed.pop(), { platform: other, name: 'quiet_streamer' },
      'streamer mention: the same name on the other platform still routes there');

    // More matching chatters than fit in the list cannot crowd the host out,
    // even after their real chat entry has been evicted from the bounded cache.
    for (let i = 0; i < 220; i++) FCM.rememberChatter(platform, 'quiet_viewer' + i);
    suggest('@quiet_');
    eq((popup.innerHTML.match(/class="fcm-ac-name"/g) || []).length, 15,
      'streamer mention: keeps the existing suggestion limit');
    c.handleKey(tab);
    eq(input.value, '@quiet_streamer ', 'streamer mention: host remains the first match after eviction');

    // A new composer belongs to a new page, never the previous host.
    FCM.resetChannelView();
    const next = FCM.createCompose({
      panel: fakeEl(), inputEl: input, feedEl: fakeEl(), emoteBtn: fakeEl(), toast() {},
      hostPlatform: platform, hostChannel: 'next_streamer',
    });
    input.value = '@quiet_'; input.selectionStart = input.value.length;
    next.updateAutocomplete();
    ok(!next.isPopupOpen(), 'streamer mention: navigation drops the previous host');
    input.value = '@next'; input.selectionStart = input.value.length;
    next.updateAutocomplete(); next.handleKey(tab);
    eq(input.value, '@next_streamer ', 'streamer mention: navigation offers the new host');
  }
  // A missing/unsupported page context still allows ordinary chatter mentions.
  for (const context of [{}, { hostPlatform: 'twitch' },
    { hostPlatform: 'unsupported', hostChannel: 'quiet_streamer' }]) {
    FCM.resetChannelView();
    FCM.rememberChatter('kick', 'QuietViewer');
    const input = fakeEl('input');
    const c = FCM.createCompose({
      panel: fakeEl(), inputEl: input, feedEl: fakeEl(), emoteBtn: fakeEl(), toast() {}, ...context,
    });
    input.value = '@quiet'; input.selectionStart = input.value.length;
    c.updateAutocomplete(); c.handleKey(tab);
    eq(input.value, '@QuietViewer ', 'streamer mention: optional host context preserves existing callers');
  }
  const overlaySource = fs.readFileSync(path.join(ROOT, 'src/content/overlay.js'), 'utf8');
  ok(/FCM\.createCompose\(\{[\s\S]*?hostChannel: channel,/.test(overlaySource),
    'streamer mention: the overlay passes the current page channel to the composer');

  // Picking from the picker inserts at the caret rather than over a query, and
  // needs a separator in front of it or the name is not an emote at all: after
  // typing "gg", picking one produced "ggPogU", which went out as that literal
  // text. That path draws a real grid and cannot be reached through this stub,
  // so it is exercised against a browser in tests/harness.html instead.
};

// The composer's box is a contenteditable dressed as an input, and where its
// caret is has to be read from a selection on the other side of a shadow root.
// Browsers see through that boundary in different ways. Chrome's shadow root
// has a selection of its own, which is read exactly as it always was, and the
// standard way is never asked there. Everywhere else the standard way goes
// first, and this is where it is shown to find the caret, and to hand over to
// the page's selection wherever it has nothing to say.
suites.emoteinput = function () {
  let pageSelection = null;
  // The document this script was loaded into: the tab's.
  const scriptDocument = { getSelection: () => pageSelection };
  const FCM = load(makeSandbox({ document: scriptDocument, Event: class { constructor(type) { this.type = type; } } }),
    'src/shared/namespace.js', 'src/content/emote-input.js');

  // A box in a shadow root, holding text and emote pictures, made into the
  // input the composer talks to. `setup` gives it selections to be read from.
  function makeBox(parts, setup) {
    const el = {
      nodeType: 1,
      nodeName: 'DIV',
      childNodes: [],
      classList: { toggle() {} },
      addEventListener() {},
      getAttribute: () => null,
      setAttribute() {},
      contains: (node) => node === el || el.childNodes.includes(node),
    };
    el.childNodes = parts.map((part) => (typeof part === 'string'
      ? { nodeType: 3, nodeName: '#text', nodeValue: part }
      : { nodeType: 1, nodeName: 'IMG', alt: part.emote, classList: { contains: (c) => c === 'fcm-input-emote' } }));
    const root = { nodeType: 11, contains: (node) => node === root || el.contains(node) };
    el.getRootNode = () => root;
    if (setup) setup(el, root);
    FCM.makeEmoteInput(el);
    return el;
  }
  const caretAt = (node, offset) => ({
    rangeCount: 1,
    getRangeAt: () => ({ startContainer: node, startOffset: offset }),
  });
  const noSelection = { rangeCount: 0, getRangeAt: () => null };
  // Where a selection inside a shadow root is reported from outside it, by a
  // browser that does not look in: the host.
  const host = { nodeType: 1, nodeName: 'DIV' };

  // ── Spaces ──
  {
    const el = makeBox(['hi', ' there ', { emote: 'PogU' }]);
    eq(el.value, 'hi there PogU', 'emoteinput: a no-break space in the box reads as a plain space');
    eq(el.value.length, 'hi'.length + ' there '.length + 'PogU'.length,
      'emoteinput: one for one, so an offset counted from the nodes still lands on the same character');
  }

  // ── Chrome: the shadow root's own selection, and nothing else ──
  //
  // Chromium gives a shadow root a selection of its own, and the caret has
  // always been read from it. Chrome from 137 has getComposedRanges as well,
  // and it is never asked there. So each Chrome box below also has a document
  // whose standard call would give a different answer, inside the box, and a
  // page selection, and notes every time anything reaches for any of them.
  function chromeBox(parts, rootSelection, composedAt) {
    const reached = [];
    const standard = (box) => ({
      ...caretAt(host, 0),
      getComposedRanges: () => { reached.push('getComposedRanges'); return [composedAt(box)]; },
    });
    const el = makeBox(parts, (box, root) => {
      root.getSelection = () => rootSelection(box);
      Object.defineProperty(box, 'ownerDocument', {
        configurable: true,
        get() {
          reached.push('ownerDocument');
          return { getSelection: () => standard(box) };
        },
      });
      pageSelection = {
        get rangeCount() { reached.push('page selection'); return 0; },
        getRangeAt: () => null,
        getComposedRanges: () => { reached.push('page getComposedRanges'); return [composedAt(box)]; },
      };
    });
    // Only what reading the caret reaches for, not what making the input did.
    reached.length = 0;
    return { el, reached };
  }
  {
    const { el, reached } = chromeBox(['hi ', { emote: 'PogU' }, ' there'],
      (box) => caretAt(box.childNodes[2], 3),
      (box) => ({ startContainer: box.childNodes[0], startOffset: 1 }));
    eq(el.selectionStart, 10,
      "emoteinput: Chrome reads the caret from the shadow root's own selection, emotes counted by name");
    eq(reached, [],
      "emoteinput: without asking getComposedRanges, or even looking at the document or the page's selection, though all are there");
  }
  {
    const { el, reached } = chromeBox(['hi', ' there'],
      () => noSelection,
      (box) => ({ startContainer: box.childNodes[1], startOffset: 2 }));
    eq([el.selectionStart, reached], [8, []],
      'emoteinput: with nothing selected in the root, Chrome puts the caret at the end as it always did, whatever the standard call would say');
  }
  {
    const { el, reached } = chromeBox(['hi', ' there'],
      () => caretAt(host, 0),
      (box) => ({ startContainer: box.childNodes[0], startOffset: 1 }));
    eq([el.selectionStart, reached], [8, []],
      "emoteinput: and with the root's selection outside the box, at the end too, the standard call still unasked");
  }
  {
    // A standard call that throws for any argument at all, so that being asked
    // could not pass quietly.
    const el = makeBox(['hi', ' there'], (box, root) => {
      root.getSelection = () => caretAt(box.childNodes[1], 3);
      box.ownerDocument = { getSelection: () => ({ getComposedRanges: () => { throw new Error('asked on Chrome'); } }) };
    });
    let read = null;
    let threw = null;
    try { read = el.selectionStart; } catch (e) { threw = e.message; }
    eq([read, threw], [5, null], 'emoteinput: a standard call that would throw if asked changes nothing on Chrome');
  }

  // ── Firefox: no selection of the root's own ──
  {
    // Before 142: no standard call, but the document's selection reaches into
    // the root by itself.
    const el = makeBox(['hi', ' there'], (box) => {
      box.ownerDocument = { getSelection: () => caretAt(box.childNodes[1], 1) };
      pageSelection = caretAt(box.childNodes[1], 1);
    });
    eq(el.selectionStart, 3,
      "emoteinput: without the standard call, Firefox reads the page's own selection, as it always did");
  }
  {
    // From 142: the standard call.
    const asked = [];
    let boxRoot = null;
    const el = makeBox(['hi ', { emote: 'PogU' }, ' there'], (box, root) => {
      boxRoot = root;
      pageSelection = noSelection;
      box.ownerDocument = {
        getSelection: () => ({
          ...noSelection,
          getComposedRanges: (options) => {
            asked.push(options);
            return [{ startContainer: box.childNodes[2], startOffset: 3 }];
          },
        }),
      };
    });
    eq(el.selectionStart, 10,
      'emoteinput: with the standard call, Firefox finds the caret through getComposedRanges, emotes counted by name');
    ok(asked.length === 1 && asked[0].shadowRoots.length === 1 && asked[0].shadowRoots[0] === boxRoot,
      "emoteinput: asked once, with the box's own shadow root, which is what lets it see inside");
  }
  {
    const el = makeBox(['hi', ' there'], (box) => {
      pageSelection = caretAt(box.childNodes[1], 5);
      box.ownerDocument = {
        getSelection: () => ({
          ...caretAt(box.childNodes[1], 5),
          getComposedRanges: () => [{ startContainer: box.childNodes[0], startOffset: 1 }],
        }),
      };
    });
    eq(el.selectionStart, 1, "emoteinput: where both reach inside, Firefox takes the standard call's answer first");
  }

  // ── Firefox: handing over to the page's selection ──
  {
    const el = makeBox(['hi', ' there'], (box) => {
      pageSelection = caretAt(box.childNodes[1], 2);
      box.ownerDocument = {
        getSelection: () => ({
          getComposedRanges: (...roots) => {
            if (!roots.every((r) => r && r.nodeType === 11)) {
              throw new TypeError("parameter 1 is not of type 'ShadowRoot'");
            }
            return [];
          },
        }),
      };
    });
    eq(el.selectionStart, 4,
      'emoteinput: a browser that only takes the older argument list is passed over without a throw');
  }
  {
    const el = makeBox(['hi', ' there'], (box) => {
      pageSelection = caretAt(box.childNodes[0], 1);
      box.ownerDocument = { getSelection: () => ({ getComposedRanges: () => [{ startContainer: host, startOffset: 0 }] }) };
    });
    eq(el.selectionStart, 1,
      "emoteinput: an answer that stops at the shadow host is passed over for the page's selection, which sees inside");
  }
  {
    const el = makeBox(['hi', ' there'], (box) => {
      pageSelection = caretAt(box.childNodes[1], 5);
      box.ownerDocument = { getSelection: () => ({ getComposedRanges: () => [] }) };
    });
    eq(el.selectionStart, 7, 'emoteinput: and so is an answer with no range in it');
  }
  {
    let pageAsked = 0;
    const el = makeBox(['hello'], (box) => {
      pageSelection = { ...noSelection, getComposedRanges: () => { pageAsked++; return []; } };
      box.ownerDocument = {
        getSelection: () => ({ getComposedRanges: () => [{ startContainer: box.childNodes[0], startOffset: 4 }] }),
      };
    });
    eq([el.selectionStart, pageAsked], [4, 0],
      'emoteinput: popped out, the selection asked is the one of the window the box is in, not the tab it started in');
  }
  {
    const el = makeBox(['hi'], (box) => {
      pageSelection = noSelection;
      box.ownerDocument = { getSelection: () => ({ ...noSelection, getComposedRanges: () => [] }) };
    });
    eq(el.selectionStart, 2, 'emoteinput: with no selection anywhere, the caret is at the end, as before');
  }

  // ── Putting the caret back ──
  //
  // Every write ends in setCaret: setSelectionRange (a completion, the picker,
  // a reply), an emote drawn once its name is finished, and a paste. Here the
  // documents keep selections the way browsers do in the one respect that
  // matters — Gecko's quietly ignores a range whose nodes are in another
  // document — and the box really is rebuilt when it is written, with a caret
  // that was inside a removed child falling back onto the box, as a live range
  // does. So a caret put in the wrong selection is not simply lost from view:
  // it is the caret in the right one sitting at the start.
  {
    const selections = [];
    const makeSelection = (accepts) => {
      const sel = {
        ranges: [],
        refused: 0,
        get rangeCount() { return this.ranges.length; },
        getRangeAt(i) { return this.ranges[i]; },
        removeAllRanges() { this.ranges = []; },
        addRange(range) {
          if (!accepts(range)) { this.refused++; return; }
          this.ranges = [range];
        },
        getComposedRanges() { return this.ranges.slice(); },
      };
      selections.push(sel);
      return sel;
    };
    const rangeFrom = (doc) => () => ({
      madeBy: doc,
      setStart(node, offset) { this.startContainer = node; this.startOffset = offset; },
      setEnd(node, offset) { this.endContainer = node; this.endOffset = offset; },
    });
    // A document as Gecko keeps its selection.
    const geckoDocument = (doc) => {
      const sel = makeSelection((range) => range.startContainer.ownerDocument === doc);
      Object.assign(doc, { selection: sel, getSelection: () => sel, createRange: rangeFrom(doc) });
      return doc;
    };
    const text = (value, owner) => ({ nodeType: 3, nodeName: '#text', nodeValue: value, ownerDocument: owner });
    // What writeValue builds with: the script's own document, whose nodes the
    // box adopts as they go in.
    const saved = { ...scriptDocument };
    Object.assign(geckoDocument(scriptDocument), {
      createDocumentFragment: () => ({ childNodes: [], appendChild(node) { this.childNodes.push(node); } }),
      createTextNode: (value) => text(value, scriptDocument),
      createElement: (name) => {
        const node = { nodeType: 1, nodeName: String(name).toUpperCase(), ownerDocument: scriptDocument, className: '' };
        node.classList = { contains: (c) => node.className.split(' ').includes(c) };
        return node;
      },
    });
    FCM.findEmote = (name) => (name === 'LUL' ? { url: 'https://cdn.example/lul.webp' } : null);

    function writableBox(owner, value, rootSelection) {
      const listeners = {};
      const el = {
        nodeType: 1,
        nodeName: 'DIV',
        childNodes: [text(value, owner)],
        classList: { toggle() {} },
        getAttribute: () => null,
        setAttribute() {},
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
        dispatchEvent(event) { (listeners[event.type] || []).forEach((fn) => fn(event)); return true; },
        contains: (node) => node === el || el.childNodes.includes(node),
        replaceChildren(frag) {
          const removed = el.childNodes;
          el.childNodes = frag.childNodes.slice();
          el.childNodes.forEach((node) => { node.ownerDocument = owner; });
          selections.forEach((sel) => sel.ranges.forEach((range) => {
            if (removed.includes(range.startContainer)) Object.assign(range, { startContainer: el, startOffset: 0 });
          }));
        },
      };
      const reached = [];
      Object.defineProperty(el, 'ownerDocument', { get() { reached.push('ownerDocument'); return owner; } });
      const root = { nodeType: 11, contains: (node) => node === root || el.contains(node) };
      if (rootSelection) root.getSelection = () => rootSelection;
      el.getRootNode = () => root;
      FCM.makeEmoteInput(el);
      reached.length = 0;
      return { el, reached };
    }
    const caretIn = (sel) => sel.ranges.map((r) => [r.startContainer.nodeValue === undefined ? 'box' : r.startContainer.nodeValue, r.startOffset]);

    // Firefox, popped out: the box is in the pop-out window's document, and
    // this script's document is still the tab's.
    {
      const pip = geckoDocument({});
      const { el } = writableBox(pip, 'hi there');
      el.setSelectionRange(3);
      eq([caretIn(pip.selection), el.selectionStart, scriptDocument.selection.refused], [[['hi there', 3]], 3, 0],
        "emoteinput: popped out on Firefox, setSelectionRange puts the caret in the pop-out window's selection, not the tab's");
    }
    {
      const pip = geckoDocument({});
      const { el } = writableBox(pip, 'hi LUL ');
      pip.selection.ranges = [{ startContainer: el.childNodes[0], startOffset: 7 }];
      el.dispatchEvent({ type: 'input' });
      eq(el.childNodes.map((n) => n.nodeName), ['#text', 'IMG', '#text'], 'emoteinput: (popped out, a finished emote name is drawn)');
      eq([caretIn(pip.selection), el.selectionStart], [[[' ', 1]], 7],
        'emoteinput: and the caret goes back to just after it, rather than to the start of the box');
    }
    {
      const pip = geckoDocument({});
      const { el } = writableBox(pip, 'hello world');
      pip.selection.ranges = [{ startContainer: el.childNodes[0], startOffset: 5 }];
      el.dispatchEvent({ type: 'paste', clipboardData: { getData: () => ' there' }, preventDefault() {} });
      eq([el.value, caretIn(pip.selection), el.selectionStart], ['hello there world', [['hello there world', 11]], 11],
        'emoteinput: and after a paste, the caret is at the end of what was pasted');
    }
    // Firefox, in the tab: the box's document and this script's are one.
    {
      scriptDocument.selection.ranges = [];
      const { el } = writableBox(scriptDocument, 'hi there');
      el.setSelectionRange(5);
      eq([caretIn(scriptDocument.selection), el.selectionStart], [[['hi there', 5]], 5],
        'emoteinput: on Firefox in the tab, the caret goes into the tab\'s selection, as it always did');
    }
    // Chrome: the shadow root's own selection, written exactly as before.
    {
      const rootSelection = makeSelection(() => true);
      const { el, reached } = writableBox(scriptDocument, 'hi LUL ', rootSelection);
      el.setSelectionRange(2);
      eq([caretIn(rootSelection), rootSelection.ranges[0].madeBy === scriptDocument, reached], [[['hi LUL ', 2]], true, []],
        "emoteinput: Chrome puts the caret in the shadow root's own selection, with a range from this script's document, never looking at the box's");
      rootSelection.ranges = [{ startContainer: el.childNodes[0], startOffset: 7 }];
      el.dispatchEvent({ type: 'input' });
      eq([caretIn(rootSelection), el.selectionStart, reached], [[[' ', 1]], 7, []],
        'emoteinput: and after drawing an emote, the same way');
    }

    delete FCM.findEmote;
    Object.keys(scriptDocument).forEach((key) => { delete scriptDocument[key]; });
    Object.assign(scriptDocument, saved);
  }
};

// The OAuth flow redirects through the platforms' own login pages, which the
// content script matches. Mounting a chat overlay on top of a sign-in form is
// never right, so those paths must not read as channels.
suites.authpages = function () {
  const FCM = load(makeSandbox(), ...SHARED, 'src/background/discovery.js');

  const twitchNonChannels = [
    'login', 'signup', 'logout', 'oauth2', 'authorize', 'connect', 'activate',
    'settings', 'directory', 'dashboard', 'checkout', 'subscribe',
  ];
  twitchNonChannels.forEach((path) => {
    ok(FCM.TWITCH_RESERVED.has(path), `authpages: twitch.tv/${path} is not treated as a channel`);
    eq(FCM.slugFromUrl(`https://www.twitch.tv/${path}`, 'twitch'), null,
      `authpages: twitch.tv/${path} yields no counterpart candidate`);
  });

  const kickNonChannels = ['login', 'signup', 'logout', 'oauth', 'authorize', 'account', 'verify'];
  kickNonChannels.forEach((path) => {
    ok(FCM.KICK_RESERVED.has(path), `authpages: kick.com/${path} is not treated as a channel`);
    eq(FCM.slugFromUrl(`https://kick.com/${path}`, 'kick'), null,
      `authpages: kick.com/${path} yields no counterpart candidate`);
  });

  // Real channels must still work — the guard must not be over-broad.
  ['somechannel', 'xqc', 'a_streamer', 'logan'].forEach((name) => {
    ok(!FCM.TWITCH_RESERVED.has(name), `authpages: twitch.tv/${name} is still a channel`);
    eq(FCM.slugFromUrl(`https://www.twitch.tv/${name}`, 'twitch'), name,
      `authpages: twitch.tv/${name} still resolves`);
  });

  // Names that merely start with a reserved word are not reserved.
  ['loginbob', 'connorlogin', 'signupguy'].forEach((name) => {
    ok(!FCM.TWITCH_RESERVED.has(name), `authpages: ${name} is a channel, not a reserved page`);
  });

  // And the per-site URL parsers agree.
  ['twitch', 'kick'].forEach((id) => {
    const sandbox = makeSandbox({
      location: { hostname: id === 'twitch' ? 'www.twitch.tv' : 'kick.com', pathname: '/' },
      document: { querySelector: () => null, querySelectorAll: () => [] },
      window: {},
    });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    ['/login', '/signup', '/oauth2/authorize'].forEach((path) => {
      sandbox.location.pathname = path;
      eq(S.SITES[id].channelFromUrl(), null, `authpages: ${id}${path} mounts nothing`);
    });
    sandbox.location.pathname = '/realchannel';
    eq(S.SITES[id].channelFromUrl(), 'realchannel', `authpages: ${id} still finds a real channel`);
  });
};

// Whether the viewer has collapsed the site's own chat.
//
// The overlay is a chat, so it goes when the chat goes. Told by size rather
// than by a class name: both sites rename their classes and neither renames
// the fact that a collapsed column measures nothing. Verified against a real
// Twitch page, where collapsing leaves the whole right column at 0x0.
suites.chatcollapse = function () {
  // A page with just enough of a chat column to answer the question.
  //
  // `copies` is a list of boxes rather than one, because Kick ships its whole
  // chat twice — the real one and a dead copy inside a `display: none`
  // placeholder, both carrying the same ids — and which of the two comes first
  // in the document is not something to depend on.
  const box = (width, height) => ({
    getBoundingClientRect: () => ({ width, height, top: 0, left: 0,
      right: width, bottom: height }),
  });
  const CHAT_SELECTOR = /right-column|chat-room|chatroom|chat-container/;
  const pageWith = (els) => makeSandbox({
    document: {
      querySelector: (sel) => (CHAT_SELECTOR.test(sel) ? (els[0] || null) : null),
      querySelectorAll: (sel) => (CHAT_SELECTOR.test(sel) ? els : []),
    },
    window: {},
  });
  const page = ({ present = true, width = 340, height = 660 } = {}) =>
    pageWith(present ? [box(width, height)] : []);

  ['twitch', 'kick'].forEach((id) => {
    // Laid out normally: not collapsed.
    {
      const FCM = load(page(), ...SHARED, 'src/content/sites.js');
      const site = FCM.SITES[id];
      eq(site.chatCollapsed(), false, `collapse: ${id} chat at full size is not collapsed`);
    }
    // Present and given no size: collapsed.
    {
      const FCM = load(page({ width: 0, height: 0 }), ...SHARED, 'src/content/sites.js');
      const site = FCM.SITES[id];
      eq(site.chatCollapsed(), true, `collapse: ${id} chat with no size is collapsed`);
    }
    // Narrowed to a sliver is the same thing.
    {
      const FCM = load(page({ width: 12 }), ...SHARED, 'src/content/sites.js');
      const site = FCM.SITES[id];
      eq(site.chatCollapsed(), true, `collapse: ${id} chat narrowed to a sliver is collapsed`);
    }
    // Not in the page at all is a different answer, and must stay false: that
    // is a layout we never recognised, which the overlay handles its own way.
    {
      const FCM = load(page({ present: false }), ...SHARED, 'src/content/sites.js');
      const site = FCM.SITES[id];
      eq(site.chatCollapsed(), false,
        `collapse: ${id} chat that is not there is not reported as collapsed`);
    }
    // The chat shipped twice, the dead copy first. Kick really does this, and
    // reading only the first match hid the panel *and* its launcher on a page
    // whose chat was fully open — leaving nothing on screen to press to get it
    // back. Order must not matter, and neither must which copy is asked.
    {
      const FCM = load(pageWith([box(0, 0), box(340, 660)]), ...SHARED, 'src/content/sites.js');
      eq(FCM.SITES[id].chatCollapsed(), false,
        `collapse: ${id} open chat with a dead 0x0 duplicate first is not collapsed`);
    }
    {
      const FCM = load(pageWith([box(340, 660), box(0, 0)]), ...SHARED, 'src/content/sites.js');
      eq(FCM.SITES[id].chatCollapsed(), false,
        `collapse: ${id} open chat with a dead 0x0 duplicate last is not collapsed`);
    }
    // And with the duplicate still there, a chat the viewer really has put away
    // is still reported as put away.
    {
      const FCM = load(pageWith([box(0, 0), box(0, 660)]), ...SHARED, 'src/content/sites.js');
      eq(FCM.SITES[id].chatCollapsed(), true,
        `collapse: ${id} collapsed chat alongside its dead duplicate is collapsed`);
    }
  });
};

// Which links on a channel page are allowed to say who the streamer is on the
// other platform.
//
// Kick leaves the previous channel's about panel mounted after a click through
// to the next streamer. The card still reads "About CashMeow" and still holds
// their Twitch link; it simply measures nothing. Verified on kick.com: on
// /cashmeow the link's box is 340x191, and after clicking through to /odablock
// the very same link is still in the document at 0x0.
//
// That is why one channel and only one channel caused it. A leftover panel can
// only mislead if the streamer put a link on it to begin with.
suites.stalepanel = function () {
  const anchor = (href, { laidOut = true, inChat = false } = {}) => ({
    getAttribute: (name) => (name === 'href' ? href : null),
    getClientRects: () => (laidOut ? [{ width: 340, height: 191 }] : []),
    _inChat: inChat,
  });

  // A page holding the given anchors, with a chat column big enough to be
  // recognised as one.
  const page = (anchors) => {
    const chat = {
      getBoundingClientRect: () => ({ width: 340, height: 660, top: 0, left: 0,
        right: 340, bottom: 660 }),
      contains: (el) => !!(el && el._inChat),
      querySelector: () => null,
    };
    const isChatSel = (sel) => /right-column|chat-room|chatroom|chat-container|chat-scroll|chat-list|message-container/.test(sel);
    return makeSandbox({
      document: {
        querySelectorAll: (sel) => {
          if (sel === 'a[href]') return anchors;
          return isChatSel(sel) ? [chat] : [];
        },
        querySelector: (sel) => (isChatSel(sel) ? chat : null),
      },
      window: {},
    });
  };

  const hintsOn = (id, anchors) => {
    const FCM = load(page(anchors), ...SHARED, 'src/content/sites.js');
    return FCM.SITES[id].hints();
  };

  // The same page with nothing that answers to a chat selector at all: the
  // shape of a site that has renamed its markup.
  const pageWithNoChat = (anchors) => makeSandbox({
    document: {
      querySelectorAll: (sel) => (sel === 'a[href]' ? anchors : []),
      querySelector: () => null,
    },
    window: {},
  });
  const hintsWithNoChat = (id, anchors) => {
    const FCM = load(pageWithNoChat(anchors), ...SHARED, 'src/content/sites.js');
    return FCM.SITES[id].hints();
  };

  // 1. The streamer's own link, on their own page, is exactly what this is for.
  eq(hintsOn('kick', [anchor('https://www.twitch.tv/cashmeow')]),
    ['https://www.twitch.tv/cashmeow'],
    'stalepanel: a link the streamer put on their own page is read');

  // 2. The reported bug. Same link, same document, no box: this is the panel
  //    for the channel that was left, and it must not speak for this one.
  eq(hintsOn('kick', [anchor('https://www.twitch.tv/cashmeow', { laidOut: false })]),
    [],
    'stalepanel: the previous channel\'s leftover panel is not read');

  // 3. Both at once, which is what the next streamer's page actually looks
  //    like when they have a Twitch link of their own.
  eq(hintsOn('kick', [
    anchor('https://www.twitch.tv/cashmeow', { laidOut: false }),
    anchor('https://www.twitch.tv/odablock'),
  ]), ['https://www.twitch.tv/odablock'],
  'stalepanel: the channel on screen wins over the one left behind');

  // 4. A link someone pasted in chat belongs to them, not to the streamer. One
  //    viewer does not get to decide which account the channel is paired with.
  eq(hintsOn('kick', [anchor('https://www.twitch.tv/someoneelse', { inChat: true })]),
    [],
    'stalepanel: a link pasted in chat does not pair the channel');

  // 4b. And when the chat cannot be found at all, nothing is read.
  //
  // The exclusion used to be skipped whenever the chat was not found, rather
  // than the scan being abandoned — so on a page whose chat markup had been
  // renamed, every link on it counted, chat included. That hands any viewer who
  // can paste a link the choice of which account this channel is paired with,
  // and with cross-connect set to always the overlay opens that chat and
  // presents it as the streamer's own.
  eq(hintsWithNoChat('kick', [anchor('https://www.twitch.tv/someoneelse')]), [],
    'stalepanel: a page whose chat cannot be found yields no pairing at all');
  eq(hintsWithNoChat('twitch', [anchor('https://kick.com/someoneelse')]), [],
    'stalepanel: on either site');

  // 5. Nothing here is Kick-specific, and Twitch gets the same treatment.
  eq(hintsOn('twitch', [anchor('https://kick.com/realone')]),
    ['https://kick.com/realone'],
    'stalepanel: twitch reads a laid-out link too');
  eq(hintsOn('twitch', [anchor('https://kick.com/leftover', { laidOut: false })]),
    [],
    'stalepanel: twitch ignores one with no box');

  // 6. Duplicates still collapse. Kick renders the about panel twice, once for
  //    each breakpoint, and only one of the pair is ever laid out.
  eq(hintsOn('kick', [
    anchor('https://www.twitch.tv/cashmeow'),
    anchor('https://www.twitch.tv/cashmeow', { laidOut: false }),
  ]), ['https://www.twitch.tv/cashmeow'],
  'stalepanel: the responsive duplicate does not double the answer');

  // 7. A pairing written down by a version that read the leftover panel cannot
  //    be told from a good one by looking at it, so it is re-derived instead of
  //    being served for the rest of its six hours.
  const D = load(makeSandbox(), ...SHARED, 'src/background/discovery.js');
  eq(D.links.trustworthy({ match: 'page-link', v: 2 }), false,
    'stalepanel: a page-link pairing from before the fix is not carried forward');
  eq(D.links.trustworthy({ match: 'page-link', v: 3 }), true,
    'stalepanel: one written since is');
  eq(D.links.trustworthy({ match: 'same-name', v: 2 }), true,
    'stalepanel: pairings that never came from a page link are untouched');
  eq(D.links.trustworthy({ manual: true, v: 1 }), true,
    'stalepanel: and a mapping set by hand always stands');
};

suites.sites = function () {
  const FCM = load(makeSandbox(), ...SHARED, 'src/background/discovery.js');

  eq(FCM.slugFromUrl('https://kick.com/xqc', 'kick'), 'xqc', 'sites: kick url');
  eq(FCM.slugFromUrl('https://www.kick.com/Some-User/', 'kick'), 'some-user', 'sites: kick url is lowercased');
  eq(FCM.slugFromUrl('https://www.twitch.tv/xqc?tt_medium=x', 'twitch'), 'xqc', 'sites: twitch url with query');
  eq(FCM.slugFromUrl('https://twitch.tv/directory/game/Chess', 'twitch'), null, 'sites: reserved path rejected');
  eq(FCM.slugFromUrl('https://kick.com/browse', 'kick'), null, 'sites: kick reserved path rejected');
  eq(FCM.slugFromUrl('https://example.com/xqc', 'kick'), null, 'sites: wrong host rejected');
  eq(FCM.slugFromUrl('https://kick.com/', 'kick'), null, 'sites: bare host rejected');
  eq(FCM.slugFromUrl('not a url', 'kick'), null, 'sites: garbage rejected');
  eq(FCM.slugFromUrl('https://kick.com/a', 'kick'), null, 'sites: one-character slug rejected');

  // The URL parsers used by the content script.
  ['twitch', 'kick'].forEach((id) => {
    const cases = id === 'twitch'
      ? [
        ['/xqc', 'xqc'],
        ['/xqc/videos', 'xqc'],
        ['/popout/xqc/chat', 'xqc'],
        ['/moderator/xqc', 'xqc'],
        ['/directory/following', null],
        ['/settings/profile', null],
        ['/', null],
      ]
      : [
        ['/xqc', 'xqc'],
        ['/some-user', 'some-user'],
        ['/browse', null],
        ['/category/irl', null],
        ['/', null],
      ];

    const sandbox = makeSandbox({
      location: { hostname: id === 'twitch' ? 'www.twitch.tv' : 'kick.com', pathname: '/' },
      document: { querySelector: () => null, querySelectorAll: () => [] },
      window: {},
    });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    cases.forEach(([pathname, expected]) => {
      sandbox.location.pathname = pathname;
      eq(S.SITES[id].channelFromUrl(), expected, `sites: ${id} ${pathname}`);
    });
  });

  // ── When the site renames its markup ──
  //
  // The overlay already finds the chat column by climbing from the message
  // list, so a rename leaves it placed correctly. Hiding the site's own chat
  // was the one thing that went by name alone: it returned nothing, said
  // nothing, and the setting simply stopped working. Now it climbs too.
  ['twitch', 'kick'].forEach((id) => {
    const node = (name, rect, kids) => {
      const n = {
        name, nodeType: 1, isConnected: true, style: {}, children: kids || [],
        parentElement: null, dataset: {}, className: name,
        getAttribute: () => null,
        getBoundingClientRect: () => ({
          top: rect[0], height: rect[1], bottom: rect[0] + rect[1],
          left: 900, right: 900 + rect[2], width: rect[2],
        }),
        contains(other) {
          for (let p = other; p; p = p.parentElement) if (p === n) return true;
          return false;
        },
        querySelectorAll: () => [],
        querySelector: () => null,
      };
      n.children.forEach((k) => { k.parentElement = n; });
      return n;
    };

    // A chat column the way both sites build one: messages inside a body,
    // inside the column — and nothing carrying a name we recognise.
    const messages = node('messages', [120, 500, 340], []);
    const body = node('body', [100, 540, 340], [messages]);
    const column = node('column', [50, 620, 340], [body]);

    const survivor = id === 'twitch'
      ? 'div[data-a-target="chat-scroller"]'
      : '[data-testid="chat-message-list"]';

    const sandbox = makeSandbox({
      location: { hostname: id === 'twitch' ? 'www.twitch.tv' : 'kick.com', pathname: '/somechannel' },
      document: {
        body: node('page-body', [0, 900, 1280], []),
        documentElement: node('html', [0, 900, 1280], []),
        // One hook out of all of them still matches, and it is on the message
        // list — which is the state a rename actually leaves behind.
        querySelectorAll: (sel) => (sel === survivor ? [messages] : []),
        querySelector: (sel) => (sel === survivor ? messages : null),
      },
      window: {},
      getComputedStyle: () => ({ position: 'static', display: 'block', visibility: 'visible' }),
    });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    const site = S.SITES[id];

    // Identity, not equality: these nodes point at each other.
    ok(site.messageList() === messages, `sites: ${id} still finds the message list`);
    ok(site.chatContainer() === column, `sites: ${id} still finds the column by climbing`);
    ok(site.nativeChatBody() === body,
      `sites: ${id} works out the chat body from the messages when the names are gone`);
  });

  // Nothing to climb from is still nothing, rather than something wrong.
  {
    const sandbox = makeSandbox({
      location: { hostname: 'www.twitch.tv', pathname: '/somechannel' },
      document: {
        body: null, documentElement: null,
        querySelectorAll: () => [], querySelector: () => null,
      },
      window: {},
      getComputedStyle: () => ({ position: 'static' }),
    });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    eq(S.SITES.twitch.nativeChatBody(), null,
      'sites: a page with no chat on it hides nothing');
  }
};

suites.discovery = function () {
  // Stubs standing in for the two platform APIs and chrome.storage.local.
  function build({ kickChannels = {}, twitchUsers = {}, storage = {}, offline = false } = {}) {
    const store = { ...storage };
    const calls = [];

    const sandbox = makeSandbox({
      chrome: {
        storage: {
          local: {
            get: async (key) => ({ [key]: store[key] }),
            set: async (obj) => { Object.assign(store, obj); },
          },
        },
      },
      fetch: async (url, init) => {
        calls.push(String(url));
        // Nothing gets through at all — the shape of a dropped connection,
        // which is a different answer from "there is nobody by that name".
        if (offline) throw new TypeError('Failed to fetch');
        if (String(url).includes('gql.twitch.tv')) {
          const body = JSON.parse(init.body);
          const login = Array.isArray(body)
            ? body[0].variables.channelLogin
            : body.variables.l;
          const query = Array.isArray(body) ? '' : String(body.query || '');
          const data = { user: twitchUsers[login] || null };
          // The badge query asks for a different shape from the same endpoint.
          if (query.includes('broadcastBadges')) {
            data.user = {
              broadcastBadges: [
                { setID: 'subscriber', version: '12', title: '1-Year Sub', imageURL: 'https://cdn/sub12.png' },
              ],
            };
          }
          if (query.includes('badges{')) {
            data.badges = [
              { setID: 'moderator', version: '1', title: 'Moderator', imageURL: 'https://cdn/mod.png' },
              { setID: 'subscriber', version: '0', title: 'Sub', imageURL: 'https://cdn/sub0.png' },
            ];
          }
          return { ok: true, json: async () => ({ data }) };
        }
        const m = String(url).match(/kick\.com\/api\/v\d\/channels\/([^/?]+)/);
        if (m) {
          const data = kickChannels[m[1]];
          return data
            ? { ok: true, json: async () => data }
            : { ok: false, status: 404, json: async () => ({}) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });
    return { FCM: load(sandbox, ...SHARED, 'src/background/discovery.js'), store, calls };
  }

  // Mirrors the real kick.com/api/v2/channels/<slug> shape. The response
  // carries its own canonical slug, which is what summarize() reports back.
  function kickChannel(slug, displayName, live) {
    return {
      id: 668, user_id: 676, slug,
      chatroom: { id: 668 },
      livestream: live
        ? { session_title: 'juicer time', viewer_count: 12345, categories: [{ name: 'Just Chatting' }] }
        : null,
      user: { username: displayName, profile_pic: 'https://kick/pic.png' },
    };
  }

  const KICK_XQC = kickChannel('xqc', 'xQc', true);

  return (async () => {
    // 0. A lookup that never got through is not an answer.
    //
    // The miss is written down so every page view does not re-probe the same
    // name, and it lasts six hours. Writing it on a failure meant a few seconds
    // of bad network stopped the merge being offered for the rest of the
    // evening, on a channel where it would have worked perfectly well.
    {
      const { FCM, store } = build({ offline: true });
      const found = await FCM.resolveCounterpart({ platform: 'twitch', channel: 'somebody', hints: [] });
      eq(found, null, 'discovery: a lookup that could not be made finds nothing');
      const links = store[FCM.STORAGE_KEYS.links] || {};
      eq(Object.keys(links).length, 0,
        'discovery: and nothing is written down, so the next look asks again');
    }
    // The same shape when the platform really does answer: that is worth
    // remembering, or the same dead name is probed on every page view.
    {
      const { FCM, store } = build({ kickChannels: {} });
      const found = await FCM.resolveCounterpart({ platform: 'twitch', channel: 'nobody', hints: [] });
      eq(found, null, 'discovery: a name neither platform knows finds nothing');
      const links = store[FCM.STORAGE_KEYS.links] || {};
      eq(links['twitch:nobody'] && links['twitch:nobody'].none, true,
        'discovery: and that miss is remembered, because it was an answer');
    }

    // 1. Same name on both platforms, live on the other side.
    {
      const { FCM } = build({ kickChannels: { xqc: KICK_XQC } });
      const found = await FCM.resolveCounterpart({ platform: 'twitch', channel: 'xqc', hints: [] });
      ok(found, 'discovery: same-name counterpart found');
      eq(found.platform, 'kick', 'discovery: counterpart platform');
      eq(found.channel, 'xqc', 'discovery: counterpart channel');
      eq(found.live, true, 'discovery: counterpart is live');
      eq(found.viewers, 12345, 'discovery: viewer count carried through');
      eq(found.category, 'Just Chatting', 'discovery: category carried through');
      eq(found.displayName, 'xQc', 'discovery: display name from the user object');
      eq(found.match, 'same-name', 'discovery: match reason');
    }

    // 2. A different name, discovered from a link on the channel page.
    {
      const { FCM } = build({
        kickChannels: { therealstreamer: kickChannel('therealstreamer', 'TheRealStreamer', false) },
      });
      const found = await FCM.resolveCounterpart({
        platform: 'twitch',
        channel: 'streamerguy',
        hints: ['https://kick.com/therealstreamer', 'https://kick.com/browse'],
      });
      ok(found, 'discovery: page-link counterpart found');
      eq(found.channel, 'therealstreamer', 'discovery: slug taken from the page link');
      eq(found.match, 'page-link', 'discovery: match reason is the page link');
      eq(found.live, false, 'discovery: offline counterpart reported as offline');
    }

    // 3. Nothing on the other platform.
    {
      const { FCM, store } = build({});
      const found = await FCM.resolveCounterpart({ platform: 'twitch', channel: 'nobody', hints: [] });
      eq(found, null, 'discovery: no counterpart returns null');
      const links = store[FCM.STORAGE_KEYS.links];
      eq(links['twitch:nobody'].none, true, 'discovery: the miss is cached so it is not re-probed');
    }

    // 4. Kick -> Twitch, the other direction.
    {
      const { FCM } = build({
        twitchUsers: {
          bigstreamer: {
            id: '1', login: 'bigstreamer', displayName: 'BigStreamer',
            profileImageURL: 'https://twitch/pic.png',
            stream: { id: '9', viewersCount: 40857, title: 'big stream', game: { name: 'Counter-Strike' } },
          },
        },
      });
      const found = await FCM.resolveCounterpart({ platform: 'kick', channel: 'bigstreamer', hints: [] });
      ok(found, 'discovery: kick -> twitch counterpart found');
      eq(found.platform, 'twitch', 'discovery: reverse direction platform');
      eq(found.live, true, 'discovery: reverse direction live state');
      eq(found.category, 'Counter-Strike', 'discovery: reverse direction category');
      eq(found.url, 'https://www.twitch.tv/bigstreamer', 'discovery: reverse direction url');
    }

    // 5. A manual mapping beats both the page link and the same-name guess.
    {
      const { FCM } = build({
        kickChannels: { chosen: kickChannel('chosen', 'Chosen', false), xqc: KICK_XQC },
        storage: {
          fcm_channel_links_v1: {
            'twitch:xqc': { channel: 'chosen', match: 'manual', manual: true, at: Date.now() },
          },
        },
      });
      const found = await FCM.resolveCounterpart({
        platform: 'twitch', channel: 'xqc', hints: ['https://kick.com/xqc'],
      });
      eq(found.channel, 'chosen', 'discovery: manual mapping wins');
      eq(found.match, 'manual', 'discovery: manual match reason');
    }

    // 5b. Typing the name in records the pair from both ends.
    //
    // The case this is for: twitch.tv/chefsteve330 and kick.com/chefsteve are
    // one person under two names. Saying so once, from either side, has to be
    // enough — and the reverse entry is also what stops kick.com/chefsteve
    // falling through to the same-name guess and merging twitch.tv/chefsteve,
    // who is somebody else.
    {
      const { FCM, store } = build({
        kickChannels: { chefsteve: kickChannel('chefsteve', 'ChefSteve', true) },
        twitchUsers: {
          chefsteve330: {
            id: '7', login: 'chefsteve330', displayName: 'ChefSteve',
            profileImageURL: '', stream: null,
          },
          // The other person, who happens to have the Kick name on Twitch.
          chefsteve: {
            id: '8', login: 'chefsteve', displayName: 'Someone Else',
            profileImageURL: '', stream: null,
          },
        },
      });

      await FCM.links.setManual('twitch', 'chefsteve330', 'chefsteve');
      const links = store[FCM.STORAGE_KEYS.links];
      eq(links['twitch:chefsteve330'].channel, 'chefsteve', 'links: the way it was typed');
      eq(links['kick:chefsteve'].channel, 'chefsteve330', 'links: and the way back');
      eq(links['kick:chefsteve'].manual, true, 'links: the reverse counts as manual too');

      // Arriving from the Kick side now finds the right person.
      const back = await FCM.resolveCounterpart({ platform: 'kick', channel: 'chefsteve', hints: [] });
      eq(back.channel, 'chefsteve330', 'links: kick.com/chefsteve resolves to the linked Twitch channel');
      eq(back.match, 'manual', 'links: and says it was set by hand');

      // Undoing it from either end takes both halves.
      await FCM.links.clearPair('kick', 'chefsteve');
      ok(!links['kick:chefsteve'] && !store[FCM.STORAGE_KEYS.links]['kick:chefsteve'],
        'links: clearing removes the entry');
      ok(!store[FCM.STORAGE_KEYS.links]['twitch:chefsteve330'],
        'links: and the half pointing back at it');
    }

    // 5c. "No counterpart" says nothing about anybody else, so nothing is
    //     written the other way.
    {
      const { FCM, store } = build({});
      await FCM.links.setManual('twitch', 'solochannel', '');
      const links = store[FCM.STORAGE_KEYS.links];
      eq(links['twitch:solochannel'].none, true, 'links: an empty target means no counterpart');
      eq(Object.keys(links).length, 1, 'links: and writes nothing else');
    }

    // 5d. Undoing a link takes its own half and no one else's.
    {
      const { FCM, store } = build({});
      await FCM.links.setManual('twitch', 'alpha', 'alphakick');
      // Something else that points at alpha without being its other half —
      // the sort of thing the automatic lookup leaves behind.
      await FCM.links.set('kick', 'bystander', { channel: 'alpha', match: 'same-name' });

      await FCM.links.clearPair('twitch', 'alpha');
      const links = store[FCM.STORAGE_KEYS.links];
      ok(!links['twitch:alpha'], 'links: the link being undone is gone');
      ok(!links['kick:alphakick'], 'links: along with the half that pointed back');
      eq(links['kick:bystander'].channel, 'alpha',
        'links: a mapping that merely points here is left alone');
    }

    // 5e. Correcting a link does not leave the old channel pointing back.
    {
      const { FCM, store } = build({});
      await FCM.links.setManual('twitch', 'streamer', 'wrongname');
      await FCM.links.setManual('twitch', 'streamer', 'rightname');
      const links = store[FCM.STORAGE_KEYS.links];
      eq(links['twitch:streamer'].channel, 'rightname', 'links: the correction sticks');
      eq(links['kick:rightname'].channel, 'streamer', 'links: with its own way back');
      ok(!links['kick:wrongname'],
        'links: and the channel it used to point at stops pointing back');
    }

    // 6. A manual "no counterpart" mapping suppresses the lookup entirely.
    {
      const { FCM, calls } = build({
        kickChannels: { xqc: KICK_XQC },
        storage: {
          fcm_channel_links_v1: {
            'twitch:xqc': { none: true, manual: true, at: Date.now() },
          },
        },
      });
      const found = await FCM.resolveCounterpart({ platform: 'twitch', channel: 'xqc', hints: [] });
      eq(found, null, 'discovery: manual opt-out returns null');
      eq(calls.length, 0, 'discovery: manual opt-out makes no network calls');
    }

    // 7. Reserved paths in the hints never become candidates.
    {
      const { FCM } = build({ kickChannels: { settings: KICK_XQC } });
      const found = await FCM.resolveCounterpart({
        platform: 'twitch', channel: 'someone', hints: ['https://kick.com/settings'],
      });
      eq(found, null, 'discovery: a reserved-path hint is ignored');
    }

    // 8. Badges come from GQL, and the global set is fetched only once.
    {
      const { FCM, calls } = build({});
      const first = await FCM.twitchApi.badges('somechannel');
      eq(first.global.moderator['1'].image_url_1x, 'https://cdn/mod.png', 'badges: global badge mapped');
      eq(first.channel.subscriber['12'].image_url_1x, 'https://cdn/sub12.png', 'badges: channel badge mapped');
      eq(first.global.subscriber['0'].title, 'Sub', 'badges: title carried through');

      const second = await FCM.twitchApi.badges('another');
      eq(second.global.moderator['1'].image_url_1x, 'https://cdn/mod.png', 'badges: global set reused');
      eq(second.channel.subscriber['12'].image_url_1x, 'https://cdn/sub12.png', 'badges: second channel set');
      eq(calls.length, 2, 'badges: one request per channel, not one per badge set');
    }

    // 9. The emote list, and what the session buys.
    //
    // Signed out, Kick answers with the channel's set, the globals and the
    // emoji. Signed in it also answers with this account's collectibles and the
    // sets of the other channels it subscribes to — and the only difference
    // between the two requests is whether the session goes with it.
    {
      const anon = [
        { id: 668, slug: 'somechannel', emotes: [{ id: 4001, name: 'xqcL' }] },
        { id: 'Global', name: 'Global', emotes: [{ id: 1, name: 'emojiOne' }] },
      ];
      const signedIn = anon.concat([{
        id: 'Collectibles',
        name: 'Collectibles',
        emotes: [{ id: 5747848, name: 'collectibles4HEad' }],
      }]);

      const emoteSandbox = (answer) => {
        const seen = [];
        const box = makeSandbox({
          fetch: async (url, init) => {
            seen.push({ url: String(url), init });
            const body = answer(String(url), init);
            if (!body) return { ok: false, status: 401, json: async () => ({}) };
            return { ok: true, status: 200, json: async () => body };
          },
        });
        return { seen, FCM: load(box, ...SHARED, 'src/background/discovery.js') };
      };

      // Nothing to sign with: the request is the one it has always made.
      {
        const { seen, FCM } = emoteSandbox((url) => (url.includes('/emotes/') ? anon : null));
        const store = await FCM.kickApi.emotes('somechannel');
        ok(store.xqcL, 'emotes: a stranger still gets the channel’s own');
        ok(!store.collectibles4HEad, 'emotes: and none of anybody’s collectibles');
        eq(seen[0].init.credentials, 'omit', 'emotes: asked as nobody');
        eq(seen[0].init.headers.Authorization, undefined, 'emotes: with nothing to sign it');
      }

      // Signed, and Kick answers with the personal half as well.
      {
        const { seen, FCM } = emoteSandbox((url, init) => {
          if (!url.includes('/emotes/')) return null;
          const auth = init && init.headers && init.headers.Authorization;
          return auth === 'Bearer sess ion' ? signedIn : anon;
        });
        const store = await FCM.kickApi.emotes('somechannel', {
          headers: { Authorization: 'Bearer sess ion' },
        });
        eq(seen[0].init.headers.Authorization, 'Bearer sess ion',
          'emotes: the session travels with the request');
        eq(seen[0].init.credentials, 'include', 'emotes: as the rest of Kick’s API is asked');
        eq(store.collectibles4HEad.source, 'Kick Collectibles',
          'emotes: and the collectibles come back');
        eq(seen.length, 1, 'emotes: one request answered it');
      }

      // A session Kick no longer accepts is answered 401 where a stranger is
      // answered with a list. Asked again as a stranger rather than leaving the
      // picker emptier than it was before anyone signed in.
      {
        const { seen, FCM } = emoteSandbox((url, init) => {
          if (!url.includes('/emotes/')) return null;
          const auth = init && init.headers && init.headers.Authorization;
          return auth ? null : anon;
        });
        const store = await FCM.kickApi.emotes('somechannel', {
          headers: { Authorization: 'Bearer stale' },
        });
        ok(store.xqcL, 'emotes: a stale session falls back to the list anyone gets');
        ok(seen.some((c) => !(c.init.headers || {}).Authorization),
          'emotes: by asking again unsigned');
      }
    }
  })();
};

// Every Twitch emote the viewer may use. Four sources, each knowing something
// the others do not, merged into one store.
suites.twitchEmotes = function () {
  function build({ userPages = [], sets = {}, fail = [], delay } = {}) {
    const calls = [];
    const sandbox = makeSandbox({
      fetch: async (url) => {
        const u = String(url);
        calls.push(u);
        if (delay && u.includes(delay)) await new Promise(resolve => setImmediate(resolve));
        if (fail.some((f) => u.includes(f))) return { ok: false, status: 401, json: async () => ({}) };
        if (u.includes('/users?id=7')) {
          return { ok: true, json: async () => ({ data: [{ id: '7', display_name: 'OtherRoom' }] }) };
        }
        if (u.includes('/chat/emotes/global')) {
          return { ok: true, json: async () => ({ data: [
            { id: 'g1', name: 'GlobalOne', emote_type: 'globals' },
            { id: 'g2', name: 'Smiley', owner_id: '0' },
          ] }) };
        }
        if (u.includes('/chat/emotes/user')) {
          const after = /after=([^&]*)/.exec(u);
          const page = after ? Number(after[1]) : 0;
          const body = userPages[page] || { data: [] };
          return { ok: true, json: async () => body };
        }
        if (u.includes('/chat/emotes/set')) {
          const ids = (u.match(/emote_set_id=([^&]*)/g) || []).map((p) => p.split('=')[1]);
          const data = ids.flatMap((id) => sets[id] || []);
          return { ok: true, json: async () => ({ data }) };
        }
        if (u.includes('/chat/emotes?broadcaster_id=')) {
          return { ok: true, json: async () => ({ data: [
            { id: 'c1', name: 'ChanSub', emote_type: 'subscriptions' },
            { id: 'c2', name: 'ChanBits', emote_type: 'bitstier' },
          ] }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });
    const FCM = load(sandbox, ...SHARED, 'src/background/emotes.js');
    return { FCM, calls };
  }

  return (async () => {
    // Nothing at all without a client id: there is no request that can be made.
    {
      const t = build();
      eq(await t.FCM.emoteLoader.twitchNative({}), {}, 'twitch emotes: no client id, no request');
      eq(await t.FCM.emoteLoader.twitchNative(), {}, 'twitch emotes: no connection options, no request');
      eq(t.calls.length, 0, 'twitch emotes: and nothing is fetched');
    }

    // Signed out: global emotes still arrive, and the channel's own.
    {
      const t = build();
      const store = await t.FCM.emoteLoader.twitchNative({ clientId: 'cid', broadcasterId: '123' });
      ok(store.GlobalOne, 'twitch emotes: globals load without an account');
      eq(store.GlobalOne.source, 'Twitch Global', 'twitch emotes: and are labelled as global');
      ok(store.ChanSub, 'twitch emotes: so do the channel’s own');
      eq(store.ChanSub.source, 'Twitch Sub', 'twitch emotes: labelled by what they are');
      eq(store.ChanBits.source, 'Twitch Bits', 'twitch emotes: bits emotes too');
      ok(store.GlobalOne.url.includes('/emoticons/v2/g1/'), 'twitch emotes: the image is the Helix id');
      ok(!t.calls.some((c) => c.includes('/chat/emotes/user')),
        'twitch emotes: the user endpoint is not asked without a token');
    }

    // Signed in: the user endpoint pages until the cursor runs out.
    {
      const t = build({ userPages: [
        { data: [{ id: 'u1', name: 'SubA', emote_type: 'subscriptions' }], pagination: { cursor: '1' } },
        { data: [{ id: 'u2', name: 'FollowB', emote_type: 'follower' }], pagination: { cursor: '2' } },
        { data: [{ id: 'u3', name: 'HypeC', emote_type: 'hypetrain' }] },
      ] });
      const store = await t.FCM.emoteLoader.twitchNative({
        clientId: 'cid', token: 'tok', userId: '55', broadcasterId: '123',
      });
      ok(store.SubA && store.FollowB && store.HypeC, 'twitch emotes: every page is collected');
      eq(store.FollowB.source, 'Twitch Follow', 'twitch emotes: follower emotes are named');
      eq(store.HypeC.source, 'Twitch Hype Train', 'twitch emotes: so are hype train ones');
      eq(t.calls.filter((c) => c.includes('/chat/emotes/user')).length, 3,
        'twitch emotes: it stops when the cursor does');
      ok(t.calls.some((c) => c.includes('/chat/emotes/user') && c.includes('broadcaster_id=123')),
        'twitch emotes: the channel is named, so this channel’s follower emotes come too');
    }

    // Emote sets from USERSTATE, in chunks of 25.
    {
      const sets = {};
      const ids = [];
      for (let i = 0; i < 60; i++) { ids.push(`s${i}`); sets[`s${i}`] = [{ id: `e${i}`, name: `SetEmote${i}` }]; }
      const t = build({ sets });
      const store = await t.FCM.emoteLoader.twitchNative({ clientId: 'cid', token: 'tok', setIds: ids });
      eq(Object.keys(store).filter((n) => n.startsWith('SetEmote')).length, 60,
        'twitch emotes: every set is fetched');
      eq(t.calls.filter((c) => c.includes('/chat/emotes/set')).length, 3,
        'twitch emotes: in chunks of twenty-five');
    }

    // Sets need a token; without one they are not asked for.
    {
      const t = build({ sets: { a: [{ id: 'x', name: 'Nope' }] } });
      const store = await t.FCM.emoteLoader.twitchNative({ clientId: 'cid', setIds: ['a'] });
      ok(!store.Nope, 'twitch emotes: sets are not readable without a token');
    }

    // One source failing must not take the others with it.
    {
      const t = build({ userPages: [{ data: [{ id: 'u1', name: 'SubA' }] }], fail: ['/chat/emotes/user'] });
      const store = await t.FCM.emoteLoader.twitchNative({
        clientId: 'cid', token: 'tok', userId: '55', broadcasterId: '123',
      });
      ok(store.GlobalOne && store.ChanSub, 'twitch emotes: a refused endpoint loses only itself');
      ok(!store.SubA, 'twitch emotes: and contributes nothing');
    }

    // The most specific label wins: a record already stored is not overwritten
    // by a later, vaguer one.
    {
      const t = build({ userPages: [{ data: [{ id: 'c1', name: 'ChanSub', emote_type: 'subscriptions' }] }] });
      const store = await t.FCM.emoteLoader.twitchNative({
        clientId: 'cid', token: 'tok', userId: '55', broadcasterId: '123',
      });
      eq(store.ChanSub.source, 'Twitch Sub', 'twitch emotes: the same emote from two sources appears once');
    }

    // A locked channel entry and a stale IRC set can each have the same text
    // as a different emote returned by the authoritative user list.
    for (const delay of ['/chat/emotes/user', '/chat/emotes?broadcaster_id=']) {
      const t = build({ delay, userPages: [{ data: [
        { id: 'mine', name: 'ChanSub', emote_type: 'follower', owner_id: '7' },
        { id: 'c2', name: 'ChanBits', emote_type: 'bitstier' },
      ] }], sets: { old: [{ id: 'expired', name: 'ChanSub' }, { id: 'old', name: 'Expired' }] } });
      const store = await t.FCM.emoteLoader.twitchNative({
        clientId: 'cid', token: 'tok', userId: '55', broadcasterId: '123', setIds: ['old'],
      });
      ok(store.ChanSub.selectable && store.ChanSub.url.includes('/mine/'),
        'twitch emotes: the usable ID wins despite a late ' + delay);
      eq(store.ChanSub.source, 'Twitch Follow', 'twitch emotes: the winning ID carries its own source');
      eq(store.ChanSub.owner, 'OtherRoom', 'twitch emotes: owner lookup uses the eligible ID');
      ok(!store.ChanSub.channel, 'twitch emotes: a different ID cannot mark this emote as the channel’s');
      ok(store.ChanBits.channel && store.ChanBits.selectable,
        'twitch emotes: the same ID still combines channel and user information');
      eq(store.Expired.selectable, false, 'twitch emotes: a completed list overrides expired IRC IDs');
    }

    const opts = { clientId: 'cid', token: 'tok', userId: '55', broadcasterId: '123' };
    const page = (i, cursor) => ({ data: [{ id: 'id' + i, name: 'P' + i }], pagination: { cursor } });
    const requests = t => t.calls.filter(url => url.includes('/chat/emotes/user'));
    {
      const t = build({ userPages: [page(0, '')], fail: ['/chat/emotes/global', '/chat/emotes?', '/chat/emotes/set'] });
      const store = await t.FCM.emoteLoader.twitchNative({ ...opts, setIds: ['missing'] });
      eq(Object.keys(store), ['P0'], 'twitch emotes: missing catalogs do not hide the user list');
      const early = build({ userPages: [page(0, '')] });
      await early.FCM.emoteLoader.twitchNative({ ...opts, broadcasterId: null });
      ok(!requests(early)[0].includes('broadcaster_id'), 'twitch emotes: first load may precede ROOMSTATE');
    }
    {
      const { FCM } = build();
      FCM.getJson = async url => {
        if (url.includes('/chat/emotes/global')) return { data: [null, { id: 'global', name: 'Valid' }] };
        if (url.includes('/chat/emotes?')) return { data: { malformed: true } };
        if (url.includes('/chat/emotes/user')) return { data: [] };
        return { data: [{ id: 'old', name: 'Valid' }, { id: 'other', name: 'Locked' }] };
      };
      const store = await FCM.emoteLoader.twitchNative({ ...opts, setIds: ['old'] });
      ok(store.Valid.selectable && store.Valid.url.includes('/global/'),
        'twitch emotes: malformed channel data cannot hide a valid global ID');
      eq(store.Locked.selectable, false, 'twitch emotes: an empty completed list still revokes IRC access');
    }
    {
      const userPages = Array.from({ length: 64 }, (_, i) => page(i, i === 63 ? '' : String(i + 1)));
      const t = build({ userPages, sets: { old: [{ id: 'expired', name: 'Expired' }] } });
      const store = await t.FCM.emoteLoader.twitchNative({ ...opts, setIds: ['old'] });
      eq(requests(t).length, 64, 'twitch emotes: advances past the old 60-page cutoff');
      ok(requests(t).every(url => url.includes('broadcaster_id=123') && url.includes('user_id=55')),
        'twitch emotes: every page stays scoped to the same viewer and broadcaster');
      ok(userPages.every((_, i) => store['P' + i]?.selectable), 'twitch emotes: every user page is selectable');
      eq(store.Expired.selectable, false, 'twitch emotes: the last page makes a large list authoritative');
    }

    for (const pages of [[page(0, '1'), page(1, '1')], [page(0, '1'), page(1, '2'), page(2, '1')]]) {
      const t = build({ userPages: pages, sets: { current: [{ id: 'fallback', name: 'Fallback' }] } });
      const store = await t.FCM.emoteLoader.twitchNative({ ...opts, setIds: ['current'] });
      eq(requests(t).length, pages.length, 'twitch emotes: never reuse a cursor, even in a longer cycle');
      ok(store.P1.selectable && store.Fallback.selectable,
        'twitch emotes: interrupted pagination retains partial results and current IRC fallback');
    }

    {
      const pages = [page(0, '1'), page(0, '2'), page(0, '3'), page(0, '4'),
        { data: [], pagination: { cursor: '5' } }, { data: [], pagination: { cursor: '6' } },
        { data: [], pagination: { cursor: '7' } }, page(7, '')];
      const t = build({ userPages: pages });
      const store = await t.FCM.emoteLoader.twitchNative(opts);
      eq(requests(t).length, pages.length, 'twitch emotes: sparse and overlapping pages still advance');
      ok(store.P7?.selectable, 'twitch emotes: an unlock after several empty pages is available');
    }

    {
      const t = build({ userPages: [page(0, '1'), page(1, '')] });
      const store = await t.FCM.emoteLoader.twitchNative({ ...opts, current: () => !requests(t).length });
      eq(requests(t).length, 1, 'twitch emotes: leaving the channel stops pagination');
      eq(store, {}, 'twitch emotes: a retired join does not return partial results');
    }
  })();
};

suites.emotes = function () {
  function build() {
    const calls = [];
    const sandbox = makeSandbox({
      fetch: async (url) => {
        calls.push(String(url));
        const u = String(url);
        if (u === 'https://7tv.io/v3/emote-sets/global') {
          return { ok: true, json: async () => ({
            emotes: [{ name: 'GlobalPog', data: { host: { url: '//cdn.7tv.app/emote/1', files: [{ name: '2x.webp' }] } } }],
          }) };
        }
        if (/7tv\.io\/v3\/users\//.test(u)) {
          return { ok: true, json: async () => ({
            emote_set: { emotes: [{ name: 'ChannelPog', data: { host: { url: '//cdn.7tv.app/emote/2', files: [{ name: '2x.webp' }] } } }] },
          }) };
        }
        if (u.includes('betterttv.net/3/cached/emotes/global')) {
          return { ok: true, json: async () => ([{ code: 'bttvGlobal', id: 'b1' }]) };
        }
        if (u.includes('betterttv.net/3/cached/users/twitch/')) {
          return { ok: true, json: async () => ({ channelEmotes: [{ code: 'bttvChan', id: 'b2' }], sharedEmotes: [] }) };
        }
        if (u.includes('frankerfacez.com')) {
          return { ok: true, json: async () => ({
            sets: { 1: { emoticons: [{ name: 'ffzEmote', urls: { 2: '//cdn.ffz/2.png' } }] } },
          }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });
    return { FCM: load(sandbox, ...SHARED, 'src/background/emotes.js'), calls };
  }

  return (async () => {
    {
      const { FCM, calls } = build();
      const store = await FCM.emoteLoader.thirdParty('twitch', 'somechannel', '71092938');
      eq(store.GlobalPog.url, 'https://cdn.7tv.app/emote/1/2x.webp', 'emotes: 7TV global url built from host+file');
      // Keep the original source labels even when one heading contains both.
      eq(store.GlobalPog.source, '7TV Global', 'emotes: a provider global says it is global');
      eq(store.ChannelPog.source, '7TV', "emotes: the channel's set keeps the plain name");
      eq(store.bttvGlobal.source, 'BTTV Global', 'emotes: and the same for BTTV');
      eq(store.ChannelPog.url, 'https://cdn.7tv.app/emote/2/2x.webp', 'emotes: 7TV channel set');
      eq(store.bttvGlobal.url, 'https://cdn.betterttv.net/emote/b1/2x', 'emotes: BTTV global');
      eq(store.bttvChan.url, 'https://cdn.betterttv.net/emote/b2/2x', 'emotes: BTTV channel');
      eq(store.ffzEmote.url, 'https://cdn.ffz/2.png', 'emotes: FFZ protocol-relative url fixed up');

      // ── Which set an emote came from ──
      //
      // Only the fetch an emote arrived on knows whose set it was in.
      eq(store.ChannelPog.channel, true, "emotes: 7TV's channel set is marked as the channel's");
      eq(store.bttvChan.channel, true, "emotes: so is BTTV's");
      eq(store.ffzEmote.channel, true, "emotes: and FFZ's room set");
      ok(!store.GlobalPog.channel, 'emotes: a provider global is not the channel\'s');
      ok(!store.bttvGlobal.channel, 'emotes: nor a BTTV global');
      // The label is what a tooltip shows and must not have been repurposed.
      eq(store.ChannelPog.owner, 'somechannel',
        "emotes: a channel set records whose channel it is, for the picker's headings");
      ok(!store.GlobalPog.owner, 'emotes: a global belongs to nobody');
      ok(calls.includes('https://7tv.io/v3/users/twitch/71092938'),
        'emotes: 7TV twitch lookup uses the numeric user id');
    }

    // —— A name the channel and a provider's global set both use ——
    //
    // Plenty of them: catJAM, monkaS, PepeLaugh. The two requests race, the
    // global one is a single cached CDN response and usually wins, and whoever
    // arrived first used to keep the picture — so a channel that had added its
    // own version of a well-known emote had the global artwork drawn instead,
    // depending on which fetch came back first. The channel's own set is the
    // channel saying "ours, not that one".
    {
      const shared = (name) => makeSandbox({
        fetch: async (url) => {
          const u = String(url);
          if (u === 'https://7tv.io/v3/emote-sets/global') {
            return { ok: true, json: async () => ({
              emotes: [{ name, data: { host: { url: '//cdn.7tv.app/emote/global', files: [{ name: '2x.webp' }] } } }],
            }) };
          }
          if (/7tv\.io\/v3\/users\//.test(u)) {
            return { ok: true, json: async () => ({
              emote_set: { emotes: [{ name, data: { host: { url: '//cdn.7tv.app/emote/theirs', files: [{ name: '2x.webp' }] } } }] },
            }) };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });

      const FCM2 = load(shared('catJAM'), ...SHARED, 'src/background/emotes.js');
      const store = await FCM2.emoteLoader.thirdParty('twitch', 'somechannel', '71092938');
      eq(store.catJAM.url, 'https://cdn.7tv.app/emote/theirs/2x.webp',
        "emotes: a name in both sets is drawn with the channel's own picture");
      eq(store.catJAM.source, '7TV',
        'emotes: and labelled as the channel\u2019s rather than as a global');
      eq(store.catJAM.channel, true, 'emotes: still marked as the channel\u2019s');
      eq(store.catJAM.owner, 'somechannel', 'emotes: and still attributed to it');
    }

    {
      // 7TV's Kick integration 404s on a slug, so it must get the numeric id.
      const { FCM, calls } = build();
      const store = await FCM.emoteLoader.thirdParty('kick', 'xqc', '676');
      ok(calls.includes('https://7tv.io/v3/users/kick/676'),
        'emotes: 7TV kick lookup uses the numeric user id, not the slug');
      ok(!calls.some((c) => c.includes('/users/kick/xqc')),
        'emotes: the kick slug is never used as a 7TV key');
      ok(!calls.some(c => c.includes('/cached/users/') || c.includes('/room/id/')),
        'emotes: Kick IDs are never used for Twitch-specific BTTV and FFZ channel lookups');
      eq(store.bttvGlobal.source, 'BTTV Global', 'emotes: Kick also receives the BTTV global set');
      eq(store.ffzEmote.source, 'FFZ Global', 'emotes: Kick also receives the FFZ global set');
      ok(!store.bttvGlobal.channel && !store.ffzEmote.channel, 'emotes: shared globals have no channel owner');
      eq(store.ChannelPog.source, '7TV', 'emotes: kick channel 7TV set loaded');
    }

    {
      const { FCM } = build();
      FCM.getJson = async url => {
        if (url.includes('/cached/users/')) return {};
        if (url.includes('/cached/emotes/global')) return { malformed: true };
        if (url.includes('/set/global')) return { sets: { 1: { emoticons: [{ name: 'OnlyFFZ', urls: { 2: '//cdn.ffz/2' } }] } } };
        return null;
      };
      const store = await FCM.emoteLoader.thirdParty('twitch', 'chan', '1');
      eq(Object.keys(store), ['OnlyFFZ'], 'emotes: incomplete channel data and a malformed global set leave FFZ available');
    }

    {
      // A provider that fails must not take the others down with it.
      const sandbox = makeSandbox({
        fetch: async (url) => {
          if (String(url).includes('7tv.io/v3/emote-sets/global')) throw new Error('network down');
          if (String(url).includes('betterttv.net/3/cached/emotes/global')) {
            return { ok: true, json: async () => ([{ code: 'survivor', id: 'x1' }]) };
          }
          return { ok: false, status: 500, json: async () => ({}) };
        },
      });
      const FCM = load(sandbox, ...SHARED, 'src/background/emotes.js');
      const store = await FCM.emoteLoader.thirdParty('twitch', 'chan', '1');
      eq(store.survivor.url, 'https://cdn.betterttv.net/emote/x1/2x',
        'emotes: a failing provider does not block the rest');
    }
  })();
};

suites.theme = function () {
  // Builds a page whose <html> carries the given marks and whose chat sits
  // inside a container painted the given colour.
  function pageWith({ htmlClass = '', htmlAttrs = {}, bodyClass = '', chain = [] }) {
    const styles = new Map();
    const make = (bg) => {
      const el = { parentElement: null, className: '', dataset: {}, getAttribute: () => null };
      styles.set(el, { backgroundColor: bg });
      return el;
    };
    const nodes = chain.map(make);
    nodes.forEach((el, i) => { el.parentElement = nodes[i + 1] || null; });

    const body = make('rgba(0, 0, 0, 0)');
    body.className = bodyClass;
    if (nodes.length) nodes[nodes.length - 1].parentElement = body;

    const root = {
      className: htmlClass,
      dataset: htmlAttrs.dataset || {},
      getAttribute: (k) => htmlAttrs[k] || null,
      parentElement: null,
    };
    styles.set(root, { backgroundColor: 'rgba(0, 0, 0, 0)' });
    body.parentElement = root;

    return {
      sandbox: {
        document: { documentElement: root, body },
        getComputedStyle: (el) => styles.get(el) || { backgroundColor: '' },
        window: { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
      },
      chat: nodes[0] || body,
    };
  }

  function detect(spec) {
    const page = pageWith(spec);
    const sandbox = makeSandbox({
      ...page.sandbox,
      MutationObserver: function () { this.observe = () => {}; this.disconnect = () => {}; },
    });
    sandbox.window.matchMedia = page.sandbox.window.matchMedia;
    const FCM = load(sandbox, ...SHARED, 'src/content/sites.js');
    return FCM.detectSiteTheme(page.chat);
  }

  // Twitch marks the root element; Kick uses a Tailwind-style class.
  eq(detect({ htmlClass: 'tw-root--theme-dark' }), 'dark', 'theme: Twitch dark class');
  eq(detect({ htmlClass: 'tw-root--theme-light' }), 'light', 'theme: Twitch light class');
  eq(detect({ htmlAttrs: { 'data-a-theme': 'dark' } }), 'dark', 'theme: Twitch theme attribute');
  eq(detect({ htmlClass: 'dark' }), 'dark', 'theme: Kick dark class');
  eq(detect({ htmlClass: 'light' }), 'light', 'theme: Kick light class');
  eq(detect({ htmlAttrs: { dataset: { theme: 'light' } } }), 'light', 'theme: data-theme attribute');

  // With no marks at all, what the page is actually painted decides it. This
  // is what keeps working when either site renames its classes.
  eq(detect({ chain: ['rgb(24, 24, 27)'] }), 'dark', 'theme: a dark background reads as dark');
  eq(detect({ chain: ['rgb(255, 255, 255)'] }), 'light', 'theme: a white background reads as light');
  eq(detect({ chain: ['rgb(240, 240, 245)'] }), 'light', 'theme: an off-white background reads as light');
  eq(detect({ chain: ['rgb(14, 14, 16)'] }), 'dark', 'theme: near-black reads as dark');

  // A transparent element paints nothing, so the search continues upward.
  eq(detect({ chain: ['rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)'] }), 'light',
    'theme: a transparent child defers to the first painted ancestor');
  eq(detect({ chain: ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgb(20, 20, 20)'] }), 'dark',
    'theme: it keeps climbing past every transparent layer');

  // A class name that merely contains the word must not win.
  eq(detect({ htmlClass: 'darkroom-player', chain: ['rgb(255, 255, 255)'] }), 'light',
    'theme: "darkroom" is not a dark-mode marker');
  eq(detect({ htmlClass: 'has-light-sidebar', chain: ['rgb(255,255,255)'] }), 'light',
    'theme: hyphenated markers still resolve sensibly');
};

// Exercise both real site adapters and the bridge, including controls that
// disappear between the last render and a click.
suites.nativefooter = function () {
  function page(id, buttons) {
    const clicks = [];
    const sandbox = buildDomStub(el => el('main', {}, [
      el('button', { id: 'player-settings', 'aria-label': 'Chat Settings' }),
      el('div', id === 'kick' ? { id: 'chatroom-footer' } : { class: 'chat-input' }, [
        el('div', { 'data-test-selector': 'chat-input-buttons-container' }, buttons(el)),
      ]),
    ]));
    sandbox.getComputedStyle = () => ({ display: 'block', visibility: 'visible' });
    const FCM = load(sandbox, ...SHARED, 'src/content/native.js', 'src/content/sites.js');
    for (const button of sandbox.document.querySelectorAll('button,[role="button"]')) {
      button.click = () => clicks.push(button.id);
    }
    const bridge = FCM.createNativeBridge(FCM.SITES[id]);
    return { bridge, clicks, get: selector => sandbox.document.querySelector(selector) };
  }

  const cdn = 'https://static-cdn.jtvnw.net/';
  const badge = cdn + 'badges/v1/example/1';
  const points = cdn + 'channel-points-icons/123/example/image-1.png';
  const twitch = page('twitch', el => [
    el('button', { id: 'badge', 'data-a-target': 'chat-badge-carousel-badge-icon' },
      [el('img', { id: 'identity-icon', src: badge })]),
    el('div', { 'data-test-selector': 'community-points-summary' }, [
      el('button', { id: 'balances', 'aria-label': 'Power-ups & Rewards' }, [
        el('span', { 'data-test-selector': 'bits-balance-string', _text: '62' }),
        el('span', {}, [
          el('img', { id: 'points-icon', src: points }),
          el('span', { 'data-test-selector': 'copo-balance-string', _text: '17.3K' }),
        ]),
      ]),
      el('button', { id: 'cheer', 'data-a-target': 'bits-button' }),
      el('button', { id: 'drops', 'data-a-target': 'drops-button' }),
    ]),
    el('button', { id: 'gear', 'data-a-target': 'chat-settings' }),
    el('button', { id: 'submit', 'data-a-target': 'chat-send-button', _text: 'Chat' }),
  ]);
  eq(twitch.bridge.stats(), { points: '17.3K', bits: '62', hasPoints: true, hasBits: true,
    canClaim: false, claimNamed: false, hasIdentity: true, hasSettings: true, hasCheer: true,
    identityIcon: badge, pointsIcon: points, hasDrops: true, hasGifs: false, hasMenu: true },
    'footer: Twitch exposes both amounts, custom images and separate actions without a false bonus');
  for (const kind of ['identity', 'cheer', 'bits', 'points', 'settings', 'drops']) {
    ok(twitch.bridge.activate(kind), 'footer: Twitch opens ' + kind);
  }
  eq(twitch.bridge.activate('claim'), false, 'footer: Cheer and Drops inside the summary are never bonus claims');
  eq(twitch.bridge.activate('invalid'), false, 'footer: an unknown action cannot open another menu');
  eq(twitch.clicks, ['badge', 'cheer', 'balances', 'balances', 'gear', 'drops'],
    'footer: both amounts open rewards, only the confetti button opens Cheer, and Send is untouched');

  const nested = page('twitch', el => [
    el('button', { 'aria-label': 'Bits and Points Balances' }, [
      el('img', { src: cdn + 'bits.png' }),
      el('img', { src: points }),
      el('span', {}, [el('span', { 'data-test-selector': 'copo-balance-string', _text: '10' })]),
    ]),
  ]);
  eq(nested.bridge.stats().pointsIcon, points, 'footer: find custom points artwork across nested balance wrappers');

  const image = twitch.get('#identity-icon');
  image.currentSrc = badge + 'x';
  eq(twitch.bridge.stats().identityIcon, badge + 'x', 'footer: prefer the badge currently selected by the page');
  for (const unsafe of ['http://static-cdn.jtvnw.net/x', 'https://static-cdn.jtvnw.net.example/x',
    'https://static-cdn.jtvnw.net@bad.example/x', 'data:image/png;base64,AA', 'javascript:void(0)']) {
    image.currentSrc = unsafe;
    twitch.get('#points-icon')._attrs.src = unsafe;
    eq(twitch.bridge.stats().identityIcon, '', 'footer: untrusted badge rejected');
    eq(twitch.bridge.stats().pointsIcon, '', 'footer: untrusted points image rejected');
  }
  twitch.get('#gear').disabled = true;
  twitch.get('#cheer')._attrs['aria-disabled'] = 'true';
  twitch.get('#balances')._attrs._hidden = true;
  const hidden = twitch.bridge.stats();
  ok(!hidden.hasSettings && !hidden.hasCheer && !hidden.hasPoints && !hidden.hasBits,
    'footer: disabled and stale controls disappear even if their values are still present');
  for (const kind of ['bits', 'points', 'settings', 'cheer']) {
    eq(twitch.bridge.activate(kind), false, 'footer: a stale ' + kind + ' control refuses activation');
  }

  const cheerOnly = page('twitch', el => [el('button', { 'aria-label': 'Cheer' })]);
  const single = cheerOnly.bridge.stats();
  ok(single.hasCheer && !single.hasBits && !single.hasSettings,
    'footer: Cheer alone creates no balance or player settings control');
  eq(cheerOnly.bridge.activate('bits'), false, 'footer: missing rewards cannot fall back to Cheer');
  const rewards = page('twitch', el => [
    el('button', { id: 'open', 'aria-label': 'Power-ups & Rewards' }),
    el('button', { id: 'gear', title: 'Chat Settings' }),
  ]);
  ok(rewards.bridge.stats().hasPoints, 'footer: named rewards may have no visible amount');
  eq(rewards.bridge.activate('cheer'), false, 'footer: rewards never stand in for Cheer');
  ok(rewards.bridge.activate('settings'), 'footer: title fallback opens only the gear');
  eq(rewards.clicks, ['gear'], 'footer: site settings are scoped to the composer');
  // Twitch has shipped the input and its buttons in different wrappers.
  for (const attrs of [{ class: 'chat-input' }, { 'data-test-selector': 'chat-input-buttons-container' }]) {
    const sandbox = buildDomStub(el => el('main', {}, [
      el('div', attrs, [
        el('button', { 'aria-label': 'Cheer' }),
        el('button', { 'data-a-target': 'chat-settings' }),
      ]),
    ]));
    const FCM = load(sandbox, ...SHARED, 'src/content/native.js', 'src/content/sites.js');
    const read = FCM.createNativeBridge(FCM.SITES.twitch).stats();
    ok(read.hasSettings && read.hasCheer, 'footer: gear and Cheer work with one composer wrapper');
  }
  const siblings = buildDomStub(el => el('main', {}, [
    el('div', { class: 'chat-input' }, [
      el('div', { class: 'community-points-summary' }, [
        el('button', { 'aria-label': 'Bits and Points Balances' }),
      ]),
      el('button', { 'aria-label': 'Cheer' }),
      el('button', { 'aria-label': 'Chat Settings' }),
    ]),
  ]));
  const adapters = load(siblings, ...SHARED, 'src/content/native.js', 'src/content/sites.js');
  const siblingStats = adapters.createNativeBridge(adapters.SITES.twitch).stats();
  ok(siblingStats.hasSettings && siblingStats.hasCheer && siblingStats.hasPoints,
    'footer: Twitch can place the gear and Cheer beside a summary that is the only known footer');

  const split = buildDomStub(el => el('main', {}, [
    el('div', { class: 'chat-input' }),
    el('div', { 'data-test-selector': 'chat-input-buttons-container' }, [
      el('button', { 'aria-label': 'Cheer' }),
      el('button', { 'data-a-target': 'chat-badge-carousel-badge-icon' }),
    ]),
  ]));
  const splitFCM = load(split, ...SHARED, 'src/content/native.js', 'src/content/sites.js');
  const splitStats = splitFCM.createNativeBridge(splitFCM.SITES.twitch).stats();
  ok(splitStats.hasCheer && splitStats.hasIdentity, 'footer: controls can be siblings of the Twitch text box');

  for (const id of ['twitch', 'kick']) {
    const onlyClaim = page(id, el => [el('button', {
      id: 'claim', 'data-test-selector': 'community-points-claim', 'aria-label': 'Claim channel points',
    })]);
    const stats = onlyClaim.bridge.stats();
    ok(stats.canClaim && !stats.hasPoints, 'footer: the only claim control is not a points menu on ' + id);
    eq(onlyClaim.bridge.activate('points'), false, 'footer: points never trigger a bonus claim on ' + id);
    eq(onlyClaim.clicks, [], 'footer: no unexpected claim');
  }

  rewards.get('#gear').click = () => { throw new Error('control detached'); };
  eq(rewards.bridge.activate('settings'), false, 'footer: losing a gear mid-click fails without retry');
  const send = page('twitch', el => [
    el('button', { 'aria-label': 'Chat settings', 'data-a-target': 'chat-send-button' }),
  ]);
  eq(send.bridge.activate('settings'), false, 'footer: mislabeled Twitch Send cannot open settings');
  const kickSend = page('kick', el => [
    el('button', { id: 'send-message-button', 'data-testid': 'channel-points-button' }, [
      el('span', { 'data-testid': 'identity-badge-chat_identity' }),
    ]),
  ]);
  eq(kickSend.bridge.activate('points'), false, 'footer: mislabeled Kick Send cannot open points');
  eq(kickSend.bridge.activate('identity'), false, 'footer: mislabeled Kick Send cannot open identity');

  const bonus = page('twitch', el => [el('div', { class: 'community-points-summary' }, [
    el('button', { id: 'bonus' }, [el('span', { class: 'claimable-bonus__icon' })]),
    el('button', { id: 'bits' }, [el('span', { 'data-test-selector': 'bits-balance-string', _text: '0' })]),
  ])]);
  const manual = bonus.bridge.stats();
  ok(manual.hasBits && !manual.hasPoints && manual.canClaim && !manual.claimNamed,
    'footer: bonus icon permits manual claim only and a lone Bits amount stays distinct');
  ok(bonus.bridge.activate('claim'), 'footer: the explicit bonus shortcut remains available');
  eq(bonus.clicks, ['bonus'], 'footer: the manual bonus targets only its own button');
  const named = page('twitch', el => [el('button', { 'aria-label': 'Claim Bonus' })]);
  ok(named.bridge.stats().claimNamed, 'footer: named bonuses still support the existing auto-claim setting');

  const kick = page('kick', el => [
    el('button', { id: 'points', 'data-testid': 'channel-points-button', _text: '22.8K' }),
    el('button', { id: 'buy', 'data-testid': 'get-kicks' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
    el('span', { 'data-testid': 'kicks-balance', _text: '450' }),
    el('button', { id: 'gift' }, [el('span', { 'data-testid': 'kicks-balance', _text: '0' })]),
    el('button', { id: 'badge' }, [el('svg', { 'data-ds-icon': 'IdentityBadge' })]),
    el('button', { id: 'gear' }, [el('svg', { 'data-ds-icon': 'Settings' })]),
    el('button', { id: 'send-message-button' }),
  ]);
  eq(kick.bridge.stats(), { points: '22.8K', bits: '0', hasPoints: true, hasBits: true,
    canClaim: false, claimNamed: false, hasIdentity: true, hasSettings: true, hasCheer: false,
    identityIcon: '', pointsIcon: '', hasDrops: false, hasGifs: false, hasMenu: true },
    'footer: Kick finds its actual gift control including zero, not the shop label or Get Kicks');
  for (const kind of ['identity', 'points', 'bits', 'settings']) {
    ok(kick.bridge.activate(kind), 'footer: Kick opens ' + kind);
  }
  for (const kind of ['cheer', 'drops']) {
    eq(kick.bridge.activate(kind), false, 'footer: Kick cannot open Twitch ' + kind);
  }
  eq(kick.clicks, ['badge', 'points', 'gift', 'gear'], 'footer: Kick never clicks Get Kicks or Send');

  // The live Kick footer uses a gift-shop button, a KicksColor icon and
  // a separate kicks-value span. There is no kicks-balance attribute.
  const liveShop = page('kick', el => [
    el('button', { id: 'old', 'aria-label': 'Send KICKs' }),
    el('button', { id: 'points', type: 'button', 'data-testid': 'channel-points-button', _text: '22.8K' }),
    el('button', { id: 'buy', 'data-testid': 'get-kicks' }, [el('svg', { 'data-ds-icon': 'KicksColor' })]),
    el('button', { id: 'hidden', _hidden: true, 'data-testid': 'gift-shop-button' }),
    el('span', {}, [el('button', { id: 'shop', type: 'button', 'data-testid': 'gift-shop-button', 'data-state': 'closed' }, [
      el('svg', { 'data-ds-icon': 'KicksColor' }),
      el('span', { 'data-testid': 'kicks-value', _text: '0' }),
    ])]),
  ]);
  eq(liveShop.bridge.stats().bits, '0', 'footer: real kicks-value zero is read from the current Kick footer');
  ok(liveShop.bridge.activate('bits'), 'footer: the native gift shop opens at zero');
  liveShop.get('[data-testid="kicks-value"]').textContent = '2.4K';
  eq(liveShop.bridge.stats().bits, '2.4K', 'footer: current Kick amount is read separately from the icon');
  ok(liveShop.bridge.activate('bits'), 'footer: the same opener works after a balance change');
  eq(liveShop.clicks, ['shop', 'shop'], 'footer: the verified shop button takes precedence over unrelated matches');

  const duplicateValue = page('kick', el => [
    el('button', { id: 'shop', type: 'button', 'data-testid': 'gift-shop-button' }, [
      el('span', { 'data-testid': 'kicks-value', _hidden: true, _text: '850' }),
      el('span', { 'data-testid': 'kicks-value' }),
      el('span', { id: 'current', 'data-testid': 'kicks-value', _text: '0' }),
    ]),
  ]);
  eq(duplicateValue.bridge.stats().bits, '0', 'footer: visible zero wins over stale hidden and empty shop values');

  duplicateValue.get('#current')._attrs._hidden = true;
  eq(duplicateValue.bridge.stats().bits, '', 'footer: hidden shop amounts are never read from the whole button');
  ok(duplicateValue.bridge.activate('bits'), 'footer: no visible amount is needed to open the shop');

  const shopOnly = page('kick', el => [
    el('button', { id: 'shop', type: 'button', 'data-testid': 'gift-shop-button' }),
  ]);
  ok(shopOnly.bridge.activate('bits'), 'footer: gift-shop-button is sufficient before the value and icon load');
  eq(shopOnly.clicks, ['shop'], 'footer: pressing the unloaded button targets the real opener');
  const migratingShop = page('kick', el => [
    el('button', { id: 'older' }, [el('span', { 'data-testid': 'kicks-balance', _text: '22' })]),
    el('button', { id: 'shop', type: 'button', 'data-testid': 'gift-shop-button' }, [
      el('span', { 'data-testid': 'kicks-balance', _text: '0' }),
    ]),
  ]);
  eq(migratingShop.bridge.stats().bits, '0', 'footer: use the labelled shop amount ahead of another readout');
  ok(migratingShop.bridge.activate('bits'), 'footer: support a gift shop carrying the older balance tag');
  eq(migratingShop.clicks, ['shop'], 'footer: another balance does not redirect the menu click');
  const colorOnly = page('kick', el => [
    el('button', { id: 'gift', _text: '0' }, [el('svg', { 'data-ds-icon': 'KicksColor' })]),
  ]);
  ok(colorOnly.bridge.activate('bits'), 'footer: the KicksColor fallback works without the test id');
  eq(colorOnly.clicks, ['gift'], 'footer: KicksColor targets the button containing the icon');
  const valueOnly = page('kick', el => [
    el('button', { id: 'gift' }, [el('span', { 'data-testid': 'kicks-value', _text: '0' })]),
  ]);
  eq(valueOnly.bridge.stats().bits, '0', 'footer: kicks-value independently identifies a zero balance');
  ok(valueOnly.bridge.activate('bits'), 'footer: a kicks-value span opens its enclosing menu trigger');
  eq(valueOnly.clicks, ['gift'], 'footer: the nested amount itself is never the click target');

  const buyOnly = page('kick', el => [
    el('button', { id: 'send-message-button', 'data-testid': 'chat-settings-button' }, [
      el('span', { 'data-testid': 'kicks-balance' }),
    ]),
    el('a', {}, [el('span', { 'data-testid': 'kicks-balance' })]),
    el('button', { 'aria-label': 'Buy Kicks' }),
    el('button', { 'aria-label': 'Get more Kicks' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
    el('button', { 'data-testid': 'get-kicks' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
  ]);
  const blocked = buyOnly.bridge.stats();
  ok(!blocked.hasSettings && !blocked.hasBits && !blocked.hasPoints,
    'footer: malformed Send, purchase link and buy controls do not become shortcuts');
  eq(buyOnly.bridge.activate('bits'), false, 'footer: unavailable gifts never fall back to Get Kicks');
  eq(buyOnly.bridge.activate('settings'), false, 'footer: a mislabelled Send cannot become Settings');
  eq(buyOnly.clicks, [], 'footer: no purchase or message action taken');

  const disabled = page('kick', el => [
    el('button', { id: 'gift', 'aria-disabled': 'true' }, [el('span', { 'data-testid': 'kicks-balance', _text: '0' })]),
  ]);
  eq(disabled.bridge.stats().bits, '0', 'footer: a disabled gift button still supplies the zero balance');
  eq(disabled.bridge.stats().hasBits, false, 'footer: disabled Kicks cannot be opened');
  eq(disabled.bridge.activate('bits'), false, 'footer: no action when the balance is read-only');

  const splitKicks = page('kick', el => [
    el('button', { 'data-testid': 'channel-points-button', _text: '25K' }),
    el('button', { id: 'other-count', _text: '77' }),
    el('button', { id: 'balance', 'aria-disabled': 'true', 'aria-label': 'Kicks balance' }, [
      el('span', { 'data-testid': 'kicks-balance', _text: '0' }),
      el('svg', { 'data-ds-icon': 'Kicks' }),
    ]),
    el('button', { id: 'purchase', 'data-testid': 'get-kicks', _text: 'Get KICKs' }),
    el('button', { id: 'shortcut', 'aria-label': 'Send KICKs' }),
  ]);
  eq(splitKicks.bridge.stats().bits, '0', 'footer: a disabled readout supplies the amount for a separate opener');
  ok(splitKicks.bridge.stats().hasBits, 'footer: a disabled zero does not mask the active Send KICKs button');
  ok(splitKicks.bridge.activate('bits'), 'footer: open Send KICKs at zero');
  splitKicks.get('#shortcut').disabled = true;
  eq(splitKicks.bridge.activate('bits'), false, 'footer: do not force a disabled host action');
  splitKicks.get('#shortcut').disabled = false;
  splitKicks.get('span').textContent = '150';
  eq(splitKicks.bridge.stats().bits, '150', 'footer: the amount can change independently of the button');
  ok(splitKicks.bridge.activate('bits'), 'footer: recheck for the restored opener without a balance threshold');
  eq(splitKicks.clicks, ['shortcut', 'shortcut'], 'footer: use only the enabled Send KICKs button');

  const labelledKicks = page('kick', el => [
    el('button', { id: 'submit', type: 'submit', _text: 'Send KICKs' }),
    el('form', {}, [el('button', { id: 'implicit', _text: 'Send KICKs' })]),
    el('div', { role: 'dialog' }, [el('button', { id: 'confirm', 'aria-label': 'Send KICKs' })]),
    el('button', { id: 'buy', title: 'Buy KICKs', _text: 'Send KICKs' }),
    el('div', { role: 'button', id: 'gift', _text: 'Send KICKs' }),
  ]);
  ok(labelledKicks.bridge.activate('bits'), 'footer: a labelled role button opens the menu without a balance');
  eq(labelledKicks.clicks, ['gift'], 'footer: skip submit buttons, confirmations inside panels and purchases');

  const noFallback = page('kick', el => [
    el('button', { 'data-testid': 'channel-points-button', _text: '1K' }),
    el('button', { id: 'count', _text: '7' }),
    el('button', { 'aria-disabled': 'true', 'aria-label': 'Send KICKs' }),
  ]);
  eq(noFallback.bridge.activate('bits'), false, 'footer: a disabled menu with no amount rules out a numeric guess');
  eq(noFallback.clicks, [], 'footer: no click on an unrelated count');

  const openPanel = page('kick', el => [
    el('div', { 'data-state': 'open' }, [el('button', { id: 'confirm', _text: 'Send KICKs' })]),
    el('button', { id: 'opener', 'data-state': 'closed' }, [
      el('svg', { 'data-ds-icon': 'Sparkle' }),
      el('svg', { 'data-ds-icon': 'Kicks' }),
    ]),
  ]);
  ok(openPanel.bridge.activate('bits'), 'footer: the Kicks icon may follow other icons');
  eq(openPanel.clicks, ['opener'], 'footer: ignore a confirmation inside a panel identified only by its open state');

  const lateKicks = page('kick', el => [
    el('button', { id: 'inactive' }, [el('span', { 'data-testid': 'kicks-balance', _text: '0' })]),
    el('div', { role: 'button', id: 'icon', _hidden: true }, [el('svg', { 'data-ds-icon': 'SendKicks' })]),
  ]);
  lateKicks.get('#inactive').disabled = true;
  eq(lateKicks.bridge.stats().hasBits, false, 'footer: an initially hidden menu does not register');
  lateKicks.get('#icon')._attrs._hidden = false;
  ok(lateKicks.bridge.activate('bits'), 'footer: an icon that mounted after polling opens immediately');
  eq(lateKicks.clicks, ['icon'], 'footer: only the newly available menu receives the click');

  const readOnly = page('kick', el => [
    el('button', { _hidden: true, _text: '850', title: 'Send Kick' }, [
      el('span', { 'data-testid': 'kicks-balance', _hidden: true, _text: '850' }),
      el('svg', { 'data-ds-icon': 'Kicks' }),
    ]),
    el('span', { 'aria-label': 'Kicks balance', _text: '42' }),
    el('span', { 'data-testid': 'kicks-balance', _text: '99' }),
    el('button', { 'data-testid': 'get-kicks', id: 'buy' }),
  ]);
  eq(readOnly.bridge.stats().bits, '42', 'footer: show the visible loose Kicks amount when there is no button');
  eq(readOnly.bridge.activate('bits'), false, 'footer: a loose balance cannot become a gift or purchase button');
  eq(readOnly.clicks, [], 'footer: no purchase clicks');

  const separate = page('kick', el => [
    el('span', { 'data-testid': 'kicks-balance', _text: '0' }),
    el('button', { id: 'gift', title: 'Send Kick' }),
  ]);
  eq(separate.bridge.stats().bits, '0', 'footer: the balance may be separate from the menu button');
  ok(separate.bridge.activate('bits'), 'footer: a separate gift button still opens Send Kick');
  eq(separate.clicks, ['gift'], 'footer: only the gift control was pressed');

  const beforeAmount = page('kick', el => [
    el('button', { id: 'gift', 'aria-label': 'Kicks balance' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
    el('span', { 'data-testid': 'kicks-balance', _text: '32' }),
  ]);
  eq(beforeAmount.bridge.stats().bits, '32', 'footer: a labelled icon before a separate readout keeps the amount');
  ok(beforeAmount.bridge.activate('bits'), 'footer: the icon still opens Send Kick');
  eq(beforeAmount.clicks, ['gift'], 'footer: a loose amount is never the target');

  const iconValue = page('kick', el => [
    el('button', { 'aria-disabled': 'true', _text: '125' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
    el('button', { id: 'gift', 'aria-label': 'Send KICKs' }),
  ]);
  eq(iconValue.bridge.stats().bits, '125', 'footer: a disabled icon-only balance still supplies a nonzero amount');
  ok(iconValue.bridge.activate('bits'), 'footer: the standalone opener works beside an icon-only amount');
  eq(iconValue.clicks, ['gift'], 'footer: only the separate menu opener is activated');

  const giftOnly = page('kick', el => [
    el('button', { id: 'gift', _text: '24' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
  ]);
  ok(giftOnly.bridge.stats().hasBits && !giftOnly.bridge.stats().hasPoints,
    'footer: the Kicks icon works without creating a duplicate points shortcut');
  eq(giftOnly.bridge.activate('points'), false, 'footer: unavailable points cannot fall back to Send Kick');
  const numeric = page('kick', el => [
    el('button', { 'data-testid': 'channel-points-button', 'aria-label': 'Points and Kicks', _text: '1.3K' }),
    el('button', { id: 'gift', _text: '27' }),
    el('button', { id: 'settings', 'aria-label': 'Chat settings' }),
  ]);
  eq(numeric.bridge.stats().bits, '27', 'footer: separate numeric gift control survives a renamed icon');
  ok(numeric.bridge.activate('settings'), 'footer: Kick accessible name fallback');
  ok(numeric.bridge.activate('bits'), 'footer: Kick numeric balance opens the gift menu');
  eq(numeric.clicks, ['settings', 'gift'], 'footer: Kick controls are distinct');

  const alternatives = page('kick', el => [
    el('button', { title: 'Get Kicks' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
    el('button', { 'aria-label': 'Send Kicks' }, [el('span', { 'data-testid': 'get-kicks' })]),
    el('button', { title: 'Gift subscriptions with Kicks' }, [el('svg', { 'data-ds-icon': 'Gift' })]),
    el('button', { id: 'gift', title: 'Send Kick', _text: '50' }),
  ]);
  ok(alternatives.bridge.activate('bits'), 'footer: the labelled gift button survives earlier decoys');
  eq(alternatives.clicks, ['gift'], 'footer: the labelled shortcut opens the actual Send Kick control');

  const icons = page('kick', el => [
    el('svg', { 'data-ds-icon': '' }),
    el('svg', { 'data-ds-icon': 'Kicks' }),
    el('button', { id: 'send-message-button' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
    el('button', { 'aria-label': 'Get Kicks' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
    el('button', { title: 'Gift a sub' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
    el('button', { id: 'gift' }, [el('svg', { 'data-ds-icon': 'Kicks' })]),
  ]);
  ok(icons.bridge.activate('bits'), 'footer: keep looking when an earlier icon is for purchases');
  eq(icons.clicks, ['gift'], 'footer: skip unclickable icons, subscriptions, purchases and Send');

  const unrelated = page('kick', el => [
    el('button', { 'data-testid': 'channel-points-button', _text: '12K' }),
    el('button', { _text: '7', title: 'Gifts' }),
    el('button', { _text: '8', 'aria-label': 'Subscriptions' }),
    el('button', { _text: '5' }, [el('svg', { 'data-ds-icon': 'Gift' })]),
  ]);
  ok(!unrelated.bridge.stats().hasBits, 'footer: other numbered gift controls are not Kicks');
  eq(unrelated.bridge.activate('bits'), false, 'footer: the generic gift icon cannot be activated');
  eq(unrelated.clicks, [], 'footer: no gift-sub clicks');
};

suites.native = function () {
  // A fake page just detailed enough for the region code: boxes, parents and
  // children. Every rect is [top, height]; width and left are fixed, because
  // nothing here turns on them beyond "is this a real element".
  function el({ rect = [0, 0], text = '', attrs = {}, kids = [] } = {}) {
    const node = {
      children: [],
      parentElement: null,
      style: {},
      textContent: text,
      // Real nodes carry this, and both the card cache and the cheap menu check
      // read it to tell "still in the page" from "swapped out by a re-render".
      isConnected: true,
      nodeType: 1,
      events: [],
      dispatchEvent(e) { node.events.push(e.type); return true; },
      contains(other) {
        for (let n = other; n; n = n.parentElement) if (n === node) return true;
        return false;
      },
      clicks: 0,
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      // Only ever asked for the media that proves a card has something in it.
      querySelector(sel) {
        return node.query && sel.split(',').some((s) => s.trim() === node.query)
          ? node.children[0] || null
          : null;
      },
      getBoundingClientRect() {
        const [top, height] = this.rect;
        return { top, height, bottom: top + height, left: 900, right: 1240, width: 340 };
      },
      click() { this.clicks++; },
    };
    node.rect = rect;
    kids.forEach((k) => { k.parentElement = node; node.children.push(k); });
    return node;
  }

  function page(root, dialogs = []) {
    const body = el({ rect: [0, 900], kids: [root] });
    const html = el({ rect: [0, 900], kids: [body] });
    return {
      body,
      document: {
        body,
        documentElement: html,
        querySelectorAll: () => dialogs,
        elementFromPoint: () => null,
      },
      window: {},
      getComputedStyle: (node) => ({ position: node.position || 'static' }),
    };
  }

  function bridgeFor(doc, site) {
    const { body, ...rest } = doc;
    function FakeEvent(type) { this.type = type; }
    const sandbox = makeSandbox({
      ...rest,
      window: { ...(rest.window || {}), MouseEvent: FakeEvent, PointerEvent: FakeEvent },
    });
    const FCM = load(sandbox, ...SHARED, 'src/content/native.js');
    return { FCM, bridge: FCM.createNativeBridge(site), body };
  }

  // ── Splitting the message list's own siblings ───────────────────────────────

  // Twitch's shape: the cards sit above the list, the composer below it, and an
  // absolutely-positioned viewer-card layer covers the lot. The list itself is
  // three wrappers deep, so the search has to climb to reach the level where
  // the siblings that matter actually live.
  const card = el({ rect: [262, 69] });
  const spacer = el({ rect: [331, 0] });
  const container = el({ rect: [331, 40] });
  const scroller = el({ rect: [331, 141], kids: [container] });
  const listWrap = el({ rect: [331, 141], kids: [scroller] });
  const notifications = el({ rect: [262, 0] });
  const input = el({ rect: [472, 191] });
  const viewerCard = el({ rect: [262, 401] });
  const content = el({
    rect: [262, 401],
    kids: [card, spacer, listWrap, notifications, input, viewerCard],
  });

  const tw = bridgeFor(page(content), {});
  const split = tw.FCM.splitChatSiblings(container);

  eq(split.above.length, 1, 'native: one card above the message list');
  ok(split.above[0] === card, 'native: the card above is the highlight stack');
  eq(split.below.length, 1, 'native: one element below the message list');
  ok(split.below[0] === input, 'native: the element below is the composer');

  // Everything the split deliberately leaves out.
  ok(!split.above.includes(spacer), 'native: a zero-height sibling is not a card');
  ok(!split.below.includes(notifications), 'native: an empty notifications slot is not a bar');
  ok(!split.above.includes(viewerCard) && !split.below.includes(viewerCard),
    'native: a layer overlapping the messages is neither above nor below');

  // Kick's shape: nothing qualifies at the list's own level, and the footer is
  // one further up.
  const kickPin = el({ rect: [110, 0] });
  const kickMessages = el({ rect: [110, 496] });
  const kickOverlay = el({ rect: [110, 12] });
  const kickWrap = el({ rect: [110, 496], kids: [kickOverlay, kickMessages] });
  const kickFooter = el({ rect: [606, 114] });
  const kickCol = el({ rect: [60, 660], kids: [kickPin, kickWrap, kickFooter] });
  const kickSplit = bridgeFor(page(kickCol), {}).FCM.splitChatSiblings(kickMessages);
  eq(kickSplit.above.length, 0, 'native: an empty pinned slot leaves nothing above');
  ok(kickSplit.below[0] === kickFooter, 'native: the climb reaches the footer a level up');

  // The same page once a pinned message arrives.
  kickPin.rect = [110, 54];
  kickWrap.rect = [164, 442];
  kickMessages.rect = [164, 442];
  kickOverlay.rect = [164, 12];
  const kickPinned = bridgeFor(page(kickCol), {}).FCM.splitChatSiblings(kickMessages);
  ok(kickPinned.above[0] === kickPin, 'native: a pinned message is found once it has height');

  // ── Kick's other card slot: a banner drawn over the top of the messages ────
  //
  // Kick does not push the chat down for a pinned message; it floats one over
  // the message list. That is still a card the overlay must not cover, and it
  // has to be told apart from the full-height layers both sites park there.
  {
    const list = el({ rect: [110, 496] });
    const banner = el({ rect: [110, 82], text: 'Pinned by moderator' });
    const emptySlot = el({ rect: [110, 12] });
    const bottomPill = el({ rect: [590, 30], text: 'scroll to bottom' });
    const fullLayer = el({ rect: [110, 496], text: 'viewer card' });
    const wrap = el({ rect: [110, 496], kids: [banner, emptySlot, bottomPill, fullLayer, list] });
    el({ rect: [60, 660], kids: [wrap] });

    const split = bridgeFor(page(wrap), {}).FCM.splitChatSiblings(list);
    eq(split.above.length, 1, 'native: exactly one banner is counted over the messages');
    ok(split.above[0] === banner, 'native: and it is the one with a pinned message in it');
    ok(!split.above.includes(emptySlot),
      'native: an empty slot at the top is padding, not a card');
    ok(!split.above.includes(fullLayer),
      'native: a layer covering the whole list is not a banner');
    ok(!split.above.includes(bottomPill),
      'native: something floating at the bottom is not a banner either');
  }

  // The guards on that, one at a time.
  {
    const build = (spec) => {
      const list = el({ rect: [110, 496] });
      const cand = el(spec);
      const wrap = el({ rect: [110, 496], kids: [cand, list] });
      el({ rect: [60, 660], kids: [wrap] });
      return { split: bridgeFor(page(wrap), {}).FCM.splitChatSiblings(list), cand };
    };
    let r = build({ rect: [110, 82], text: 'Pinned by moderator' });
    ok(r.split.above[0] === r.cand, 'native: a banner hugging the top counts');

    r = build({ rect: [110, 82] });
    eq(r.split.above.length, 0, 'native: a banner with nothing in it does not');

    r = build({ rect: [110, 14], text: 'x' });
    eq(r.split.above.length, 0, 'native: nor one too short to be a card');

    r = build({ rect: [180, 82], text: 'Pinned' });
    eq(r.split.above.length, 0, 'native: nor one floating away from the top');

    r = build({ rect: [110, 300], text: 'covers half the list' });
    eq(r.split.above.length, 0, 'native: nor one swallowing half the messages');

    // Content can be an image rather than text — a card is still a card.
    const list = el({ rect: [110, 496] });
    const withImg = el({ rect: [110, 82] });
    const img = el({ rect: [112, 60] });
    img.tagName = 'IMG';
    withImg.children.push(img); img.parentElement = withImg;
    withImg.query = 'img';
    const wrap = el({ rect: [110, 496], kids: [withImg, list] });
    el({ rect: [60, 660], kids: [wrap] });
    ok(bridgeFor(page(wrap), {}).FCM.splitChatSiblings(list).above[0] === withImg,
      'native: a banner whose content is an image counts too');
  }

  // ── Twitch's shape: a card drawn through a wrapper that measures nothing ──
  //
  // Taken from the live page. Twitch draws its community highlight — the hype
  // train, the pinned message, the poll — inside a chain of wrappers that
  // collapse to zero height, so the sibling beside the message list measures
  // 0px while an 83px card is painted through it. Measuring the sibling found
  // nothing and the overlay sat straight over the card.
  {
    const list = el({ rect: [333, 172] });
    const leaderboard = el({ rect: [262, 71], text: "daleburnshart67 1,200" });
    const emptySlot = el({ rect: [333, 0] });
    // The collapsed chain, card five levels down, exactly as Twitch nests it.
    const card = el({ rect: [333, 83], text: "Hype Train Level 3" });
    const inner = el({ rect: [333, 0], kids: [card] });
    const outer = el({ rect: [333, 0], kids: [inner] });
    const collapsed = el({ rect: [333, 0], kids: [outer] });
    const input = el({ rect: [505, 158], text: "Send a message" });
    const viewerCard = el({ rect: [262, 401] });
    const content = el({
      rect: [262, 458],
      kids: [leaderboard, emptySlot, collapsed, list, input, viewerCard],
    });
    const split = bridgeFor(page(content), {}).FCM.splitChatSiblings(list);
    ok(split.above.includes(card),
      "native: a card drawn through a zero-height wrapper is still found");
    ok(!split.above.includes(collapsed),
      "native: and it is the card that is measured, not the wrapper around it");
    ok(split.above.includes(leaderboard),
      "native: the card in flow above the list is found alongside it");
    ok(!split.above.includes(emptySlot),
      "native: a wrapper with nothing drawn through it is still nothing");
    ok(!split.above.includes(viewerCard) && !split.below.includes(viewerCard),
      "native: the viewer-card layer is still not a card");
    ok(split.below.includes(input), "native: the composer is still below");

    // The reason the share is measured against the column. This card cleared
    // the old bar by three pixels; a taller one on the same page did not,
    // because every card the site adds shortens the list it was judged against.
    const taller = el({ rect: [333, 150], text: "Hype Train Level 5" });
    inner.children = [taller];
    taller.parentElement = inner;
    const split2 = bridgeFor(page(content), {}).FCM.splitChatSiblings(list);
    ok(split2.above.includes(taller),
      "native: a taller card on a short list is a card, not a covering layer");

    // And the layer it must still be told apart from: one running to the foot
    // of the messages is covering them, whatever it measures.
    const layer = el({ rect: [333, 172], text: "viewer card" });
    inner.children = [layer];
    layer.parentElement = inner;
    const split3 = bridgeFor(page(content), {}).FCM.splitChatSiblings(list);
    ok(!split3.above.includes(layer),
      "native: something reaching the bottom of the messages is not a card");
  }
  // A message list with no siblings anywhere around it.
  const lonely = el({ rect: [100, 300] });
  const lonelyWrap = el({ rect: [100, 300], kids: [lonely] });
  const lonelySplit = bridgeFor(page(lonelyWrap), {}).FCM.splitChatSiblings(lonely);
  eq(lonelySplit.above.length, 0, 'native: nothing above means nothing to reveal');
  eq(lonelySplit.below.length, 0, 'native: nothing below either');

  // ── The card block as one box ───────────────────────────────────────────────

  const second = el({ rect: [200, 62] });
  const stacked = el({ rect: [200, 500], kids: [card, second, listWrap, input] });
  const stackedBridge = bridgeFor(page(stacked), { messageList: () => container }).bridge;
  const cards = stackedBridge.cards();
  eq(cards.top, 200, 'native: the card block starts at the topmost card');
  eq(cards.bottom, 331, 'native: and ends at the lowest');
  eq(cards.height, 131, 'native: which is the strip to leave to the site');
  eq(cards.elements.length, 2, 'native: both cards are kept, to be shown through');

  ok(bridgeFor(page(lonelyWrap), { messageList: () => lonely }).bridge.cards() === null,
    'native: no cards means no inset');
  ok(bridgeFor(page(content), { messageList: () => null }).bridge.cards() === null,
    'native: a chat whose message list cannot be found asks for nothing');

  // ── Balances ────────────────────────────────────────────────────────────────

  const FCM = bridgeFor(page(content), {}).FCM;
  const read = (spec) => FCM.readNativeBalance(el(spec));
  eq(read({ text: '12,480' }), '12,480', 'native: a plain balance is taken as it is');
  eq(read({ text: '12.4K' }), '12.4K', 'native: an abbreviated balance survives');
  eq(read({ text: ' 350 ' }), '350', 'native: surrounding whitespace is dropped');
  eq(read({ text: '24 Kicks' }), '24', 'native: Kicks is a unit, not a thousands suffix');
  eq(read({ text: '', attrs: { 'aria-label': '62 Bits' } }), '62', 'native: Bits does not mean billions');
  eq(read({ text: '17.3 K points' }), '17.3K', 'native: keep a standalone scale suffix');
  eq(read({ text: 'Kicks 350' }), '350', 'native: a number inside a label is found');
  eq(read({ text: '', attrs: { 'aria-label': 'Channel Points Balance: 1,234' } }), '1,234',
    'native: the accessible name is read when the node has no text of its own');
  eq(read({ text: 'Bits and Points Balances' }), '',
    'native: a control with no number reports no balance');
  eq(FCM.readNativeBalance(null), '', 'native: a missing control reports no balance');

  // ── Driving the site's own controls ─────────────────────────────────────────

  function controlPage({ claim = true, identity = false, drops = false } = {}) {
    const points = el({ rect: [620, 32], text: '4,201' });
    const bits = el({ rect: [620, 32], text: '350' });
    const open = el({ rect: [620, 32], attrs: { 'aria-label': 'Bits and Points Balances' } });
    const cheer = el({ rect: [580, 32], attrs: { 'aria-label': 'Cheer' } });
    const chest = el({ rect: claim ? [620, 32] : [0, 0] });
    const ident = identity
      ? el({ rect: [620, 32], attrs: { 'aria-label': 'Chat Identity' } })
      : null;
    // Twitch's drops crate is 32px square and carries no text at all, which is
    // the point of it: there is no balance to read, only a button to press.
    const crate = drops
      ? el({ rect: [32, 32], attrs: { 'aria-label': 'Drops' } })
      : null;
    const body = el({ rect: [262, 401] });
    const site = {
      id: 'twitch',
      messageList: () => container,
      nativeChatBody: () => body,
      nativeControls: () => ({
        pointsValue: points, bitsValue: bits, openBalances: open, cheer, claim: chest,
        chatIdentity: ident, drops: crate,
      }),
    };
    return { site, points, bits, open, cheer, chest, body, ident, crate };
  }

  const withClaim = controlPage();
  const cb = bridgeFor(page(content), withClaim.site).bridge;
  eq(cb.stats(), { points: '4,201', bits: '350', hasPoints: true, hasBits: true,
    canClaim: true, claimNamed: true, hasIdentity: false, hasSettings: false, hasCheer: true,
    identityIcon: '', pointsIcon: '', hasDrops: false, hasGifs: false, hasMenu: true },
    'native: both balances and a waiting bonus are reported');

  ok(cb.activate('points'), 'native: the rewards control is there to click');
  eq(withClaim.open.clicks, 1, 'native: and the click goes to the site’s own button');
  // Radix, which Kick builds with, opens on pointerdown rather than on click.
  // A bare click() is why its Kicks button did nothing at all.
  eq(withClaim.open.events, ['pointerdown', 'mousedown', 'pointerup', 'mouseup'],
    'native: a control is pressed the way a mouse presses it, not just clicked');
  ok(cb.activate('bits'), 'native: the Bits balance opens Power-ups & Rewards');
  eq(withClaim.open.clicks, 2, 'native: the two amounts use the same control');
  ok(cb.activate('cheer'), 'native: the separate cheer control is there to click');
  eq(withClaim.cheer.clicks, 1, 'native: and that click goes to the cheer button');
  ok(cb.activate('claim'), 'native: the bonus is there to claim');

  // ── Chat identity ──
  //
  // The colour a viewer's name is drawn in and which of their badges show
  // belong to the platform, and the overlay only renders them. So it opens the
  // platform's own control for it rather than offering a copy — and only when
  // the platform is actually showing one, the same rule the balances follow.
  {
    const withIdentity = controlPage({ identity: true });
    const ib = bridgeFor(page(content), withIdentity.site).bridge;
    eq(ib.stats().hasIdentity, true, 'native: an identity control the site shows is reported');
    ok(ib.activate('identity'), 'native: and it is there to press');
    eq(withIdentity.ident.clicks, 1, 'native: the press goes to the site\u2019s own button');
    // Kick's is Radix like the rest of its footer, so a bare click is not enough.
    eq(withIdentity.ident.events, ['pointerdown', 'mousedown', 'pointerup', 'mouseup'],
      'native: pressed the way a mouse presses it, not just clicked');
  }
  {
    const none = controlPage({ identity: false });
    const nb = bridgeFor(page(content), none.site).bridge;
    eq(nb.stats().hasIdentity, false,
      'native: a site not showing the control reports none');
    eq(nb.activate('identity'), false,
      'native: and nothing is pressed, rather than something else being guessed at');
  }
  eq(withClaim.chest.clicks, 1, 'native: and that click goes to the chest');

  // ── Drops ──
  //
  // The one control on the row with nothing to read off it. Twitch draws the
  // crate only while the channel is running a campaign the viewer is earning
  // in, and keeps the progress in a panel that is not in the page until the
  // crate is pressed — so presence is the whole signal, and the press is the
  // whole feature.
  {
    const running = controlPage({ drops: true });
    const db = bridgeFor(page(content), running.site).bridge;
    eq(db.stats().hasDrops, true, 'native: a drops control the site shows is reported');
    ok(db.activate('drops'), 'native: and it is there to press');
    eq(running.crate.clicks, 1, 'native: the press goes to the site’s own button');
    eq(running.crate.events, ['pointerdown', 'mousedown', 'pointerup', 'mouseup'],
      'native: pressed the way a mouse presses it, not just clicked');
    // The crate has no balance and must not be mistaken for one, or a chip
    // would appear on the row showing a number nothing on the page said.
    eq(db.stats().points, '4,201', 'native: drops leaves the balances alone');
    eq(db.stats().bits, '350', 'native: both of them');
  }
  {
    const quiet = controlPage({ drops: false });
    const qb = bridgeFor(page(content), quiet.site).bridge;
    eq(qb.stats().hasDrops, false,
      'native: a channel with no drops running reports none');
    eq(qb.activate('drops'), false,
      'native: and nothing is pressed, rather than the gear or Send being guessed at');
    eq(quiet.open.clicks, 0, 'native: in particular, not the balances button');
    eq(quiet.chest.clicks, 0, 'native: and not the chest either');
  }

  const noClaim = controlPage({ claim: false });
  const nb = bridgeFor(page(content), noClaim.site).bridge;
  eq(nb.stats().canClaim, false, 'native: an unrendered chest is no bonus');
  ok(!nb.activate('claim'), 'native: and claiming it is refused rather than sent nowhere');
  eq(noClaim.chest.clicks, 0, 'native: a control that is not on screen is never clicked');

  const bare = bridgeFor(page(content), { messageList: () => container }).bridge;
  const empty = { points: '', bits: '', hasPoints: false, hasBits: false, canClaim: false,
    claimNamed: false, hasIdentity: false, hasSettings: false, hasCheer: false, identityIcon: '',
    pointsIcon: '', hasDrops: false, hasGifs: false, hasMenu: false };
  eq(bare.stats(), empty,
    'native: a site with no controls of its own reports nothing');
  ok(!bare.activate('points'), 'native: and offers nothing to click');

  // A site adapter that throws must not take the overlay down with it.
  const angry = bridgeFor(page(content), {
    messageList: () => container,
    nativeControls: () => { throw new Error('selectors moved'); },
  }).bridge;
  eq(angry.stats(), empty,
    'native: a throwing adapter reads as no controls');

  // A gift button may say "Send Kicks" without showing a balance. A control
  // with nothing to count is still a control, and reporting the two separately
  // is what keeps it on the row.
  {
    const wordy = el({ rect: [620, 32], text: 'Send Kicks' });
    const numeric = el({ rect: [620, 32], text: '4.6K' });
    const rig = bridgeFor(page(content, []), {
      messageList: () => container,
      id: 'kick',
      nativeControls: () => ({ pointsValue: numeric, bitsValue: wordy, openBalances: numeric, sendKick: wordy, claim: null }),
    }).bridge;
    const st = rig.stats();
    eq(st.points, '4.6K', 'native: a control showing a balance reports it');
    eq(st.bits, '', 'native: one showing only words reports no balance');
    eq(st.hasBits, true, 'native: but is still reported as being there');
    eq(st.hasPoints, true, 'native: as is the other');
  }

  // ── Hiding the site's chat without hiding its cards ─────────────────────────

  const vis = controlPage();
  const visBridge = bridgeFor(page(stacked), { ...vis.site, messageList: () => container }).bridge;

  const block = visBridge.cards().elements;
  visBridge.setNativeHidden(true, block);
  eq(vis.body.style.visibility, 'hidden', 'native: the site’s own chat is hidden');
  eq(card.style.visibility, 'visible', 'native: but its cards are forced back into view');
  eq(second.style.visibility, 'visible', 'native: every card in the block, not only the first');

  visBridge.setNativeHidden(true, []);
  eq(vis.body.style.visibility, 'hidden', 'native: the chat stays hidden with the reveal off');
  eq(card.style.visibility, '', 'native: and the cards go back to being hidden with it');

  // A card the site swapped out is released and the new one takes over, which
  // is what keeps a hype train that starts mid-stream from staying hidden.
  visBridge.setNativeHidden(true, block);
  visBridge.setNativeHidden(true, [second]);
  eq(card.style.visibility, '', 'native: a card no longer in the block stops being forced');
  eq(second.style.visibility, 'visible', 'native: and the one still there stays forced');

  visBridge.setNativeHidden(true, block);
  visBridge.setNativeHidden(false, block);
  eq(vis.body.style.visibility, '', 'native: showing the chat again clears the override');
  eq(card.style.visibility, '', 'native: and the cards stop being forced');

  visBridge.setNativeHidden(true, block);
  visBridge.release();
  eq(vis.body.style.visibility, '', 'native: release puts the chat back');
  eq(card.style.visibility, '', 'native: and every card it touched');

  // ── Standing aside for the site's own menus ─────────────────────────────────

  const box = { left: 900, right: 1240, top: 260, bottom: 660 };
  const furniture = el({ rect: [200, 400] });
  const menu = el({ rect: [300, 300] });
  const tooltip = el({ rect: [300, 20] });
  const elsewhere = el({ rect: [1000, 300] });

  // Anything already on screen when the overlay mounts is the page's own
  // furniture. Treating it as a menu would leave the panel invisible for good.
  const seeded = bridgeFor(page(content, [furniture]), {}).bridge;
  ok(seeded.dialogOver(box) === null, 'native: a popup present at mount never triggers a peek');

  const menus = [];
  const watcher = bridgeFor(page(content, menus), {}).bridge;
  ok(watcher.dialogOver(box) === null, 'native: nothing open, nothing to stand aside for');

  menus.push(tooltip);
  ok(watcher.dialogOver(box) === null, 'native: a tooltip-sized popup is not worth hiding for');

  menus.push(elsewhere);
  ok(watcher.dialogOver(box) === null, 'native: a menu that misses the panel is left alone');

  menus.push(menu);
  ok(watcher.dialogOver(box) === menu, 'native: a menu over the panel is found');
  ok(watcher.dialogOver(null) === null, 'native: a closed panel covers nothing');

  menus.length = 0;
  ok(watcher.dialogOver(box) === null, 'native: closing the menu ends the peek');

  // ── A menu the site gives no role to, and reuses ──────────────────────────
  //
  // Twitch names its rewards panel `role="dialog"`. Kick names nothing and
  // portals a Radix dialog to the end of <body> — a full-screen backdrop plus a
  // panel centred on the window, so only the backdrop overlaps the chat column
  // at all. And Radix leaves a closed dialog mounted and reuses it, so "was it
  // just added" is a question that can only be answered once. What is asked
  // instead is whether it just *opened*.
  {
    // A backdrop the page keeps mounted and toggles, the way Radix does.
    const backdrop = el({ rect: [0, 720] });
    backdrop.position = 'fixed';
    backdrop.rect = [0, 0];                     // mounted but closed
    const doc = page(content, []);
    doc.body.children.push(backdrop);
    backdrop.parentElement = doc.body;
    const rig = bridgeFor(doc, {});
    const b = rig.bridge;

    ok(b.dialogOver(box) === null, 'native: a closed backdrop is not a menu');

    b.expectMenu();
    backdrop.rect = [0, 720];                   // opened
    ok(b.dialogOver(box) === backdrop,
      'native: an unlabelled backdrop that just opened is found');
    eq(b.dialogStillOpen(), true, 'native: and is then tracked the cheap way');

    backdrop.rect = [0, 0];                     // closed again, still mounted
    eq(b.dialogStillOpen(), false, 'native: closing it ends the peek');

    // The reuse that broke this: the same element opening a second time.
    b.expectMenu();
    backdrop.rect = [0, 720];
    ok(b.dialogOver(box) === backdrop,
      'native: the same element opening again is found again');
  }

  // Something already on screen is the page's own furniture, not a menu.
  {
    const standing = el({ rect: [0, 720] });
    standing.position = 'fixed';
    const doc = page(content, []);
    doc.body.children.push(standing);
    standing.parentElement = doc.body;
    const rig = bridgeFor(doc, {});
    ok(rig.bridge.dialogOver(box) === null,
      'native: a layer that was already open when the overlay mounted is ignored');
    rig.bridge.expectMenu();
    ok(rig.bridge.dialogOver(box) === null, 'native: and stays ignored while it stays open');
  }

  // Everything a portalled candidate still has to clear.
  {
    const reject = (label, rect, position) => {
      const node = el({ rect: [0, 0] });
      node.position = position;
      const doc = page(content, []);
      doc.body.children.push(node);
      node.parentElement = doc.body;
      const rig = bridgeFor(doc, {});
      rig.bridge.expectMenu();
      node.rect = rect;
      ok(rig.bridge.dialogOver(box) === null, `native: ${label}`);
    };
    reject('a body child in normal flow is not a menu', [0, 720], 'static');
    reject('a popup too small to be a menu is not one', [300, 30], 'fixed');
    reject('a menu that misses the panel is not one', [1000, 300], 'fixed');
  }

  // ── Noticing a cover without recognising it ───────────────────────────────
  //
  // The check that does not depend on the site's markup: sample what is
  // actually painted over the messages. Kick draws its panels in several
  // shapes and names none of them, so this is the one that holds regardless.
  {
    const list = el({ rect: [110, 400] });
    const wrap = el({ rect: [110, 400], kids: [list] });
    el({ rect: [60, 660], kids: [wrap] });

    let topmost = list;                      // nothing covering to begin with
    const doc = page(wrap, []);
    doc.document.elementFromPoint = () => topmost;
    const rig = bridgeFor(doc, { messageList: () => list });

    eq(rig.bridge.coveringChat(), false, 'native: the messages being on top means nothing covers them');

    const ancestor = wrap;
    topmost = ancestor;
    eq(rig.bridge.coveringChat(), false, 'native: nor does the column they sit inside');

    const panel = el({ rect: [300, 300], text: 'gift shop' });
    topmost = panel;
    eq(rig.bridge.coveringChat(), true, 'native: something else on top is a cover');

    // A row inside the list is still the list.
    const row = el({ rect: [200, 40] });
    row.parentElement = list; list.children.push(row);
    topmost = row;
    eq(rig.bridge.coveringChat(), false, 'native: a message row is not a cover');
  }

  // Kick's reward details shrink below all four sampled chat points on a
  // tall window. Keep watching the actual rewards wrapper, including when it
  // closes by clipping its still-mounted children to zero height.
  {
    const list = el({ rect: [143, 926] });
    const wrap = el({ rect: [110, 1105], kids: [list] });
    const attrs = {};
    const panel = el({ rect: [555, 608], attrs, kids: [el({ rect: [859, 304] })] });
    let reward = panel;
    let cover = null;
    const doc = page(wrap, []);
    doc.document.getElementById = (id) => id === 'rewards-panel' ? reward : null;
    doc.getComputedStyle = (node) => ({ position: 'static', ...node.style });
    doc.document.elementFromPoint = (x, y) => {
      if (cover) return cover;
      if (reward && !reward.style.visibility && !reward.style.display
        && attrs['data-state'] !== 'closed') {
        const r = reward.getBoundingClientRect();
        if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return reward;
      }
      return list;
    };
    const kick = bridgeFor(doc, { id: 'kick', messageList: () => list }).bridge;
    eq(kick.coveringChat(), true, 'kick rewards: the initial tall list keeps the overlay hidden');
    panel.rect = [859, 304];
    eq(kick.coveringChat(), true, 'kick rewards: the short Hydrate confirmation stays uncovered');
    panel.rect = [555, 608];
    eq(kick.coveringChat(), true, 'kick rewards: going back to the reward list stays uncovered');
    panel.rect = [1163, 0];
    eq(kick.coveringChat(), false, 'kick rewards: closing the wrapper restores the overlay despite sized children');
    panel.rect = [859, 304];
    eq(kick.coveringChat(), true, 'kick rewards: reopening the same wrapper is detected');
    panel.style.visibility = 'hidden';
    eq(kick.coveringChat(), false, 'kick rewards: a hidden wrapper is not an open reward');
    panel.style.visibility = '';
    panel.style.display = 'none';
    eq(kick.coveringChat(), false, 'kick rewards: display none is not an open reward');
    panel.style.display = '';
    attrs['data-state'] = 'closed';
    eq(kick.coveringChat(), false, 'kick rewards: an explicit closed state wins over its size');
    delete attrs['data-state'];
    panel.rect = [1100, 304];
    eq(kick.coveringChat(), false, 'kick rewards: a panel outside the messages does not hold the overlay');
    panel.rect = [1049, 20];
    eq(kick.coveringChat(), false, 'kick rewards: a tiny remnant of a closing panel is ignored');
    reward = null;
    eq(kick.coveringChat(), false, 'kick rewards: a removed panel lets the overlay return');
    cover = el({ rect: [300, 300] });
    eq(kick.coveringChat(), true, 'kick rewards: other native menus still use the generic cover fallback');
    cover = null;
    reward = el({ rect: [859, 304] });
    eq(kick.coveringChat(), true, 'kick rewards: a replaced wrapper is read fresh');
    const twitch = bridgeFor(doc, { id: 'twitch', messageList: () => list }).bridge;
    eq(twitch.coveringChat(), false, 'kick rewards: the named-panel check is scoped to Kick');
    list.rect = [143, 2000]; reward.rect = [1933, 304];
    eq(kick.coveringChat(), true, 'kick rewards: detection does not depend on window height');
  }

  // With no message list to sample over there is nothing to say.
  {
    const doc = page(content, []);
    doc.document.elementFromPoint = () => null;
    eq(bridgeFor(doc, { messageList: () => null }).bridge.coveringChat(), false,
      'native: no message list means no opinion');
  }

  // The cheap check used while a menu is open, which is what keeps the tick off
  // a document-wide query for as long as one is up.
  const live = [];
  const cheap = bridgeFor(page(content, live), {}).bridge;
  eq(cheap.dialogStillOpen(), false, 'native: nothing open, nothing to stay aside for');

  const openMenu = el({ rect: [300, 300] });
  openMenu.parentElement = content;
  live.push(openMenu);
  ok(cheap.dialogOver(box) === openMenu, 'native: the menu is found by the full scan');
  eq(cheap.dialogStillOpen(), true, 'native: and the cheap check agrees it is still up');

  openMenu.rect = [300, 10];
  eq(cheap.dialogStillOpen(), false, 'native: a menu collapsed to nothing counts as closed');
  eq(cheap.dialogStillOpen(), false, 'native: and stays closed once let go of');

  // A menu the site removes outright, which is the usual way one closes.
  const removed = el({ rect: [300, 300] });
  live.length = 0;
  live.push(removed);
  ok(cheap.dialogOver(box) === removed, 'native: the replacement menu is found');
  removed.isConnected = false;
  eq(cheap.dialogStillOpen(), false, 'native: a menu taken out of the page counts as closed');
};

suites.auth = function () {
  const pack = require(path.join(ROOT, 'tools', 'pack.js'));
  // A Chrome extension's sign-in address with a real 32-letter ID — the one this
  // extension's manifest key pins — rather than a short stand-in the worker
  // would refuse to forward anything to.
  const CHROME_REDIRECT = 'https://bbjieacidkcngofgddlfipiajcchdaik.chromiumapp.org/';
  // And this add-on's in Firefox, as pack.js works it out from the gecko ID.
  const FIREFOX_REDIRECT = pack.firefoxRedirectUrl();
  // What a current worker's /kick-config says it can do.
  const WORKER_FEATURES = ['kick-authorize', 'allizom-redirect'];

  /**
   * auth.js over a stubbed extension API and network.
   *   browser — 'chrome' (default) or 'firefox': where runtime.getURL says the
   *     extension is served from, which is what FCM.BROWSER is read from. As
   *     Firefox, launchWebAuthFlow also turns links away the way Firefox does.
   *   redirectUrl — what identity.getRedirectURL answers
   *   features — what /kick-config lists: a current worker's by default, null
   *     for a worker from before there was a list
   *   grants — the origins permissions.contains says are granted (every one by
   *     default); noPermissionsApi leaves that API out altogether
   */
  function build({
    redirect, launchError, tokenResponse, configResponse, twitchConfig,
    redirectUrl = CHROME_REDIRECT, browser = 'chrome', features, grants, noPermissionsApi,
  } = {}) {
    const store = {};
    const calls = [];
    const sandbox = makeSandbox({
      chrome: {
        identity: {
          getRedirectURL: () => redirectUrl,
          launchWebAuthFlow: (opts, cb) => {
            calls.push({ authUrl: opts.url, interactive: opts.interactive });
            if (launchError) { sandbox.chrome.runtime.lastError = { message: launchError }; cb(); return; }
            // Firefox checks the link before it opens anything: a redirect_uri
            // that is not the add-on's own address is refused on the spot, and
            // a link with none is taken to mean that address.
            if (browser === 'firefox') {
              const asked = new URL(opts.url).searchParams.get('redirect_uri');
              if (asked !== null && !asked.startsWith(redirectUrl)) {
                sandbox.chrome.runtime.lastError = { message: 'redirect_uri not allowed' };
                cb();
                sandbox.chrome.runtime.lastError = null;
                return;
              }
            }
            const back = typeof redirect === 'function' ? redirect(opts.url) : redirect;
            // A redirect worked out by the real worker arrives later, as one
            // coming back over the network would.
            if (back && typeof back.then === 'function') {
              back.then(cb, (e) => {
                sandbox.chrome.runtime.lastError = { message: String(e && e.message) };
                cb();
                sandbox.chrome.runtime.lastError = null;
              });
              return;
            }
            cb(back);
          },
        },
        runtime: {
          lastError: null,
          getURL: (p = '') => `${browser === 'firefox' ? 'moz-extension' : 'chrome-extension'}://x/${p}`,
        },
        ...(noPermissionsApi ? {} : {
          permissions: {
            contains: async ({ origins = [] } = {}) => {
              calls.push({ permissionsAsked: origins });
              return !Array.isArray(grants) || origins.every((o) => grants.includes(o));
            },
          },
        }),
        tabs: {
          onUpdated: { addListener: (fn) => { sandbox.__onUpdated = fn; }, removeListener: () => {} },
          onRemoved: { addListener: () => {}, removeListener: () => {} },
          remove: () => {},
          get: () => {},
          create: (opts, cb) => {
            calls.push({ tabUrl: opts.url });
            cb({ id: 7 });
            // Stand in for the browser reaching the redirect: nothing is
            // listening there, but the tab's URL still changes to it.
            const back = typeof redirect === 'function' ? redirect(opts.url) : redirect;
            setTimeout(() => sandbox.__onUpdated(7, { url: back }, { id: 7, url: back }), 0);
          },
        },
        storage: {
          local: {
            get: async (k) => ({ [k]: store[k] }),
            set: async (o) => { Object.assign(store, o); },
          },
          sync: { get: async () => ({}), set: async () => {} },
        },
      },
      crypto: {
        getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = i; return a; },
        subtle: { digest: async () => new Uint8Array(32).buffer },
      },
      btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
      TextEncoder,
      fetch: async (url, init) => {
        const u = String(url);
        calls.push({ url: u, method: (init && init.method) || 'GET', body: init && init.body });
        if (u.includes('/oauth2/validate')) {
          return { ok: true, json: async () => ({ user_id: '55', login: 'me', scopes: ['chat:edit'], expires_in: 3600 }) };
        }
        if (u.includes('/kick-config')) {
          const answer = configResponse || {
            client_id: 'kick-cid',
            ...(features === null ? {} : { features: features === undefined ? WORKER_FEATURES : features }),
          };
          return { ok: true, json: async () => answer };
        }
        if (u.includes('/twitch-config')) {
          if (twitchConfig === 'offline') throw new TypeError('Failed to fetch');
          return { ok: true, json: async () => (twitchConfig || { client_id: 'tw-cid' }) };
        }
        if (u.includes('/kick-token') || u.includes('/kick-refresh')) {
          // A refresh that cannot leave the machine at all, which is a
          // different thing from one Kick turned down.
          if (tokenResponse === 'offline') throw new TypeError('Failed to fetch');
          // A function, so a test can answer the second request differently
          // from the first — which is how Kick treats a rotated refresh token.
          const answer = typeof tokenResponse === 'function' ? tokenResponse() : tokenResponse;
          const body = answer || { access_token: 'KA', refresh_token: 'KR', expires_in: 3600 };
          // Carries a status the way a real response does, so "the token is
          // spent" can be told from "the proxy is having a bad day".
          const status = body.error ? (body.__status || 400) : 200;
          return { ok: !body.error, status, json: async () => body };
        }
        if (u.includes('/users')) {
          return { ok: true, json: async () => ({ data: [{ name: 'kickme', user_id: 7 }] }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });
    const FCM = load(sandbox, ...SHARED, 'src/background/auth.js');
    return { FCM, store, calls, sandbox };
  }

  return (async () => {
    const FCM_SHARED = 'http://localhost:8080/friendly-chat.html';

    // ── Twitch implicit grant ──
    {
      const { FCM, store, calls } = build({
        redirect: (url) => {
          const state = new URL(url).searchParams.get('state');
          return CHROME_REDIRECT + '#access_token=TW&state=' + state;
        },
      });
      const result = await FCM.auth.connect('twitch', {});
      eq(result.login, 'me', 'auth: twitch reports who signed in');

      // The client id is not written into the extension. It comes from the
      // proxy, the same way Kick's does, so the application this build signs in
      // against can be changed without shipping an update to every install.
      ok(calls.some((c) => (c.url || '').includes('/twitch-config')),
        'auth: the proxy is asked which Twitch application to sign in against');
      const authUrl = new URL(calls.find((c) => c.authUrl).authUrl);
      eq(authUrl.searchParams.get('client_id'), 'tw-cid',
        'auth: and that is the application the sign-in is sent to');
      const saved0 = store[FCM.STORAGE_KEYS.auth].twitch;
      eq(saved0.clientId, 'tw-cid',
        'auth: stored with the token, because every later Helix call has to send it');
      eq(authUrl.searchParams.get('response_type'), 'token', 'auth: twitch uses the implicit grant');
      eq(authUrl.searchParams.get('redirect_uri'), CHROME_REDIRECT,
        'auth: the extension redirect is what gets registered');
      ok(authUrl.searchParams.get('scope').includes('moderator:manage:banned_users'),
        'auth: moderation scope is requested, or the mod tools could never appear');
      ok(authUrl.searchParams.get('scope').includes('user:write:chat'),
        'auth: sending scope is requested');
      ok(authUrl.searchParams.get('state'), 'auth: a state value is sent');

      const saved = store[FCM.STORAGE_KEYS.auth].twitch;
      eq(saved.accessToken, 'TW', 'auth: the token is stored');
      eq(saved.userId, '55', 'auth: the account id is stored for sending');
      ok(saved.validatedAt > 0,
        'auth: the validation at sign-in is recorded, so it counts as the first of the hourly ones Twitch requires');
      ok(saved.expiresAt > Date.now(), 'auth: an expiry is recorded');

      const summary = await FCM.auth.summary();
      eq(summary.twitch.connected, true, 'auth: the summary reports connected');
      eq(summary.twitch.token, undefined, 'auth: the summary never carries the token itself');
    }

    // ── An id set in the options is the one Twitch refused nothing about ──
    //
    // That box exists for somebody Twitch has told to register their own
    // application. Asking the proxy would hand them straight back the id that
    // was turned down, so theirs wins outright and the proxy is left alone.
    {
      const { FCM, calls } = build({
        redirect: (url) => CHROME_REDIRECT + '#access_token=TW&state='
          + new URL(url).searchParams.get('state'),
      });
      await FCM.auth.connect('twitch', { twitchClientId: 'my-own-app' });
      const authUrl = new URL(calls.find((c) => c.authUrl).authUrl);
      eq(authUrl.searchParams.get('client_id'), 'my-own-app',
        'auth: a client id set in the options is the one used');
      ok(!calls.some((c) => (c.url || '').includes('/twitch-config')),
        'auth: and the proxy is not asked to contradict it');
    }

    // ── A proxy with no Twitch id says which secret is missing ──
    //
    // The failure is a deployment that was never finished, and the message has
    // to name the thing to do about it — otherwise it surfaces as a sign-in
    // that simply does not work.
    {
      const { FCM } = build({
        twitchConfig: { client_id: '' },
        redirect: CHROME_REDIRECT + '#access_token=TW',
      });
      let threw = '';
      try { await FCM.auth.connect('twitch', {}); } catch (e) { threw = e.message; }
      contains(threw, 'TWITCH_CLIENT_ID', 'auth: an unconfigured proxy names the secret to set');
    }

    // ── A proxy that cannot be reached is a different problem ──
    //
    // One is a URL to check and the other is a secret that was never set.
    // Reporting either as the other sends somebody to fix the wrong thing.
    {
      const { FCM } = build({
        twitchConfig: 'offline',
        redirect: CHROME_REDIRECT + '#access_token=TW',
      });
      let threw = '';
      try { await FCM.auth.connect('twitch', {}); } catch (e) { threw = e.message; }
      contains(threw, 'Could not reach the proxy',
        'auth: an unreachable proxy is reported as one, not as a missing secret');
      missing(threw, 'TWITCH_CLIENT_ID',
        'auth: and does not send anybody off to set a secret that may be there already');
    }

    // ── A mismatched state must be refused ──
    {
      const { FCM } = build({ redirect: CHROME_REDIRECT + '#access_token=TW&state=wrong' });
      let threw = '';
      try { await FCM.auth.connect('twitch', {}); } catch (e) { threw = e.message; }
      contains(threw, 'did not match', 'auth: a forged or stale response is rejected');
    }

    // ── The provider refusing is reported, not swallowed ──
    {
      const { FCM } = build({ redirect: CHROME_REDIRECT + '#error=access_denied' });
      let threw = '';
      try { await FCM.auth.connect('twitch', {}); } catch (e) { threw = e.message; }
      contains(threw, 'access_denied', 'auth: a refusal surfaces its reason');
    }

    // ── A closed sign-in window is reported ──
    {
      const { FCM } = build({ redirect: undefined });
      let threw = '';
      try { await FCM.auth.connect('twitch', {}); } catch (e) { threw = e.message; }
      contains(threw, 'closed', 'auth: closing the window is explained');
    }

    // ── Kick PKCE ──
    {
      const { FCM, store, calls } = build({
        redirect: (url) => {
          const state = new URL(url).searchParams.get('state');
          return CHROME_REDIRECT + '?code=CODE&state=' + state;
        },
      });
      await FCM.auth.connect('kick', { kickRedirect: 'extension' });

      const authCall = calls.find((c) => c.authUrl);
      const authUrl = new URL(authCall.authUrl);
      eq(authUrl.searchParams.get('response_type'), 'code', 'auth: kick uses the code flow');
      eq(authUrl.searchParams.get('code_challenge_method'), 'S256', 'auth: with PKCE');
      ok(authUrl.searchParams.get('code_challenge'), 'auth: a challenge is sent');
      ok(authUrl.searchParams.get('scope').includes('moderation:ban'),
        'auth: kick moderation scope is requested');

      const exchange = calls.find((c) => c.url && c.url.includes('/kick-token'));
      ok(exchange, 'auth: the code is exchanged through the proxy, never in the browser');
      const sent = JSON.parse(exchange.body);
      eq(sent.code, 'CODE', 'auth: the code is passed on');
      ok(sent.code_verifier, 'auth: the verifier is passed on');
      eq(sent.redirect_uri, CHROME_REDIRECT, 'auth: the redirect must match');

      const saved = store[FCM.STORAGE_KEYS.auth].kick;
      eq(saved.accessToken, 'KA', 'auth: kick token stored');
      eq(saved.refreshToken, 'KR', 'auth: kick refresh token stored');
      eq(saved.login, 'kickme', 'auth: the kick account is named');
    }

    // ── The proxy is asked first, and it wins ──
    {
      const { FCM, calls } = build({
        configResponse: { client_id: 'proxy-says-this-one' },
        redirect: (url) => CHROME_REDIRECT + '?code=CODE&state='
          + new URL(url).searchParams.get('state'),
      });
      await FCM.auth.connect('kick', { kickRedirect: 'extension' });
      const authCall = calls.find((c) => c.authUrl);
      eq(new URL(authCall.authUrl).searchParams.get('client_id'), 'proxy-says-this-one',
        'auth: the proxy decides which Kick application is used');
    }

    // ── No client id is kept in the extension, so the proxy is required ──
    {
      const { FCM, calls } = build({
        configResponse: {},
        redirect: (url) => CHROME_REDIRECT + '?code=CODE&state='
          + new URL(url).searchParams.get('state'),
      });
      let threw = '';
      try {
        await FCM.auth.connect('kick', { kickRedirect: 'extension' });
      } catch (e) { threw = e.message; }
      contains(threw, 'proxy', 'auth: an unreachable proxy is named as the problem');
      // Failing here is the point. Guessing at a client id would send the user
      // through the whole consent flow only to fail at the exchange, which
      // also runs through the proxy.
      ok(!calls.some((c) => c.authUrl), 'auth: and no sign-in is started at all');

      eq(FCM.DEFAULT_KICK_CLIENT_ID, undefined,
        'auth: the extension keeps no copy of the Kick client id');
    }

    // ── The default: reuse the redirect the desktop app already registered ──
    {
      const { FCM, calls } = build({
        redirect: (url) => FCM_SHARED + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      await FCM.auth.connect('kick', {});
      const opened = calls.find((c) => c.tabUrl);
      ok(opened, 'kickshared: sign-in opens a tab, since chrome.identity cannot end on localhost');
      const authUrl = new URL(opened.tabUrl);
      eq(authUrl.searchParams.get('redirect_uri'), FCM_SHARED,
        "kickshared: Kick is told to use the desktop app's already-registered URL");
      eq(authUrl.searchParams.get('code_challenge_method'), 'S256', 'kickshared: still PKCE');

      const exchange = JSON.parse(calls.find((c) => c.url && c.url.includes('/kick-token')).body);
      eq(exchange.redirect_uri, FCM_SHARED,
        'kickshared: the exchange repeats it, as Kick requires');
      ok(exchange.code_verifier, 'kickshared: the verifier goes to the worker, never the secret');

      const summary = await FCM.auth.summary();
      eq(summary.kick.connected, true, 'kickshared: the account ends up connected');
    }

    // ── Straight back to the extension: one hop, id-specific URL ──
    {
      const { FCM, calls } = build({
        redirect: (url) => CHROME_REDIRECT + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      await FCM.auth.connect('kick', { kickRedirect: 'extension' });
      const authUrl = new URL(calls.find((c) => c.authUrl).authUrl);
      eq(authUrl.searchParams.get('redirect_uri'), CHROME_REDIRECT,
        'kickredirect: the extension is the redirect by default');
      ok(!authUrl.searchParams.get('state').includes('~'),
        'kickredirect: no forwarding target is needed in state');
      const exchange = JSON.parse(calls.find((c) => c.url && c.url.includes('/kick-token')).body);
      eq(exchange.redirect_uri, CHROME_REDIRECT,
        'kickredirect: the exchange repeats the same redirect, as Kick requires');
    }

    // ── Via the worker: one fixed URL registered with Kick, forever ──
    {
      const { FCM, calls } = build({
        redirect: (url) => CHROME_REDIRECT + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      await FCM.auth.connect('kick', {
        kickRedirect: 'proxy',
        kickProxyUrl: 'https://proxy.example',
      });
      const authUrl = new URL(calls.find((c) => c.authUrl).authUrl);
      eq(authUrl.searchParams.get('redirect_uri'), 'https://proxy.example/kick-callback',
        'kickredirect: Kick is told to return to the worker');

      // The worker learns where to forward from state, so it has to be in there.
      const state = authUrl.searchParams.get('state');
      ok(state.includes('~'), 'kickredirect: state carries the forwarding target');
      const encoded = state.slice(state.indexOf('~') + 1);
      const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = Buffer.from(padded + '='.repeat((4 - (padded.length % 4)) % 4), 'base64').toString();
      eq(decoded, CHROME_REDIRECT,
        'kickredirect: and it decodes back to the extension');
      // Asked of the worker itself rather than of a copy of its pattern: a
      // looser copy here once passed a stand-in address the real allow-list
      // would have refused.
      const worker = loadWorker();
      ok(worker.EXTENSION_REDIRECTS.some((re) => re.test(decoded)),
        "kickredirect: the target is an address the worker's own allow-list forwards to");
      eq(worker.decodeTarget(state), decoded,
        'kickredirect: and the worker reads that same address back out of state');

      const exchange = JSON.parse(calls.find((c) => c.url && c.url.includes('/kick-token')).body);
      eq(exchange.redirect_uri, 'https://proxy.example/kick-callback',
        'kickredirect: the exchange uses the worker URL too, or Kick rejects it');
    }

    // ── The worker's hint about what to fix is passed on ──
    {
      const { FCM } = build({
        redirect: (url) => CHROME_REDIRECT + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
        tokenResponse: { error: 'invalid_request', hint: 'redirect_uri did not match' },
      });
      let threw = '';
      try { await FCM.auth.connect('kick', { kickRedirect: 'extension' }); } catch (e) { threw = e.message; }
      contains(threw, 'invalid_request', 'kickredirect: the failure names what Kick said');
      contains(threw, 'redirect_uri did not match',
        "kickredirect: and carries the worker's hint about what to fix");
    }

    // ── Firefox: the proxy flow starts at the worker's /kick-authorize ──
    //
    // Firefox refuses to open a sign-in window for a link whose redirect_uri is
    // not the add-on's own address, and the worker's /kick-callback is not. So
    // there the link goes to the worker with no redirect_uri, and the worker
    // adds Kick's.
    {
      const { FCM, calls } = build({
        browser: 'firefox',
        redirectUrl: FIREFOX_REDIRECT,
        redirect: (url) => FIREFOX_REDIRECT + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      eq(FCM.BROWSER, 'firefox', 'kickfirefox: served from moz-extension:, the sign-in runs as Firefox');
      await FCM.auth.connect('kick', { kickRedirect: 'proxy', kickProxyUrl: 'https://proxy.example' });
      const authUrl = new URL(calls.find((c) => c.authUrl).authUrl);
      eq(`${authUrl.origin}${authUrl.pathname}`, 'https://proxy.example/kick-authorize',
        "kickfirefox: the sign-in window opens on the worker's /kick-authorize");
      eq(authUrl.searchParams.has('redirect_uri'), false,
        'kickfirefox: with no redirect_uri, which Firefox would refuse unless it were its own');
      eq(authUrl.searchParams.has('client_id'), false,
        "kickfirefox: and no client id, which the worker adds from its own");
      eq(authUrl.searchParams.get('code_challenge_method'), 'S256', 'kickfirefox: still PKCE');
      ok(authUrl.searchParams.get('code_challenge'), 'kickfirefox: with a challenge');
      ok(authUrl.searchParams.get('scope').includes('moderation:ban'), 'kickfirefox: and the same scopes');

      const state = authUrl.searchParams.get('state');
      const encoded = state.slice(state.indexOf('~') + 1).replace(/-/g, '+').replace(/_/g, '/');
      const decoded = Buffer.from(encoded + '='.repeat((4 - (encoded.length % 4)) % 4), 'base64').toString();
      eq(decoded, FIREFOX_REDIRECT, "kickfirefox: state names the add-on's allizom.org address to come back to");
      eq(loadWorker().decodeTarget(state), FIREFOX_REDIRECT,
        'kickfirefox: which the worker agrees to forward to');

      const exchange = JSON.parse(calls.find((c) => c.url && c.url.includes('/kick-token')).body);
      eq(exchange.redirect_uri, 'https://proxy.example/kick-callback',
        "kickfirefox: the exchange names the worker's callback, the redirect Kick was really given");
      eq((await FCM.auth.summary()).kick.connected, true, 'kickfirefox: and the account ends up connected');
    }

    // The same sign-in with the real worker in the middle: its bounce on to
    // Kick, Kick coming back to its callback, and the callback's hand-off to the
    // address Firefox's sign-in window is waiting for.
    {
      const worker = loadWorker();
      const env = { KICK_CLIENT_ID: 'worker-kick-cid', KICK_CLIENT_SECRET: 'secret', TWITCH_CLIENT_ID: 'tw-cid' };
      const config = await (await worker.fetch('https://proxy.example/kick-config', undefined, env)).json();
      const hops = [];
      let atKick = null;
      const { FCM, calls } = build({
        browser: 'firefox',
        redirectUrl: FIREFOX_REDIRECT,
        configResponse: config,
        redirect: async (url) => {
          const bounce = await worker.fetch(url, undefined, env);
          hops.push(bounce.status);
          atKick = new URL(bounce.headers.get('Location'));
          // Kick, once the viewer has agreed: back to the redirect it was
          // given, with a code and the state exactly as it came.
          const back = new URL(atKick.searchParams.get('redirect_uri'));
          back.searchParams.set('code', 'CODE');
          back.searchParams.set('state', atKick.searchParams.get('state'));
          const handOff = await worker.fetch(back.toString(), undefined, env);
          hops.push(handOff.status);
          return handOff.headers.get('Location');
        },
      });
      await FCM.auth.connect('kick', { kickRedirect: 'proxy', kickProxyUrl: 'https://proxy.example' });
      eq(hops, [302, 302], 'kickfirefox: through the real worker, the bounce and the hand-off are both redirects');
      eq(atKick && `${atKick.origin}${atKick.pathname}`, 'https://id.kick.com/oauth/authorize',
        "kickfirefox: the bounce lands on Kick's own consent page");
      eq(atKick && atKick.searchParams.get('client_id'), 'worker-kick-cid',
        "kickfirefox: under the worker's client id");
      const exchange = JSON.parse(calls.find((c) => c.url && c.url.includes('/kick-token')).body);
      eq(atKick && atKick.searchParams.get('redirect_uri'), exchange.redirect_uri,
        'kickfirefox: and the redirect Kick is sent is the one the exchange repeats, as Kick requires');
      eq((await FCM.auth.summary()).kick.connected, true,
        "kickfirefox: the code comes back to the add-on's address and the account is connected");
    }

    // The stand-in above turns away what Firefox turns away — or the missing
    // redirect_uri would prove nothing. The link Chrome's proxy flow builds,
    // naming the worker's callback, is refused before any window opens.
    {
      const { sandbox } = build({ browser: 'firefox', redirectUrl: FIREFOX_REDIRECT });
      let refused = null;
      sandbox.chrome.identity.launchWebAuthFlow({
        url: `https://id.kick.com/oauth/authorize?redirect_uri=${encodeURIComponent('https://proxy.example/kick-callback')}`,
        interactive: true,
      }, () => { refused = sandbox.chrome.runtime.lastError && sandbox.chrome.runtime.lastError.message; });
      eq(refused, 'redirect_uri not allowed',
        "kickfirefox: (Firefox, as stood in for here, refuses a link that names the worker's callback)");
    }

    // ── Firefox, in front of a proxy from before /kick-authorize ──
    //
    // A worker is deployed separately from the extension. Sending Firefox to an
    // endpoint that is not there would put a 404 page in the sign-in window, so
    // the proxy's answer is read first and a stale one is named as the problem.
    for (const [features, what] of [[null, 'that lists no features'], ['kick-authorize', 'whose list is not a list']]) {
      const { FCM, calls } = build({
        browser: 'firefox',
        redirectUrl: FIREFOX_REDIRECT,
        features,
        // One that would finish the sign-in, so going ahead regardless shows up
        // as a sign-in that succeeded rather than one that broke on the way.
        redirect: (url) => FIREFOX_REDIRECT + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      let error = null;
      try {
        await FCM.auth.connect('kick', { kickRedirect: 'proxy', kickProxyUrl: 'https://proxy.example' });
      } catch (e) { error = e; }
      contains(error && error.message, 'The Kick proxy at https://proxy.example is older than this extension',
        `kickfirefox: a proxy ${what} is named as too old to finish a Firefox sign-in`);
      contains(error && error.message, 'Redeploy it, or choose "Reuse the desktop app\'s URL" in the options.',
        `kickfirefox: a proxy ${what}: the message says to redeploy it, or how to sign in without it`);
      ok(!calls.some((c) => c.authUrl), `kickfirefox: a proxy ${what}: before any sign-in window is opened`);
      const explained = error && FCM.explainAuthFailure('kick', error.message, error.authUrl, {
        redirect: error.usedRedirect, detail: error.detail, alreadyExplained: error.alreadyExplained,
      });
      eq(explained && explained.message, error && error.message,
        `kickfirefox: a proxy ${what}: explaining it leaves those words alone, though they name the proxy`);
      eq(explained && explained.needsRedirectSetup, false,
        `kickfirefox: a proxy ${what}: and sends nobody off to register a redirect`);
    }

    // Chrome never needed /kick-authorize, so an old proxy is as good there as
    // it ever was.
    {
      const { FCM, calls } = build({
        features: null,
        redirect: (url) => CHROME_REDIRECT + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      await FCM.auth.connect('kick', { kickRedirect: 'proxy', kickProxyUrl: 'https://proxy.example' });
      const authUrl = new URL(calls.find((c) => c.authUrl).authUrl);
      eq([`${authUrl.origin}${authUrl.pathname}`, authUrl.searchParams.get('redirect_uri')],
        [FCM.KICK_AUTH_URL, 'https://proxy.example/kick-callback'],
        "kickredirect: Chrome still sends Kick straight to the worker's callback, whatever the proxy lists");
      eq((await FCM.auth.summary()).kick.connected, true, 'kickredirect: and signs in through a proxy that lists nothing');
    }

    // ── Firefox: reading the sign-in tab's address needs leave to ──
    //
    // Firefox tells an extension a tab's address only with a host permission
    // for it, and a viewer can take that back. Without it the default sign-in
    // would sit out its five minutes watching a tab it cannot read.
    {
      // Given a redirect that would finish the sign-in, so a check that is not
      // there fails here at once rather than waiting out the tab's five minutes.
      const { FCM, calls } = build({
        browser: 'firefox',
        redirectUrl: FIREFOX_REDIRECT,
        grants: [],
        redirect: (url) => FCM_SHARED + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      let error = null;
      try { await FCM.auth.connect('kick', {}); } catch (e) { error = e; }
      contains(error && error.message,
        "Firefox has not allowed this extension to read the sign-in tab's address (localhost).",
        'kickfirefox: without localhost, the default sign-in says Firefox has not allowed it');
      contains(error && error.message, 'Allow it on the options page under Site access',
        'kickfirefox: where to allow it');
      contains(error && error.message, 'or choose "Via the proxy worker".',
        'kickfirefox: and the choice that needs no tab at all');
      eq(calls.filter((c) => c.permissionsAsked).map((c) => c.permissionsAsked), [['http://localhost/*']],
        'kickfirefox: having asked about localhost without a port, the only way Firefox matches one');
      ok(!calls.some((c) => c.tabUrl), 'kickfirefox: before any tab is opened');
      eq(error && error.usedRedirect, FCM_SHARED, "kickfirefox: naming the desktop app's address as the one it would have used");
      const explained = error && FCM.explainAuthFailure('kick', error.message, error.authUrl, {
        redirect: error.usedRedirect, detail: error.detail, alreadyExplained: error.alreadyExplained,
      });
      eq(explained && explained.message, error && error.message,
        'kickfirefox: and it is explained as written, not as a proxy that could not be reached');
    }
    {
      const { FCM, calls } = build({
        browser: 'firefox',
        redirectUrl: FIREFOX_REDIRECT,
        grants: ['http://localhost/*'],
        redirect: (url) => FCM_SHARED + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      await FCM.auth.connect('kick', {});
      ok(calls.some((c) => c.tabUrl), 'kickfirefox: with localhost allowed, the default sign-in opens its tab');
      eq((await FCM.auth.summary()).kick.connected, true, 'kickfirefox: and finishes');
    }
    {
      const { FCM } = build({
        browser: 'firefox',
        redirectUrl: FIREFOX_REDIRECT,
        noPermissionsApi: true,
        redirect: (url) => FCM_SHARED + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      await FCM.auth.connect('kick', {});
      eq((await FCM.auth.summary()).kick.connected, true,
        'kickfirefox: and with no permissions API to ask, it tries anyway rather than refusing');
    }
    {
      const { FCM, calls } = build({
        grants: [],
        redirect: (url) => FCM_SHARED + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      await FCM.auth.connect('kick', {});
      ok(!calls.some((c) => c.permissionsAsked), 'kickshared: Chrome asks nothing about localhost');
      eq((await FCM.auth.summary()).kick.connected, true, 'kickshared: and signs in the way it always has');
    }

    // ── Firefox: a stored 'extension' signs in the default way ──
    //
    // Firefox's address for the add-on is not the one Kick's application has
    // registered, so the choice cannot be made there — but a backup made in
    // Chrome still brings it along.
    {
      const { FCM, calls } = build({
        browser: 'firefox',
        redirectUrl: FIREFOX_REDIRECT,
        redirect: (url) => FCM_SHARED + '?code=CODE&state='
          + encodeURIComponent(new URL(url).searchParams.get('state')),
      });
      await FCM.auth.connect('kick', { kickRedirect: 'extension' });
      const opened = calls.find((c) => c.tabUrl);
      ok(opened && !calls.some((c) => c.authUrl),
        "kickfirefox: a stored 'extension' opens the default sign-in's tab, not a sign-in window");
      eq(opened && new URL(opened.tabUrl).searchParams.get('redirect_uri'), FCM_SHARED,
        "kickfirefox: sending Kick the desktop app's address");
      eq((await FCM.auth.summary()).kick.connected, true, 'kickfirefox: and signs in');
    }
    {
      const stored = ['shared', 'extension', 'proxy', undefined, '', 'bogus'];
      eq(stored.map((m) => build({}).FCM.kickRedirectMode(m)),
        ['shared', 'extension', 'proxy', 'shared', 'shared', 'shared'],
        'auth: in Chrome the stored Kick redirect is the one used, and anything unrecognised is the default');
      eq(stored.map((m) => build({ browser: 'firefox' }).FCM.kickRedirectMode(m)),
        ['shared', 'shared', 'proxy', 'shared', 'shared', 'shared'],
        "auth: in Firefox only 'extension' reads differently, as the default");
    }

    // ── Twitch in Firefox needs nothing new from the sign-in itself ──
    {
      const { FCM, calls } = build({
        browser: 'firefox',
        redirectUrl: FIREFOX_REDIRECT,
        redirect: (url) => FIREFOX_REDIRECT + '#access_token=TW&state=' + new URL(url).searchParams.get('state'),
      });
      const result = await FCM.auth.connect('twitch', {});
      eq(new URL(calls.find((c) => c.authUrl).authUrl).searchParams.get('redirect_uri'), FIREFOX_REDIRECT,
        "authfirefox: Twitch is sent the add-on's own address, which Firefox lets through");
      eq(result.login, 'me', 'authfirefox: and the sign-in finishes');
    }

    // ── usable(): a live token passes straight through ──
    {
      const { FCM } = build({});
      await FCM.auth.set('twitch', { accessToken: 'T', expiresAt: Date.now() + 600000 });
      const rec = await FCM.auth.usable('twitch', {});
      eq(rec.accessToken, 'T', 'auth: a live token is handed back');
    }

    // ── usable(): an expired Twitch token cannot be refreshed, so it is dropped ──
    {
      const { FCM } = build({});
      await FCM.auth.set('twitch', { accessToken: 'T', expiresAt: Date.now() - 1000 });
      const rec = await FCM.auth.usable('twitch', {});
      eq(rec, null, 'auth: an expired implicit token is discarded');
      eq((await FCM.auth.summary()).twitch.connected, false,
        'auth: and the UI stops claiming a connection');
    }

    // ── usable(): an expiring Kick token refreshes silently ──
    {
      const { FCM } = build({ tokenResponse: { access_token: 'KA2', refresh_token: 'KR2', expires_in: 3600 } });
      await FCM.auth.set('kick', { accessToken: 'old', refreshToken: 'KR', expiresAt: Date.now() - 1000 });
      const rec = await FCM.auth.usable('kick', {});
      eq(rec.accessToken, 'KA2', 'auth: kick refreshes rather than logging the user out');
      eq(rec.refreshToken, 'KR2', 'auth: the rotated refresh token is kept');
    }

    // ── usable(): a refresh Kick turns down logs out cleanly ──
    {
      const { FCM } = build({ tokenResponse: { error: 'invalid_grant' } });
      await FCM.auth.set('kick', { accessToken: 'old', refreshToken: 'KR', expiresAt: Date.now() - 1000 });
      eq(await FCM.auth.usable('kick', {}), null, 'auth: an unrefreshable token is unusable');
      eq(await FCM.auth.get('kick'), null,
        'auth: and a token Kick has finished with is actually forgotten');
    }

    // ── A refresh that could not be delivered keeps the account ───────────────
    //
    // Signing in again is a real interruption and lasts months; the proxy being
    // unreachable for a minute must not cost one. These are the shapes that are
    // the service's problem rather than the account's.
    {
      const { FCM } = build({ tokenResponse: 'offline' });
      await FCM.auth.set('kick', { accessToken: 'old', refreshToken: 'KR', expiresAt: Date.now() - 1000 });
      let threw = null;
      let rec;
      try { rec = await FCM.auth.usable('kick', {}); } catch (e) { threw = String(e); }
      eq(threw, null, 'auth: a refresh that cannot reach the network does not throw');
      eq(rec, null, 'auth: and reports the token as unusable for now');
      ok(await FCM.auth.get('kick'), 'auth: but the account is still there to try again with');
    }
    {
      const { FCM } = build({ tokenResponse: { error: 'bad gateway', __status: 502 } });
      await FCM.auth.set('kick', { accessToken: 'old', refreshToken: 'KR', expiresAt: Date.now() - 1000 });
      eq(await FCM.auth.usable('kick', {}), null, 'auth: a 502 leaves the token unusable for now');
      ok(await FCM.auth.get('kick'), 'auth: and does not throw the account away');
    }
    {
      const { FCM } = build({ tokenResponse: { error: 'invalid_grant', __status: 500 } });
      await FCM.auth.set('kick', { accessToken: 'old', refreshToken: 'KR', expiresAt: Date.now() - 1000 });
      await FCM.auth.usable('kick', {});
      eq(await FCM.auth.get('kick'), null,
        'auth: invalid_grant means the token is spent whatever status carried it');
    }
    // A proxy that reports Kick's trouble as its own must not cost the account.
    //
    // The worker used to answer every upstream failure that was not a 401 with
    // an HTTP 400, and 400 is how Kick says a refresh token is spent — so a
    // rate limit, a Kick incident or a Cloudflare challenge in front of
    // id.kick.com deleted a sign-in that lasts months and was still perfectly
    // good. The worker now passes only 400 and 401 through, and this is the
    // other half: where the body says what Kick actually answered, that is what
    // is believed, because a worker is deployed separately from the extension
    // and the one in front of a given user may still be the old one.
    {
      const { FCM } = build({ tokenResponse: { error: 'Kick returned HTTP 503.', status: 503, __status: 400 } });
      await FCM.auth.set('kick', { accessToken: 'old', refreshToken: 'KR', expiresAt: Date.now() - 1000 });
      eq(await FCM.auth.usable('kick', {}), null,
        'auth: a Kick outage reported as a proxy 400 leaves the token unusable for now');
      ok(await FCM.auth.get('kick'),
        'auth: but the account survives it, refresh token and all');
    }
    {
      const { FCM } = build({ tokenResponse: { error: 'Too many requests', status: 429, __status: 400 } });
      await FCM.auth.set('kick', { accessToken: 'old', refreshToken: 'KR', expiresAt: Date.now() - 1000 });
      await FCM.auth.usable('kick', {});
      ok(await FCM.auth.get('kick'), 'auth: nor does a shared rate limit end the sign-in');
    }
    // And the account is still forgotten when Kick really has finished with it.
    {
      const { FCM } = build({ tokenResponse: { error: 'invalid_grant', status: 400, __status: 400 } });
      await FCM.auth.set('kick', { accessToken: 'old', refreshToken: 'KR', expiresAt: Date.now() - 1000 });
      await FCM.auth.usable('kick', {});
      eq(await FCM.auth.get('kick'), null,
        'auth: a refresh token Kick itself rejects is still thrown away');
    }
    // A refresh token that was never stored cannot be refreshed at all.
    {
      const { FCM } = build({});
      await FCM.auth.set('kick', { accessToken: 'old', expiresAt: Date.now() - 1000 });
      eq(await FCM.auth.usable('kick', {}), null, 'auth: nothing to refresh with is unusable');
      eq(await FCM.auth.get('kick'), null, 'auth: and that account is cleared');
    }

    // —— Two things wanting a token at the same moment ——
    //
    // Kick rotates the refresh token, so the second request to carry the same
    // one is told invalid_grant — which is true, and is read as "this account is
    // finished". Two tabs opening together, or a join crossing a send, was
    // enough to delete a Kick sign-in seconds after refreshing it perfectly
    // well. One request is made and everybody waits on it.
    {
      let posts = 0;
      const { FCM } = build({
        tokenResponse: () => {
          posts++;
          // Kick's answer to a refresh token that has already been spent.
          if (posts > 1) return { error: 'invalid_grant' };
          return { access_token: 'KA2', refresh_token: 'KR2', expires_in: 3600 };
        },
      });
      await FCM.auth.set('kick', { accessToken: 'old', refreshToken: 'KR', expiresAt: Date.now() - 1000 });
      const [a, b, c] = await Promise.all([
        FCM.auth.usable('kick', {}),
        FCM.auth.usable('kick', {}),
        FCM.auth.usable('kick', {}),
      ]);
      eq(posts, 1, 'auth: three callers wanting a token at once make one refresh');
      ok(a && b && c, 'auth: and every one of them is given a usable token');
      eq([a, b, c].map((r) => r && r.accessToken), ['KA2', 'KA2', 'KA2'],
        'auth: the same freshly refreshed token');
      ok(await FCM.auth.get('kick'), 'auth: and the account is still signed in afterwards');
    }

    // —— Two writes to the one record they share ——
    //
    // Both platforms live under a single storage key, so every write is
    // read-modify-write over the other platform's record too. Overlapping them
    // used to lose whichever finished first: signing into Twitch while a Kick
    // token refreshed put back a copy with no Twitch in it.
    {
      const { FCM } = build({});
      await Promise.all([
        FCM.auth.set('twitch', { accessToken: 'T', login: 'me' }),
        FCM.auth.set('kick', { accessToken: 'K', login: 'me2' }),
      ]);
      ok(await FCM.auth.get('twitch'), 'auth: a Twitch sign-in survives a Kick write landing with it');
      ok(await FCM.auth.get('kick'), 'auth: and the Kick one survives too');
    }
    {
      const { FCM } = build({});
      await FCM.auth.set('twitch', { accessToken: 'T', login: 'me' });
      await FCM.auth.set('kick', { accessToken: 'K', login: 'me2' });
      // Signing out of one platform while the other is being written.
      await Promise.all([
        FCM.auth.clear('kick'),
        FCM.auth.set('twitch', { accessToken: 'T2', login: 'me' }),
      ]);
      eq(await FCM.auth.get('kick'), null, 'auth: signing out of Kick sticks');
      eq((await FCM.auth.get('twitch')).accessToken, 'T2',
        'auth: and does not undo the Twitch write it overlapped');
    }

    // ── A token with no expiry at all is treated as live ──
    {
      const { FCM } = build({});
      await FCM.auth.set('twitch', { accessToken: 'T', expiresAt: 0 });
      ok(await FCM.auth.usable('twitch', {}), 'auth: a token with no stated expiry still works');
    }

    // ── Failures are explained in terms of what to do about them ──
    {
      const { FCM, sandbox } = build({});
      const tw = FCM.explainAuthFailure('twitch', 'Authorization page could not be loaded.');
      eq(tw.needsRedirectSetup, true,
        'auth: Twitch refusing to render the page is read as an unregistered redirect');
      contains(tw.message, 'redirect URL', 'auth: and the message says so plainly');
      eq(tw.redirectUri, sandbox.chrome.identity.getRedirectURL(),
        'auth: the exact URL to register comes with it');

      contains(tw.message, 'redirect_mismatch',
        'auth: the message names the symptom the user would actually have seen');

      const kick = FCM.explainAuthFailure('kick', 'invalid redirect uri');
      eq(kick.needsRedirectSetup, true, 'auth: Kick naming the redirect is read the same way');
      contains(kick.message, 'Kick', 'auth: and names the platform');

      // —— Which redirect the message tells you to register ——
      //
      // Kick's default flow reuses the desktop app's registered address and
      // never sends the extension's own, so naming that one sent people off to
      // register a URL this sign-in has no use for.
      const shared = FCM.explainAuthFailure('kick', 'invalid redirect uri', '', {
        redirect: FCM.KICK_SHARED_REDIRECT,
      });
      eq(shared.redirectUri, FCM.KICK_SHARED_REDIRECT,
        'auth: the message names the redirect the sign-in actually used');
      // And with nothing said about it, the extension's own is still the answer.
      eq(FCM.explainAuthFailure('kick', 'invalid redirect uri').redirectUri,
        sandbox.chrome.identity.getRedirectURL(), 'auth: falling back to the extension’s own redirect');

      // —— A 400 that is not about the redirect at all ——
      //
      // The proxy attaches the same "usually the redirect_uri does not match"
      // hint to every 400 it passes on, including the ordinary one from
      // pressing Connect twice and spending the code. Classifying on that hint
      // sent people to re-register a URL that was already right.
      const spent = FCM.explainAuthFailure(
        'kick',
        'Kick rejected the request (400) without saying why. — Usually the redirect_uri does not exactly match.',
        '',
        { detail: 'Kick rejected the request (400) without saying why.' }
      );
      eq(spent.needsRedirectSetup, false,
        'auth: a failure Kick did not blame the redirect for is not a redirect problem');
      // What Kick really does say about one still is.
      eq(FCM.explainAuthFailure('kick', 'anything', '', { detail: 'invalid redirect uri' })
        .needsRedirectSetup, true,
      'auth: and one it does blame the redirect for still is');

      const cancelled = FCM.explainAuthFailure('twitch', 'The sign-in window was closed before it finished.');
      eq(cancelled.needsRedirectSetup, false, 'auth: a cancelled sign-in is not a setup problem');
      contains(cancelled.message, 'cancelled', 'auth: and says it was cancelled');

      const other = FCM.explainAuthFailure('twitch', 'something else entirely');
      eq(other.needsRedirectSetup, false, 'auth: an unrecognised failure is not blamed on the redirect');
      contains(other.message, 'something else entirely', 'auth: but still reports what happened');
    }

    // ── Firefox's own failures, explained ──
    //
    // Two of Firefox's refusals say "redirect", and a Twitch redirect it cannot
    // finish on only ever shows up as the window being closed. Read the way
    // Chrome's are, the first two would send people off to register an address
    // that was never the problem, and the last would be a shrug.
    {
      const { FCM } = build({ browser: 'firefox', redirectUrl: FIREFOX_REDIRECT });

      const notAllowed = FCM.explainAuthFailure('kick', 'redirect_uri not allowed',
        'https://proxy.example/kick-authorize?state=x', { redirect: 'https://proxy.example/kick-callback' });
      eq(notAllowed.needsRedirectSetup, false,
        "authfirefox: Firefox refusing a link's redirect_uri is not a redirect to go and register");
      eq(notAllowed.message, 'Firefox refused to start this sign-in because it would not return to this add-on\'s '
        + 'own address. Update the extension and the Kick proxy, or choose "Reuse the desktop app\'s URL" under '
        + '"Where Kick returns after sign-in".',
      'authfirefox: it says Firefox refused to start the sign-in, why, and the two ways out of it');
      eq(FCM.explainAuthFailure('kick', 'redirect_uri is invalid').needsRedirectSetup, false,
        'authfirefox: and the same for a redirect_uri Firefox could not read');

      for (const said of ['Invalid request', 'Invalid request.']) {
        const offline = FCM.explainAuthFailure('twitch', said, 'https://id.twitch.tv/oauth2/authorize?x');
        eq([offline.needsRedirectSetup, offline.authUrl], [false, 'https://id.twitch.tv/oauth2/authorize?x'],
          `authfirefox: "${said}" is not a redirect problem, and keeps the link to open in a tab`);
        eq(offline.message, 'The Twitch sign-in page could not be reached. Check the connection, or open it in a '
          + 'tab to see what it says.', `authfirefox: "${said}" says the sign-in page could not be reached`);
      }

      const closed = FCM.explainAuthFailure('twitch', 'User cancelled or denied access.',
        'https://id.twitch.tv/oauth2/authorize?x');
      eq(closed.needsRedirectSetup, true,
        'authfirefox: a closed Twitch window is taken for the unregistered redirect it most likely is');
      eq(closed.message, 'Twitch sign-in was closed before it finished. If the window showed a page that would '
        + 'not load, Twitch did not accept this browser\'s redirect URL. Add this exact URL to the Twitch app\'s '
        + 'OAuth redirect list and try again:',
      'authfirefox: saying it was closed, and what to register if the window had stalled on a page');
      eq([closed.redirectUri, closed.authUrl], [FIREFOX_REDIRECT, 'https://id.twitch.tv/oauth2/authorize?x'],
        "authfirefox: with the add-on's allizom.org address to add, and the link to try in a tab");
      eq(FCM.explainAuthFailure('twitch', 'The sign-in window was closed before it finished.').needsRedirectSetup,
        true, "authfirefox: the same for the sign-in's own words for a window closed with nothing in it");
      eq(FCM.explainAuthFailure('kick', 'User cancelled or denied access.').message, 'Kick sign-in was cancelled.',
        'authfirefox: while a closed Kick sign-in is still simply cancelled');
      const kickRefused = FCM.explainAuthFailure('kick', 'invalid redirect uri');
      eq([kickRefused.needsRedirectSetup, kickRefused.redirectUri], [true, FIREFOX_REDIRECT],
        "authfirefox: and a platform refusing the redirect is still read as one, naming Firefox's address");
    }

    // ── The same words in Chrome, read as they always were ──
    {
      const { FCM, sandbox } = build({});
      const uri = sandbox.chrome.identity.getRedirectURL();
      eq(FCM.explainAuthFailure('twitch', 'Authorization page could not be loaded.').message,
        'Twitch did not accept this extension\'s redirect URL, so the sign-in could not finish. If the window '
        + 'flashed a page that failed to load, its address bar would have read "error=redirect_mismatch" — that '
        + 'is this. Add this exact URL to the Twitch app\'s OAuth redirect list and try again:',
        "auth: Chrome's unregistered-redirect message is word for word what it was");
      const notAllowed = FCM.explainAuthFailure('kick', 'redirect_uri not allowed');
      eq([notAllowed.needsRedirectSetup, notAllowed.redirectUri], [true, uri],
        'auth: in Chrome, "redirect_uri not allowed" is still a platform refusing the redirect');
      eq(FCM.explainAuthFailure('twitch', 'Invalid request.').message, 'Twitch sign-in failed: Invalid request.',
        'auth: "Invalid request." is still an unrecognised failure, reported as it came');
      const closed = FCM.explainAuthFailure('twitch', 'User cancelled or denied access.');
      eq([closed.needsRedirectSetup, closed.message], [false, 'Twitch sign-in was cancelled.'],
        'auth: and a closed Twitch window is still a cancellation');
      eq(FCM.explainAuthFailure('kick', 'The Kick proxy at x is older', '', { alreadyExplained: true }).message,
        'Could not reach the Kick proxy that performs the token exchange. Check its URL in the extension options.',
        'auth: Chrome reads every failure the way it always has, whatever the context carries');
    }

    // ── Disconnecting removes only that platform ──
    {
      const { FCM } = build({});
      await FCM.auth.set('twitch', { accessToken: 'T' });
      await FCM.auth.set('kick', { accessToken: 'K' });
      await FCM.auth.clear('twitch');
      const summary = await FCM.auth.summary();
      eq(summary.twitch.connected, false, 'auth: the disconnected platform is gone');
      eq(summary.kick.connected, true, 'auth: the other platform is untouched');
    }
  })();
};

suites.send = function () {
  function build(responder) {
    const calls = [];
    const cleared = [];
    const sandbox = makeSandbox({
      chrome: { storage: { local: { get: async () => ({}), set: async () => {} } } },
      fetch: async (url, init) => {
        calls.push({ url: String(url), method: init.method, body: init.body, headers: init.headers });
        return responder ? responder(String(url), init) : { ok: true, json: async () => ({}) };
      },
    });
    const FCM = load(sandbox, ...SHARED, 'src/background/send.js');
    FCM.auth = {
      usable: async (p) => ({
        accessToken: p === 'twitch' ? 'TW' : 'KK',
        clientId: 'cid',
        userId: p === 'twitch' ? '55' : '66',
      }),
      clear: async (p) => { cleared.push(p); },
    };
    return { FCM, calls, cleared };
  }

  return (async () => {
    // ── Twitch ──
    {
      const { FCM, calls } = build(() => ({ ok: true, json: async () => ({ data: [{ is_sent: true }] }) }));
      const r = await FCM.sendMessage('twitch', 'hello there', { roomId: '4242' }, {});
      eq(r.ok, true, 'send: twitch accepts');
      const call = calls[0];
      ok(call.url.endsWith('/chat/messages'), 'send: twitch uses the chat messages endpoint');
      eq(call.method, 'POST', 'send: as a POST');
      const body = JSON.parse(call.body);
      eq(body.broadcaster_id, '4242', 'send: addressed to the joined channel');
      eq(body.sender_id, '55', 'send: sent as the connected account');
      eq(body.message, 'hello there', 'send: the text is passed through unchanged');
      eq(call.headers['Client-Id'], 'cid', 'send: the client id that owns the token is used');
      ok(!('reply_parent_message_id' in body),
        'send: an ordinary message says nothing about replying');
    }

    // A reply threads onto the original, so the platform draws it as a reply
    // and everyone reading gets the context the sender had.
    {
      const { FCM, calls } = build(() => ({ ok: true, json: async () => ({ data: [{ is_sent: true }] }) }));
      await FCM.sendMessage('twitch', 'Elden Ring', { roomId: '4242' }, {}, { replyToId: 'msg-1' });
      eq(JSON.parse(calls[0].body).reply_parent_message_id, 'msg-1',
        'send: the message being answered is named');
      // Twitch refuses the whole request for a parent it does not know, so an
      // empty id must never be sent in place of "not a reply".
      await FCM.sendMessage('twitch', 'hi', { roomId: '4242' }, {}, { replyToId: '' });
      ok(!('reply_parent_message_id' in JSON.parse(calls[1].body)),
        'send: an empty parent id is left out rather than sent empty');
    }

    // Twitch accepting the request but dropping the message is not success.
    {
      const { FCM } = build(() => ({
        ok: true,
        json: async () => ({ data: [{ is_sent: false, drop_reason: { message: 'blocked term' } }] }),
      }));
      const r = await FCM.sendMessage('twitch', 'x', { roomId: '1' }, {});
      eq(r.ok, false, 'send: a dropped message is not reported as sent');
      eq(r.reason, 'dropped', 'send: and is labelled as dropped');
      contains(r.detail, 'blocked term', 'send: with the reason Twitch gave');
    }

    // A dead token is cleared so the UI stops offering it.
    {
      const { FCM, cleared } = build(() => ({ ok: false, status: 401, json: async () => ({}) }));
      const r = await FCM.sendMessage('twitch', 'x', { roomId: '1' }, {});
      eq(r.reason, 'expired', 'send: a 401 is reported as an expired sign-in');
      eq(cleared, ['twitch'], 'send: and the dead token is discarded');
    }

    // A refusal carries the platform's own words.
    {
      const { FCM } = build(() => ({ ok: false, status: 400, json: async () => ({ message: 'slow mode' }) }));
      const r = await FCM.sendMessage('twitch', 'x', { roomId: '1' }, {});
      eq(r.reason, 'rejected', 'send: a refusal is reported');
      contains(r.detail, 'slow mode', 'send: with the platform message');
    }

    // The network being down is its own case.
    {
      const sandbox = makeSandbox({
        chrome: { storage: { local: { get: async () => ({}), set: async () => {} } } },
        fetch: async () => { throw new Error('offline'); },
      });
      const FCM = load(sandbox, ...SHARED, 'src/background/send.js');
      FCM.auth = { usable: async () => ({ accessToken: 'T', clientId: 'c', userId: '1' }), clear: async () => {} };
      const r = await FCM.sendMessage('twitch', 'x', { roomId: '1' }, {});
      eq(r.reason, 'network', 'send: a network failure is distinguished from a refusal');
    }

    // ── Kick ──
    {
      const { FCM, calls } = build(() => ({ ok: true, json: async () => ({ data: { is_sent: true } }) }));
      const r = await FCM.sendMessage('kick', 'hey', { roomId: '77' }, {});
      eq(r.ok, true, 'send: kick accepts');
      const body = JSON.parse(calls[0].body);
      eq(body.type, 'user', 'send: kick messages are sent as the user');
      eq(body.content, 'hey', 'send: the text is passed through');
      eq(body.broadcaster_user_id, 77, 'send: kick wants the broadcaster id as a number');
    }

    // ── Guards ──
    {
      const { FCM, calls } = build();
      eq((await FCM.sendMessage('twitch', 'x', { roomId: null }, {})).reason, 'no-channel',
        'send: nothing is sent without a joined channel');
      eq(calls.length, 0, 'send: and no request is made');
      eq((await FCM.sendMessage('youtube', 'x', { roomId: '1' }, {})).reason, 'unsupported',
        'send: an unknown platform is refused');
    }

    // A missing account is refused before any request.
    {
      const { FCM, calls } = build();
      FCM.auth.usable = async () => null;
      eq((await FCM.sendMessage('twitch', 'x', { roomId: '1' }, {})).reason, 'not-connected',
        'send: no account means no send');
      eq(calls.length, 0, 'send: and no request is made');
    }
  })();
};

// Everything the extension renders arrives from somewhere it does not control:
// chat text, display names, emote payloads, badge lists, API responses. This
// suite feeds each of those the shapes that break naive parsers.
suites.resilience = function () {
  const sandbox = makeSandbox({
    chrome: { storage: { sync: { get: async () => ({}) } } },
    document: stubDocument(),
  });
  const FCM = load(sandbox, ...SHARED, 'src/content/render.js');
  FCM.setViewSettings(FCM.DEFAULT_SETTINGS);

  // ── Malformed IRC must never throw ──────────────────────────────────────────
  const brokenLines = [
    '', ' ', '@', '@;;;', '@=', ':', '::', '@a=b', '@a=b :', '@a=b :nick',
    'PRIVMSG', ':nick PRIVMSG', ':nick PRIVMSG #chan',
    '@badges= :n!n@n PRIVMSG #c :',
    '@emotes=notanumber:0-4 :n!n@n PRIVMSG #c :hi',
    '@emotes=25:x-y :n!n@n PRIVMSG #c :hi',
    '@emotes=25: :n!n@n PRIVMSG #c :hi',
    '@emotes=25:5-1 :n!n@n PRIVMSG #c :hi',
    '@tmi-sent-ts=notanumber :n!n@n PRIVMSG #c :hi',
    ':tmi.twitch.tv CLEARCHAT',
    ':tmi.twitch.tv CLEARMSG #c',
    '@a=' + 'x'.repeat(5000) + ' :n!n@n PRIVMSG #c :hi',
  ];
  let threw = null;
  brokenLines.forEach((line) => {
    try {
      const parsed = FCM.parseIrcLine(line);
      FCM.parseTwitchEmoteMap(parsed.tags.emotes);
      FCM.twitchBadgeClass(parsed.tags.badges || '', parsed.tags);
      FCM.twitchUserNoticeSummary(parsed.tags, parsed.params[1] || '');
    } catch (e) {
      threw = line + ' -> ' + e.message;
    }
  });
  eq(threw, null, 'resilience: no malformed IRC line throws');

  // An out-of-order emote range must not produce a broken token stream.
  const backwards = FCM.renderMessageBody('twitch', 'hello world', {
    emoteMap: { 5: { id: '1', end: 1 } },
  });
  ok(typeof backwards.html === 'string', 'resilience: a backwards emote range still renders');

  // A range past the end of the string must not run away.
  const past = FCM.renderMessageBody('twitch', 'hi', { emoteMap: { 0: { id: '1', end: 999 } } });
  ok(typeof past.html === 'string', 'resilience: an emote range past the end terminates');

  // ── Malformed Kick payloads ────────────────────────────────────────────────
  const badEmoteSets = [
    null, undefined, 0, '', 'string', [], {}, [null], [{}], [{ emotes: null }],
    [{ emotes: [null, undefined, 0, 'x'] }],
    [{ emotes: [{ id: null, name: 'x' }, { id: 1, name: null }] }],
    { data: null }, { data: 'nope' }, { emotes: 5 },
  ];
  threw = null;
  badEmoteSets.forEach((payload) => {
    try { FCM.parseKickEmotePayload(payload); } catch (e) { threw = JSON.stringify(payload) + ' -> ' + e.message; }
  });
  eq(threw, null, 'resilience: no emote payload shape throws');

  threw = null;
  [null, undefined, 'x', 5, {}, [null], [{}], [{ name: 'x' }], [{ id: 1 }]].forEach((meta) => {
    try { FCM.normalizeKickEmoteMeta(meta); } catch (e) { threw = String(e.message); }
  });
  eq(threw, null, 'resilience: no emote metadata shape throws');

  threw = null;
  [null, undefined, 'x', 5, {}, [], [null], [{ type: null }], [{ type: {} }]].forEach((badges) => {
    try { FCM.kickBadgeClass(badges); FCM.renderBadges('kick', badges); } catch (e) { threw = String(e.message); }
  });
  eq(threw, null, 'resilience: no badge shape throws');

  threw = null;
  ['', 'x', 'a/', '/1', 'a/1/2', ',,,', 'a/1,,b/2'].forEach((tag) => {
    try { FCM.renderBadges('twitch', tag); } catch (e) { threw = tag + ' -> ' + e.message; }
  });
  eq(threw, null, 'resilience: no twitch badge tag throws');

  threw = null;
  ['App\\Events\\X', '', null, undefined, 'pusher:ping'].forEach((name) => {
    [null, undefined, {}, { user: 5 }, { recipients: 'x' }, { gifted_usernames: {} }].forEach((p) => {
      try { FCM.formatKickEventSummary(name, p); } catch (e) { threw = name + ' -> ' + e.message; }
    });
  });
  eq(threw, null, 'resilience: no kick event shape throws');

  // ── Hostile content must render as text, never as markup ───────────────────
  const attacks = [
    '<img src=x onerror=alert(1)>',
    '"><script>alert(1)</script>',
    "'><svg/onload=alert(1)>",
    '</span><span class="fcm-author">impostor',
    'javascript:alert(1)',
    '<iframe src="javascript:alert(1)">',
    '&lt;already escaped&gt;',
    ' [31m',
  ];
  // Tags the renderer is allowed to emit. Anything else in the output came
  // from the content, which is exactly what must never happen.
  const ALLOWED_TAGS = ['span', '/span', 'img', 'a', '/a', 'div', '/div', 'b', '/b'];
  function onlyExpectedTags(html) {
    const tags = String(html).match(/<\/?[a-zA-Z][^\s>]*/g) || [];
    return tags.every((t) => ALLOWED_TAGS.includes(t.slice(1).toLowerCase()));
  }

  attacks.forEach((attack) => {
    const body = FCM.renderMessageBody('twitch', attack, {});
    ok(onlyExpectedTags(body.html),
      `resilience: a hostile message body produces no unexpected element (${attack})`);
    missing(body.html, '<img src=x', 'resilience: markup in a message body is inert');
    missing(body.html, '<script', 'resilience: script tags in a body are inert');
    missing(body.html, '<svg', 'resilience: svg in a body is inert');
    missing(body.html, '<iframe', 'resilience: iframes in a body are inert');
  });

  // Only the fixed logo from a clean row may contain SVG. Keep the strict
  // tag list for everything that could contain a hostile display name.
  const cleanRow = FCM.buildMessageEl({ platform: 'twitch', author: 'Viewer', text: 'hi' });
  const logo = cleanRow.innerHTML.match(/^<svg class="fcm-platform-logo"[^>]*>.*?<\/svg>/)?.[0] || '';
  attacks.forEach((attack) => {
    const el = FCM.buildMessageEl({
      platform: 'twitch', author: attack, text: 'hi', badgesRaw: '', messageId: attack,
    }, new Set(['twitch']));
    ok(el.innerHTML.startsWith(logo) && onlyExpectedTags(el.innerHTML.slice(logo.length)),
      `resilience: a hostile username produces no unexpected element (${attack})`);
    missing(el.innerHTML, '" onerror=', 'resilience: a username cannot open a new attribute');
  });

  // And in an emote name and url, which land in src and alt.
  FCM.setEmotes('twitch', 'thirdparty', {
    'evil"onerror="alert(1)': { url: 'https://cdn/x.png', source: '7TV' },
    safe: { url: 'https://cdn/x.png" onerror="alert(1)', source: '"><b>' },
  });
  const emoteHtml = FCM.renderMessageBody('twitch', 'evil"onerror="alert(1) safe', {});
  missing(emoteHtml.html, '"onerror="', 'resilience: an emote name cannot break out of its attribute');
  missing(emoteHtml.html, '" onerror="', 'resilience: an emote url cannot break out of its attribute');
  contains(emoteHtml.html, '&quot;', 'resilience: quotes in emote fields are escaped');
  // The source is no longer written into the markup at all — it used to sit in
  // a `title`, which the hover preview replaced. A field that never reaches the
  // page cannot break out of anything, and this says so rather than leaving an
  // assertion that passes because it is testing nothing.
  missing(emoteHtml.html, '"><b>', 'resilience: a hostile emote source reaches no attribute');
  missing(emoteHtml.html, 'title=', 'resilience: emotes carry no title for it to reach');

  // A malicious badge image url lands in src.
  const badgeHtml = FCM.renderBadges('kick', [{ type: 'mod', image_url: 'x" onerror="alert(1)' }]);
  missing(badgeHtml, '" onerror="', 'resilience: a badge url cannot break out of its attribute');
  contains(badgeHtml, '&quot;', 'resilience: quotes in a badge url are escaped');

  // A link whose text is hostile.
  const linky = FCM.renderMessageBody('twitch', 'https://x.test/"><script>alert(1)</script>', {});
  missing(linky.html, '<script', 'resilience: a hostile url is escaped inside the anchor');

  // ── Words built to make the link matcher backtrack ─────────────────────────
  //
  // The bare-host pattern nests quantifiers, which is the shape that can
  // backtrack exponentially. Every word of every message goes through it, so a
  // message crafted to hit that would freeze the tab rather than merely render
  // wrongly — the one failure here that a viewer could not click away from.
  //
  // The bound is deliberately loose: this is meant to catch a pattern that has
  // become catastrophic, not to measure anything.
  {
    const nasty = [
      'a-'.repeat(240) + '!',                       // labels that never terminate
      'a.'.repeat(240) + '!',                       // dots without a usable tld
      ('ab-'.repeat(80)) + '.' + 'c-'.repeat(80) + '!',
      'a'.repeat(200) + '.' + 'b'.repeat(200) + '1',
      'aaaa.'.repeat(95) + '!',
      '('.repeat(40) + 'a-'.repeat(200) + '!',      // leading punctuation too
      '-'.repeat(480),
      '.'.repeat(480),
    ];
    const started = Date.now();
    let anchors = 0;
    nasty.forEach((word) => {
      const out = FCM.renderMessageBody('twitch', `hello ${word} world`, {});
      anchors += (out.html.match(/<a /g) || []).length;
    });
    const spent = Date.now() - started;
    ok(spent < 500, `resilience: words built to backtrack render promptly (${spent}ms)`);
    eq(anchors, 0, 'resilience: and none of them is mistaken for a link');
  }

  // ── Size and unicode ───────────────────────────────────────────────────────
  const huge = 'a'.repeat(50000);
  const t0 = Date.now();
  const hugeBody = FCM.renderMessageBody('twitch', huge, {});
  ok(Date.now() - t0 < 500, 'resilience: a 50k-character message renders quickly');
  ok(hugeBody.html.length >= huge.length, 'resilience: and renders in full');

  const manyWords = new Array(5000).fill('word').join(' ');
  const t1 = Date.now();
  FCM.renderMessageBody('twitch', manyWords, {});
  ok(Date.now() - t1 < 500, 'resilience: a 5000-word message renders quickly');

  const unicode = [
    '\u{1F600}\u{1F1FA}\u{1F1F8}\u{1F468}‍\u{1F469}‍\u{1F467}',
    '‮reversed text‬',
    ' null ',
    'ź́́́́',
    '\uD83D',
  ];
  threw = null;
  unicode.forEach((text) => {
    try {
      FCM.renderMessageBody('twitch', text, { emoteMap: { 0: { id: '1', end: 1 } } });
      FCM.renderMessageBody('kick', text, { emotes: [] });
    } catch (e) { threw = e.message; }
  });
  eq(threw, null, 'resilience: unusual unicode does not throw');

  // Emoji before an emote must not shift it, since Twitch counts codepoints.
  const shifted = FCM.renderMessageBody('twitch', '\u{1F600}\u{1F600} Kappa', {
    emoteMap: { 3: { id: '25', end: 7 } },
  });
  contains(shifted.html, 'alt="Kappa"', 'resilience: astral emoji do not shift emote positions');

  // ── A mention pattern must not be breakable by regex metacharacters ────────
  FCM.setViewSettings({ ...FCM.DEFAULT_SETTINGS, highlightNames: 'a.b*c, (paren, [brack' });
  threw = null;
  try {
    const m = FCM.renderMessageBody('twitch', 'hello a.b*c and (paren', {});
    ok(typeof m.html === 'string', 'resilience: regex characters in a highlight name are escaped');
  } catch (e) { threw = e.message; }
  eq(threw, null, 'resilience: a hostile highlight name does not throw');
  FCM.setViewSettings(FCM.DEFAULT_SETTINGS);

  // ── System message formatting on odd input ────────────────────────────────
  threw = null;
  [null, undefined, '', '[', '[]', '[unclosed', ':', 'Twitch:', 'x'.repeat(10000)].forEach((txt) => {
    try { FCM.formatSystemMessage(txt); FCM.buildSysEl(txt); } catch (e) { threw = String(txt) + ' -> ' + e.message; }
  });
  eq(threw, null, 'resilience: no status text shape throws');

  // ── URL parsing on rubbish ────────────────────────────────────────────────
  threw = null;
  ['', 'x', '//', 'http://', 'https://[', 'kick.com', null, undefined, 123].forEach((u) => {
    try { FCM.slugFromUrl && FCM.slugFromUrl(u, 'kick'); } catch (e) { threw = String(u) + ' -> ' + e.message; }
  });
  eq(threw, null, 'resilience: no url shape throws the slug parser');
};

// The background worker facing platforms that are down, slow, or lying.
suites.errors = function () {
  const { bootWorker, wait } = require('./background.js');

  return (async () => {
    // ── Every request failing must not stop chat from connecting ──
    {
      const w = bootWorker({ fetchImpl: async () => { throw new Error('offline'); } });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
        await wait(80);
        ok(w.last('ready'), 'errors: the tab is still answered when every lookup fails');
        eq(w.last('counterpart').counterpart, null, 'errors: no counterpart is claimed');

        w.send({ cmd: 'join', platform: 'twitch', channel: 'somechannel' });
        await wait(40);
        ok(w.socketFor('irc-ws'), 'errors: chat still connects with the network flaky');
      } finally { w.teardown(); }
    }

    // ── Malformed JSON from the platforms ──
    {
      const w = bootWorker({
        fetchImpl: async () => ({ ok: true, json: async () => { throw new Error('bad json'); } }),
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'somechannel', hints: [] });
        await wait(80);
        ok(w.last('ready'), 'errors: unparseable responses do not wedge the worker');
      } finally { w.teardown(); }
    }

    // ── Kick returning a channel with no chatroom ──
    {
      const w = bootWorker({
        fetchImpl: async (url) => {
          if (String(url).includes('/channels/')) {
            return { ok: true, json: async () => ({ id: 1, slug: 'x' }) };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'somechannel', hints: [] });
        await wait(60);
        w.clear();
        w.send({ cmd: 'join', platform: 'kick', channel: 'somechannel' });
        await wait(80);
        ok(w.of('sys').some((s) => /could not find|could not load/i.test(s.text)),
          'errors: a channel with no chatroom is reported, not left hanging');
        eq(w.last('status').state, 'error', 'errors: and the status says error');
      } finally { w.teardown(); }
    }

    // ── Garbage arriving on the sockets ──
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'somechannel' });
        w.send({ cmd: 'join', platform: 'kick', channel: 'somechannel' });
        await wait(120);

        const irc = w.socketFor('irc-ws');
        const pusher = w.socketFor('pusher.com');
        pusher.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
        await wait(40);
        w.clear();

        let broke = null;
        try {
          ['', '\r\n', 'garbage', '@@@@', ':::', ' '].forEach((junk) => irc.push(junk));
          [
            '', 'not json', '{', '[]', 'null', '{"event":null}', '{"event":123}',
            '{"event":"App\\\\Events\\\\ChatMessageEvent"}',
            '{"event":"App\\\\Events\\\\ChatMessageEvent","data":"not json"}',
            '{"event":"App\\\\Events\\\\ChatMessageEvent","data":"{}"}',
            '{"event":"App\\\\Events\\\\ChatMessageEvent","data":"{\\"content\\":null}"}',
            '{"event":"App\\\\Events\\\\MessageDeletedEvent","data":"{}"}',
            '{"event":"App\\\\Events\\\\UserBannedEvent","data":"{}"}',
          ].forEach((junk) => pusher.push(junk));
        } catch (e) { broke = e.message; }
        eq(broke, null, 'errors: junk on either socket never throws');
        eq(w.of('chat').length, 0, 'errors: and produces no bogus messages');

        // The sockets still work afterwards.
        irc.push('@display-name=Real;id=r1 :n!n@n PRIVMSG #somechannel :still working\r\n');
        eq(w.last('chat').msg.author, 'Real', 'errors: a real message after the junk still arrives');
      } finally { w.teardown(); }
    }

    // ── A command for a platform that was never joined ──
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
        await wait(60);
        w.clear();
        w.send({ cmd: 'send', id: 's1', text: 'hi', targets: ['twitch', 'kick'] });
        await wait(60);
        const res = w.last('sendResult');
        eq(res.results.twitch.reason, 'no-channel', 'errors: sending to an unjoined channel is refused');
        eq(res.results.kick.reason, 'no-channel', 'errors: for both platforms');
      } finally { w.teardown(); }
    }

    // ── Nonsense commands must be ignored, not crash the worker ──
    {
      const w = bootWorker();
      try {
        w.connect();
        let broke = null;
        try {
          [
            null, undefined, {}, { cmd: null }, { cmd: 'nope' },
            { cmd: 'join' }, { cmd: 'join', platform: 'nope', channel: 'x' },
            { cmd: 'leave' }, { cmd: 'moderate' }, { cmd: 'send' },
            { cmd: 'hello' }, { cmd: 'hints', hints: 'notanarray' },
          ].forEach((msg) => w.send(msg));
          await wait(60);
        } catch (e) { broke = e.message; }
        eq(broke, null, 'errors: malformed commands are ignored without throwing');

        // Still alive.
        w.send({ cmd: 'hello', site: 'twitch', channel: 'aftergarbage', hints: [] });
        await wait(60);
        eq(w.last('ready').channel, 'aftergarbage', 'errors: the worker still works afterwards');
      } finally { w.teardown(); }
    }
  })();
};

// The feed is what has to stay bounded and accurate while a busy channel pours
// into it, so its queue, dedupe and trim are driven directly here.
suites.feed = function () {
  function fakeNode(tag) {
    const node = {
      tagName: tag || 'DIV',
      children: [],
      dataset: {},
      style: {},
      innerHTML: '',
      scrollHeight: 0,
      clientHeight: 100,
      appendChild(child) {
        if (child.__fragment) {
          child.children.forEach((c) => { c.parentNode = this; this.children.push(c); });
          child.children = [];
          return child;
        }
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const i = this.children.indexOf(child);
        if (i >= 0) this.children.splice(i, 1);
        return child;
      },
      replaceChildren() { this.children = []; },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      // Detached rows are tested one at a time, so this has to answer for a
      // single node the way querySelectorAll answers for a list — including
      // that a bare [data-platform] means the attribute is actually there,
      // which is what keeps system rows out of a platform filter.
      matches(sel) {
        const platform = (/data-platform="([^"]+)"/.exec(sel) || [])[1];
        const msgId = (/data-msg-id="([^"]+)"/.exec(sel) || [])[1];
        if (sel.includes('.fcm-msg') && !String(this.className).includes('fcm-msg')) return false;
        if (sel.includes('[data-platform') && !this.dataset.platform) return false;
        if (platform && this.dataset.platform !== platform) return false;
        if (msgId && this.dataset.msgId !== msgId) return false;
        return true;
      },
      querySelectorAll(sel) {
        // Only the shapes feed.js actually uses.
        const platform = (/data-platform="([^"]+)"/.exec(sel) || [])[1];
        const msgId = (/data-msg-id="([^"]+)"/.exec(sel) || [])[1];
        const wantsMsg = sel.includes('.fcm-msg');
        const wantsEmpty = sel.includes('.fcm-empty');
        return this.children.filter((c) => {
          if (wantsEmpty) return c.className === 'fcm-empty';
          if (wantsMsg && !String(c.className).includes('fcm-msg')) return false;
          if (platform && c.dataset.platform !== platform) return false;
          if (msgId && c.dataset.msgId !== msgId) return false;
          return true;
        });
      },
    };
    // A real scroller clamps: asked to go past the end it lands on the end, and
    // where the end is moves whenever the content grows or the box changes size.
    // Every scroll this part of the feed is about is one the browser clamped or
    // adjusted, so a scrollTop that simply keeps whatever it is handed would be
    // testing a fiction. `feedEl.scrollTop = feedEl.scrollHeight` reads back as
    // the last screenful, the way it does in a page.
    let scrollTop = 0;
    const maxScroll = () => Math.max(0, node.scrollHeight - node.clientHeight);
    Object.defineProperty(node, 'scrollTop', {
      // Clamped on the way in, because that is when a browser clamps it and the
      // clamp is not taken back if the content grows again afterwards; and on
      // the way out, because content shrinking underneath a scroller pulls it
      // up whether or not anybody has written to it since.
      get: () => Math.min(scrollTop, maxScroll()),
      set: (v) => { scrollTop = Math.min(Math.max(0, Number(v) || 0), maxScroll()); },
    });
    Object.defineProperty(node, 'childElementCount', { get: () => node.children.length });
    Object.defineProperty(node, 'firstElementChild', { get: () => node.children[0] || null });
    // The feed listens for its own scroll to know whether it is still following
    // the live end. Scrolling is faked by setting the numbers and firing this.
    node.__listeners = {};
    node.addEventListener = (type, fn) => { (node.__listeners[type] = node.__listeners[type] || []).push(fn); };
    node.removeEventListener = (type, fn) => {
      const list = node.__listeners[type] || [];
      const i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    };
    node.__fire = (type) => (node.__listeners[type] || []).slice().forEach((fn) => fn());
    const classes = new Set();
    node.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
    };
    Object.defineProperty(node, 'className', {
      get: () => [...classes].join(' '),
      set: (v) => { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    });
    return node;
  }

  function build(settings, clock) {
    const feedEl = fakeNode();
    // A press that starts on the feed is released wherever the pointer happens
    // to be by then — off the bottom of the scrollbar, outside the panel — so
    // the feed listens for that on the document rather than on itself.
    const doc = fakeNode();
    feedEl.ownerDocument = doc;
    const frames = [];
    const cancelled = [];
    const observers = [];
    const sandbox = makeSandbox({
      chrome: { storage: { sync: { get: async () => ({}) } } },
      document: {
        hidden: false,
        createElement: (t) => fakeNode(t),
        createDocumentFragment: () => {
          const f = fakeNode();
          f.__fragment = true;
          return f;
        },
      },
      window: {
        requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
        cancelAnimationFrame: (id) => { cancelled.push(id); },
        // The feed watches its own box, because the panel is collapsed,
        // expanded, popped out and fitted to the site's chat column without any
        // of that producing a scroll event or a message.
        ResizeObserver: function FakeResizeObserver(cb) {
          const observer = {
            fire: cb,
            targets: [],
            disconnected: false,
            observe(el) { observer.targets.push(el); },
            disconnect() { observer.disconnected = true; observer.targets.length = 0; },
          };
          observers.push(observer);
          return observer;
        },
      },
      // The feed asks the time for two things: how long ago the viewer last
      // touched it, and how long a flush has been watching for the end to move.
      // A test that cares about either hands in a clock it can wind; everything
      // else gets the real one, which never rewinds and is never waited on.
      ...(clock ? { Date: class extends Date { static now() { return clock.now; } } } : {}),
    });
    const FCM = load(sandbox, ...SHARED, 'src/content/render.js', 'src/content/feed.js');
    FCM.setViewSettings(FCM.DEFAULT_SETTINGS);
    const current = { ...FCM.DEFAULT_SETTINGS, ...(settings || {}) };
    const feed = FCM.createFeed(feedEl, () => current);
    return {
      FCM, feed, feedEl, doc, current, observers, cancelled,
      flush() { const pending = frames.splice(0); pending.forEach((fn) => fn()); },
      // One animation frame after another. A flush keeps looking for the end
      // for a while after it, asking for the next frame from inside the last,
      // so draining the queue once is not the same as letting time pass.
      frames(n) {
        for (let i = 0; i < (n === undefined ? 1 : n); i++) {
          const pending = frames.splice(0);
          pending.forEach((fn) => fn());
        }
      },
      pendingFrames() { return frames.length; },
    };
  }

  const filter = new Set(['twitch', 'kick']);
  const FCM_MIN_MESSAGES = build().FCM.MAX_MESSAGES_MIN;

  // The viewer scrolling, and the browser scrolling. They reach the feed as the
  // same event and the feed tells them apart by whether a wheel, a drag, a
  // finger or a key came first — because the browser moves the scroll position
  // by itself all the time, and every one of those moves used to read as
  // somebody scrolling up.
  function viewerScrollsTo(el, top) {
    el.__fire('wheel');
    el.scrollTop = top;
    el.__fire('scroll');
  }
  function browserMovesTo(el, top) {
    el.scrollTop = top;
    el.__fire('scroll');
  }
  // The furthest down a scroller can go: the last screenful of its content.
  function atEnd(el) { return Math.max(0, el.scrollHeight - el.clientHeight); }

  // ── Scrolling up holds the feed still, and offers the way back ─────────────
  //
  // Reading something a few screens up must not be interrupted by the feed
  // jumping to the newest line. It already held still; what was missing was any
  // sign of how much was piling up, or a way back that was not a manual scroll.
  {
    const t = build();
    const el = t.feedEl;
    const seen = [];
    t.feed.onPinChange((pinned, missed) => seen.push({ pinned, missed }));

    // Pinned: the bottom is within a screen of the scroll position. The scroll
    // is fired as well as set, because the feed knows where it is from having
    // watched it get there — a position it has never been told about is one it
    // has no way to see a move away from.
    el.scrollHeight = 1000; el.clientHeight = 400; el.scrollTop = 600;
    el.__fire('scroll');
    ok(t.feed.isPinned(), 'feed: at the bottom it is following the live end');

    // Scrolled up several screens, by hand.
    viewerScrollsTo(el, 100);
    eq(seen.length, 1, 'feed: leaving the live end is reported once');
    eq(seen[0].pinned, false, 'feed: and reported as no longer pinned');

    // More scrolling while already away from the bottom says nothing new.
    viewerScrollsTo(el, 90);
    viewerScrollsTo(el, 80);
    eq(seen.length, 1, 'feed: scrolling about up there is not reported again');

    // Messages arriving while up there are counted, and the count climbs.
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '1', messageId: 'p1' }, filter);
    t.feed.addMessage({ platform: 'twitch', author: 'b', text: '2', messageId: 'p2' }, filter);
    t.flush();
    eq(seen[seen.length - 1].missed, 2, 'feed: messages arriving while away are counted');
    eq(seen[seen.length - 1].pinned, false, 'feed: and it is still not pinned');
    eq(el.scrollTop, 80, 'feed: and the view is left exactly where it was');

    t.feed.addMessage({ platform: 'kick', author: 'c', text: '3', messageId: 'p3' }, filter);
    t.flush();
    eq(seen[seen.length - 1].missed, 3, 'feed: the count keeps climbing as more arrive');

    // A status line is not something anyone scrolled up to avoid missing.
    t.feed.addSys('[Merged] connected');
    t.flush();
    eq(seen[seen.length - 1].missed, 3, 'feed: a status line does not count as a new message');

    // The way back: scrolled to the bottom, count cleared, reported pinned.
    t.feed.scrollToBottom();
    eq(el.scrollTop, atEnd(el), 'feed: jumping to live goes to the bottom');
    eq(seen[seen.length - 1].pinned, true, 'feed: and reports it is following again');
    eq(seen[seen.length - 1].missed, 0, 'feed: with nothing left outstanding');

    // Back at the live end, new messages scroll into view as before.
    const before = el.scrollTop;
    t.feed.addMessage({ platform: 'twitch', author: 'd', text: '4', messageId: 'p4' }, filter);
    el.scrollHeight = 1200;
    t.flush();
    eq(el.scrollTop, atEnd(el), 'feed: and it follows the newest line again');
    ok(before !== 1200, 'feed: which is a move, not a coincidence');

    // Scrolling back down by hand is the same as pressing the button.
    viewerScrollsTo(el, 100);
    eq(seen[seen.length - 1].pinned, false, 'feed: scrolling up again unpins');
    t.feed.addMessage({ platform: 'twitch', author: 'e', text: '5', messageId: 'p5' }, filter);
    t.flush();
    ok(seen[seen.length - 1].missed > 0, 'feed: and starts counting again');
    viewerScrollsTo(el, el.scrollHeight);
    eq(seen[seen.length - 1].pinned, true, 'feed: scrolling down by hand also rejoins');
    eq(seen[seen.length - 1].missed, 0, 'feed: and clears what was missed');

    // Clearing the feed starts over at the live end.
    viewerScrollsTo(el, 0);
    t.feed.clear();
    eq(seen[seen.length - 1].pinned, true, 'feed: a cleared feed is at the live end');
    eq(seen[seen.length - 1].missed, 0, 'feed: with nothing missed');
  }

  // —— A feed with no box at all ——
  //
  // Collapsing or hiding the panel takes the feed's box away, and every
  // measurement off it then reads zero — which came out as "following the live
  // end" however far behind it was. So messages arriving while the panel was
  // away were counted as seen, the jump button stayed hidden, and opening it
  // again left the viewer in the middle of an hour ago with nothing offering
  // to take them back.
  {
    const t = build();
    const el = t.feedEl;
    const seen = [];
    t.feed.onPinChange((pinned, missed) => seen.push({ pinned, missed }));

    // Scrolled up, and then the panel is collapsed.
    el.scrollHeight = 1000; el.clientHeight = 400; el.scrollTop = 1000;
    el.__fire('scroll');
    viewerScrollsTo(el, 100);
    eq(t.feed.isPinned(), false, 'feed: away from the live end before it is put away');

    // A collapsed element reports nothing for any of the three, not just the
    // height — which is why every measurement off it came out as "at the
    // bottom".
    el.clientHeight = 0; el.scrollHeight = 0; el.scrollTop = 0;
    eq(t.feed.isPinned(), false,
      'feed: a feed with no box does not start claiming it is at the live end');

    // Messages arriving while it is away are still counted as missed.
    const missedBefore = (seen[seen.length - 1] || {}).missed || 0;
    t.feed.addMessage({ platform: 'twitch', author: 'x', text: '1', messageId: 'q1' }, filter);
    t.feed.addMessage({ platform: 'twitch', author: 'y', text: '2', messageId: 'q2' }, filter);
    t.flush();
    eq(seen[seen.length - 1].missed, missedBefore + 2,
      'feed: and messages arriving while it has no box are still counted');

    // The other way round: put away while it *was* following stays following,
    // so opening it again is not reported as being behind.
    const u = build();
    u.feedEl.scrollHeight = 1000; u.feedEl.clientHeight = 400; u.feedEl.scrollTop = 900;
    ok(u.feed.isPinned(), 'feed: following the live end before it is put away');
    u.feedEl.clientHeight = 0; u.feedEl.scrollHeight = 0; u.feedEl.scrollTop = 0;
    ok(u.feed.isPinned(), 'feed: and still following once it has no box');
  }

  // ── Duplicates are dropped, and only real duplicates ──
  {
    const t = build();
    const first = t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'm1' }, filter);
    const again = t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'm1' }, filter);
    ok(first, 'feed: the first copy is accepted');
    eq(again, null, 'feed: the same id twice is dropped');
    eq(t.feed.count, 1, 'feed: and is not counted');

    // The same id on the other platform is a different message.
    ok(t.feed.addMessage({ platform: 'kick', author: 'a', text: 'x', messageId: 'm1' }, filter),
      'feed: the same id on another platform is kept');

    // Messages with no id at all cannot be deduped and must all be kept.
    ok(t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'y' }, filter), 'feed: an id-less message is kept');
    ok(t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'y' }, filter), 'feed: and so is the next one');
    eq(t.feed.count, 4, 'feed: the count reflects what was accepted');
  }

  // ── The queue is bounded even before it reaches the DOM ──
  {
    const t = build({ maxMessages: 100 });
    for (let i = 0; i < 500; i++) {
      t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'q' + i }, filter);
    }
    // Nothing has been flushed yet — a hidden tab does exactly this.
    t.flush();
    eq(t.feedEl.childElementCount, 100, 'feed: a burst larger than the cap lands at the cap');
    eq(t.feed.count, 500, 'feed: but every message is still counted');
  }

  // ── Trim keeps the newest. 100 is the floor the setting clamps to, so that
  //    is what a "small" feed actually means. ──
  {
    const t = build({ maxMessages: 100 });
    for (let i = 0; i < 250; i++) {
      t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'msg' + i, messageId: 't' + i }, filter);
      t.flush();
    }
    eq(t.feedEl.childElementCount, 100, 'feed: the cap holds across many flushes');
    const last = t.feedEl.children[t.feedEl.children.length - 1];
    eq(last.dataset.msgId, 't249', 'feed: the newest message is the one kept');
    eq(t.feedEl.children[0].dataset.msgId, 't150', 'feed: the oldest beyond the cap are dropped');
  }

  // ── Lowering the cap trims immediately ──
  {
    const t = build({ maxMessages: 500 });
    for (let i = 0; i < 500; i++) {
      t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'c' + i }, filter);
    }
    t.flush();
    eq(t.feedEl.childElementCount, 500, 'feed: filled to the cap');
    t.current.maxMessages = 100;
    t.feed.trim();
    eq(t.feedEl.childElementCount, 100, 'feed: lowering the cap trims what is already there');
  }

  // ── A cap below the allowed floor is raised, not honoured ──
  {
    const t = build({ maxMessages: 5 });
    for (let i = 0; i < 150; i++) {
      t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'lo' + i }, filter);
    }
    t.flush();
    eq(t.feedEl.childElementCount, FCM_MIN_MESSAGES,
      'feed: a cap under the floor is clamped up rather than starving the feed');
  }

  // ── An out-of-range cap falls back rather than emptying the feed ──
  {
    const t = build({ maxMessages: 'nonsense' });
    for (let i = 0; i < 20; i++) {
      t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'n' + i }, filter);
    }
    t.flush();
    eq(t.feedEl.childElementCount, 20, 'feed: a nonsense cap does not throw messages away');
  }

  // ── Filtering hides rather than deletes ──
  {
    const t = build();
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'f1' }, filter);
    t.feed.addMessage({ platform: 'kick', author: 'b', text: 'y', messageId: 'f2' }, filter);
    t.flush();
    t.feed.applyFilter(new Set(['twitch']));
    const kickRow = t.feedEl.children.find((c) => c.dataset.platform === 'kick');
    const twitchRow = t.feedEl.children.find((c) => c.dataset.platform === 'twitch');
    ok(kickRow.classList.contains('fcm-hide'), 'feed: the filtered platform is hidden');
    ok(!twitchRow.classList.contains('fcm-hide'), 'feed: the kept platform stays visible');
    eq(t.feedEl.childElementCount, 2, 'feed: filtering removes nothing');

    t.feed.applyFilter(new Set(['twitch', 'kick']));
    ok(!kickRow.classList.contains('fcm-hide'), 'feed: unfiltering brings it back');
  }

  // ── Leaving a platform drops its rows and forgets its ids ──
  {
    const t = build();
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'd1' }, filter);
    t.feed.addMessage({ platform: 'kick', author: 'b', text: 'y', messageId: 'd2' }, filter);
    t.flush();
    t.feed.dropPlatform('kick');
    eq(t.feedEl.childElementCount, 1, 'feed: only that platform is dropped');
    eq(t.feedEl.children[0].dataset.platform, 'twitch', 'feed: the other platform survives');

    // Rejoining replays history, which must not be swallowed as already seen.
    ok(t.feed.addMessage({ platform: 'kick', author: 'b', text: 'y', messageId: 'd2' }, filter),
      'feed: a replayed message is accepted after leaving');
    // The other platform is still deduped.
    eq(t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'd1' }, filter), null,
      'feed: the platform that stayed is still deduped');
  }

  // ── Moderation marks ──
  {
    const t = build();
    t.feed.addMessage({ platform: 'twitch', author: 'Bad', text: 'x', messageId: 'x1' }, filter);
    t.feed.addMessage({ platform: 'twitch', author: 'Bad', text: 'y', messageId: 'x2' }, filter);
    t.feed.addMessage({ platform: 'twitch', author: 'Good', text: 'z', messageId: 'x3' }, filter);
    t.feed.addMessage({ platform: 'kick', author: 'Bad', text: 'w', messageId: 'x4' }, filter);
    t.flush();

    t.feed.markUserDeleted('twitch', 'BAD');
    const deleted = t.feedEl.children.filter((c) => c.classList.contains('fcm-deleted'));
    eq(deleted.length, 2, 'feed: every message from that user is struck, case-insensitively');
    ok(deleted.every((c) => c.dataset.platform === 'twitch'),
      'feed: and only on the platform they were timed out on');

    t.feed.markMessageDeleted('twitch', 'x3');
    ok(t.feedEl.children.find((c) => c.dataset.msgId === 'x3').classList.contains('fcm-deleted'),
      'feed: a single message can be struck by id');

    // A hostile id must not break the lookup.
    let threw = null;
    try {
      t.feed.markMessageDeleted('twitch', 'a"]');
      t.feed.markUserDeleted('twitch', '');
      t.feed.markUserDeleted('twitch', null);
    } catch (e) { threw = e.message; }
    eq(threw, null, 'feed: an odd id or name does not throw');
  }

  // ── The dedupe set stays bounded over a long session ──
  {
    const t = build({ maxMessages: 100 });
    const limit = t.FCM.SEEN_MESSAGE_LIMIT;
    for (let i = 0; i < limit + 500; i++) {
      t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 's' + i }, filter);
    }
    t.flush();
    // The oldest ids have been forgotten, which is the intended trade: bounded
    // memory in exchange for a duplicate only if one arrives thousands late.
    ok(t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 's0' }, filter),
      'feed: very old ids are eventually forgotten, keeping the set bounded');
    eq(t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 's' + (limit + 499) }, filter),
      null, 'feed: recent ids are still deduped');
  }

  // ── The end moving is not the viewer moving ──
  //
  // The feed follows the live end until the viewer scrolls away from it, and
  // the two ways of stopping being at the end want opposite answers. The
  // viewer moving away is a gesture: hold still and offer the way back. The end
  // moving away from a viewer who has not touched anything is the feed growing
  // underneath them — a row scrolled out of view being measured for real, an
  // emote finishing loading — and the answer is to follow it down.
  //
  // Deciding this by distance alone stranded people: one growth spurt read as a
  // gesture, the feed stopped following, and nothing ever started it again, so
  // the only way back was pressing the button over and over while a fast chat
  // ran away again between presses.
  {
    const t = build();
    const el = t.feedEl;
    const seen = [];
    t.feed.onPinChange((pinned, missed) => seen.push({ pinned, missed }));

    el.scrollHeight = 1000; el.clientHeight = 400; el.scrollTop = 1000;
    el.__fire('scroll');
    ok(t.feed.isPinned(), 'feed: it starts out following the live end');

    // The end moves without the viewer: taller rows, measured after the fact.
    // Nothing was touched, so this is not somebody reading back.
    el.scrollHeight = 1600;
    el.__fire('scroll');
    ok(t.feed.isPinned(), 'feed: the end growing underneath does not stop it following');
    eq(el.scrollTop, atEnd(el), 'feed: it goes after the end instead of sitting short of it');
    eq(seen.length, 0, 'feed: and says nothing, because nothing happened to report');

    // The same again on a flush, which is where it actually bites.
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '1', messageId: 'g1' }, filter);
    el.scrollHeight = 2000;
    t.flush();
    eq(el.scrollTop, atEnd(el), 'feed: and every flush lands on the end, however far it moved');
    ok(t.feed.isPinned(), 'feed: still following after a busy stretch');

    // The viewer moving is a gesture, and is still honoured.
    viewerScrollsTo(el, 400);
    ok(!t.feed.isPinned(), 'feed: the viewer scrolling up does stop it following');
    eq(seen[seen.length - 1].pinned, false, 'feed: and that is reported');

    // Held still while they read, however much the feed grows below them.
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '2', messageId: 'g2' }, filter);
    el.scrollHeight = 2600;
    t.flush();
    eq(el.scrollTop, 400, 'feed: and they are left exactly where they were reading');
    ok(!t.feed.isPinned(), 'feed: growth below them does not drag them back');

    // Back at the end under their own steam, and it follows again.
    viewerScrollsTo(el, 2200);
    ok(t.feed.isPinned(), 'feed: scrolling back to the end follows again');
    eq(seen[seen.length - 1].missed, 0, 'feed: with nothing left outstanding');
  }

  // ── The browser moving the scroll is not the viewer moving it ──
  //
  // This is what took the feed off the live end on load and left it there. The
  // scroll position is not the viewer's to move alone: Chrome moves it whenever
  // rows are trimmed off the top, to hold the visible line still — which is
  // wanted, and is what keeps somebody reading back from being jerked around —
  // and the scroller re-clamps it whenever the panel is resized or a strip
  // appears above the feed. Both arrive as an ordinary scroll event.
  //
  // Reading those as "the viewer scrolled up" stopped the feed following with
  // nobody having touched anything, and nothing but the jump button could start
  // it again. So the question is not whether the position moved but whether the
  // viewer moved it, and the answer is whether their hands were on it.
  {
    const t = build();
    const el = t.feedEl;
    const seen = [];
    t.feed.onPinChange((pinned, missed) => seen.push({ pinned, missed }));

    el.scrollHeight = 4000; el.clientHeight = 400; el.scrollTop = 4000;
    el.__fire('scroll');
    ok(t.feed.isPinned(), 'feed: following the live end to start with');

    // Scroll anchoring, after rows were trimmed off the top: the position moves
    // a long way, upwards, and nobody touched anything.
    el.scrollHeight = 2800;
    browserMovesTo(el, 2000);
    ok(t.feed.isPinned(), 'feed: an anchoring adjustment does not stop it following');
    eq(el.scrollTop, atEnd(el), 'feed: it goes back to the end instead');
    eq(seen.length, 0, 'feed: and nothing is reported, because nothing happened');

    // The panel is fitted to the site's chat column and the scroller re-clamps.
    el.clientHeight = 900;
    browserMovesTo(el, 1500);
    ok(t.feed.isPinned(), 'feed: a re-clamp after a resize does not stop it either');
    eq(el.scrollTop, atEnd(el), 'feed: and it is back on the end');

    // A gesture that goes *towards* the newest line is not leaving it, however
    // far short of the end the feed happens to be when it lands. It holds where
    // they put it while their hand is on it, and takes the end up again after.
    const clockA = { now: 7000 };
    const a = build(null, clockA);
    const ae = a.feedEl;
    ae.scrollHeight = 5000; ae.clientHeight = 900; ae.scrollTop = 5000;
    ae.__fire('scroll');
    // The end runs a long way ahead — a burst measured for real underneath them.
    ae.scrollHeight = 6000;
    // And the viewer is on the wheel, going down towards it, when it does.
    viewerScrollsTo(ae, 4600);
    ok(a.feed.isPinned(), 'feed: scrolling towards the live end is not leaving it');
    eq(ae.scrollTop, 4600, 'feed: and the feed does not move itself under their hand');
    clockA.now += 1000;
    ae.__fire('scroll');
    eq(ae.scrollTop, atEnd(ae), 'feed: once it comes off, it carries on down to the end');

    // And a gesture long past is not a gesture. The viewer flicked up a minute
    // ago, came back to the end, and has not touched it since; a browser nudge
    // now is still the browser's.
    const clock = { now: 10000 };
    const u = build(null, clock);
    const ue = u.feedEl;
    ue.scrollHeight = 4000; ue.clientHeight = 400; ue.scrollTop = 4000;
    ue.__fire('scroll');
    ue.__fire('wheel');
    clock.now += 60000;
    browserMovesTo(ue, 1200);
    ok(u.feed.isPinned(), 'feed: a gesture a minute ago does not explain a scroll now');
    eq(ue.scrollTop, atEnd(ue), 'feed: which is still on the live end');
  }

  // ── A hand on the feed does not make the browser's scrolling theirs ──
  //
  // The feed holds still while a hand is on it, which means a flush during that
  // hold leaves it short of the live end. That is fine on its own. What is not
  // fine is what used to happen next: Chrome trims the oldest rows, scroll
  // anchoring drops the position to hold the visible line still, and a feed
  // reading "the position went up, and a hand was on it" called that reading
  // back and stopped following — from a click on a username that scrolled
  // nothing.
  //
  // The two are separable, and the distance to the end is what separates them.
  // Anchoring compensates exactly: the position drops and the content above it
  // shrinks by the same amount, so the newest message is left exactly as far
  // away as it was. A viewer scrolling up moves both.
  {
    const clock = { now: 20000 };
    const t = build(null, clock);
    const el = t.feedEl;
    const seen = [];
    t.feed.onPinChange((pinned, missed) => seen.push({ pinned, missed }));

    el.scrollHeight = 6000; el.clientHeight = 400; el.scrollTop = 6000;
    el.__fire('scroll');
    ok(t.feed.isPinned(), 'feed: following the live end to start with');

    // They click a name in a row to see who said something. Nothing scrolls.
    el.__fire('pointerdown');
    t.doc.__fire('pointerup');

    // A burst lands while that is still recent, so the feed holds rather than
    // scrolling itself, and is left short of the end.
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '1', messageId: 'A1' }, filter);
    el.scrollHeight = 6600;
    t.flush();
    ok(t.feed.isPinned(), 'feed: a press that scrolls nothing does not stop it following');
    eq(el.scrollTop, 5600, 'feed: and the feed holds still under their hand');

    // Now the cap trims the oldest rows and Chrome anchors: 1600px comes off
    // the top and the position comes down with it. The end has not moved
    // relative to the viewer at all.
    el.scrollHeight = 5000;
    el.scrollTop = 4000;
    el.__fire('scroll');
    ok(t.feed.isPinned(),
      'feed: an anchoring adjustment is not a gesture, even with a hand on the feed');
    eq(seen.length, 0, 'feed: and no way back is offered, because they never left');

    // A real scroll up, in the same window, still is one: the position drops
    // and the end gets further away with it.
    viewerScrollsTo(el, 2000);
    ok(!t.feed.isPinned(), 'feed: but actually scrolling up still stops it following');
    eq(seen[seen.length - 1].pinned, false, 'feed: and that is reported');
  }

  // ── A burst that trims is not somebody scrolling either ──
  //
  // The hardest case, and the one that survived the first attempt at this. A
  // flush appends below and trims above in the same breath, and the anchoring
  // that compensates for the trim arrives afterwards, with the layout. Measured
  // across the two, the position has dropped by what was trimmed and the end
  // has receded by what was appended — which is both halves of "the viewer
  // scrolled up", from a feed nobody touched. Any hand event in the seconds
  // before it (a wheel resting on the chat, a click on a username) was enough
  // to make that stick.
  //
  // So a rearrangement the feed did not follow says so, and the reading that
  // spans it re-establishes the baseline rather than being read as a gesture.
  {
    const clock = { now: 150000 };
    const t = build({ maxMessages: FCM_MIN_MESSAGES }, clock);
    const el = t.feedEl;
    const seen = [];
    t.feed.onPinChange((pinned, missed) => seen.push({ pinned, missed }));

    // A full feed, sitting on the live end.
    for (let i = 0; i < FCM_MIN_MESSAGES; i++) {
      t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: `T${i}` }, filter);
    }
    el.scrollHeight = 9000; el.clientHeight = 400; el.scrollTop = 9000;
    t.flush();
    el.__fire('scroll');
    ok(t.feed.isPinned(), 'feed: a full feed, following the live end');
    eq(el.scrollTop, atEnd(el), 'feed: and sitting on it');

    // Their hand brushes the wheel without moving anything — the feed is
    // already at the end, so there is nowhere for it to go.
    el.__fire('wheel');

    // A burst of six lands a moment later. The cap is already reached, so six
    // rows come off the top as six go on the bottom.
    clock.now += 120;
    for (let i = 0; i < 6; i++) {
      t.feed.addMessage({ platform: 'kick', author: 'b', text: 'y', messageId: `U${i}` }, filter);
    }
    t.flush();

    // And now the layout: anchoring drops the position by the 264px it trimmed
    // off the top, while the six new rows have pushed the end 264px further
    // down. Both halves, and neither is the viewer.
    el.scrollHeight = 9000;
    el.scrollTop = atEnd(el) - 264;
    el.__fire('scroll');

    ok(t.feed.isPinned(),
      'feed: a burst that trims while a hand is near is not somebody scrolling up');
    eq(seen.length, 0, 'feed: so no way back is offered, because they never left');

    // And once their hand is off it, the feed closes the gap by itself.
    clock.now += 1000;
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: it goes back to the live end on its own');
    ok(t.feed.isPinned(), 'feed: having never stopped following');
  }

  // ── A press lasts as long as it is held ──
  //
  // Dragging the scrollbar, middle-clicking to autoscroll and dragging a
  // selection past the top edge are each one press followed by scrolling and no
  // further events at all. A fixed window after the press times out mid-drag,
  // and the feed then scrolls itself back to the live end while the viewer is
  // still holding the button down.
  {
    const clock = { now: 40000 };
    const t = build(null, clock);
    const el = t.feedEl;
    el.scrollHeight = 5000; el.clientHeight = 400; el.scrollTop = 5000;
    el.__fire('scroll');

    // The button goes down on the scrollbar, and stays down.
    el.__fire('pointerdown');
    clock.now += 2000;                    // longer than any window after a press
    el.scrollTop = atEnd(el) - 60;
    el.__fire('scroll');
    ok(t.feed.isPinned(), 'feed: barely moved, so it is still following');
    eq(el.scrollTop, atEnd(el) - 60,
      'feed: and it holds where the drag left it, two seconds into the press');

    // The button comes up, and the feed takes the live end back.
    t.doc.__fire('pointerup');
    clock.now += 800;
    el.__fire('scroll');
    eq(el.scrollTop, atEnd(el), 'feed: once the button is up, it follows again');
    ok(t.feed.isPinned(), 'feed: having never stopped');
  }

  // ── The looking outlives the gesture that interrupted it ──
  //
  // A flush keeps looking for the live end for a while afterwards, and a hand
  // on the feed stops it moving anything while it looks. Those two windows are
  // the same length, so a gesture starting part way through a flush's looking
  // used to outlive it: the frame that would have picked the end up once the
  // hand came off had already been the last one, and on a quiet channel nothing
  // came along to ask again.
  {
    const clock = { now: 60000 };
    const t = build(null, clock);
    const el = t.feedEl;
    el.clientHeight = 400; el.scrollHeight = 400; el.scrollTop = 0;

    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '1', messageId: 'S1' }, filter);
    el.scrollHeight = 2000;
    t.flush();

    clock.now += 300;
    el.__fire('wheel');                   // a hand arrives, part way through
    clock.now += 600;                     // past where the flush's looking ended
    t.frames(1);
    ok(t.pendingFrames() > 0,
      'feed: the looking is still going after the gesture that interrupted it');

    // And it does what it was kept alive to do.
    el.scrollHeight = 2600;
    clock.now += 800;                     // their hand is off it again
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: which is to put the feed back on the live end');
  }

  // ── Rows changing height without a message, a scroll or a resize ──
  //
  // Turning a platform back on un-hides every one of its rows at once, and
  // leaving a channel takes a platform's worth away. Both move the live end by
  // screenfuls, and neither is a scroll, a flush, an image loading or a change
  // to the feed's own box — so nothing else here would notice.
  {
    const t = build();
    const el = t.feedEl;
    el.clientHeight = 400; el.scrollHeight = 2000; el.scrollTop = 2000;
    el.__fire('scroll');

    t.feed.addMessage({ platform: 'kick', author: 'k', text: '1', messageId: 'F1' }, filter);
    t.flush();

    el.scrollHeight = 5000;               // Kick's rows come back on
    t.feed.applyFilter(new Set(['twitch', 'kick']));
    eq(el.scrollTop, atEnd(el), 'feed: turning a platform back on goes after the end');

    el.scrollHeight = 2400;               // and leaving it takes them away again
    t.feed.dropPlatform('kick');
    eq(el.scrollTop, atEnd(el), 'feed: and leaving one goes after it too');

    // The same for the things outside the feed that change every row's height.
    el.scrollHeight = 3200;
    t.feed.resettle();
    eq(el.scrollTop, atEnd(el), 'feed: and a settings change can ask for the same');
  }

  // ── A click is not a reason to stop following ──
  //
  // Holding the feed still under a hand and deciding whose scroll it was want
  // windows of different lengths, and using one window for both meant a click
  // on a username stopped the chat following for most of a second — no jump
  // button, no missed count, just a feed that had quietly stopped moving. The
  // hold only has to outlast the scroll event a hand has just caused, which is
  // a frame or two; working out whose that scroll was can take as long as it
  // likes, because nothing is standing still while it decides.
  {
    const clock = { now: 80000 };
    const t = build(null, clock);
    const el = t.feedEl;
    const seen = [];
    t.feed.onPinChange((pinned, missed) => seen.push({ pinned, missed }));
    el.scrollHeight = 3000; el.clientHeight = 400; el.scrollTop = 3000;
    el.__fire('scroll');

    // A click on a name in a row: down and up, scrolling nothing.
    el.__fire('pointerdown');
    t.doc.__fire('pointerup');

    // A message arrives a fifth of a second later, which is a long time in chat.
    clock.now += 200;
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '1', messageId: 'C1' }, filter);
    el.scrollHeight = 3600;
    t.flush();
    eq(el.scrollTop, atEnd(el), 'feed: a click does not stop it following the live end');
    eq(seen.length, 0, 'feed: and nothing is reported, because nothing happened');
  }

  // ── Coming back means arriving, not nearly arriving ──
  //
  // The slack that decides somebody has come back is deliberately generous, so
  // they do not have to find the last pixel. But being let go of is not the same
  // as being on the live end: stopping where they landed left the feed a few
  // rows short with the button already hidden, and on a quiet channel nothing
  // came along to close it.
  {
    const clock = { now: 90000 };
    const t = build(null, clock);
    const el = t.feedEl;
    el.scrollHeight = 5000; el.clientHeight = 400; el.scrollTop = 5000;
    el.__fire('scroll');
    viewerScrollsTo(el, 1000);
    ok(!t.feed.isPinned(), 'feed: scrolled back to read');

    // Long enough that nothing armed earlier is still looking, so what happens
    // next is the return itself and not a leftover frame from the way out.
    clock.now += 5000;
    t.frames(4);
    eq(t.pendingFrames(), 0, 'feed: and nothing is left running while they read');

    // Back down to within the slack, but not onto the end. 140px is deliberate:
    // inside the slack as it now stands and outside the one it replaced, so
    // narrowing it again would show up here.
    viewerScrollsTo(el, atEnd(el) - 140);
    ok(t.feed.isPinned(), 'feed: near enough to the end is coming back');

    // Their hand comes off, and the looking finishes the last hundred pixels.
    clock.now += 1000;
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: and it lands on the live end rather than near it');
  }

  // ── Every way a hand reaches a scroller ──
  //
  // Only the wheel was ever exercised, so the rest of the list was carried by
  // nothing. `focusin` earns its place: tabbing to a link inside a row scrolls
  // that row into view, and the key that did it was pressed on whatever had
  // focus before — which is somewhere else entirely.
  ['wheel', 'touchmove', 'keydown', 'focusin'].forEach((how) => {
    const clock = { now: 100000 };
    const t = build(null, clock);
    const el = t.feedEl;
    el.scrollHeight = 5000; el.clientHeight = 400; el.scrollTop = 5000;
    el.__fire('scroll');

    el.__fire(how);
    el.scrollTop = 1000;
    el.__fire('scroll');
    ok(!t.feed.isPinned(), `feed: ${how} counts as the viewer scrolling`);

    // And the same scroll with nothing before it does not.
    const u = build(null, { now: 100000 });
    const ue = u.feedEl;
    ue.scrollHeight = 5000; ue.clientHeight = 400; ue.scrollTop = 5000;
    ue.__fire('scroll');
    ue.scrollTop = 1000;
    ue.__fire('scroll');
    ok(u.feed.isPinned(), `feed: and without ${how} first, the same scroll is the browser's`);
  });

  // ── The feed watches its own box ──
  //
  // Collapsed and expanded, popped out and brought home, dragged to a new size,
  // fitted to the site's chat column — and, on the first frames of a page, given
  // a box at all, because the stylesheet that makes it a scroller is fetched.
  // None of that is a scroll event or a message, so nothing else would notice
  // that the live end had moved.
  {
    const clock = { now: 110000 };
    const t = build(null, clock);
    const el = t.feedEl;
    eq(t.observers.length, 1, 'feed: the feed observes its own box');
    eq(t.observers[0].targets, [el], 'feed: which is the feed itself');

    el.scrollHeight = 4000; el.clientHeight = 400; el.scrollTop = 4000;
    el.__fire('scroll');
    t.frames(4);

    // The panel is expanded and the chat column turns out to be taller.
    el.clientHeight = 900;
    t.observers[0].fire();
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: and goes after the live end when it changes');

    // Nothing is left running once the panel is gone.
    t.feed.destroy();
    ok(t.observers[0].disconnected, 'feed: and lets go of it when the panel does');
  }

  // ── A clock that goes backwards ──
  //
  // Machines wake up and get corrected. A hand that was on the feed a moment
  // "in the future" must not read as a hand that is still on it, or the feed
  // would hold still for as long as the correction was large.
  {
    const clock = { now: 120000 };
    const t = build(null, clock);
    const el = t.feedEl;
    el.scrollHeight = 4000; el.clientHeight = 400; el.scrollTop = 4000;
    el.__fire('scroll');
    el.__fire('wheel');

    clock.now -= 3600000;                 // an hour backwards, mid-session
    el.scrollHeight = 4600;
    el.__fire('scroll');
    eq(el.scrollTop, atEnd(el), 'feed: a clock that jumped back does not strand it');
    ok(t.feed.isPinned(), 'feed: nor is the jump mistaken for somebody reading');
  }

  // ── Nothing to look at ──
  //
  // A collapsed panel measures zero for everything. Looking at it every frame
  // could not tell anyone anything, and the feed is being asked to look on every
  // flush of a chat that has not stopped arriving.
  {
    const clock = { now: 130000 };
    const t = build(null, clock);
    const el = t.feedEl;
    el.scrollHeight = 3000; el.clientHeight = 0; el.scrollTop = 0;

    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '1', messageId: 'B1' }, filter);
    t.flush();
    t.frames(1);
    eq(t.pendingFrames(), 0, 'feed: a feed with no box does not keep looking at it');

    // And it starts again the moment there is something to see.
    el.clientHeight = 400;
    t.observers[0].fire();
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: it is on the live end when the box comes back');
  }

  // ── A nudge of the wheel is not somebody reading back ──
  //
  // Following stops so the viewer can read, and the button exists to bring them
  // back from wherever they went. Neither is worth anything for a scroll of a
  // few pixels: they can still see the newest line, so a button offering to
  // take them to it says nothing. The feed holds still while their hand is on
  // it and picks the live end up again by itself once it comes off.
  {
    const clock = { now: 3000 };
    const t = build(null, clock);
    const el = t.feedEl;
    const seen = [];
    t.feed.onPinChange((pinned, missed) => seen.push({ pinned, missed }));
    el.scrollHeight = 3000; el.clientHeight = 400; el.scrollTop = 3000;
    el.__fire('scroll');

    // A notch of the wheel, a few rows short of the end at most.
    viewerScrollsTo(el, atEnd(el) - 60);
    ok(t.feed.isPinned(), 'feed: a small scroll up does not stop it following');
    eq(seen.length, 0, 'feed: and offers no way back to somewhere they can see');
    eq(el.scrollTop, atEnd(el) - 60, 'feed: but it holds still while their hand is on it');

    // Messages arriving while their hand is still on it do not drag them down.
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '1', messageId: 'n1' }, filter);
    el.scrollHeight = 3200;
    t.flush();
    eq(el.scrollTop, 2540, 'feed: and nor does a flush, while they are still holding it');

    // Hand off the wheel, and it picks the live end up again by itself.
    clock.now += 1000;
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '2', messageId: 'n2' }, filter);
    t.flush();
    eq(el.scrollTop, atEnd(el), 'feed: once their hand is off it, it follows again');
    ok(t.feed.isPinned(), 'feed: having never stopped following');

    // Going properly is different, and that is what the button is for.
    viewerScrollsTo(el, 400);
    ok(!t.feed.isPinned(), 'feed: scrolling well back does stop it following');
    eq(seen[seen.length - 1].pinned, false, 'feed: and offers the way back');
  }

  // ── A flush keeps looking, because the end keeps moving after it ──
  //
  // A row the browser has not drawn yet is only an assumed height, so scrolling
  // to the end lands on a number that is about to change: the rows just
  // attached are measured a frame or two later, and emotes are images with no
  // size at all until they have been fetched. One extra look on the next frame
  // measured the feed before any of that had landed, found it inside the slack,
  // and left the newest four rows below the fold — where they stayed, because
  // between messages nothing came along to look again.
  {
    const clock = { now: 5000 };
    const t = build(null, clock);
    const el = t.feedEl;
    el.clientHeight = 400; el.scrollHeight = 400; el.scrollTop = 0;

    // Sixty rows of replayed history in one flush, the way a join delivers it.
    for (let i = 0; i < 60; i++) {
      t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'H' + i }, filter);
    }
    // The feed can only see the assumed height when it lands on the end.
    el.scrollHeight = 1800;
    t.flush();
    eq(el.scrollTop, atEnd(el), 'feed: the flush lands on the end it can see');

    // The real heights arrive a frame later and the end drops below it. Nothing
    // scrolled, no message arrived, and on a quiet channel nothing will.
    el.scrollHeight = 2240;
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: the next frame follows the end down');

    // An emote finishes loading a quarter of a second later and grows its row.
    clock.now += 250;
    el.scrollHeight = 2286;
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: and it is still looking when the emotes land');

    // It does not look forever, though.
    clock.now += 5000;
    t.frames(2);
    eq(t.pendingFrames(), 0, 'feed: the looking stops once the page has settled');
    const parked = el.scrollTop;
    el.scrollHeight = 3000;
    t.frames(1);
    eq(el.scrollTop, parked, 'feed: and nothing is running to chase it after that');

    // The next message starts it looking again.
    t.feed.addMessage({ platform: 'kick', author: 'b', text: 'y', messageId: 'H-live' }, filter);
    t.flush();
    eq(el.scrollTop, atEnd(el), 'feed: which the next flush puts right');
  }

  // ── Being asked for the live end means the live end ──
  //
  // The jump button, and expanding, showing or popping the panel. The rows it
  // is landing on may not have been drawn since they arrived, so the end it can
  // see from here is a guess — and stopping four rows short of the newest
  // message is exactly the complaint the button exists to answer.
  {
    const clock = { now: 1000 };
    const t = build(null, clock);
    const el = t.feedEl;
    el.clientHeight = 400; el.scrollHeight = 3000; el.scrollTop = 3000;
    el.__fire('scroll');
    viewerScrollsTo(el, 500);
    ok(!t.feed.isPinned(), 'feed: scrolled back to read something');

    t.feed.scrollToBottom();
    eq(el.scrollTop, atEnd(el), 'feed: the way back lands on the end it can see');
    ok(t.feed.isPinned(), 'feed: and it is following again');

    // The rows it landed on are measured for real straight afterwards.
    el.scrollHeight = 3400;
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: and it follows the end down as it settles');
  }

  // ── The end moves without a scroll, and without a message ──
  //
  // An image finishing its fetch grows the row it is in. The panel is expanded,
  // popped out, dragged to a new size, fitted to the site's chat column — and
  // the stylesheet that makes the feed a scroller at all is fetched, so for the
  // first frames of a page there is nothing here to scroll. None of that fires
  // a scroll event and none of it goes through a flush.
  {
    const clock = { now: 2000 };
    const t = build(null, clock);
    const el = t.feedEl;
    el.clientHeight = 400; el.scrollHeight = 2000; el.scrollTop = 2000;
    el.__fire('scroll');
    t.frames(4);
    eq(t.pendingFrames(), 0, 'feed: nothing is looking while nothing is happening');

    // An emote lands, long after the flush that brought its row.
    el.scrollHeight = 2200;
    el.__fire('load');
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: an image finishing its fetch is followed down');

    // And it carries on looking, for the ones still arriving.
    clock.now += 200;
    el.scrollHeight = 2260;
    t.frames(1);
    eq(el.scrollTop, atEnd(el), 'feed: for as long as they can still be arriving');
  }

  // ── A hidden panel is not a viewer scrolling ──
  //
  // Collapsed or popped away, the feed has no box and every measurement off it
  // reads zero. That must not be taken for anything.
  {
    const t = build();
    const el = t.feedEl;
    el.scrollHeight = 1000; el.clientHeight = 400; el.scrollTop = 1000;
    el.__fire('scroll');
    ok(t.feed.isPinned(), 'feed: following before the panel is put away');

    el.clientHeight = 0;
    el.__fire('scroll');
    ok(t.feed.isPinned(), 'feed: a panel with no box does not stop it following');

    el.clientHeight = 400;
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: '1', messageId: 'h1' }, filter);
    el.scrollHeight = 1400;
    t.flush();
    eq(el.scrollTop, atEnd(el), 'feed: and it is on the live end when the panel comes back');
  }

  // ── The empty-state row belongs to the feed ──
  //
  // It used to be found by searching the feed for it on every queued message,
  // which meant walking every row being kept — thousands of nodes on a busy
  // channel — to fail to find a row that has not been there since the first
  // message of the session. The feed holds it instead, so nothing on the
  // message path searches for it.
  {
    const t = build();
    let built = 0;
    const make = () => { built += 1; const el = fakeNode(); el.className = 'fcm-empty'; return el; };

    t.feed.setPlaceholder(make);
    eq(t.feedEl.childElementCount, 1, 'feed: the placeholder is shown');
    t.feed.setPlaceholder(make);
    eq(built, 1, 'feed: and is not built a second time while it is up');
    eq(t.feedEl.childElementCount, 1, 'feed: nor shown twice');

    // The first message to arrive takes it away, without being told to.
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'e1' }, filter);
    t.flush();
    eq(t.feedEl.querySelectorAll('.fcm-empty').length, 0,
      'feed: the first message clears the placeholder');
    ok(t.feed.hasMessages, 'feed: and the feed says it is holding messages');

    // Clearing forgets it too, so a later empty state is shown rather than
    // taken for one that is already up.
    t.feed.setPlaceholder(make);
    t.feed.clear();
    eq(t.feedEl.childElementCount, 0, 'feed: clearing takes the placeholder with it');
    ok(!t.feed.hasMessages, 'feed: and the feed is holding nothing');
    t.feed.setPlaceholder(make);
    eq(t.feedEl.childElementCount, 1, 'feed: so a later empty state is shown again');

    t.feed.clearPlaceholder();
    eq(t.feedEl.childElementCount, 0, 'feed: and it can be taken away directly');
    t.feed.clearPlaceholder();
    eq(t.feedEl.childElementCount, 0, 'feed: clearing it twice is harmless');
  }

  // ── Clearing resets everything ──
  {
    const t = build();
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'z1' }, filter);
    t.flush();
    t.feed.clear();
    eq(t.feedEl.childElementCount, 0, 'feed: clearing empties the feed');
    eq(t.feed.count, 0, 'feed: and resets the count');
    ok(t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'z1' }, filter),
      'feed: and forgets what it had seen');
  }

  // ── The queue drains even when no animation frame ever arrives ──
  //
  // A frame stops being delivered whenever the page is not being drawn, and not
  // only when the tab is hidden: a window fully covered by another one is
  // occluded with `document.hidden` still false. Worse, that can begin *after*
  // a frame has been asked for, so picking between a frame and a timer at the
  // moment of scheduling is not enough — the frame that never arrives leaves the
  // queue permanently unscheduled and the feed stops drawing for good.
  function drainRig({ frameFires }) {
    const feedEl = fakeNode();
    const frames = [];
    const timeouts = [];
    const sandbox = makeSandbox({
      chrome: { storage: { sync: { get: async () => ({}) } } },
      document: {
        hidden: false,
        createElement: (t) => fakeNode(t),
        createDocumentFragment: () => { const f = fakeNode(); f.__fragment = true; return f; },
      },
      window: {
        requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
        cancelAnimationFrame: (id) => { frames[id - 1] = null; },
      },
    });
    sandbox.setTimeout = (fn) => { timeouts.push(fn); return timeouts.length; };
    sandbox.clearTimeout = (id) => { if (id) timeouts[id - 1] = null; };
    const FCM = load(sandbox, ...SHARED, 'src/content/render.js', 'src/content/feed.js');
    FCM.setViewSettings(FCM.DEFAULT_SETTINGS);
    const feed = FCM.createFeed(feedEl, () => FCM.DEFAULT_SETTINGS);
    const fire = (list) => list.forEach((fn) => { if (fn) fn(); });
    return { feedEl, feed, frames, timeouts, fireFrames: () => fire(frames), fireTimers: () => fire(timeouts) };
  }

  // A window that stops being drawn: the frame never comes, the timer saves it.
  {
    const t = drainRig({});
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'h1' }, filter);
    ok(t.frames.length > 0, 'feed: a frame is asked for');
    ok(t.timeouts.filter(Boolean).length > 0, 'feed: and a timer alongside it');
    t.fireTimers();
    eq(t.feedEl.childElementCount, 1, 'feed: the timer drains the queue when no frame arrives');

    // The real damage was to everything after it: with the queue stuck, no
    // later message ever rescheduled a flush.
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'y', messageId: 'h2' }, filter);
    t.fireTimers();
    eq(t.feedEl.childElementCount, 2, 'feed: and the next message still lands after that');
  }

  // A window that is being drawn: the frame wins and the timer is cancelled, so
  // the fallback costs nothing when it is not needed.
  {
    const t = drainRig({});
    t.feed.addMessage({ platform: 'twitch', author: 'a', text: 'x', messageId: 'v1' }, filter);
    t.fireFrames();
    eq(t.feedEl.childElementCount, 1, 'feed: a frame drains the queue');
    eq(t.timeouts.filter(Boolean).length, 0, 'feed: and cancels the timer it raced');

    // Firing the cancelled timer too must not double-flush or throw.
    t.fireTimers();
    eq(t.feedEl.childElementCount, 1, 'feed: a cancelled timer does nothing if it fires anyway');
  }

  // ── Rows waiting in the queue are still rows ──
  //
  // Everything that changes the feed used to look only at what was attached,
  // and a message spends up to a frame in the queue first. Twitch sends a
  // message and the CLEARMSG that deletes it down one socket, so a delete
  // landing in that window found nothing and the message flushed a moment
  // later looking perfectly ordinary — the overlay then showed a message the
  // platform had removed, permanently.
  {
    const t = drainRig({});
    t.feed.addMessage({ platform: 'twitch', author: 'doomed', text: 'delete me', messageId: 'q1' }, filter);
    t.feed.markMessageDeleted('twitch', 'q1');
    t.fireFrames();
    const row = t.feedEl.children[0];
    ok(row.classList.contains('fcm-deleted'),
      'feed: a message deleted before it was drawn arrives deleted');
  }

  {
    const t = drainRig({});
    t.feed.addMessage({ platform: 'twitch', author: 'Banned', text: 'one', messageId: 'q2' }, filter);
    t.feed.addMessage({ platform: 'twitch', author: 'banned', text: 'two', messageId: 'q3' }, filter);
    t.feed.addMessage({ platform: 'twitch', author: 'other', text: 'three', messageId: 'q4' }, filter);
    t.feed.markUserDeleted('twitch', 'banned');
    t.fireFrames();
    const dimmed = t.feedEl.children.filter((c) => c.classList.contains('fcm-deleted'));
    eq(dimmed.length, 2, 'feed: a ban catches queued messages from that user too');
    ok(!t.feedEl.children[2].classList.contains('fcm-deleted'),
      'feed: and leaves everyone else alone');
  }

  {
    const t = drainRig({});
    t.feed.addMessage({ platform: 'kick', author: 'a', text: 'x', messageId: 'q5' }, filter);
    t.feed.applyFilter(new Set(['twitch']));
    t.fireFrames();
    ok(t.feedEl.children[0].classList.contains('fcm-hide'),
      'feed: a filter set while a row was queued still applies to it');
  }

  {
    const t = drainRig({});
    t.feed.addMessage({ platform: 'kick', author: 'a', text: 'x', messageId: 'q6' }, filter);
    t.feed.addMessage({ platform: 'twitch', author: 'b', text: 'y', messageId: 'q7' }, filter);
    t.feed.dropPlatform('kick');
    t.fireFrames();
    eq(t.feedEl.childElementCount, 1,
      'feed: leaving a chat drops its queued messages instead of drawing them after the leave');
    eq(t.feedEl.children[0].dataset.platform, 'twitch', 'feed: and keeps the other platform');
  }

  // System rows carry no platform, and a platform filter must not hide them.
  {
    const t = drainRig({});
    t.feed.addSys('[Twitch] Your Drop is ready to claim');
    t.feed.applyFilter(new Set(['twitch']));
    t.fireFrames();
    ok(!t.feedEl.children[0].classList.contains('fcm-hide'),
      'feed: a queued status line is not caught by a platform filter');
  }
};

// Moving between channels on the same site. Twitch and Kick are single-page
// apps, so this is a URL change rather than a page load, and everything from
// the channel being left has to stop before the new one starts.
suites.navigation = function () {
  function boot(startPath, options = {}) {
    const ports = [];
    // What chrome.storage would hand back, and whoever is listening to it.
    const stored = { sync: {}, local: {} };
    const changeListeners = [];
    const timers = { intervals: [], timeouts: [] };
    const location = {
      hostname: 'www.twitch.tv',
      pathname: startPath,
      get href() { return 'https://www.twitch.tv' + this.pathname; },
    };

    const sandbox = makeSandbox({
      location,
      window: { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) },
      document: {
        documentElement: { appendChild() {}, className: '', dataset: {}, getAttribute: () => null },
        body: { className: '' },
        querySelector: () => null,
        // A page carrying a link to the other platform, so "were the page's own
        // links sent" is a question this harness can actually answer. Without
        // one, an announcement that wrongly carried links would look identical
        // to one that correctly carried none.
        querySelectorAll: (sel) => (String(sel) === 'a[href]'
          // Laid out, like an anchor on a page a viewer can see. A real one
          // always answers this; only the panels a site has finished with
          // measure nothing.
          ? [{ getAttribute: () => 'https://kick.com/someoneelse',
            getClientRects: () => [{ width: 340, height: 191 }] }]
          : []),
        createElement: () => ({ dataset: {}, style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {}, addEventListener() {} }),
      },
      chrome: {
        runtime: {
          connect() {
            const p = {
              id: ports.length + 1,
              sent: [],
              disconnected: false,
              postMessage(m) { if (!this.disconnected) this.sent.push(m); },
              disconnect() { this.disconnected = true; },
              onMessage: { addListener: (fn) => { p._recv = fn; } },
              onDisconnect: { addListener: (fn) => { p._gone = fn; } },
            };
            ports.push(p);
            return p;
          },
        },
        storage: {
          sync: { get: async () => ({ ...stored.sync }), set: async () => {} },
          local: { get: async () => ({ ...stored.local }), set: async () => {} },
          onChanged: { addListener(fn) { changeListeners.push(fn); } },
        },
      },
    });
    sandbox.setInterval = (fn, ms) => { timers.intervals.push({ fn, ms }); return timers.intervals.length; };
    sandbox.clearInterval = () => {};
    sandbox.setTimeout = (fn, ms) => { timers.timeouts.push({ fn, ms, cancelled: false }); return timers.timeouts.length; };
    sandbox.clearTimeout = (id) => { if (timers.timeouts[id - 1]) timers.timeouts[id - 1].cancelled = true; };

    // render.js and gif-errand.js as well as sites.js, because the manifest
    // loads all three before boot.js: boot.js calls into render.js when a
    // channel is left, and asks gif-errand.js whether this page is a window
    // opened to fetch a GIF before it mounts anything at all.
    // (stored/changeListeners are declared above the sandbox; see below.)
    const FCM = load(sandbox, ...SHARED, 'src/content/render.js', 'src/content/sites.js',
      'src/content/gif-errand.js');

    // A stand-in overlay: boot only needs it to mount, take messages and go away.
    const overlays = [];
    // Mounting is genuinely asynchronous — it reads settings and geometry out of
    // chrome.storage — so a navigation can overtake one that is still in flight.
    // With slowMount the test decides when each mount finishes, which is what
    // makes that window reproducible instead of a matter of luck.
    const gates = [];
    FCM.createOverlay = (opts) => {
      const o = {
        channel: opts.channel,
        destroyed: false,
        statuses: [],
        mount: () => (options.slowMount
          ? new Promise((resolve) => { gates.push(() => resolve(o)); })
          : Promise.resolve(o)),
        destroy() { o.destroyed = true; },
        sys() {}, event() {}, chat() {}, batch() {}, setEmotes() {}, setBadges() {},
        deleteMessage() {}, deleteUser() {}, setCounterpart() {}, setAccounts() {},
        setModerator() {}, modResult() {}, sendResult() {},
        applied: [],
        toasts: [],
        applyStoredSettings(s) { o.applied.push(s); },
        toast(t) { o.toasts.push(t); },
        setStatus(platform, state, channel) { o.statuses.push({ platform, state, channel }); },
      };
      overlays.push(o);
      return o;
    };

    vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/content/boot.js'), 'utf8'),
      sandbox, { filename: 'boot.js' });

    const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

    return {
      FCM, ports, overlays, timers, location, flush, gates,
      // The SPA nav poll boot installs.
      async navigateTo(pathname) {
        location.pathname = pathname;
        timers.intervals.filter((t) => t.ms === 600).forEach((t) => t.fn());
        await flush();
      },
      // The same poll, without waiting for what it starts to finish — so a
      // second navigation can be fired while the first is still mounting.
      navigateNow(pathname) {
        location.pathname = pathname;
        timers.intervals.filter((t) => t.ms === 600).forEach((t) => t.fn());
      },
      releaseMount(i) { if (gates[i]) gates[i](); },
      // A settings save landing in one storage area, as chrome reports it.
      async settingsSaved(area, value) {
        stored[area][FCM.STORAGE_KEYS.settings] = value;
        const change = { [FCM.STORAGE_KEYS.settings]: { newValue: value } };
        changeListeners.forEach((fn) => fn(change, area));
        await flush();
      },
      live() { return ports.filter((p) => !p.disconnected); },
      joinsFor(port) { return port.sent.filter((m) => m.cmd === 'join').map((m) => m.channel); },
      allJoins() { return ports.flatMap((p) => p.sent.filter((m) => m.cmd === 'join').map((m) => m.channel)); },
      hellos() { return ports.flatMap((p) => p.sent.filter((m) => m.cmd === 'hello').map((m) => m.channel)); },
      helloMessages() { return ports.flatMap((p) => p.sent.filter((m) => m.cmd === 'hello')); },
      hintMessages() { return ports.flatMap((p) => p.sent.filter((m) => m.cmd === 'hints')); },
      runTimersOfLength(ms) {
        timers.timeouts.filter((t) => t.ms === ms && !t.cancelled).forEach((t) => t.fn());
      },
    };
  }

  return (async () => {
    // ── The reported bug: switching channels must not go back to the old one ──
    {
      const t = boot('/alpha');
      await t.flush();
      // Pretend the worker confirmed the join, as it does in practice.
      t.ports[0]._recv({ type: 'ready', site: 'twitch', channel: 'alpha', connections: {} });
      await t.flush();
      t.ports[0]._recv({ type: 'status', platform: 'twitch', state: 'connected', channel: 'alpha' });
      await t.flush();
      eq(t.hellos(), ['alpha'], 'nav: the first channel is announced once');

      const firstPort = t.ports[0];
      await t.navigateTo('/bravo');

      ok(firstPort.disconnected,
        'nav: the port carrying the old channel is closed, not left listening');
      eq(t.live().length, 1, 'nav: exactly one port is live afterwards');
      eq(t.hellos().filter((c) => c === 'bravo').length, 1, 'nav: the new channel is announced');

      // The heart of it: anything still arriving from the old channel must be
      // ignored rather than applied to the new overlay.
      firstPort._recv({ type: 'status', platform: 'twitch', state: 'connected', channel: 'alpha' });
      firstPort._recv({ type: 'ready', site: 'twitch', channel: 'alpha', connections: { twitch: { channel: 'alpha', state: 'connected' } } });
      await t.flush();

      const newPort = t.live()[0];
      eq(t.joinsFor(newPort).filter((c) => c === 'alpha').length, 0,
        'nav: no join for the old channel is ever issued on the new port');

      // And the worker confirming the new channel joins that one, not the old.
      newPort._recv({ type: 'ready', site: 'twitch', channel: 'bravo', connections: {} });
      await t.flush();
      eq(t.joinsFor(newPort), ['bravo'], 'nav: only the new channel is joined');
    }

    // ── Announcing a channel carries no links scraped from the page ──
    //
    // This runs the moment the address changes, and a single-page app changes
    // the address before it draws the page. Anything read then belongs to the
    // channel just left — which is how arriving at one Kick streamer offered
    // the previous one's Twitch chat and wrote it down as this one's pair.
    // The links come later, from the scans, once the page they describe exists.
    {
      const t = boot('/alpha');
      await t.flush();
      await t.navigateTo('/bravo');
      const hellos = t.helloMessages();
      ok(hellos.length >= 2, 'nav: both channels were announced');
      ok(hellos.every((m) => Array.isArray(m.hints) && m.hints.length === 0),
        'nav: and neither announcement carried links read off the page');
    }

    // ── What the render module held for the old channel is dropped ──
    //
    // It outlives the overlay, so this is the one place a channel's emotes and
    // chatters can be forgotten. Driven through the real navigation rather than
    // by calling the reset directly, because the wiring is the part that broke.
    {
      const t = boot('/alpha');
      await t.flush();
      t.FCM.setViewSettings(t.FCM.DEFAULT_SETTINGS);
      t.FCM.setEmotes('twitch', 'thirdparty', { AlphaOnly: { url: 'https://cdn/a.webp', source: '7TV' } });
      t.FCM.rememberChatter('twitch', 'AlphaRegular');
      ok(t.FCM.findEmote('AlphaOnly'), 'nav: the channel had an emote loaded');

      await t.navigateTo('/bravo');
      ok(!t.FCM.findEmote('AlphaOnly'),
        'nav: navigating away drops the emotes that belonged to the old channel');
      eq(t.FCM.recentChatters().length, 0,
        'nav: and the people who spoke there stop being offered here');
    }

    // ── The old overlay is torn down, exactly one is left ──
    {
      const t = boot('/alpha');
      await t.flush();
      await t.navigateTo('/bravo');
      eq(t.overlays.length, 2, 'nav: a fresh overlay is built for the new channel');
      eq(t.overlays[0].destroyed, true, 'nav: the old overlay is destroyed');
      eq(t.overlays[1].destroyed, false, 'nav: the new one is live');
      eq(t.overlays[1].channel, 'bravo', 'nav: and it is for the new channel');
    }

    // ── Hopping quickly through several channels settles on the last ──
    {
      const t = boot('/alpha');
      await t.flush();
      await t.navigateTo('/bravo');
      await t.navigateTo('/charlie');
      await t.navigateTo('/delta');

      eq(t.live().length, 1, 'nav: rapid hops leave a single live port');
      const last = t.live()[0];
      last._recv({ type: 'ready', site: 'twitch', channel: 'delta', connections: {} });
      await t.flush();
      eq(t.joinsFor(last), ['delta'], 'nav: only the channel actually on screen is joined');
      eq(t.overlays.filter((o) => !o.destroyed).length, 1, 'nav: one overlay survives');
      eq(t.overlays.filter((o) => !o.destroyed)[0].channel, 'delta', 'nav: and it is the last one');
    }

    // ── A stale hint scan must not report the old channel's links ──
    {
      const t = boot('/alpha');
      await t.flush();
      await t.navigateTo('/bravo');
      // Fire every hint scan that was scheduled, including alpha's.
      [1500, 4000, 9000].forEach((ms) => t.runTimersOfLength(ms));
      await t.flush();
      const stale = t.ports[0].sent.filter((m) => m.cmd === 'hints');
      eq(stale.length, 0, 'nav: the old channel\'s hint scans do not fire on its dead port');
    }

    // ── Leaving for a non-channel page drops everything ──
    {
      const t = boot('/alpha');
      await t.flush();
      await t.navigateTo('/directory/following');
      eq(t.hellos().slice(-1)[0], '', 'nav: the worker is told there is no channel');
      ok(t.ports[0].disconnected, 'nav: and the port is closed');
      eq(t.overlays.filter((o) => !o.destroyed).length, 0, 'nav: no overlay is left behind');

      // Coming back to a channel starts cleanly.
      await t.navigateTo('/echo');
      eq(t.live().length, 1, 'nav: returning to a channel opens one port');
      eq(t.hellos().slice(-1)[0], 'echo', 'nav: and announces that channel');
    }

    // ── A navigation that overtakes one still mounting ──
    //
    // mount() reads settings and geometry out of chrome.storage, so it takes
    // real milliseconds, and a second navigation lands inside that window. Both
    // halves have to be right: the overlay left behind is the one that call
    // built, not whatever the module variable points at by the time it resumes.
    {
      const t = boot('/alpha', { slowMount: true });
      await t.flush();
      eq(t.overlays.length, 1, 'nav: the first overlay is created');

      t.navigateNow('/bravo');
      await t.flush();
      eq(t.overlays.length, 2, 'nav: the second is created while the first is still mounting');

      // The overtaken mount finishes first, then the one that owns the page.
      t.releaseMount(0);
      await t.flush();
      t.releaseMount(1);
      await t.flush();

      const alive = t.overlays.filter((o) => !o.destroyed);
      eq(alive.length, 1, 'nav: an overtaken mount leaves exactly one overlay alive');
      eq(alive.length === 1 ? alive[0].channel : null, 'bravo',
        'nav: and it is the channel actually on screen, not the one that was overtaken');
      eq(t.overlays[0].destroyed, true, 'nav: the overtaken overlay is the one torn down');
    }

    // ── Three navigations stacked inside each other ──
    {
      const t = boot('/alpha', { slowMount: true });
      await t.flush();
      t.navigateNow('/bravo');
      await t.flush();
      t.navigateNow('/charlie');
      await t.flush();
      eq(t.overlays.length, 3, 'nav: one overlay per navigation');

      [0, 1, 2].forEach((i) => t.releaseMount(i));
      await t.flush();

      const alive = t.overlays.filter((o) => !o.destroyed);
      eq(alive.length, 1, 'nav: stacked mounts still settle on one overlay');
      eq(alive.length === 1 ? alive[0].channel : null, 'charlie', 'nav: the last one wins');
    }

    // ── Navigating to the same channel again is a no-op ──
    {
      const t = boot('/alpha');
      await t.flush();
      const before = t.ports.length;
      await t.navigateTo('/alpha');
      eq(t.ports.length, before, 'nav: re-entering the same channel does not reconnect');
      eq(t.overlays.length, 1, 'nav: nor rebuild the overlay');
    }

    // ── A settings change reaches an overlay that is already open ──
    //
    // Every save is written to both storage areas and is allowed to succeed on
    // only one of them, which is the whole reason both are written. A browser
    // that is signed out, has extension sync switched off, or has spent its
    // sync write quota stores the change locally — so an overlay that only
    // listened to sync went on showing the old settings until the page was
    // reloaded. Every tab in this browser reads the same local area.
    {
      const t = boot('/alpha');
      await t.flush();
      const o = t.overlays[0];

      await t.settingsSaved('sync', { savedAt: 1000, fontSize: 18 });
      eq(o.applied.length, 1, 'settings: a change synced from another device is applied');

      await t.settingsSaved('local', { savedAt: 2000, fontSize: 20 });
      eq(o.applied.length, 2, 'settings: a change that only reached local is applied too');

      // Both areas take the same save, so it arrives twice and must be acted
      // on once — not applied and toasted a second time.
      await t.settingsSaved('sync', { savedAt: 2000, fontSize: 20 });
      eq(o.applied.length, 2, 'settings: the same save landing in both areas is applied once');
      eq(o.toasts.length, 2, 'settings: and says so once');

      // A later save is a different one, whichever area reports it first.
      await t.settingsSaved('local', { savedAt: 3000, fontSize: 22 });
      eq(o.applied.length, 3, 'settings: the next save is applied');
    }
  })();
};

suites.moderation = function () {
  function build() {
    const calls = [];
    const auth = {
      twitch: { accessToken: 'TW', clientId: 'cid', userId: '100', login: 'modperson' },
      kick: { accessToken: 'KK', userId: '200', login: 'modperson' },
    };
    const sandbox = makeSandbox({
      chrome: {
        storage: {
          local: { get: async () => ({}), set: async () => {} },
          sync: { get: async () => ({}), set: async () => {} },
        },
      },
      fetch: async (url, init = {}) => {
        const u = String(url);
        calls.push({ url: u, method: init.method || 'GET', body: init.body, headers: init.headers });
        if (u.includes('/helix/users?login=')) {
          return { ok: true, json: async () => ({ data: [{ id: '999' }] }) };
        }
        if (/kick\.com\/api\/v\d\/channels\//.test(u)) {
          return { ok: true, json: async () => ({ id: 1, user_id: 888, slug: 'target', chatroom: { id: 2 } }) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    const FCM = load(sandbox, ...SHARED, 'src/background/discovery.js', 'src/background/moderation.js');
    // Stand in for the real token store.
    FCM.auth = { usable: async (p) => auth[p] };
    return { FCM, calls, auth };
  }

  return (async () => {
    // ── Twitch ──
    {
      const { FCM, calls } = build();
      const conn = { roomId: '4242' };

      const timeout = await FCM.moderate('twitch', 'timeout',
        { username: 'baduser', userId: '999', seconds: 600 }, conn, {});
      eq(timeout.ok, true, 'mod: twitch timeout succeeds');
      const call = calls[calls.length - 1];
      ok(call.url.includes('/moderation/bans'), 'mod: twitch timeout hits the bans endpoint');
      ok(call.url.includes('broadcaster_id=4242'), 'mod: the broadcaster is the joined channel');
      ok(call.url.includes('moderator_id=100'), 'mod: the moderator is the connected account');
      eq(JSON.parse(call.body).data, { user_id: '999', duration: 600 },
        'mod: duration in seconds is what makes it a timeout');

      calls.length = 0;
      await FCM.moderate('twitch', 'ban', { username: 'baduser', userId: '999' }, conn, {});
      eq(JSON.parse(calls[calls.length - 1].body).data, { user_id: '999' },
        'mod: a ban is the same call without a duration');

      calls.length = 0;
      await FCM.moderate('twitch', 'unban', { username: 'baduser', userId: '999' }, conn, {});
      eq(calls[calls.length - 1].method, 'DELETE', 'mod: unban is a DELETE');
      ok(calls[calls.length - 1].url.includes('user_id=999'), 'mod: unban names the user');

      calls.length = 0;
      await FCM.moderate('twitch', 'delete', { username: 'baduser', messageId: 'abc-1' }, conn, {});
      const del = calls[calls.length - 1];
      eq(del.method, 'DELETE', 'mod: delete is a DELETE');
      ok(del.url.includes('/moderation/chat'), 'mod: delete hits the chat endpoint');
      ok(del.url.includes('message_id=abc-1'), 'mod: delete names the message');

      // Without a message id there is nothing to delete, and no call is made.
      calls.length = 0;
      const noMsg = await FCM.moderate('twitch', 'delete', { username: 'x' }, conn, {});
      eq(noMsg.reason, 'no-message', 'mod: delete without an id is refused');
      eq(calls.length, 0, 'mod: and makes no request');

      // A username with no id still resolves before acting.
      calls.length = 0;
      await FCM.moderate('twitch', 'ban', { username: 'baduser' }, conn, {});
      ok(calls[0].url.includes('/helix/users?login=baduser'),
        'mod: an unknown user id is looked up first');
    }

    // ── Kick ──
    {
      const { FCM, calls } = build();
      const conn = { roomId: '77' };

      await FCM.moderate('kick', 'timeout', { username: 'baduser', userId: '888', seconds: 600 }, conn, {});
      const call = calls[calls.length - 1];
      ok(call.url.includes('/moderation/bans'), 'mod: kick timeout hits the bans endpoint');
      const body = JSON.parse(call.body);
      eq(body.broadcaster_user_id, 77, 'mod: kick names the broadcaster numerically');
      eq(body.user_id, 888, 'mod: kick names the target numerically');
      // Kick counts timeouts in minutes, not seconds — passing 600 straight
      // through would be a ten-hour timeout instead of ten minutes.
      eq(body.duration, 10, 'mod: kick durations are converted to whole minutes');

      calls.length = 0;
      await FCM.moderate('kick', 'timeout', { username: 'u', userId: '1', seconds: 30 }, conn, {});
      eq(JSON.parse(calls[calls.length - 1].body).duration, 1,
        'mod: a sub-minute timeout rounds up to one minute rather than to zero');

      calls.length = 0;
      await FCM.moderate('kick', 'unban', { username: 'u', userId: '1' }, conn, {});
      eq(calls[calls.length - 1].method, 'DELETE', 'mod: kick unban is a DELETE');
      eq(JSON.parse(calls[calls.length - 1].body).duration, undefined,
        'mod: an unban carries no duration');

      calls.length = 0;
      await FCM.moderate('kick', 'delete', { username: 'u', messageId: 'k-9' }, conn, {});
      ok(calls[calls.length - 1].url.endsWith('/chat/k-9'), 'mod: kick delete names the message');
      eq(calls[calls.length - 1].method, 'DELETE', 'mod: kick delete is a DELETE');

      calls.length = 0;
      await FCM.moderate('kick', 'ban', { username: 'target' }, conn, {});
      ok(calls[0].url.includes('/channels/target'), 'mod: kick resolves a username to its id');
      eq(JSON.parse(calls[calls.length - 1].body).user_id, 888, 'mod: and uses the resolved id');
    }

    // ── Guards ──
    {
      const { FCM } = build();
      eq((await FCM.moderate('twitch', 'ban', { username: 'x' }, { roomId: null }, {})).reason,
        'no-channel', 'mod: nothing happens without a joined channel');
      eq((await FCM.moderate('youtube', 'ban', {}, { roomId: '1' }, {})).reason,
        'unsupported', 'mod: an unknown platform is refused');
    }

    // An action nobody recognises is refused before anything is sent. Ban and
    // timeout share one endpoint on both platforms, told apart only by a
    // duration, so an unknown action used to fall through to a permanent ban.
    {
      const { FCM, calls } = build();
      eq(FCM.MODERATION_ACTIONS, ['delete', 'timeout', 'ban', 'unban', 'pin', 'unpin'],
        'mod: explicit moderation actions, including Twitch pins');
      for (const platform of ['twitch', 'kick']) {
        for (const action of [undefined, null, '', 'tmeout', 'BAN', 'purge', 'ban ', {}]) {
          calls.length = 0;
          const result = await FCM.moderate(platform, action,
            { username: 'baduser', userId: '999', seconds: 600, messageId: 'm-1' }, { roomId: '4242' }, {});
          eq(result.reason, 'unsupported-action',
            `mod: ${platform}: ${JSON.stringify(action)} is not an action, and is refused`);
          eq(calls.length, 0, `mod: ${platform}: ${JSON.stringify(action)} sends nothing at all — no ban`);
        }
      }
      eq(FCM.describeModeration('twitch', { ok: false, reason: 'unsupported-action' }),
        'Twitch: that is not a moderation action, so nothing was done',
        'mod: and the feed says nothing was done');
    }

    // ── Wording ──
    {
      const { FCM } = build();
      eq(FCM.describeModeration('twitch', { ok: true, action: 'timeout', target: 'bob', seconds: 600 }),
        'Twitch: timed bob out for 10m', 'mod: a timeout reads in minutes');
      eq(FCM.describeModeration('kick', { ok: true, action: 'timeout', target: 'bob', seconds: 3600 }),
        'Kick: timed bob out for 1h', 'mod: an hour reads as hours');
      eq(FCM.describeModeration('twitch', { ok: true, action: 'ban', target: 'bob' }),
        'Twitch: banned bob', 'mod: a ban says so plainly');
      eq(FCM.describeModeration('twitch', { ok: false, reason: 'refused', detail: 'nope' }),
        'Twitch: nope', 'mod: a refusal repeats what the platform said');
      eq(FCM.describeModeration('kick', { ok: false, reason: 'not-connected' }),
        'Kick: connect a Kick account to moderate', 'mod: a missing account is explained');
    }
  })();
};

// Several streams open at once is the normal case for anyone watching more
// than one person, so the worker has to keep every tab's sockets, channels and
// counterpart state strictly apart.
// Switching channels on the same site. The socket for the channel being left
// closes asynchronously, so its close handler runs *after* the replacement has
// been created — which is where a reconnect to the old channel used to be
// scheduled, and the two channels then traded places forever.
suites.channelswitch = function () {
  const { bootWorker, wait } = require('./background.js');

  // ── What the render module keeps between channels ──────────────────────────
  //
  // It is loaded once for the page and outlives every overlay built on it, so
  // anything it holds for a channel follows you to the next one unless it is
  // dropped. That is a leak over a long session, and before that it is wrong:
  // a word that is an emote in a channel you have left would render as that
  // emote here, where the real chat shows text.
  {
    const sandbox = makeSandbox({ document: stubDocument() });
    const FCM = load(sandbox, ...SHARED, 'src/content/render.js');
    FCM.setViewSettings(FCM.DEFAULT_SETTINGS);

    FCM.setEmotes('twitch', 'thirdparty', { AlphaOnly: { url: 'https://cdn/a.webp', source: '7TV' } });
    FCM.setBadges('twitch', {
      global: { moderator: { 1: { image_url_1x: 'https://badge/mod.png' } } },
      channel: { subscriber: { 12: { image_url_1x: 'https://badge/alpha12.png' } } },
    });
    FCM.rememberChatter('twitch', 'AlphaRegular');

    ok(FCM.findEmote('AlphaOnly'), 'switch: the channel\'s emote is loaded');
    ok(FCM.recentChatters().some((c) => c.name === 'AlphaRegular'),
      'switch: and someone who spoke there is remembered');
    const beforeVersion = FCM.view.emoteVersion;

    FCM.resetChannelView();

    ok(!FCM.findEmote('AlphaOnly'), 'switch: leaving drops the channel\'s emotes');
    eq(FCM.recentChatters().length, 0, 'switch: and everyone who spoke there');
    eq(Object.keys(FCM.view.badges.twitch.channel).length, 0,
      'switch: and the badges that belonged to it');
    ok(FCM.view.emoteVersion > beforeVersion,
      'switch: anything cached against the emotes is told to rebuild');
    // Global badges are the same everywhere and are re-sent on join anyway.
    ok(FCM.view.badges.twitch.global.moderator,
      'switch: global badges are not channel state and stay');
    // The settings are the viewer's, not the channel's.
    eq(FCM.view.settings.fontSize, FCM.DEFAULT_SETTINGS.fontSize,
      'switch: and neither are the settings');

    // A word that was an emote in the channel just left is plain text here.
    const after = FCM.renderMessageBody('twitch', 'AlphaOnly', {});
    missing(after.html, '<img', 'switch: so it renders as text, the way the real chat shows it');

    // ── Who gets forgotten when the list is full ──
    //
    // A busy channel has more names than the list holds, and the one to drop is
    // whoever was heard from longest ago — not whoever was seen first, which in
    // a channel you have sat in all evening is the regular still talking.
    FCM.resetChannelView();
    const regular = 'TheRegular';
    FCM.rememberChatter('twitch', regular);
    for (let i = 0; i < 150; i++) FCM.rememberChatter('twitch', `passerby${i}`);
    FCM.rememberChatter('twitch', regular);            // they say something else
    for (let i = 150; i < 260; i++) FCM.rememberChatter('twitch', `passerby${i}`);

    const names = FCM.recentChatters().map((c) => c.name);
    ok(names.includes(regular), 'switch: someone still talking survives a full list');
    ok(!names.includes('passerby0'), 'switch: and the quietest name is the one dropped');
    ok(names.length <= 200, 'switch: the list stays bounded');
  }

  return (async () => {
    // ── Twitch ──
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
        await wait(40);
        const first = w.socketFor('irc-ws');
        ok(first.sent.includes('JOIN #alpha'), 'switch: joined the first channel');

        // Navigate. The old socket's close is still in flight at this point.
        w.clear();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'bravo', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'bravo' });

        // Let every pending close and any backoff timer run.
        await wait(400);

        const ircs = w.socketsFor('irc-ws');
        const joined = ircs.flatMap((sock) => sock.sent.filter((line) => line.startsWith('JOIN ')));
        eq(joined.filter((j) => j === 'JOIN #alpha').length, 1,
          'switch: the old channel is joined once and never re-joined');
        eq(joined.filter((j) => j === 'JOIN #bravo').length, 1,
          'switch: the new channel is joined exactly once');

        const live = ircs.filter((sock) => !sock.closed);
        eq(live.length, 1, 'switch: exactly one socket is left open');
        ok(live[0].sent.includes('JOIN #bravo'), 'switch: and it is on the new channel');

        // Nothing should be telling the tab it dropped, or counting down to a
        // reconnect, for a channel it deliberately left.
        ok(!w.of('sys').some((m) => /reconnecting in/.test(m.text)),
          'switch: no reconnect is announced for the channel that was left');
        ok(!w.of('sys').some((m) => /Connected to Twitch: alpha/.test(m.text)),
          'switch: the old channel never reports connecting again');
      } finally { w.teardown(); }
    }

    // ── Kick, where the channel lookup is awaited and the window is wider ──
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'alpha', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'kick', channel: 'alpha' });
        await wait(80);
        const first = w.socketFor('pusher.com');
        first.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
        await wait(40);

        w.clear();
        w.send({ cmd: 'hello', site: 'kick', channel: 'bravo', hints: [] });
        await wait(40);
        w.send({ cmd: 'join', platform: 'kick', channel: 'bravo' });
        await wait(400);

        const live = w.socketsFor('pusher.com').filter((sock) => !sock.closed);
        eq(live.length, 1, 'switch: kick leaves exactly one socket open');
        ok(!w.of('sys').some((m) => /reconnecting in/.test(m.text)),
          'switch: kick announces no reconnect for the channel that was left');
      } finally { w.teardown(); }
    }

    // ── Hopping quickly through several channels ──
    {
      const w = bootWorker();
      try {
        w.connect();
        for (const name of ['alpha', 'bravo', 'charlie', 'delta']) {
          w.send({ cmd: 'hello', site: 'twitch', channel: name, hints: [] });
          w.send({ cmd: 'join', platform: 'twitch', channel: name });
          await wait(30);
        }
        await wait(500);

        const ircs = w.socketsFor('irc-ws');
        const live = ircs.filter((sock) => !sock.closed);
        eq(live.length, 1, 'switch: four hops leave one socket');
        ok(live[0].sent.includes('JOIN #delta'), 'switch: on the last channel');

        // Every earlier channel must have been joined exactly once.
        const joined = ircs.flatMap((s) => s.sent.filter((l) => l.startsWith('JOIN ')));
        ['alpha', 'bravo', 'charlie', 'delta'].forEach((name) => {
          eq(joined.filter((j) => j === `JOIN #${name}`).length, 1,
            `switch: ${name} is joined exactly once across the whole sequence`);
        });
      } finally { w.teardown(); }
    }

    // ── A genuine drop still reconnects, so the guard is not too broad ──
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
        await wait(40);
        w.clear();
        // The network dropping, rather than us closing it.
        w.socketFor('irc-ws').drop();
        await wait(40);
        ok(w.of('sys').some((m) => /reconnecting in/.test(m.text)),
          'switch: an unexpected drop still schedules a reconnect');
      } finally { w.teardown(); }
    }
  })();
};

// The real content script driving the real service worker, over a port that
// delivers asynchronously and storage that takes real milliseconds. Every other
// suite tests one side against a stub of the other, which is exactly where a
// bug living in the timing *between* them can hide — as one did.
suites.endtoend = function () {
  const { bootPair, wait } = require('./endtoend.js');

  return (async () => {
    // ── Opening a channel, then moving to another ──
    {
      const t = bootPair('/alpha');
      try {
        await wait(300);
        eq(t.joins(), ['JOIN #alpha'], 'e2e: the first channel is joined');
        eq(t.liveIrc().length, 1, 'e2e: on one socket');

        await t.navigateTo('/bravo');
        await wait(2000);

        eq(t.joins(), ['JOIN #alpha', 'JOIN #bravo'],
          'e2e: each channel is joined exactly once, in order');
        eq(t.liveIrc().length, 1, 'e2e: one socket is left open');
        ok(t.liveIrc()[0].sent.includes('JOIN #bravo'),
          'e2e: and it is on the channel now being watched');
        ok(!t.liveIrc()[0].sent.includes('JOIN #alpha'),
          'e2e: never back on the channel that was left');
      } finally { t.teardown(); }
    }

    // ── Reloading the page ──
    // The sockets live in the worker, so a reload does not disturb them and
    // nothing re-joins. The new page starts with an empty feed and an empty
    // emote picker, and only the worker can fill them.
    {
      const t = bootPair('/alpha');
      try {
        await wait(400);
        const irc = t.liveIrc()[0];
        irc.push('@room-id=99 :tmi.twitch.tv ROOMSTATE #alpha');
        irc.push(':justinfan!justinfan@tmi.twitch.tv 366 justinfan #alpha :End of /NAMES list');
        await wait(400);
        const first = t.overlays[t.overlays.length - 1];
        ok(first.badgeSets.length > 0, 'e2e: the first page is given its badges');

        const fresh = await t.reloadPage();
        await wait(600);

        ok(fresh !== first, 'e2e: a reload builds a new overlay');
        eq(t.joins(), ['JOIN #alpha'], 'e2e: and does not re-join the channel');
        eq(t.liveIrc().length, 1, 'e2e: the socket carries on through the reload');
        ok(fresh.statuses.some((s) => s.state === 'connected'),
          'e2e: the new page is told the chat is already connected');
        ok(fresh.badgeSets.length > 0,
          'e2e: and is given the badges it could not have kept');
      } finally { t.teardown(); }
    }

    // ── Clicking through before the first join has finished ──
    // This is the case that produced the reported loop: the join for the first
    // channel was still inside its storage reads when the second began.
    {
      const t = bootPair('/alpha');
      try {
        await wait(20);
        await t.navigateTo('/bravo');
        await wait(2500);

        eq(t.joins(), ['JOIN #bravo'],
          'e2e: interrupting a join mid-flight joins only the channel landed on');
        // A join overtaken inside its two storage reads may already have got as
        // far as opening a socket, depending on which side of ~24ms the
        // navigation lands. Demanding it never opened one made this flake about
        // once in ten runs; what actually matters is that an abandoned socket
        // is abandoned — closed, and never used to join anything.
        const abandoned = t.ircSockets().filter((sock) => sock.closed);
        ok(abandoned.every((sock) => !sock.sent.some((line) => line.startsWith('JOIN '))),
          'e2e: a join that was overtaken never joins anything');
        eq(t.liveIrc().length, 1, 'e2e: and exactly one socket is left open');

        // The churn the loop showed up as: connecting, dropping, connecting again.
        const statuses = t.portLog
          .filter((e) => e.dir === 'to-tab' && e.msg.type === 'status')
          .map((e) => e.msg.state);
        eq(statuses.filter((st) => st === 'disconnected').length, 0,
          'e2e: nothing ever reports disconnected, so there is no reconnect churn');
        ok(statuses.filter((st) => st === 'connecting').length <= 2,
          'e2e: and it does not keep re-announcing a connection attempt');
      } finally { t.teardown(); }
    }

    // ── Hopping through several channels quickly ──
    {
      const t = bootPair('/alpha');
      try {
        await wait(20);
        await t.navigateTo('/bravo');
        await t.navigateTo('/charlie');
        await t.navigateTo('/delta');
        await wait(2500);

        eq(t.liveIrc().length, 1, 'e2e: four quick hops leave one socket');
        ok(t.liveIrc()[0].sent.includes('JOIN #delta'), 'e2e: on the last channel');

        const joined = t.joins();
        ['alpha', 'bravo', 'charlie'].forEach((name) => {
          ok(!t.liveIrc()[0].sent.includes(`JOIN #${name}`),
            `e2e: the surviving socket is not on ${name}`);
        });
        eq(joined.filter((j) => j === 'JOIN #delta').length, 1,
          'e2e: the final channel is joined exactly once, not repeatedly');

        const disconnects = t.portLog
          .filter((e) => e.dir === 'to-tab' && e.msg.type === 'status' && e.msg.state === 'disconnected');
        eq(disconnects.length, 0, 'e2e: no drop is ever reported across the whole sequence');
      } finally { t.teardown(); }
    }

    // ── Going back to a channel already visited ──
    {
      const t = bootPair('/alpha');
      try {
        await wait(300);
        await t.navigateTo('/bravo');
        await wait(400);
        await t.navigateTo('/alpha');
        await wait(2000);

        eq(t.liveIrc().length, 1, 'e2e: returning to an earlier channel leaves one socket');
        const live = t.liveIrc()[0];
        ok(live.sent.includes('JOIN #alpha'), 'e2e: on the channel returned to');
        ok(!live.sent.includes('JOIN #bravo'), 'e2e: and not the one left behind');
      } finally { t.teardown(); }
    }
  })();
};

// Reloading the page. The sockets in the worker carry on, so nothing re-joins —
// and history, badges and emotes only ever happened on a join.
// Last visit's emote lists, kept so a channel you have been in before has its
// emotes on arrival rather than several round-trips later.
//
// The point of the cache is the gap at the start of a visit, and the point of
// these is that it can never become the final answer: the fetch still runs, and
// what it returns lands on top.
// The channel's own third-party emotes, which depend on an id that arrives
// whenever Twitch feels like sending it.
//
// 7TV, BTTV and FFZ all key a channel set by the platform’s numeric id, and on
// Twitch that id comes from ROOMSTATE, which is not ordered against the 366
// that says the join finished. When 366 came first the fetch went out with no
// id, got only the providers’ global sets, and nothing ever went back — which
// is why reloading the page sometimes fixed it and sometimes did not.
suites.emoterace = function () {
  const { bootWorker, wait } = require('./background.js');

  // Answers the channel-scoped provider calls only when they carry the id,
  // and counts them: the harness only records what its own default fetch does.
  const asked = [];
  const providers = async (url) => {
    const u = String(url);
    asked.push(u);
    if (u === 'https://7tv.io/v3/emote-sets/global') {
      return { ok: true, json: async () => ({ emotes: [
        { name: 'GlobalOnly', data: { host: { url: '//cdn/1', files: [{ name: '2x.webp' }] } } },
      ] }) };
    }
    if (u.includes('7tv.io/v3/users/twitch/99')) {
      return { ok: true, json: async () => ({ emote_set: { emotes: [
        { name: 'TheChannelEmote', data: { host: { url: '//cdn/2', files: [{ name: '2x.webp' }] } } },
      ] } }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const namesSent = (w) => w.of('emotes')
    .flatMap((m) => Object.keys(m.store || {}));

  return (async () => {
    // ── The join finishing before Twitch says which channel it is ──
    {
      const w = bootWorker({ fetchImpl: providers });
      try {
        let current;
        const loader = w.sandbox.FCM.emoteLoader;
        const native = loader.twitchNative;
        loader.twitchNative = options => { current = options.current; return native(options); };
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
        await wait(120);
        const irc = w.socketFor('irc-ws');
        // 366 first, with no ROOMSTATE yet: the order that used to lose them.
        irc.push(':justinfan!justinfan@tmi.twitch.tv 366 justinfan #alpha :End of /NAMES list');
        await wait(300);
        ok(namesSent(w).includes('GlobalOnly'),
          'emoterace: the providers’ global sets load without an id');
        ok(!namesSent(w).includes('TheChannelEmote'),
          'emoterace: the channel’s own set cannot be asked for yet');

        // ROOMSTATE arrives late, which is the case that was never retried.
        irc.push('@room-id=99 :tmi.twitch.tv ROOMSTATE #alpha');
        await wait(400);
        ok(namesSent(w).includes('TheChannelEmote'),
          'emoterace: and are fetched as soon as the id turns up');
        ok(current?.(), 'emoterace: the native loader receives this join’s session guard');
        w.send({ cmd: 'leave', platform: 'twitch' });
        eq(current?.(), false, 'emoterace: the loader guard expires when the channel is left');
      } finally { w.teardown(); }
    }

    // ── The other order still costs exactly one pass ──
    {
      asked.length = 0;
      const w = bootWorker({ fetchImpl: providers });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
        await wait(120);
        const irc = w.socketFor('irc-ws');
        irc.push('@room-id=99 :tmi.twitch.tv ROOMSTATE #alpha');
        irc.push(':justinfan!justinfan@tmi.twitch.tv 366 justinfan #alpha :End of /NAMES list');
        await wait(400);
        ok(namesSent(w).includes('TheChannelEmote'),
          'emoterace: an id that arrives first works the same way');
        const channelCalls = asked.filter((u) => u.includes('7tv.io/v3/users/twitch/99')).length;
        eq(channelCalls, 1, 'emoterace: and is not asked for twice');
      } finally { w.teardown(); }
    }
  })();
};

suites.emotecache = function () {
  const { bootWorker, wait } = require('./background.js');

  // A whole arrival: connect, announce the channel, join, and let Twitch
  // confirm the join — 366 is what actually starts the emote load.
  const visit = async (w, channel) => {
    w.connect();
    w.send({ cmd: 'hello', site: 'twitch', channel, hints: [] });
    await wait(60);
    w.send({ cmd: 'join', platform: 'twitch', channel });
    await wait(120);
    const irc = w.socketFor('irc-ws');
    irc.push(`@room-id=99 :tmi.twitch.tv ROOMSTATE #${channel}`);
    irc.push(`:justinfan!justinfan@tmi.twitch.tv 366 justinfan #${channel} :End of /NAMES list`);
    await wait(300);
  };

  return (async () => {
    // Serves the providers the join asks for; everything else 404s the way the
    // harness normally does, which is enough for a join to complete.
    const withEmotes = async (url) => {
      const u = String(url);
      if (u === 'https://7tv.io/v3/emote-sets/global') {
        return { ok: true, json: async () => ({ emotes: [
          { name: 'GlobalPog', data: { host: { url: '//cdn.7tv/1', files: [{ name: '2x.webp' }] } } },
        ] }) };
      }
      if (/7tv[.]io[/]v3[/]users[/]/.test(u)) {
        return { ok: true, json: async () => ({ emote_set: { emotes: [
          { name: 'ChannelPog', data: { host: { url: '//cdn.7tv/2', files: [{ name: '2x.webp' }] } } },
        ] } }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    // ── A first visit fetches, and remembers ──
    const first = bootWorker({ fetchImpl: withEmotes });
    let carried;
    try {
      await visit(first, 'alpha');
      const sent = first.of('emotes');
      ok(sent.length > 0, 'emotecache: the first visit loads emotes from the providers');
      carried = first.storage.local.fcm_emote_cache_v1;
      ok(carried, 'emotecache: and writes them down for next time');
      ok(Object.keys(carried).some((k) => k.startsWith('twitch:alpha:')),
        'emotecache: keyed by the platform and channel');
    } finally { first.teardown(); }

    // ── A second visit has them before anything is fetched ──
    // Every provider hangs, so nothing can arrive from the network at all and
    // anything the overlay is given must have come from the cache.
    const hangs = () => new Promise(() => {});
    const second = bootWorker({ fetchImpl: hangs });
    try {
      // Same machine, so it starts with what the first visit left behind.
      second.storage.local.fcm_emote_cache_v1 = carried;
      await visit(second, 'alpha');
      const sent = second.of('emotes');
      ok(sent.length > 0,
        'emotecache: a return visit has its emotes with every provider unreachable');
      const names = sent.flatMap((m) => Object.keys(m.store || {}));
      ok(names.length > 0, 'emotecache: and they are real entries, not an empty store');
      ok(second.of('sys').some((m) => /from last time/i.test(m.text || '')),
        'emotecache: and says where they came from rather than claiming a fresh load');
    } finally { second.teardown(); }

    // ── A different channel does not get another channel's emotes ──
    const third = bootWorker({ fetchImpl: hangs });
    try {
      third.storage.local.fcm_emote_cache_v1 = carried;
      await visit(third, 'bravo');
      ok(!third.of('sys').some((m) => /from last time/i.test(m.text || '')),
        'emotecache: a channel never visited has nothing cached to offer');
    } finally { third.teardown(); }

    // ── Old enough and it is not offered ──
    const stale = bootWorker({ fetchImpl: hangs });
    try {
      const aged = JSON.parse(JSON.stringify(carried));
      Object.keys(aged).forEach((k) => { aged[k].at = Date.now() - (400 * 24 * 60 * 60 * 1000); });
      stale.storage.local.fcm_emote_cache_v1 = aged;
      await visit(stale, 'alpha');
      ok(!stale.of('sys').some((m) => /from last time/i.test(m.text || '')),
        'emotecache: a list old enough to distrust is not used');
    } finally { stale.teardown(); }
  })();
};

suites.reload = function () {
  const { bootWorker, wait } = require('./background.js');

  return (async () => {
    // ── Twitch ──
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
        await wait(120);
        const irc = w.socketFor('irc-ws');
        ok(irc.sent.includes('JOIN #alpha'), 'reload: joined to begin with');
        // 366 is Twitch saying the join completed, which is what triggers the
        // first load of history, badges and emotes.
        irc.push('@room-id=99 :tmi.twitch.tv ROOMSTATE #alpha');
        irc.push(':justinfan!justinfan@tmi.twitch.tv 366 justinfan #alpha :End of /NAMES list');
        await wait(250);
        ok(w.of('badges').length > 0, 'reload: the first load sends the page its badges');
        const wanted = /7tv|betterttv|frankerfacez|recent-messages/i;
        ok(w.fetchCalls.some((c) => wanted.test(c.url)),
          'reload: and goes looking for history and emotes');

        // The page reloads: a new port, the same channel, the socket untouched.
        const before = w.fetchCalls.length;
        w.clear();
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(300);

        const live = w.socketsFor('irc-ws').filter((sock) => !sock.closed);
        eq(live.length, 1, 'reload: the socket is not dropped and reopened');
        eq(live[0].sent.filter((l) => l === 'JOIN #alpha').length, 1,
          'reload: and the channel is not joined a second time');

        // What the fresh page could not have kept, and could not ask for itself:
        // nothing re-joins, so only the worker can start this again.
        ok(w.of('badges').length > 0, 'reload: badges are sent again');
        ok(w.fetchCalls.slice(before).some((c) => wanted.test(c.url)),
          'reload: history and emotes are fetched again for the new page');
        ok(w.of('ready').length > 0, 'reload: and the page is told what is connected');
      } finally { w.teardown(); }
    }

    // ── Kick, where replaying history needs an id learnt at join time ──
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'alpha', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'kick', channel: 'alpha' });
        await wait(150);
        const pusher = w.socketFor('pusher.com');
        pusher.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
        await wait(300);
        pusher.push(JSON.stringify({ event: 'pusher_internal:subscription_succeeded', channel: 'chatrooms.1.v2', data: '{}' }));
        await wait(300);
        const firstEmotes = w.of('emotes').length + w.of('needKickEmotes').length;
        ok(firstEmotes > 0, 'reload: kick asks for its emotes on the first join');

        w.clear();
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'alpha', hints: [] });
        await wait(300);

        const live = w.socketsFor('pusher.com').filter((sock) => !sock.closed);
        eq(live.length, 1, 'reload: kick keeps its one socket');
        ok(w.of('emotes').length + w.of('needKickEmotes').length > 0,
          'reload: and asks for its emotes again for the new page');
      } finally { w.teardown(); }
    }

    // ── Moving to a different channel still tears down, as it always did ──
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(60);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
        await wait(120);
        w.clear();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'bravo', hints: [] });
        await wait(200);
        const live = w.socketsFor('irc-ws').filter((sock) => !sock.closed);
        ok(live.length <= 1, 'reload: a real channel change still leaves one socket');
        ok(!live.length || !live[0].sent.includes('JOIN #alpha'),
          'reload: and it is not the channel that was left');
      } finally { w.teardown(); }
    }
  })();
};

// Typing in a channel name to merge two that are not called the same thing.
// Driven through the real worker, over the port, the way the overlay does it.
// Moving to another channel on the same site.
//
// Reported from Kick: arriving at one streamer while still being offered the
// last one’s Twitch chat, with their name in the header. The address changes
// before a single-page app has drawn the page it names, so the links scraped
// at that moment belong to the channel just left — and the wrong pairing they
// produced was then written down and won for six hours against the page that
// disagreed with it.
suites.counterpartswitch = function () {
  const { bootWorker, wait } = require('./background.js');

  // What the code currently stamps on a page-link pairing, read off the code
  // rather than written down here: the number goes up every time page links
  // turn out to have been read off the wrong thing, and a fixture meant to be
  // current should not silently become a fixture meant to be stale.
  const CURRENT_LINK_VERSION = (() => {
    const D = load(makeSandbox(), ...SHARED, 'src/background/discovery.js');
    for (let v = 1; v <= 50; v++) {
      if (D.links.trustworthy({ match: 'page-link', v })) return v;
    }
    throw new Error('no page-link record version is trusted');
  })();

  const known = new Set(['cashmeow', 'irongoddess']);
  const boot = (storage) => {
    const w = bootWorker({
      fetchImpl: async (url, init) => {
        const u = String(url);
        const m = /kick[.]com[/]api[/]v[0-9][/]channels[/]([^/?]+)$/.exec(u);
        if (m) {
          return { ok: true, json: async () => ({
            id: 9, user_id: 77, slug: m[1], chatroom: { id: 55 },
            livestream: { session_title: 'live', viewer_count: 3, categories: [] },
            user: { username: m[1], profile_pic: '' },
          }) };
        }
        if (u.includes('gql.twitch.tv')) {
          const asked = JSON.stringify(JSON.parse((init && init.body) || '{}'));
          const who = [...known].find((n) => asked.includes(n));
          if (!who) return { ok: true, json: async () => ({ data: { user: null } }) };
          return { ok: true, json: async () => ({ data: { user: {
            id: '1', login: who, displayName: who, profileImageURL: '', stream: { id: 's' },
          } } }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });
    if (storage) w.storage.local.fcm_channel_links_v1 = storage;
    return w;
  };
  const seen = (w) => {
    const all = w.of('counterpart');
    const last = all[all.length - 1];
    return last && last.counterpart ? last.counterpart.channel : null;
  };

  return (async () => {
    // ── Arriving at a new channel is not offered the last one ──
    {
      const w = boot();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'cashmeow', hints: [] });
        await wait(150);
        w.send({ cmd: 'hints', hints: ['https://twitch.tv/cashmeow'] });
        await wait(300);
        eq(seen(w), 'cashmeow', 'switch: the first channel finds its own counterpart');

        // The move. No hints travel with it, because the page has not caught up.
        w.clear();
        w.send({ cmd: 'hello', site: 'kick', channel: 'irongoddess', hints: [] });
        await wait(400);
        ok(seen(w) !== 'cashmeow',
          'switch: the channel just left is not offered as the new one’s counterpart');

        // And once the page exists, its own links are used.
        w.send({ cmd: 'hints', hints: ['https://twitch.tv/irongoddess'] });
        await wait(400);
        eq(seen(w), 'irongoddess', 'switch: the new page’s own link is what answers');
      } finally { w.teardown(); }
    }

    // ── A page still running the previous version cannot cause it ──
    //
    // Reloading an extension restarts the worker and leaves the old content
    // script running in every tab already open, until each one is reloaded.
    // On a single-page app, clicking between channels never reloads the
    // document, so that can go on for a long time — and the old page half
    // still sends the links it read at the wrong moment.
    //
    // The worker is the half that can be sure it is current, so it discards
    // them rather than trusting the page to have stopped sending them.
    {
      const w = boot();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'cashmeow', hints: [] });
        await wait(300);
        // An old content script announcing the new channel, carrying the
        // links it scraped off the one being left.
        w.clear();
        w.send({ cmd: 'hello', site: 'kick', channel: 'irongoddess',
          hints: ['https://twitch.tv/cashmeow'] });
        await wait(500);
        eq(seen(w), 'irongoddess',
          'switch: links sent with the announcement are ignored, whatever the page sends');
        const links = w.storage.local.fcm_channel_links_v1;
        eq(links['kick:irongoddess'].channel, 'irongoddess',
          'switch: so a stale page cannot write a wrong pairing down either');
      } finally { w.teardown(); }
    }

    // ── A pairing written down by the old fault is not used at all ──
    //
    // Anyone who hit this has kick:irongoddess -> cashmeow in storage, and
    // neither Kick page links to Twitch, so nothing would ever arrive to argue
    // with it. Worse, using it rewrote its own timestamp, so the six hours it
    // was supposed to live never elapsed and the wrong answer was permanent.
    //
    // A page-link pairing from before the fix cannot be told from a good one,
    // so it is re-derived rather than carried forward.
    {
      const w = boot({
        'kick:irongoddess': { channel: 'cashmeow', match: 'page-link', at: Date.now() },
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'irongoddess', hints: [] });
        await wait(500);
        eq(seen(w), 'irongoddess',
          'switch: a pairing from before the fix is not believed, with no page link needed');
        const links = w.storage.local.fcm_channel_links_v1;
        eq(links['kick:irongoddess'].channel, 'irongoddess',
          'switch: and what replaces it is written down');
      } finally { w.teardown(); }
    }

    // ── A page link recorded by the current version is still believed ──
    //
    // The whole point of page links is the streamer whose names differ. Throwing
    // the good ones out with the bad would trade one wrong merge for another.
    //
    // Stamped with whatever the code considers current rather than a number
    // written in here, so that raising it means re-examining the fixtures that
    // are meant to be stale instead of quietly invalidating this one too.
    {
      const w = boot({
        'kick:irongoddess': { channel: 'cashmeow', match: 'page-link', at: Date.now(),
          v: CURRENT_LINK_VERSION },
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'irongoddess', hints: [] });
        await wait(500);
        eq(seen(w), 'cashmeow',
          'switch: a page link found since the fix still outranks the same-name guess');
      } finally { w.teardown(); }
    }

    // ── Using a remembered pairing does not renew it ──
    {
      const old = Date.now() - (60 * 60 * 1000);
      const w = boot({
        'kick:irongoddess': { channel: 'irongoddess', match: 'same-name', at: old, v: 2 },
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'irongoddess', hints: [] });
        await wait(500);
        const links = w.storage.local.fcm_channel_links_v1;
        eq(links['kick:irongoddess'].at, old,
          'switch: an unchanged answer keeps the age it was found at, so it can expire');
      } finally { w.teardown(); }
    }

    // ── A mapping set by hand is not overruled by a page link ──
    {
      const w = boot({
        'kick:irongoddess': { channel: 'cashmeow', manual: true, match: 'manual', at: Date.now() },
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'irongoddess', hints: [] });
        await wait(300);
        w.send({ cmd: 'hints', hints: ['https://twitch.tv/irongoddess'] });
        await wait(400);
        eq(seen(w), 'cashmeow', 'switch: what the viewer set by hand still wins');
      } finally { w.teardown(); }
    }
  })();
};

suites.linking = function () {
  const { bootWorker, wait } = require('./background.js');

  // Asked for "the Kick channel", people paste the address of it. Every shape
  // below is one somebody could reasonably hand over, and they all mean the
  // same channel.
  {
    const FCM = load(makeSandbox(), 'src/shared/namespace.js', 'src/shared/constants.js', 'src/shared/util.js');
    [
      ['chefsteve', 'chefsteve'],
      ['ChefSteve', 'chefsteve'],
      ['@chefsteve', 'chefsteve'],
      ['  chefsteve  ', 'chefsteve'],
      ['https://kick.com/chefsteve', 'chefsteve'],
      ['https://kick.com/chefsteve/', 'chefsteve'],
      ['https://kick.com/chefsteve?si=abc', 'chefsteve'],
      ['https://kick.com/chefsteve#chat', 'chefsteve'],
      ['kick.com/chefsteve', 'chefsteve'],
      ['https://www.twitch.tv/chefsteve330', 'chefsteve330'],
      ['twitch.tv/chefsteve330', 'chefsteve330'],
      // A link to something on the channel still names the channel.
      ['https://www.twitch.tv/chefsteve330/videos', 'chefsteve330'],
      // Nothing usable is nothing, not a channel called "kick.com".
      ['https://kick.com/', ''],
      ['', ''],
      ['   ', ''],
    ].forEach(([input, expected]) => {
      eq(FCM.channelFromInput(input), expected, `linking: "${input}" reads as "${expected}"`);
    });
  }

  return (async () => {
    const w = bootWorker();
    try {
      w.connect();
      // Watching a Twitch channel whose Kick name is different.
      w.send({ cmd: 'hello', site: 'twitch', channel: 'chefsteve330', hints: [] });
      await wait(250);

      w.clear();
      w.send({ cmd: 'setLink', target: 'chefsteve' });
      await wait(400);

      const links = w.storage.local[FCM_LINKS_KEY] || {};
      eq((links['twitch:chefsteve330'] || {}).channel, 'chefsteve',
        'linking: the name typed in is saved against the channel being watched');
      eq((links['kick:chefsteve'] || {}).channel, 'chefsteve330',
        'linking: and the same pair is saved from the Kick side');

      const told = w.of('counterpart');
      ok(told.length > 0, 'linking: the page is told straight away, without a reload');

      // Correcting a link while merged with the channel it used to name.
      {
        const c = bootWorker();
        try {
          c.connect();
          c.send({ cmd: 'hello', site: 'twitch', channel: 'chefsteve330', hints: [] });
          await wait(200);
          // Merged with the channel the same-name guess found.
          c.send({ cmd: 'join', platform: 'kick', channel: 'wrongsteve' });
          await wait(300);
          ok(c.socketsFor('pusher.com').some((sock) => !sock.closed),
            'linking: connected to the channel that was guessed');

          c.clear();
          c.send({ cmd: 'setLink', target: 'chefsteve' });
          await wait(500);

          const idle = c.of('status').filter((m) => m.platform === 'kick' && m.state === 'idle');
          ok(idle.length > 0, 'linking: correcting the link leaves the chat it used to name');
          ok(c.of('sys').some((m) => /Left Kick/.test(m.text || '')),
            'linking: and says so rather than doing it quietly');
        } finally { c.teardown(); }
      }

      // Linking to the channel already merged leaves it alone.
      {
        const c = bootWorker();
        try {
          c.connect();
          c.send({ cmd: 'hello', site: 'twitch', channel: 'chefsteve330', hints: [] });
          await wait(200);
          c.send({ cmd: 'join', platform: 'kick', channel: 'chefsteve' });
          await wait(300);
          c.clear();
          c.send({ cmd: 'setLink', target: 'chefsteve' });
          await wait(500);
          const idle = c.of('status').filter((m) => m.platform === 'kick' && m.state === 'idle');
          eq(idle.length, 0, 'linking: confirming the channel already merged does not drop it');
        } finally { c.teardown(); }
      }

      // Undoing it from the other side takes both halves.
      w.clear();
      w.send({ cmd: 'hello', site: 'kick', channel: 'chefsteve', hints: [] });
      await wait(250);
      w.send({ cmd: 'clearLink' });
      await wait(400);
      const after = w.storage.local[FCM_LINKS_KEY] || {};
      // Reset means "go back to guessing", so an automatic entry landing here
      // again straight afterwards is the point. What must not survive is the
      // mapping that was typed in.
      ok(!(after['kick:chefsteve'] || {}).manual,
        'linking: reset drops the mapping that was typed in');
      ok(!after['twitch:chefsteve330'], 'linking: and the half pointing back at it');
    } finally { w.teardown(); }
  })();
};

suites.multitab = function () {
  const { bootWorker, wait } = require('./background.js');

  return (async () => {
    const w = bootWorker();
    try {
      const a = w.makeTab(1).connect();
      const b = w.makeTab(2).connect();
      const c = w.makeTab(3).connect();

      a.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
      b.send({ cmd: 'hello', site: 'twitch', channel: 'bravo', hints: [] });
      c.send({ cmd: 'hello', site: 'kick', channel: 'charlie', hints: [] });
      await wait(80);

      eq(a.last('ready').channel, 'alpha', 'multitab: tab 1 adopted its own channel');
      eq(b.last('ready').channel, 'bravo', 'multitab: tab 2 adopted its own channel');
      eq(c.last('ready').channel, 'charlie', 'multitab: tab 3 adopted its own channel');
      eq(c.last('ready').site, 'kick', 'multitab: a Kick tab and a Twitch tab coexist');

      // Each tab only ever hears about its own channel.
      ok(a.of('ready').every((m) => m.channel === 'alpha'), 'multitab: tab 1 hears only alpha');
      ok(b.of('ready').every((m) => m.channel === 'bravo'), 'multitab: tab 2 hears only bravo');

      // ── each tab gets its own socket ──
      a.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
      b.send({ cmd: 'join', platform: 'twitch', channel: 'bravo' });
      await wait(60);
      const ircs = w.socketsFor('irc-ws');
      eq(ircs.length, 2, 'multitab: two tabs mean two independent IRC sockets');
      ok(ircs[0].sent.includes('JOIN #alpha'), 'multitab: the first socket joined alpha');
      ok(ircs[1].sent.includes('JOIN #bravo'), 'multitab: the second socket joined bravo');

      // ── a message on one socket reaches only that tab ──
      a.clear(); b.clear();
      ircs[0].push('@display-name=AlphaViewer;id=a1 :x!x@x.tmi.twitch.tv PRIVMSG #alpha :hi from alpha\r\n');
      ircs[1].push('@display-name=BravoViewer;id=b1 :y!y@y.tmi.twitch.tv PRIVMSG #bravo :hi from bravo\r\n');
      await wait(20);

      eq(a.of('chat').length, 1, 'multitab: tab 1 received exactly one message');
      eq(b.of('chat').length, 1, 'multitab: tab 2 received exactly one message');
      eq(a.last('chat').msg.author, 'AlphaViewer', 'multitab: and it was its own');
      eq(b.last('chat').msg.author, 'BravoViewer', 'multitab: and it was its own');
      ok(!a.inbox.some((m) => JSON.stringify(m).includes('bravo')),
        'multitab: nothing from the other tab leaked into tab 1');
      ok(!b.inbox.some((m) => JSON.stringify(m).includes('alpha')),
        'multitab: nothing from the other tab leaked into tab 2');

      // ── two tabs on the same channel each keep their own connection ──
      const d = w.makeTab(4).connect();
      d.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
      await wait(60);
      d.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
      await wait(60);
      eq(w.socketsFor('irc-ws').length, 3,
        'multitab: the same channel in two tabs does not share one socket');

      a.clear(); d.clear();
      const alphaSockets = w.socketsFor('irc-ws').filter((s) => s.sent.includes('JOIN #alpha'));
      eq(alphaSockets.length, 2, 'multitab: both alpha tabs joined independently');

      // ── closing one tab leaves the others untouched ──
      a.clear(); b.clear(); d.clear();
      w.listeners.tabRemoved(1);
      await wait(30);
      ok(alphaSockets[0].closed, 'multitab: the closed tab dropped its socket');
      ok(!ircs[1].closed, 'multitab: the other tab kept its socket');

      b.clear();
      ircs[1].push('@display-name=StillHere;id=b2 :y!y@y.tmi.twitch.tv PRIVMSG #bravo :still going\r\n');
      await wait(20);
      eq(b.last('chat').msg.author, 'StillHere', 'multitab: the surviving tab still receives chat');

      // The tab that is gone hears nothing more.
      eq(a.of('chat').length, 0, 'multitab: the closed tab receives nothing');

      // ── the popup asks per tab, and gets that tab's answer ──
      let snapA; let snapB;
      w.listeners.message({ cmd: 'status', tabId: 1 }, {}, (r) => { snapA = r; });
      w.listeners.message({ cmd: 'status', tabId: 2 }, {}, (r) => { snapB = r; });
      eq(snapA, null, 'multitab: the closed tab has no session');
      eq(snapB.channel, 'bravo', 'multitab: the open tab reports its own channel');

      // ── a port dropping and coming back does not orphan the others ──
      b.disconnect();
      await wait(30);
      const stillOpen = w.socketsFor('irc-ws').filter((s) => !s.closed).length;
      ok(stillOpen >= 1, 'multitab: a dropped port keeps its sockets during the grace period');
      // Reconnecting within the grace period keeps the session alive.
      b.connect();
      b.send({ cmd: 'hello', site: 'twitch', channel: 'bravo', hints: [] });
      await wait(60);
      eq(b.last('ready').connections.twitch.channel, 'bravo',
        'multitab: a reconnecting tab is handed its session back');
    } finally {
      w.teardown();
    }
  })();
};

suites.background = function () {
  const { bootWorker, wait } = require('./background.js');

  return (async () => {
    const w = bootWorker();
    try {
      w.connect();

      // ── hello: the worker adopts the channel and answers with its state ──
      w.send({ cmd: 'hello', site: 'twitch', channel: 'SomeChannel', hints: [] });
      await wait(60);
      const ready = w.last('ready');
      ok(ready, 'bg: hello is answered with ready');
      eq(ready.channel, 'somechannel', 'bg: the channel is normalised');
      eq(ready.connections.twitch.channel, null, 'bg: nothing is joined yet');

      // The counterpart lookup runs on adoption.
      const cp = w.last('counterpart');
      ok(cp, 'bg: the counterpart is resolved on hello');
      eq(cp.counterpart.platform, 'kick', 'bg: the counterpart is the other platform');
      eq(cp.counterpart.live, true, 'bg: its live state is reported');

      // ── join twitch: the IRC handshake goes out in the right order ──
      w.clear();
      w.send({ cmd: 'join', platform: 'twitch', channel: 'somechannel' });
      await wait(30);
      const irc = w.socketFor('irc-ws.chat.twitch.tv');
      ok(irc, 'bg: a Twitch IRC socket is opened');
      ok(irc.sent[0].startsWith('CAP REQ'),
        'bg: capabilities are requested before anything else, or messages arrive untagged');
      ok(/^PASS oauth:justinfan\d+$/.test(irc.sent[1]), 'bg: anonymous PASS');
      ok(/^NICK justinfan\d+$/.test(irc.sent[2]), 'bg: anonymous NICK matching the PASS');
      eq(irc.sent[3], 'JOIN #somechannel', 'bg: joins the requested channel');

      // ── a PING must be answered or Twitch drops the connection ──
      irc.push('PING :tmi.twitch.tv\r\n');
      ok(irc.sent.includes('PONG :tmi.twitch.tv'), 'bg: server PING is answered with PONG');

      // ── a real tagged message becomes a normalised chat row ──
      irc.push('@badges=moderator/1;color=#FF0000;display-name=ModPerson;emotes=25:0-4;'
        + 'id=msg-1;room-id=4242;tmi-sent-ts=1700000000000;user-id=9 '
        + ':modperson!modperson@modperson.tmi.twitch.tv PRIVMSG #somechannel :Kappa hello\r\n');
      const chat = w.last('chat');
      ok(chat, 'bg: a PRIVMSG becomes a chat message');
      eq(chat.msg.author, 'ModPerson', 'bg: display name is used');
      eq(chat.msg.platform, 'twitch', 'bg: tagged with its platform');
      eq(chat.msg.badgeClass, 'mod', 'bg: role derived from badges');
      eq(chat.msg.color, '#FF0000', 'bg: the name colour survives');
      eq(chat.msg.messageId, 'msg-1', 'bg: message id kept for dedupe and deletion');
      eq(chat.msg.emoteMap[0].id, '25', 'bg: emote positions parsed');
      eq(chat.msg.timestamp, 1700000000000, 'bg: the original send time is kept');

      // ── `/me` arrives as a PRIVMSG wearing a CTCP wrapper ──
      w.clear();
      const SOH = '\u0001';
      irc.push('@display-name=Waver;emotes=25:6-10;id=msg-me '
        + `:waver!waver@waver.tmi.twitch.tv PRIVMSG #somechannel :${SOH}ACTION waves Kappa${SOH}\r\n`);
      const me = w.last('chat');
      eq(me.msg.text, 'waves Kappa', 'bg: the action wrapper is taken off the message');
      eq(me.msg.action, true, 'bg: and the row is told it is an action');
      // The positions in the tags are counted from the unwrapped text, so this
      // is the assertion that would fail if the wrapper came off any later.
      eq(me.msg.text.slice(6, 11), 'Kappa', 'bg: the emote range still lands on the emote');

      // ── a threaded reply carries the message it is answering ──
      w.clear();
      irc.push('@display-name=Answerer;id=msg-2;reply-parent-display-name=Asker;'
        + 'reply-parent-user-login=asker;reply-parent-msg-id=msg-1;'
        + 'reply-parent-msg-body=what\\sgame\\sis\\sthis '
        + ':answerer!answerer@answerer.tmi.twitch.tv PRIVMSG #somechannel :Elden Ring\r\n');
      const answered = w.last('chat');
      eq(answered.msg.reply, {
        name: 'Asker', login: 'asker', text: 'what game is this', messageId: 'msg-1',
      }, 'bg: a reply carries the original through to the feed');
      eq(me.msg.reply, null, 'bg: an ordinary message answers nothing');

      // ── somebody's first ever message in the channel, on Twitch's say-so ──
      w.clear();
      irc.push('@display-name=NewHere;first-msg=1;id=msg-3 '
        + ':newhere!newhere@newhere.tmi.twitch.tv PRIVMSG #somechannel :hello\r\n');
      eq(w.last('chat').msg.firstMessage, true, 'bg: a first message is flagged from the tag');
      eq(answered.msg.firstMessage, false, 'bg: and nothing else is');

      // ── a resub keeps our summary and the viewer's own message apart ──
      w.clear();
      irc.push('@msg-id=resub;display-name=Fan;msg-param-cumulative-months=24;emotes=25:7-11 '
        + ':tmi.twitch.tv USERNOTICE #somechannel :thanks Kappa\r\n');
      const resubEvent = w.last('event');
      eq(resubEvent.text, 'Fan resubscribed (24 months).',
        'bg: the summary is ours and carries none of their text');
      eq(resubEvent.meta.body, 'thanks Kappa', 'bg: what they said comes through separately');
      eq(resubEvent.meta.emoteMap[7].id, '25',
        'bg: with the emote positions that belong to it, so it can be drawn with emotes');

      // Messages for a channel are not filtered by room, but ROOMSTATE gives us
      // the broadcaster id every third-party emote provider is keyed by.
      irc.push('@room-id=4242 :tmi.twitch.tv ROOMSTATE #somechannel\r\n');

      // ── moderation events dim the right rows ──
      irc.push('@ban-duration=60 :tmi.twitch.tv CLEARCHAT #somechannel :baduser\r\n');
      eq(w.last('deleteUser').username, 'baduser', 'bg: a timeout marks that user deleted');
      ok(w.of('event').some((e) => /timed out for 60s/.test(e.text)), 'bg: the timeout is announced');

      irc.push('@target-msg-id=msg-1 :tmi.twitch.tv CLEARMSG #somechannel :hello\r\n');
      eq(w.last('deleteMsg').messageId, 'msg-1', 'bg: a single deleted message is marked');

      irc.push(':tmi.twitch.tv CLEARCHAT #somechannel\r\n');
      ok(w.of('event').some((e) => /cleared by a moderator/.test(e.text)), 'bg: a full clear is announced');

      // ── end of NAMES marks the join complete ──
      w.clear();
      irc.push(':tmi.twitch.tv 366 justinfan1 #somechannel :End of /NAMES list\r\n');
      await wait(60);
      ok(w.of('status').some((s) => s.state === 'connected'), 'bg: the join is reported as connected');
      ok(w.of('sys').some((s) => /Connected to Twitch/.test(s.text)), 'bg: and said so in the feed');

      // ── join kick from a twitch tab: cross-origin, which is why it lives here ──
      w.clear();
      w.send({ cmd: 'join', platform: 'kick', channel: 'somechannel' });
      await wait(80);
      const pusher = w.socketFor('ws-us2.pusher.com');
      ok(pusher, 'bg: a Kick Pusher socket is opened from a Twitch tab');

      pusher.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
      await wait(40);
      const subs = pusher.sent.map((s) => JSON.parse(s)).filter((m) => m.event === 'pusher:subscribe');
      eq(subs.length, 2, 'bg: subscribes to both the chatroom and the channel');
      eq(subs[0].data.channel, 'chatrooms.55.v2', 'bg: chatroom subscription uses the chatroom id');
      eq(subs[1].data.channel, 'channel.9', 'bg: channel subscription uses the channel id');

      // Pusher pings must be ponged or the socket is dropped as idle.
      pusher.push(JSON.stringify({ event: 'pusher:ping', data: '{}' }));
      ok(pusher.sent.some((s) => JSON.parse(s).event === 'pusher:pong'), 'bg: Pusher ping is ponged');

      w.clear();
      pusher.push(JSON.stringify({
        event: 'App\\Events\\ChatMessageEvent',
        data: JSON.stringify({
          id: 'k-1', content: 'hi [emote:42:kekw]', created_at: '2026-01-01T00:00:00Z',
          sender: { id: 7, username: 'KickPerson', identity: { color: '#00FF00', badges: [{ type: 'vip' }] } },
          emotes: [{ id: 42, name: 'kekw' }],
        }),
      }));
      const kmsg = w.last('chat');
      eq(kmsg.msg.platform, 'kick', 'bg: kick messages are tagged kick');
      eq(kmsg.msg.author, 'KickPerson', 'bg: kick sender name');
      eq(kmsg.msg.badgeClass, 'vip', 'bg: kick role derived from badges');
      eq(kmsg.msg.messageId, 'k-1', 'bg: kick message id');
      const learned = w.last('emotes');
      eq(learned.store.kekw.url, 'https://files.kick.com/emotes/42/fullsize',
        'bg: emotes seen in a live message are learned');
      // And marked as a guess. A message says nothing about which set an emote
      // came from, so the label on one is only the likeliest answer — and for a
      // collectible posted before the list loaded it is the wrong one, which is
      // what lets the real list correct it.
      eq(learned.store.kekw.learned, true, 'bg: and marked as the guess they are');

      // The same, for the emotes that arrive only as tokens in the text. That is
      // how most of them arrive, so an unmarked one here would leave most
      // collectibles filed under the channel for the rest of the visit.
      w.clear();
      pusher.push(JSON.stringify({
        event: 'App\\Events\\ChatMessageEvent',
        data: JSON.stringify({
          id: 'k-2', content: 'nice [emote:5747848:collectibles4HEad]',
          created_at: '2026-01-01T00:00:01Z',
          sender: { id: 8, username: 'Someone', identity: { color: '#00FF00', badges: [] } },
        }),
      }));
      const fromText = w.last('emotes');
      eq(fromText.store.collectibles4HEad.learned, true,
        'bg: an emote read out of the message text is a guess too');

      // Housekeeping events are dropped rather than spamming the feed.
      w.clear();
      pusher.push(JSON.stringify({ event: 'App\\Events\\LivestreamUpdated', data: '{}' }));
      eq(w.of('event').length, 0, 'bg: housekeeping events produce no row');

      // ── both platforms are live in one session ──
      w.clear();
      w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
      await wait(40);
      const state = w.last('ready');
      eq(state.connections.twitch.channel, 'somechannel', 'bg: twitch stays joined across a re-hello');
      eq(state.connections.kick.channel, 'somechannel', 'bg: kick stays joined across a re-hello');

      // ── leaving drops the socket and reports idle ──
      w.clear();
      w.send({ cmd: 'leave', platform: 'kick' });
      await wait(30);
      ok(pusher.closed, 'bg: leaving closes the socket');
      eq(w.last('status').state, 'idle', 'bg: leaving reports idle');

      // ── an unexpected drop schedules a reconnect; a deliberate one does not ──
      w.clear();
      irc.drop();
      await wait(30);
      ok(w.of('sys').some((s) => /reconnecting in/.test(s.text)),
        'bg: an unexpected drop schedules a reconnect');

      w.clear();
      w.send({ cmd: 'leave', platform: 'twitch' });
      await wait(30);
      const before = w.sockets.length;
      await wait(120);
      eq(w.sockets.length, before, 'bg: a deliberate leave does not reconnect');

      // ── switching channel tears the old session down ──
      w.clear();
      w.send({ cmd: 'hello', site: 'twitch', channel: 'otherchannel', hints: [] });
      await wait(60);
      eq(w.last('ready').channel, 'otherchannel', 'bg: a new channel is adopted');

      // ── closing the tab cleans everything up ──
      w.listeners.tabRemoved(1);
      eq(w.timers.intervals.size >= 0, true, 'bg: tab removal runs teardown without throwing');

      // ── moderation is refused unless the platform said this viewer is a mod ──
      w.clear();
      w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
      await wait(40);
      w.send({ cmd: 'join', platform: 'twitch', channel: 'somechannel' });
      await wait(40);
      w.clear();
      w.send({
        cmd: 'moderate', id: 'm1', platform: 'twitch', action: 'ban',
        opts: { username: 'someone' },
      });
      await wait(60);
      const refused = w.last('modResult');
      ok(refused, 'bg: a moderation attempt is answered');
      eq(refused.result.ok, false, 'bg: moderation is refused without the badge');
      contains(refused.text, 'not a moderator',
        'bg: and says why, rather than failing silently');

      // USERSTATE is what grants it, so the overlay is told the moment it lands.
      const irc2 = w.sockets.filter((s) => s.url.includes('irc-ws')).slice(-1)[0];
      w.clear();
      const userstate = '@badges=moderator/1;mod=1 :tmi.twitch.tv USERSTATE #somechannel\r\n';
      irc2.push(userstate);
      eq(w.last('moderator').canModerate, true, 'bg: USERSTATE grants moderator tools');
      const grants = w.of('moderator').length;
      irc2.push(userstate);
      eq(w.of('moderator').length, grants, 'bg: an unchanged status is not re-announced');

      // Leaving takes the tools away again.
      w.clear();
      w.send({ cmd: 'leave', platform: 'twitch' });
      await wait(30);
      eq(w.last('moderator').canModerate, false, 'bg: leaving revokes the tools');

      // ── the popup can read a snapshot without holding a port ──
      let snapshot;
      w.listeners.message({ cmd: 'status', tabId: 1 }, {}, (r) => { snapshot = r; });
      eq(snapshot, null, 'bg: a closed tab has no session left');
    } finally {
      w.teardown();
    }
  })();
};

suites.watchnow = function () {
  // Kick draws a channel two ways, and the streamer gets the wrong one. What
  // follows is the page as Kick actually builds it, measured off a live
  // channel: a tab strip, a card floating above the player carrying a labelled
  // "Watch now", the player's own transport control carrying the same icon and
  // no words, and a whole second copy of everything inside a streaming
  // placeholder that measures nothing at all.

  // width/height only: everything here turns on whether a thing has a box.
  function node({ w = 0, h = 0, text = '', icon = null, tag = 'BUTTON' } = {}) {
    const n = {
      tagName: tag,
      textContent: text,
      parentElement: null,
      clicks: 0,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: w, height: h, top: 0, left: 0, right: w, bottom: h }),
      closest(sel) {
        for (let p = n; p; p = p.parentElement) if (p.tagName === sel.toUpperCase()) return p;
        return null;
      },
      click() { n.clicks++; },
    };
    if (icon) icon.parentElement = n;
    n.icon = icon;
    return n;
  }

  // A play icon, and the button it is drawn inside. The icon is what the page
  // is searched for; the button is what climbing from it has to find.
  function playButton({ w, h, text }) {
    const icon = {
      tagName: 'SVG',
      parentElement: null,
      getAttribute: () => 'Play',
      closest(sel) {
        for (let p = icon; p; p = p.parentElement) if (p.tagName === sel.toUpperCase()) return p;
        return null;
      },
    };
    const btn = node({ w, h, text, icon });
    icon.parentElement = btn;
    return { icon, btn };
  }

  // The tab strip as sites.js asks for it, verbatim.
  const TABS = '[data-testid="channel-home-tab"],[data-testid="channel-about-tab"],'
    + '[data-testid="channel-videos-tab"],[data-testid="channel-clips-tab"],'
    + '[data-testid="channel-schedule-tab"]';

  function pageWith({ tabs = [], plays = [], pathname = '/jrblaze' } = {}) {
    return makeSandbox({
      location: { hostname: 'kick.com', pathname },
      window: {},
      document: {
        querySelectorAll: (sel) => {
          if (sel === TABS) return tabs;
          if (sel === '[data-ds-icon="Play"]') return plays.map((p) => p.icon);
          return [];
        },
        querySelector: () => null,
      },
    });
  }

  const laidOutTab = () => node({ w: 62, h: 48, tag: 'A' });
  const deadTab = () => node({ w: 0, h: 0, tag: 'A' });

  // ── The reported bug: live, on their own channel, looking at the profile ──
  {
    const watch = playButton({ w: 330, h: 40, text: 'Watch now' });
    const transport = playButton({ w: 44, h: 44, text: '' });
    const sandbox = pageWith({ tabs: [laidOutTab()], plays: [watch, transport] });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    ok(S.SITES.kick.watchNow() === watch.btn,
      'watchnow: the labelled button in the live card is the one offered');
  }

  // ── And the button it must never press ──
  //
  // The video's own play control carries the identical icon. Pressing that
  // would pause the stream the moment the overlay arrived, which is worse than
  // doing nothing at all.
  {
    const transport = playButton({ w: 44, h: 44, text: '' });
    const sandbox = pageWith({ tabs: [laidOutTab()], plays: [transport] });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    eq(S.SITES.kick.watchNow(), null,
      'watchnow: the player transport control is never mistaken for Watch now');
  }

  // ── Offline: Kick draws no card, so there is nothing to press ──
  //
  // This is the whole liveness test. Kick only puts the button there while the
  // channel is live, so nothing has to ask an API.
  {
    const sandbox = pageWith({ tabs: [laidOutTab()], plays: [] });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    eq(S.SITES.kick.watchNow(), null,
      'watchnow: an offline profile is left exactly as it is');
  }

  // ── The swap has already happened ──
  //
  // The button stays in the page afterwards, sized and all, so it cannot report
  // its own success. The tabs going is what says it worked.
  {
    const watch = playButton({ w: 330, h: 40, text: 'Watch now' });
    const sandbox = pageWith({ tabs: [deadTab()], plays: [watch] });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    eq(S.SITES.kick.watchNow(), null,
      'watchnow: with the tabs gone the swap is done and nothing is pressed again');
  }

  // ── A page someone asked for by name ──
  {
    const watch = playButton({ w: 330, h: 40, text: 'Watch now' });
    ['/jrblaze/about', '/jrblaze/videos', '/jrblaze/clips', '/popout/jrblaze'].forEach((pathname) => {
      const sandbox = pageWith({ tabs: [laidOutTab()], plays: [watch], pathname });
      const S = load(sandbox, ...SHARED, 'src/content/sites.js');
      eq(S.SITES.kick.watchNow(), null,
        `watchnow: ${pathname} is where someone meant to be, and is left alone`);
    });
  }

  // ── Kick's second, sizeless copy of the whole page ──
  {
    const ghost = playButton({ w: 0, h: 0, text: 'Watch now' });
    const real = playButton({ w: 330, h: 40, text: 'Watch now' });
    const sandbox = pageWith({ tabs: [deadTab(), laidOutTab()], plays: [ghost, real] });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    ok(S.SITES.kick.watchNow() === real.btn,
      'watchnow: the copy in the streaming placeholder is not the one pressed');
  }

  // ── Kick in someone else's language ──
  //
  // The words are preferred where they are English and the icon carries it
  // where they are not, which is the point of matching on the icon at all.
  {
    const translated = playButton({ w: 330, h: 40, text: 'Ver ahora' });
    const sandbox = pageWith({ tabs: [laidOutTab()], plays: [translated] });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    ok(S.SITES.kick.watchNow() === translated.btn,
      'watchnow: a translated label is still found, by its icon and its words');
  }

  // ── A channel name that merely starts with the word ──
  {
    const decoy = playButton({ w: 200, h: 40, text: 'watchdogs' });
    const real = playButton({ w: 330, h: 40, text: 'Watch now' });
    const sandbox = pageWith({ tabs: [laidOutTab()], plays: [decoy, real] });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    ok(S.SITES.kick.watchNow() === real.btn,
      'watchnow: "watchdogs" is a name, not the control');
  }

  // ── Twitch has no profile to be stranded on ──
  {
    const sandbox = makeSandbox({
      location: { hostname: 'www.twitch.tv', pathname: '/somechannel' },
      window: {},
      document: { querySelectorAll: () => [], querySelector: () => null },
    });
    const S = load(sandbox, ...SHARED, 'src/content/sites.js');
    eq(S.SITES.twitch.watchNow(), null,
      'watchnow: Twitch answers the same question with nothing to press');
  }
};

suites.watchpress = function () {
  // What boot does with the button once the adapter has found one. The adapter
  // decides *whether* there is anything to press; this decides how many times.

  function boot({ button = null, settings = {}, startPath = '/jrblaze' } = {}) {
    const timers = { intervals: [], timeouts: [] };
    const location = {
      hostname: 'kick.com',
      pathname: startPath,
      get href() { return 'https://kick.com' + this.pathname; },
    };
    const sandbox = makeSandbox({
      location,
      window: { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) },
      document: {
        documentElement: { appendChild() {}, className: '', dataset: {}, getAttribute: () => null },
        body: { className: '' },
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ dataset: {}, style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {}, addEventListener() {} }),
      },
      chrome: {
        runtime: {
          connect() {
            const p = {
              sent: [], disconnected: false,
              postMessage(m) { if (!this.disconnected) this.sent.push(m); },
              disconnect() { this.disconnected = true; },
              onMessage: { addListener() {} },
              onDisconnect: { addListener() {} },
            };
            return p;
          },
        },
        storage: {
          sync: { get: async (key) => ({ [key]: settings }), set: async () => {} },
          local: { get: async () => ({}), set: async () => {} },
          onChanged: { addListener() {} },
        },
      },
    });
    sandbox.setInterval = (fn, ms) => { timers.intervals.push({ fn, ms }); return timers.intervals.length; };
    sandbox.clearInterval = () => {};
    sandbox.setTimeout = (fn, ms) => { timers.timeouts.push({ fn, ms, cancelled: false }); return timers.timeouts.length; };
    sandbox.clearTimeout = (id) => { if (timers.timeouts[id - 1]) timers.timeouts[id - 1].cancelled = true; };

    const FCM = load(sandbox, ...SHARED, 'src/content/render.js', 'src/content/sites.js',
      'src/content/gif-errand.js');

    // The adapter's own answer is covered by the watchnow suite; what this one
    // needs is control over when there is a button and when there is not.
    const asked = { count: 0 };
    FCM.currentSite = () => ({
      id: 'kick',
      channelFromUrl() {
        const parts = location.pathname.split('/').filter(Boolean);
        return parts.length && parts[0] !== 'browse' ? parts[0] : null;
      },
      hints: () => [],
      watchNow() { asked.count++; return button; },
    });

    const sysLines = [];
    FCM.createOverlay = () => ({
      mount: () => Promise.resolve(),
      destroy() {}, sys(t) { sysLines.push(t); }, event() {}, chat() {}, batch() {},
      setEmotes() {}, setBadges() {}, setCheermotes() {}, profileResult() {},
      deleteMessage() {}, deleteUser() {}, setCounterpart() {}, setAccounts() {},
      setModerator() {}, modResult() {}, authError() {}, sendResult() {},
      applyStoredSettings() {}, toast() {}, setStatus() {},
    });

    vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/content/boot.js'), 'utf8'),
      sandbox, { filename: 'boot.js' });

    const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
    return {
      timers, sysLines, asked, flush, location,
      // Every scan boot armed, in the order it armed them.
      scans: () => timers.timeouts.filter((t) => WATCH_DELAYS.includes(t.ms)),
      // A real timer queue checks each timer as it comes round, not once at
      // the start: the first scan cancels the four behind it, and those four
      // then never fire. Deciding up front which to run would fire them all
      // and hide exactly the thing this suite is here to check.
      // The flush is the settings read the press waits on: the button is
      // found synchronously, the permission to press it is not.
      async runScans() {
        this.scans().forEach((t) => { if (!t.cancelled) t.fn(); });
        await flush();
      },
      async navigateTo(pathname) {
        location.pathname = pathname;
        timers.intervals.filter((t) => t.ms === 600).forEach((t) => t.fn());
        await flush();
      },
    };
  }

  // The delays boot.js schedules its scans at.
  const WATCH_DELAYS = [700, 1600, 3200, 6000, 10000];

  return (async () => {
    // ── Live, on the profile: pressed once, however many scans run ──
    {
      const button = { clicks: 0, click() { this.clicks++; } };
      const t = boot({ button });
      await t.flush();
      eq(t.scans().length, WATCH_DELAYS.length, 'watchpress: a scan is armed at each delay');
      eq(button.clicks, 0, 'watchpress: nothing is pressed before the page has had time to draw');

      await t.runScans();
      eq(button.clicks, 1,
        'watchpress: the button is pressed once even though five scans were armed');
      eq(t.sysLines.length, 1, 'watchpress: and the feed says why the page changed');
      contains(t.sysLines[0], 'switched to the stream',
        'watchpress: in words that explain it rather than only announcing it');

      // Running them again stands for the timers that were already in flight
      // when the first one fired.
      await t.runScans();
      eq(button.clicks, 1, 'watchpress: a scan that had already been armed does not press it again');
    }

    // ── Offline, or a layout with no button: nothing happens, quietly ──
    {
      const t = boot({ button: null });
      await t.flush();
      await t.runScans();
      eq(t.sysLines.length, 0, 'watchpress: a page with nothing to press says nothing');
      ok(t.asked.count >= WATCH_DELAYS.length,
        'watchpress: and every scan really did look');
    }

    // ── Switched off ──
    {
      const button = { clicks: 0, click() { this.clicks++; } };
      const t = boot({ button, settings: { watchWhenLive: false } });
      await t.flush();
      await t.runScans();
      eq(button.clicks, 0,
        'watchpress: with the setting off the button is found and deliberately not pressed');
      eq(t.sysLines.length, 0, 'watchpress: and the page is left the way Kick drew it');
    }

    // ── Left the channel before the scan came round ──
    //
    // The timers outlive the navigation, and a press landing after it would be
    // pressing a button on a page nobody is on any more.
    {
      const button = { clicks: 0, click() { this.clicks++; } };
      const t = boot({ button });
      await t.flush();
      await t.navigateTo('/browse');
      t.timers.timeouts.filter((x) => WATCH_DELAYS.includes(x.ms)).forEach((x) => {
        if (!x.cancelled) x.fn();
      });
      eq(button.clicks, 0,
        'watchpress: a scan armed for a channel that has been left presses nothing');
    }
  })();
};

suites.twitchmenus = function () {
  // Twitch's account menu, as it is actually built. Measured off the page:
  //
  //   body
  //    +- div.tw-dialog-layer          1440x0, position: relative, below the fold
  //       +- div.ReactModal__Overlay      1x1, position: fixed
  //          +- div[role=dialog]           1x0, position: static
  //             +- div[data-popper-...]  207x193  <- the only thing anyone sees
  //
  // Every test in native.js asks what an element measures, and all three
  // wrappers answer "nothing" — so the panel that had a box was the one element
  // nothing was looking at, and the overlay painted straight over the menu the
  // viewer had just opened. The notifications popover and the chat settings
  // menu are the same three wrappers around a different panel.

  function el({ w = 0, h = 0, x = 0, y = 0, attrs = {}, position = 'static', kids = [] } = {}) {
    const node = {
      nodeType: 1,
      isConnected: true,
      style: {},
      children: [],
      parentElement: null,
      position,
      textContent: '',
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      contains(other) {
        for (let n = other; n; n = n.parentElement) if (n === node) return true;
        return false;
      },
      getBoundingClientRect: () => ({
        width: w, height: h, left: x, top: y, right: x + w, bottom: y + h,
      }),
    };
    kids.forEach((k) => { k.parentElement = node; node.children.push(k); });
    return node;
  }

  // The overlay's own box: Twitch's chat column, down the right-hand side.
  const CHAT_BOX = { left: 1100, top: 60, right: 1440, bottom: 900, width: 340, height: 840 };

  // The four nested elements Twitch draws a menu through. `panel` is the only
  // one with a box; everything above it measures nothing.
  function menuLayer(panel) {
    const dialog = el({ w: 1, h: 0, attrs: { role: 'dialog' }, kids: [panel] });
    const modalOverlay = el({ w: 1, h: 1, position: 'fixed', kids: [dialog] });
    const layer = el({ w: 1440, h: 0, y: 900, position: 'relative', kids: [modalOverlay] });
    return { panel, dialog, modalOverlay, layer };
  }

  const accountMenu = () => menuLayer(el({
    w: 207, h: 193, x: 1180, y: 100,
    attrs: { 'data-popper-placement': 'bottom-end' },
    position: 'absolute',
  }));

  /**
   * A page with no menu on it, and a way to open one afterwards.
   *
   * Opening it afterwards is the point. The bridge treats whatever is already
   * on screen when it is built as the page's own furniture, so a menu that was
   * there from the start could never be seen opening — and a test that built
   * both at once would be checking the furniture rule instead of this.
   */
  function page() {
    const body = el({ w: 1440, h: 900 });
    const html = el({ w: 1440, h: 900, kids: [body] });
    // Walked fresh on every query, so a menu added after the bridge exists is
    // found the way a real one would be.
    const walk = () => {
      const out = [];
      (function down(n) { out.push(n); n.children.forEach(down); })(body);
      return out;
    };
    const sandbox = makeSandbox({
      document: {
        body,
        documentElement: html,
        querySelectorAll: (sel) => walk().filter((n) => {
          if (sel.includes('data-popper-placement') && n.getAttribute('data-popper-placement')) return true;
          if (sel.includes('role="dialog"') && n.getAttribute('role') === 'dialog') return true;
          if (sel === '[data-state="open"]') return n.getAttribute('data-state') === 'open';
          return false;
        }),
        elementFromPoint: () => null,
      },
      window: {},
      getComputedStyle: (n) => ({ position: n.position || 'static', display: 'block', visibility: 'visible' }),
    });
    const FCM = load(sandbox, ...SHARED, 'src/content/native.js');
    // The adapter is only asked for its message list here, and a menu is never
    // inside one.
    const bridge = FCM.createNativeBridge({ id: 'twitch', messageList: () => null });
    return {
      bridge,
      open(parts) {
        parts.layer.parentElement = body;
        body.children.push(parts.layer);
        return parts;
      },
    };
  }

  // ── The reported bug ──
  {
    const p = page();
    const parts = p.open(accountMenu());
    ok(p.bridge.dialogOver(CHAT_BOX) === parts.panel,
      'twitchmenus: the account menu is found by the panel that has a box, not the wrappers that do not');
  }

  // ── And it is the panel, never one of the wrappers ──
  //
  // Each wrapper measures nothing, or nothing where the overlay is. Standing
  // aside for one would hide the panel for something nobody can see, and it
  // would never be noticed closing either.
  {
    const p = page();
    const parts = p.open(accountMenu());
    const found = p.bridge.dialogOver(CHAT_BOX);
    ok(found !== parts.dialog, 'twitchmenus: not the sizeless role=dialog wrapper');
    ok(found !== parts.layer, 'twitchmenus: not the body child parked below the fold');
    ok(found !== parts.modalOverlay, 'twitchmenus: not the 1x1 fixed overlay');
  }

  // ── The drops panel ──
  //
  // Worth its own case because it is a different shape from the account menu.
  // Measured off a signed-in channel page running a campaign: "Drops & More" is
  // a role="dialog" that carries its own box — 326x335 — and Twitch anchors it
  // inside the chat column, above the buttons container the crate sits in,
  // rather than portalling it to the end of <body>. So it is found by its role
  // and returned as itself with no descent, and it is found several levels
  // inside the footer rather than as a child of the body. Both halves are worth
  // pinning: the crate is a chip on the overlay's own row, so the overlay is
  // what the viewer clicks, and it has to be out of the way by the time Twitch
  // finishes drawing.
  {
    const p = page();
    const panel = el({
      w: 326, h: 335, x: 1110, y: 520,
      attrs: { role: 'dialog', 'aria-label': 'Drops & More' },
      position: 'absolute',
    });
    const crate = el({ w: 32, h: 32, x: 1340, y: 864, attrs: { 'data-a-target': 'drops-button' } });
    // Twitch's popper host: a sizeless sibling of the button, holding the panel.
    const host = el({ w: 0, h: 0, x: 1340, y: 864, kids: [panel] });
    const buttons = el({ w: 340, h: 40, x: 1100, y: 856, kids: [crate, host] });
    p.open({ layer: buttons });
    // Asked once. A second ask would find the panel already noted as open and
    // correctly answer "nothing has just opened", which is the bridge working
    // and not the question this is putting.
    const found = p.bridge.dialogOver(CHAT_BOX);
    ok(found === panel,
      'twitchmenus: the drops panel is found where Twitch draws it, inside the chat column');
    ok(found !== host,
      'twitchmenus: and it is the panel, not the sizeless host it hangs off');
    ok(p.bridge.dialogStillOpen(), 'twitchmenus: and it holds the panel aside while it is up');
    panel.isConnected = false;
    ok(!p.bridge.dialogStillOpen(),
      'twitchmenus: closing the drops panel brings the overlay straight back');
  }

  // The crate on its own is not a menu. It is on the page for as long as the
  // campaign runs, and standing aside for a 32px button would hide the overlay
  // for the whole stream.
  {
    const p = page();
    const crate = el({ w: 32, h: 32, x: 1340, y: 864, attrs: { 'data-a-target': 'drops-button' } });
    p.open({ layer: el({ w: 340, h: 40, x: 1100, y: 856, kids: [crate] }) });
    eq(p.bridge.dialogOver(CHAT_BOX), null,
      'twitchmenus: a drops button with nothing open is not something to hide for');
  }

  // ── A menu somewhere else is not in the way ──
  //
  // Twitch's player settings menu is the same machinery over the video. The
  // overlay is not on top of that, so hiding for it would be hiding for nothing.
  {
    const p = page();
    p.open(menuLayer(el({
      w: 207, h: 193, x: 200, y: 400,
      attrs: { 'data-popper-placement': 'top-start' },
      position: 'absolute',
    })));
    eq(p.bridge.dialogOver(CHAT_BOX), null,
      'twitchmenus: a menu that does not overlap the panel is left alone');
  }

  // ── A tooltip is not a menu ──
  //
  // Twitch positions tooltips with the same attribute. Hiding the whole overlay
  // for one would be worse than letting the tooltip be covered.
  {
    const p = page();
    p.open(menuLayer(el({
      w: 60, h: 24, x: 1200, y: 120,
      attrs: { 'data-popper-placement': 'top' },
      position: 'absolute',
    })));
    eq(p.bridge.dialogOver(CHAT_BOX), null,
      'twitchmenus: a tooltip is too small to hide the panel for');
  }

  // ── Closing it brings the panel back ──
  //
  // Twitch unmounts the layer outright, which is what isConnected answers.
  {
    const p = page();
    const parts = p.open(accountMenu());
    ok(p.bridge.dialogOver(CHAT_BOX) === parts.panel, 'twitchmenus: found while it is open');
    ok(p.bridge.dialogStillOpen(), 'twitchmenus: and still open while it is');
    parts.panel.isConnected = false;
    ok(!p.bridge.dialogStillOpen(),
      'twitchmenus: once Twitch unmounts it the panel stops standing aside');
  }

  // ── A menu that was already up before the overlay arrived ──
  //
  // That is the page's own furniture. Treating it as a menu would leave the
  // overlay invisible with nothing able to bring it back.
  {
    const body = el({ w: 1440, h: 900 });
    const html = el({ w: 1440, h: 900, kids: [body] });
    const parts = accountMenu();
    parts.layer.parentElement = body;
    body.children.push(parts.layer);
    const walk = () => {
      const out = [];
      (function down(n) { out.push(n); n.children.forEach(down); })(body);
      return out;
    };
    const sandbox = makeSandbox({
      document: {
        body,
        documentElement: html,
        querySelectorAll: (sel) => walk().filter((n) => {
          if (sel.includes('data-popper-placement') && n.getAttribute('data-popper-placement')) return true;
          if (sel.includes('role="dialog"') && n.getAttribute('role') === 'dialog') return true;
          if (sel === '[data-state="open"]') return n.getAttribute('data-state') === 'open';
          return false;
        }),
        elementFromPoint: () => null,
      },
      window: {},
      getComputedStyle: (n) => ({ position: n.position || 'static', display: 'block', visibility: 'visible' }),
    });
    const FCM = load(sandbox, ...SHARED, 'src/content/native.js');
    const bridge = FCM.createNativeBridge({ id: 'twitch', messageList: () => null });
    eq(bridge.dialogOver(CHAT_BOX), null,
      'twitchmenus: a panel already on screen when the overlay mounted is furniture, not a menu');
  }
};

suites.claim = function () {
  // The bonus chest is the one part of channel points that is lost purely by
  // not being at the keyboard: it is on screen for a couple of minutes and then
  // gone. The panel already knew about it and drew a button to be noticed;
  // these cover pressing it instead, and the two things that must hold when
  // something presses a control on someone's behalf — the right control, and
  // once.

  function el({ w = 40, h = 20, attrs = {} } = {}) {
    const node = {
      nodeType: 1,
      isConnected: true,
      tagName: 'BUTTON',
      style: {},
      children: [],
      parentElement: null,
      textContent: '',
      clicks: 0,
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      contains: () => false,
      getBoundingClientRect: () => ({ width: w, height: h, top: 0, left: 0, right: w, bottom: h }),
      // Kept apart on purpose. A press is a pointer/mouse sequence *and* a
      // click, because some controls listen for one and some for the other,
      // and counting them together would hide a control being clicked twice.
      click() { node.clicks++; },
      dispatchEvent(e) { node.events.push(e && e.type); return true; },
    };
    node.events = [];
    return node;
  }

  // A bridge over an adapter that reports whatever the test hands it.
  function bridgeFor(controls) {
    const sandbox = makeSandbox({
      document: {
        body: el({ w: 1440, h: 900 }),
        documentElement: el({ w: 1440, h: 900 }),
        querySelectorAll: () => [],
        querySelector: () => null,
        elementFromPoint: () => null,
      },
      // Real enough to carry a type, which is the only part of the event the
      // control being pressed would look at.
      window: {
        MouseEvent: function (type) { this.type = type; },
        PointerEvent: function (type) { this.type = type; },
      },
      getComputedStyle: () => ({ position: 'static', display: 'block', visibility: 'visible' }),
    });
    const FCM = load(sandbox, ...SHARED, 'src/content/native.js');
    return FCM.createNativeBridge({
      id: 'twitch',
      messageList: () => null,
      nativeControls: () => controls,
    });
  }

  // ── A named control is reported as one ──
  {
    const claim = el({ w: 90, h: 26, attrs: { 'aria-label': 'Claim Bonus' } });
    const bridge = bridgeFor({ claim, claimNamed: true });
    const stats = bridge.stats();
    ok(stats.canClaim, 'claim: a bonus on screen is reported');
    ok(stats.claimNamed, 'claim: and reported as one the site named');
  }

  // ── A guessed control is reported, but marked as a guess ──
  //
  // An unlabelled bonus icon offers a manual control but is never auto-claimed.
  {
    const claim = el({ w: 90, h: 26 });
    const bridge = bridgeFor({ claim, claimNamed: false });
    const stats = bridge.stats();
    ok(stats.canClaim, 'claim: a guessed control is still offered to a person');
    eq(stats.claimNamed, false, 'claim: but is marked as a guess, not an identification');
  }

  // ── Nothing on screen is not a bonus ──
  {
    const bridge = bridgeFor({ claim: el({ w: 0, h: 0, attrs: { 'aria-label': 'Claim Bonus' } }), claimNamed: true });
    eq(bridge.stats().canClaim, false, 'claim: a control with no box is not a waiting bonus');
    eq(bridge.stats().claimNamed, false, 'claim: and is not something to press either');
  }

  // ── Pressing it presses the site's own button ──
  //
  // The overlay never grants points itself. It has nothing that could, and
  // standing between somebody and their own balance is not a thing to get
  // subtly wrong — so the whole action is a click on the site's own control.
  {
    const claim = el({ w: 90, h: 26, attrs: { 'aria-label': 'Claim Bonus' } });
    const bridge = bridgeFor({ claim, claimNamed: true });
    ok(bridge.activate('claim'), 'claim: pressing it reports that there was something to press');
    eq(claim.clicks, 1, "claim: and the site's own button is clicked exactly once");
    eq(claim.events, ['pointerdown', 'mousedown', 'pointerup', 'mouseup'],
      'claim: with the pointer sequence a React control expects in front of it');
  }

  // ── A bonus that has gone is not pressed ──
  {
    const claim = el({ w: 0, h: 0, attrs: { 'aria-label': 'Claim Bonus' } });
    const bridge = bridgeFor({ claim, claimNamed: true });
    eq(bridge.activate('claim'), false, 'claim: a bonus that has gone reports nothing to press');
    eq(claim.clicks, 0, 'claim: and nothing is clicked');
  }

  // ── An adapter with no claim control at all ──
  {
    const bridge = bridgeFor({ claim: null, claimNamed: false });
    eq(bridge.stats().canClaim, false, 'claim: a site with no bonus control offers nothing');
    eq(bridge.activate('claim'), false, 'claim: and pressing it does nothing');
  }
};

suites.defaults = function () {
  // The settings a fresh install starts on. These are the answers given on
  // somebody's behalf before they have said anything, which is exactly why they
  // are worth pinning down rather than leaving to whoever edits the list next.
  const FCM = load(makeSandbox(), ...SHARED);

  eq(FCM.DEFAULT_SETTINGS.crossPromptMode, 'ask',
    'defaults: a new install ASKS before connecting the other platform');

  // Asking is only meaningful if it is also offered. 'never' would hide the
  // prompt outright and 'always' would connect without being asked, and both
  // are decisions belonging to the person, not to the default.
  ok(['ask', 'always', 'never'].includes(FCM.DEFAULT_SETTINGS.crossPromptMode),
    'defaults: and the mode is one the prompt actually understands');

  eq(FCM.DEFAULT_SETTINGS.autoClaimBonus, true,
    'defaults: channel point bonuses are claimed unless turned off');
  eq(FCM.DEFAULT_SETTINGS.watchWhenLive, true,
    "defaults: Kick's profile is swapped for the stream unless turned off");

  // Loading with nothing stored has to give the same answers. The defaults are
  // merged under whatever was saved, so a key missing from storage — which is
  // every key, on a first run — has to fall through to the value above.
  return (async () => {
    const empty = makeSandbox({
      chrome: {
        storage: {
          sync: { get: async () => ({}), set: async () => {} },
          local: { get: async () => ({}), set: async () => {} },
        },
      },
    });
    const F = load(empty, ...SHARED);
    const settings = await F.loadSettings();
    eq(settings.crossPromptMode, 'ask',
      'defaults: and a first run with nothing stored still asks');
    eq(settings.autoClaimBonus, true, 'defaults: and still claims bonuses');

    // A stored blob written by an older version knows nothing about the newer
    // keys, and must not end up with them undefined.
    const older = makeSandbox({
      chrome: {
        storage: {
          sync: { get: async (k) => ({ [k]: { savedAt: 1, fontSize: 15 } }), set: async () => {} },
          local: { get: async () => ({}), set: async () => {} },
        },
      },
    });
    const G = load(older, ...SHARED);
    const upgraded = await G.loadSettings();
    eq(upgraded.fontSize, 15, 'defaults: an older stored setting is kept');
    eq(upgraded.crossPromptMode, 'ask',
      'defaults: and a key it never had still arrives at the default');
    eq(upgraded.autoClaimBonus, true, 'defaults: for every new key, not just the first');
  })();
};

// Work in flight when the viewer moves to the next channel.
//
// Every one of these is the same shape: the worker asks the network something
// about channel A, the viewer clicks through to channel B before the answer
// comes back, and the answer is applied to B. That is not a cosmetic slip. The
// panel is showing B's name, so history, emotes and badges from A arrive with
// nothing to say they are not B's, and the counterpart is acted on by
// autoConnectHost — which opened one streamer's chat on another streamer's
// page and presented it as theirs.
//
// The worker already retires a superseded join by bumping `conn.joinSeq`; these
// prove the rest of the work follows it.
suites.staleafterswitch = function () {
  const { bootWorker, wait } = require('./background.js');

  // Holds every request whose url matches, until the test lets them all go.
  function gate(match) {
    let release;
    const held = new Promise((r) => { release = r; });
    return { hold: (url) => (match.test(url) ? held : null), release: () => release() };
  }

  return (async () => {
    // ── history ──
    {
      const g = gate(/recent-messages\.robotty\.de/);
      const w = bootWorker({
        hold: g.hold,
        twitchHistory: [
          '@display-name=OldViewer;id=h1 :x!x@x.tmi.twitch.tv PRIVMSG #alpha :from the channel you left\r\n',
        ],
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(30);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
        await wait(30);
        // The join finishes, which is what asks for the history.
        const irc = w.socketFor('irc-ws');
        irc.push(':tmi.twitch.tv 001 justinfan1 :Welcome\r\n');
        irc.push(':justinfan1.tmi.twitch.tv 366 justinfan1 #alpha :End of /NAMES list\r\n');
        await wait(40);

        // Away to the next channel while the history request is still open.
        w.send({ cmd: 'hello', site: 'twitch', channel: 'bravo', hints: [] });
        await wait(20);
        w.clear();
        g.release();
        await wait(80);

        eq(w.of('batch').length, 0,
          'stale: history for the channel just left is not replayed into the next one');
      } finally { w.teardown(); }
    }

    // ── the same request, answered while the channel is still the one that asked ──
    // The guard has to drop what is stale without dropping what is not.
    {
      const g = gate(/recent-messages\.robotty\.de/);
      const w = bootWorker({
        hold: g.hold,
        twitchHistory: [
          '@display-name=Viewer;id=h2 :x!x@x.tmi.twitch.tv PRIVMSG #alpha :still the right channel\r\n',
        ],
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(30);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
        await wait(30);
        const irc = w.socketFor('irc-ws');
        irc.push(':tmi.twitch.tv 001 justinfan1 :Welcome\r\n');
        irc.push(':justinfan1.tmi.twitch.tv 366 justinfan1 #alpha :End of /NAMES list\r\n');
        await wait(40);
        g.release();
        await wait(80);

        eq(w.of('batch').length, 1,
          'stale: history that arrives while the channel is still open is replayed');
      } finally { w.teardown(); }
    }

    // ── counterpart ──
    // The dangerous one: the overlay acts on this, so a counterpart resolved for
    // the previous channel could open the wrong streamer's chat.
    {
      const g = gate(/kick\.com\/api/);
      const w = bootWorker({ hold: g.hold });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(30);
        w.send({ cmd: 'hints', hints: ['https://kick.com/alphaguy'] });
        await wait(20);

        w.send({ cmd: 'hello', site: 'twitch', channel: 'bravo', hints: [] });
        await wait(20);
        w.clear();
        g.release();
        await wait(120);

        // Asserted on who was resolved, not on the label. The label was read
        // back off the session *after* the await, so a stale answer used to
        // arrive already stamped with the new channel's name — which is what
        // made it look right and act wrong.
        const offers = w.of('counterpart');
        const named = offers
          .map((m) => m.counterpart && m.counterpart.channel)
          .filter(Boolean);
        eq(named.filter((c) => c === 'alphaguy').length, 0,
          'stale: the counterpart found for the channel just left is not offered on the next one');
        ok(offers.every((m) => m.hostChannel !== 'alpha'),
          'stale: and nothing is announced for the channel that was left');
      } finally { w.teardown(); }
    }
  })();
};

// Giving up, and refusing to.
//
// Two opposite failures, both about the same counter. Everything before the
// Kick socket exists used to give up permanently on its first failure while the
// status chip still said it was trying; and a socket that came up and fell over
// again cleared the attempt count every time, so the cap was never reached and
// the retries never lengthened.
suites.reconnects = function () {
  const { bootWorker, wait } = require('./background.js');

  async function kickTab(w) {
    w.connect();
    w.send({ cmd: 'hello', site: 'kick', channel: 'someone', hints: [] });
    await wait(30);
    w.send({ cmd: 'join', platform: 'kick', channel: 'someone' });
    await wait(60);
  }

  return (async () => {
    await require('./connection-recovery')();
    // ── a lookup Kick refused is tried again, not abandoned ──
    {
      const w = bootWorker({
        fetchImpl: async (url) => {
          // Kick's edge putting a challenge in front of the channel lookup.
          if (String(url).includes('kick.com/api')) {
            return { ok: false, status: 403, json: async () => ({}) };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });
      try {
        await kickTab(w);
        const states = w.of('status').filter((m) => m.platform === 'kick').map((m) => m.state);
        eq(states.includes('error'), false,
          'reconnects: a refused channel lookup is not reported as a dead end');
        ok(states.includes('disconnected'),
          'reconnects: it is reported as disconnected, which is what it is');
        const said = w.of('sys').map((m) => m.text).join(' | ');
        contains(said, 'trying again',
          'reconnects: and the feed says it will try again, which it now does');
      } finally { w.teardown(); }
    }

    // ── a connection that will not hold backs off instead of hammering ──
    //
    // A room that is refused just after the handshake comes up and falls
    // straight over. Clearing the attempt count on the handshake meant every
    // cycle started from the base delay, the cap was never reached, and Kick
    // was reconnected for as long as the tab stayed open. Asserted through the
    // cap, because reaching it at all is the thing that used to be impossible.
    {
      const w = bootWorker();
      try {
        // Real backoff on a real clock would take minutes; the shape is the
        // same in milliseconds and the shape is what is being tested.
        w.sandbox.FCM.RECONNECT_BASE_DELAY_MS = 5;
        w.sandbox.FCM.RECONNECT_MAX_DELAY_MS = 20;
        w.sandbox.FCM.MAX_RECONNECT_ATTEMPTS = 3;
        await kickTab(w);

        const flap = async () => {
          const socks = w.socketsFor('pusher');
          const sock = socks[socks.length - 1];
          if (!sock || sock.closed) return;
          sock.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
          await wait(4);
          sock.drop();
          await wait(40);
        };
        for (let i = 0; i < 6; i++) await flap();

        const said = w.of('sys').map((m) => m.text).join(' | ');
        contains(said, 'reconnect limit reached',
          'reconnects: a connection that never holds eventually pauses its retry burst');
        ok(w.socketsFor('pusher').length <= 6,
          'reconnects: and it is not reopened during the five-minute cooldown');
      } finally { w.teardown(); }
    }

    // ── and a connection that did hold starts afresh ──
    //
    // The counter must still be forgiven, or an evening of ordinary drops would
    // add up to the cap and the chat would stop coming back.
    {
      const w = bootWorker();
      try {
        w.sandbox.FCM.RECONNECT_BASE_DELAY_MS = 5;
        w.sandbox.FCM.RECONNECT_MAX_DELAY_MS = 20;
        w.sandbox.FCM.MAX_RECONNECT_ATTEMPTS = 3;
        // Anything that stayed up at all counts as having held, here.
        w.sandbox.FCM.STABLE_CONNECTION_MS = 1;
        await kickTab(w);

        const cycle = async () => {
          const socks = w.socketsFor('pusher');
          const sock = socks[socks.length - 1];
          if (!sock || sock.closed) return;
          sock.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
          await wait(15);
          sock.drop();
          await wait(40);
        };
        for (let i = 0; i < 6; i++) await cycle();

        const said = w.of('sys').map((m) => m.text).join(' | ');
        missing(said, 'reconnect limit reached',
          'reconnects: drops after connections that held never add up to the limit');
        ok(w.of('sys').some((m) => /Connected to Kick/.test(m.text)),
          'reconnects: and the chat keeps coming back');
      } finally { w.teardown(); }
    }
  })();
};

// Coming back from the worker going away, and from an account arriving.
suites.recovery = function () {
  const { bootWorker, wait } = require('./background.js');

  return (async () => {
    // ── the tab re-announces itself on a port it had to open itself ──
    //
    // The worker keeps its session against the port, so a new port starts
    // empty. Anything that sent a single message over a freshly opened port
    // reached a worker that had never heard of the tab: the overlay went on
    // saying "connected", no chat ever arrived again, and only a reload fixed
    // it. Driven here through boot.js, since that is the half at fault.
    {
      const fs2 = require('fs');
      const path2 = require('path');
      const ports = [];
      const timers = { intervals: [], timeouts: [] };
      const location = { pathname: '/alpha', href: 'https://twitch.tv/alpha', hostname: 'twitch.tv', search: '' };
      const sandbox = makeSandbox({
        location,
        document: stubDocument(),
        window: { location, addEventListener() {}, removeEventListener() {} },
        chrome: {
          runtime: {
            connect() {
              const p = {
                sent: [], disconnected: false,
                postMessage(m) { if (this.disconnected) throw new Error('port closed'); this.sent.push(m); },
                disconnect() { this.disconnected = true; },
                onMessage: { addListener: (fn) => { p._recv = fn; } },
                onDisconnect: { addListener: (fn) => { p._gone = fn; } },
              };
              ports.push(p);
              return p;
            },
          },
          storage: {
            sync: { get: async () => ({}), set: async () => {} },
            local: { get: async () => ({}), set: async () => {} },
            onChanged: { addListener() {} },
          },
        },
      });
      sandbox.setInterval = (fn, ms) => { timers.intervals.push({ fn, ms }); return timers.intervals.length; };
      sandbox.clearInterval = () => {};
      sandbox.setTimeout = (fn, ms) => { timers.timeouts.push({ fn, ms, cancelled: false }); return timers.timeouts.length; };
      sandbox.clearTimeout = (id) => { if (timers.timeouts[id - 1]) timers.timeouts[id - 1].cancelled = true; };

      const F = load(sandbox, ...SHARED, 'src/content/render.js', 'src/content/sites.js',
      'src/content/gif-errand.js');
      const overlays = [];
      F.createOverlay = (opts) => {
        const o = {
          channel: opts.channel, destroyed: false, onCommand: opts.onCommand,
          mount: () => Promise.resolve(o), destroy() { o.destroyed = true; },
          sys() {}, event() {}, chat() {}, batch() {}, setEmotes() {}, setBadges() {},
          deleteMessage() {}, deleteUser() {}, setCounterpart() {}, setAccounts() {},
          setModerator() {}, modResult() {}, sendResult() {}, profileResult() {},
          applyStoredSettings() {}, toast() {}, setStatus() {},
        };
        overlays.push(o);
        return o;
      };
      vm.runInContext(fs2.readFileSync(path2.join(ROOT, 'src/content/boot.js'), 'utf8'),
        sandbox, { filename: 'boot.js' });
      const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
      await flush();

      const first = ports[0];
      ok(first, 'recovery: the tab opened a port');
      first._recv({ type: 'ready', site: 'twitch', channel: 'alpha', connections: {} });
      await flush();
      ok(first.sent.some((m) => m.cmd === 'join'), 'recovery: and joined its channel');
      // The worker confirming the join is what the tab remembers it by.
      first._recv({ type: 'status', platform: 'twitch', state: 'connected', channel: 'alpha' });
      await flush();

      // The worker is evicted. The tab is told, and would normally rejoin after
      // a moment — but the viewer presses something first.
      first._gone();
      await flush();
      const overlay = overlays[overlays.length - 1];
      overlay.onCommand({ cmd: 'leave', platform: 'kick' });
      await flush();

      const second = ports[ports.length - 1];
      ok(second !== first, 'recovery: pressing something opened a new port');
      ok(second.sent.some((m) => m.cmd === 'hello'),
        'recovery: and the tab tells the new worker which channel it is on');
      ok(second.sent.some((m) => m.cmd === 'join' && m.channel === 'alpha'),
        'recovery: and rejoins the chat it was in, rather than going quiet');
    }

    // ── an account arriving or leaving re-opens the chat it applies to ──
    //
    // A socket reads its token when it opens, so a chat joined anonymously
    // stays anonymous: no moderator standing, none of this viewer's own emote
    // sets, no badges on their own messages, until the page was reloaded. And
    // the other way round — a socket opened with a token that has since been
    // taken away would go on claiming this viewer can moderate here.
    //
    // Driven through disconnect, which needs no OAuth to reach; both handlers
    // call the same helper.
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(30);
        w.send({ cmd: 'join', platform: 'twitch', channel: 'alpha' });
        await wait(60);
        const before = w.socketsFor('irc-ws').length;
        eq(before, 1, 'recovery: one socket to begin with');

        w.send({ cmd: 'disconnectAccount', platform: 'twitch' });
        await wait(120);
        ok(w.socketsFor('irc-ws').length > before,
          'recovery: changing the account opens the chat again with it');
        const joined = w.socketsFor('irc-ws').pop();
        ok(joined.sent.some((line) => String(line).includes('JOIN #alpha')),
          'recovery: and it is the same channel, not a silent drop');
      } finally { w.teardown(); }
    }

    // ── and an account change with no chat open does nothing ──
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(30);
        w.send({ cmd: 'disconnectAccount', platform: 'twitch' });
        await wait(80);
        eq(w.socketsFor('irc-ws').length, 0,
          'recovery: nothing is opened for a chat that was never joined');
      } finally { w.teardown(); }
    }
  })();
};

// What the worker leaves running when nobody is watching anything.
//
// The service worker is woken by its alarms, and every wake loads the whole
// background bundle. An alarm that outlives the reason for it is not a tidiness
// problem — it is the extension waking the machine, all day, to find there is
// nothing to do.
suites.alarms = function () {
  const { bootWorker, wait } = require('./background.js');

  return (async () => {
    {
      const w = bootWorker();
      try {
        ok(!w.alarms.has('fcm-heartbeat'),
          'alarms: no heartbeat before any tab has asked for one');

        const tab = w.makeTab(1).connect();
        tab.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        await wait(40);
        ok(w.alarms.has('fcm-heartbeat'), 'alarms: a tab being served gets one');

        w.listeners.tabRemoved(1);
        await wait(30);
        ok(!w.alarms.has('fcm-heartbeat'),
          'alarms: and closing the last tab stops it, rather than waking the worker all night');
      } finally { w.teardown(); }
    }

    // Two tabs, one closed: the other is still being served.
    {
      const w = bootWorker();
      try {
        w.makeTab(1).connect().send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
        w.makeTab(2).connect().send({ cmd: 'hello', site: 'kick', channel: 'bravo', hints: [] });
        await wait(40);
        w.listeners.tabRemoved(1);
        await wait(30);
        ok(w.alarms.has('fcm-heartbeat'),
          'alarms: the heartbeat stays while any tab is still open');
      } finally { w.teardown(); }
    }

    // The update check must not be pushed into a future that keeps moving.
    {
      const w = bootWorker();
      try {
        await wait(30);
        const first = w.alarms.get('fcm-update-check');
        ok(first, 'alarms: the update check is scheduled on the first start');
        // A worker restart re-runs the same setup. The alarm outlives the
        // worker, so re-arming it would move the check one minute further away
        // every time — and the worker restarts constantly.
        w.sandbox.FCM.watchForUpdates();
        await wait(30);
        eq(w.alarms.get('fcm-update-check'), first,
          'alarms: a later start leaves the one already scheduled alone');
      } finally { w.teardown(); }
    }
  })();
};

// Twitch requires anything holding a viewer's token to validate it when it
// starts and every hour after, and audits for it. The worker is booted the way
// each browser loads it, over a network that answers /oauth2/validate however
// the test says.
suites.twitchvalidate = function () {
  const { bootWorker, wait } = require('./background.js');
  const AUTH = 'fcm_auth_v1';
  const ALARM = 'fcm-twitch-validate';
  const twitch = (extra) => ({
    accessToken: 'TOKEN-A', clientId: 'cid', userId: '55', login: 'me', scopes: ['chat:read'], expiresAt: 0, ...extra,
  });
  const kick = { accessToken: 'KICK', refreshToken: 'KR', expiresAt: 0, login: 'k', userId: '7' };

  // `answer(token)` decides each validate response: a status, a body, 'throw'
  // for a request that never left the machine, or a promise to hold it open.
  function boot({ seed, answer, browser }) {
    const validateCalls = [];
    const fetchImpl = async (url, init) => {
      const u = String(url);
      if (u.includes('/oauth2/validate')) {
        const header = String((init && init.headers && init.headers.Authorization) || '');
        validateCalls.push(header);
        let a = answer ? answer(header.replace(/^OAuth /, '')) : { status: 200 };
        if (a && typeof a.then === 'function') a = await a;
        if (a === 'throw') throw new TypeError('Failed to fetch');
        const status = a.status || 200;
        const body = a.body || { client_id: 'cid', login: 'me', user_id: '55', scopes: ['chat:read', 'user:read:emotes'], expires_in: 5000 };
        return { ok: status >= 200 && status < 300, status, json: async () => body };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const opts = { fetchImpl, seed: { local: seed || {} } };
    if (browser === 'firefox') Object.assign(opts, { loadPath: 'scripts', browser: 'firefox' });
    const w = bootWorker(opts);
    return { w, validateCalls };
  }

  return (async () => {
    for (const browser of ['chrome', 'firefox']) {
      const label = `twitchvalidate: ${browser}`;

      // No Twitch account: nothing is asked and nothing is scheduled.
      {
        const { w, validateCalls } = boot({ browser, seed: { [AUTH]: { kick } } });
        try {
          await wait(40);
          eq(validateCalls.length, 0, `${label}: with no Twitch account, Twitch is not asked`);
          ok(!w.alarms.has(ALARM), `${label}: and no hourly check is scheduled`);
          eq(w.storage.local[AUTH].kick.accessToken, 'KICK', `${label}: the Kick account is untouched`);
        } finally { w.teardown(); }
      }

      // A connected account is validated as the background starts, and the
      // hourly check is scheduled.
      {
        const { w, validateCalls } = boot({ browser, seed: { [AUTH]: { twitch: twitch(), kick } } });
        try {
          await wait(40);
          eq(validateCalls, ['OAuth TOKEN-A'], `${label}: the stored token is validated on start, as an OAuth header`);
          const alarm = w.alarms.get(ALARM);
          ok(alarm && alarm.periodInMinutes === 60 && alarm.delayInMinutes === 60,
            `${label}: an hourly check is scheduled (${JSON.stringify(alarm)})`);
          const stored = w.storage.local[AUTH].twitch;
          ok(stored.validatedAt > 0, `${label}: the time of the answer is kept`);
          eq(stored.scopes, ['chat:read', 'user:read:emotes'], `${label}: the scopes Twitch reports are kept`);
          ok(stored.expiresAt > Date.now(), `${label}: and the expiry it reports`);
          eq(w.storage.local[AUTH].kick.accessToken, 'KICK', `${label}: the Kick account is untouched`);

          // The alarm firing asks again, however recently the start did.
          await w.listeners.alarm({ name: ALARM });
          await wait(30);
          eq(validateCalls.length, 2, `${label}: the hourly alarm validates again`);

          // A restart re-runs the start-up: the recent answer stands, and the
          // alarm is not pushed back an hour.
          const before = w.alarms.get(ALARM);
          w.alarms.set(ALARM, { ...before, marker: 'kept' });
          await w.sandbox.FCM.auth.syncTwitchValidation();
          await w.sandbox.FCM.auth.validateTwitch();
          eq(validateCalls.length, 2, `${label}: a restart minutes later does not ask again`);
          eq(w.alarms.get(ALARM).marker, 'kept', `${label}: and leaves the scheduled alarm as it was`);
        } finally { w.teardown(); }
      }

      // A token validated a moment ago is not asked about on start.
      {
        const { w, validateCalls } = boot({
          browser, seed: { [AUTH]: { twitch: twitch({ validatedAt: Date.now() - 60 * 1000 }) } },
        });
        try {
          await wait(40);
          eq(validateCalls.length, 0, `${label}: a start right after a validation does not repeat it`);
          ok(w.alarms.has(ALARM), `${label}: but the hourly check is still scheduled`);
        } finally { w.teardown(); }
      }

      // Twitch saying no forgets the account, stops the checks and tells the tabs.
      {
        const { w, validateCalls } = boot({
          browser,
          seed: { [AUTH]: { twitch: twitch({ validatedAt: Date.now() }), kick } },
          answer: () => ({ status: 401, body: { status: 401, message: 'invalid access token' } }),
        });
        try {
          const tab = w.makeTab(1).connect();
          tab.send({ cmd: 'hello', site: 'twitch', channel: 'alpha', hints: [] });
          await wait(40);
          ok(w.alarms.has(ALARM), `${label}: (scheduled while the account is there)`);
          tab.clear();
          await w.listeners.alarm({ name: ALARM });
          await wait(40);
          eq(validateCalls.length, 1, `${label}: (the alarm asked)`);
          ok(!w.storage.local[AUTH].twitch, `${label}: a 401 forgets the Twitch account`);
          eq(w.storage.local[AUTH].kick.accessToken, 'KICK', `${label}: and only that one`);
          ok(!w.alarms.has(ALARM), `${label}: the hourly check stops with it`);
          const told = tab.last('auth');
          ok(told && told.accounts && told.accounts.twitch && told.accounts.twitch.connected === false,
            `${label}: and the open tab is told the account is gone`);
        } finally { w.teardown(); }
      }

      // Twitch out of reach, or failing, is not the token being refused.
      for (const [what, answer] of [
        ['a request that never leaves', () => 'throw'],
        ['a 500', () => ({ status: 500, body: { message: 'oops' } })],
        ['a 404 from something in the way', () => ({ status: 404, body: {} })],
      ]) {
        const { w, validateCalls } = boot({ browser, seed: { [AUTH]: { twitch: twitch() } }, answer });
        try {
          await wait(40);
          eq(validateCalls.length, 1, `${label}: (${what}: asked)`);
          const stored = w.storage.local[AUTH].twitch;
          ok(stored && stored.accessToken === 'TOKEN-A', `${label}: ${what} keeps the account`);
          ok(!stored.validatedAt, `${label}: ${what} is not recorded as a validation`);
          ok(w.alarms.has(ALARM), `${label}: ${what} keeps the hourly check`);
        } finally { w.teardown(); }
      }

      // Twitch vouching for a different user is not this account's token.
      {
        const { w } = boot({
          browser, seed: { [AUTH]: { twitch: twitch() } },
          answer: () => ({ status: 200, body: { login: 'someone', user_id: '999', scopes: [], expires_in: 100 } }),
        });
        try {
          await wait(40);
          ok(!w.storage.local[AUTH].twitch, `${label}: a token Twitch says belongs to another user is forgotten`);
        } finally { w.teardown(); }
      }

      // A sign-in that finishes while Twitch is still answering about the old
      // token is not undone by that answer.
      {
        let release;
        const gate = new Promise((r) => { release = r; });
        const { w } = boot({
          browser, seed: { [AUTH]: { twitch: twitch() } },
          answer: (token) => (token === 'TOKEN-A' ? gate.then(() => ({ status: 401, body: {} })) : { status: 200 }),
        });
        try {
          await wait(20);
          await w.sandbox.FCM.auth.set('twitch', twitch({ accessToken: 'TOKEN-B', validatedAt: Date.now() }));
          release();
          await wait(40);
          const stored = w.storage.local[AUTH].twitch;
          ok(stored && stored.accessToken === 'TOKEN-B',
            `${label}: a refusal of the old token does not remove the account signed in meanwhile`);
          ok(w.alarms.has(ALARM), `${label}: which keeps its hourly check`);
        } finally { w.teardown(); }
      }

      // Disconnecting takes the schedule away; connecting brings it back.
      {
        const { w } = boot({ browser, seed: { [AUTH]: { twitch: twitch({ validatedAt: Date.now() }) } } });
        try {
          const tab = w.makeTab(1).connect();
          await wait(30);
          ok(w.alarms.has(ALARM), `${label}: (scheduled)`);
          await tab.send({ cmd: 'disconnectAccount', platform: 'twitch' });
          await wait(30);
          ok(!w.alarms.has(ALARM), `${label}: disconnecting Twitch stops the hourly check`);
          await w.sandbox.FCM.auth.set('twitch', twitch({ validatedAt: Date.now() }));
          ok(w.alarms.has(ALARM), `${label}: and a new sign-in schedules it again`);
        } finally { w.teardown(); }
      }
    }
  })();
};

// What the page fetched on the worker's behalf, and what a failed check says.
suites.fallbacks = function () {
  const { bootWorker, wait } = require('./background.js');

  return (async () => {
    // ── the page-fetched Kick emote list is remembered ──
    //
    // The worker only asks the tab for this list when Kick's edge refuses it,
    // so the channels the path exists for were exactly the ones that were never
    // cached: every visit started with an empty picker and emote names drawn as
    // plain text until the page fetched them again.
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'someone', hints: [] });
        await wait(30);
        w.send({ cmd: 'join', platform: 'kick', channel: 'someone' });
        await wait(60);
        const sock = w.socketFor('pusher');
        ok(sock, 'fallbacks: the Kick socket was opened');
        sock.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
        await wait(80);

        w.send({
          cmd: 'cacheKickEmotes',
          channel: 'someone',
          // The shape the parser actually hands back for this channel's own set.
          store: {
            theirEmote: { url: 'https://kick/e.png', source: 'Kick Channel', channel: true, owner: 'someone' },
          },
        });
        await wait(80);

        const cached = w.storage.local[w.sandbox.FCM.STORAGE_KEYS.emoteCache] || {};
        const entry = Object.values(cached)[0];
        ok(entry && entry.kinds && entry.kinds.native && entry.kinds.native.theirEmote,
          'fallbacks: what the page fetched is written to the cache');
      } finally { w.teardown(); }
    }

    // But not the half of it that is about whoever is signed in rather than
    // about the channel. The cache is keyed by the account connected in
    // settings — not the account kick.com is signed in as, and empty for
    // anyone who connected none — so a collectible written there would be
    // offered to the next viewer of this channel, who does not have it.
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'someone', hints: [] });
        await wait(30);
        w.send({ cmd: 'join', platform: 'kick', channel: 'someone' });
        await wait(60);
        w.send({
          cmd: 'cacheKickEmotes',
          channel: 'someone',
          store: {
            theirEmote: { url: 'https://kick/e.png', source: 'Kick Channel', channel: true },
            myCollectible: { url: 'https://kick/c.png', source: 'Kick Collectibles', collectible: true },
            someoneElsesSub: { url: 'https://kick/s.png', source: 'Kick Channel', owner: 'Bwana' },
          },
        });
        await wait(80);

        // What may be remembered for next time: the channel's half, not the
        // viewer's — the filter on its own, then the same thing through the
        // worker's own write.
        const keep = w.sandbox.FCM.kickEmotesWorthCaching({
          channelOwn: { url: 'u', source: 'Kick Channel', channel: true, owner: 'someone' },
          globalOne: { url: 'u', source: 'Kick Global' },
          collected: { url: 'u', source: 'Kick Collectibles', collectible: true },
          elsewhere: { url: 'u', source: 'Kick Channel', owner: 'Bwana' },
        });
        ok(keep.channelOwn && keep.globalOne, 'fallbacks: the channel’s own emotes and the globals are kept');
        ok(!keep.collected, 'fallbacks: a collectible is not');
        ok(!keep.elsewhere, 'fallbacks: nor another channel’s subscriber emote');

        const cached = JSON.stringify(w.storage.local[w.sandbox.FCM.STORAGE_KEYS.emoteCache] || {});
        contains(cached, 'theirEmote', 'fallbacks: the channel’s own emotes are remembered');
        missing(cached, 'myCollectible',
          'fallbacks: a collectible is not kept for whoever opens this channel next');
        missing(cached, 'someoneElsesSub',
          'fallbacks: nor another channel’s subscriber emotes');
      } finally { w.teardown(); }
    }

    // ── who signs the emote request, and who is asked to ──
    //
    // Signed, Kick's answer holds this account's collectibles and the sets of
    // the other channels it subscribes to. On a kick.com tab the page is the
    // one that signs it: it reads the session cookie of the tab it is in, which
    // in a Firefox container is a different account from the one the worker's
    // cookie jar would hand over. So the worker asks as a stranger and asks the
    // page every time, telling it how much it already found.
    {
      const asked = [];
      const emotePayload = [
        { id: 7, slug: 'someone', emotes: [{ id: 4001, name: 'theirEmote' }] },
        { id: 'Collectibles', name: 'Collectibles', emotes: [{ id: 5747848, name: 'myCollectible' }] },
      ];
      const w = bootWorker({
        cookies: { session_token: 'sess%20ion' },
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes('/channels/someone') && !u.includes('/emotes')) {
            return {
              ok: true,
              json: async () => ({
                id: 9, user_id: 77, slug: 'someone', chatroom: { id: 55 },
                livestream: null, user: { username: 'someone', profile_pic: '' },
              }),
            };
          }
          if (u.includes('kick.com/emotes/')) {
            asked.push((init && init.headers && init.headers.Authorization) || '');
            const auth = init && init.headers && init.headers.Authorization;
            // Only a signed request is shown the collectibles, which is exactly
            // what the worker must not be the one to make here.
            return {
              ok: true,
              status: 200,
              json: async () => (auth === 'Bearer sess ion' ? emotePayload : emotePayload.slice(0, 1)),
            };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'someone', hints: [] });
        await wait(30);
        w.send({ cmd: 'join', platform: 'kick', channel: 'someone' });
        await wait(60);
        const sock = w.socketFor('pusher');
        if (sock) sock.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
        await wait(200);

        eq(asked[0], '',
          'fallbacks: on a Kick tab the worker asks as a stranger, cookie or not');
        const errand = w.last('needKickEmotes');
        ok(errand, 'fallbacks: and leaves the signed answer to the page, which is always asked');
        eq(errand.loaded, 1, 'fallbacks: told what the worker already found');
        const sent = w.of('emotes').filter((m) => m.platform === 'kick' && m.kind === 'native');
        ok(sent.some((m) => m.store && m.store.theirEmote),
          'fallbacks: the stranger’s list still reaches the tab straight away');
        ok(!sent.some((m) => m.store && m.store.myCollectible),
          'fallbacks: and carries nobody else’s collectibles');
      } finally { w.teardown(); }
    }

    // Kick merged into a Twitch tab has no kick.com page to ask, so there the
    // worker signs the request itself — it is the only thing that can — and
    // there is no errand, because there is nobody to run it.
    {
      const asked = [];
      const w = bootWorker({
        cookies: { session_token: 'sess%20ion' },
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes('/channels/someone') && !u.includes('/emotes')) {
            return {
              ok: true,
              json: async () => ({
                id: 9, user_id: 77, slug: 'someone', chatroom: { id: 55 },
                livestream: null, user: { username: 'someone', profile_pic: '' },
              }),
            };
          }
          if (u.includes('kick.com/emotes/')) {
            const auth = (init && init.headers && init.headers.Authorization) || '';
            asked.push(auth);
            const sets = [{ id: 7, slug: 'someone', emotes: [{ id: 4001, name: 'theirEmote' }] }];
            if (auth === 'Bearer sess ion') {
              sets.push({
                id: 'Collectibles', name: 'Collectibles',
                emotes: [{ id: 5747848, name: 'myCollectible' }],
              });
            }
            return { ok: true, status: 200, json: async () => sets };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
        await wait(30);
        w.send({ cmd: 'join', platform: 'kick', channel: 'someone' });
        await wait(60);
        const sock = w.socketFor('pusher');
        if (sock) sock.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
        await wait(200);

        eq(asked[0], 'Bearer sess ion',
          'fallbacks: with no Kick page to ask, the worker signs the request itself');
        const sent = w.of('emotes').filter((m) => m.platform === 'kick' && m.kind === 'native');
        ok(sent.some((m) => m.store && m.store.myCollectible),
          'fallbacks: and the collectibles reach the Twitch tab');
        eq(w.of('needKickEmotes').length, 0,
          'fallbacks: a Twitch tab is not asked to fetch what it cannot fetch');
        // The worker's own write, which is the only one a signed store ever
        // reaches — the message handler covered above is the page's route, and
        // on a Twitch tab there is no page.
        const cached = JSON.stringify(w.storage.local[w.sandbox.FCM.STORAGE_KEYS.emoteCache] || {});
        contains(cached, 'theirEmote', 'fallbacks: what it caches is the channel’s own half');
        missing(cached, 'myCollectible',
          'fallbacks: and not the collectibles it just fetched for this account');
      } finally { w.teardown(); }
    }

    // And a list that arrives naming a channel this tab has left is dropped.
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'kick', channel: 'someone', hints: [] });
        await wait(30);
        w.send({ cmd: 'join', platform: 'kick', channel: 'someone' });
        await wait(60);
        w.send({
          cmd: 'cacheKickEmotes',
          channel: 'a-different-streamer',
          store: { wrongEmote: { url: 'https://kick/x.png', source: 'Kick' } },
        });
        await wait(80);
        const cached = w.storage.local[w.sandbox.FCM.STORAGE_KEYS.emoteCache] || {};
        const all = JSON.stringify(cached);
        missing(all, 'wrongEmote',
          "fallbacks: a list for a channel this tab is not on is not cached under the one it is");
      } finally { w.teardown(); }
    }

    // ── the page correcting the same-name guess leaves the wrong chat ──
    //
    // The guess is made before the page has drawn the streamer's own links, so
    // a streamer whose Kick account is not simply their Twitch name is paired
    // with whoever does hold that name. With cross-connect on, that stranger's
    // chat is joined a second before the page says who the streamer really is —
    // and correcting the chip while leaving their chat merged into the feed is
    // the worst of both.
    {
      const w = bootWorker({
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes('gql.twitch.tv')) {
            return { ok: true, json: async () => ({ data: { user: null } }) };
          }
          const m = u.match(/kick\.com\/api\/v\d\/channels\/([^/?]+)/);
          if (m) {
            // Both names exist on Kick: the guess and the real one.
            return { ok: true, json: async () => ({
              id: 9, user_id: 77, slug: m[1], chatroom: { id: 55 },
              livestream: { session_title: 'live', viewer_count: 1, categories: [] },
              user: { username: m[1], profile_pic: '' },
            }) };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'chefsteve', hints: [] });
        await wait(120);
        const guessed = w.last('counterpart');
        eq(guessed && guessed.counterpart && guessed.counterpart.channel, 'chefsteve',
          'fallbacks: with no links to go on, the name is the guess');

        // The overlay acts on that and joins it, as crossPromptMode 'always' does.
        w.send({ cmd: 'join', platform: 'kick', channel: 'chefsteve' });
        await wait(80);
        w.clear();

        // Then the page renders and says who the streamer actually is.
        w.send({ cmd: 'hints', hints: ['https://kick.com/steve-cooks'] });
        await wait(150);

        const idle = w.of('status').filter((m) => m.platform === 'kick' && m.state === 'idle');
        ok(idle.length,
          'fallbacks: the chat joined on the guess is left when the page corrects it');
        const offered = w.last('counterpart');
        eq(offered && offered.counterpart && offered.counterpart.channel, 'steve-cooks',
          'fallbacks: and the corrected channel is what is offered');
      } finally { w.teardown(); }
    }

    // A counterpart that has not changed must not drop the chat mid-stream.
    {
      const w = bootWorker();
      try {
        w.connect();
        w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
        await wait(120);
        w.send({ cmd: 'join', platform: 'kick', channel: 'somechannel' });
        await wait(80);
        w.clear();
        w.send({ cmd: 'hints', hints: ['https://kick.com/somechannel'] });
        await wait(150);
        const idle = w.of('status').filter((m) => m.platform === 'kick' && m.state === 'idle');
        eq(idle.length, 0,
          'fallbacks: a page link that agrees with the guess leaves the chat alone');
      } finally { w.teardown(); }
    }

    // ── an account that goes on its own tells every open tab ──
    //
    // A refresh refused because the token was revoked elsewhere clears the
    // account, and nothing asked for that, so nothing was waiting to redraw.
    // The panel went on offering to send as an account that was already gone
    // and only found out when the message came back refused.
    {
      const w = bootWorker({
        fetchImpl: async (url) => {
          const u = String(url);
          if (u.includes('/kick-refresh')) {
            // What Kick says about a refresh token that has been revoked.
            return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });
      try {
        const F = w.sandbox.FCM;
        await F.auth.set('kick', {
          accessToken: 'K', refreshToken: 'KR', login: 'me', expiresAt: Date.now() - 1000,
        });
        const tab = w.makeTab(1).connect();
        tab.send({ cmd: 'hello', site: 'kick', channel: 'someone', hints: [] });
        await wait(40);
        tab.clear();

        eq(await F.auth.usable('kick', {}), null, 'fallbacks: a revoked token is unusable');
        await wait(60);

        const told = tab.of('auth');
        ok(told.length, 'fallbacks: and every open tab is told the account has gone');
        eq(told[told.length - 1].accounts.kick.connected, false,
          'fallbacks: so the panel stops offering to send as it');
      } finally { w.teardown(); }
    }

    // ── "Up to date" is a claim, and must not be made without asking ──
    {
      const w = bootWorker({
        fetchImpl: async (url) => {
          if (String(url).includes('api.github.com')) {
            // What a rate-limited or offline check looks like.
            return { ok: false, status: 403, json: async () => ({}) };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });
      try {
        const status = await w.sandbox.FCM.checkForUpdate();
        eq(status.checked, false,
          'fallbacks: a check that never reached GitHub says so');
        eq(!!status.available, false, 'fallbacks: and reports no update, because it found none');
      } finally { w.teardown(); }
    }
    {
      const w = bootWorker({
        fetchImpl: async (url) => {
          if (String(url).includes('api.github.com')) {
            return { ok: true, json: async () => ({ tag_name: 'v99.0.0', html_url: 'https://x', assets: [] }) };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });
      try {
        const status = await w.sandbox.FCM.checkForUpdate();
        eq(status.checked, true, 'fallbacks: a check that did reach GitHub says so too');
        eq(status.available, true, 'fallbacks: and reports the newer release it found');
      } finally { w.teardown(); }
    }
  })();
};

// Exclusive emotes restrict the entire draft.
suites.emoterouting = function () {
  const sandbox = makeSandbox({
    chrome: { storage: { sync: { get: async () => ({}) } } },
    document: stubDocument(),
  });
  const FCM = load(sandbox, ...SHARED, 'src/content/render.js');
  FCM.setViewSettings(FCM.DEFAULT_SETTINGS);

  // PogU is Twitch's, KEKW is Kick's, catJAM is on both — which is the ordinary
  // shape of it, since 7TV and BTTV are loaded for each platform separately.
  FCM.setEmotes('twitch', 'thirdparty', {
    PogU: { url: 'https://cdn/pogu.webp', source: '7TV' },
    catJAM: { url: 'https://cdn/cj.webp', source: 'BTTV' },
  });
  FCM.setEmotes('kick', 'thirdparty', {
    KEKW: { url: 'https://cdn/kekw.webp', source: '7TV' },
    catJAM: { url: 'https://cdn/cj.webp', source: 'BTTV' },
  });

  // ── Whose emote is it ──
  eq(FCM.emotePlatforms('PogU'), ['twitch'], 'routing: a Twitch-only emote is Twitch\u2019s');
  eq(FCM.emotePlatforms('KEKW'), ['kick'], 'routing: a Kick-only emote is Kick\u2019s');
  eq(FCM.emotePlatforms('catJAM'), ['twitch', 'kick'], 'routing: one loaded on both is both\u2019s');
  eq(FCM.emotePlatforms('nothing'), [], 'routing: a word that is no emote belongs to nobody');
  // Object.prototype is in the chain of both stores.
  eq(FCM.emotePlatforms('constructor'), [], 'routing: nor does a word that names a built-in');

  // ── An emote on its own ──
  eq(FCM.emoteOnlyPlatform('PogU'), 'twitch',
    'routing: an emote only Twitch has goes only to Twitch');
  eq(FCM.emoteOnlyPlatform('KEKW'), 'kick',
    'routing: an emote only Kick has goes only to Kick');
  eq(FCM.emoteOnlyPlatform('  PogU  '), 'twitch',
    'routing: surrounding space does not make it a sentence');

  // ── An emote both chats have settles nothing ──
  eq(FCM.emoteOnlyPlatform('catJAM'), null,
    'routing: an emote both chats have goes to both');

  eq(FCM.emoteOnlyPlatform('PogU nice'), 'twitch', 'routing: text after a Twitch emote');
  eq(FCM.emoteOnlyPlatform('nice KEKW wow'), 'kick', 'routing: text around a Kick emote');
  eq(FCM.emoteOnlyPlatform('that was great catJAM'), null,
    'routing: and so does a sentence ending in one');
  eq(FCM.emoteOnlyPlatform('hello everyone'), null,
    'routing: an ordinary message is an ordinary message');
  eq(FCM.emoteOnlyPlatform(''), null, 'routing: an empty box decides nothing');

  // ── Several of them ──
  eq(FCM.emoteOnlyPlatform('PogU PogU PogU'), 'twitch',
    'routing: several of one platform\u2019s emotes still go only there');
  eq(FCM.emoteOnlyPlatform('PogU catJAM'), 'twitch',
    'routing: one exclusive emote decides it, even beside a shared one');
  eq(FCM.emoteOnlyPlatform('PogU and KEKW'), 'conflict', 'routing: incompatible emotes block sending');

  // ── A name that is an emote on neither ──
  eq(FCM.emoteOnlyPlatform('Kappa'), null,
    'routing: a name nothing has loaded is text, and text goes to both');

  // ── Leaving a platform takes its emotes, and its claim, with it ──
  FCM.resetPlatformView('kick');
  eq(FCM.emoteOnlyPlatform('KEKW'), null,
    'routing: an emote whose platform has been left is just a word again');
  eq(FCM.emoteOnlyPlatform('catJAM'), 'twitch',
    'routing: and one that was on both is now only the platform still here');
};


// The control that opens each platform's own chat identity settings.
//
// This shipped not working, and the reason is worth keeping a test around for:
// neither platform calls it "identity" anywhere a search would find, and on
// Twitch it is not in the container every other control in that footer lives
// in. The markup below is copied off a signed-in channel page on each site.
suites.chatidentity = function () {
  const build = buildDomStub;

  // ── Twitch ──
  //
  // Copied off a signed-in channel page. The control's accessible name is
  // "ChatBadgeCarousel" — the word identity is nowhere on it — and it sits in
  // the .chat-input row, *not* in .chat-input__buttons-container where Cheer,
  // the emote picker, the balances, the settings gear and Send all live. Both
  // of those are why the chip never appeared.
  {
    const sandbox = build((el) => el('div', {}, [
      el('div', { class: 'chat-input' }, [
        el('div', { class: 'chat-input__badge-carousel', 'data-a-target': 'chat-badge-carousel' }, [
          el('button', { 'data-a-target': 'chat-badge-carousel-badge-icon', 'aria-label': 'ChatBadgeCarousel' }),
        ]),
        el('div', { class: 'chat-input__buttons-container', 'data-test-selector': 'chat-input-buttons-container' }, [
          el('button', { 'data-a-target': 'bits-button', 'aria-label': 'Cheer' }),
          el('button', { 'data-a-target': 'emote-picker-button', 'aria-label': 'Emote picker' }),
          el('button', { 'data-a-target': 'chat-settings', 'aria-label': 'Chat settings' }),
          el('button', { 'data-a-target': 'chat-send-button', 'aria-label': 'Send Chat', _text: 'Chat' }),
        ]),
      ]),
    ]));
    const FCM = load(sandbox, ...SHARED, 'src/content/native.js', 'src/content/sites.js');
    const found = FCM.SITES.twitch.nativeControls().chatIdentity;
    ok(found, 'identity: twitch\u2019s badge carousel is found');
    eq(found && found.getAttribute('data-a-target'), 'chat-badge-carousel-badge-icon',
      'identity: and it is the carousel button, by the name Twitch actually gives it');
    ok(found && found.getAttribute('data-a-target') !== 'chat-send-button',
      'identity: never the button that sends');
  }
  // A page not showing it offers nothing, rather than guessing at a neighbour.
  {
    const sandbox = build((el) => el('div', {}, [
      el('div', { class: 'chat-input' }, [
        el('div', { class: 'chat-input__buttons-container', 'data-test-selector': 'chat-input-buttons-container' }, [
          el('button', { 'data-a-target': 'chat-settings', 'aria-label': 'Chat settings' }),
          el('button', { 'data-a-target': 'chat-send-button', 'aria-label': 'Send Chat', _text: 'Chat' }),
        ]),
      ]),
    ]));
    const FCM = load(sandbox, ...SHARED, 'src/content/native.js', 'src/content/sites.js');
    eq(FCM.SITES.twitch.nativeControls().chatIdentity, null,
      'identity: a Twitch page without one offers nothing');
  }

  // ── Kick ──
  //
  // Kick labels nothing here, marks the badge rather than the button, and gives
  // every badge in chat an identity-badge-* test id — so a loose match on
  // "identity", or on an icon named "badge", picks a subscriber or moderator
  // badge just as happily.
  {
    const sandbox = build((el) => el('div', {}, [
      el('div', { id: 'chatroom-footer' }, [
        el('button', {}, [el('span', { 'data-testid': 'identity-badge-subscriber' })]),
        el('button', {}, [el('svg', { 'data-ds-icon': 'VerifiedBadge' })]),
        el('button', { id: 'kick-identity' }, [
          el('span', { 'data-testid': 'identity-badge-chat_identity' }, [
            el('svg', { 'data-ds-icon': 'IdentityBadge' }),
          ]),
        ]),
        el('button', { id: 'send-message-button', _text: 'Chat' }),
      ]),
    ]));
    const FCM = load(sandbox, ...SHARED, 'src/content/native.js', 'src/content/sites.js');
    const found = FCM.SITES.kick.nativeControls().chatIdentity;
    ok(found, 'identity: kick\u2019s chat identity badge is found');
    eq(found && found.id, 'kick-identity',
      'identity: and it is that one, not the subscriber or verified badge beside it');
    ok(found && found.id !== 'send-message-button', 'identity: never the button that sends');
  }
};

// ── Twitch drops ────────────────────────────────────────────────
//
// Twitch draws a crate at the foot of its own chat while a channel is running a
// drop campaign the viewer is earning in. The overlay covers that corner of the
// page, so the crate has to be carried across — and the one thing that must not
// happen while carrying it is picking up the wrong button. The crate shares its
// container with the emote picker, the settings gear and Send.
suites.drops = function () {
  // The chat input row, copied off a signed-in channel page that was running a
  // campaign. The crate carries `data-a-target="drops-button"` and an
  // accessible name of "Drops", and nothing else in the row mentions drops.
  const row = (extra) => (el) => el('div', {}, [
    el('div', { class: 'chat-input' }, [
      el('div', { class: 'chat-input__buttons-container', 'data-test-selector': 'chat-input-buttons-container' }, [
        el('button', { 'data-a-target': 'bits-button', 'aria-label': 'Cheer' }),
        el('button', { 'data-a-target': 'emote-picker-button', 'aria-label': 'Emote picker' }),
        ...(extra ? [extra(el)] : []),
        el('button', { 'data-a-target': 'chat-settings', 'aria-label': 'Chat settings' }),
        el('button', { 'data-a-target': 'chat-send-button', 'aria-label': 'Send Chat', _text: 'Chat' }),
      ]),
    ]),
  ]);

  const twitchDrops = (extra) => {
    const FCM = load(buildDomStub(row(extra)), ...SHARED,
      'src/content/native.js', 'src/content/sites.js');
    return FCM.SITES.twitch.nativeControls().drops;
  };

  {
    const found = twitchDrops((el) => el('button', { 'data-a-target': 'drops-button', 'aria-label': 'Drops' }));
    ok(found, 'drops: twitch’s crate is found');
    eq(found && found.getAttribute('data-a-target'), 'drops-button',
      'drops: and it is the crate, by the name Twitch actually gives it');
  }

  // Only named matches are allowed here. Cheer, the
  // emote picker, the settings gear and Send all sit in this same container, and
  // a drops chip that pressed one of them would be worse than no chip at all —
  // Send most of all, which would put whatever the viewer had half-typed into
  // chat. Asking for null here is what rules out every one of them at once.
  {
    eq(twitchDrops(null), null,
      'drops: a channel with no campaign running offers nothing, rather than a neighbour');
  }

  // The crate carries no text and Twitch does not always label it, so the test
  // hook has to stand on its own.
  {
    const found = twitchDrops((el) => el('button', { 'data-a-target': 'drops-button' }));
    eq(found && found.getAttribute('data-a-target'), 'drops-button',
      'drops: an unlabelled crate is still found by its test hook');
  }

  // The channel page carries a second thing named for drops: the tag under the
  // stream, `a[data-a-target="DropsEnabled"]`. It is a link to Twitch's drops
  // directory, so a chip that found it would navigate out of the stream the
  // viewer is watching — which is why the loose matches are scoped to the
  // footer and only the exact hook is asked of the whole page.
  {
    const FCM = load(buildDomStub((el) => el('div', {}, [
      el('a', { 'data-a-target': 'DropsEnabled', _text: 'DropsEnabled' }),
      el('div', { class: 'chat-input' }, [
        el('div', { class: 'chat-input__buttons-container', 'data-test-selector': 'chat-input-buttons-container' }, [
          el('button', { 'data-a-target': 'chat-send-button', 'aria-label': 'Send Chat', _text: 'Chat' }),
        ]),
      ]),
    ])), ...SHARED, 'src/content/native.js', 'src/content/sites.js');
    eq(FCM.SITES.twitch.nativeControls().drops, null,
      'drops: the DropsEnabled tag under the stream is not the crate');
  }

  // Twitch has renamed controls in this row before, which is why the accessible
  // name is kept behind the test hook rather than instead of it.
  {
    const found = twitchDrops((el) => el('button', { 'aria-label': 'Drops' }));
    ok(found, 'drops: a renamed test hook still leaves the accessible name to find it by');
    eq(found && found.getAttribute('aria-label'), 'Drops',
      'drops: and that is what was found');
  }

  // Kick has no drops. The adapter names no control for them, so the bridge
  // reports none and the chip never appears on a Kick page.
  {
    const FCM = load(buildDomStub((el) => el('div', {}, [
      el('div', { id: 'chatroom-footer' }, [
        el('button', { id: 'send-message-button', _text: 'Chat' }),
      ]),
    ])), ...SHARED, 'src/content/native.js', 'src/content/sites.js');
    const controls = FCM.SITES.kick.nativeControls();
    ok(!controls.drops, 'drops: Kick names no drops control');
    const bridge = FCM.createNativeBridge(FCM.SITES.kick);
    eq(bridge.stats().hasDrops, false, 'drops: so a Kick page reports none');
  }
};

// ── GIFs in Twitch chat ──────────────────────────────────────────────────────
//
// A Tier 2 or Tier 3 subscriber's GIF arrives as an ordinary PRIVMSG carrying a
// `gifs` tag: positions, an id and the address of the picture. The positions
// are what the picture stands in for, the way an emote's are; the address is
// only ever honoured for GIPHY's own hosts, because it is what every viewer's
// panel will point an <img> at.
suites.gifs = function () {
  const FCM = load(makeSandbox(), ...SHARED);
  const url = 'https://media4.giphy.com/media/joSNxeswxuc74Juo8X/giphy.gif'
    + '?cid=095d7a5dzizsiwgabonagkmigggv8v1spfai91ac3x0dsiy0&ep=v1_gifs_trending&rid=giphy.gif&ct=g';

  // ── The tag, as Twitch documents it ──
  const one = FCM.parseTwitchGifs(`0-33|joSNxeswxuc74Juo8X|${url}`);
  eq(one.length, 1, 'gifs: one entry in the tag is one GIF');
  eq(one[0].start, 0, 'gifs: the start position is read');
  eq(one[0].end, 33, 'gifs: and the end');
  eq(one[0].id, 'joSNxeswxuc74Juo8X', 'gifs: and the id');
  eq(one[0].url, url, 'gifs: and the address, exactly as Twitch gave it');

  const two = FCM.parseTwitchGifs(`0-5|a|https://media.giphy.com/media/a/giphy.gif,7-9|b|https://media.giphy.com/media/b/giphy.gif`);
  eq(two.length, 2, 'gifs: several GIFs are several entries');
  eq(two[1].start, 7, 'gifs: each with its own positions');

  // A GIF whose positions are unusable is kept, loose, rather than dropped:
  // Twitch put it in the message.
  const loose = FCM.parseTwitchGifs('x|id|https://media.giphy.com/media/id/giphy.gif');
  eq(loose[0].start, -1, 'gifs: nonsense positions make a loose GIF');
  eq(FCM.parseTwitchGifs('9-3|id|https://media.giphy.com/media/id/giphy.gif')[0].start, -1,
    'gifs: a range running backwards is loose too');

  // Only GIPHY, only over https. The tag is the one place a picture address
  // comes into the feed from, and a replayed line is one nobody watched arrive.
  eq(FCM.parseTwitchGifs('0-3|id|https://evil.example/x.gif'), null,
    'gifs: an address that is not GIPHY is refused');
  eq(FCM.parseTwitchGifs('0-3|id|http://media.giphy.com/media/id/giphy.gif'), null,
    'gifs: and so is plain http');
  eq(FCM.parseTwitchGifs('0-3|id|https://giphy.com.evil.example/x.gif'), null,
    'gifs: a host that merely starts with giphy.com is not GIPHY');
  eq(FCM.parseTwitchGifs(''), null, 'gifs: no tag is no GIFs');
  eq(FCM.parseTwitchGifs('garbage'), null, 'gifs: a tag with no bars in it is nothing');
  ok(FCM.isGifUrl('https://giphy.com/gifs/abc'), 'gifs: giphy.com itself is allowed');
  ok(FCM.isGifUrl('https://media1.giphy.com/media/abc/200.gif'), 'gifs: and any of its subdomains');
  ok(!FCM.isGifUrl('javascript:alert(1)'), 'gifs: a script address is not a picture');

  // Through the IRC parser, the way it arrives: the address carries = and &,
  // neither of which may confuse the tag split.
  const line = FCM.parseIrcLine(`@display-name=Gifer;gifs=0-33|joSNxeswxuc74Juo8X|${url};id=g1 `
    + ':gifer!gifer@gifer.tmi.twitch.tv PRIVMSG #c :https://giphy.com/gifs/joSNxeswxuc74Juo8X');
  eq(FCM.parseTwitchGifs(line.tags.gifs)[0].url, url,
    'gifs: the address survives the tag parser with its query string intact');
  eq(line.tags.id, 'g1', 'gifs: and the tags after it are still read');

  // ── Watch streaks and other milestones, over IRC ──
  const streak = FCM.twitchUserNoticeSummary({
    'msg-id': 'viewermilestone', 'display-name': 'Regular',
    'msg-param-category': 'watch-streak', 'msg-param-value': '10', 'msg-param-copoReward': '450',
    'system-msg': 'Regular watched 10 consecutive streams and sparked a watch streak!',
  });
  contains(streak, 'Regular watched 10 streams in a row', 'streak: a watch streak names the count');
  contains(streak, '+450 channel points', 'streak: and what Twitch paid for it');
  eq(FCM.twitchUserNoticeSummary({
    'msg-id': 'viewermilestone', 'display-name': 'Regular',
    'msg-param-category': 'watch-streak', 'msg-param-value': '3',
  }), 'Regular watched 3 streams in a row and sparked a watch streak!',
  'streak: and says nothing about points when Twitch paid none');
  // A milestone of a kind this has never heard of falls back to Twitch's own
  // sentence, and then to a line that at least names the category.
  eq(FCM.twitchUserNoticeSummary({
    'msg-id': 'viewermilestone', 'display-name': 'Regular',
    'msg-param-category': 'something-new', 'system-msg': 'Regular did a new thing!',
  }), 'Regular did a new thing!', 'streak: an unknown milestone uses Twitch\'s own words');
  eq(FCM.twitchUserNoticeSummary({
    'msg-id': 'viewermilestone', 'display-name': 'Regular', 'msg-param-category': 'something-new',
  }), 'Regular reached a something new milestone.', 'streak: or names the category');
  eq(FCM.twitchUserNoticeSummary({
    'msg-id': 'modiversary', 'display-name': 'Mod', 'system-msg': 'Mod has been a moderator for 2 years!',
  }), 'Mod has been a moderator for 2 years!', 'streak: a modiversary is Twitch\'s own sentence');
  eq(FCM.twitchUserNoticeSummary({ 'msg-id': 'brandnew', 'display-name': 'X', 'system-msg': 'X did it' }),
    'X did it', 'streak: any unknown notice prefers Twitch\'s sentence to "triggered"');
  eq(FCM.twitchUserNoticeSummary({ 'msg-id': 'brandnew', 'display-name': 'X' }),
    'X triggered brandnew.', 'streak: and only says "triggered" when there is nothing else');
  // The ones already handled keep their own wording.
  eq(FCM.twitchUserNoticeSummary({
    'msg-id': 'resub', 'display-name': 'Fan', 'msg-param-cumulative-months': '24',
    'system-msg': 'Fan subscribed at Tier 1. They\'ve subscribed for 24 months!',
  }), 'Fan resubscribed (24 months).', 'streak: a resub still reads the way it did');

  // ── This viewer's own subscription, off the badges ──
  const sub = (badges, info, extra) => FCM.twitchSubscriptionFromTags({
    badges, 'badge-info': info || '', ...(extra || {}),
  });
  eq(sub('subscriber/2014,premium/1', 'subscriber/14'), { tier: 2, months: 14, founder: false },
    'sub: a Tier 2 badge is 2000 plus the months, and badge-info carries the months');
  eq(sub('subscriber/3006', 'subscriber/6').tier, 3, 'sub: Tier 3 badges are 3000 plus');
  eq(sub('subscriber/6', 'subscriber/6').tier, 1, 'sub: a bare month count is Tier 1');
  eq(sub('subscriber/0', 'subscriber/1').months, 1, 'sub: the first month is a month');
  eq(sub('founder/0', 'founder/14'), { tier: 0, months: 14, founder: true },
    'sub: a founder subscribes at a tier the badge does not say');
  eq(sub('founder/0,subscriber/2003', 'subscriber/3').tier, 2,
    'sub: unless the subscriber badge is there beside it');
  eq(sub('premium/1'), null, 'sub: no subscriber badge is no subscription');
  eq(sub(''), null, 'sub: and no badges at all is none');
  eq(sub('', '', { subscriber: '1' }), { tier: 0, months: 0, founder: false },
    'sub: the subscriber flag alone says they subscribe, at a tier unknown');
  eq(sub('moderator/1,subscriber/2012', 'subscriber/12').tier, 2,
    'sub: the badge is found wherever it sits in the list');

  // ── Drawn as pictures ──
  const rsandbox = makeSandbox({
    chrome: { storage: { sync: { get: async () => ({}) } } },
    document: stubDocument(),
  });
  const R = load(rsandbox, ...SHARED, 'src/content/render.js');
  R.setViewSettings(R.DEFAULT_SETTINGS);
  const gif = { start: 0, end: 41, id: 'joSNxeswxuc74Juo8X', url };
  const drawn = R.renderMessageBody('twitch', 'https://giphy.com/gifs/joSNxeswxuc74Juo8X', { gifs: [gif] }).html;
  contains(drawn, '<a class="fcm-gif" href="https://media4.giphy.com/media/joSNxeswxuc74Juo8X/giphy.gif?cid=',
    'gifs: the GIF is drawn as a link to the picture');
  contains(drawn, '<img class="fcm-gif-img" src="https://media4.giphy.com/', 'gifs: with the picture inside it');
  contains(drawn, 'class="fcm-gif-label">GIF<', 'gifs: and a label for when pictures are off');
  contains(drawn, '&amp;ep=v1_gifs_trending', 'gifs: the address is escaped, not rewritten');
  missing(drawn, 'giphy.com/gifs/joSNxeswxuc74Juo8X<', 'gifs: the text the picture stands in for is gone');
  missing(drawn, 'fcm-link', 'gifs: and is not also drawn as a link');

  // Text around it, and an emote beside it: both are kept.
  const mixed = R.renderMessageBody('twitch', 'Kappa look XXXX wow', {
    emoteMap: { 0: { id: '25', end: 4 } },
    gifs: [{ start: 11, end: 14, id: 'x', url: 'https://media.giphy.com/media/x/giphy.gif' }],
  }).html;
  contains(mixed, 'twitch-emote', 'gifs: an emote in the same message is still an emote');
  contains(mixed, 'fcm-gif', 'gifs: and the GIF is still a GIF');
  contains(mixed, ' look ', 'gifs: the words before it survive');
  contains(mixed, ' wow', 'gifs: and the words after');
  missing(mixed, 'XXXX', 'gifs: the span it replaced does not');

  // A loose GIF goes after the words rather than nowhere.
  const tail = R.renderMessageBody('twitch', 'hello', {
    gifs: [{ start: -1, end: -1, id: 'x', url: 'https://media.giphy.com/media/x/giphy.gif' }],
  }).html;
  ok(tail.indexOf('hello') < tail.indexOf('fcm-gif'), 'gifs: a loose GIF follows the text');
  contains(R.renderMessageBody('twitch', '', {
    gifs: [{ start: -1, end: -1, id: 'x', url: 'https://media.giphy.com/media/x/giphy.gif' }],
  }).html, 'fcm-gif', 'gifs: a message that is nothing but a GIF still draws it');

  // The renderer checks the address again: nothing upstream is trusted to
  // have done it, and a bad one leaves the words as they were.
  const refused = R.renderMessageBody('twitch', 'abcd', {
    gifs: [{ start: 0, end: 3, id: 'x', url: 'https://evil.example/x.gif' }],
  }).html;
  eq(refused, 'abcd', 'gifs: an address that is not GIPHY draws nothing and keeps the text');
  const quoted = R.renderMessageBody('twitch', 'abcd', {
    gifs: [{ start: 0, end: 3, id: 'x', url: 'https://media.giphy.com/media/x"onerror="alert(1)' }],
  }).html;
  missing(quoted, '"onerror', 'gifs: a quote in the address cannot break out of the attribute');
  contains(quoted, '&quot;onerror', 'gifs: it is escaped like everything else');

  // Only Twitch has these. A Kick message handed the same field ignores it.
  missing(R.renderMessageBody('kick', 'hey', {
    gifs: [{ start: 0, end: 2, id: 'x', url: 'https://media.giphy.com/media/x/giphy.gif' }],
  }).html, 'fcm-gif', 'gifs: Kick messages carry no GIF tag and get no GIF');

  // The row is marked, so a moderator can find the GIFs in their chat.
  const row = R.buildMessageEl({
    platform: 'twitch', author: 'Gifer', text: 'x', gifs: [gif], messageId: 'g1',
  });
  contains(row.className, 'fcm-has-gif', 'gifs: a row carrying a GIF is marked');
  missing(R.buildMessageEl({ platform: 'twitch', author: 'Talker', text: 'x' }).className,
    'fcm-has-gif', 'gifs: one without is not');
};

// ── The prompts Twitch draws for this viewer alone ────────────────────────────
//
// "Share your watch streak", "share your resub": a block of words with a Share
// button in it, drawn on the site's own chat where the panel covers it. The
// button is the whole test, and everything about reading it fails closed.
suites.prompts = function () {
  const observers = [];
  const polls = [];
  const sandbox = makeSandbox({
    document: { ...stubDocument(), body: {} },
    MutationObserver: function (cb) {
      observers.push(cb);
      this.observe = () => {};
      this.disconnect = () => { this.gone = true; };
    },
    setInterval: (fn) => { polls.push(fn); return polls.length; },
    clearInterval: (id) => { polls[id - 1] = null; },
  });
  const FCM = load(sandbox, ...SHARED, 'src/content/native-events.js');

  const button = (text, aria) => ({
    nodeType: 1, textContent: text,
    getAttribute: (k) => (k === 'aria-label' ? (aria || null) : null),
    getBoundingClientRect: () => ({ width: 40, height: 20 }),
  });
  const block = (text, buttons) => ({
    nodeType: 1, innerText: text,
    querySelectorAll: (sel) => (sel === 'button' ? buttons : []),
    querySelector: () => null,
    matches: () => false,
  });

  const share = button('Share');
  const streak = FCM.readNativePrompt(block(
    'You\'ve watched 3 streams in a row!\nShare your streak with chat to earn 450 channel points\nShare\nNot now',
    [share, button('Not now')]
  ));
  ok(streak, 'prompts: a watch streak prompt is read');
  eq(streak.kind, 'streak', 'prompts: and known for what it is');
  eq(streak.text, 'You\'ve watched 3 streams in a row! Share your streak with chat to earn 450 channel points',
    'prompts: the words are kept and the buttons\' labels are not');
  ok(streak.share === share, 'prompts: the site\'s own Share button comes back to be pressed');

  // Twitch can put the dismissal first. Matching any occurrence of "share"
  // presses Don't Share and consumes the milestone without sending it (#54).
  for (const label of ["Don't Share", 'Don’t Share', 'Do not share', 'Dismiss share reminder', 'Not now']) {
    const dismiss = button(label);
    const found = FCM.readNativePrompt(block('Your watch streak is ready', [dismiss, share]));
    ok(found && found.share === share, `prompts: ${label} before Share is never selected`);
    eq(FCM.readNativePrompt(block('Your watch streak is ready', [dismiss])), null,
      `prompts: ${label} alone cannot offer a share`);
  }
  const labelledShare = button('', 'Share your watch streak');
  ok(FCM.readNativePrompt(block('Your watch streak is ready',
    [button('', 'Do not share your watch streak'), labelledShare])).share === labelledShare,
  'prompts: accessible labels distinguish Share from Do not share');

  const resub = FCM.readNativePrompt(block(
    'Your 12-month resub is ready to share\nShare\nDismiss', [button('Share'), button('Dismiss')]
  ));
  eq(resub.kind, 'resub', 'prompts: a resub prompt is a resub');
  eq(FCM.readNativePrompt(block('Tell chat something\nShare', [button('Share')])).kind, 'share',
    'prompts: anything else with a Share button is a plain share');
  eq(FCM.readNativePrompt(block('Resub ready', [button('', 'Share your resub')])).kind, 'resub',
    'prompts: a button labelled only for a screen reader still counts');

  // On a real row the buttons sit inline with the words, and innerText runs
  // them together — "...channel pointsShareNot now" — so the words are walked
  // out of the tree instead, skipping the buttons.
  {
    const text = (value) => ({ nodeType: 3, nodeValue: value });
    const el = (tag, kids, extra) => ({
      nodeType: 1, tagName: tag, childNodes: kids, ...(extra || {}),
    });
    const inlineShare = { ...button('Share'), tagName: 'BUTTON', childNodes: [text('Share')] };
    const later = { ...button('Not now'), tagName: 'BUTTON', childNodes: [text('Not now')] };
    const row = el('DIV', [
      el('SPAN', [text('You\u2019ve watched 3 streams in a row!')]),
      el('SPAN', [text('Share your streak with chat')]),
      inlineShare, later,
    ], {
      innerText: 'You\u2019ve watched 3 streams in a row!Share your streak with chatShareNot now',
      querySelectorAll: (sel) => (sel === 'button' ? [inlineShare, later] : []),
    });
    const walked = FCM.readNativePrompt(row);
    eq(walked && walked.text, 'You\u2019ve watched 3 streams in a row! Share your streak with chat',
      'prompts: on a real row the buttons\u2019 labels are walked around, not run into the words');
    eq(walked && walked.kind, 'streak', 'prompts: and the kind is still read off the words');
  }

  // Fails closed, every way.
  eq(FCM.readNativePrompt(block('someone: hello there', [button('Reply')])), null,
    'prompts: a chat line with a button that is not Share is not a prompt');
  eq(FCM.readNativePrompt(block('Regular watched 10 consecutive streams!', [])), null,
    'prompts: somebody else\'s streak has no button, so it is not a prompt');
  eq(FCM.readNativePrompt(block('Something', [button(`${'share '.repeat(20)}`)])), null,
    'prompts: a paragraph that happens to contain the word is not a button label');
  eq(FCM.readNativePrompt(block(`Share ${'x'.repeat(500)}`, [button('Share')])), null,
    'prompts: a block far too long to be a prompt is refused');
  eq(FCM.readNativePrompt(block('Share', [button('Share')])), null,
    'prompts: a Share button with no words around it is nothing to say');
  eq(FCM.readNativePrompt(null), null, 'prompts: no element is no prompt');
  eq(FCM.readNativePrompt({ nodeType: 3 }), null, 'prompts: a text node is no prompt');

  // ── The watcher, on Twitch ──
  const events = [];
  const prompts = [];
  const list = { contains: () => false };
  const column = { querySelectorAll: () => [] };
  const watcher = FCM.createNativeEventWatcher(
    { id: 'twitch', messageList: () => list, chatContainer: () => column },
    (text) => events.push(text),
    (prompt) => prompts.push(prompt),
  );
  watcher.start();
  eq(observers.length, 1, 'prompts: the list is observed');
  ok(polls.some(Boolean), 'prompts: and the column is polled for prompts drawn elsewhere');
  const added = (nodes) => observers[0]([{ addedNodes: nodes }]);

  const promptRow = block('Your 12-month resub is ready to share\nShare', [button('Share')]);
  added([promptRow]);
  eq(prompts.length, 1, 'prompts: a prompt added to the list is reported');
  eq(prompts[0].kind, 'resub', 'prompts: as what it is');
  ok(prompts[0].el === promptRow, 'prompts: with the element it was read from');
  added([promptRow]);
  eq(prompts.length, 1, 'prompts: the same prompt redrawn is not reported twice');
  added([block('viewer: nothing to share here', [])]);
  eq(prompts.length, 1, 'prompts: an ordinary row is not a prompt');

  // Redemptions still come through the same watcher, as before.
  const notice = {
    nodeType: 1, innerText: 'JRBlaze redeemed Feed your hedgehog\n50',
    matches: (sel) => sel.includes('user-notice-line'),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  added([notice]);
  eq(events, ['JRBlaze redeemed Feed your hedgehog (50 points).'],
    'prompts: a redemption row is still read as an event');
  eq(prompts.length, 1, 'prompts: and is not mistaken for a prompt');

  // A prompt drawn outside the list — above the composer — is found by the
  // poll, climbing from its Share button to the words around it.
  const outsideShare = button('Share');
  const wrapper = block('Your 24-month resub is ready to share\nShare', [outsideShare]);
  wrapper.parentElement = column;
  outsideShare.parentElement = wrapper;
  column.querySelectorAll = (sel) => (sel === 'button' ? [outsideShare] : []);
  polls.filter(Boolean).forEach((fn) => fn());
  eq(prompts.length, 2, 'prompts: a prompt outside the list is found by the poll');
  eq(prompts[1].text, 'Your 24-month resub is ready to share', 'prompts: read from the block around its button');
  polls.filter(Boolean).forEach((fn) => fn());
  eq(prompts.length, 2, 'prompts: and once only');

  const dismissOnly = button("Don't Share");
  dismissOnly.parentElement = block('Your watch streak is ready', [dismissOnly]);
  dismissOnly.parentElement.parentElement = column;
  column.querySelectorAll = () => [dismissOnly];
  polls.filter(Boolean).forEach((fn) => fn());
  eq(prompts.length, 2, 'prompts: polling does not turn a dismissal into a share reminder');

  const positive = button('Share your streak');
  positive.parentElement = block('You watched 5 streams in a row', [dismissOnly, positive]);
  positive.parentElement.parentElement = column;
  dismissOnly.parentElement = positive.parentElement;
  column.querySelectorAll = () => [dismissOnly, positive];
  polls.filter(Boolean).forEach((fn) => fn());
  ok(prompts.length === 3 && prompts[2].share === positive,
    'prompts: polling hands the affirmative streak button to the overlay');

  // One native Share action can be read through changing wrappers/text.
  const milestoneButton = button('Share');
  const milestoneRow = block('195-stream streak reached! You earned 450', [milestoneButton]);
  added([milestoneRow]);
  const milestone = prompts[prompts.length - 1];
  const count = prompts.length;
  eq(milestone.kind, 'streak', 'prompts: stream-streak wording is classified as a streak');
  added([block('You have earned an extra 450!', [milestoneButton])]);
  eq(prompts.length, count, 'prompts: changing text around one Share action is not a new reminder');
  const redrawnButton = button('Share');
  const redrawnRow = block('+450 +450 195-Stream Streak Reached', [redrawnButton]);
  added([redrawnRow]);
  eq(prompts.length, count, 'prompts: remounted milestone with reordered reward text appears once');
  ok(milestone.share === redrawnButton && milestone.el === redrawnRow,
    'prompts: the existing reminder follows the current native Share control');
  added([block('195-stream streak reached! You earned 450', [button('Share')])]);
  eq(prompts.length, count, 'prompts: identical remount also stays deduplicated');
  added([block('196-stream streak reached! You earned 450', [milestoneButton])]);
  eq(prompts.length, count + 1, 'prompts: a different milestone is offered even on a reused button');
  added([block('Your 13-month resub is ready to share', [button('Share')])]);
  eq(prompts.length, count + 2, 'prompts: a different resub still appears');
  added([block('13 months subscribed! Share your anniversary', [button('Share')])]);
  eq(prompts.length, count + 2, 'prompts: resub wording changes do not duplicate its month milestone');
  const genericButton = button('Share');
  added([block('Tell chat about your achievement!', [genericButton])]);
  const generic = prompts[prompts.length - 1];
  const genericCount = prompts.length;
  added([block('An achievement is ready to share', [genericButton])]);
  eq(prompts.length, genericCount, 'prompts: other Share notifications also deduplicate by their control');
  const genericRedraw = button('Share');
  added([block('TELL CHAT ABOUT YOUR ACHIEVEMENT!', [genericRedraw])]);
  eq(prompts.length, genericCount, 'prompts: casing and redraw do not create a second generic reminder');
  ok(generic.share === genericRedraw, 'prompts: generic reminder uses the replacement button');
  added([block('A separate achievement is ready', [button('Share')])]);
  eq(prompts.length, genericCount + 1, 'prompts: a separate generic notification is retained');
  // A clock jump beyond the former ten-minute TTL cannot revive a reminder.
  sandbox.Date = { now: () => Date.now() + 11 * 60 * 1000 };
  added([redrawnRow]);
  eq(prompts.length, genericCount + 1, 'prompts: an old milestone cannot reappear after ten minutes');
  watcher.stop();
  ok(!polls.some(Boolean), 'prompts: stopping the watcher stops the poll');
  watcher.start();
  observers[observers.length - 1]([{ addedNodes: [redrawnRow] }]);
  eq(prompts.length, genericCount + 1, 'prompts: reconnecting the same watcher retains reminder identity');
  watcher.stop();
  // A new page/channel watcher owns independent reminder state.
  const fresh = FCM.createNativeEventWatcher({ id: 'twitch', messageList: () => list }, () => {},
    prompt => prompts.push(prompt));
  fresh.start();
  observers[observers.length - 1]([{ addedNodes: [redrawnRow] }]);
  eq(prompts.length, genericCount + 2, 'prompts: another page/channel may offer its own milestone');
  fresh.stop();
  // Exercise the bound without losing identity for a still-mounted control.
  const boundedPrompts = [];
  const bounded = FCM.createNativeEventWatcher({ id: 'twitch', messageList: () => list }, () => {},
    prompt => boundedPrompts.push(prompt));
  bounded.start();
  const emitBounded = nodes => observers[observers.length - 1]([{ addedNodes: nodes }]);
  const retainedButton = button('Share');
  emitBounded([block('Original achievement ready to share', [retainedButton])]);
  for (let index = 0; index < 205; index++) {
    emitBounded([block('Separate achievement ' + index, [button('Share')])]);
  }
  eq(boundedPrompts.length, 206, 'prompts: distinct notifications survive the bounded cache');
  emitBounded([block('Changed original achievement text', [retainedButton])]);
  eq(boundedPrompts.length, 206, 'prompts: a live control remains deduplicated after text-cache pruning');
  // Polling and row observation must agree even when they read different text.
  const pollButton = button('Share');
  emitBounded([block('Share this new achievement with chat', [pollButton])]);
  pollButton.parentElement = block('Your new achievement is ready', [pollButton]);
  pollButton.parentElement.parentElement = column;
  column.querySelectorAll = () => [pollButton];
  const dual = FCM.createNativeEventWatcher({ id: 'twitch', messageList: () => list,
    chatContainer: () => column }, () => {}, prompt => boundedPrompts.push(prompt));
  bounded.stop(); dual.start();
  observers[observers.length - 1]([{ addedNodes: [block('Share this new achievement with chat', [pollButton])] }]);
  const dualCount = boundedPrompts.length;
  polls.filter(Boolean).forEach(fn => fn());
  eq(boundedPrompts.length, dualCount, 'prompts: observer and polling report one native action once');
  dual.stop();
  // A partial first render gains its milestone when Twitch fills in the card.
  const stagedButton = button('Share');
  const staged = FCM.createNativeEventWatcher({ id: 'twitch', messageList: () => list }, () => {},
    prompt => boundedPrompts.push(prompt));
  staged.start();
  const emitStaged = text => observers[observers.length - 1]([{ addedNodes: [block(text, [stagedButton])] }]);
  const stageCount = boundedPrompts.length;
  emitStaged('You have earned an extra 450!');
  emitStaged('195-stream streak reached! You earned 450');
  eq(boundedPrompts.length, stageCount + 1, 'prompts: progressively filled milestone is one reminder');
  emitStaged('196-stream streak reached! You earned 450');
  eq(boundedPrompts.length, stageCount + 2, 'prompts: filling in a milestone retains later distinct milestones');
  staged.stop();
  const beforeKick = observers.length;
  const kick = FCM.createNativeEventWatcher({ id: 'kick', messageList: () => list }, () => {},
    prompt => prompts.push(prompt));
  kick.start(); kick.stop();
  eq(observers.length, beforeKick, 'prompts: Kick never attaches the Twitch reminder reader');
};

// ── The moderation strip on a message ─────────────────────────────────────────
//
// Delete, one timeout and ban, on the row itself, for the chats this viewer
// moderates. Ban takes two presses on purpose.
suites.modstrip = function () {
  function fakeEl(tag = 'div') {
    const classes = new Set();
    const handlers = {};
    const attrs = {};
    const node = {
      tagName: tag.toUpperCase(),
      children: [], parentElement: null,
      dataset: {}, style: {}, textContent: '', title: '', type: '', innerHTML: '',
      value: '', selectionStart: 0, placeholder: '',
      clientHeight: 400, offsetHeight: 40,
      appendChild(c) { this.children.push(c); c.parentElement = this; return c; },
      addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
      removeEventListener() {},
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return k in attrs ? attrs[k] : null; },
      focus() {}, remove() {},
      closest(sel) {
        for (let n = this; n; n = n.parentElement) if (n.matchesClass(sel)) return n;
        return null;
      },
      matchesClass(sel) {
        if (sel === 'path') return this.tagName === 'PATH';
        return String(sel).split(',').some((one) => {
          const s = one.trim();
          return s.startsWith('.') && classes.has(s.slice(1));
        });
      },
      querySelector(sel) {
        for (const c of this.children) {
          if (c.matchesClass(sel)) return c;
          const deeper = c.querySelector(sel);
          if (deeper) return deeper;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        this.children.forEach((c) => { if (c.matchesClass(sel)) out.push(c); out.push(...c.querySelectorAll(sel)); });
        return out;
      },
      click() {
        (handlers.click || []).forEach((fn) => fn({
          target: this, preventDefault() {}, stopPropagation() {},
        }));
      },
      fire(type, event) { (handlers[type] || []).forEach((fn) => fn(event)); },
      setSelectionRange(a) { this.selectionStart = a; },
      // Overridable per node, and complete: the strip compares a pointer
      // against right and bottom as well as left and top.
      getBoundingClientRect() {
        const r = this.rect || { left: 0, top: 0, width: 240, height: 120 };
        return {
          left: r.left, top: r.top, width: r.width, height: r.height,
          right: r.right !== undefined ? r.right : r.left + r.width,
          bottom: r.bottom !== undefined ? r.bottom : r.top + r.height,
        };
      },
    };
    node.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
    };
    Object.defineProperty(node, 'className', {
      get: () => [...classes].join(' '),
      set: (v) => { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    });
    return node;
  }

  const timers = [];
  const sandbox = makeSandbox({
    chrome: { storage: { sync: { get: async () => ({}) } } },
    document: { createElement: (t) => fakeEl(t), createElementNS: (_, tag) => fakeEl(tag) },
    window: { getSelection: () => null },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
  });
  const FCM = load(sandbox, ...SHARED, 'src/content/render.js', 'src/content/compose.js');
  FCM.setViewSettings(FCM.DEFAULT_SETTINGS);

  const actions = [];
  const feedEl = fakeEl();
  const compose = FCM.createCompose({
    panel: fakeEl(), inputEl: fakeEl('input'), feedEl, emoteBtn: fakeEl('button'),
    toast: () => {},
    canModerate: (platform) => platform === 'twitch',
    onModerate: (platform, action, opts) => actions.push({ platform, action, opts }),
  });

  function row(platform, { messageId = 'm1' } = {}) {
    const el = fakeEl();
    el.className = 'fcm-msg';
    el.dataset.platform = platform;
    el.dataset.user = 'someone';
    el.dataset.userId = 'u1';
    if (messageId) el.dataset.msgId = messageId;
    const author = fakeEl('span');
    author.className = 'fcm-author';
    author.dataset.name = 'Someone';
    author.dataset.platform = platform;
    el.appendChild(author);
    feedEl.appendChild(el);
    return el;
  }

  const twitchRow = row('twitch');
  const bar = compose.modBarFor(twitchRow);
  ok(bar, 'modstrip: a moderator gets a strip on a row from the chat they moderate');
  const icons = strip => strip.children.map(button => button.dataset.action);
  eq(icons(bar), ['delete', 'timeout', 'ban', 'pin'], 'modstrip: delete, one timeout, ban, and a Twitch pin shortcut');
  for (const button of bar.children) {
    ok(button.querySelector('path').getAttribute('d') && !button.textContent, 'modstrip: icon only');
    eq(button.getAttribute('aria-label'), button.title, 'modstrip: accessible description matches the tooltip');
  }

  bar.children[0].click();
  eq(actions.pop(), {
    platform: 'twitch', action: 'delete', opts: { username: 'Someone', userId: 'u1', messageId: 'm1' },
  }, 'modstrip: delete acts on the message the strip is on');

  bar.children[1].click();
  eq(actions.pop(), {
    platform: 'twitch', action: 'timeout',
    opts: { seconds: 600, username: 'Someone', userId: 'u1', messageId: 'm1' },
  }, 'modstrip: the timeout is ten minutes, on that person');

  // Ban takes two presses: the first arms it and says so.
  const ban = bar.children[2];
  ban.click();
  eq(actions.length, 0, 'modstrip: one press does not ban');
  eq(ban.getAttribute('aria-label'), 'Press again to ban Someone', 'modstrip: it asks instead');
  const path = ban.querySelector('path');
  const armedIcon = path.getAttribute('d');
  ban.click();
  eq(actions.pop(), {
    platform: 'twitch', action: 'ban', opts: { username: 'Someone', userId: 'u1', messageId: 'm1' },
  }, 'modstrip: the second press bans');
  ok(path.getAttribute('d') !== armedIcon, 'modstrip: original icon returns');
  eq(ban.title, 'Ban Someone from Twitch chat', 'modstrip: normal tooltip restored');

  // Left armed, it disarms itself.
  ban.click();
  eq(path.getAttribute('d'), armedIcon, 'modstrip: armed again');
  const disarm = timers.filter((t) => t.fn).pop();
  ok(disarm && disarm.ms === 3000, 'modstrip: with a short fuse');
  disarm.fn();
  eq(ban.getAttribute('aria-label'), 'Ban Someone from Twitch chat', 'modstrip: expiry restores label');
  ok(path.getAttribute('d') !== armedIcon, 'modstrip: expiry restores icon');
  eq(actions.length, 0, 'modstrip: without banning anyone');

  // No message id — a replayed line, say — and there is nothing to delete.
  const noId = compose.modBarFor(row('twitch', { messageId: '' }));
  eq(icons(noId), ['timeout', 'ban'],
    'modstrip: a row with no message id offers no delete');

  // The other chat, which this viewer does not moderate, gets nothing.
  eq(compose.modBarFor(row('kick')), null, 'modstrip: no strip where the viewer is not a moderator');

  // And when they do moderate it, the strip is Kick's: the same three actions,
  // named for the platform the row came from, acting on Kick's own ids.
  {
    const both = [];
    const feed2 = fakeEl();
    const c2 = FCM.createCompose({
      panel: fakeEl(), inputEl: fakeEl('input'), feedEl: feed2, emoteBtn: fakeEl('button'),
      toast: () => {},
      canModerate: () => true,
      onModerate: (platform, action, opts) => both.push({ platform, action, opts }),
    });
    const kickRow = fakeEl();
    kickRow.className = 'fcm-msg';
    kickRow.dataset.platform = 'kick';
    kickRow.dataset.user = 'kickviewer';
    kickRow.dataset.userId = 'k9';
    kickRow.dataset.msgId = 'km1';
    const kickAuthor = fakeEl('span');
    kickAuthor.className = 'fcm-author';
    kickAuthor.dataset.name = 'KickViewer';
    kickAuthor.dataset.platform = 'kick';
    kickRow.appendChild(kickAuthor);
    feed2.appendChild(kickRow);

    const kickBar = c2.modBarFor(kickRow);
    ok(kickBar, 'modstrip: a Kick moderator gets the strip on a Kick row');
    eq(icons(kickBar), ['delete', 'timeout', 'ban'],
      'modstrip: with the same three actions');
    contains(kickBar.children[1].title, 'Kick',
      'modstrip: named for the platform the row is from');
    kickBar.children[1].click();
    eq(both.pop(), {
      platform: 'kick', action: 'timeout',
      opts: { seconds: 600, username: 'KickViewer', userId: 'k9', messageId: 'km1' },
    }, 'modstrip: and the action goes to Kick with Kick’s own ids');
  }

  // Hovering is what grows the strip, once, and only while the setting is on.
  const hovered = row('twitch');
  const author = hovered.querySelector('.fcm-author');
  feedEl.fire('mouseover', { target: author });
  ok(hovered.querySelector('.fcm-modbar'), 'modstrip: pointing at a row grows its strip');
  feedEl.fire('mouseover', { target: author });
  eq(hovered.querySelectorAll('.fcm-modbar').length, 1, 'modstrip: and only one');

  // Active rows share one icon group. Pointer travel inside the row does
  // not trigger per-pixel geometry reads or rebuild an armed button.
  const shortcuts = hovered.querySelector('.fcm-row-actions');
  const strip = hovered.querySelector('.fcm-modbar');
  eq(strip.parentElement === shortcuts, true, 'modstrip: same floating group as viewer actions');
  const armed = strip.querySelector('.fcm-modbar-ban');
  armed.click();
  let measurements = 0;
  strip.getBoundingClientRect = () => { measurements++; };
  for (let x = 0; x < 340; x++) feedEl.fire('mousemove', { target: strip, clientX: x, clientY: 12 });
  eq(measurements, 0, 'modstrip: no per-pixel geometry checks');
  feedEl.fire('mouseover', { target: armed });
  eq(armed.dataset.armed, '1', 'modstrip: moving among icons keeps the confirmation');
  timers.filter(t => t.fn).pop().fn();
  eq(armed.dataset.armed, '', 'modstrip: disarms without a second press');
  eq(actions.length, 0, 'modstrip: no action just by hovering');

  FCM.setViewSettings({ ...FCM.DEFAULT_SETTINGS, modHoverTools: false });
  const quiet = row('twitch');
  feedEl.fire('mouseover', { target: quiet.querySelector('.fcm-author') });
  eq(quiet.querySelector('.fcm-modbar'), null, 'modstrip: switched off, nothing grows');
  ok(compose.modBarFor(quiet), 'modstrip: though the strip itself can still be asked for');
};

// ── This viewer's own subscription, as the worker learns it ───────────────────
//
// Twitch says it twice: in the badges on USERSTATE, and — for a token carrying
// the scope — outright from Helix, which is the only one that knows a
// founder's tier. Both are merged and told to the tab once per change.
suites.subscription = function () {
  const { bootWorker, wait } = require('./background.js');

  return (async () => {
    const asked = [];
    const w = bootWorker({
      fetchImpl: async (url) => {
        asked.push(String(url));
        if (String(url).includes('/subscriptions/user')) {
          return { ok: true, json: async () => ({ data: [{ tier: '3000', is_gift: true }] }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });
    try {
      w.storage.local.fcm_auth_v1 = {
        twitch: {
          accessToken: 't', clientId: 'c', userId: '42', login: 'me',
          scopes: ['chat:read', 'user:read:subscriptions'], expiresAt: 0,
        },
      };
      w.connect();
      w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
      await wait(40);
      w.send({ cmd: 'join', platform: 'twitch', channel: 'somechannel' });
      await wait(40);
      const irc = w.socketFor('irc-ws.chat.twitch.tv');
      ok(irc, 'sub: a Twitch socket is opened');

      // The badges say Tier 2, fourteen months.
      irc.push('@badge-info=subscriber/14;badges=subscriber/2014,premium/1;mod=0;emote-sets=0 '
        + ':tmi.twitch.tv USERSTATE #somechannel\r\n');
      const first = w.last('subscription');
      ok(first, 'sub: USERSTATE tells the tab about the subscription');
      eq(first.platform, 'twitch', 'sub: on Twitch');
      eq(first.subscription, {
        subscribed: true, tier: 2, months: 14, founder: false, isGift: false, source: 'badges',
      }, 'sub: the tier and the months come off the badges');

      // The same USERSTATE again — it arrives with every message this viewer
      // sends — says nothing new.
      irc.push('@badge-info=subscriber/14;badges=subscriber/2014,premium/1;mod=0 '
        + ':tmi.twitch.tv USERSTATE #somechannel\r\n');
      eq(w.of('subscription').length, 1, 'sub: an unchanged answer is not repeated');

      // ROOMSTATE names the room, and Helix is asked. It knows better.
      irc.push('@room-id=4242 :tmi.twitch.tv ROOMSTATE #somechannel\r\n');
      await wait(40);
      const helix = w.last('subscription');
      eq(helix.subscription.tier, 3, 'sub: Helix\'s tier wins over the badge');
      eq(helix.subscription.isGift, true, 'sub: and says whether it was a gift');
      eq(helix.subscription.months, 14, 'sub: the months still come from the badges');
      eq(helix.subscription.source, 'helix', 'sub: and the answer says where it came from');
      ok(asked.some((u) => /subscriptions\/user\?broadcaster_id=4242&user_id=42/.test(u)),
        'sub: Helix was asked about this viewer in this room');

      // A reloaded page is told again, with the ready.
      w.clear();
      w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
      await wait(40);
      eq(w.last('ready').connections.twitch.subscription.tier, 3,
        'sub: the ready carries what was learnt, for a page that reloaded');

      // Leaving forgets it: the next channel is a different question.
      w.send({ cmd: 'leave', platform: 'twitch' });
      await wait(20);
      w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
      await wait(40);
      eq(w.last('ready').connections.twitch.subscription, null,
        'sub: nothing is claimed about a channel that has been left');
    } finally {
      w.teardown();
    }
  })();
};

// Without the scope, Helix is left alone and the badges answer on their own.
suites.subscriptionscope = function () {
  const { bootWorker, wait } = require('./background.js');

  return (async () => {
    const w = bootWorker();
    try {
      w.storage.local.fcm_auth_v1 = {
        twitch: { accessToken: 't', clientId: 'c', userId: '42', login: 'me', scopes: ['chat:read'], expiresAt: 0 },
      };
      w.connect();
      w.send({ cmd: 'hello', site: 'twitch', channel: 'somechannel', hints: [] });
      await wait(40);
      w.send({ cmd: 'join', platform: 'twitch', channel: 'somechannel' });
      await wait(40);
      const irc = w.socketFor('irc-ws.chat.twitch.tv');
      irc.push('@badge-info=founder/9;badges=founder/0;mod=0 :tmi.twitch.tv USERSTATE #somechannel\r\n');
      irc.push('@room-id=4242 :tmi.twitch.tv ROOMSTATE #somechannel\r\n');
      await wait(40);
      const told = w.last('subscription');
      eq(told.subscription, {
        subscribed: true, tier: 0, months: 9, founder: true, isGift: false, source: 'badges',
      }, 'sub: a founder is known to subscribe, at a tier the badges cannot say');
      ok(!w.fetchCalls.some((c) => c.url.includes('/subscriptions/user')),
        'sub: Helix is not asked with a token that lacks the scope');

      // A sub that lapses is reported as gone.
      irc.push('@badge-info=;badges=premium/1;mod=0 :tmi.twitch.tv USERSTATE #somechannel\r\n');
      eq(w.last('subscription').subscription.subscribed, false, 'sub: a lapsed sub is reported as one');
    } finally {
      w.teardown();
    }
  })();
};

// ── Kick badges, drawn ───────────────────────────────────────────────────────
//
// Kick sends a role badge as a type and a caption and no picture — its own
// chat draws these from icons built into the site — so the feed here spelled
// them out. Now they are drawn: a picture where Kick sends one, the channel's
// own badge for a subscriber, an icon for a role, and the label only for a
// type none of those cover.
suites.kickbadges = function () {
  const FCM = load(makeSandbox({ document: stubDocument() }), ...SHARED, 'src/content/render.js');

  // ── Both of Kick's lists, read together ──
  const identity = {
    badges: [
      { type: 'moderator', text: 'Moderator', sort_order: 12 },
      { type: 'subscriber', text: 'Subscriber', count: 6, sort_order: 9 },
    ],
    badges_v2: [
      {
        name: 'level', badge_type: 'global', metadata: { level: 30 },
        image_url: 'https://ext.cdn.kick.com/chat/badges/30.png', selected: true,
      },
      { name: 'nothing', badge_type: 'global' },
    ],
  };
  const list = FCM.kickBadgeList(identity);
  eq(list.length, 3, 'kickbadges: role badges and pictured badges are one list');
  eq(list[0].type, 'moderator', 'kickbadges: roles first, as Kick draws them');
  eq(list[2], { type: 'level', text: 'Level 30', image_url: 'https://ext.cdn.kick.com/chat/badges/30.png' },
    'kickbadges: a pictured badge carries its picture and a caption with the level');
  eq(FCM.kickBadgeList(null), [], 'kickbadges: no identity is no badges');
  eq(FCM.kickBadgeList({ badges: 'nope', badges_v2: [null] }), [],
    'kickbadges: a malformed identity is no badges rather than a throw');

  // ── The channel's subscriber badges ──
  const subs = FCM.kickSubscriberBadges({
    subscriber_badges: [
      { months: 1, badge_image: { src: 'https://files.kick.com/channel_subscriber_badges/1/original' } },
      { months: 6, badge_image: { src: 'https://files.kick.com/channel_subscriber_badges/6/original' } },
      { months: 3, badge_image: { src: 'http://insecure.example/3' } },
      { months: 'x', badge_image: { src: 'https://files.kick.com/9' } },
    ],
  });
  eq(subs, [
    { months: 6, url: 'https://files.kick.com/channel_subscriber_badges/6/original' },
    { months: 1, url: 'https://files.kick.com/channel_subscriber_badges/1/original' },
  ], 'kickbadges: largest months first, only https, only numbers');
  eq(FCM.kickSubscriberBadges({}), [], 'kickbadges: a channel with none has none');

  // ── Drawing them ──
  const mod = FCM.renderBadges('kick', [{ type: 'moderator', text: 'Moderator' }]);
  contains(mod, '<svg', 'kickbadges: a moderator is an icon');
  contains(mod, 'fcm-kbadge-icon-moderator', 'kickbadges: coloured by role');
  contains(mod, '<title>Moderator</title>', 'kickbadges: captioned with what Kick said');
  missing(mod, 'fcm-kbadge-moderator"', 'kickbadges: and no longer the MOD label');

  FCM.setBadges('kick', { subscriber: subs });
  const seven = FCM.renderBadges('kick', [{ type: 'subscriber', text: 'Subscriber', count: 7 }]);
  contains(seven, 'channel_subscriber_badges/6/original',
    'kickbadges: a seven-month subscriber wears the six-month badge');
  contains(seven, 'title="Subscriber (7 months)"', 'kickbadges: with the months in the tooltip');
  contains(FCM.renderBadges('kick', [{ type: 'subscriber', count: 2 }]),
    'channel_subscriber_badges/1/original', 'kickbadges: two months wears the one-month badge');
  contains(FCM.renderBadges('kick', [{ type: 'subscriber', count: 1 }]), '(1 month)',
    'kickbadges: one month, singular');

  FCM.resetPlatformView('kick');
  contains(FCM.renderBadges('kick', [{ type: 'subscriber', count: 2 }]), 'fcm-kbadge-icon-subscriber',
    'kickbadges: a channel with no badges of its own gets the star');
  eq(FCM.renderBadges('kick', [{ type: 'subscriber', count: 2 }]).includes('channel_subscriber_badges'),
    false, 'kickbadges: and nothing from the last channel');

  contains(FCM.renderBadges('kick', [{ type: 'sub_gifter', text: 'Sub Gifter', count: 60 }]),
    'data-tier="50"', 'kickbadges: a gifter is tiered by how many they gave');
  contains(FCM.renderBadges('kick', [{ type: 'sub_gifter', count: 3 }]),
    'data-tier="1"', 'kickbadges: from the first one');
  contains(FCM.renderBadges('kick', list), 'ext.cdn.kick.com/chat/badges/30.png',
    'kickbadges: a badge Kick sent a picture for is drawn from it');
  contains(FCM.renderBadges('kick', list), 'title="Level 30"', 'kickbadges: captioned with the level');
  ['broadcaster', 'vip', 'og', 'founder', 'verified', 'staff', 'sidekick'].forEach((type) => {
    contains(FCM.renderBadges('kick', [{ type }]), `fcm-kbadge-icon-${type}`,
      `kickbadges: ${type} has an icon`);
  });
  contains(FCM.renderBadges('kick', [{ type: 'trainwreckstv', text: 'Trainwreck' }]), 'TRAINWRECKSTV',
    'kickbadges: a type with no icon is still a label');

  // The OG shield's letters take their font from the stylesheet. Written as an
  // attribute holding a var(), they depended on a browser resolving a custom
  // property inside an SVG presentation attribute, which is not something to
  // count on everywhere, and the default font they fell back to may not fit.
  {
    const og = FCM.renderBadges('kick', [{ type: 'og' }]);
    contains(og, '>OG</text>', 'kickbadges: the OG shield still carries its letters');
    missing(og, 'font-family', 'kickbadges: with no font written into the markup');
    const css = fs.readFileSync(path.join(ROOT, 'src/content/overlay.css'), 'utf8');
    ok(/\.fcm-kbadge-icon-og \.fcm-kbadge-cut\s*\{[^}]*font-family:\s*var\(--fcm-mono\)/.test(css),
      'kickbadges: because the stylesheet gives them the mono face they were drawn in');
  }

  // A caption is text Kick relays from somewhere; it reaches nothing but text.
  const hostile = FCM.renderBadges('kick', [{ type: 'moderator', text: '"><img src=x onerror=alert(1)>' }]);
  missing(hostile, '<img', 'kickbadges: a hostile caption cannot put an element in the row');
  contains(hostile, '&lt;img', 'kickbadges: it is escaped');
};

// ── Clips linked in chat ─────────────────────────────────────────────────────
//
// A Twitch slug is four random words and a Kick id is a string of letters, so
// a bare clip address says nothing about what is behind it. The feed finds
// them, the worker asks the platform, and a card lands under the row.
suites.clips = function () {
  const FCM = load(makeSandbox({ document: stubDocument() }), ...SHARED, 'src/content/render.js');
  const find = FCM.findClipLinks;
  const { bootWorker, wait } = require('./background.js');

  // ── Finding them ──
  eq(find('look at this https://clips.twitch.tv/CloudySpicyPastaOneHand-p_jTKUjmLlPywWk_ lol'), [{
    platform: 'twitch',
    id: 'CloudySpicyPastaOneHand-p_jTKUjmLlPywWk_',
    url: 'https://clips.twitch.tv/CloudySpicyPastaOneHand-p_jTKUjmLlPywWk_',
  }], 'clips: a Twitch clip by its own address');
  eq(find('www.twitch.tv/bwana/clip/AbcDef-123?featured=false&filter=clips')[0].id, 'AbcDef-123',
    'clips: or under the channel, with the tracking left off');
  eq(find('https://clips.twitch.tv/embed?parent=x&clip=AbcDef-123')[0].id, 'AbcDef-123',
    'clips: or as an embed, which is not a clip called "embed"');
  eq(find('https://m.twitch.tv/bwana/clip/AbcDef-123')[0].id, 'AbcDef-123', 'clips: mobile too');
  eq(find('(kick.com/Bwana/clips/clip_01M1JENNKD1ASJQXVNMSYCGC86).'), [{
    platform: 'kick',
    id: 'clip_01M1JENNKD1ASJQXVNMSYCGC86',
    url: 'https://kick.com/bwana/clips/clip_01M1JENNKD1ASJQXVNMSYCGC86',
  }], 'clips: a Kick clip, with the sentence’s punctuation left off and the channel lowercased');
  eq(find('https://kick.com/bwana?clip=clip_01ABC&x=1')[0].id, 'clip_01ABC',
    'clips: or the channel page with the clip opened over it, as Kick’s share button copies');
  eq(find('https://www.twitch.tv/bwana kick.com/bwana clips.twitch.tv https://kick.com/bwana/videos/1'), [],
    'clips: a channel, a host and a video are not clips');
  eq(find('clips.twitch.tv/A clips.twitch.tv/A clips.twitch.tv/B clips.twitch.tv/C clips.twitch.tv/D').length, 3,
    'clips: each once, and no more than three in one message');
  eq(find(''), [], 'clips: nothing in nothing');
  eq(find(null), [], 'clips: nor in null');

  // ── The card ──
  const card = FCM.buildClipCardEl({
    platform: 'kick', url: 'https://kick.com/bwana/clips/clip_1', title: 'Helicopter <b>Fly</b>',
    thumbnail: 'https://clips.kick.com/clips/f6/clip_1/thumbnail.webp', duration: 75, channel: 'Bwana',
  });
  eq(card.href, 'https://kick.com/bwana/clips/clip_1', 'clips: the card opens the clip');
  eq(card.target, '_blank', 'clips: in a new tab');
  contains(card.className, 'fcm-clip-kick', 'clips: marked with its platform');
  contains(card.innerHTML, 'clips/f6/clip_1/thumbnail.webp', 'clips: the thumbnail');
  contains(card.innerHTML, 'Helicopter &lt;b&gt;Fly&lt;/b&gt;', 'clips: the title, escaped');
  contains(card.innerHTML, 'Kick clip · Bwana · 1:15', 'clips: whose, and how long');
  eq(FCM.buildClipCardEl({ platform: 'twitch', url: 'javascript:alert(1)', title: 'x' }), null,
    'clips: a card only ever opens an https address');
  contains(FCM.buildClipCardEl({ platform: 'twitch', url: 'https://clips.twitch.tv/x', thumbnail: 'http://evil/x.png' }).innerHTML,
    'fcm-clip-thumb-none', 'clips: a thumbnail that is not https is not drawn');
  contains(FCM.buildClipCardEl({ platform: 'twitch', url: 'https://clips.twitch.tv/x' }).innerHTML,
    '>Clip<', 'clips: a clip with no title is still called something');
  eq(FCM.buildClipCardEl(null), null, 'clips: nothing is no card');

  // ── The worker asking the platforms ──
  return (async () => {
    const w = bootWorker({
      twitchClips: {
        GoodSlug: {
          slug: 'GoodSlug', title: 'Actually... it was more', durationSeconds: 59, viewCount: 241,
          thumbnailURL: 'https://static-cdn.jtvnw.net/twitch-video-assets/x/thumb.jpg',
          broadcaster: { displayName: 'Bwana', login: 'bwana' },
        },
        OddSlug: {
          slug: 'OddSlug', title: 'x', thumbnailURL: 'https://evil.example/thumb.jpg',
        },
      },
      kickClips: {
        clip_01ABC: {
          id: 'clip_01ABC', title: 'Helicopter Fly Under Bridge', duration: 15, view_count: 3,
          thumbnail_url: 'https://clips.kick.com/clips/f6/clip_01ABC/thumbnail.webp',
          channel: { slug: 'bwana', username: 'Bwana' },
        },
      },
    });
    try {
      w.connect();
      w.send({ cmd: 'hello', site: 'kick', channel: 'bwana', hints: [] });
      await wait(30);

      w.send({ cmd: 'clip', id: 'c1', platform: 'twitch', clipId: 'GoodSlug' });
      await wait(30);
      eq(w.last('clip'), {
        type: 'clip',
        id: 'c1',
        clip: {
          platform: 'twitch', id: 'GoodSlug', url: 'https://clips.twitch.tv/GoodSlug',
          title: 'Actually... it was more',
          thumbnail: 'https://static-cdn.jtvnw.net/twitch-video-assets/x/thumb.jpg',
          duration: 59, channel: 'Bwana', views: 241,
        },
      }, 'clips: a Twitch clip is looked up over GQL and answered in full');

      w.send({ cmd: 'clip', id: 'c2', platform: 'kick', clipId: 'clip_01ABC' });
      await wait(30);
      eq(w.last('clip').clip, {
        platform: 'kick', id: 'clip_01ABC', url: 'https://kick.com/bwana/clips/clip_01ABC',
        title: 'Helicopter Fly Under Bridge',
        thumbnail: 'https://clips.kick.com/clips/f6/clip_01ABC/thumbnail.webp',
        duration: 15, channel: 'Bwana', views: 3,
      }, 'clips: a Kick clip from its record');

      w.send({ cmd: 'clip', id: 'c3', platform: 'kick', clipId: 'clip_missing' });
      await wait(30);
      eq(w.last('clip'), { type: 'clip', id: 'c3', clip: null },
        'clips: a clip Kick has nothing on is answered with nothing, not an error');

      w.send({ cmd: 'clip', id: 'c4', platform: 'twitch', clipId: 'OddSlug' });
      await wait(30);
      eq(w.last('clip').clip.thumbnail, '',
        'clips: a thumbnail off the platform’s own hosts is not passed on');

      const before = w.fetchCalls.length;
      w.send({ cmd: 'clip', id: 'c5', platform: 'twitch', clipId: 'GoodSlug' });
      await wait(30);
      eq(w.fetchCalls.length, before, 'clips: the same clip again is answered from memory');
      eq(w.last('clip').id, 'c5', 'clips: and still answered');

      w.send({ cmd: 'clip', id: 'c6', platform: 'twitch', clipId: '../evil' });
      await wait(30);
      eq(w.last('clip'), { type: 'clip', id: 'c6', clip: null },
        'clips: an id that is not an id is not asked about');
      eq(w.fetchCalls.length, before, 'clips: at all');
    } finally { w.teardown(); }
  })();
};

// ── Replaying a Kick channel's history ─────────────────────────────
//
// A Kick channel has two ids: the chatroom's, which names the Pusher room, and
// the channel's own. History is keyed by the second, and asking with the first
// is answered `200 OK` with an empty list — an answer, not an error, so nothing
// anywhere noticed that the backlog after a reload was always empty.
suites.kickhistory = function () {
  const { bootWorker, wait } = require('./background.js');

  async function joined(w) {
    w.connect();
    w.send({ cmd: 'hello', site: 'kick', channel: 'somechannel', hints: [] });
    await wait(60);
    w.send({ cmd: 'join', platform: 'kick', channel: 'somechannel' });
    await wait(80);
    const pusher = w.socketFor('pusher.com');
    pusher.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
    await wait(80);
    return pusher;
  }

  return (async () => {
    // The harness's channel record is `{ id: 9, chatroom: { id: 55 } }`, so the
    // two ids are told apart by which number the request carries.
    {
      const w = bootWorker({
        kickHistory: [
          {
            id: 'm1',
            content: 'said before you arrived',
            created_at: '2024-01-01T00:00:00Z',
            sender: { id: 3, username: 'Regular', identity: { color: '#75FD46', badges: [] } },
          },
        ],
      });
      try {
        await joined(w);
        await wait(40);
        const asked = w.fetchCalls.map((c) => c.url).filter((u) => u.includes('/messages?limit='));
        eq(asked.length, 1, 'kickhistory: the backlog is asked for once');
        ok(asked[0].includes('/channels/9/messages'),
          'kickhistory: with the channel’s own id');
        ok(!asked[0].includes('/channels/55/'),
          'kickhistory: and not the chatroom’s, which answers with an empty list');

        const rows = w.of('batch').flatMap((b) => b.rows || []);
        eq(rows.length, 1, 'kickhistory: and what came back reaches the feed');
        eq(rows[0].author, 'Regular', 'kickhistory: as the person who said it');
        eq(rows[0].history, true, 'kickhistory: marked as backlog rather than live chat');
      } finally { w.teardown(); }
    }

    // A tab reloading onto a chat that is already connected replays the same
    // way — the socket is not reopened, so the id has to have been kept.
    {
      const w = bootWorker({ kickHistory: [] });
      try {
        await joined(w);
        w.clear();
        w.fetchCalls.length = 0;
        w.send({ cmd: 'hello', site: 'kick', channel: 'somechannel', hints: [] });
        await wait(120);
        ok(w.fetchCalls.some((c) => c.url.includes('/channels/9/messages')),
          'kickhistory: a reload onto the same channel asks again, still by channel id');
      } finally { w.teardown(); }
    }
  })();
};

// ── Moderating a Kick channel ────────────────────────────────────────────────
//
// Kick will only say who *you* are in a room to the browser session that asks.
// The channel record the worker fetches describes the channel, not the person
// reading it, so it can only ever settle the broadcaster — which is why an
// ordinary moderator saw no tools at all. The page is asked instead.
suites.kickmod = function () {
  const FCM = load(makeSandbox(), ...SHARED);
  const read = FCM.readKickStanding;

  // ── Reading Kick's answer ──
  //
  // None of these field names are documented, so every plausible spelling is
  // accepted. Being generous is safe in one direction only, which is why the
  // worker never takes tools away on the strength of it.
  eq(read({ id: 7, username: 'ModPerson', is_moderator: true }),
    { known: true, canModerate: true, username: 'ModPerson' },
    'kickmod: a moderator is read, and named');
  eq(read({ id: 7, username: 'Streamer', is_broadcaster: true }).canModerate, true,
    'kickmod: so is the broadcaster of the room');
  eq(read({ id: 7, username: 'A', is_channel_owner: true }).canModerate, true,
    'kickmod: and the owner, however it is spelled');
  eq(read({ id: 7, username: 'A', is_super_admin: true }).canModerate, true,
    'kickmod: a super admin can moderate anywhere');
  eq(read({ id: 7, username: 'A', is_moderator: 'true' }).canModerate, true,
    'kickmod: a flag sent as a string still reads as one');
  eq(read({ id: 7, username: 'A', role: 'moderator' }).canModerate, true,
    'kickmod: a role named as a word');
  eq(read({ id: 7, username: 'A', roles: ['subscriber', 'Moderator'] }).canModerate, true,
    'kickmod: one among several, whatever its case');
  eq(read({ id: 7, username: 'A', badges: [{ type: 'moderator' }] }).canModerate, true,
    'kickmod: or carried as a badge, the way Kick draws one in chat');
  eq(read({ id: 7, username: 'A', chatroom: { is_moderator: true } }).canModerate, true,
    'kickmod: nested under the chatroom, as the channel record spells it');

  eq(read({ id: 7, username: 'Viewer', is_moderator: false }),
    { known: true, canModerate: false, username: 'Viewer' },
    'kickmod: an ordinary viewer is an answer, and the answer is no');
  eq(read({ id: 7, username: 'A', badges: [{ type: 'subscriber' }], roles: ['vip'] }).canModerate,
    false, 'kickmod: a badge that is not a moderator badge is not one');

  // Anything that is not an answer about somebody leaves the worker where it
  // was, rather than saying they moderate nothing.
  eq(read({ message: 'Unauthenticated.' }).known, false,
    'kickmod: no session is Kick refusing to say, not saying no');
  eq(read(null).known, false, 'kickmod: nothing is not an answer');
  eq(read('<html>').known, false, 'kickmod: nor a page that is not JSON');
  eq(read([]).known, false, 'kickmod: nor a list');
  eq(read({}).known, true, 'kickmod: an empty record is an answer about a viewer with no roles');
  eq(read({}).canModerate, false, 'kickmod: and it is no');

  // The name matters: the session that answered is not always the account the
  // extension holds a token for.
  eq(read({ id: 1, user: { username: 'Nested' }, is_moderator: true }).username, 'Nested',
    'kickmod: the name is found wherever Kick puts it');
  eq(read({ id: 1, slug: 'by-slug' }).username, 'by-slug', 'kickmod: or from the slug');
};

// The same, driven through the worker exactly as the tab drives it.
suites.kickmodworker = function () {
  const { bootWorker, wait } = require('./background.js');

  // Joins Kick and gets as far as the worker asking about this viewer.
  async function joined(w, { login = 'me' } = {}) {
    if (login) {
      w.storage.local.fcm_auth_v1 = {
        kick: { accessToken: 'k', refreshToken: 'r', login, userId: '5', expiresAt: 0 },
      };
    }
    w.connect();
    w.send({ cmd: 'hello', site: 'kick', channel: 'somechannel', hints: [] });
    await wait(60);
    w.send({ cmd: 'join', platform: 'kick', channel: 'somechannel' });
    await wait(80);
    const pusher = w.socketFor('pusher.com');
    ok(pusher, 'kickmod: a Kick socket is opened');
    pusher.push(JSON.stringify({ event: 'pusher:connection_established', data: '{}' }));
    await wait(80);
    return pusher;
  }

  return (async () => {
    // ── The ordinary case: the worker cannot find out, so the tab is asked ──
    {
      const w = bootWorker();
      try {
        await joined(w);
        const ask = w.last('needKickModerator');
        ok(ask, 'kickmod: the worker asks the tab, which is where the session is');
        eq(ask.channel, 'somechannel', 'kickmod: about the channel it just joined');
        eq(w.of('moderator').filter((m) => m.canModerate).length, 0,
          'kickmod: and claims nothing until the tab answers');

        // The tab answers, the way boot.js does.
        w.send({ cmd: 'kickModerator', channel: 'somechannel', canModerate: true, username: 'me' });
        await wait(30);
        const told = w.last('moderator');
        eq(told, { type: 'moderator', platform: 'kick', canModerate: true },
          'kickmod: and the tools are turned on for Kick when it says yes');
      } finally { w.teardown(); }
    }

    // ── An answer about a channel this tab has left ──
    {
      const w = bootWorker();
      try {
        await joined(w);
        w.clear();
        w.send({ cmd: 'kickModerator', channel: 'somewhere-else', canModerate: true, username: 'me' });
        await wait(30);
        eq(w.of('moderator').length, 0,
          'kickmod: an answer about another channel is not applied to this one');
      } finally { w.teardown(); }
    }

    // ── Signed in to kick.com as somebody else ──
    {
      const w = bootWorker();
      try {
        await joined(w, { login: 'me' });
        w.clear();
        w.send({
          cmd: 'kickModerator', channel: 'somechannel', canModerate: true, username: 'SomebodyElse',
        });
        await wait(30);
        eq(w.of('moderator').length, 0,
          'kickmod: a moderator who is not the connected account gets no tools');
        ok(w.of('sys').some((s) => /signed in as SomebodyElse/i.test(s.text)),
          'kickmod: and the feed says which two accounts disagree');
        // Said once, not on every answer.
        w.clear();
        w.send({
          cmd: 'kickModerator', channel: 'somechannel', canModerate: true, username: 'SomebodyElse',
        });
        await wait(30);
        eq(w.of('sys').length, 0, 'kickmod: and says it once, not on every answer');
      } finally { w.teardown(); }
    }

    // ── Moderating with no Kick account connected ──
    //
    // The tools act through the connected account's token, so there is nothing
    // to offer — but this is exactly the person who would wonder why.
    {
      const w = bootWorker();
      try {
        await joined(w, { login: '' });
        w.clear();
        w.send({ cmd: 'kickModerator', channel: 'somechannel', canModerate: true, username: 'me' });
        await wait(30);
        eq(w.of('moderator').length, 0, 'kickmod: no account connected means no tools');
        ok(w.of('sys').some((s) => /connect a Kick account/i.test(s.text)),
          'kickmod: and the feed says that is why');
      } finally { w.teardown(); }
    }

    // ── The worker's own try, which is the only route on a Twitch tab ──
    {
      const w = bootWorker({
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes('/channels/somechannel/me')) {
            // Only worth answering when the session actually travelled.
            eq(init && init.credentials, 'include',
              'kickmod: the worker sends the session it may have');
            return { ok: true, json: async () => ({ id: 7, username: 'me', is_moderator: true }) };
          }
          if (/kick\.com\/api\/v\d\/channels\/([^/?]+)$/.test(u)) {
            return {
              ok: true,
              json: async () => ({
                id: 9, user_id: 77, slug: 'somechannel', chatroom: { id: 55 },
                user: { username: 'somechannel' },
              }),
            };
          }
          return { ok: false, status: 404, json: async () => ({}) };
        },
      });
      try {
        await joined(w);
        eq(w.last('moderator'), { type: 'moderator', platform: 'kick', canModerate: true },
          'kickmod: an answer the worker got itself is enough');
        eq(w.of('needKickModerator').length, 0,
          'kickmod: and the tab is not asked for something already known');
      } finally { w.teardown(); }
    }

    // ── With the session cookie, the worker asks for itself ──
    //
    // Kick reads the session as a bearer token, not from the cookie jar. The
    // `cookies` permission lets the worker read the cookie kick.com set and
    // send it the way Kick's own site does, which is what makes this work
    // from a Twitch tab, where there is no kick.com page to ask.
    {
      const record = () => ({
        ok: true,
        json: async () => ({
          id: 9, user_id: 77, slug: 'somechannel', chatroom: { id: 55 },
          user: { username: 'somechannel' },
        }),
      });
      const withCookie = (whoami) => async (url, init) => {
        const u = String(url);
        const auth = init && init.headers && init.headers.Authorization;
        if (u.includes('/channels/somechannel/me')) {
          if (auth !== 'Bearer sess ion') {
            return { ok: false, status: 401, json: async () => ({ message: 'Unauthenticated.' }) };
          }
          // The real shape: a standing with no name on it.
          return { ok: true, json: async () => ({ is_moderator: true, is_broadcaster: false }) };
        }
        if (u.endsWith('/api/v1/user')) {
          if (auth !== 'Bearer sess ion') return { ok: true, json: async () => ({}) };
          return { ok: true, json: async () => ({ id: 1, username: whoami }) };
        }
        if (/kick\.com\/api\/v\d\/channels\/([^/?]+)$/.test(u)) return record();
        return { ok: false, status: 404, json: async () => ({}) };
      };

      const w = bootWorker({ cookies: { session_token: 'sess%20ion' }, fetchImpl: withCookie('me') });
      try {
        await joined(w);
        eq(w.last('moderator'), { type: 'moderator', platform: 'kick', canModerate: true },
          'kickmod: the session cookie, sent as the bearer token Kick reads, is enough');
        eq(w.of('needKickModerator').length, 0,
          'kickmod: and the tab is not asked for what the worker found out');
      } finally { w.teardown(); }

      // The name Kick does not put on the standing is read from the account,
      // so the guard against acting as somebody else still has something to
      // compare.
      const other = bootWorker({
        cookies: { session_token: 'sess%20ion' }, fetchImpl: withCookie('SomebodyElse'),
      });
      try {
        await joined(other);
        eq(other.of('moderator').filter((m) => m.canModerate).length, 0,
          'kickmod: a browser signed in as somebody else gets no tools from the worker either');
        ok(other.of('sys').some((s) => /signed in as SomebodyElse/i.test(s.text)),
          'kickmod: and the feed says so');
      } finally { other.teardown(); }

      // No cookie: exactly where things were, the tab is asked.
      const bare = bootWorker({ fetchImpl: withCookie('me') });
      try {
        await joined(bare);
        ok(bare.last('needKickModerator'), 'kickmod: without the cookie the tab is asked');
      } finally { bare.teardown(); }
    }

    // ── Never taken away ──
    //
    // The field names are undocumented guesses. A "no" built on a guess must
    // not be able to take the broadcaster's own tools off them.
    {
      const w = bootWorker();
      try {
        // The connected account is the channel: the broadcaster of the room.
        await joined(w, { login: 'somechannel' });
        eq(w.last('moderator').canModerate, true,
          'kickmod: the broadcaster is known from the channel record alone');
        w.clear();
        w.send({ cmd: 'kickModerator', channel: 'somechannel', canModerate: false, username: 'somechannel' });
        await wait(30);
        eq(w.of('moderator').length, 0,
          'kickmod: and a later "no" never takes the tools away again');
      } finally { w.teardown(); }
    }

    // ── Leaving forgets it ──
    {
      const w = bootWorker();
      try {
        await joined(w);
        w.send({ cmd: 'kickModerator', channel: 'somechannel', canModerate: true, username: 'me' });
        await wait(30);
        eq(w.last('moderator').canModerate, true, 'kickmod: moderating, then');
        w.clear();
        w.send({ cmd: 'leave', platform: 'kick' });
        await wait(30);
        eq(w.last('moderator'), { type: 'moderator', platform: 'kick', canModerate: false },
          'kickmod: leaving the channel takes the tools with it');
      } finally { w.teardown(); }
    }
  })();
};

// ── The GIF errand ───────────────────────────────────────────────────────────
//
// Twitch has no endpoint that sends a GIF, so the only thing that can post one
// is Twitch's own keyboard inside a twitch.tv document. On a Kick page there is
// no such document, so the GIF button opens one: Twitch's own popout chat for
// the channel the panel is joined to, in a window of its own, which presses the
// keyboard and stands back. Nothing here sends anything, decides anybody's
// tier, or reads a Twitch cookie — the window does what a viewer pressing the
// same button on twitch.tv would have done.
suites.giferrand = function () {
  const FCM = load(makeSandbox(), ...SHARED, 'src/content/gif-errand.js');

  // ── The address, and the name it is opened under ──
  {
    eq(FCM.gifErrandUrl('SomeStreamer'),
      'https://www.twitch.tv/popout/somestreamer/chat#fcm-gif',
      'giferrand: the address is Twitch\'s own popout chat, marked');
    eq(FCM.gifErrandUrl('#somestreamer'), 'https://www.twitch.tv/popout/somestreamer/chat#fcm-gif',
      'giferrand: an IRC channel name is a channel name');
    eq(FCM.gifErrandWindowName('SomeStreamer'), 'fcm-gif-somestreamer',
      'giferrand: the window is named for the channel, so a second press finds it');

    // The name is going into an address. normalizeChannel only trims and
    // lowercases, so anything that is not a login Twitch could have issued is
    // refused here rather than pasted into a URL and hoped for.
    [null, '', '  ', 'a', 'has space', 'slash/es', '../evil', 'quote"mark',
      'somestreamer?x=1', 'ünicode', 'x'.repeat(31)].forEach((bad) => {
      eq(FCM.gifErrandUrl(bad), null, `giferrand: ${JSON.stringify(bad)} is not a channel to open`);
      eq(FCM.gifErrandWindowName(bad), '', `giferrand: and gets no window name either`);
    });
  }

  // ── Whether this document is one of those windows ──
  {
    const site = (id, channel) => ({ id, channelFromUrl: () => channel });
    const at = (hash) => ({ hash });

    ok(FCM.isGifErrand(site('twitch', 'somestreamer'), at('#fcm-gif'), ''),
      'giferrand: the mark on the address says this window is an errand');
    ok(FCM.isGifErrand(site('twitch', 'somestreamer'), at(''), 'fcm-gif-somestreamer'),
      'giferrand: and so does the name, which is what survives Twitch rewriting the address');
    ok(!FCM.isGifErrand(site('twitch', 'somestreamer'), at(''), ''),
      'giferrand: an ordinary popout chat is an ordinary popout chat');
    ok(!FCM.isGifErrand(site('twitch', 'somestreamer'), at('#chat'), 'something-else'),
      'giferrand: a mark somebody else left is not an instruction');
    ok(!FCM.isGifErrand(site('kick', 'somestreamer'), at('#fcm-gif'), 'fcm-gif-somestreamer'),
      'giferrand: and the errand only ever runs on Twitch');
    ok(!FCM.isGifErrand(site('twitch', null), at('#fcm-gif'), 'fcm-gif-somestreamer'),
      'giferrand: a Twitch page that is not a channel has no keyboard to press');
    ok(!FCM.isGifErrand(null, at('#fcm-gif'), 'fcm-gif-somestreamer'),
      'giferrand: and a page that is neither site is not one either');
  }

  // ── Where the window goes ──
  {
    const screen = { availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080 };
    const view = (screenX, outerWidth) => ({ screenX, screenY: 100, outerWidth, outerHeight: 900 });

    // Room to the right: just outside the edge, overlapping by a few pixels so
    // it reads as attached to the window that asked.
    eq(FCM.gifWindowPlacement(view(100, 1000), screen).left, 1094,
      'giferrand: the window opens beside the one that asked for it');
    // No room to the right, room to the left.
    eq(FCM.gifWindowPlacement(view(1400, 500), screen).left, 986,
      'giferrand: and on the other side when that side is off the screen');
    // A window filling the screen: the left, which is the side neither site
    // puts its chat on and the side the merged panel is not.
    eq(FCM.gifWindowPlacement(view(0, 1920), screen).left, 0,
      'giferrand: a window with no room either side puts it clear of the chat column');
    // Never off the edge, whatever it was told.
    const off = FCM.gifWindowPlacement(view(1900, 1900), screen);
    ok(off.left >= 0 && off.left + off.width <= 1920,
      'giferrand: the window is always inside the screen');
    ok(off.top >= 0 && off.top + off.height <= 1080,
      'giferrand: top and bottom as well');
    // A screen smaller than the window it was asked for.
    const small = FCM.gifWindowPlacement(view(0, 480),
      { availLeft: 0, availTop: 0, availWidth: 480, availHeight: 400 });
    eq([small.width, small.height], [420, 400],
      'giferrand: and the window shrinks to a screen too small for it');
    // A second monitor to the left of the first has negative coordinates, and
    // clamping to zero would have thrown the window onto the wrong screen.
    const leftScreen = { availLeft: -1920, availTop: 0, availWidth: 1920, availHeight: 1080 };
    const secondary = FCM.gifWindowPlacement(view(-1800, 1000), leftScreen);
    ok(secondary.left < 0, 'giferrand: a monitor left of the main one keeps its own coordinates');

    contains(FCM.gifWindowFeatures(view(100, 1000), screen), 'popup=1',
      'giferrand: it is asked for as a window, not as a tab');
    contains(FCM.gifWindowFeatures(view(100, 1000), screen), 'width=420,height=900',
      'giferrand: enough height for the GIF search field above the picker (#53)');
    for (const available of [720, 900, 1080, 1440]) {
      const box = FCM.gifWindowPlacement(view(100, 1000), { ...screen, availHeight: available });
      eq(box.height, Math.min(900, available), `giferrand: uses available height on a ${available}px screen`);
      ok(box.top >= 0 && box.top + box.height <= available,
        `giferrand: the taller popup fits vertically on a ${available}px screen`);
    }
    eq(FCM.gifWindowPlacement(null, null).height, 900,
      'giferrand: missing screen metrics still request the taller popup');
  }

  // ── The button, on both kinds of page ──
  {
    const tier2 = { subscribed: true, tier: 2, months: 14 };
    const tier1 = { subscribed: true, tier: 1, months: 3 };
    const none = { subscribed: false, tier: 0, months: 0 };

    // On Twitch nothing has changed: the button follows the site's own picker
    // and says the same things it always said.
    eq(FCM.gifButtonState({ hostPlatform: 'twitch', pageHasGifs: true, subscription: tier2 }),
      {
        show: true,
        cross: false,
        tier: 2,
        title: 'Send a GIF — you are a Tier 2 subscriber here (14 months)',
      },
      'giferrand: on Twitch the button is what it has always been');
    eq(FCM.gifButtonState({ hostPlatform: 'twitch', pageHasGifs: false, subscription: tier2 }).show,
      false, 'giferrand: and is gone when Twitch is not showing its picker');
    contains(FCM.gifButtonState({ hostPlatform: 'twitch', pageHasGifs: true, subscription: tier1 }).title,
      'you are Tier 1', 'giferrand: a Tier 1 viewer on Twitch is told where they stand');
    contains(FCM.gifButtonState({ hostPlatform: 'twitch', pageHasGifs: true, subscription: null }).title,
      "Twitch's own GIF keyboard", 'giferrand: and a viewer nothing is known about still gets the button');

    // On Kick there is no picker to follow. What has to be true instead is that
    // Twitch chat is joined, because that is the only thing that gives the GIF
    // somewhere to land.
    const onKick = (extra) => FCM.gifButtonState({
      hostPlatform: 'kick', pageHasGifs: false, twitchChannel: 'somestreamer', ...extra,
    });
    eq(onKick({ subscription: tier2 }).show, true,
      'giferrand: on Kick the button follows the Twitch chat this panel joined');
    eq(FCM.gifButtonState({ hostPlatform: 'kick', twitchChannel: null, subscription: tier2 }).show,
      false, 'giferrand: with no Twitch chat joined there is nowhere to send a GIF, and no button');
    contains(FCM.gifButtonState({ hostPlatform: 'kick', twitchChannel: null, subscription: tier2 }).title,
      'no Twitch chat is connected',
      'giferrand: and no sentence built around a channel that is not there');
    eq(onKick({ subscription: tier2 }).cross, true,
      'giferrand: and it is marked as reaching the other site');
    eq(onKick({ subscription: tier2 }).tier, 2,
      'giferrand: the tier still lights it, because Twitch still said it');
    contains(onKick({ subscription: tier2 }).title, 'Send a GIF to somestreamer on Twitch',
      'giferrand: the title names where the GIF is going');
    contains(onKick({ subscription: tier2 }).title, 'Tier 2 subscriber there (14 months)',
      'giferrand: "there", because the perk is not on this page');
    contains(onKick({ subscription: tier2 }).title, 'whoever this browser is signed in to on Twitch',
      'giferrand: and says which account will send it, before the press rather than after');
    contains(onKick({ subscription: none }).title, 'Opens Twitch\'s own GIF keyboard',
      'giferrand: a viewer who does not subscribe is offered it anyway, for Twitch to answer');
    contains(onKick({ subscription: tier2, windowOpen: true }).title, 'bring it to the front',
      'giferrand: and while the window is open the button says what a press will do');
  }

  // ── What a press does ──
  {
    const plan = (extra) => FCM.gifClickPlan({ twitchChannel: 'somestreamer', ...extra });

    eq(plan({ subscription: { subscribed: true, tier: 3, months: 2 } }).act, 'open',
      'giferrand: a Tier 3 press opens the window');
    eq(plan({ subscription: { subscribed: true, tier: 3 } }).url,
      'https://www.twitch.tv/popout/somestreamer/chat#fcm-gif',
      'giferrand: at the marked address');
    eq(plan({ subscription: { subscribed: true, tier: 3 } }).name, 'fcm-gif-somestreamer',
      'giferrand: under the name a second press will find');

    // Never a refusal. The tier this panel knows is the connected account's,
    // and the account that sends is whichever one the browser is signed in to,
    // so turning a viewer away on the strength of the wrong account's tier
    // would be worse than opening the window and letting Twitch answer.
    eq(plan({ subscription: { subscribed: true, tier: 1 } }).act, 'open',
      'giferrand: a Tier 1 press opens it too, because Twitch is the one that decides');
    contains(plan({ subscription: { subscribed: true, tier: 1 } }).note,
      'Tier 2 and Tier 3 perk', 'giferrand: and is told what Twitch is likely to say');
    eq(plan({ subscription: { subscribed: false, tier: 0 } }).act, 'open',
      'giferrand: so does a press from somebody who does not subscribe at all');
    eq(plan({ subscription: null }).act, 'open',
      'giferrand: and one from a viewer whose standing was never reported');

    // The one thing that is genuinely nothing to do.
    eq(plan({ twitchChannel: null, subscription: null }).act, 'none',
      'giferrand: with no Twitch chat joined there is nothing to open');
    contains(plan({ twitchChannel: null }).note, 'nowhere to go',
      'giferrand: and the viewer is told why rather than watching nothing happen');

    // A window already open is raised, never reloaded: a reload would throw
    // away the GIF being picked in it.
    eq(plan({ windowOpen: true, subscription: null }).act, 'focus',
      'giferrand: a second press brings the open window to the front');
    eq(plan({ windowOpen: true, subscription: null }).url, '',
      'giferrand: and opens no address, so nothing is reloaded under the picker');
  }

  // ── The window at the other end ──
  return (async () => {
    // Only what the errand touches. There is no jsdom here, and a banner in a
    // shadow root is four elements and one listener.
    function fakeDoc() {
      const made = [];
      const node = (tag) => {
        const el = {
          tag,
          children: [],
          style: {},
          textContent: '',
          innerHTML: '',
          listeners: {},
          removed: false,
          attachShadow() { el.shadow = node('#shadow'); return el.shadow; },
          appendChild(child) { el.children.push(child); return child; },
          addEventListener(type, fn) { el.listeners[type] = fn; },
          remove() { el.removed = true; },
        };
        made.push(el);
        return el;
      };
      const body = node('body');
      return { doc: { createElement: node, body }, made, body };
    }
    const bannerLine = (made) => made.find((el) => el.tag === 'span');

    function fakeWin(loc) {
      return {
        name: 'fcm-gif-somestreamer',
        closed: false,
        closeCalls: 0,
        close() { this.closeCalls++; this.closed = true; },
        location: { pathname: loc || '/popout/somestreamer/chat', search: '', hash: '#fcm-gif' },
        history: { replaced: [], replaceState(a, b, url) { this.replaced.push(url); } },
      };
    }

    // A picker that is not there yet, which is what a window that has only just
    // loaded looks like. Pressing at mount is why the errand waits at all.
    function slowSite(appearAfter, opts = {}) {
      let asked = 0;
      let pickerOpen = false;
      const button = { clicks: 0, click() { this.clicks++; pickerOpen = true; }, parentElement: null };
      const tab = { clicks: 0, click() { this.clicks++; }, parentElement: null };
      return {
        button,
        tab,
        asked: () => asked,
        id: 'twitch',
        channelFromUrl: () => 'somestreamer',
        emotePickerButton() { asked++; return asked > appearAfter ? button : null; },
        gifTab() { return pickerOpen && !opts.noTab ? tab : null; },
      };
    }

    // sites.js supplies openNativeGifKeyboard, which is the half that is shared
    // with the button on a Twitch page and is not rewritten for this.
    const F = load(makeSandbox({
      location: { hostname: 'www.twitch.tv', pathname: '/popout/somestreamer/chat' },
      document: { body: {}, querySelector: () => null, querySelectorAll: () => [] },
      window: {},
    }), ...SHARED, 'src/content/sites.js', 'src/content/gif-errand.js');

    {
      const { doc, made } = fakeDoc();
      const win = fakeWin();
      const site = slowSite(2);
      const result = await F.runGifErrand(site, { document: doc, window: win });

      eq(result, { ok: true, reason: 'gifs' },
        'giferrand: the errand ends on the GIFs tab, which is the whole errand');
      eq(site.button.clicks, 1, 'giferrand: Twitch\'s own picker button is pressed, once');
      eq(site.tab.clicks, 1, 'giferrand: and then its GIFs tab');
      ok(site.asked() > 2,
        'giferrand: after waiting for a picker a freshly loaded window had not drawn yet');

      // Both marks are spent, so a reload of this window is an ordinary visit.
      eq(win.name, '', 'giferrand: the window name is cleared, so nothing presses twice');
      eq(win.history.replaced, ['/popout/somestreamer/chat'],
        'giferrand: and the mark is taken off the address');

      const line = bannerLine(made);
      contains(line.innerHTML, 'Pick a GIF',
        'giferrand: the window says what it is for, on the window rather than behind it');
      contains(line.innerHTML, 'somestreamer', 'giferrand: and names the channel it will post to');
      const note = made.find((el) => el.tag === 'small');
      contains(note.textContent, 'signed in to on Twitch',
        'giferrand: and says which account is about to post, where it can be read');
    }

    // A window Twitch never draws a chat box in — signed out, most often.
    {
      const { doc, made } = fakeDoc();
      const win = fakeWin();
      const result = await F.runGifErrand(slowSite(0, {}), {
        document: doc, window: win, pickerWaitMs: 40,
      });
      eq(result.ok, true, 'giferrand: a picker that is there is pressed straight away');
      const { doc: doc2, made: made2 } = fakeDoc();
      const gone = { id: 'twitch', channelFromUrl: () => 'somestreamer', emotePickerButton: () => null };
      const out = await F.runGifErrand(gone, { document: doc2, window: fakeWin(), pickerWaitMs: 40 });
      eq(out, { ok: false, reason: 'no-picker' },
        'giferrand: a window with no chat box in it gives up rather than waiting forever');
      contains(bannerLine(made2).innerHTML, 'Signing in to Twitch',
        'giferrand: and says the thing that is usually wrong');
      ok(made.length > 0 && made2.length > 0, 'giferrand: both windows still drew their banner');
    }

    // The picker opens, and there is no GIFs tab on it. That is what a channel
    // with GIFs switched off looks like — and also what a tab that was slow
    // looks like, so it is never stated as the channel's setting.
    {
      const { doc, made } = fakeDoc();
      const result = await F.runGifErrand(slowSite(0, { noTab: true }), {
        document: doc, window: fakeWin(), pickerWaitMs: 40,
      });
      eq(result.reason, 'picker', 'giferrand: the picker opening is still the picker opening');
      contains(bannerLine(made).innerHTML, 'looks like this too',
        'giferrand: and a missing GIFs tab is never reported as the channel having switched them off');
    }

    // The Close button. A window this script opened closes; a tab reached some
    // other way cannot be closed by a script, and says so rather than looking
    // broken.
    {
      const { doc, made } = fakeDoc();
      const win = fakeWin();
      await F.runGifErrand(slowSite(0), { document: doc, window: win, pickerWaitMs: 40 });
      const close = made.find((el) => el.tag === 'button');
      close.listeners.click();
      eq(win.closeCalls, 1, 'giferrand: Close closes the window the panel opened');

      const { doc: doc2, made: made2 } = fakeDoc();
      const stuck = fakeWin();
      stuck.close = () => {};
      await F.runGifErrand(slowSite(0), { document: doc2, window: stuck, pickerWaitMs: 40 });
      made2.find((el) => el.tag === 'button').listeners.click();
      await new Promise((r) => setTimeout(r, 220));
      contains(bannerLine(made2).innerHTML, 'cannot close',
        'giferrand: and a tab that cannot be closed by script says so instead');
    }

    // ── The two things the packaging has to keep true ──
    {
      const boot = fs.readFileSync(path.join(ROOT, 'src/content/boot.js'), 'utf8');
      const asks = boot.indexOf('isGifErrand');
      const connects = boot.indexOf('chrome.runtime.connect');
      ok(asks > 0 && connects > 0 && asks < connects,
        'giferrand: boot.js asks whether this is an errand before it opens a port');

      const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
      const js = manifest.content_scripts[0].js;
      ok(js.indexOf('src/content/gif-errand.js') > -1
        && js.indexOf('src/content/gif-errand.js') < js.indexOf('src/content/boot.js'),
        'giferrand: and the manifest loads it before boot.js, so there is something to ask');
    }
  })();
};

// ── Cheering through the site's own chat box ─────────────────────────────────
//
// Twitch has no endpoint that spends Bits, so a Cheer is typed into Twitch's
// own composer and submitted there. The only acknowledgement either site gives
// is emptying that box, and a Cheer is the slowest thing to get one: Twitch
// validates the Bits on its own server first. A fixed 140ms glance called that
// a failure, put the Bits message back in the panel's box and told the viewer
// it had not gone out — for a Cheer that had. And the Enter it pressed again to
// hurry things along was a second submit of a message that spends money.
suites.cheersend = function () {
  return (async () => {
    // A textarea, because that path needs no editor faking: the real Twitch
    // composer is a Slate contenteditable, and both are read by readComposer.
    function page({ clearAfter = 0, sendButton = true } = {}) {
      const proto = {};
      Object.defineProperty(proto, 'value', {
        configurable: true,
        get() { return this._v || ''; },
        set(v) { this._v = v; },
      });
      const events = [];
      const box = {
        tagName: 'TEXTAREA',
        _v: '',
        disabled: false,
        isContentEditable: false,
        style: {},
        parentElement: null,
        get value() { return this._v; },
        set value(v) { this._v = v; },
        focus() { doc.activeElement = box; },
        click() {},
        setSelectionRange() {},
        dispatchEvent(e) { events.push(e.type); return true; },
      };
      const button = {
        disabled: false,
        clicks: 0,
        click() {
          button.clicks++;
          // The site takes its own time to clear its box, which is the only way
          // it ever says yes.
          if (clearAfter >= 0) setTimeout(() => { box._v = ''; }, clearAfter);
        },
      };
      const doc = { activeElement: null, body: {} };
      const sandbox = makeSandbox({
        document: doc,
        window: { HTMLTextAreaElement: { prototype: proto }, HTMLInputElement: { prototype: proto } },
        Event: function (type) { this.type = type; },
        KeyboardEvent: function (type) { this.type = type; },
      });
      const F = load(sandbox, ...SHARED, 'src/content/sites.js');
      const site = {
        composer: () => box,
        sendButton: () => (sendButton ? button : null),
      };
      return { F, site, box, button, events, enters: () => events.filter((t) => t === 'keydown').length };
    }

    // ── A Cheer Twitch takes its time over ──
    {
      // 400ms: past the 140 + 160 the old check allowed, and the whole of the
      // reported bug.
      const p = page({ clearAfter: 400 });
      const r = await p.F.sendViaNativeComposer(p.site, 'Cheer100 nice play', { cheer: true });
      eq(r, { ok: true, reason: 'sent' },
        'cheersend: a Cheer the site clears its box for after 400ms is a Cheer that was sent');
      eq(p.button.clicks, 1, 'cheersend: submitted once');
      eq(p.enters(), 0, 'cheersend: and never nudged with a second Enter');
    }

    // ── A Cheer Twitch never says anything about ──
    {
      const p = page({ clearAfter: -1 });
      const r = await p.F.sendViaNativeComposer(p.site, 'Cheer100 nice play',
        { cheer: true, waitMs: 300 });
      eq(r, { ok: false, reason: 'cheer-unconfirmed' },
        'cheersend: a Cheer the site never took is reported as unconfirmed, not as refused');
      eq(p.enters(), 0,
        'cheersend: and is still never submitted twice — Bits pressed again are Bits spent again');
    }

    // ── An ordinary message the site never took ──
    {
      const p = page({ clearAfter: -1 });
      const r = await p.F.sendViaNativeComposer(p.site, 'hello everyone', { waitMs: 900 });
      eq(r, { ok: false, reason: 'not-submitted' },
        'cheersend: an ordinary message that never went out still reports not-submitted');
      eq(p.enters(), 1,
        'cheersend: and does get the one extra Enter, which costs nothing when it is only words');
    }

    // ── An ordinary message the site takes at once ──
    {
      const p = page({ clearAfter: 0 });
      const r = await p.F.sendViaNativeComposer(p.site, 'hello everyone');
      eq(r, { ok: true, reason: 'sent' }, 'cheersend: the ordinary quick send is unchanged');
      eq(p.enters(), 0, 'cheersend: and needs no Enter at all when the button did the work');
    }
  })();
};

// ── Replying without saying the name twice ───────────────────────────────────
//
// Twitch writes the name in itself on a threaded reply: what comes back down
// the socket already begins "@name ". So the "@name " the reply menu typed into
// the composer is the second one, and everyone in the channel reads it twice.
// It comes off the copy Twitch is sent and off nothing else — Kick's endpoint
// has no reply field at all, so there the mention is the only thing addressing
// anybody, and the box keeps what the viewer actually typed.
suites.replymention = function () {
  const FCM = load(makeSandbox(), ...SHARED);

  eq(FCM.dropLeadingMention('@Bob nice clip', 'Bob'), 'nice clip',
    'replymention: the name Twitch will write in again comes off the front');
  eq(FCM.dropLeadingMention('@bob nice clip', 'Bob'), 'nice clip',
    'replymention: whatever case it was typed in');
  eq(FCM.dropLeadingMention('  @Bob   nice clip', 'Bob'), 'nice clip',
    'replymention: and whatever spacing');
  eq(FCM.dropLeadingMention('@Bob, nice clip', 'Bob'), 'nice clip',
    'replymention: a comma after the name goes with it');
  eq(FCM.dropLeadingMention('@Bob: nice clip', 'Bob'), 'nice clip',
    'replymention: and so does a colon');

  // Only the first, only at the front, and only that one name.
  eq(FCM.dropLeadingMention('@Bob nice clip @Bob', 'Bob'), 'nice clip @Bob',
    'replymention: a name said again later in the message is the viewer\'s own words');
  eq(FCM.dropLeadingMention('@Bob @Carol look at this', 'Bob'), '@Carol look at this',
    'replymention: and the second person is still addressed');
  eq(FCM.dropLeadingMention('nice clip @Bob', 'Bob'), 'nice clip @Bob',
    'replymention: a name that is not at the front is left where it is');
  eq(FCM.dropLeadingMention('@Bobby nice clip', 'Bob'), '@Bobby nice clip',
    'replymention: and a longer name that merely starts the same is a different person');

  // Never leave nothing behind: Twitch will not take an empty message.
  eq(FCM.dropLeadingMention('@Bob', 'Bob'), '@Bob',
    'replymention: a reply that is only the name keeps it, because nothing is not a message');
  eq(FCM.dropLeadingMention('@Bob   ', 'Bob'), '@Bob   ',
    'replymention: with nothing but space after it, the same');

  eq(FCM.dropLeadingMention('@Bob nice clip', ''), '@Bob nice clip',
    'replymention: with nobody named, nothing is taken off');
  eq(FCM.dropLeadingMention('@Bob nice clip', null), '@Bob nice clip',
    'replymention: and the same for no name at all');
  eq(FCM.dropLeadingMention('', 'Bob'), '', 'replymention: an empty message stays empty');

  // A name is a name, not a pattern.
  eq(FCM.dropLeadingMention('@a.b nice clip', 'a.b'), 'nice clip',
    'replymention: a name with a dot in it is matched as itself, not as any character');
};

// ── Twitch's GIFs control, whatever shape it is this month ───────────────────
//
// It stopped being a tab. Twitch draws Emotes and GIFs as a two-way segmented
// control now — a role="group" of <label>s, each wrapping a hidden radio — and
// nothing in it carries the word "gif" in any attribute; only the label's own
// words say which is which. Asking for role="tab" found nothing at all, so the
// GIF button opened the picker, never reached the GIFs on it, and told the
// viewer the channel had probably switched them off. Verified against a live
// signed-in Twitch chat, which is where the markup below was read.
suites.giftab = function () {
  // Only the shape gifTab() reads: the option inputs, the labels around them,
  // and whether each label is laid out.
  function picker({ gifs = true, laidOut = true, oldTab = false } = {}) {
    const label = (text, shown) => {
      const el = { tagName: 'LABEL', textContent: text, getClientRects: () => (shown ? [{}] : []) };
      el.input = { closest: (sel) => (sel === 'label' ? el : null) };
      return el;
    };
    const emotes = label('Emotes', true);
    const gifLabel = gifs ? label('GIFs', laidOut) : null;
    const inputs = [emotes.input].concat(gifLabel ? [gifLabel.input] : []);
    const tab = oldTab
      ? {
        tagName: 'DIV', textContent: 'GIFs',
        getAttribute: (k) => (k === 'aria-label' ? 'GIFs' : null),
        getClientRects: () => [{}],
      }
      : null;
    const doc = {
      querySelector: (sel) => (tab && sel.includes('aria-label*="gif"') ? tab : null),
      querySelectorAll: (sel) => {
        if (sel.includes('emote-picker-top-tab')) return inputs;
        if (sel.includes('role="tab"')) return tab ? [tab] : [];
        return [];
      },
    };
    const FCM = load(makeSandbox({ document: doc, window: {} }), ...SHARED, 'src/content/sites.js');
    return { site: FCM.SITES.twitch, gifLabel, tab };
  }

  {
    const p = picker();
    const found = p.site.gifTab();
    ok(found === p.gifLabel, 'giftab: the GIFs half of the segmented control is found');
    eq(found && found.tagName, 'LABEL',
      'giftab: and it is the label, not the radio inside it, because the radio is not on screen');
  }

  // A channel that has switched GIFs off draws no second option at all, and
  // that has to stay a clean "no", never a guess at the Emotes one.
  {
    const p = picker({ gifs: false });
    eq(p.site.gifTab(), null, 'giftab: a picker offering only Emotes has no GIFs to reach');
  }

  // Present but not laid out is the site having finished with it.
  {
    const p = picker({ laidOut: false });
    eq(p.site.gifTab(), null, 'giftab: an option with no box on screen is not pressed');
  }

  // The shape that used to be there is still answered first, so an older
  // Twitch — or one they put back — keeps working.
  {
    const p = picker({ oldTab: true });
    ok(p.site.gifTab() === p.tab, 'giftab: a real tab, where there is one, still wins');
  }
};

// ── Runner ────────────────────────────────────────────────────────────────────

(async function main() {
  const only = process.argv[2];
  const names = only ? [only] : Object.keys(suites);

  for (const name of names) {
    if (!suites[name]) {
      console.error(`Unknown suite: ${name}. Available: ${Object.keys(suites).join(', ')}`);
      process.exit(2);
    }
    const before = failed;
    try {
      await suites[name]();
    } catch (e) {
      failed++;
      failures.push(`${name}: threw ${e.stack}`);
    }
    const mark = failed === before ? 'pass' : 'FAIL';
    console.log(`  ${mark}  ${name}`);
  }

  console.log('');
  if (failures.length) {
    console.log('Failures:');
    failures.forEach((f) => console.log(`  - ${f}`));
    console.log('');
  }
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
