// Layout contracts for slimmer controls; actual geometry is checked in-browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
function declarations(selector) {
  const css = fs.readFileSync(path.join(ROOT, 'src/content/overlay.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  return Object.fromEntries(rules.filter(rule => rule[1].trim() === selector).flatMap(rule =>
    rule[2].replace(/\/\*[\s\S]*?\*\//g, '').split(';').map(part => part.trim().split(/:(.*)/s).slice(0, 2)).filter(pair => pair.length === 2).map(([key, value]) => [key.trim(), value.trim()])));
}
function run() {
  const css = fs.readFileSync(path.join(ROOT, 'src/content/overlay.css'), 'utf8');
  const source = fs.readFileSync(path.join(ROOT, 'src/content/overlay.js'), 'utf8');
  const options = fs.readFileSync(path.join(ROOT, 'src/options/options.html'), 'utf8');
  assert.match(options, /Power-ups &amp; Rewards[\s\S]*?Send KICKs[\s\S]*?id="showNativeStats"/);
  assert.match(options, /7TV, BetterTTV and FrankerFaceZ global sets on both sites[\s\S]*7TV channel sets on both sites/);
  assert.ok(parseFloat(declarations('.fcm-icon-btn').width) >= 24, 'header controls retain usable pointer targets');
  assert.ok(parseFloat(declarations('.fcm-icon-btn').height) >= 24);
  assert.ok(parseFloat(declarations('.fcm-input')['min-height']) >= 28, 'compact composer still provides a full input line');
  assert.equal(declarations('.fcm-input')['min-width'], '0', 'input can shrink in a narrow panel');
  assert.equal(declarations('.fcm-composer-row')['min-height'], '41px', 'Twitch composer height');
  assert.equal(declarations('.fcm-root[data-host="kick"] .fcm-composer-row')['min-height'], '47px');
  assert.equal(declarations('.fcm-composer').gap, '4px', 'recent emote spacing stays intact');
  assert.match(css, /\.fcm-root\[data-host="kick"\] \.fcm-composer:has\(\.fcm-input-empty\) \.fcm-send\s*\{[^}]*display: none/);
  assert.equal(declarations('.fcm-native-chip, .fcm-emote-btn').cursor, 'pointer', 'the Kicks shortcut has a pointer at zero');
  assert.equal(declarations('.fcm-native-chip:hover, .fcm-emote-btn:hover').background, 'var(--surface3)', 'all visible shortcuts have hover feedback');
  assert.equal(declarations('.fcm-native')['flex-wrap'], 'wrap', 'long balances can wrap instead of overlapping Chat');
  assert.match(css, /\.fcm-composer button:focus-visible\s*\{[^}]*outline:/);
  assert.doesNotMatch(css, /\.fcm-native-key/, 'the legacy uppercase labels have gone');
  assert.match(source, /class="fcm-recent-emotes"[\s\S]+class="fcm-composer-row"[\s\S]+class="fcm-footer"[\s\S]+class="fcm-send"/);
  const heading = declarations('.fcm-ac-header');
  assert.deepEqual([heading.position, heading['font-size'], heading['text-transform'], heading.color],
    ['sticky', '9px', 'uppercase', 'var(--text-dim)'], 'v1.23.19 compact picker headings');
  assert.deepEqual(declarations('.fcm-ac-results .fcm-ac-header'), {}, 'no picker-specific heading override');
  assert.equal(declarations('.fcm-ac-search')['flex-wrap'], 'wrap', 'jump menu has room below search');
  assert.equal(declarations('.fcm-ac-jump').order, '1', 'jump menu follows the GIF button visually');
  assert.equal(declarations('.fcm-ac-jump').width, '100%', 'narrow panels keep a full-width category menu');
  const cell = declarations('.fcm-emote-cell img');
  assert.deepEqual(cell, { 'max-width': '28px', 'max-height': '28px', 'object-fit': 'contain' },
    'v1.23.19 keeps small emotes at their natural size and caps larger ones');
  assert.equal(declarations('.fcm-feed')['min-height'], '0', 'menus never force the feed outside its panel');
  assert.match(css, /\.fcm-section-toggle:focus-visible\s*\{[^}]*outline:/, 'disclosures remain keyboard-visible');
  assert.equal(declarations('.fcm-chip-btn')['max-width'], '100%', 'long channel controls stay inside the panel');
  assert.equal(declarations('.fcm-chip-btn > span:not(.fcm-live-dot):not(.fcm-live-pip)')['overflow-wrap'], 'break-word', 'full names can wrap without clipping');
  assert.match(source, /<details class="fcm-platform-section" open>/);
  assert.match(source, /<details class="fcm-send-section" open>/, 'existing defaults and native disclosures remain intact');
  assert.ok(source.includes('role="status" aria-live="polite"'), 'discovery notices stay announced');
  assert.equal(declarations('.fcm-send-section[open] .fcm-target-summary').display, 'none', 'only expanded routing has a duplicate summary');
  assert.equal(declarations('.fcm-send-section:not([open]) .fcm-target-summary').display, undefined, 'collapsed destinations are not hidden');
  assert.equal(declarations('.fcm-platform-notice').display, undefined, 'discovery remains visible in both states');
  console.log('Compact overlay layout and disclosure contracts passed.');
}
module.exports = { run };
if (require.main === module) run();
