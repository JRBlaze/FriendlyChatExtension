const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.FCM_PLAYWRIGHT_PATH || 'playwright');
const ROOT = path.resolve(__dirname, '..');
const { version } = require('../manifest.json');
async function run(output) {
  fs.mkdirSync(output, { recursive: true });
  const errors = [], profiles = [], styles = [], results = [];
  const server = http.createServer((req, res) => {
    const file = path.resolve(ROOT, '.' + new URL(req.url, 'http://localhost').pathname);
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }
    try {
      let body = fs.readFileSync(file);
      if (file.endsWith('harness.html')) body = body.toString().replace('  let overlay = FCM.createOverlay({',
        '  mem.local.fcm_settings_v1={...FCM.DEFAULT_SETTINGS,autoClaimBonus:false,watchWhenLive:false,animations:false};\n  let overlay = FCM.createOverlay({');
      res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'); res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`; let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    for (const mode of ['chrome', 'firefox']) for (const touch of [false, true]) {
      const context = await browser.newContext({ viewport: { width: 1000, height: 850 }, hasTouch: touch });
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
        await page.coverage.startJSCoverage({ resetOnNavigation: false });
        const cdp = await context.newCDPSession(page);
        await cdp.send('DOM.enable'); await cdp.send('CSS.enable'); await cdp.send('CSS.startRuleUsageTracking');
        await page.goto(origin + '/tests/harness.html?browser=' + mode);
        await page.addStyleTag({ content: '.devbar{display:none!important}' });
        await page.waitForFunction(() => document.getElementById('friendly-chat-merge-host')?.shadowRoot.querySelector('style')?.textContent.includes('pointer: coarse'));
        await page.evaluate(() => {
          window.copied = [];
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => copied.push(text) } });
          const root = document.getElementById('friendly-chat-merge-host').shadowRoot;
          const size = document.createElement('style'); size.textContent = '.fcm-panel{left:20px!important;top:20px!important;width:280px!important;height:700px!important}'; root.appendChild(size);
          overlay.setModerator('twitch', false);
          for (const platform of ['twitch', 'kick', 'youtube']) overlay.chat({ platform, author: 'Reader', messageId: 'access-' + platform, text: 'Accessible ' + platform });
        });
        const host = page.locator('#friendly-chat-merge-host');
        for (const platform of ['twitch', 'kick', 'youtube']) {
          const row = host.locator(`.fcm-msg[data-msg-id="access-${platform}"]`); await row.waitFor({ state: 'attached' });
          // Optional YouTube is not connected in this network-isolated fixture.
          await row.evaluate(el => el.classList.remove('fcm-hide'));
          if (touch) {
            await row.locator('.fcm-body').tap();
          } else {
            await row.evaluate(el => {
              const before = document.createElement('button'); before.id = 'tab-start'; before.textContent = 'Keyboard test';
              el.before(before); before.focus();
            });
            await page.mouse.move(900, 800); await page.keyboard.press('Tab');
            assert.equal(await row.evaluate(el => el.getRootNode().activeElement === el), true, 'Tab reaches message without hovering');
            assert.equal(await row.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
          }
          const bar = row.locator('.fcm-row-actions'); await bar.waitFor({ state: 'visible' });
          const reply = bar.getByRole('button', { name: 'Reply', exact: true });
          if (touch) {
            const box = await reply.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44);
            await reply.tap();
          } else {
            await page.keyboard.press('Tab'); assert.equal(await reply.evaluate(el => el.getRootNode().activeElement === el), true);
            assert.equal(await reply.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
            await page.keyboard.press('Enter');
          }
          assert.match(await host.locator('.fcm-input').evaluate(el => el.value), /@Reader/);
          if (touch) await row.locator('.fcm-body').tap();
          else { await row.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); }
          const copy = bar.getByRole('button', { name: 'Copy', exact: true });
          if (touch) await copy.tap(); else await page.keyboard.press('Space');
          assert.equal(await page.evaluate(() => copied.at(-1)), 'Accessible ' + platform);
          if (!touch) await row.evaluate(el => el.previousElementSibling.remove());
        }

        await page.evaluate(() => {
          overlay.setStatus('kick', 'connected', 'examplestreamer-kick');
          overlay.setAccounts({
            twitch: { connected: true, login: 'FixtureTwitch' },
            kick: { connected: true, login: 'FixtureKick' },
          });
          window.autoSendResult = { twitch: { ok: true }, kick: { ok: true } };
          overlay.setEmotes('twitch', 'native', {
            FixtureWave: { url: 'https://static-cdn.jtvnw.net/emoticons/v2/1/default/dark/2.0' },
            FixtureParty: { url: 'https://static-cdn.jtvnw.net/emoticons/v2/2/default/dark/2.0' },
          });
          overlay.chat({ platform: 'twitch', author: 'Reader', messageId: 'copy-paste-twitch',
            text: 'FixtureWaveFixtureParty', emoteMap: { 0: { id: '1', end: 10 }, 11: { id: '2', end: 22 } } });
          overlay.chat({ platform: 'kick', author: 'Reader', messageId: 'copy-paste-emotes',
            text: '[emote:4001:somechannelPog][emote:4002:somechannelSad]' });
        });
        const cancelReply = host.locator('.fcm-reply-clear');
        if (await cancelReply.count()) await cancelReply.click();
        const input = host.locator('.fcm-input');
        const send = host.locator('.fcm-send');
        const sentCommands = () => page.evaluate(() => (window.commands || []).filter(command => command.cmd === 'send'));
        for (const [platform, id, names, expected] of [
          ['twitch', 'copy-paste-twitch', ['FixtureWave', 'FixtureParty'], 'FixtureWave FixtureParty'],
          ['kick', 'copy-paste-emotes', ['somechannelPog', 'somechannelSad'],
            '[emote:4001:somechannelPog] [emote:4002:somechannelSad]'],
        ]) {
          const prior = (await sentCommands()).length;
          const source = host.locator(`.fcm-msg[data-msg-id="${id}"] .fcm-body`);
          await source.locator('img').first().waitFor({ state: 'attached' });
          await source.click({ button: 'right' });
          await host.getByRole('button', { name: 'Copy message', exact: true }).click();
          assert.equal(await page.evaluate(() => copied.at(-1)), names.join(' '));
          await input.evaluate(el => {
            el.value = '';
            el.focus();
            const clipboardData = new DataTransfer();
            clipboardData.setData('text/plain', copied.at(-1));
            el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
          });
          assert.deepEqual(await input.locator('img.fcm-input-emote').evaluateAll(images => images.map(img => img.alt)),
            names, 'pasted names draw both emotes in the composer');
          assert.equal((await sentCommands()).length, prior, 'copy and paste do not send');
          await send.click();
          const commands = await sentCommands();
          assert.equal(commands.length, prior + 1);
          assert.deepEqual(commands.at(-1).targets, [platform]);
          assert.equal(commands.at(-1).text, expected);
        }

        for (const theme of ['dark', 'light']) {
          await page.evaluate(theme => overlay.applyStoredSettings({ ...FCM.DEFAULT_SETTINGS, theme, autoClaimBonus: false, watchWhenLive: false }), theme);
          await host.locator('.fcm-msg[data-msg-id="access-twitch"]').focus();
          await page.screenshot({ path: path.join(output, `${mode}-${touch ? 'touch' : 'keyboard'}-${theme}.png`) });
          results.push({ mode, touch, theme, width: 280, passed: true });
        }
        if (touch) {
          await input.focus();
          await page.evaluate(() => {
            const root = document.getElementById('friendly-chat-merge-host').shadowRoot;
            root.querySelector('.fcm-panel').style.setProperty('width', '240px', 'important');
            overlay.applyStoredSettings({ ...FCM.view.settings, animations: false });
            overlay.setModerator('twitch', true);
            overlay.chat({ platform: 'twitch', author: 'Mod', messageId: 'touch-mod',
              text: 'Touch to show the controls on this narrow message.' });
          });
          const row = host.locator('[data-msg-id="touch-mod"]');
          await row.waitFor();
          await page.waitForFunction(() => {
            const feed = document.getElementById('friendly-chat-merge-host').shadowRoot.querySelector('.fcm-feed');
            return feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 2;
          });
          const commands = () => page.evaluate(() => (window.commands || []).filter(c => c.cmd === 'moderate'));
          const before = await row.boundingBox();
          // A finger on the text will be directly over Pin when the buttons
          // appear. A synthetic click from the first tap must not pin anything.
          const x = before.x + before.width - 110, y = before.y + 8;
          await page.touchscreen.tap(x, y);
          const pin = row.locator('.fcm-modbar-pin');
          await pin.waitFor();
          const hit = await pin.boundingBox();
          assert.ok(x > hit.x && x < hit.x + hit.width && y > hit.y && y < hit.y + hit.height,
            JSON.stringify({ x, y, hit, before, after: await row.boundingBox() }));
          assert.equal((await commands()).length, 0);
          assert.deepEqual(await row.boundingBox(), before);
          const buttons = await row.locator('.fcm-row-actions button').evaluateAll(nodes =>
            nodes.map(node => node.getBoundingClientRect().toJSON()));
          assert.equal(buttons.length, 6);
          assert.ok(buttons.every(b => b.left >= before.x && b.right <= before.x + before.width && b.width >= 32));
          await pin.tap();
          assert.deepEqual((await commands()).map(c => c.action), ['pin']);
          assert.match(await host.locator('.fcm-toast').innerText(), /Pinning/);
          const ban = row.locator('.fcm-modbar-ban');
          await ban.tap();
          assert.equal((await commands()).length, 1);
          assert.match(await ban.getAttribute('aria-label'), /Press again to ban/);
          await ban.tap();
          assert.deepEqual((await commands()).map(c => c.action), ['pin', 'ban']);
          await row.focus();
          await page.evaluate(() => overlay.applyStoredSettings({ ...FCM.view.settings, modHoverTools: false }));
          assert.equal(await pin.isVisible(), false);
          assert.equal(await row.locator('.fcm-modbar-reply').isVisible(), true);
          await page.evaluate(() => {
            overlay.applyStoredSettings({ ...FCM.view.settings, modHoverTools: true });
            overlay.chat({ platform: 'twitch', author: 'TapUser', messageId: 'touch-name', text: 'Short' });
          });
          const nameRow = host.locator('[data-msg-id="touch-name"]');
          await nameRow.locator('.fcm-author').tap();
          await host.locator('.fcm-um').waitFor();
          assert.equal((await commands()).length, 2, 'an overlapping name tap still opens its menu');
        } else {
          await page.evaluate(() => {
            overlay.setModerator('twitch', true);
            overlay.chat({ platform: 'twitch', author: 'Viewer', messageId: 'desktop-mod', text: 'A hover test.' });
          });
          const message = host.locator('[data-msg-id="desktop-mod"]');
          await message.hover({ position: { x: 6, y: 9 } });
          await message.locator('.fcm-modbar-timeout').hover();
          await message.locator('.fcm-modbar-delete').hover();
        }
        const notes = await context.newPage(); await notes.goto(origin + '/src/releases/notes.html');
        assert.equal(await notes.locator('section h2').first().textContent(), 'Version ' + version);
        for (const version of ['1.23.12', '1.23.13', '1.23.14']) assert.equal(await notes.getByRole('heading', { name: 'Version ' + version, exact: true }).count(), 1);
        await notes.screenshot({ path: path.join(output, `${mode}-${touch ? 'touch' : 'keyboard'}-notes.png`), fullPage: true });
        profiles.push(...await page.coverage.stopJSCoverage());
        const { ruleUsage } = await cdp.send('CSS.stopRuleUsageTracking');
        for (const id of new Set(ruleUsage.filter(rule => rule.used).map(rule => rule.styleSheetId))) {
          const { text } = await cdp.send('CSS.getStyleSheetText', { styleSheetId: id });
          styles.push({ text, ranges: ruleUsage.filter(rule => rule.used && rule.styleSheetId === id).map(rule => ({ start: rule.startOffset, end: rule.endOffset })) });
        }
      } finally { await context.close(); }
    }
    assert.deepEqual(errors, []);
    const css = fs.readFileSync(path.join(ROOT, 'src/content/overlay.css'), 'utf8');
    for (const selector of ['.fcm-msg:focus-visible', '.fcm-row-actions button:focus-visible', '.fcm-row-actions button { min-width: 44px']) {
      const start = css.indexOf(selector); assert.ok(start > 0);
      assert.ok(styles.some(entry => entry.text === css && entry.ranges.some(range => range.start <= start && range.end >= start)), selector + ' exercised');
    }
    fs.writeFileSync(path.join(output, 'browser-coverage.json'), JSON.stringify(profiles));
    fs.writeFileSync(path.join(output, 'css-coverage.json'), JSON.stringify(styles));
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    console.log('Keyboard/touch and bundled notes browser checks passed in Chrome/simulated Firefox, both themes.');
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
module.exports = { run };
if (require.main === module) run(path.resolve(process.argv[2])).catch(error => { console.error(error); process.exitCode = 1; });
