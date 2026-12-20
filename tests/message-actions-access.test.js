// Keyboard/touch shortcuts without real messages, accounts or clipboard access.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, element } = require('./youtube-view.test');
async function run() {
  const { FCM, context } = fixture();
  const feed = element(), panel = element(), input = element(), handlers = new Map(), replies = [];
  const listen = feed.addEventListener.bind(feed);
  feed.addEventListener = (type, fn) => { handlers.set(type, fn); listen(type, fn); };
  let moderator = false, tools = true;
  const actions = [];
  FCM.createCompose({ panel, feedEl: feed, inputEl: input, hostPlatform: 'twitch',
    canModerate: () => moderator, modHoverTools: () => tools, onModerate: (...args) => actions.push(args), toast() {},
    onReplyTo: (...args) => replies.push(args) });
  for (const platform of ['twitch', 'kick', 'youtube']) {
    const rendered = FCM.buildMessageEl({ platform, author: 'Viewer', text: 'hello', messageId: platform });
    assert.equal(rendered.tabIndex, 0, 'messages are reachable without hovering');
    const row = element(), author = element(), body = element();
    row.className = 'fcm-msg'; row.dataset = { platform, msgId: platform };
    author.className = 'fcm-author'; author.dataset.name = 'Viewer';
    body.className = 'fcm-body'; body.appendChild({ nodeType: 3, nodeValue: 'hello', matches: () => false });
    row.appendChild(author); row.appendChild(body); feed.appendChild(row);
    let focused = 0;
    row.focus = opts => { focused++; assert.equal(opts.preventScroll, true); feed.fire('focusin', row); };
    feed.fire('focusin', row);
    assert.ok(row.querySelector('.fcm-row-actions'), 'keyboard focus creates shortcuts');
    for (const pointerType of ['mouse', 'pen', undefined]) handlers.get('pointerup')({ pointerType, target: row });
    assert.equal(focused, 0);
    handlers.get('pointerup')({ pointerType: 'touch', target: body });
    assert.equal(focused, 1);
    const controls = row.querySelector('.fcm-row-actions');
    assert.deepEqual(controls.children.map(button => button.getAttribute('aria-label')), ['Reply', 'Copy']);
    for (const btn of controls.children) {
      assert.equal(btn.children[0].tagName, 'SVG');
      assert.equal(btn.children[0].getAttribute('aria-hidden'), 'true');
      assert.ok(btn.querySelector('path').getAttribute('d'));
      assert.ok(btn.title);
      assert.equal(btn.textContent, '');
    }
    controls.children[0].fire('click'); assert.deepEqual(replies.at(-1), [platform, 'Viewer', platform]);
    controls.children[1].fire('click'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(context.copied, 'hello');
    const link = { closest: selector => selector.includes('a,button') ? link : row };
    handlers.get('pointerup')({ pointerType: 'touch', target: link });
    assert.equal(focused, 1, 'links/buttons keep their own native interaction');
    assert.equal(row.querySelectorAll('.fcm-row-actions').length, 1);
    const menu = panel.children[1];
    menu.classList.remove('fcm-hidden');
    feed.fire('click', controls);
    assert.equal(menu.classList.contains('fcm-hidden'), false, 'strip padding does not trigger row clicks');
    feed.fire('click', body);
    assert.equal(menu.classList.contains('fcm-hidden'), true, 'the rest of the row still closes the author menu');
    let prevented = 0;
    const tap = (target, cancelable = true) => handlers.get('touchend')({ target, cancelable,
      preventDefault() { prevented++; } });
    tap(body);
    tap(link);
    tap(element());
    tap(body, false);
    assert.equal(prevented, 1, 'only the tap revealing shortcuts consumes its follow-up click');

    // Only an overlapping interactive target takes priority. A name on the
    // other side of the row should leave the icons visible.
    const emote = element();
    emote.closest = selector => selector === '.fcm-msg' ? row : emote;
    controls.getBoundingClientRect = () => ({ left: 170, top: 10, right: 238, bottom: 36 });
    const over = (clientX, clientY) => handlers.get('mouseover')({ target: emote, type: 'mouseover', clientX, clientY });
    for (const [x, y] of [[160, 20], [239, 20], [180, 9], [180, 37]]) {
      over(x, y);
      assert.equal(controls.classList.contains('fcm-yield'), false);
    }
    over(187, 16);
    assert.equal(controls.classList.contains('fcm-yield'), true);
    feed.fire('focusin', row);
    assert.equal(controls.classList.contains('fcm-yield'), true, 'mousedown focus cannot redirect an author click');
    feed.fire('mouseover', body);
    assert.equal(controls.classList.contains('fcm-yield'), false);
    let detached = false;
    controls.remove = () => { detached = true; };
    row.contains = el => el === body;
    const leave = (type, relatedTarget) => handlers.get(type)({ type, target: row, relatedTarget });
    leave('mouseout', body);
    row.matches = selector => selector === '.fcm-msg' || selector === ':focus-within';
    leave('mouseout', null);
    row.matches = selector => selector === '.fcm-msg' || selector === ':hover';
    leave('focusout', null);
    assert.equal(detached, false, 'moving among controls or retaining focus keeps them available');
    leave('mouseout', null);
    assert.equal(detached, true, 'releasing both hover and focus drops the controls');
    handlers.get('focusout')({ target: element() });
  }
  handlers.get('pointerup')({ pointerType: 'touch', target: element() });
  moderator = true;
  for (const platform of ['twitch', 'kick', 'youtube']) {
    const row = element();
    row.className = 'fcm-msg';
    row.dataset = { platform, user: 'viewer', msgId: 'selected' };
    row.getBoundingClientRect = () => ({ top: 100 });
    feed.fire('focusin', row);
    const group = row.querySelector('.fcm-row-actions');
    assert.equal(group.style.top, undefined, 'away from the top the CSS offset applies');
    const mod = group.querySelector('.fcm-modbar');
    if (platform === 'youtube') { assert.equal(mod, null); continue; }
    assert.equal(mod.children.length, platform === 'twitch' ? 4 : 3);
    const del = mod.querySelector('.fcm-modbar-delete');
    tools = false; del.fire('click');
    tools = true; moderator = false; del.fire('click');
    assert.equal(actions.length, 0, 'stale buttons cannot moderate after preference or standing changes');
    moderator = true; del.fire('click');
    assert.equal(actions.pop()[2].messageId, 'selected');
    feed.fire('click', group);
  }
  assert.equal(handlers.has('mousemove'), false, 'pointer movement does not repeatedly read geometry');
  const css = fs.readFileSync(path.join(__dirname, '../src/content/overlay.css'), 'utf8');
  assert.match(css, /\.fcm-msg:focus-visible\s*\{[^}]*outline:/);
  assert.match(css, /\.fcm-row-actions button:focus-visible\s*\{[^}]*outline:/);
  assert.match(css, /@media\s*\(pointer: coarse\)[\s\S]*\.fcm-row-actions button[^}]*min-height: 44px/);
  assert.match(css, /\.fcm-row-actions\.fcm-yield:not\(:focus-within,[^}]*visibility: hidden/);
  assert.match(css, /@media\s*\(pointer: coarse\)[\s\S]*\.fcm-row-actions \.fcm-modbar button[^}]*min-width: 0/);
  console.log('Message action keyboard/touch unit tests passed.');
}
module.exports = { run };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
