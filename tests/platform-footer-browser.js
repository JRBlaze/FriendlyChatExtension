// Installed Chrome with synthetic Twitch / Kick controls in both extension modes.
// FCM_PLAYWRIGHT_PATH=<existing install> node tests/platform-footer-browser.js <output>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.FCM_PLAYWRIGHT_PATH || 'playwright');
const ROOT = path.resolve(__dirname, '..');
const output = path.resolve(process.argv[2] || 'dist/platform-chat-footer/browser');
const origin = 'http://127.0.0.1';

// Serve only local fixture files directly from disk. No listening socket or live sites.
async function serve(route) {
  const url = new URL(route.request().url());
  if (url.href === 'https://static-cdn.jtvnw.net/test-footer-icon.png') {
    return route.fulfill({ path: path.join(ROOT, 'icons/icon16.png') });
  }
  if (url.origin !== origin || !/^\/(src\/|icons\/|tests\/harness\.html$)/.test(url.pathname)) return route.abort();
  const file = path.resolve(ROOT, '.' + url.pathname);
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return route.abort();
  return route.fulfill({ path: file });
}

async function setup(platform) {
  mem.local.fcm_settings_v1 = { ...FCM.DEFAULT_SETTINGS, animations: false, autoClaimBonus: false,
    watchWhenLive: false, showRecentEmotes: true, theme: 'dark' };
  const twitch = platform === 'twitch';
  const gear = document.createElement('button');
  gear.setAttribute('aria-label', 'Chat Settings');
  if (twitch) gear.dataset.aTarget = 'chat-settings';
  else gear.dataset.testid = 'chat-settings';
  gear.textContent = '⚙';
  gear.addEventListener('click', () => { window.settingsOpened++; });
  window.settingsOpened = 0;
  document.querySelector(twitch ? '.rewards' : '.kick-btns').appendChild(gear);
  document.querySelector('[data-test-selector="bits-balance-string"]').textContent = '62';
  document.querySelector('[data-test-selector="copo-balance-string"]').textContent = '17.3K';
  document.querySelector('#kick-points').lastChild.textContent = '22.8K';
  await switchSite(platform);
  overlay.setStatus('kick', 'connected', 'example');
  // Replace the harness catalog with a fixed set so headings can be checked before searching.
  for (const site of ['twitch', 'kick']) for (const kind of ['native', 'thirdparty']) {
    overlay.setEmotes(site, kind, {}, true);
  }
  const names = Array.from({ length: 8 }, (_, i) => 'Recent' + i);
  overlay.setEmotes('twitch', 'thirdparty', Object.fromEntries(names.map(name =>
    [name, { url: location.origin + '/icons/icon48.png', source: '7TV Global' }])));
  await chrome.storage.local.set({ 'fcm_recent_emotes_v1:twitch': names,
    'fcm_recent_emotes_v1:order': names.map(name => 'twitch:' + name) });
}

async function layout(page, platform, mode) {
  const twitch = platform === 'twitch';
  const composer = page.locator('.fcm-composer');
  const button = kind => composer.locator('button[data-kind="' + kind + '"]');
  await button('settings').waitFor();
  assert.equal(await button('drops').isVisible(), false, 'idle channel has no drops');
  if (twitch) {
    await page.locator('#native-drops').evaluate(el => { el.hidden = false; });
    await button('drops').waitFor();
  }
  assert.equal(await button('bits').innerText(), twitch ? '62' : '0');
  assert.equal(await button('points').innerText(), twitch ? '17.3K' : '22.8K');
  assert.equal(await composer.locator('.fcm-input').getAttribute('data-placeholder'), 'Send a message');
  assert.equal(await composer.locator('.fcm-send').isVisible(), twitch);
  if (twitch) assert.equal(await composer.locator('.fcm-send').innerText(), 'Chat');
  await composer.locator('.fcm-recent-emote').nth(7).waitFor();
  for (const width of [240, 334]) for (const theme of ['light', 'dark']) {
    await page.evaluate(({ width, theme }) => {
      const root = document.querySelector('#friendly-chat-merge-host').shadowRoot;
      const style = root.querySelector('#size') || root.appendChild(document.createElement('style'));
      style.id = 'size';
      style.textContent = '.fcm-panel{left:20px!important;width:' + width + 'px!important}';
      overlay.applyStoredSettings({ ...mem.local.fcm_settings_v1, theme, fontSize: width === 240 ? 22 : 14 });
    }, { width, theme });
    await page.clock.fastForward(600);
    const boxes = await composer.evaluate(el => {
      const rect = node => node.getBoundingClientRect().toJSON();
      const children = selector => [...el.querySelectorAll(selector)].filter(node => node.getClientRects().length);
      const controls = selector => children(selector).map(node => ({
        name: node.dataset.kind || node.className.split(' ')[0], ...rect(node),
        icon: !!node.querySelector('svg,img'), label: node.getAttribute('aria-label') || node.title,
      }));
      return { composer: rect(el), row: rect(el.querySelector('.fcm-composer-row')),
        footer: rect(el.querySelector('.fcm-footer')), recent: children('.fcm-recent-emote').map(rect),
        input: controls('.fcm-composer-row button,.fcm-input'), buttons: controls('.fcm-footer button') };
    });
    assert.deepEqual(boxes.input.map(b => b.name), ['identity', 'fcm-input', ...(twitch ? ['cheer'] : []), 'fcm-emote-btn']);
    assert.deepEqual(boxes.buttons.map(b => b.name), twitch
      ? ['bits', 'points', 'drops', 'settings', 'fcm-send'] : ['points', 'bits', 'settings']);
    assert.ok(boxes.recent.length && boxes.recent.every(r => r.y === boxes.recent[0].y
      && r.bottom <= boxes.row.y && r.right <= boxes.composer.right));
    assert.ok(boxes.row.bottom <= boxes.footer.y && boxes.input[1].width >= 60);
    for (const group of [boxes.input, boxes.buttons]) {
      for (const [i, b] of group.entries()) {
        assert.ok(b.x >= boxes.composer.x && b.right <= boxes.composer.right, b.name + ' within composer');
        assert.ok(!i || b.x >= group[i - 1].right, b.name + ' in order, without overlap');
        if (!['fcm-input', 'fcm-send'].includes(b.name)) assert.ok(b.label && b.icon, b.name + ' is a labelled icon');
      }
    }
    if (mode === 'chrome') {
      const { x, width } = boxes.composer, y = boxes.row.y - 4;
      await page.screenshot({ path: path.join(output, platform + '-' + width + '-' + theme + '.png'),
        clip: { x, y, width, height: boxes.footer.bottom - y + 4 } });
    }
  }
  if (!twitch) {
    const kicks = button('bits');
    const source = page.locator('#kick-kicks');
    await source.evaluate(el => { el.disabled = true; });
    await page.clock.fastForward(5000);
    assert.ok(await kicks.isEnabled() && await kicks.locator('svg').isVisible());
    assert.equal(await kicks.innerText(), '0', 'a disabled readout still shows zero');
    assert.equal(await kicks.evaluate(el => getComputedStyle(el).cursor), 'pointer');
    await kicks.click();
    assert.match(await page.locator('.fcm-toast').innerText(), /Send KICKs.*unavailable/);
    assert.equal(await page.locator('.fakepanel').count(), 0, 'no fallback to a purchase or disabled control');
    await source.evaluate(el => {
      el.style.display = 'none';
      const readout = document.createElement('span');
      readout.setAttribute('aria-label', 'Kicks balance');
      readout.textContent = '42';
      el.after(readout);
    });
    await page.clock.fastForward(5000);
    assert.equal(await kicks.innerText(), '42', 'a standalone amount updates in place');
    assert.ok(await kicks.isEnabled(), 'the shortcut remains clickable with only a readout');
    await source.evaluate(el => el.nextElementSibling.remove());
    await page.clock.fastForward(5000);
    assert.equal(await kicks.innerText(), '0', 'the icon and zero stay in place without a readout');
    assert.match(await kicks.getAttribute('aria-label'), /balance unavailable/);
    assert.ok(await kicks.isEnabled());

    // Restore a real pointerdown menu separately from the disabled balance.
    await source.evaluate(el => {
      const readout = document.createElement('button');
      readout.disabled = true;
      readout.append(el.firstElementChild);
      el.before(readout);
      el.setAttribute('aria-label', 'Send KICKs');
      el.disabled = false;
      el.style.display = '';
    });
    for (const amount of ['0', '42']) {
      await source.evaluate((el, amount) => { el.previousElementSibling.querySelector('span').lastChild.textContent = amount; }, amount);
      await page.clock.fastForward(5000);
      assert.equal(await kicks.innerText(), amount);
      assert.doesNotMatch(await kicks.getAttribute('aria-label'), /unavailable/);
      if (amount === '0') await kicks.press('Enter');
      else await kicks.click();
      const menu = page.locator('.fakepanel');
      assert.equal(await menu.locator('h3').innerText(), 'Gift shop', 'Send KICKs opens at ' + amount);
      await menu.locator('button').click();
      await page.clock.fastForward(5000);
    }
    await source.evaluate(el => {
      const readout = el.previousElementSibling;
      el.append(readout.firstElementChild);
      el.firstElementChild.lastChild.textContent = '0';
      el.removeAttribute('aria-label');
      readout.remove();
      // Current live markup has no label and no kicks-balance attribute.
      // The exposed value and KicksColor icon are siblings in the shop button.
      el.type = 'button';
      el.dataset.testid = 'gift-shop-button';
      el.dataset.state = 'closed';
      const value = el.querySelector('span');
      value.dataset.testid = 'kicks-value';
      value.removeAttribute('aria-label');
      const icon = value.querySelector('svg');
      icon.setAttribute('data-ds-icon', 'KicksColor');
      el.prepend(icon);
    });
    await page.clock.fastForward(5000);
    assert.equal(await kicks.getAttribute('aria-label'), 'Send KICKs (0)', 'real zero, no unavailable fallback');
    await kicks.click();
    assert.equal(await page.locator('.fakepanel h3').innerText(), 'Gift shop', 'current Kick footer opens the gift menu');
    assert.equal(await page.locator('.fcm-panel').isVisible(), false, 'the native shop is uncovered');
    await page.locator('.fakepanel button').click();
    await page.clock.fastForward(5000);
  }
  await composer.locator('.fcm-recent-emote').first().click();
  assert.match(await composer.locator('.fcm-input').evaluate(el => el.value), /Recent/);
  assert.equal(await composer.locator('.fcm-send').isVisible(), true, 'recent emotes enable sending');
  await composer.locator('.fcm-input').fill('');
  await page.evaluate(() => document.querySelector('#friendly-chat-merge-host').shadowRoot.querySelector('#size').remove());
  if (twitch) {
    const source = 'https://static-cdn.jtvnw.net/test-footer-icon.png';
    await page.evaluate(source => {
      for (const id of ['native-identity', 'native-balances']) {
        const image = new Image();
        image.src = source;
        document.getElementById(id).prepend(image);
      }
    }, source);
    for (const kind of ['identity', 'points']) {
      const icon = button(kind).locator('img');
      await icon.waitFor();
      assert.equal(await icon.getAttribute('src'), source);
    }
  }
}

// Mirror the background message sequence, including Kick's per-message
// image hints. A visually identical replacement still restarts lazy images.
async function chatWhileBrowsing(popup) {
  const state = await popup.evaluate(el => {
    const search = el.querySelector('.fcm-ac-input');
    const grid = el.querySelector('.fcm-ac-results');
    const images = Array.from(grid.querySelectorAll('img'));
    const recent = el.getRootNode().querySelector('.fcm-recent-emote');
    const before = { top: el.scrollTop, query: search.value, caret: search.selectionStart };
    const observer = new MutationObserver(() => {});
    observer.observe(grid, { subtree: true, childList: true, attributes: true });
    for (let i = 0; i < 12; i++) {
      const name = 'Incoming' + i;
      const image = { url: location.origin + '/icons/icon48.png', source: 'Kick Channel', learned: true };
      overlay.setEmotes('kick', 'native', { [name]: image, OrderGlobal: { ...image } });
      overlay.chat({ platform: 'kick', author: 'LocalViewer', text: name,
        messageId: 'kick-' + before.query + i, timestamp: Date.now() });
      overlay.chat({ platform: 'twitch', author: 'LocalViewer', text: 'Wave',
        emoteMap: { 0: { id: '1', end: 3 } }, messageId: 'twitch-' + before.query + i, timestamp: Date.now() });
      overlay.setEmotes('twitch', 'thirdparty', { Recent0: { url: image.url, source: '7TV Global' } });
    }
    const mutations = observer.takeRecords().length;
    observer.disconnect();
    return { mutations, retained: images.length > 0 && images.every(img => grid.contains(img)),
      recent: recent.isConnected, focused: el.getRootNode().activeElement === search,
      before, after: { top: el.scrollTop, query: search.value, caret: search.selectionStart } };
  });
  assert.equal(state.mutations, 0, 'incoming chat leaves the open picker DOM untouched');
  assert.ok(state.retained && state.recent && state.focused, 'images, recent button and search focus stay in place');
  assert.deepEqual(state.after, state.before, 'chat preserves scroll, query and caret');
}

// Cross both picker fill boundaries, including a split inside one owner.
// The last image uses a separate URL so an already loaded first row cannot
// hide a failure to load an offscreen image when it becomes visible.
async function browseWholeCatalog(page, platform) {
  const names = Array.from({ length: 1601 }, (_, i) => 'Browse' + i);
  const expected = names.concat(Array.from({ length: 8 }, (_, i) => 'Recent' + i)).sort();
  await page.evaluate(({ platform, names }) => {
    const url = location.origin + '/icons/icon48.png';
    const store = Object.fromEntries(names.map((name, i) => [name, {
      owner: i < 800 ? 'Alpha' : i < 1600 ? 'Bravo' : 'Zulu',
      url: i === 1600 ? location.origin + '/icons/icon16.png?tail' : url,
    }]));
    overlay.setEmotes(platform, 'native', {
      ...store, Hidden: { url, selectable: false }, ChatOnly: { url, learned: true },
    }, true);
  }, { platform, names });

  const popup = page.locator('.fcm-ac');
  const search = popup.locator('.fcm-ac-input');
  const jump = popup.locator('.fcm-ac-search select.fcm-ac-jump');
  const headings = popup.locator('.fcm-ac-results .fcm-ac-header');
  const last = popup.locator('img[alt="Browse1600"]');
  const checkCatalog = async () => {
    assert.equal(await search.inputValue(), '');
    assert.equal(await popup.locator('.fcm-ac-count b').innerText(), String(expected.length), 'blank query shows the full catalog');
    const images = popup.locator('.fcm-emote-cell img');
    await images.nth(expected.length - 1).waitFor({ state: 'attached' });
    const rendered = await images.evaluateAll(nodes => nodes.map(img => img.alt).sort());
    assert.deepEqual(rendered, expected, 'browse includes every eligible name exactly once across owners and batches');
    assert.ok(await jump.isVisible());
    assert.equal(await jump.getAttribute('aria-label'), 'Jump to channel or category');
    assert.equal(await jump.evaluate(el => el.selectedIndex), 0, 'jump returns to the placeholder');
    assert.deepEqual((await jump.locator('option').allTextContents()).slice(1), await headings.allTextContents());
  };

  await page.locator('.fcm-emote-btn').click();
  await checkCatalog();
  await jump.focus();
  await jump.press('ArrowDown');
  assert.equal(await jump.evaluate(el => el.selectedIndex), 1);
  await jump.press('ArrowDown');
  assert.equal(await jump.evaluate(el => el.selectedIndex), 2, 'keyboard can advance past the first channel');
  const bravo = headings.filter({ hasText: /^Bravo \(800\)$/ });
  assert.ok(await bravo.evaluate(el => {
    const panel = el.closest('.fcm-ac');
    const top = panel.querySelector('.fcm-ac-search').getBoundingClientRect().bottom;
    const heading = el.getBoundingClientRect();
    return panel.scrollTop > 0 && top > panel.getBoundingClientRect().top
      && Math.abs(heading.top - top) <= 1 && heading.bottom <= panel.getBoundingClientRect().bottom;
  }), 'jump reveals the second channel below the sticky picker controls');
  await jump.press('ArrowUp');
  assert.equal(await popup.evaluate(el => el.scrollTop), 0, 'jumping back reaches the first group');
  await search.focus();
  await checkCatalog();
  await popup.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.waitForFunction(() => {
    const img = document.querySelector('#friendly-chat-merge-host').shadowRoot.querySelector('img[alt="Browse1600"]');
    return img?.complete && img.naturalWidth > 0;
  });
  assert.ok(await last.evaluate(img => {
    const popup = img.closest('.fcm-ac');
    const header = img.closest('.fcm-emote-grid').previousElementSibling;
    const box = img.getBoundingClientRect();
    return header.textContent === 'Zulu (1)'
      && popup.querySelector('.fcm-ac-header').getBoundingClientRect().bottom <= popup.querySelector('.fcm-ac-search').getBoundingClientRect().bottom
      && header.getBoundingClientRect().top >= popup.querySelector('.fcm-ac-search').getBoundingClientRect().bottom
      && box.width === 16 && box.height === 16
      && box.bottom <= popup.getBoundingClientRect().bottom
      && img.getRootNode().elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === img;
  }), 'scrolling alone reveals the final channel heading and a clickable image');
  await last.click();
  const draft = page.locator('.fcm-input');
  assert.equal(await draft.evaluate(el => el.value.trim()), 'Browse1600');

  // Close and reopen in the same task, before the old debounced filter runs.
  await search.evaluate(input => {
    const root = input.getRootNode();
    input.value = 'Browse12';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    root.querySelector('.fcm-emote-btn').click();
  });
  await page.clock.fastForward(200);
  await checkCatalog();
  await search.fill('Browse8');
  await page.clock.fastForward(200);
  assert.ok(await jump.isVisible() && await jump.isEnabled(), 'two matching channels enable the jump control');
  assert.deepEqual((await jump.locator('option').allTextContents()).slice(1), ['Alpha (11)', 'Bravo (100)']);
  await search.fill('Browse1600');
  await page.clock.fastForward(200);
  assert.equal(await popup.locator('.fcm-emote-cell').count(), 1);
  assert.equal(await jump.isVisible(), false, 'a single matching heading needs no jump control');
  await search.fill('');
  await checkCatalog();
  assert.equal(await popup.evaluate(el => el.scrollTop), 0, 'clearing search restores browsing from the top');
  await search.press('Escape');
  await draft.fill('');
  await page.evaluate(site => overlay.setEmotes(site, 'native', {}, true), platform);
}

async function pickerOrder(page, platform) {
  const twitch = platform === 'twitch';
  const host = twitch ? 'examplestreamer' : 'examplestreamer-kick';
  await page.evaluate(({ platform, host, twitch }) => {
    const url = location.origin + '/icons/icon48.png';
    overlay.applyStoredSettings({ ...mem.local.fcm_settings_v1, favouriteEmotes: ['OrderStar', 'OrderLocked'] });
    overlay.setEmotes(platform, 'native', {
      OrderLast: { owner: 'Zulu', source: 'Twitch Hype Train', url },
      OrderGlobal: { source: twitch ? 'Twitch Global' : 'Kick Global', url },
      OrderStar: { owner: 'Zulu', url },
      OrderCurrent: { owner: host, channel: true, url },
      OrderFirst: { owner: 'alpha', url },
      OrderPersonal: twitch ? { source: 'Twitch Rewards', url }
        : { source: 'Kick Collectibles', collectible: true, url },
      ...(twitch && {
        OrderPride: { owner: 'StreamWithPride', url },
        OrderPast: { owner: 'hindsight2020emotes', source: 'Twitch Rewards', url },
        OrderLove: { owner: 'Streamerluv', url },
        OrderHoliday: { owner: 'HAHAHAlidays', url },
        OrderTrain: { source: 'Twitch Hype Train', url },
        OrderLegend: { owner: 'Legendary', url },
      }),
      OrderLocked: { selectable: false, url },
    });
    // Seed providers out of order. BTTV and FFZ arrive from linked Twitch
    // when the watched page is Kick. Only globals stay in provider groups.
    for (const source of ['FFZ', 'BTTV', '7TV']) {
      overlay.setEmotes(source === '7TV' ? platform : 'twitch', 'thirdparty', {
        ['Order' + source + 'Local']: { source, channel: true, owner: twitch || source === '7TV' ? host : 'Linked', url },
        ['Order' + source + 'Global']: { source: source + ' Global', url },
      });
    }
  }, { platform, host, twitch });
  const open = page.locator('.fcm-emote-btn');
  const popup = page.locator('.fcm-ac');
  const search = popup.locator('.fcm-ac-input');
  const headings = popup.locator('.fcm-ac-results .fcm-ac-header');
  const expected = ['★ Favourites (1)', ...(twitch
    ? [host + ' · this channel (4)', 'alpha (1)', 'HAHAHAlidays (1)', 'hindsight2020emotes (1)',
      'Legendary (1)', 'Streamerluv (1)', 'StreamWithPride (1)', 'Zulu (1)']
    : ['Kick Collectibles (1)', host + ' · this channel (2)', 'Linked · this channel (2)', 'alpha (1)', 'Zulu (1)']),
    '7TV Global (1)', 'BTTV Global (1)', 'FFZ Global (1)',
    ...(twitch ? ['Twitch Global (1)', 'Twitch Hype Train (1)', 'Twitch Rewards (1)'] : ['Kick Global (1)'])];
  await open.click();
  await search.waitFor();
  assert.deepEqual(await headings.allTextContents(), expected.map(label => label.replace('7TV Global (1)', '7TV Global (9)')));
  const providers = await headings.evaluateAll(rows => rows.filter(row => /^(7TV|BTTV|FFZ) Global /.test(row.textContent)).map(row =>
    Array.from(row.nextElementSibling.querySelectorAll('img'), img => img.alt).filter(name => name.startsWith('Order')).sort()));
  assert.deepEqual(providers, [['Order7TVGlobal'], ['OrderBTTVGlobal'], ['OrderFFZGlobal']]);
  const cells = row => headings.nth(row).evaluate(el =>
    Array.from(el.nextElementSibling.querySelectorAll('img'), img => img.alt).sort());
  assert.deepEqual(await cells(twitch ? 1 : 2), twitch
    ? ['Order7TVLocal', 'OrderBTTVLocal', 'OrderCurrent', 'OrderFFZLocal'] : ['Order7TVLocal', 'OrderCurrent']);
  if (!twitch) assert.deepEqual(await cells(3), ['OrderBTTVLocal', 'OrderFFZLocal']);
  assert.equal(await headings.nth(2).evaluate(el => getComputedStyle(el).textTransform), 'uppercase');
  assert.equal(await popup.locator('.fcm-emote-cell img').first().evaluate(img => img.getBoundingClientRect().width), 28);
  assert.equal(await popup.locator('.fcm-emote-cell img').first().getAttribute('alt'), 'OrderStar');
  await popup.evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.ok(await popup.evaluate(el => el.scrollTop > 0));
  await chatWhileBrowsing(popup);
  await search.press('Escape');
  await open.click();
  assert.equal(await popup.evaluate(el => el.scrollTop), 0, 'reopening starts at favourites');
  await search.fill('zuLU');
  await page.clock.fastForward(200);
  assert.deepEqual(await headings.allTextContents(), ['★ Favourites (1)', 'Zulu (1)']);
  assert.deepEqual(await cells(1), ['OrderLast'], 'search by channel finds its reward emotes');
  await search.fill('Order');
  await page.clock.fastForward(200);
  assert.deepEqual(await headings.allTextContents(), expected);
  const jump = popup.locator('.fcm-ac-jump');
  assert.deepEqual((await jump.locator('option').allTextContents()).slice(1), expected);
  for (const label of expected.slice().reverse()) {
    await jump.selectOption({ label });
    const heading = headings.nth(expected.indexOf(label));
    assert.ok(await heading.evaluate(el => {
      const panel = el.closest('.fcm-ac');
      const top = panel.querySelector('.fcm-ac-search').getBoundingClientRect().bottom;
      const box = el.getBoundingClientRect();
      return box.top >= top - 1 && box.bottom <= panel.getBoundingClientRect().bottom + 1;
    }), 'jump reveals ' + label);
  }
  await search.focus();
  await chatWhileBrowsing(popup);
  await popup.locator('img[alt="OrderFirst"]').click();
  const draft = page.locator('.fcm-input');
  assert.equal(await draft.evaluate(el => el.value.trim()), 'OrderFirst', 'sorted search inserts the correct emote');
  const star = popup.locator('button[data-fav="OrderFFZLocal"]');
  await popup.locator('img[alt="OrderFFZLocal"]').hover();
  await star.click();
  assert.equal(await headings.first().textContent(), '★ Favourites (2)');
  assert.equal(await headings.nth(twitch ? 1 : 3).textContent(),
    twitch ? host + ' · this channel (3)' : 'Linked · this channel (1)', 'starring removes the code from its channel');
  assert.equal(await headings.last().textContent(), expected.at(-1));
  assert.equal(await popup.locator('.fcm-emote-cell img').first().getAttribute('alt'), 'OrderFFZLocal');
  await popup.evaluate(el => { el.scrollTop = 0; });
  await star.click();
  assert.deepEqual(await headings.allTextContents(), expected, 'unstar restores the channel section');
  assert.equal(await search.inputValue(), 'Order');
  assert.equal(await draft.evaluate(el => el.value.trim()), 'OrderFirst', 'starring never inserts an emote');
  await search.press('Escape');
  await draft.fill('');
}

async function menus(page, platform) {
  const twitch = platform === 'twitch';
  const button = kind => page.locator('.fcm-composer button[data-kind="' + kind + '"]');
  const routes = twitch ? { bits: 'Power-ups & Rewards', points: 'Power-ups & Rewards', cheer: 'Cheer with Bits',
    drops: 'Drops & More' } : { points: 'Channel points', bits: 'Gift shop' };
  for (const [kind, target] of Object.entries({ identity: 'Chat Identity', ...routes })) {
    await button(kind).hover();
    await button(kind).click();
    const menu = page.locator(twitch ? '.fakemenu' : '.fakepanel');
    assert.equal(await menu.locator('h3').innerText(), target);
    assert.equal(await page.locator('.fcm-panel').isVisible(), false, 'step aside for ' + target);
    await menu.locator('button').click();
    await page.clock.fastForward(5000);
  }
  await button('settings').press('Enter');
  assert.equal(await page.evaluate(() => settingsOpened), 1, 'gear activates the host settings button once');
  await page.clock.fastForward(5000);
  await page.locator('.rewards [aria-label="Chat Settings"], .kick-btns [aria-label="Chat Settings"]').evaluate(el => el.remove());
  await button('settings').waitFor({ state: 'hidden' });
  if (twitch) {
    await page.locator('#native-drops').evaluate(el => { el.hidden = true; });
    await button('drops').waitFor({ state: 'hidden' });
    await page.locator('#native-claim').evaluate(el => { el.hidden = false; });
    await button('claim').hover();
    await button('claim').click();
    await button('claim').waitFor({ state: 'hidden' });
  }
  await page.locator('.fcm-emote-btn').click();
  await page.locator('.fcm-ac-search .fcm-ac-input').waitFor();
  const gif = page.locator('.fcm-ac-search .fcm-gif-btn');
  await gif.hover();
  if (twitch) {
    await gif.click();
    const active = page.locator('#native-picker [role="tab"].on');
    await active.waitFor();
    assert.equal(await active.innerText(), 'GIFs');
  } else {
    await page.locator('.fcm-ac-input').press('Escape');
    await gif.waitFor({ state: 'hidden' });
    await page.evaluate(() => {
      window.gifActions = [];
      window.open = url => {
        gifActions.push(url);
        return { closed: false, focus() { gifActions.push('focus'); } };
      };
    });
    await page.locator('.fcm-input').fill('Keep this draft');
    for (let i = 0; i < 2; i++) {
      await page.locator('.fcm-emote-btn').click();
      await gif.click();
      await gif.waitFor({ state: 'hidden' });
    }
    assert.deepEqual(await page.evaluate(() => gifActions),
      ['https://www.twitch.tv/popout/examplestreamer/chat#fcm-gif', 'focus']);
    assert.equal(await page.locator('.fcm-input').innerText(), 'Keep this draft');
    await page.locator('.fcm-emote-btn').click();
    await gif.waitFor();
    await page.evaluate(() => overlay.setStatus('twitch', 'idle', ''));
    await gif.waitFor({ state: 'hidden' });
  }
  assert.equal(await page.locator('#sent-log').textContent(), '(none)');
}

// Drive the actual page bridge, site adapter, overlay and composer together.
// The native picker is mounted late, inert and collapsed as it is on Kick.
async function kickAccountPicker(page) {
  await page.evaluate(() => {
    window.destroyAllOverlays();
    FCM.resetChannelView();
    document.cookie = 'session_token=offline-fixture; path=/';
    FCM.currentSite = () => ({ ...FCM.SITES.kick, channelFromUrl: () => 'host' });
    window.eventsForKick = [];
    chrome.runtime.connect = () => ({
      onMessage: { addListener(fn) { window.accountEvent = fn; } },
      onDisconnect: { addListener() {} }, disconnect() {},
      postMessage(msg) { eventsForKick.push(msg); },
    });
    const local = window.fetch.bind(window);
    window.fetch = (url, init) => {
      if (url === 'https://kick.com/emotes/host') {
        return Promise.resolve(Response.json([{ slug: 'host', emotes: [{ id: 1, name: 'Local' }] }]));
      }
      if (url === 'https://kick.com/api/v2/channels/host/emotes') {
        return Promise.resolve(Response.json([{ slug: 'Zulu', emotes: [{ id: 2, name: 'Subscriber' }] }]));
      }
      return local(url, init);
    };
  });
  await page.addScriptTag({ url: origin + '/src/content/boot.js' });
  await page.waitForFunction(() => !!window.accountEvent);
  await page.evaluate(() => {
    accountEvent({ type: 'status', platform: 'kick', state: 'connected', channel: 'host' });
    accountEvent({ type: 'needKickEmotes', channel: 'host', loaded: 1 });
  });
  await page.waitForFunction(() => eventsForKick.some(e => e.cmd === 'cacheKickEmotes'));
  await page.evaluate(() => {
    const panel = document.createElement('div');
    panel.id = 'chat-emotes-picker-panel';
    panel.style.cssText = 'position:fixed;left:10px;top:40px;width:320px;height:0;overflow:hidden';
    panel.inert = true;
    panel.innerHTML = '<div id="emote-picker-section-host"><span>host</span></div>'
      + '<div id="emote-picker-section-Alpha"><span>Alpha</span>'
      + '<button data-state="closed"><img alt="Late" src="https://files.kick.com/emotes/3/fullsize"></button>'
      + '<button disabled data-state="closed"><img alt="Locked" src="https://files.kick.com/emotes/4/fullsize"></button></div>';
    document.body.appendChild(panel);
  });
  const open = page.locator('.fcm-emote-btn'), picker = page.locator('.fcm-ac');
  await open.click();
  assert.deepEqual(await picker.locator('.fcm-ac-header').allTextContents(),
    ['host · this channel (1)', 'Alpha (1)', 'Zulu (1)']);
  assert.equal(await picker.locator('img[alt="Locked"]').count(), 0);
  await picker.locator('img[alt="Late"]').click();
  assert.equal(await page.locator('.fcm-input').evaluate(el => FCM.toKickMessage(el.value.trim(), FCM.view.emotes.kick.native)),
    '[emote:3:Late]');
  await open.click();
  await page.locator('#emote-picker-section-Alpha').evaluate(el => el.remove());
  await open.click();
  assert.equal(await picker.locator('img[alt="Late"]').count(), 0, 'reopening rechecks enabled channel groups');
  assert.equal(await picker.locator('img[alt="Subscriber"]').count(), 1);
  assert.equal(await page.evaluate(() => eventsForKick.some(e => e.cmd === 'send')), false);
}

async function main() {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const scripts = [], styles = [], errors = [];
  try {
    for (const mode of ['chrome', 'firefox']) for (const platform of ['twitch', 'kick']) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await context.route('**/*', serve);
      const page = await context.newPage(), cdp = await context.newCDPSession(page);
      page.setDefaultTimeout(5000);
      page.on('pageerror', error => errors.push(error.message));
      await page.clock.install();
      await cdp.send('DOM.enable'); await cdp.send('CSS.enable'); await cdp.send('CSS.startRuleUsageTracking');
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
      await page.goto(origin + '/tests/harness.html?browser=' + mode);
      await page.waitForFunction(() => !!window.switchSite);
      await page.addStyleTag({ content: '.devbar,.meta{display:none!important}' });
      await page.evaluate(setup, platform);
      await layout(page, platform, mode);
      await browseWholeCatalog(page, platform);
      await pickerOrder(page, platform);
      await menus(page, platform);
      // The full boot fixture below replaces the overlay and its stylesheet.
      // Collect the layout's rule usage while that sheet is still attached.
      const { ruleUsage } = await cdp.send('CSS.stopRuleUsageTracking');
      for (const id of new Set(ruleUsage.filter(rule => rule.used).map(rule => rule.styleSheetId))) {
        const { text } = await cdp.send('CSS.getStyleSheetText', { styleSheetId: id });
        styles.push({ text, ranges: ruleUsage.filter(rule => rule.used && rule.styleSheetId === id)
          .map(rule => ({ start: rule.startOffset, end: rule.endOffset })) });
      }
      if (platform === 'kick') await kickAccountPicker(page);
      assert.deepEqual(errors, []);
      scripts.push(...await page.coverage.stopJSCoverage());
      await context.close();
      console.log(mode + '/' + platform + ': composer geometry, recent emotes, full picker and menu routing passed');
    }
    fs.writeFileSync(path.join(output, 'browser-coverage.json'), JSON.stringify(scripts));
    fs.writeFileSync(path.join(output, 'css-coverage.json'), JSON.stringify(styles));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
