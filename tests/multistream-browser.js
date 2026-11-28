// Real overlay and settings DOM on the local harness. All other traffic is blocked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.FCM_PLAYWRIGHT_PATH || 'playwright');
const ROOT = path.resolve(__dirname, '..');

const fixture = `
  await loadSources(Date.now());
  const platform = new URLSearchParams(location.search).get('site');
  FCM.currentSite = () => ({
    ...FCM.SITES[platform], channelFromUrl: () => 'examplestreamer',
    hints: () => [], youtubeHints: () => ['https://www.youtube.com/@examplestreamer'],
  });
  FCM.LIVE_POLL_MS = 250;
  window.streams = { other: false, youtube: false };
  window.chatPorts = [];
  chrome.runtime.connect = () => {
    const port = { closed: false, postMessage() {}, disconnect() { this.closed = true; },
      onMessage: { addListener() {} }, onDisconnect: { addListener() {} } };
    chatPorts.push(port);
    return port;
  };
  chrome.runtime.sendMessage = (request, callback) => {
    const replies = {
      multistreamStatus: { live: streams.other ? 2 : 1 },
      youtubeLinkGet: { ok: true, link: null },
      youtubeSuggest: streams.youtube ? { videoId: 'AbCdEfGhI_1' } : { error: 'not-live' },
    };
    const reply = replies[request.cmd];
    if (callback) callback(reply);
    else return Promise.resolve(reply);
  };
  await FCM.saveSettings({ watchWhenLive: false, autoClaimBonus: false, animations: false });
  const boot = document.createElement('script');
  boot.src = '/src/content/boot.js';
  document.head.append(boot);
`;

async function run(outputFile) {
  const harness = fs.readFileSync(path.join(ROOT, 'tests/harness.html'), 'utf8');
  const start = harness.lastIndexOf('<script>');
  const end = harness.indexOf('</script>', start);
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const filename = path.resolve(ROOT, '.' + pathname);
    if (!filename.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }
    try {
      if (pathname === '/tests/harness.html') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(harness.slice(0, start) + '<script type="module">' + fixture + harness.slice(end));
      } else {
        const type = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }[path.extname(filename)];
        if (type) res.setHeader('Content-Type', type);
        res.end(fs.readFileSync(filename));
      }
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const scripts = [];
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    for (const [mode, site] of [['chrome', 'twitch'], ['firefox', 'kick']]) {
      const context = await browser.newContext();
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin
          ? route.continue() : route.abort());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.coverage.startJSCoverage({ useBlockCoverage: true });
        await page.goto(origin + '/tests/harness.html?browser=' + mode + '&site=' + site);
        const overlay = page.locator('#friendly-chat-merge-host');
        const settings = page.locator('[data-act="settings"]').last();
        const checkbox = page.getByRole('checkbox', { name: /Show only when the streamer/ });
        await overlay.waitFor({ state: 'attached' });
        await settings.click();
        assert.equal(await checkbox.isChecked(), false);
        await checkbox.click();
        await overlay.waitFor({ state: 'detached' });
        assert.equal(await page.locator('.fcm-launcher').count(), 0);
        assert.equal(await page.evaluate(() => chatPorts[0].closed), true);
        await page.evaluate(() => { streams.youtube = true; });
        await overlay.waitFor({ state: 'attached' });
        await settings.click();
        assert.equal(await checkbox.isChecked(), true);
        await page.evaluate(() => { streams.youtube = false; });
        await overlay.waitFor({ state: 'detached' });
        await page.evaluate(() => { streams.other = true; });
        await overlay.waitFor({ state: 'attached' });
        await page.evaluate(() => { streams.other = false; });
        await overlay.waitFor({ state: 'detached' });
        await page.evaluate(() => FCM.saveSettings({ multistreamOnly: false, autoOpen: false }));
        await page.locator('.fcm-launcher').waitFor({ state: 'visible' });
        assert.deepEqual(errors, []);
        scripts.push(...await page.coverage.stopJSCoverage());
      } finally { await context.close(); }
    }
    fs.writeFileSync(outputFile, JSON.stringify(scripts));
    console.log('Multistream overlay and settings passed in Chromium with Chrome and simulated Firefox APIs.');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

if (require.main === module) run(path.resolve(process.argv[2])).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
