// Per-site adapters: where the channel name lives in the URL, where the native
// chat column is on screen, where the streamer's own links to the other
// platform are, and how to type into the site's own composer.
(function (FCM) {
  'use strict';

  function firstMatch(selectors) {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  // An element only counts as the chat if it is actually laid out and on screen.
  // A display:none or zero-size match would otherwise drag the overlay into a
  // sliver in the corner.
  function isLaidOut(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 120 && r.height >= 80;
  }

  function firstLaidOut(selectors) {
    for (const sel of selectors) {
      // Several nodes can match once a site keeps an offscreen copy around, so
      // every match is checked rather than only the first.
      const nodes = document.querySelectorAll(sel);
      for (const el of nodes) {
        if (isLaidOut(el)) return el;
      }
    }
    return null;
  }

  /**
   * Climbs from the message list to the outermost element that is still the
   * same column, which is the chat panel as the site draws it: header, messages
   * and composer, and nothing of the page around it.
   *
   * Width is the signal. Going up through the chat's own wrappers keeps the
   * width identical; the moment a parent gets materially wider, that parent is
   * the page row holding the player as well, so we stop.
   */
  function expandToChatColumn(start) {
    let best = start;
    let node = start;
    for (let depth = 0; depth < 8; depth++) {
      const parent = node.parentElement;
      if (!parent || parent === document.body || parent === document.documentElement) break;
      const pr = parent.getBoundingClientRect();
      const br = best.getBoundingClientRect();
      if (pr.width - br.width > Math.max(16, br.width * 0.1)) break;
      if (pr.height < br.height) break;
      best = parent;
      node = parent;
    }
    return best;
  }

  // Resolves the box the overlay should cover: a known chat-column selector if
  // the site still uses one, otherwise the message list expanded up to its column.
  function resolveChatBox(columnSelectors, messageSelectors) {
    const column = firstLaidOut(columnSelectors);
    if (column) return column;
    const messages = firstLaidOut(messageSelectors);
    return messages ? expandToChatColumn(messages) : null;
  }

  /**
   * Every match that is in the page at all, laid out or not.
   *
   * Everything else here insists on a box, because an element with no size is
   * usually one the site has finished with. This is the one question where the
   * absence of a box is the answer: a chat column that exists and measures
   * nothing is a chat the viewer has collapsed.
   */
  function allInDom(selectors) {
    for (const sel of selectors) {
      const found = document.querySelectorAll(sel);
      if (found && found.length) return Array.from(found);
    }
    return [];
  }

  /**
   * The site's own chat identity control: the one that opens the dialog where a
   * viewer sets the colour their name is drawn in and which of their badges
   * show.
   *
   * Both sites put a dedicated button for it in the row around the message box,
   * so this looks there rather than anywhere else on the page. Named matches
   * first; then the accessible name, which is the part of a control that has to
   * survive a redesign because it is what the control says it is.
   *
   * The send button is excluded by name on the way past. Nothing else in that
   * row is worth pressing by accident, and that one is.
   */
  /**
   * Kick's chat identity control.
   *
   * Kick labels nothing in this footer — no accessible name, no title, and
   * generated class names — so this goes by the two things it does mark: the
   * badge's own test id, and the icon inside it.
   *
   * Named exactly rather than loosely on purpose. Kick renders every badge in
   * chat with a `identity-badge-*` test id, so a search for anything containing
   * "identity" matches a subscriber or moderator badge just as happily, and an
   * icon search for "badge" matches VerifiedBadge and ModeratorBadge. Only the
   * chat identity one opens the identity panel.
   */
  function identityInFooter(footer, byIcon) {
    if (!footer) return null;
    const marked = firstIn(footer, [
      '[data-testid="identity-badge-chat_identity"]',
      '[data-testid*="chat_identity" i]',
    ]);
    const asButton = clickable(marked);
    if (asButton) return asButton;
    // The icon, exactly: not the /badge/ that also names Verified and Moderator.
    return byIcon(/^IdentityBadge$/i) || identityIn(footer);
  }

  // The player and account menus have their own gears. Only look inside
  // chat, and never infer settings from the last button in a row.
  function settingsInFooter(footer) {
    return firstIn(footer, [
      'button[data-a-target="chat-settings"]',
      'button[data-testid="chat-settings-button"]',
      'button[data-testid="chat-settings"]',
      'button[aria-label="chat settings" i]',
      'button[title="chat settings" i]',
    ]);
  }

  function identityIn(scope, extraSelectors) {
    if (!scope) return null;
    const named = firstIn(scope, [
      '[data-a-target*="identity" i]',
      '[data-testid*="identity" i]',
      'button[aria-label*="chat identity" i]',
      'button[title*="chat identity" i]',
      'button[aria-label*="identity" i]',
      'button[title*="identity" i]',
    ].concat(extraSelectors || []));
    const asButton = clickable(named);
    if (asButton) return asButton;

    for (const btn of scope.querySelectorAll('button')) {
      const label = `${btn.getAttribute('aria-label') || ''} `
        + `${btn.getAttribute('title') || ''} ${btn.textContent || ''}`
        .replace(/\s+/g, ' ').trim();
      // Bounded: a real control says what it is in two or three words, and a
      // longer string is a paragraph that happens to contain the word.
      if (label.length > 40) continue;
      if (!/\bidentity\b/i.test(label)) continue;
      if (/^(chat|send)$/i.test((btn.textContent || '').replace(/\s+/g, ' ').trim())) continue;
      if (!btn.getClientRects().length) continue;
      return btn;
    }
    return null;
  }

  /**
   * Every element any of these selectors names, laid out or not.
   *
   * For the questions where a chat that is present but has been put away is
   * still the chat: what a viewer pasted into it belongs to them whether or not
   * the column currently has a box.
   */
  function allMatching(selectors) {
    const out = [];
    selectors.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => {
        if (out.indexOf(el) === -1) out.push(el);
      });
    });
    return out;
  }

  /**
   * Whether the site's own chat is present but collapsed.
   *
   * Told by size rather than by a class, because both sites rename their
   * classes and neither renames the fact that a collapsed column measures
   * nothing. An element that is not there at all is a different answer — that
   * is a page whose chat we never found, and the overlay has its own handling
   * for that which this must not override.
   *
   * Every copy is measured, not just the first. Kick ships its whole chat
   * twice, once for real and once inside a `display: none` streaming
   * placeholder carrying the same ids, and the dead copy measures nothing
   * however open the real one is — so reading only the first one in the
   * document said "collapsed" on a Kick page whose chat was plainly there, and
   * the panel and its launcher both went off screen with nothing left to press
   * to bring them back. A column is collapsed only when no copy of it has a
   * box.
   */
  function chatCollapsedIn(selectors) {
    const found = allInDom(selectors);
    if (!found.length) return false;
    return !found.some((el) => {
      const r = el.getBoundingClientRect();
      return r.width >= 40 && r.height >= 40;
    });
  }

  // The message list is the anchor the native-region code climbs from, so it is
  // resolved with a far looser layout test than the chat column: an empty or
  // barely-started chat is a few pixels tall and still the right element.
  function firstPresent(selectors) {
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width >= 80 && r.height >= 8) return el;
      }
    }
    return null;
  }

  // First match for any of these selectors inside one subtree.
  function firstIn(root, selectors) {
    if (!root) return null;
    for (const sel of selectors) {
      const el = root.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  /**
   * Like firstMatch, but skips anything the page is not actually laying out.
   *
   * Kick renders its whole chat twice — once for real and once inside a
   * `display: none` streaming placeholder, both carrying the same ids. Which
   * copy comes first in the document is not something to depend on, and picking
   * the dead one would mean hiding a chat nobody can see while the real one
   * stays on screen.
   */
  function firstReal(selectors) {
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return el;
      }
    }
    return null;
  }

  // Kick's channel-profile tab strip — Home, About, Videos, Clips, Schedule.
  // These ids are the one part of that page that is not generated Tailwind.
  const KICK_PROFILE_TABS = [
    '[data-testid="channel-home-tab"]',
    '[data-testid="channel-about-tab"]',
    '[data-testid="channel-videos-tab"]',
    '[data-testid="channel-clips-tab"]',
    '[data-testid="channel-schedule-tab"]',
  ].join(',');

  /**
   * Kick's "Watch now" button: the way back to the stream from a channel's
   * profile.
   *
   * Matched on the play icon rather than on the words, because `data-ds-icon`
   * is the one name in Kick's markup that survives both a restyle and a
   * translation. That alone is not enough — the video's own transport control
   * carries the same icon, and pressing that would pause the stream the moment
   * it started. What tells them apart is a label: the button in the card says
   * what it does, and the one in the player is an icon and nothing else.
   *
   * Its own words are still preferred where they are there, so a page with two
   * labelled play buttons on it picks the right one rather than the first.
   */
  function kickWatchNowButton() {
    let labelled = null;
    for (const icon of document.querySelectorAll('[data-ds-icon="Play"]')) {
      const btn = icon.closest ? icon.closest('button') : null;
      if (!btn) continue;
      // The sizeless copy in Kick's streaming placeholder is not the one on
      // screen, and pressing it does nothing at all.
      const r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      if (/^watch\b/i.test(text)) return btn;
      if (!labelled) labelled = btn;
    }
    return labelled;
  }

  /**
   * The block that holds a site's own chat, worked out from where its messages
   * are rather than from what it calls things.
   *
   * The named selectors are still tried first — they are exact when they match.
   * But a site renaming its markup is a matter of when, not if, and when it
   * happens every other part of the overlay carries on: the column is already
   * found by climbing from the message list. Hiding the site's chat was the one
   * thing that quietly stopped working instead, with nothing to show for it.
   *
   * The climb stops one short of the column, which is the block holding the
   * messages and the composer. Hiding it can take the site's cards with it, and
   * that is fine: the cards are put back explicitly by whatever is hiding this,
   * because a descendant can turn visibility back on.
   */
  function bodyFromMessages(list, column) {
    if (!list || !column || !column.contains(list) || column === list) return null;
    let el = list;
    while (el.parentElement && el.parentElement !== column) el = el.parentElement;
    return el;
  }

  /**
   * A value safe to drop inside a CSS attribute selector.
   *
   * The value is a username that came off a chat message, so it is not ours and
   * a quote in it would end the selector early and throw. Logins never contain
   * one, which is exactly why an unescaped version would survive every test and
   * fail on whatever the platform allows next.
   */
  function cssQuote(value) {
    if (window.CSS && typeof window.CSS.escape === 'function') {
      return window.CSS.escape(String(value));
    }
    return String(value).replace(/["\\]/g, '\\$&');
  }

  /**
   * The thing to click for a control, which is not always the thing that shows
   * its value. Kick's Kicks balance is a `<div>`, and clicking a div does
   * nothing at all — which is exactly what it did.
   *
   * The real control around an element, or nothing if there is not one.
   */
  function clickableStrict(el) {
    if (!el) return null;
    const tag = el.tagName;
    if (tag === 'BUTTON' || tag === 'A' || el.getAttribute('role') === 'button') return el;
    return el.closest ? el.closest('button,[role="button"],a') : null;
  }

  function clickable(el) {
    if (!el) return null;
    // Falling back to the element itself matters: plenty of these are a plain
    // div with a handler bound straight to it, and refusing to click that is no
    // better than clicking the wrong thing.
    return clickableStrict(el) || el;
  }

  // Looks inside the chat column first. Both sites have other contenteditable
  // and textbox elements on the page (search, the whisper composer, moderation
  // views), and the broadest selectors here would otherwise pick one of those.
  function findComposer(site, selectors) {
    const scope = site.chatContainer();
    for (const root of [scope, document]) {
      if (!root) continue;
      for (const sel of selectors) {
        for (const el of root.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          // The real composer is on screen and has some height to it.
          if (r.height >= 12 && r.width >= 60) return el;
        }
      }
    }
    return null;
  }

  /**
   * Works out whether the host page is currently in dark or light mode.
   *
   * Class and attribute names are checked first because they are exact, but
   * both sites rename them from time to time, so the reliable fallback is to
   * measure what the page is actually painted: walk up from the chat until an
   * element has a real background colour and judge its brightness.
   *
   * @returns {'dark'|'light'}
   */
  function detectTheme(chatEl) {
    const root = document.documentElement;
    const marks = `${root.className} ${root.dataset.theme || ''} `
      + `${root.getAttribute('data-a-theme') || ''} ${document.body ? document.body.className : ''}`;
    if (/(^|[\s-])dark($|[\s-])|theme-dark|--theme-dark/i.test(marks)) return 'dark';
    if (/(^|[\s-])light($|[\s-])|theme-light|--theme-light/i.test(marks)) return 'light';

    for (let el = chatEl || document.body; el; el = el.parentElement) {
      const bg = getComputedStyle(el).backgroundColor;
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(bg || '');
      if (!m) continue;
      // Fully transparent means this element paints nothing; keep climbing.
      if (m[4] !== undefined && Number(m[4]) === 0) continue;
      // Rec. 601 luma, which tracks perceived brightness closely enough here.
      const luma = (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255;
      return luma < 0.5 ? 'dark' : 'light';
    }
    // Nothing said otherwise, so follow the browser.
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
      ? 'light' : 'dark';
  }

  FCM.detectSiteTheme = detectTheme;

  /**
   * Calls back whenever the host page's theme changes. Both sites toggle a
   * class or attribute on <html>, so that is what is watched; the callback
   * re-runs the full detection rather than trusting the mutation itself.
   */
  FCM.watchSiteTheme = function (chatElFn, onChange) {
    let current = detectTheme(chatElFn());
    const check = () => {
      const next = detectTheme(chatElFn());
      if (next === current) return;
      current = next;
      onChange(next);
    };
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'data-a-theme', 'style'],
    });
    if (document.body) {
      observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    }
    const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    if (media && media.addEventListener) media.addEventListener('change', check);

    return {
      current: () => current,
      stop() {
        observer.disconnect();
        if (media && media.removeEventListener) media.removeEventListener('change', check);
      },
    };
  };

  /**
   * Scrapes links to the other platform out of the channel page. A link the
   * streamer put in their own about panel is the most reliable way to know
   * which account on the other platform is theirs.
   *
   * Only links that are actually laid out count, which is the same rule the
   * rest of this file already follows: an element with no box is one the site
   * has finished with. Kick leaves the previous channel's about panel mounted
   * after a click through to the next one. The card still reads "About
   * CashMeow" and still holds their Twitch link, and it measures nothing at
   * all. Reading it offered the last streamer's Twitch chat on the next
   * streamer's page, and then wrote that down as this channel's pairing.
   *
   * That is why only one channel ever caused it: a leftover panel can only
   * mislead when the streamer put a link on it in the first place.
   *
   * Links sitting in the chat are ignored as well. Those belong to whoever
   * pasted them rather than to the streamer, and no one viewer should get to
   * decide which account the channel is paired with.
   *
   * Measuring is safe in a window that is not being painted: layout still runs
   * when it is asked for. It is `requestAnimationFrame` that stops, which is a
   * trap documented elsewhere in here and not one this shares.
   */
  function scrapeHints(otherHostPattern, site, ownerDocument = document) {
    let chat = [];
    try {
      chat = site && site.chatScope ? site.chatScope() : [];
    } catch (e) {
      chat = [];
    }
    // Nothing that could be the chat was found, so there is no way to tell a
    // link the streamer put on their own page from one a viewer pasted into
    // chat a moment ago. Guessing wrong hands any viewer the choice of which
    // account this channel is paired with — and with cross-connect set to
    // always, the overlay then opens that chat and shows it as the streamer's.
    // Finding nothing is the safe answer: the pairing falls back to the name.
    if (!chat.length) return [];
    const out = [];
    ownerDocument.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      if (!otherHostPattern.test(href)) return;
      if (!a.getClientRects().length) return;
      // Every copy of the chat, laid out or not. A collapsed column still holds
      // what was pasted into it, and its links come back the moment it is
      // opened again.
      if (chat.some((el) => el === a || el.contains(a))) return;
      out.push(href);
    });
    return Array.from(new Set(out)).slice(0, 40);
  }

  // Named once because two questions are asked of them: which box the panel
  // should cover (which wants the one being laid out) and which part of the
  // page is the site's own chat (which wants all of them, laid out or not).
  const TWITCH_CHAT_COLUMNS = [
    'div[data-a-target="right-column-chat-bar"]',
    'section[data-test-selector="chat-room-component-layout"]',
    'div[data-test-selector="chat-room-component-layout"]',
    '.channel-root__right-column',
    '.right-column',
  ];
  const TWITCH_CHAT_LISTS = [
    'div[data-test-selector="chat-scrollable-area__message-container"]',
    'div[data-a-target="chat-scroller"]',
    '.chat-scrollable-area__message-container',
    '.chat-list--default',
  ];
  const KICK_CHAT_COLUMNS = [
    '#chatroom',
    '#channel-chatroom',
    '[data-testid="chat-container"]',
    'aside[class*="chatroom"]',
    'div[class*="chatroom"]',
  ];
  const KICK_CHAT_LISTS = [
    '#chatroom-messages',
    '[data-testid="chat-message-list"]',
    '[data-chat-entry]',
    'div[class*="chat-message-list"]',
  ];

  const twitch = {
    id: 'twitch',
    matches: () => /(^|\.)twitch\.tv$/.test(location.hostname),

    channelFromUrl() {
      const parts = location.pathname.split('/').filter(Boolean);
      if (!parts.length) return null;
      // Stories are channel subpages, but have no live chat.
      if (parts[1]?.toLowerCase() === 'stories') return null;
      // /popout/<channel>/chat and /moderator/<channel> are still channel pages.
      let slug = parts[0].toLowerCase();
      if ((slug === 'popout' || slug === 'moderator' || slug === 'embed') && parts[1]) {
        slug = parts[1].toLowerCase();
      } else if (FCM.TWITCH_RESERVED.has(slug)) {
        return null;
      }
      if (FCM.TWITCH_RESERVED.has(slug)) return null;
      return /^[a-z0-9_]{2,30}$/.test(slug) ? slug : null;
    },

    /**
     * Nothing to press. Twitch has one channel page and it plays whatever is
     * running, for the streamer as much as for anyone else, so there is no
     * profile here to be stranded on. Answered rather than left off, so the
     * caller can ask both sites the same question without knowing which it
     * is on.
     */
    watchNow() { return null; },

    // Everything that could be the site's own chat, however it is laid out.
    chatScope() {
      return allMatching([...TWITCH_CHAT_COLUMNS, ...TWITCH_CHAT_LISTS]);
    },

    chatContainer() {
      return resolveChatBox(
        TWITCH_CHAT_COLUMNS,
        TWITCH_CHAT_LISTS
      );
    },

    /**
     * Whether the viewer has collapsed Twitch's chat with its own control.
     *
     * Twitch keeps the right column in the page and gives it no size at all —
     * column, chat room, message list and scroller all measure 0x0 — so the
     * column being present and empty is the whole signal.
     */
    chatCollapsed() {
      return chatCollapsedIn([
        '.channel-root__right-column',
        'div[data-a-target="right-column-chat-bar"]',
        'section[data-test-selector="chat-room-component-layout"]',
      ]);
    },

    // The element that, when hidden, removes the site's own chat without
    // collapsing the layout around it.
    nativeChatBody() {
      return firstReal([
        'section[data-test-selector="chat-room-component-layout"]',
        'div[data-test-selector="chat-room-component-layout"]',
        'div[data-a-target="right-column-chat-bar"] > div',
      ]) || bodyFromMessages(this.messageList(), this.chatContainer());
    },

    // The scrolling list of messages, and the anchor everything the site draws
    // around it is measured from.
    messageList() {
      return firstPresent([
        'div[data-test-selector="chat-scrollable-area__message-container"]',
        '.chat-scrollable-area__message-container',
        'div[data-a-target="chat-scroller"]',
        '.chat-list--default',
      ]);
    },

    /**
     * The site's own bits and channel-points controls, at the foot of its chat.
     *
     * Twitch merged the two balances into one button — its accessible name is
     * "Bits and Points Balances" — and the two numbers inside it still carry
     * their old test selectors, `bits-balance-string` and `copo-balance-string`
     * ("copo" being Twitch's own name for community points).
     */
    // Where the site keeps its balance controls, resolved separately so the
    // search for each individual control has somewhere small to look.
    nativeFooter() {
      return firstMatch([
        '[data-test-selector="chat-input-buttons-container"]',
        '.chat-input__buttons-container',
        '[data-test-selector="community-points-summary"]',
        '.community-points-summary',
      ]);
    },

    nativeControls() {
      const summary = firstMatch([
        '[data-test-selector="community-points-summary"]',
        '.community-points-summary',
      ]);
      const bar = this.nativeFooter();
      // The whole composer row, which holds the badge carousel as well as the
      // buttons container. Named controls can live in either part.
      const inputRow = firstReal(['.chat-input', '[class*="chat-input"]']);
      const scope = summary || bar || inputRow;
      const pointsValue = firstIn(scope, [
        '[data-test-selector="copo-balance-string"]',
        '[data-test-selector*="points-balance" i]',
      ]);
      const bitsValue = firstIn(scope, [
        '[data-test-selector="bits-balance-string"]',
        '[data-test-selector*="bits-balance" i]',
      ]);
      // Both amounts open Power-ups & Rewards. A nearby Cheer, bonus,
      // settings or send button is never a substitute for that opener.
      const openBalances = clickableStrict(pointsValue) || clickableStrict(bitsValue) || firstIn(scope, [
        'button[aria-label*="balance" i]',
        'button[aria-label="channel points" i]',
        'button[aria-label*="power-ups" i]',
        'button[aria-label="rewards" i]',
        'button[data-test-selector*="points" i]',
      ]);
      const named = firstIn(bar || summary, [
        'button[aria-label*="claim" i]',
        'button[data-test-selector*="claim" i]',
      ]);
      // Allow a manual claim for an unlabelled bonus icon. A spare
      // button in the summary can also be Cheer or Drops.
      const bonus = firstIn(summary, ['.claimable-bonus__icon', '.claimable-bonus__icon-parent']);
      const claim = named || clickableStrict(bonus);
      const cheerSelectors = ['button[data-a-target="bits-button"]', 'button[aria-label="Cheer" i]'];
      const badgeSelectors = [
        'button[data-a-target="chat-badge-carousel-badge-icon"]',
        'button[data-a-target*="badge-carousel" i]',
        '[data-a-target="chat-badge-carousel"] button',
        '.chat-input__badge-carousel button',
        'button[aria-label*="badgecarousel" i]',
      ];

      return {
        pointsValue,
        bitsValue,
        openBalances: openBalances === claim ? null : openBalances,
        chatSettings: settingsInFooter(inputRow) || settingsInFooter(bar),
        cheer: firstIn(inputRow, cheerSelectors) || firstIn(bar, cheerSelectors)
          || firstMatch(['button[data-a-target="bits-button"]']),
        // Twitch's drops crate, at the foot of its own chat.
        //
        // There is nothing to read off this one. Twitch draws the button only
        // while the channel is running a campaign the viewer is earning in, and
        // everything worth knowing — which reward, how far in, how long is left,
        // what is waiting to be claimed — lives in a panel that is not in the
        // page at all until the button is pressed. So its presence is the whole
        // signal, and pressing it is the whole feature.
        //
        // Verified against a signed-in channel page: the button carries
        // `data-a-target="drops-button"` and an accessible name of "Drops", and
        // sits in the same buttons container as Cheer and the emote picker.
        //
        // Named matches only. That container also holds the gear, the
        // emote picker and Send, and a drops chip that pressed one of those
        // would be worse than no chip at all — so this control either says what
        // it is or is not offered.
        //
        // Scoped to the footer: the channel page carries `a[data-a-target="DropsEnabled"]`
        // as well — the tag under the stream — so a loose match on the word
        // "drops" asked of the whole document finds that link, and a chip that
        // followed it would navigate out of the stream the viewer is watching.
        // The exact test hook is the one thing safe to ask for anywhere, because
        // it names a button and names it exactly.
        drops: firstIn(bar, [
          'button[data-a-target="drops-button"]',
          'button[data-a-target*="drops" i]',
          'button[aria-label="Drops"]',
          'button[aria-label*="drops" i]',
        ]) || firstMatch(['button[data-a-target="drops-button"]']),
        claim,
        claimNamed: !!named,
        // Twitch calls the chat identity button a badge carousel. It may
        // be next to the editor or in a separate group beside the balances.
        chatIdentity: identityIn(inputRow, badgeSelectors) || identityIn(bar, badgeSelectors),
        gifPicker: this.emotePickerButton(),
      };
    },

    /**
     * Twitch's own emote picker button, at the foot of its chat.
     *
     * The GIF keyboard is a tab inside that picker — Twitch put GIFs there
     * rather than giving them a button of their own — so opening the picker
     * is the first half of sending a GIF. Named matches first, then the
     * accessible name, and never the send button beside it.
     */
    emotePickerButton() {
      // By name anywhere in the chat column first: Twitch has moved this
      // button between wrappers before, and a name is a name wherever it sits.
      const column = this.chatContainer();
      const named = firstIn(column || document, [
        'button[data-a-target="emote-picker-button"]',
        'button[data-a-target*="emote-picker" i]',
        'button[aria-label*="emote picker" i]',
      ]);
      if (named && named.getClientRects().length) return named;
      // Then by what it says, but only in the row around the message box —
      // the column as a whole has buttons that mention emotes and do other
      // things, such as the picker's own tabs once it is open.
      const scope = firstReal(['.chat-input', '[class*="chat-input"]']) || this.nativeFooter();
      if (!scope) return null;
      for (const btn of scope.querySelectorAll('button')) {
        const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`
          .replace(/\s+/g, ' ').trim();
        if (label.length > 40 || !/\bemotes?\b/i.test(label)) continue;
        if (/send/i.test(label)) continue;
        if (!btn.getClientRects().length) continue;
        return btn;
      }
      return null;
    },

    /**
     * The GIFs tab inside Twitch's open emote picker, or null while the picker
     * is closed or has no such tab — which is what a channel that has switched
     * GIFs off looks like.
     *
     * It is not a tab any more. Twitch now draws Emotes and GIFs as a two-way
     * segmented control — a `[role="group"]` of `<label>`s, each wrapping a
     * hidden `input[type="radio"][name="emote-picker-top-tab"]` — and nothing
     * in it carries the word "gif" in an attribute; only the label's own words
     * say which is which. Asking for `role="tab"` found nothing, so the GIF
     * button opened the picker, never reached the GIFs on it, and reported
     * that the channel had probably switched them off. The radio group is
     * looked for first and the old tab shape is kept behind it, because a
     * selector that has been right before costs nothing to keep.
     *
     * The label is what is returned, never the input: the input is visually
     * hidden by the control's own styling, and a press has to land on the
     * thing a mouse could actually hit.
     */
    gifTab() {
      const named = firstMatch([
        '[data-a-target*="gif" i][role="tab"]',
        'button[data-a-target*="gif-picker" i]',
        'button[data-a-target*="gifs" i]',
        '[role="tab"][aria-label*="gif" i]',
      ]);
      if (named && named.getClientRects().length) return named;

      const options = document.querySelectorAll(
        'input[name="emote-picker-top-tab"], .tw-segmented-button-option input, '
        + '[role="group"] label input[type="radio"]'
      );
      for (const input of options) {
        const label = input.closest ? input.closest('label') : null;
        if (!label || !label.getClientRects().length) continue;
        const text = (label.textContent || '').replace(/\s+/g, ' ').trim();
        if (!/^gifs?$/i.test(text)) continue;
        return label;
      }

      const tabs = document.querySelectorAll('[role="tab"],[role="tablist"] button');
      for (const tab of tabs) {
        const text = `${tab.textContent || ''} ${tab.getAttribute('aria-label') || ''}`
          .replace(/\s+/g, ' ').trim();
        if (!/^gifs?$/i.test(text) && !/\bgifs?\b/i.test(text)) continue;
        if (text.length > 30) continue;
        if (!tab.getClientRects().length) continue;
        return tab;
      }
      return null;
    },

    hints() {
      return scrapeHints(/kick\.com/i, this);
    },

    youtubeHints(ownerDocument) {
      return scrapeHints(/^https:\/\/(?:www\.|m\.)?youtube\.com\//i, this, ownerDocument);
    },

    composer() {
      return findComposer(this, [
        'div[data-a-target="chat-input"][contenteditable="true"]',
        'div[data-a-target="chat-input"] [contenteditable="true"]',
        'textarea[data-a-target="chat-input"]',
        '[data-a-target="chat-input"]',
        'div[role="textbox"][contenteditable="true"]',
        '.chat-wysiwyg-input__editor',
      ]);
    },

    sendButton() {
      return firstMatch([
        'button[data-a-target="chat-send-button"]',
        'button[data-test-selector="chat-send-button"]',
      ]);
    },

    /**
     * This viewer's name as Twitch itself drew it in its own chat.
     *
     * Twitch stamps the login straight onto the name, which makes this exact
     * rather than a text match — two people whose display names differ only by
     * case are still told apart.
     *
     * The most recent one is returned: the card Twitch opens is anchored to the
     * name that was clicked, and anchoring it to a message that has already
     * scrolled away puts the card somewhere nobody is looking.
     */
    chatUsername(name) {
      const login = FCM.normalizeChannel(name);
      if (!login) return null;
      const list = this.messageList();
      if (!list) return null;
      const found = list.querySelectorAll(`[data-a-user="${cssQuote(login)}"]`);
      return found.length ? found[found.length - 1] : null;
    },
  };

  const kick = {
    id: 'kick',
    // The dashboard needs navigation detection for its live-chat /stream page.
    matches: () => /^(www\.|dashboard\.)?kick\.com$/.test(location.hostname),

    // Kick has no GIF keyboard, so there is nothing to open. Answered rather
    // than left off, for the same reason watchNow is on Twitch.
    emotePickerButton() { return null; },
    gifTab() { return null; },

    // Kick keeps the picker mounted and inert at zero height when closed.
    // Its enabled buttons can confirm personal sets missing from the API.
    // Leave the watched channel's entitlement and the public sets to the API.
    nativeEmoteSets(channel) {
      const room = FCM.normalizeChannel(channel);
      if (!room || room !== this.channelFromUrl()) return [];
      const panels = Array.from(document.querySelectorAll('#chat-emotes-picker-panel')).filter(panel => {
        const r = panel.getBoundingClientRect();
        return !panel.closest('[hidden]') && r.width > 0 && r.right > 0 && r.left < window.innerWidth
          && r.bottom >= 0 && r.top < window.innerHeight;
      });
      if (panels.length !== 1) return [];

      const sectionSelector = 'div[id^="emote-picker-section-"]';
      const sets = new Map(), names = new Set(), ids = new Set();
      let matchedRoom = false;
      for (const section of panels[0].querySelectorAll(sectionSelector)) {
        const slug = section.id.slice('emote-picker-section-'.length);
        const key = slug.toLowerCase();
        if (/^(?:recent|frequently[-_]used|favou?rites?|globals?|emojis?|emotes?)$/.test(key)) continue;
        const collectible = key === 'collectibles';
        if (!collectible && (!/^[a-z0-9_-]{2,30}$/.test(key) || FCM.KICK_RESERVED.has(key) || slug in Object.prototype)) continue;
        const heading = section.querySelector(':scope > span')?.textContent.trim();
        if (!heading || heading.toLowerCase() !== key) continue;

        // An old room's picker may include the new room as a subscription.
        // The first channel section has to be the room currently on screen.
        if (!collectible && !matchedRoom) {
          if (key !== room) return [];
          matchedRoom = true;
          continue;
        }
        if (key === room) return [];
        for (const image of section.querySelectorAll('button[data-state] > img[alt][src]')) {
          const button = image.parentElement;
          if (button.closest(sectionSelector) !== section
              || button.closest(':disabled,[aria-disabled="true" i],[data-disabled]:not([data-disabled="false"]),'
                + '[data-locked]:not([data-locked="false"]),[data-state="locked" i],.locked,[hidden]')
              || button.querySelector('[data-ds-icon="Lock" i],[data-ds-icon="LockClosed" i]')) continue;
          const name = image.getAttribute('alt');
          if (!/^[a-z0-9_-]{1,100}$/i.test(name) || name in Object.prototype || names.has(name)) continue;
          const match = /^https:\/\/files\.kick\.com\/emotes\/(\d+)\/fullsize$/.exec(image.getAttribute('src'));
          if (!match || ids.has(match[1])) continue;
          names.add(name);
          ids.add(match[1]);
          if (!sets.has(key)) sets.set(key, collectible ? { id: 'Collectibles', emotes: [] } : { slug: heading, emotes: [] });
          sets.get(key).emotes.push({ id: match[1], name });
        }
      }
      return matchedRoom ? [...sets.values()] : [];
    },

    channelFromUrl() {
      if (location.hostname === 'dashboard.kick.com' && !/^\/stream\/?$/.test(location.pathname)) return null;
      const parts = location.pathname.split('/').filter(Boolean);
      if (!parts.length) return null;
      let slug = parts[0].toLowerCase();
      if (slug === 'popout' && parts[1]) slug = parts[1].toLowerCase();
      if (FCM.KICK_RESERVED.has(slug)) return null;
      return /^[a-z0-9_-]{2,30}$/.test(slug) ? slug : null;
    },

    /**
     * Kick's own "Watch now" button, when the page has opened a channel's
     * profile over a stream that is running.
     *
     * Kick draws a channel two ways. A visitor arriving at a live one gets the
     * player and the chat; the profile — Home, About, Videos, Clips, Schedule —
     * is what an offline channel gets. The streamer is the exception: Kick
     * hands them their own profile whether or not they are live, so the one
     * person who cannot watch the stream by typing its address is the person
     * sending it.
     *
     * Kick's own way across is a "Watch now" button, and pressing it swaps the
     * profile for the player without touching the address. So there is nothing
     * here to navigate and nothing to reload — this finds Kick's button, and
     * the caller presses it.
     *
     * Null unless all three hold, because each is a reason not to press:
     *
     *   - **The address is the channel itself.** `/name/about`, `/name/videos`
     *     and `/name/clips` are pages someone asked for by name, and taking
     *     them to the player instead would be taking away what they chose.
     *   - **The profile is what is on screen.** The button stays in the page
     *     after the swap, sized and all, so it cannot report its own success.
     *     The tabs going is what says it worked; without asking, this would
     *     press it again on every look.
     *   - **The button is there at all.** Kick only draws it while the channel
     *     is live, which makes its presence the liveness test as well as the
     *     control — nothing here has to ask an API whether to bother, and an
     *     offline profile is left exactly as it is.
     */
    watchNow() {
      // Sub-pages and `/popout/name` are somewhere someone meant to be.
      const parts = location.pathname.split('/').filter(Boolean);
      if (parts.length !== 1 || !this.channelFromUrl()) return null;
      if (!firstReal([KICK_PROFILE_TABS])) return null;
      return kickWatchNowButton();
    },

    chatScope() {
      return allMatching([...KICK_CHAT_COLUMNS, ...KICK_CHAT_LISTS]);
    },

    chatContainer() {
      return resolveChatBox(
        KICK_CHAT_COLUMNS,
        KICK_CHAT_LISTS
      );
    },

    /**
     * Whether the viewer has collapsed Kick's chat with its own control.
     *
     * Same test as Twitch: the column is still in the page and has been given
     * no size. Kick's collapse control did not respond to a synthetic click
     * when this was written, so unlike Twitch's this has not been watched
     * happening — if Kick removes the column instead of shrinking it, this
     * says no and the overlay behaves exactly as it did before.
     */
    chatCollapsed() {
      return chatCollapsedIn([
        '#channel-chatroom',
        '#chatroom',
        '[data-testid="chat-container"]',
      ]);
    },

    nativeChatBody() {
      return firstReal([
        '#chatroom-messages',
        '#chatroom',
        '[data-testid="chat-container"]',
      ]) || bodyFromMessages(this.messageList(), this.chatContainer());
    },

    messageList() {
      return firstPresent([
        '#chatroom-messages',
        '[data-testid="chatroom-messages"]',
        '[data-testid="chat-message-list"]',
        'div[class*="chat-message-list"]',
      ]);
    },

    /**
     * Kick renders two copies of its chat. Scope all control discovery to
     * the visible footer before checking test ids, labels or icon names.
     */
    nativeFooter() {
      return firstReal([
        '#chatroom-footer',
        'div[class*="chatroom-footer"]',
        '#chat-input-wrapper',
      ]);
    },

    nativeControls() {
      const footer = this.nativeFooter();
      if (!footer) return {};

      // Sending is the one thing in this footer that must never be triggered by
      // accident, so it is identified once and excluded from every search below.
      const isSend = (btn) => !!btn
        && (btn.id === 'send-message-button'
          || /^(chat|send)$/i.test((btn.textContent || '').replace(/\s+/g, ' ').trim()));

      // Kick's icons are the one thing in its footer that carries a stable
      // name — everything else is generated Tailwind with no label at all.
      const icons = footer.querySelectorAll('[data-ds-icon]');
      const byIcon = (pattern) => {
        for (const icon of icons) {
          if (!pattern.test(icon.getAttribute('data-ds-icon') || '')) continue;
          const btn = icon.closest('button');
          if (btn && !isSend(btn)) return btn;
        }
        return null;
      };

      // Rewards is resolved first because it is the narrower search, and then
      // excluded from the Kicks one: the last resort there is "a button showing
      // a number", which would otherwise happily return the button Rewards had
      // already claimed and put two chips on the same control.
      // The exact names Kick uses, confirmed against a signed-in channel, ahead
      // of the looser matches that stand in if it renames them.
      const points = firstIn(footer, [
        '[data-testid="channel-points-button"]',
        '[data-testid*="point" i]',
        'button[aria-label*="point" i]',
        'button[aria-label*="reward" i]',
        'button[title*="reward" i]',
      ]) || byIcon(/point|reward|trophy|bubble/i);

      const claim = clickable(firstIn(footer, [
        'button[aria-label*="claim" i]',
        'button[title*="claim" i]',
      ]));
      // A button labelled "Claim channel points" can match both searches.
      const pointsCandidate = clickable(points);
      const pointsButton = pointsCandidate === claim || isSend(pointsCandidate) ? null : pointsCandidate;

      // The balance button opens Send KICKs. The adjacent Get Kicks
      // control leads to a purchase page, including when it uses the same
      // icon. Never route a gift shortcut to it or to the message sender.
      const giftControl = (button) => {
        if (!button || button === pointsButton || button === claim || isSend(button) || button.tagName === 'A') return null;
        if (!button.getClientRects().length) return null;
        // A gift confirmation inside an open panel can also say Send KICKs.
        const panel = button.parentElement.closest(
          '[role="dialog"],[role="menu"],[data-radix-popper-content-wrapper],[data-state="open"]');
        if (panel && panel !== footer && footer.contains(panel)) return null;
        const type = button.getAttribute('type');
        if (type === 'submit' || (!type && button.tagName === 'BUTTON' && button.closest('form'))) return null;
        if (button.getAttribute('data-testid') === 'get-kicks' || button.querySelector('[data-testid="get-kicks"]')) return null;
        const label = [button.textContent, button.getAttribute('aria-label'), button.getAttribute('title')].join(' ');
        return /\b(?:get|buy|purchase)(?:kicks?)?\b|\bsubs?\b|subscription/i.test(label) ? null : button;
      };
      const enabled = button => !button.disabled && button.getAttribute('aria-disabled') !== 'true';
      // Kick can render the amount on a disabled control and the menu on
      // another button. Look for both independently within this footer.
      let separateBalance;
      // Kick's current trigger sits beside Channel Points. Resolve it before
      // searching the many other buttons in the footer's emote panels.
      const shop = Array.from(footer.querySelectorAll('button[data-testid="gift-shop-button"]'))
        .find(button => enabled(button) && giftControl(button));
      let sendKick = shop;
      const shopValues = shop?.querySelectorAll('[data-testid="kicks-value"]') || [];
      let kicksValue = Array.from(shopValues)
        .find(value => value.getClientRects().length && FCM.readNativeBalance(value));
      const rememberBalance = value => {
        if (!separateBalance && FCM.readNativeBalance(value)) separateBalance = value;
      };
      if (!kicksValue) {
        const values = footer.querySelectorAll(
          '[data-testid="kicks-value"],[data-testid*="kicks-balance" i],[aria-label="Kicks balance" i]');
        for (const value of values) {
          if (!value.getClientRects().length) continue;
          const owner = clickableStrict(value);
          if (owner && !giftControl(owner)) continue;
          if (!owner || !enabled(owner) || (shop && owner !== shop)) {
            rememberBalance(value);
            continue;
          }
          sendKick = owner;
          if (FCM.readNativeBalance(value)) { kicksValue = value; break; }
        }
      }
      if (!sendKick) {
        let named, icon, numeric;
        let identified = !!separateBalance;
        for (const btn of footer.querySelectorAll('button,[role="button"]')) {
          const label = btn.getAttribute('aria-label') || btn.getAttribute('title');
          const name = /^(?:send kicks?|kicks(?: balance)?)$/i.test((label || btn.textContent).trim());
          const symbols = btn.querySelectorAll('[data-ds-icon]');
          const kicks = Array.from(symbols).some(el =>
            /^(?:Kicks?|SendKicks?|Kicks?Balance|KicksColor)$/i.test(el.getAttribute('data-ds-icon')));
          // An unlabelled number is a last resort only after finding points.
          const number = pointsButton && btn.tagName === 'BUTTON' && !symbols.length && !label
            && FCM.looksLikeBalance(btn.textContent);
          if (!(name || kicks || number) || !giftControl(btn)) continue;
          if (name || kicks) {
            identified = true;
            rememberBalance(btn);
          }
          if (!enabled(btn)) continue;
          if (name) named ||= btn;
          else if (kicks) icon ||= btn;
          else numeric ||= btn;
        }
        // A known balance or disabled menu rules out unrelated numeric buttons.
        sendKick ||= named || icon || (identified ? null : numeric);
      }
      // The whole button's text can include hidden, stale values.
      const amount = kicksValue || (shopValues.length ? null : sendKick);
      const settings = settingsInFooter(footer) || byIcon(/^(?:ChatSettings|Settings|Gear|Cog)$/i);

      return {
        pointsValue: points,
        bitsValue: separateBalance && !FCM.readNativeBalance(amount) ? separateBalance : amount,
        openBalances: pointsButton,
        sendKick,
        chatSettings: isSend(settings) ? null : settings,
        claim,
        claimNamed: true,
        // The same control on Kick, in the same place: its own button in the
        // footer around the message box. The icon is the last resort, the way
        // it is for every other Kick control that carries no label — and
        // byIcon already refuses the send button.
        chatIdentity: identityInFooter(footer, byIcon),
      };
    },

    hints() {
      return scrapeHints(/twitch\.tv/i, this);
    },

    youtubeHints(ownerDocument) {
      return scrapeHints(/^https:\/\/(?:www\.|m\.)?youtube\.com\//i, this, ownerDocument);
    },

    composer() {
      return findComposer(this, [
        '#message-input',
        'div[data-testid="chat-input"][contenteditable="true"]',
        'div[data-testid="chat-input"] [contenteditable="true"]',
        'div[contenteditable="true"][data-input="true"]',
        'div.editor-input[contenteditable="true"]',
        'div[role="textbox"][contenteditable="true"]',
        'textarea[placeholder*="message" i]',
        'div[contenteditable="true"]',
      ]);
    },

    sendButton() {
      // Kick's send button carries no test selector, no aria-label and no
      // title — only an id. Without it the send path fell back to pressing
      // Enter, which works but is a guess about a key binding rather than the
      // button the site actually wired up.
      return firstReal([
        '#send-message-button',
        'button[data-testid="chat-send-button"]',
        'button[aria-label*="send" i]',
        'button[title*="send" i]',
      ]);
    },

    /**
     * This viewer's name as Kick itself drew it in its own chat.
     *
     * Kick puts nothing on the name but the name, so this matches on the text —
     * case-insensitively, because Kick shows the display name and the overlay
     * may hold either spelling.
     *
     * Kick's message list is virtualised: only the rows on screen exist at all.
     * Someone who has scrolled away genuinely is not there to click, which is
     * why the caller has to cope with finding nothing rather than treat it as
     * an error.
     */
    chatUsername(name) {
      const wanted = String(name || '').trim().toLowerCase();
      if (!wanted) return null;
      const list = this.messageList();
      if (!list) return null;
      const buttons = list.querySelectorAll('button[data-prevent-expand], button.font-bold, button');
      let match = null;
      buttons.forEach((btn) => {
        if ((btn.textContent || '').trim().toLowerCase() !== wanted) return;
        match = btn;
      });
      return match;
    },
  };

  FCM.SITES = { twitch, kick };

  FCM.currentSite = function () {
    if (twitch.matches()) return twitch;
    if (kick.matches()) return kick;
    return null;
  };

  const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // How long to give the site to draw its picker before giving up on the GIFs
  // inside it. "React draws it inside a frame or two" was the guess this was
  // built on, and it is wrong: Twitch fetches the picker's own bundle the first
  // time it is opened on a page, and on a channel page still settling from a
  // cold load it was measured at ten seconds to draw the picker and another
  // second to put the GIFs option on it. A second and a half of waiting meant
  // the button opened the picker and reported that the channel had probably
  // switched GIFs off — on a channel whose viewers were posting them.
  //
  // Waiting this long costs nothing on screen. The panel steps aside for its
  // own short hold and comes back; when the picker does open, the idle scan
  // sees a dialog over the chat and steps aside again on its own.
  const GIF_TAB_WAIT_MS = 12000;
  const GIF_TAB_POLL_MS = 100;

  /**
   * Opens the site's own GIF keyboard: its emote picker, on the GIFs tab.
   *
   * Sending a GIF is the one thing the composer here cannot do itself. Twitch
   * offers no public endpoint for it — the Helix chat endpoint takes text, and
   * a GIF sent through it would arrive as a bare address — and the keyboard is
   * where Twitch decides who may send one at all: Tier 2 and Tier 3
   * subscribers, on channels that have not switched it off, one every thirty
   * seconds. Those rules are Twitch's to apply, so the site's own keyboard is
   * opened and the panel steps aside for it, exactly as it does for a Cheer.
   *
   * @param {object} [opts] { tabWaitMs } — how long to wait for the GIFs tab.
   *   The default suits a page that has been open long enough for somebody to
   *   press a button on it; a window opened for a GIF has only just loaded, and
   *   asks for longer.
   * @returns {Promise<{ok: boolean, reason: string}>} `reason` is 'gifs' when
   *   the GIFs tab was reached, 'picker' when only the picker opened (the tab
   *   may be absent because the channel has turned GIFs off), or why not.
   */
  FCM.openNativeGifKeyboard = async function (site, opts) {
    if (!site || !site.emotePickerButton) return { ok: false, reason: 'unsupported' };
    // Already on the tab: nothing to press, and pressing the picker button
    // again would close it.
    const already = site.gifTab && site.gifTab();
    if (already) {
      (FCM.pressNativeControl || ((el) => el.click()))(already);
      return { ok: true, reason: 'gifs' };
    }
    const button = site.emotePickerButton();
    if (!button) return { ok: false, reason: 'no-picker' };
    // The picker is unusable while hidden, and the "hide the site's own chat"
    // setting hides exactly the subtree it lives in. The caller stands the
    // panel aside before this runs, which un-hides it; this is the backstop.
    const unhidden = [];
    for (let el = button; el && el !== document.body; el = el.parentElement) {
      if (el.style && el.style.visibility === 'hidden') {
        unhidden.push(el);
        el.style.visibility = 'visible';
      }
    }
    try {
      if (!(FCM.pressNativeControl || ((el) => { el.click(); return true; }))(button)) {
        return { ok: false, reason: 'no-picker' };
      }
      const wait = Math.max(Number((opts && opts.tabWaitMs) || 0), GIF_TAB_WAIT_MS);
      const until = Date.now() + wait;
      while (Date.now() < until) {
        await tick(GIF_TAB_POLL_MS);
        const tab = site.gifTab && site.gifTab();
        if (tab) {
          (FCM.pressNativeControl || ((el) => el.click()))(tab);
          return { ok: true, reason: 'gifs' };
        }
      }
      return { ok: true, reason: 'picker' };
    } finally {
      // Only what this un-hid, and only if the panel has not already been put
      // back over the chat: the caller's peek owns the site's visibility now.
      unhidden.forEach((el) => { if (el.style.visibility === 'visible') el.style.visibility = ''; });
    }
  };

  // How long to wait for the site to say it took the message, how often to
  // look, and when to try the Enter once more. The site emptying its own box
  // is the only acknowledgement either of them gives, and how long that takes
  // is not ours to decide: an ordinary line is gone within a frame or two,
  // while a Cheer waits on Twitch validating the Bits on its own server.
  const SENT_WAIT_MS = 2500;
  const SENT_POLL_MS = 100;
  const SENT_RETRY_MS = 300;

  function readComposer(box) {
    if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') return box.value || '';
    return box.innerText || box.textContent || '';
  }

  function landed(box, message) {
    // Editors normalise whitespace and can add a trailing newline, so compare
    // on collapsed whitespace rather than demanding an exact string.
    const got = readComposer(box).replace(/\s+/g, ' ').trim();
    return got.includes(message.replace(/\s+/g, ' ').trim());
  }

  function selectAllIn(box) {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(box);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // Insertion strategies, cheapest and most faithful first. Each returns after
  // attempting; the caller checks whether the text actually landed, because a
  // React-controlled editor will happily swallow an event and change nothing.
  const INSERT_STRATEGIES = [
    // A real paste is what Slate and Lexical both handle most reliably, and it
    // goes through the editor's own model rather than touching the DOM.
    function paste(box, message) {
      selectAllIn(box);
      const data = new DataTransfer();
      data.setData('text/plain', message);
      box.dispatchEvent(new ClipboardEvent('paste', {
        bubbles: true, cancelable: true, clipboardData: data,
      }));
    },
    // execCommand still drives contenteditable in Chrome and produces the full
    // beforeinput/input pair the editors listen for.
    function exec(box, message) {
      selectAllIn(box);
      document.execCommand('insertText', false, message);
    },
    function inputEvents(box, message) {
      selectAllIn(box);
      box.dispatchEvent(new InputEvent('beforeinput', {
        bubbles: true, cancelable: true, inputType: 'insertText', data: message,
      }));
      box.dispatchEvent(new InputEvent('input', {
        bubbles: true, inputType: 'insertText', data: message,
      }));
    },
    // Last resort for a plain, uncontrolled contenteditable.
    function directWrite(box, message) {
      box.textContent = message;
      box.dispatchEvent(new InputEvent('input', {
        bubbles: true, inputType: 'insertText', data: message,
      }));
    },
  ];

  function setNativeValue(box, message) {
    const proto = box.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(box, message);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Driving the site's composer means moving focus into it, so where focus was
  // has to be remembered and put back. Without that, the caret is left in the
  // page's own chat box — which the overlay is sitting on top of — and the next
  // thing the user types goes somewhere they cannot see.
  function captureFocus() {
    let active = document.activeElement;
    // The overlay's input lives in a shadow root, so document.activeElement
    // reports the host element; the real one is a level further in.
    while (active && active.shadowRoot && active.shadowRoot.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  }

  function restoreFocus(el) {
    if (!el || typeof el.focus !== 'function') return;
    if (captureFocus() === el) return;
    try {
      el.focus({ preventScroll: true });
      // Put the caret back at the end rather than selecting the whole value.
      if (typeof el.setSelectionRange === 'function' && typeof el.value === 'string') {
        el.setSelectionRange(el.value.length, el.value.length);
      }
    } catch (e) { /* the element was removed while we were sending */ }
  }

  function pressEnter(box) {
    ['keydown', 'keypress', 'keyup'].forEach((type) => {
      box.dispatchEvent(new KeyboardEvent(type, {
        bubbles: true, cancelable: true, composed: true,
        key: 'Enter', code: 'Enter', keyCode: 13, which: 13, charCode: type === 'keypress' ? 13 : 0,
      }));
    });
  }

  /**
   * Types into the host site's own composer and submits it.
   *
   * The overlay never holds a platform token, so this is how a message gets
   * sent: it drives the page's real, already-signed-in chat box, and the
   * message goes out as the account signed in there.
   *
   * Neither site uses a plain input. Twitch's composer is Slate and Kick's is
   * Lexical, and both keep their own model of the text: assigning to the DOM
   * changes nothing they will read back. So each insertion strategy is tried in
   * turn and the box is read back afterwards to see whether it took.
   *
   * @param {object} [opts] { cheer, waitMs } — whether this message spends
   *   Bits, and how long to watch for the site to take it. A Cheer is the one
   *   message that must never be submitted twice, and the one the site takes
   *   longest to accept, so it is watched rather than nudged. The wait is an
   *   argument only so a test need not spend the whole of it.
   * @returns {Promise<{ok: boolean, reason: string}>} `reason` is 'sent', or
   *   'cheer-unconfirmed' for a Cheer the site never said it took, or one of
   *   the ways it could not be typed at all.
   */
  FCM.sendViaNativeComposer = async function (site, text, opts) {
    const message = String(text || '').trim();
    if (!message) return { ok: false, reason: 'empty' };
    const cheering = !!(opts && opts.cheer);
    const waitMs = Number((opts && opts.waitMs) || 0) || SENT_WAIT_MS;

    const box = site.composer();
    if (!box) return { ok: false, reason: 'no-composer' };

    const previousFocus = captureFocus();

    // The composer is unusable while hidden, and the "hide the site's own chat"
    // setting hides exactly the subtree it lives in — so un-hide it for the
    // duration of the send and put it back afterwards.
    const unhidden = [];
    for (let el = box; el && el !== document.body; el = el.parentElement) {
      if (el.style && el.style.visibility === 'hidden') {
        unhidden.push(el);
        el.style.visibility = 'visible';
      }
    }

    try {
      if (box.isContentEditable === false && box.disabled) {
        return { ok: false, reason: 'composer-disabled' };
      }

      box.focus();
      if (document.activeElement !== box && !box.contains(document.activeElement)) {
        // Some editors only accept input once their wrapper has been clicked.
        box.click();
        box.focus();
      }

      if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') {
        setNativeValue(box, message);
      } else {
        let ok = false;
        for (const strategy of INSERT_STRATEGIES) {
          try { strategy(box, message); } catch (e) { /* try the next one */ }
          await tick(20);
          if (landed(box, message)) { ok = true; break; }
        }
        if (!ok) return { ok: false, reason: 'insert-failed' };
      }

      // The send button is re-enabled by a React render, so give it a frame.
      await tick(60);

      const button = site.sendButton();
      if (button && !button.disabled) button.click();
      else pressEnter(box);

      // Hand focus back as soon as the message is away, so the checks below do
      // not keep the caret in the page's chat box any longer than necessary.
      restoreFocus(previousFocus);

      // A composer that emptied itself is the site telling us it accepted the
      // message. Anything still sitting there means it has not gone out — but
      // "yet" is the word the old fixed 140ms deadline was missing. Twitch
      // validates a Cheer on its own server before it clears its box, and
      // calling that a failure put the Bits message back into the panel's own
      // box and told the viewer it had not been sent, for a Cheer that had.
      // So the box is watched until it empties rather than glanced at once.
      const deadline = Date.now() + waitMs;
      const retryAt = Date.now() + SENT_RETRY_MS;
      let retried = false;
      for (;;) {
        if (!readComposer(box).trim()) return { ok: true, reason: 'sent' };
        if (Date.now() >= deadline) break;
        // One more Enter, once, for a composer that took the text and never
        // acted on it. Never for a Cheer: a second Enter on a message that
        // spends Bits can spend them twice, and a Cheer nobody is sure about
        // is worth reporting rather than risking.
        if (!retried && !cheering && Date.now() >= retryAt) {
          retried = true;
          pressEnter(box);
        }
        await tick(SENT_POLL_MS);
      }
      return { ok: false, reason: cheering ? 'cheer-unconfirmed' : 'not-submitted' };
    } catch (e) {
      return { ok: false, reason: 'error' };
    } finally {
      unhidden.forEach((el) => { el.style.visibility = 'hidden'; });
      // Backstop: every early return above lands here too, so focus is restored
      // even when the send failed part-way through.
      restoreFocus(previousFocus);
    }
  };
})(self.FCM);
