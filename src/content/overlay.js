// The overlay itself: a shadow-DOM panel pinned over the host site's own chat
// column, showing the merged feed and the cross-platform prompt.
(function (FCM) {
  'use strict';

  const GEOMETRY_KEY = FCM.STORAGE_KEYS.geometry;
  // Which chats a typed message goes to, remembered per channel rather than
  // once for everything.
  //
  // In storage.local and under its own key, deliberately, and both halves of
  // that matter. The settings blob is broadcast to every open tab the moment
  // any part of it changes, so keeping the targets there is what made picking
  // "Kick only" on one stream re-pick it on every other stream already open.
  // And a choice made on one channel is about that channel, not something to
  // carry to another device.
  const SEND_TARGETS_KEY = FCM.STORAGE_KEYS.sendTargets;
  const YOUTUBE_SEND_TARGETS_KEY = FCM.STORAGE_KEYS.youtubeSendTargets;
  // Channels remembered before the oldest is dropped. High enough that nobody
  // reaches it by watching, low enough that the entry stays a small one.
  const SEND_TARGETS_LIMIT = 200;

  // Ticks between full looks for one of the site's own menus while nothing has
  // been clicked. Ten ticks is five seconds, which only has to catch a menu the
  // site opened by itself — anything the viewer opens arms the scan directly.
  const IDLE_SCAN_TICKS = 10;

  // How long the panel stays out of the way after asking the site to open a
  // menu, before giving up on one appearing. It has to cover the time between
  // the press and the site having finished drawing — which is not the same as
  // the site having started.
  //
  // It was 1200ms, which covered the starting and not the finishing.
  // Kick's Channel Points panel is drawn low in the chat column and settles
  // upward into place, and for the first second or so of that nothing sees it:
  // it carries no role, no open state, and is drawn inside the chat column
  // rather than portalled to the end of `<body>`, so `dialogOver` cannot find
  // it at all and `coveringChat` — the one test that can — still answers "no"
  // while it is below the messages. 1200ms expired inside exactly that gap.
  // The panel came back over the rewards it had just opened, and because the
  // idle path has only `dialogOver` to go on, it could never see them to stand
  // aside a second time. Once the panel has settled, `coveringChat` holds the
  // peek on its own for as long as the menu is up, so this is only ever the
  // bridge across the drawing.
  const NATIVE_MENU_PEEK_MS = 4000;

  // How long a slider or a typed number has to stop changing before it is
  // written down. Every drag of a slider fires an input event per pixel, and
  // writing each one through means both a storage write chrome.storage starts
  // refusing partway along — quietly losing the setting the viewer just chose
  // — and a full re-render per pixel. The change is shown at once either way;
  // this only delays the write.
  const SETTINGS_SETTLE_MS = 300;

  // However convincing the evidence, the panel comes back eventually. Nothing
  // should be able to leave it invisible indefinitely.
  const PEEK_MAX_MS = 2 * 60 * 1000;

  // What the panel must keep for itself however tall the site's card is: enough
  // for the header, a few lines of chat, the composer and the status bar.
  //
  // This is a floor on the panel rather than a ceiling on the card, because the
  // two sites' cards are not the same size. A share of the column that leaves
  // Twitch's leaderboard room over-clips Kick's, whose gifter leaderboard opens
  // to 310px — measured on a 660px column, where 45% would have covered the top
  // 63px of it.
  const MIN_PANEL_HEIGHT = 260;

  const ICONS = {
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M5 12h14"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
    fit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    popout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/><path d="M21 3h-7M21 3v7M21 3l-9 9"/></svg>',
    popin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/><path d="M14 10h7M21 10V3M21 10l-9-9"/></svg>',
    // Only bundled paths go into the composer. The page can supply Twitch
    // badge and points images separately, never SVG markup.
    badge: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M10 1 19 5v6l-4 6-5 2-5-2-4-6V5zm0 2L3 6v4.5L6.3 15l3.7 1.7 3.7-1.7 3.3-4.5V6z"/><circle cx="10" cy="8" r="2.4"/><path d="M6 13q4-5 8 0l-4 2z"/></svg>',
    shield: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="m5 2 10 0 3 3-2 9-6 4-6-4-2-9zm.7 1.5L3.6 5.6l1.8 7.5 4.6 3 4.6-3 1.8-7.5-2.1-2.1z"/><path d="M6.5 5h7L15 6.5 13.4 12 10 14.4 6.6 12 5 6.5z"/></svg>',
    cheer: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M1 18 5 5l10 10-13 4zm3-3 2 2 2-.6-3.4-3.5zm1.2-4 5 5 2-.6-6.4-6.3z"/><path d="m9 6 1-3 2 .7-1.8 3zm4 3 3-2 1 2-3.2 1.3zm2 3 3-1 .5 2-3 .5zm0-11 1.8 1.7L15 4.5 13.3 3zM5 2h2v2H5z"/></svg>',
    smile: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10" cy="10" r="8.25"/><path d="M6 9h2m4 0h2m-7 3q3 4 6 0"/></svg>',
    kickSmile: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M2 10a8 8 0 1 0 16 0 8 8 0 1 0-16 0zm4-3h2v2H6zm6 0h2v2h-2zm-6.8 4h9.6q-1.2 4-4.8 4t-4.8-4z"/></svg>',
    bits: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M10 0 18 12 10 20 2 12zm0 4-5 7.6 5-1.5 5 1.5zM6 13.7l4 4 4-4-4-1.2z"/></svg>',
    points: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M1 10a9 9 0 1 0 18 0 9 9 0 0 0-18 0zm2 0a7 7 0 1 1 14 0 7 7 0 0 1-14 0z"/><path d="m10 4 1.8 4.2L16 10l-4.2 1.8L10 16l-1.8-4.2L4 10l4.2-1.8z"/></svg>',
    bubbles: '<svg viewBox="0 0 20 20" fill="currentColor"><circle cx="10" cy="5" r="4"/><circle cx="5" cy="14" r="4"/><circle cx="15" cy="14" r="4"/></svg>',
    kicks: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="m6 1 8 0 5 5v8l-5 5H6l-5-5V6zm1 2L3 7v6l4 4h6l4-4V7l-4-4z"/><path d="M6 5h3v4h1V7h1V5h4v2h-1v2h-2v2h2v2h1v2h-4v-2h-1v-2H9v4H6z"/></svg>',
    bonus: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 7h16v4H2zm1 4v7h14v-7M10 7v11M10 7C1 7 4-2 8 3zm0 0c9 0 6-9 2-4z"/></svg>',
    chatGear: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M8.6 0h2.8l.6 2.4 2 .9 2.2-1.2 2 2-1.2 2.2.8 1.8L20 8.6v2.8l-2.2.5-.8 1.9 1.2 2.1-2 2-2.2-1.2-2 .9-.6 2.4H8.6L8 17.6l-2-.9-2.2 1.2-2-2L3 13.8l-.8-1.9L0 11.4V8.6l2.2-.5L3 6.3 1.8 4.1l2-2L6 3.3l2-.9zM5 10a5 5 0 1 0 10 0 5 5 0 0 0-10 0z"/><circle cx="10" cy="10" r="2"/></svg>',
    // A crate with something dropping into it. Drawn in the same stroked style
    // as the rest of this set rather than lifted from Twitch, but deliberately
    // the same shape Twitch uses at the foot of its chat: the point of the chip
    // is that someone who has seen that icon there recognises this one here.
    drops: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v3M6.6 4l1 2M17.4 4l-1 2"/><path d="M3 21v-8l2.4-4h13.2L21 13v8z"/><path d="M3 13h18"/><path d="M10 13v2h4v-2"/></svg>',
  };

  // Whether this page has already said the stylesheet would not load. A new
  // overlay is made for every channel switch, and one failure is enough to be
  // told about.
  let stylesheetFailureLogged = false;

  FCM.createOverlay = function (options) {
    const { site, channel, onCommand } = options;
    const hostPlatform = site.id;
    const isTwitch = hostPlatform === 'twitch';
    const otherPlatform = FCM.otherPlatform(hostPlatform);

    let settings = { ...FCM.DEFAULT_SETTINGS };
    // A change made but not yet written down, and the timer that will write it.
    let settlingPatch = null;
    let settleTimer = null;
    const filter = new Set(FCM.PLATFORMS);
    const status = { twitch: { state: 'idle', channel: null }, kick: { state: 'idle', channel: null } };
    let counterpart = null;
    // Which platforms a typed message goes to, and which have a connected
    // account to send it with.
    let sendTargets = new Set(FCM.SEND_PLATFORMS);
    // YouTube uses the embedded page's account, but its explicit on/off choice
    // belongs to this host channel, just like the Twitch/Kick destinations.
    let youtubeSelected = false;
    let youtubeChoice = null;
    let youtubeChoiceLoading = false;
    let youtubeSaveChain = Promise.resolve();
    let youtubeSendState = { available: false, reason: 'composer-unavailable', accountLabel: '', sourceId: '' };
    let youtubeReady = false;
    // Who the current message is addressed to, as platform -> display name.
    // A reply has to land in the chat the person actually spoke in, so while
    // this is non-empty it overrides the chosen send targets entirely.
    // platform -> { name, messageId }. The id is what turns a reply into a
    // real threaded reply on the platform rather than an @mention that happens
    // to name somebody; it is empty when the reply was started from the
    // autocomplete, where there is no particular message being answered.
    const replyTo = new Map();
    let accounts = { twitch: { connected: false }, kick: { connected: false } };
    // Whether this viewer holds a moderator (or broadcaster) badge in each
    // connected channel. The platforms tell us; we never assume.
    const canModerate = { twitch: false, kick: false };
    // This viewer's own subscription to each connected channel, as the platform
    // reports it. Twitch is the one that says anything: the tier decides
    // whether its GIF keyboard will let them send, and the months are what a
    // resub reminder is about.
    const subscription = { twitch: null, kick: null };
    let subAnnounced = false;
    // The Cheermote prefixes this channel accepts, sent by the worker after the
    // Twitch join. Empty until then, which falls back to the global list — the
    // ones people actually type are all in it, so a Cheer typed in the first
    // second is still recognised.
    let cheermotes = [];
    const pendingSends = new Map();
    // Profile lookups still waiting on the worker, keyed the same way.
    const pendingProfiles = new Map();
    // Clip lookups: the ones still waiting, and the answers already had, so a
    // clip linked twice in an evening is asked about once.
    const pendingClips = new Map();
    const clipAnswers = new Map();
    const CLIP_ANSWERS_LIMIT = 300;
    let sendSeq = 0;
    let compose = null;
    let recentEmotes = null;
    let themeWatcher = null;
    // The last sign-in failure, kept so the settings sheet can explain it in
    // full rather than flashing it past in a toast.
    let authProblem = null;
    // The extension's own sign-in address, and which browser it belongs to, as
    // the background sends them with the accounts. The overlay cannot ask for
    // the address itself: chrome.identity is not there for content scripts, in
    // Chrome or in Firefox, which is why the note showing it used to be empty.
    let signInAddress = { redirectUri: '', browser: FCM.BROWSER };
    // Set while a drag is in progress, so its window listeners can be removed
    // even if the overlay goes away before the mouse comes back up.
    let endDrag = null;
    let manualPlacement = false;
    // The box the viewer actually chose, kept apart from what is on the panel
    // right now: a panel standing aside for a hype train is a temporary shape,
    // and saving that as their choice would make the dodge permanent.
    let manualRect = null;
    let collapsed = false;
    let destroyed = false;
    let visible = true;
    // Reads and drives the site's own chat: the cards above the message list,
    // and the bits and channel-points controls below it.
    const native = FCM.createNativeBridge(site);
    // The events the site draws in its own chat but never sends down a socket —
    // channel point redemptions that carry no message. Started and stopped by
    // syncNativeEvents once a channel is actually joined.
    const nativeEvents = FCM.createNativeEventWatcher(site, (text) => {
      if (!settings.showEvents) return;
      feed.addEvent(hostPlatform, text, filter);
    }, (prompt) => showSharePrompt(prompt));
    // Set while one of the site's own menus is open where the panel would cover
    // it — the rewards panel, the cheer menu. The panel steps aside until it
    // closes rather than painting over a menu the user just opened.
    let peeking = false;
    let peekTimers = [];
    let peekHoldUntil = 0;
    let peekStartedAt = 0;
    let focusTimers = [];
    // Until when a full look for one of the site's menus is worth doing, and how
    // many quiet ticks have passed since the last one.
    let dialogScanUntil = 0;
    let idleTicks = 0;
    let statsSignature = '';
    // What the last look at the site's own footer said about its emote picker.
    // The GIF button used to be shown and hidden inside renderNativeBar, which
    // gives up early whenever the panel is hidden or collapsed. The button now
    // has a second reason to be there that has nothing to do with this page, so
    // the reading is kept here and the decision is made in one place.
    let pageHasGifs = false;
    // The window Twitch's GIF keyboard was opened in, from a page that is not
    // Twitch. Held so that a second press brings it to the front rather than
    // reloading it out from under a GIF being picked.
    let gifWindow = null;

    // ── DOM ───────────────────────────────────────────────────────────────────

    const host = document.createElement('div');
    host.id = 'friendly-chat-merge-host';
    host.style.cssText = 'all:initial;position:static;';
    const shadow = host.attachShadow({ mode: 'open' });

    function pageParent() {
      // Firefox can insert text outside body but cannot delete it (Mozilla
      // bug 1634351). Resolve again when docking after a pop-out or body change.
      return FCM.BROWSER === 'firefox' ? (document.body || document.documentElement) : document.documentElement;
    }

    const root = document.createElement('div');
    root.className = 'fcm-root';
    // Which site the panel is sitting on. It never changes for one overlay, and
    // it is what makes Send wear the colour of the chat it posts to.
    root.dataset.host = hostPlatform;
    shadow.appendChild(root);

    // The stylesheet is a web-accessible resource rather than an inline string
    // so it stays editable as real CSS.
    fetch(chrome.runtime.getURL('src/content/overlay.css'))
      .then((r) => r.text())
      .then((css) => {
        const style = document.createElement('style');
        style.textContent = css;
        shadow.insertBefore(style, root);
      })
      .catch((e) => {
        // The panel still works unstyled, in that it is there — but unplaced,
        // hard to use, and with nothing on the page to say why. So it is said
        // in the console, once a page rather than once a channel. Firefox
        // serves this file from a moz-extension:// address, and whether a
        // content script's fetch of that is always allowed on these sites is
        // exactly the kind of thing that should not fail without a word.
        if (stylesheetFailureLogged) return;
        stylesheetFailureLogged = true;
        console.warn('Friendly Chat Extension: the overlay stylesheet could not be loaded.', e);
      });

    root.innerHTML = `
      <button class="fcm-launcher fcm-hidden" part="launcher">
        <span class="fcm-brand-mark"></span>
        <span class="fcm-launcher-text">Merged chat</span>
        <span class="fcm-launcher-badge fcm-hidden">1</span>
      </button>

      <div class="fcm-panel">
        <div class="fcm-header">
          <span class="fcm-brand"><span class="fcm-brand-mark"></span>Merged</span>
          <div class="fcm-actions">
            <button class="fcm-icon-btn fcm-hidden" data-act="reset-placement" title="Reset size and position — back over the site's own chat">${ICONS.fit}</button>
            <button class="fcm-icon-btn" data-act="recheck" title="Re-check the other platform">${ICONS.refresh}</button>
            <button class="fcm-icon-btn" data-act="popout" title="Pop out into its own window (Shift-click for always-on-top)">${ICONS.popout}</button>
            <button class="fcm-icon-btn" data-act="settings" title="Overlay settings">${ICONS.gear}</button>
            <button class="fcm-icon-btn" data-act="collapse" title="Collapse">${ICONS.minus}</button>
            <button class="fcm-icon-btn" data-act="close" title="Hide overlay">${ICONS.close}</button>
          </div>
        </div>

        <div class="fcm-update fcm-hidden" role="status"></div>

        <details class="fcm-platform-section" open>
          <summary class="fcm-section-toggle">Platforms <span class="fcm-platform-notice" role="status" aria-live="polite"></span></summary>
          <div class="fcm-chips"></div>
          <div class="fcm-prompt fcm-hidden"></div>
        </details>

        <div class="fcm-feed-wrap">
          <div class="fcm-feed"></div>
          <button class="fcm-jump fcm-hidden" type="button">
            <span class="fcm-jump-arrow">&#8595;</span>
            <span class="fcm-jump-text">Jump to live chat</span>
          </button>
        </div>

        <div class="fcm-composer">
          <div class="fcm-chatmodes fcm-hidden" role="status" aria-live="polite"></div>
          <div class="fcm-reply fcm-hidden"></div>
          <details class="fcm-send-section" open>
            <summary class="fcm-section-toggle">Send to <span class="fcm-target-summary"></span></summary>
            <div class="fcm-targets"></div>
          </details>
          <div class="fcm-recent-emotes" role="group" aria-label="Recently used emotes" hidden></div>
          <div class="fcm-composer-row">
            <div class="fcm-input" contenteditable="true" role="textbox" aria-label="Send a message"
              aria-multiline="false" spellcheck="true"></div>
            <button class="fcm-emote-btn" type="button" aria-label="Emotes and GIFs"
              title="Emotes and GIFs (or type : for emotes)">${isTwitch ? ICONS.smile : ICONS.kickSmile}</button>
          </div>
          <div class="fcm-footer">
            <div class="fcm-native"></div>
            <button type="button" class="fcm-send">${isTwitch ? 'Chat' : 'Send'}</button>
          </div>
        </div>

        <div class="fcm-statusbar">
          <span class="fcm-count">0 messages</span>
          <a class="fcm-sendnote"></a>
        </div>

        <div class="fcm-resize"><div class="fcm-resize-corner"></div></div>
        <div class="fcm-toast"></div>
        <div class="fcm-emote-peek fcm-hidden" aria-hidden="true">
          <img class="fcm-emote-peek-img" alt="">
          <div class="fcm-emote-peek-name"></div>
          <div class="fcm-emote-peek-from"></div>
        </div>
      </div>
    `;

    const $ = (sel) => root.querySelector(sel);
    const panel = $('.fcm-panel');
    const launcher = $('.fcm-launcher');
    const chipsEl = $('.fcm-chips');
    const promptEl = $('.fcm-prompt');
    const platformNotice = $('.fcm-platform-notice');
    const targetSummary = $('.fcm-target-summary');
    const platformSection = $('.fcm-platform-section');
    const sendSection = $('.fcm-send-section');
    function rememberSection(section, key) {
      section.addEventListener('toggle', () => {
        if (destroyed || (settings[key] === true) === !section.open) return;
        settings = { ...settings, [key]: !section.open };
        persistSettingSoon({ [key]: !section.open });
      });
    }
    rememberSection(platformSection, 'platformsCollapsed');
    rememberSection(sendSection, 'sendToCollapsed');
    let youtubeSuggestions = 0;
    const updateEl = $('.fcm-update');
    const feedEl = $('.fcm-feed');
    const inputEl = $('.fcm-input');
    const sendEl = $('.fcm-send');
    const emoteBtn = $('.fcm-emote-btn');
    const gifBtn = document.createElement('button');
    gifBtn.type = 'button';
    gifBtn.className = 'fcm-gif-btn fcm-hidden';
    gifBtn.textContent = 'GIF';
    const targetsEl = $('.fcm-targets');
    const replyEl = $('.fcm-reply');
    const countEl = $('.fcm-count');
    const sendNoteEl = $('.fcm-sendnote');
    const chatModesEl = $('.fcm-chatmodes');
    const toastEl = $('.fcm-toast');
    const nativeEl = $('.fcm-native');
    // Held by reference: the settings sheet grows a Reset button of its own, and
    // a selector would then be picking between two.
    const resetBtn = $('.fcm-actions [data-act="reset-placement"]');

    // Normal popup windows let several channels stay open together, including
    // on Firefox without Document PiP. Shift-click retains always-on-top PiP.

    // The box draws emotes as they are typed, and presents the small part of an
    // input's interface the rest of the composer speaks: value, selectionStart
    // and setSelectionRange.
    FCM.makeEmoteInput(inputEl, { maxLength: 480 });

    const feed = FCM.createFeed(feedEl, () => settings);
    const mentionSound = FCM.createMentionSound?.({
      getWindow: () => panel.ownerDocument?.defaultView || window, getSettings: () => settings,
      claim: () => chrome.runtime.sendMessage({ cmd: 'mentionSound' }),
    });
    feed.onMessage?.((message, row) => mentionSound?.notify(message, row));
    feed.onCount((n) => { countEl.textContent = `${n} message${n === 1 ? '' : 's'}`; });
    // The optional reader owns a separate lifecycle; it never joins a sending
    // connection or changes the Twitch/Kick counterpart for this channel.
    const youtube = FCM.attachYouTubeControls
      ? FCM.attachYouTubeControls({ site, channel, container: chipsEl.parentNode.insertBefore(document.createElement('div'), promptEl), feed, filter, onFilterChange: renderChips,
        onSuggestionsChange(count) {
          youtubeSuggestions = count;
          renderPlatformNotice();
        },
        onSendState(state) {
          if (destroyed) return;
          if (state.available) {
            youtubeSelected = !youtubeChoiceLoading && !!state.sourceId && !!state.accountLabel && youtubeChoice !== false;
          } else if (state.reason !== 'busy' || state.sourceId !== youtubeSendState.sourceId
            || state.accountLabel !== youtubeSendState.accountLabel) youtubeSelected = false;
          youtubeSendState = state;
          FCM.setYouTubeIdentity(state.accountLabel);
          if (youtubeReady) { renderTargets(); refreshSendNote(); }
        } })
      : null;
    youtubeReady = true;

    // ── Scrolling back through the chat ───────────────────────────────────────
    //
    // Reading something a few screens up should not be interrupted by the feed
    // jumping to the newest line — so it holds still, and this is the way back.
    // The count is what makes holding still safe: you can see how much is
    // waiting rather than wondering whether the chat has died.
    const jumpEl = $('.fcm-jump');
    const jumpTextEl = $('.fcm-jump-text');

    feed.onPinChange((pinned, missed) => {
      jumpEl.classList.toggle('fcm-hidden', pinned);
      if (pinned) return;
      jumpTextEl.textContent = missed
        ? `${missed} new message${missed === 1 ? '' : 's'}`
        : 'Jump to live chat';
      jumpEl.title = missed
        ? `${missed} new message${missed === 1 ? '' : 's'} since you scrolled up — click to catch up`
        : 'Back to the newest messages';
    });

    // Scrolls and nothing else. Coming back to the live end is about reading,
    // so the caret is left wherever the viewer put it.
    jumpEl.addEventListener('click', () => feed.scrollToBottom());

    // ── Holding still over an emote ───────────────────────────────────────────
    //
    // Chat emotes are drawn small enough to read a line of text around, which is
    // right for reading and no use at all for "what is that". A pause over one
    // shows it at the largest size its provider has, with its name and where it
    // came from.
    //
    // One delegated listener on the panel, which covers both the feed and the
    // picker, rather than a pair on every emote in a feed of four hundred rows.
    const EMOTE_PEEK_DELAY_MS = 1000;
    const peekEl = $('.fcm-emote-peek');
    const peekImg = $('.fcm-emote-peek-img');
    const peekName = $('.fcm-emote-peek-name');
    const peekFrom = $('.fcm-emote-peek-from');
    let emotePeekTimer = null;
    let peekedEl = null;

    function hideEmotePeek() {
      clearTimeout(emotePeekTimer);
      emotePeekTimer = null;
      peekedEl = null;
      peekEl.classList.add('fcm-hidden');
    }

    // The emote under the pointer, whether it is a row in the feed, a cell in
    // the picker or a line of the autocomplete.
    function emoteImageAt(target) {
      if (!target || !target.closest) return null;
      return target.closest('.fcm-emote, .fcm-emote-cell img, .fcm-ac-item img');
    }

    /**
     * Puts the preview beside the emote, inside the panel.
     *
     * Above it by preference, below when there is no room above — the pointer
     * is at the emote, so covering what is underneath is fine and covering the
     * emote itself is not.
     */
    function placeEmotePeek(anchor) {
      const box = panel.getBoundingClientRect();
      const at = anchor.getBoundingClientRect();
      const own = peekEl.getBoundingClientRect();
      const gap = 8;
      let top = at.top - box.top - own.height - gap;
      if (top < 4) top = at.bottom - box.top + gap;
      top = Math.max(4, Math.min(top, box.height - own.height - 4));
      let left = at.left - box.left + (at.width / 2) - (own.width / 2);
      left = Math.max(4, Math.min(left, box.width - own.width - 4));
      peekEl.style.left = `${Math.round(left)}px`;
      peekEl.style.top = `${Math.round(top)}px`;
    }

    function showEmotePeek(img) {
      const name = img.getAttribute('alt') || '';
      if (!name) return;
      const youtubeEmote = img.classList.contains('youtube-emote');
      const known = youtubeEmote ? null : FCM.findEmote(name);
      const src = (known && known.url) || img.getAttribute('src') || '';
      if (!src) return;

      // The larger size is a fresh request, so at this point the image has no
      // width and the box would be placed around nothing. Placing it again when
      // the picture arrives is what stops a wide emote near the panel's right
      // edge being clipped by it, and what keeps the box centred on the emote
      // it is describing. A cached image still fires this, where it is a no-op.
      peekImg.onload = () => { if (peekedEl === img) placeEmotePeek(img); };
      peekImg.referrerPolicy = youtubeEmote ? 'no-referrer' : '';
      peekImg.src = FCM.largerEmoteUrl(src);
      peekImg.alt = name;
      peekName.textContent = name;
      // Whose it is says more than which provider served it, so it leads.
      const owner = known && known.owner;
      // A Twitch emote in a message arrives as an id and a position rather than
      // by name, so it is drawn without ever being in a store and the lookup
      // above finds nothing. The row still says which platform drew it, which
      // is less than the store would have said and better than saying nothing.
      const fromClass = img.classList.contains('twitch-emote') ? 'Twitch'
        : img.classList.contains('kick-emote') ? 'Kick' : youtubeEmote ? 'YouTube' : '';
      const source = (known && known.source) || fromClass;
      peekFrom.textContent = owner
        ? `${owner}${source ? ` · ${source}` : ''}`
        : source;
      peekFrom.classList.toggle('fcm-hidden', !peekFrom.textContent);

      peekEl.classList.remove('fcm-hidden');
      // Measured only once it is on screen, or it has no size to place by.
      placeEmotePeek(img);
    }

    panel.addEventListener('mouseover', (e) => {
      const img = emoteImageAt(e.target);
      if (!img || img === peekedEl) return;
      hideEmotePeek();
      peekedEl = img;
      emotePeekTimer = setTimeout(() => {
        // Gone from under the pointer while we waited: a trimmed row, a
        // re-rendered picker.
        if (peekedEl !== img || !img.isConnected) { hideEmotePeek(); return; }
        showEmotePeek(img);
      }, EMOTE_PEEK_DELAY_MS);
    });

    panel.addEventListener('mouseout', (e) => {
      const img = emoteImageAt(e.target);
      if (!img || img !== peekedEl) return;
      // Moving within the same image is not leaving it.
      if (e.relatedTarget && emoteImageAt(e.relatedTarget) === img) return;
      hideEmotePeek();
    });

    // A feed that scrolls out from under the pointer, or a picker that closes,
    // leaves the preview pointing at nothing.
    feedEl.addEventListener('scroll', hideEmotePeek, { passive: true });

    // ── Placement ─────────────────────────────────────────────────────────────

    // Last box we successfully matched. Keeping it means a momentary miss —
    // the site re-rendering its chat, an ad break swapping the column out —
    // leaves the overlay where it is instead of making it jump.
    let lastGoodRect = null;

    // Only used before the chat has ever been found, so the overlay is not
    // invisible on a page whose chat markup we do not recognise.
    function dockRight() {
      if (lastGoodRect) return;
      const w = Math.min(360, Math.max(260, Math.round(window.innerWidth * 0.24)));
      applyRect({
        left: window.innerWidth - w - 16,
        top: 80,
        width: w,
        height: Math.round(window.innerHeight * 0.68),
      });
    }

    /**
     * Keeps a box within reach of the window it is being drawn in.
     *
     * The same rule the drag uses: a panel may hang off the edge, because
     * someone dragging it there meant to, but never so far that there is
     * nothing left to take hold of.
     */
    function clampToViewport(r) {
      return {
        left: Math.max(0, Math.min(window.innerWidth - 80, r.left)),
        top: Math.max(0, Math.min(window.innerHeight - 40, r.top)),
        width: Math.max(240, Math.min(r.width, window.innerWidth)),
        height: Math.max(160, Math.min(r.height, window.innerHeight)),
      };
    }

    /**
     * The same box, brought wholly back onto the screen.
     *
     * For a box being restored rather than dragged. One saved on a 2560px
     * monitor is entirely off a 1280px one, and every way back — the reset
     * button, the header's double-click, the settings sheet — is inside the
     * panel, so the overlay became unreachable on that site until extension
     * storage was cleared by hand. A sliver at the edge is not enough either:
     * the controls that undo it sit at the far end of the header.
     */
    function clampWhollyOnScreen(r) {
      const box = clampToViewport(r);
      return {
        ...box,
        left: Math.max(0, Math.min(window.innerWidth - box.width, box.left)),
        top: Math.max(0, Math.min(window.innerHeight - box.height, box.top)),
      };
    }

    function applyRect(r) {
      panel.style.left = `${Math.round(r.left)}px`;
      panel.style.top = `${Math.round(r.top)}px`;
      panel.style.width = `${Math.round(r.width)}px`;
      panel.style.height = `${Math.round(r.height)}px`;
    }

    // The cards found by the last structural search, and the inset they came to.
    let cardEls = [];
    let lastCardInset = 0;
    // The block the cards came to as one box, kept so a panel the viewer placed
    // by hand can be asked whether it is sitting on top of them.
    let lastCards = null;

    /**
     * Re-runs the search for the site's cards.
     *
     * This is the expensive half — it walks the chat column's levels — so it
     * runs on the 500 ms tick and nothing faster. Everything in between only
     * re-measures the elements it found, which matters because placement is
     * also bound to `scroll`, and on a busy channel the site's own message list
     * scrolls on every message that arrives.
     */
    function refreshCards() {
      const found = native.cards(settings.revealHighlights !== false);
      lastCards = found;
      cardEls = found ? found.elements : [];
    }

    /**
     * How much of the chat column's top to leave to the site itself.
     *
     * Twitch and Kick both stack their live cards there — hype train, poll,
     * prediction, pinned message, the bits leaderboard — and the overlay used
     * to sit straight over them. Measuring the block and starting below it hands
     * that strip back, so the real card is visible and still fully interactive,
     * which no copy of it inside the overlay could be.
     *
     * The result is capped: a tall card must not squeeze the feed out entirely.
     */
    function cardInsetFor(columnRect) {
      if (!cardEls.length) { lastCardInset = 0; return 0; }
      let bottom = -Infinity;
      for (const el of cardEls) {
        // A card the site has just swapped out measures nothing useful. Holding
        // the last inset keeps the panel still until the next tick re-finds
        // them, rather than snapping to the top and back down again.
        if (!el.isConnected) return lastCardInset;
        const r = el.getBoundingClientRect();
        if (r.height >= 6) bottom = Math.max(bottom, r.bottom);
      }
      const gap = bottom === -Infinity ? 0 : bottom - columnRect.top;
      const room = Math.round(columnRect.height) - MIN_PANEL_HEIGHT;
      lastCardInset = gap <= 2 ? 0 : Math.max(0, Math.min(Math.round(gap), room));
      // A minimum chat height must never force it over a notification.
      if (lastCards.noticeBottom) lastCardInset = Math.max(lastCardInset, lastCards.noticeBottom - columnRect.top);
      return lastCardInset;
    }

    /**
     * Keeps a dragged panel where the viewer put it, except when the site draws
     * a card underneath it.
     *
     * Placing the panel by hand used to switch card-dodging off altogether, so
     * a hype train or a pinned message arriving under a moved panel was simply
     * covered. Moving the panel is a statement about where it belongs, though,
     * not a request to sit on top of the stream's own cards.
     *
     * So the box the viewer chose is the one that gets applied, unless it
     * actually overlaps the cards — and then only the top edge gives way, the
     * bottom edge stays where they left it, and the panel goes straight back
     * the moment the card ends. A panel dragged somewhere else entirely never
     * overlaps and is never touched.
     */
    function syncManualPlacement() {
      if (!manualRect) return;
      // Mid-drag the viewer is the one moving it. Standing aside underneath
      // their mouse would fight them for the panel.
      if (endDrag) return;

      const box = clampToViewport(manualRect);
      const cards = lastCards;
      if (cards && overlapsCards(box, cards)) {
        const bottom = box.top + box.height;
        // The bottom edge is theirs and stays put, so the panel gives up height
        // rather than walking down the page. It gives up no more than it can
        // spare: a partial dodge still shows most of the card.
        const top = Math.max(box.top, Math.min(cards.bottom, bottom - MIN_PANEL_HEIGHT), cards.noticeBottom || 0);
        box.top = Math.round(top);
        box.height = Math.max(0, Math.round(bottom - top));
      }

      if (collapsed) {
        // Auto-height while collapsed, so the height is not ours to set.
        panel.style.left = `${Math.round(box.left)}px`;
        panel.style.top = `${Math.round(box.top)}px`;
        panel.style.width = `${Math.round(box.width)}px`;
        return;
      }
      applyRect(box);
    }

    // Whether a box the viewer chose is sitting over the site's own cards.
    // Checked in both directions: a panel dragged off to the side of the page,
    // or below the card block, has nothing to move for.
    function overlapsCards(box, cards) {
      const right = box.left + box.width;
      const bottom = box.top + box.height;
      if (right <= cards.left + 2 || box.left >= cards.right - 2) return false;
      return bottom > cards.top + 2 && box.top < cards.bottom - 2;
    }

    /**
     * Asks for a placement pass on the next frame.
     *
     * Scroll and resize arrive far more often than the panel can usefully move.
     * The scroll listener is on the window in the capture phase, so the site's
     * own message list scrolling itself on every batch of messages reaches it
     * too — dozens of times a second on a busy channel, on top of anything the
     * viewer scrolls themselves. Each pass searches the document for the chat
     * column and forces a layout to measure it, which is not a thing to do per
     * event. One pass per frame is as often as it could possibly matter.
     */
    let placementFrame = null;
    function schedulePlacement(event) {
      if (destroyed || placementFrame !== null) return;
      // Captured scrolls from our shadow tree are retargeted to the host.
      // They move the feed, never the page column the panel is placed over.
      if (event && event.type === 'scroll' && event.target === host) return;
      // Kick autoscrolls its native messages behind the overlay as well. That
      // scroller moves no surrounding cards or column; resize/page scrolls do.
      if (event && event.type === 'scroll' && hostPlatform === 'kick'
        && event.target?.id === 'chatroom-messages') return;
      if (!window.requestAnimationFrame) { syncPlacement(); return; }
      placementFrame = window.requestAnimationFrame(() => {
        placementFrame = null;
        syncPlacement();
      });
    }

    function syncPlacement() {
      if (destroyed) return;
      // In its own window the panel fills the window, and the page's chat
      // column has nothing to say about where it goes.
      if (poppedOut()) return;
      if (manualPlacement) { syncManualPlacement(); return; }
      const target = site.chatContainer();
      if (!target) { dockRight(); return; }

      const r = target.getBoundingClientRect();
      // A chat that is currently hidden (collapsed right column, mid re-render)
      // reports a zero or near-zero box; hold the last good one rather than
      // shrinking the overlay to nothing.
      if (r.width < 80 || r.height < 60) { dockRight(); return; }

      // The panel is border-box, so these are exactly the chat's own outer
      // width and height, less whatever is being left to the site's own card.
      const inset = cardInsetFor(r);
      lastGoodRect = {
        left: r.left,
        top: r.top + inset,
        width: r.width,
        height: Math.max(0, r.height - inset),
      };
      observeTarget(target);
      // While collapsed the panel is auto-height, so only track position and
      // width; the full height is restored when it expands again.
      if (collapsed) {
        panel.style.left = `${Math.round(lastGoodRect.left)}px`;
        panel.style.top = `${Math.round(lastGoodRect.top)}px`;
        panel.style.width = `${Math.round(lastGoodRect.width)}px`;
        return;
      }
      applyRect(lastGoodRect);
    }

    let placementTimer = null;
    let resizeObserver = null;
    let observedTarget = null;

    // The site replaces its chat node on navigation and on theatre-mode toggles,
    // which silently detaches the observer, so the observed element is
    // re-checked every sync rather than only at mount.
    function observeTarget(target) {
      if (target === observedTarget) return;
      if (!window.ResizeObserver) return;
      if (!resizeObserver) resizeObserver = new ResizeObserver(() => schedulePlacement());
      resizeObserver.disconnect();
      resizeObserver.observe(target);
      observedTarget = target;
    }

    // True while the viewer has collapsed the site's own chat. The overlay is a
    // chat, so hiding the chat should hide it too — otherwise collapsing chat to
    // watch full-width leaves this sitting over the video, which is the one
    // thing the viewer just said they did not want.
    let pageChatHidden = false;
    // Consecutive ticks the chat has read as collapsed. Two are needed to act
    // on it, so a column mid-layout is not mistaken for one put away.
    let collapsedTicks = 0;

    /**
     * Follows the site's own show/hide chat control.
     *
     * Nothing about the overlay's own visibility is touched, so whatever state
     * it was in — open, or closed to its launcher — is what comes back when the
     * chat does. The panel and the launcher are both taken off screen, because
     * a floating button is still something in the way of a video someone has
     * just cleared the chat off.
     *
     * Two readings in a row are needed before hiding, and none before showing
     * again. A chat column exists for a moment during page load with no size
     * yet, and hiding for one tick and coming straight back is worse than
     * taking half a second to notice — while a chat that is genuinely collapsed
     * stays collapsed, so it is only ever half a second late.
     *
     * This used to wait for the chat to have been found laid out at least once,
     * which read as caution and was actually a hole: someone who keeps chat
     * collapsed never lays it out at all, so on the load where the overlay most
     * obviously should not appear, it always did.
     */
    function syncPageChatVisibility() {
      const collapsed = !!(site.chatCollapsed && site.chatCollapsed());
      collapsedTicks = collapsed ? collapsedTicks + 1 : 0;
      const hidden = collapsedTicks >= 2;
      if (hidden === pageChatHidden) return;
      pageChatHidden = hidden;
      root.classList.toggle('fcm-page-chat-hidden', hidden);
      // Nothing of ours is on screen to be covered, so nothing is standing
      // aside for the site's menus either.
      if (hidden) setPeek(false);
      else syncPlacement();
    }

    function tick() {
      displayFont.refresh();
      // Popped out, most of this is about a panel that is over the page, and
      // it is not. What still matters is the page itself: its balances are
      // still this channel's, and its redemptions still belong in the feed.
      if (poppedOut()) {
        syncPageChatVisibility();
        syncNativeBar();
        syncNativeEvents();
        return;
      }
      refreshCards();
      syncPlacement();
      syncPageChatVisibility();
      syncPeek();
      syncNativeBar();
      // Both sites replace their message list outright often enough that this
      // cannot be attached once and forgotten. start() re-attaches only when
      // the list it is watching is no longer the one on the page.
      syncNativeEvents();
    }

    /**
     * Turns the native-chat event watcher on and off.
     *
     * On only while the overlay is showing the very channel this page is: the
     * page's own chat is the only place a no-message channel point redemption
     * exists, and it belongs to that channel alone. Reading it into a feed
     * joined to somebody else would be worse than the row being missing.
     */
    function syncNativeEvents() {
      const joined = status[hostPlatform] && status[hostPlatform].channel;
      if (joined && joined === FCM.normalizeChannel(channel)) nativeEvents.start();
      else nativeEvents.stop();
    }

    function watchPlacement() {
      tick();
      window.addEventListener('resize', schedulePlacement, { passive: true });
      window.addEventListener('scroll', schedulePlacement, { passive: true, capture: true });
      // Twitch's own chat-width drag handle, sidebar collapses and ad breaks all
      // move the column without firing anything we can hook, so a poll backs the
      // observer up. The same tick re-reads the balances and notices one of the
      // site's own menus opening.
      placementTimer = setInterval(tick, 500);
      // Half a second is fine for layout and far too slow for a menu the user
      // just clicked open, so input on the page brings the next few checks
      // forward rather than raising the poll rate for everything.
      document.addEventListener('click', schedulePeekCheck, true);
      // Kick's menus are Radix, which opens them on pointerdown and never waits
      // for the click — so a press held still, or moved far enough that the
      // click is cancelled, opened the panel and sent no click at all, and the
      // overlay went on sitting over it until the slow backstop noticed seconds
      // later. Pressing is the moment a menu appears on either site, so that is
      // what the check follows; the click above stays for the menus that really
      // do wait for one.
      document.addEventListener('pointerdown', schedulePeekCheck, true);
      // A keystroke rarely opens a menu, and this fires for every character
      // typed into the site's own chat box, so it only arms the next tick's
      // scan rather than scheduling checks of its own.
      document.addEventListener('keydown', armDialogScan, true);
    }

    // ── Standing aside for the site's own menus ───────────────────────────────

    function clearPeekTimers() {
      peekTimers.forEach(clearTimeout);
      peekTimers = [];
    }

    function schedulePeekCheck() {
      if (destroyed) return;
      armDialogScan();
      clearPeekTimers();
      peekTimers = [80, 260, 600].map((ms) => setTimeout(() => {
        if (!destroyed) syncPeek();
      }, ms));
    }

    // Looking for a menu means a document-wide query, which on Twitch costs
    // more than everything else on the tick put together. A menu can only
    // appear because the viewer did something, so the scan is armed by input
    // instead of run every time.
    function armDialogScan() {
      dialogScanUntil = Date.now() + 1500;
    }

    /**
     * Twitch draws its rewards panel and its cheer menu inside the chat column,
     * at a z-index the overlay sits far above, so a menu the user opens would
     * otherwise be painted straight over. While one is open the panel steps
     * aside and stops taking clicks, and comes back the moment the menu closes.
     */
    function syncPeek() {
      if (destroyed) return;
      // A menu on the page cannot be covered by a panel that is not on it.
      if (poppedOut()) { if (peeking) setPeek(false); return; }
      const box = visible && !panel.classList.contains('fcm-hidden')
        ? panel.getBoundingClientRect()
        : null;

      if (peeking) {
        // Long enough that nothing is standing aside for something that is
        // never going away.
        if (peekStartedAt && Date.now() - peekStartedAt > PEEK_MAX_MS) {
          setPeek(false);
          return;
        }
        // A menu already found: the question is only whether that one is still
        // there, which costs a rect rather than a search of the document.
        if (native.dialogStillOpen()) return;
        // Or, whatever it is and wherever it came from, something is still
        // painted over the chat. This is the one that does not depend on
        // recognising the site's markup, which is what kept catching Kick out.
        if (native.coveringChat()) return;
        // None found yet. A peek the overlay starts itself begins *before* the
        // site has drawn its menu — there is nothing to find at that moment —
        // so this is where that menu gets picked up. Without it the peek only
        // ever lasted as long as the hold below and the panel came straight
        // back over the menu it had just opened.
        if (native.dialogOver(box)) return;
        if (Date.now() < peekHoldUntil) return;
        setPeek(false);
        return;
      }

      // Idle, the scan is skipped entirely bar a slow backstop, so a menu the
      // site opens by itself is still noticed eventually.
      if (Date.now() >= dialogScanUntil && ++idleTicks < IDLE_SCAN_TICKS) return;
      idleTicks = 0;

      if (native.dialogOver(box)) setPeek(true);
    }

    function setPeek(next) {
      if (peeking === next) return;
      peeking = next;
      peekStartedAt = next ? Date.now() : 0;
      panel.classList.toggle('fcm-peek', peeking);
    }

    // ── Bits, Kicks and channel points ────────────────────────────────────────

    // Keep each button in place across balance changes so a refresh never
    // takes keyboard focus away or moves the caret in the editable sibling.
    function nativeButton(container, kind, label, icon, before = null) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fcm-native-chip';
      button.dataset.kind = kind;
      button.innerHTML = icon;
      button.hidden = true;
      button.addEventListener('click', () => openNative(kind));
      container.insertBefore(button, before);

      const amount = document.createElement('span');
      amount.className = 'fcm-native-val';
      button.appendChild(amount);
      let artwork;
      return (visible, { value = '', image = '', hint = '' } = {}) => {
        button.hidden = !visible;
        if (!visible) { value = image = ''; }
        amount.textContent = value;
        button.title = value ? `${label} (${value})` : label;
        if (visible && hint) button.title += ' — ' + hint;
        button.setAttribute('aria-label', button.title);
        if (image === (artwork?.src || '')) return;
        artwork?.remove();
        artwork = null;
        if (!image) return;
        const img = document.createElement('img');
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => img.remove());
        img.src = image;
        button.insertBefore(img, amount);
        artwork = img;
      };
    }

    const composerRow = $('.fcm-composer-row');
    const identity = nativeButton(composerRow, 'identity', 'Chat Identity',
      isTwitch ? ICONS.badge : ICONS.shield, inputEl);
    const cheer = isTwitch && nativeButton(composerRow, 'cheer', 'Cheer with Bits', ICONS.cheer, emoteBtn);
    const chatSettings = nativeButton($('.fcm-footer'), 'settings', 'Chat Settings', ICONS.chatGear, sendEl);
    // Native order is also the keyboard navigation order.
    const bits = isTwitch && nativeButton(nativeEl, 'bits', 'Bits — Power-ups & Rewards', ICONS.bits);
    const points = nativeButton(nativeEl, 'points', 'Channel Points', isTwitch ? ICONS.points : ICONS.bubbles);
    const kicks = !isTwitch && nativeButton(nativeEl, 'bits', 'Send KICKs', ICONS.kicks);
    const drops = isTwitch && nativeButton(nativeEl, 'drops', 'Drops', ICONS.drops);
    const claim = nativeButton(nativeEl, 'claim', 'Claim bonus', ICONS.bonus);

    // Native control discovery walks the site's footer and reads layout. Share
    // one fresh snapshot within a tick, including when only auto-claim needs it.
    // Nothing is cached across ticks or a user opening a native control.
    function syncNativeBar() {
      const needed = !destroyed && ((visible && !collapsed) || settings.autoClaimBonus !== false);
      const read = needed ? native.stats() : null;
      renderNativeBar(read);
      claimBonusIfWaiting(read);
    }

    function renderNativeBar(read) {
      if (destroyed) return;
      // When the panel returns, the next tick updates any changed controls.
      if (!visible || collapsed) return;
      // Read whether or not the balances are wanted: the GIF button follows
      // the site's emote picker, which is not a balance and not that setting.
      read = read || native.stats();
      const showBalances = settings.showNativeStats !== false;
      const signature = JSON.stringify([showBalances, read]);
      if (signature === statsSignature) return;
      statsSignature = signature;

      pageHasGifs = read.hasGifs;
      updateGifButton();

      identity(read.hasIdentity, { image: read.identityIcon });
      chatSettings(read.hasSettings);
      points(showBalances && read.hasPoints, { value: read.points, image: read.pointsIcon });
      claim(showBalances && read.canClaim);
      if (isTwitch) {
        cheer(read.hasCheer);
        bits(showBalances && read.hasBits, { value: read.bits });
        drops(showBalances && read.hasDrops);
      } else {
        // Keep Send KICKs clickable. The menu is resolved again on each click,
        // even if the last balance check found no opener.
        kicks(showBalances, {
          value: read.bits || '0',
          hint: read.bits ? '' : 'balance unavailable, showing 0',
        });
      }
    }

    /**
     * Presses the site's own "claim bonus" control as soon as one appears.
     *
     * The chest is the one part of channel points that is lost purely by not
     * being at the keyboard: it is there for a couple of minutes and then gone,
     * and the panel already knew about it — it drew a button and waited to be
     * noticed. This presses it instead.
     *
     * Deliberately not part of the bar's own render, which stops the moment the
     * panel is hidden or collapsed. The bonus is on the page either way, and
     * someone who has collapsed the panel to watch has not stopped wanting
     * their points.
     *
     * Only automatically press a named control, once per chest. A bonus
     * identified by its icon alone needs an explicit click from the viewer.
     */
    let claimed = false;

    function claimBonusIfWaiting(stats) {
      if (destroyed || settings.autoClaimBonus === false) return;
      if (!stats.canClaim) { claimed = false; return; }
      if (claimed || !stats.claimNamed) return;
      claimed = true;
      if (!native.activate('claim')) return;
      // Refresh the bonus icon after claiming.
      statsSignature = '';
      toast(`Claimed the ${FCM.PLATFORM_META[hostPlatform].name} bonus`);
    }

    /**
     * Hands the click to the site's own control.
     *
     * The overlay never spends anything itself. It holds no token that could,
     * and the redemption rules — which reward costs what, which are paused,
     * which need text typed in — belong to the platform. So the site's own menu
     * is opened, over its own chat, and the panel steps aside while it is up.
     */
    function openNative(kind) {
      const meta = FCM.PLATFORM_META[hostPlatform];
      if (kind === 'claim') {
        // A bonus is a single click with no menu behind it, so there is nothing
        // to stand aside for.
        toast(native.activate('claim')
          ? `Claimed the ${meta.name} bonus`
          : 'That bonus is no longer there');
        statsSignature = '';
        return;
      }
      // Step aside before pressing the native control, in the same task, so
      // the site can draw its menu even when animation frames are throttled.
      peekHoldUntil = Date.now() + NATIVE_MENU_PEEK_MS;
      // Armed before the click, so the element the site draws in response is
      // seen being added even on a site that gives its menu no role to match on.
      native.expectMenu();
      setPeek(true);
      if (!native.activate(kind)) {
        peekHoldUntil = 0;
        setPeek(false);
        toast(hostPlatform === 'kick' && kind === 'bits'
          ? 'Send KICKs is unavailable in this chat right now'
          : `${meta.name} is not showing that control on this page`);
        return;
      }
      schedulePeekCheck();
    }

    // ── GIFs, through the site's own keyboard ─────────────────────────────────

    /**
     * Whether the window opened for a GIF is still there.
     *
     * Asked rather than remembered: the viewer closes that window whenever they
     * please, and the handle goes stale without telling anyone. Reading it can
     * throw once the window is gone, which is an answer of its own.
     */
    function gifWindowOpen() {
      if (!gifWindow) return false;
      try {
        if (!gifWindow.closed) return true;
      } catch (e) { /* gone, and saying so is the point */ }
      gifWindow = null;
      return false;
    }

    /**
     * What the GIF button says about this viewer's standing, and whether it is
     * there at all.
     *
     * The tier is Twitch's rule, not ours — Tier 2 and Tier 3 subscribers may
     * send GIFs — so the button says where the viewer stands rather than
     * hiding itself, and lights up in the platform's colour once it knows the
     * keyboard will accept them. The rest of the answer lives in gifButtonState,
     * where a page with no Twitch on it and a page that is Twitch are decided
     * the same way and can be checked without a browser.
     */
    function updateGifButton() {
      const state = FCM.gifButtonState({
        hostPlatform,
        pageHasGifs,
        twitchChannel: status.twitch.channel,
        subscription: subscription.twitch,
        windowOpen: gifWindowOpen(),
      });
      gifBtn.classList.toggle('fcm-hidden', !state.show);
      gifBtn.dataset.tier = String(state.tier || '');
      if (state.cross) gifBtn.dataset.to = 'twitch';
      else delete gifBtn.dataset.to;
      gifBtn.title = state.title;
    }

    /**
     * Opens Twitch's own GIF keyboard, and stands aside for it.
     *
     * There is no endpoint for sending a GIF, and Twitch's keyboard is where
     * Twitch applies its own rules — the subscriber tier, the channel's
     * setting, the thirty-second cooldown, the content rating. So the site's
     * picker is opened on its GIFs tab, over the site's own chat, exactly the
     * way a Cheer goes through the site's own chat box.
     */
    let openingGifs = false;

    async function openGifKeyboard() {
      if (destroyed || openingGifs) return;
      // No Twitch on this page to open a keyboard in, so one is opened
      // somewhere there is.
      if (hostPlatform !== 'twitch') { openGifErrand(); return; }
      const sub = subscription.twitch;
      if (sub && sub.subscribed && sub.tier === 1) {
        toast('GIFs in chat are a Tier 2 and Tier 3 perk — Twitch will offer the upgrade');
      } else if (sub && !sub.subscribed) {
        toast('GIFs in chat are for Tier 2 and Tier 3 subscribers of this channel');
      }
      openingGifs = true;
      // The site's own chat has to be on screen before its picker will draw,
      // so the panel steps aside first and the press follows.
      peekHoldUntil = Date.now() + NATIVE_MENU_PEEK_MS;
      native.expectMenu();
      setPeek(true);
      let result;
      try {
        result = await FCM.openNativeGifKeyboard(site);
      } catch (e) {
        result = { ok: false, reason: 'error' };
      } finally {
        openingGifs = false;
      }
      if (destroyed) return;
      if (!result.ok) {
        peekHoldUntil = 0;
        setPeek(false);
        toast('Twitch is not showing its emote picker on this page');
        return;
      }
      if (result.reason === 'picker') {
        toast("Opened Twitch's emote picker — the GIFs tab is where GIFs are, when the channel allows them");
      }
      schedulePeekCheck();
    }

    /**
     * Opens Twitch's own GIF keyboard in a window of its own.
     *
     * The merged panel already sends to Twitch from here, but only text: the
     * Helix endpoint takes a string, and the address of a GIF pasted into it
     * arrives as an address. The keyboard is the only thing that sends a GIF,
     * it only exists inside a twitch.tv document, and there is not one on this
     * page — so a small one is opened beside the stream, on Twitch's own popout
     * chat for the channel this panel is already joined to. Nothing here is
     * peeked aside for: peek reveals what is under the panel on this page, and
     * what is under it here is Kick.
     *
     * The GIF comes back on its own. This tab's Twitch socket is joined to the
     * same channel, so the picture arrives in the merged feed the way every
     * other subscriber's GIF always has.
     */
    function openGifErrand() {
      const plan = FCM.gifClickPlan({
        twitchChannel: status.twitch.channel,
        subscription: subscription.twitch,
        windowOpen: gifWindowOpen(),
      });
      if (plan.act === 'none') { toast(plan.note); return; }
      if (plan.act === 'focus') {
        try { gifWindow.focus(); } catch (e) { gifWindow = null; }
        toast(plan.note);
        return;
      }
      // The window the press happened in. A popped-out panel is a window of its
      // own, and the gesture the browser wants belongs to the document that saw
      // the click, not to the tab standing behind it.
      const opener = (poppedOut() && pipWindow) || window;
      let opened = null;
      try {
        opened = opener.open(plan.url, plan.name, FCM.gifWindowFeatures(opener, window.screen));
      } catch (e) {
        opened = null;
      }
      if (!opened) {
        // The browser refuses a window it did not see asked for — Firefox's
        // popup blocker holds extensions to that as well — and there is nothing
        // to be done about it from in here except hand over the address. The
        // feed makes a link of it; a toast is gone in two seconds.
        feed.addSys(`[Twitch] The browser would not open the window for Twitch's GIF keyboard. `
          + `It is at ${plan.url}`);
        toast('The browser would not open the window — the address is in the feed');
        return;
      }
      // Kept, so the next press raises this window instead of reloading it.
      // Keeping it means not passing noopener, which leaves that Twitch document
      // holding a handle on this one; it is Twitch's own chat, opened by this
      // viewer, and nothing here ever listens to a message from it.
      gifWindow = opened;
      updateGifButton();
      toast(plan.note);
    }

    // ── The prompts Twitch draws for this viewer ──────────────────────────────

    // How long the panel stands aside when asked to show one of the site's
    // own prompts. Long enough to read it and press it; the panel comes back
    // on its own afterwards.
    const PROMPT_PEEK_MS = 20 * 1000;

    function promptStillThere(prompt) {
      const btn = prompt && prompt.share;
      if (!btn || btn.isConnected === false) return false;
      if (!btn.getBoundingClientRect) return true;
      const r = btn.getBoundingClientRect();
      return r.width > 0 || r.height > 0;
    }

    /**
     * Something Twitch is asking this viewer to share — a watch streak, a
     * resub — drawn as a row with the site's own Share button behind it.
     *
     * The prompt only exists on the site's own chat, which the panel covers,
     * so without this it was simply never seen. Nothing here shares anything
     * on its own: Share presses Twitch's button, which is Twitch's to decide
     * what to do with, and the panel steps aside in case that opens a box to
     * type into.
     */
    function showSharePrompt(prompt) {
      if (destroyed || settings.showShareReminders === false || !prompt) return;
      const kindLabel = { streak: 'Watch streak', resub: 'Resub' }[prompt.kind] || 'Share';
      const el = document.createElement('div');
      el.className = 'fcm-sys fcm-sys-prompt';
      el.dataset.platform = hostPlatform;
      el.innerHTML = `<span class="fcm-sys-time">${FCM.ftime()}</span>`
        + '<span class="fcm-sys-tag">FOR YOU</span>'
        + `<span class="fcm-sys-label fcm-sys-${hostPlatform}">${FCM.escapeHtml(kindLabel)}</span>`
        + '<span class="fcm-sys-body"></span>';
      // Set as text: every word of it came off the page.
      el.querySelector('.fcm-sys-body').textContent = prompt.text;

      const actions = document.createElement('span');
      actions.className = 'fcm-prompt-actions';
      const action = (label, cls, title, run) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `fcm-prompt-btn${cls ? ` ${cls}` : ''}`;
        btn.textContent = label;
        btn.title = title;
        btn.addEventListener('click', (e) => { e.stopPropagation(); run(); });
        actions.appendChild(btn);
      };

      action('Share', 'fcm-prompt-btn-share', "Press Twitch's own Share button", () => {
        if (!promptStillThere(prompt)) {
          el.classList.add('fcm-prompt-done');
          toast('That prompt is no longer on the page');
          return;
        }
        // Sharing a resub opens a box to type a message into, on the site's
        // own chat, so the panel steps aside for whatever follows the press.
        peekHoldUntil = Date.now() + NATIVE_MENU_PEEK_MS;
        native.expectMenu();
        setPeek(true);
        if (!FCM.pressNativeControl(prompt.share)) {
          peekHoldUntil = 0;
          setPeek(false);
          toast("Could not press Twitch's Share button");
          return;
        }
        el.classList.add('fcm-prompt-done');
        schedulePeekCheck();
        toast(`Sharing your ${kindLabel.toLowerCase()} on Twitch`);
      });
      action('Show me', '', "Step aside so Twitch's own prompt is visible", () => {
        if (!promptStillThere(prompt)) {
          el.classList.add('fcm-prompt-done');
          toast('That prompt is no longer on the page');
          return;
        }
        peekHoldUntil = Date.now() + PROMPT_PEEK_MS;
        setPeek(true);
        try {
          if (prompt.el && prompt.el.scrollIntoView) prompt.el.scrollIntoView({ block: 'nearest' });
        } catch (e) { /* not essential */ }
        schedulePeekCheck();
      });
      action('\u00d7', '', 'Hide this reminder', () => el.remove());
      el.appendChild(actions);

      feed.addRow(el);
      toast(`Twitch is asking you to share your ${kindLabel.toLowerCase()} — see the feed`);
    }

    // ── Popped out into a window of its own ───────────────────────────────────

    /**
     * Moves the panel into a blank same-origin popup, and back again.
     *
     * The panel is *moved*, not copied. Everything driving it — the port to the
     * background worker, the feed, the composer, the bridge that reads this
     * page's balances and types into this page's chat box — keeps running in
     * the tab, because that is where this script lives and it never went
     * anywhere. What crosses into the other window is one element and the
     * shadow root hanging off it, stylesheet included. So a popped-out panel is
     * not a second copy that has to be kept in step with the first: it is the
     * same panel, drawn somewhere else.
     *
     * The popup loads only a local static document, without scripts. The original content script
     * still owns every handler, including native sends in the source tab.
     * Document PiP remains an explicit alternative for one always-on-top chat.
     */
    let pipWindow = null;
    let popoutOpening = false;
    const poppedOut = () => !!pipWindow;

    function refreshPopButton() {
      const btn = $('.fcm-actions [data-act="popout"]');
      if (!btn) return;
      const out = poppedOut();
      btn.innerHTML = out ? ICONS.popin : ICONS.popout;
      btn.title = out ? 'Put it back on the page'
        : 'Pop out into its own window (Shift-click for always-on-top)';
      btn.setAttribute('aria-label', btn.title);
    }

    /**
     * Puts the panel back on the page.
     *
     * Called both from the button and from the window being closed by whatever
     * else can close it — the viewer, the tab navigating, the browser itself —
     * so it has to be safe to run when the window has already gone.
     */
    function popIn() {
      const win = pipWindow;
      pipWindow = null;
      window.removeEventListener('pagehide', popIn);
      root.dataset.popped = 'false';
      // The window can be closed after the overlay has been torn down — a
      // channel switch with the panel popped out does exactly that — and
      // putting the host back then would return a dead panel to the page for
      // the new overlay to sit behind. Closing the window is still right.
      if (destroyed) {
        if (win) { try { win.close(); } catch (e) { /* already gone */ } }
        return;
      }
      const parent = pageParent();
      if (host.parentNode !== parent) {
        parent.appendChild(host);
      }
      feed.resettle();
      mentionSound?.refresh();
      refreshPopButton();
      // The panel has been sitting with the page's geometry overridden, so it
      // is put back where the placement code thinks it should be rather than
      // left at whatever size the window happened to be.
      syncPlacement();
      if (win && !win.closed) {
        try { win.close(); } catch (e) { /* already going */ }
      }
    }

    async function popOut(alwaysOnTop = false) {
      if (popoutOpening) return;
      if (poppedOut()) { popIn(); return; }
      const rect = panel.getBoundingClientRect();
      let win, documentUrl;
      popoutOpening = true;
      try {
        const size = {
          width: Math.round(rect.width) || 400,
          height: Math.round(rect.height) || 640,
        };
        if (alwaysOnTop && window.documentPictureInPicture) {
          win = await window.documentPictureInPicture.requestWindow(size);
        } else {
          // A local same-origin document gives the URL bar a source and chat
          // label without fetching a page or creating another chat session.
          documentUrl = URL.createObjectURL(new Blob([
            '<!doctype html><html><head><meta charset="utf-8"><title>Friendly Chat</title></head><body></body></html>',
          ], { type: 'text/html' }));
          win = window.open(`${documentUrl}#friendly-chat/${hostPlatform}/${encodeURIComponent(channel)}`,
            '_blank', `popup,width=${size.width},height=${size.height}`);
        }
        if (!win) {
          toast('Allow pop-ups for this site to open a chat window');
          return;
        }
        if (documentUrl) await new Promise((resolve, reject) => {
          const loaded = () => { clearTimeout(timer); resolve(); };
          const timer = setTimeout(() => {
            win.removeEventListener('load', loaded);
            reject(new Error('Pop-out document did not load'));
          }, 5000);
          win.addEventListener('load', loaded, { once: true });
        });
      } catch (e) {
        if (win) { try { win.close(); } catch (e) { /* already gone */ } }
        toast('The browser would not open a pop-out window');
        return;
      } finally {
        popoutOpening = false;
        if (documentUrl) URL.revokeObjectURL(documentUrl);
      }
      if (destroyed || win.closed) { try { win.close(); } catch (e) { /* nothing to undo */ } return; }

      pipWindow = win;
      win.document.title = `${FCM.PLATFORM_META[hostPlatform].name}/${channel} — merged chat`;
      // The panel supplies its own colours; this is only so the window does not
      // flash white behind it before the shadow root paints.
      win.document.body.style.cssText = 'margin:0;padding:0;overflow:hidden;background:#0d0d0f;';
      root.dataset.popped = 'true';
      // Collapsed is a shape for a panel on a page. A window collapsed to its
      // title bar is just an empty window.
      if (collapsed) setCollapsed(false);
      // Nothing of ours is over the page any more, so anything it was standing
      // aside for stops applying.
      setPeek(false);
      win.document.body.appendChild(host);
      feed.resettle();
      mentionSound?.refresh();
      // Covers every way the window can go: the viewer closing it, this tab
      // navigating, the browser taking it back.
      win.addEventListener('pagehide', () => { if (pipWindow === win) popIn(); }, { once: true });
      window.addEventListener('pagehide', popIn, { once: true });
      refreshPopButton();
      toast('Popped out — close the window to put it back');
    }

    // ── Where a typed message goes, per channel ───────────────────────────────

    // Whether this channel has a choice of its own. Until it does, the panel
    // follows the default; once it has one, a settings broadcast started by
    // another tab must not be allowed to talk it back out of it.
    let sendTargetsPinned = false;

    const sendTargetsKey = () => `${hostPlatform}:${channel}`;

    async function loadYouTubeChoice() {
      try {
        const stored = await chrome.storage.local.get(YOUTUBE_SEND_TARGETS_KEY);
        const all = stored[YOUTUBE_SEND_TARGETS_KEY];
        const key = sendTargetsKey();
        if (!destroyed && youtubeChoice === null && all && typeof all === 'object' && !Array.isArray(all)
          && Object.prototype.hasOwnProperty.call(all, key) && typeof all[key] === 'boolean') youtubeChoice = all[key];
      } catch (e) { /* keep the automatic default if storage is unavailable */ }
      finally {
        youtubeChoiceLoading = false;
        if (!destroyed) {
          youtubeSelected = youtubeSendState.available && !!youtubeSendState.sourceId
            && !!youtubeSendState.accountLabel && youtubeChoice !== false;
          renderTargets();
          refreshSendNote();
        }
      }
    }

    function saveYouTubeChoice() {
      const choice = youtubeChoice;
      // Capture each click and serialize writes so a slow older write cannot
      // win over the viewer's most recent choice.
      youtubeSaveChain = youtubeSaveChain.then(async () => {
        const stored = await chrome.storage.local.get(YOUTUBE_SEND_TARGETS_KEY);
        const previous = stored[YOUTUBE_SEND_TARGETS_KEY];
        const all = previous && typeof previous === 'object' && !Array.isArray(previous) ? { ...previous } : {};
        const key = sendTargetsKey();
        delete all[key];
        all[key] = choice;
        const keys = Object.keys(all);
        keys.slice(0, Math.max(0, keys.length - SEND_TARGETS_LIMIT)).forEach(k => delete all[k]);
        await chrome.storage.local.set({ [YOUTUBE_SEND_TARGETS_KEY]: all });
      }).catch(() => { /* the in-memory choice still applies */ });
    }

    function readTargets(list) {
      if (!Array.isArray(list)) return null;
      const clean = list.filter((p) => FCM.SEND_PLATFORMS.includes(p));
      return clean.length ? new Set(clean) : null;
    }

    /**
     * This channel's own choice of where messages go, if it has made one.
     *
     * Read once on mount and never again, because the only thing that changes
     * it afterwards is this panel — and the whole point of keeping it out of
     * the settings blob is that another tab's change is not this tab's news.
     */
    async function loadSendTargets() {
      try {
        const stored = await chrome.storage.local.get(SEND_TARGETS_KEY);
        const all = stored[SEND_TARGETS_KEY] || {};
        const mine = readTargets(all[sendTargetsKey()]);
        if (!mine) return;
        sendTargets = mine;
        sendTargetsPinned = true;
      } catch (e) { /* the default is a perfectly good answer */ }
    }

    async function saveSendTargets() {
      // YouTube's choice is saved separately. An empty binary record would
      // erase the user's established Twitch/Kick preference.
      if (!sendTargets.size) return;
      try {
        const stored = await chrome.storage.local.get(SEND_TARGETS_KEY);
        const all = stored[SEND_TARGETS_KEY] || {};
        const key = sendTargetsKey();
        // Re-inserted rather than updated in place, so the freshest channel is
        // last and the trim below takes the ones nobody has watched in longest.
        delete all[key];
        all[key] = [...sendTargets];
        const keys = Object.keys(all);
        keys.slice(0, Math.max(0, keys.length - SEND_TARGETS_LIMIT))
          .forEach((k) => delete all[k]);
        await chrome.storage.local.set({ [SEND_TARGETS_KEY]: all });
      } catch (e) { /* remembering it is a convenience, sending still works */ }
    }

    async function loadGeometry() {
      try {
        const stored = await chrome.storage.local.get(GEOMETRY_KEY);
        const geo = (stored[GEOMETRY_KEY] || {})[hostPlatform];
        if (geo && geo.manual) {
          manualPlacement = true;
          // Clamped into the remembered box itself, not just on the way to the
          // screen: everything downstream — the card-avoidance, the resize
          // handles, saveGeometry — works from this, and a box nobody can
          // reach is not one to keep working from. Storage is left alone until
          // the panel is next moved.
          manualRect = clampWhollyOnScreen({
            left: geo.left, top: geo.top, width: geo.width, height: geo.height,
          });
          applyRect(manualRect);
        }
      } catch (e) { /* fall back to auto placement */ }
      refreshResetButton();
    }

    // The reset button is only there once there is something to reset. An
    // overlay still tracking the chat column has nothing to go back to, and a
    // button that does nothing is worse than no button.
    function refreshResetButton() {
      resetBtn.classList.toggle('fcm-hidden', !manualPlacement);
    }

    /**
     * Puts the panel back over the site's own chat, at the size the chat column
     * is now — which is where it started and what it is sized to by default.
     *
     * A dragged or resized panel is remembered per platform and survives
     * reloads, so without a way back a mis-drag is permanent.
     */
    function resetPlacement() {
      const wasManual = manualPlacement;
      manualPlacement = false;
      manualRect = null;
      saveGeometry();
      refreshResetButton();
      syncPlacement();
      // A sync that cannot find the chat holds the last good box rather than
      // re-applying it, so without this a reset while the column is mid-render
      // would leave the dragged size sitting there.
      if (lastGoodRect && !collapsed) applyRect(lastGoodRect);
      toast(wasManual
        ? 'Reset to the size and position it started at'
        : 'Already sized to the site’s own chat');
    }

    async function saveGeometry() {
      try {
        const stored = await chrome.storage.local.get(GEOMETRY_KEY);
        const all = stored[GEOMETRY_KEY] || {};
        // From the remembered box rather than the panel, which may be standing
        // aside for a card right now — saving that would make the dodge stick.
        all[hostPlatform] = manualPlacement && manualRect
          ? { manual: true, ...manualRect }
          : { manual: false };
        await chrome.storage.local.set({ [GEOMETRY_KEY]: all });
      } catch (e) { /* geometry is a convenience */ }
    }

    /**
     * Takes the panel's current box to be the one the viewer chose.
     *
     * Only ever called from a drag or a resize, which are the two things that
     * make a box theirs. Anything applied to stand aside for a card is written
     * to the panel without coming back through here, so a dodge can never be
     * mistaken for a placement and saved as one.
     */
    function rememberManualRect() {
      manualRect = {
        left: parseInt(panel.style.left, 10) || 0,
        top: parseInt(panel.style.top, 10) || 0,
        width: parseInt(panel.style.width, 10) || 320,
        height: parseInt(panel.style.height, 10) || 520,
      };
    }

    function enableDragAndResize() {
      const header = $('.fcm-header');
      const grip = $('.fcm-resize');
      const corner = $('.fcm-resize-corner');

      function drag(e, mode) {
        if (e.button !== 0) return;
        e.preventDefault();
        const start = {
          x: e.clientX, y: e.clientY,
          left: panel.offsetLeft, top: panel.offsetTop,
          width: panel.offsetWidth, height: panel.offsetHeight,
        };
        const move = (ev) => {
          const dx = ev.clientX - start.x;
          const dy = ev.clientY - start.y;
          if (!manualPlacement) {
            manualPlacement = true;
            // The way back appears the moment the panel stops tracking the chat.
            refreshResetButton();
          }
          // Recorded as they drag, so a card arriving mid-drag is measured
          // against where the panel is going rather than where it began.
          rememberManualRect();
          if (mode === 'move') {
            panel.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, start.left + dx))}px`;
            panel.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, start.top + dy))}px`;
          } else if (mode === 'height') {
            panel.style.height = `${Math.max(160, start.height + dy)}px`;
          } else {
            // Held to the window the same way the move does: dragging the left
            // edge past the minimum width otherwise carries the whole panel
            // sideways and off the screen.
            panel.style.width = `${Math.max(240, start.width - dx)}px`;
            panel.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, start.left + dx))}px`;
          }
        };
        const up = () => {
          window.removeEventListener('mousemove', move);
          window.removeEventListener('mouseup', up);
          endDrag = null;
          rememberManualRect();
          saveGeometry();
          // The drag is over, so a card that arrived under it is now free to
          // move the panel off itself.
          syncPlacement();
        };
        // Held so that tearing the overlay down mid-drag — a channel switch
        // while the mouse is still held — cannot leave these on window.
        endDrag = () => {
          window.removeEventListener('mousemove', move);
          window.removeEventListener('mouseup', up);
          endDrag = null;
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
      }

      // Dragging and resizing are about a panel floating over a page. In a
      // window of its own the panel fills the window and the window frame does
      // both — and letting a drag through would be worse than useless: it would
      // record a box the viewer never chose as the one they did, and that box
      // would still be there when the panel came home.
      const overThePage = (e) => {
        if (poppedOut()) return false;
        return !e.target.closest('button');
      };

      header.addEventListener('mousedown', (e) => {
        if (!overThePage(e)) return;
        drag(e, 'move');
      });
      // Double-clicking the header is the same reset as the header button, kept
      // because it is the quicker one once you know it is there.
      header.addEventListener('dblclick', (e) => {
        if (!overThePage(e)) return;
        resetPlacement();
      });
      grip.addEventListener('mousedown', (e) => { if (!poppedOut()) drag(e, 'height'); });
      corner.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        if (!poppedOut()) drag(e, 'width');
      });
    }

    // ── Header chips ──────────────────────────────────────────────────────────

    function chipLabel(platform) {
      const meta = FCM.PLATFORM_META[platform];
      const conn = status[platform];
      if (conn.channel) return `${meta.name} · ${conn.channel}`;
      if (platform === otherPlatform && counterpart && counterpart.exists) {
        return `${meta.name} · ${counterpart.channel}`;
      }
      return meta.name;
    }

    function renderPlatformNotice() {
      const found = [];
      if (counterpart && counterpart.exists && !status[otherPlatform].channel) {
        found.push(FCM.PLATFORM_META[otherPlatform].name);
      }
      if (youtubeSuggestions) found.push('YouTube');
      platformNotice.textContent = found.length ? `${found.join(' / ')} found - not added` : '';
      platformNotice.hidden = !found.length;
    }

    function renderChips() {
      renderPlatformNotice();
      chipsEl.replaceChildren();
      FCM.PLATFORMS.forEach((platform) => {
        const conn = status[platform];
        const connected = !!conn.channel;
        const isCounterpartLive = platform === otherPlatform
          && counterpart && counterpart.live && !connected;

        const btn = document.createElement('button');
        btn.className = 'fcm-chip-btn';
        btn.dataset.platform = platform;
        btn.dataset.on = String(connected && filter.has(platform));
        // The dot's colour and shape say what the connection is doing; the
        // wording says it again for anyone reading rather than looking.
        btn.title = connected
          ? `${FCM.PLATFORM_META[platform].name}: ${FCM.CONNECTION_STATE_WORDS[conn.state] || conn.state}. Click to show/hide in the feed.`
          : (counterpart && platform === otherPlatform && counterpart.exists
            ? `${counterpart.displayName} on ${FCM.PLATFORM_META[platform].name} — ${counterpart.live ? 'live now' : 'offline'}. Click to connect.`
            : `Connect ${FCM.PLATFORM_META[platform].name} chat`);
        btn.setAttribute('aria-label', `${chipLabel(platform)} — ${connected
          ? (FCM.CONNECTION_STATE_WORDS[conn.state] || conn.state)
          : 'not connected'}`);

        const dot = document.createElement('span');
        dot.className = isCounterpartLive ? 'fcm-live-pip' : 'fcm-live-dot';
        dot.dataset.state = connected ? conn.state : 'idle';
        btn.appendChild(dot);

        const label = document.createElement('span');
        label.textContent = chipLabel(platform);
        btn.appendChild(label);

        if (connected) {
          const x = document.createElement('span');
          x.textContent = '×';
          x.dataset.act = 'disconnect';
          // No opacity: it would multiply with the chip's and the panel's own,
          // and this is the control that leaves a chat.
          x.style.cssText = 'font-size:12px;line-height:1;padding-left:1px;';
          x.title = `Disconnect ${FCM.PLATFORM_META[platform].name}`;
          btn.appendChild(x);
        }

        btn.addEventListener('click', (e) => {
          if (e.target.dataset && e.target.dataset.act === 'disconnect') {
            onCommand({ cmd: 'leave', platform });
            return;
          }
          if (connected) {
            if (filter.has(platform)) filter.delete(platform);
            else filter.add(platform);
            // Hiding every platform would leave a blank feed with no way back.
            if (!filter.size) filter.add(platform);
            feed.applyFilter(filter);
            renderChips();
            return;
          }
          connectPlatform(platform);
        });

        chipsEl.appendChild(btn);
      });
    }

    function connectPlatform(platform) {
      if (platform === hostPlatform) {
        onCommand({ cmd: 'join', platform, channel });
        return;
      }
      if (counterpart && counterpart.exists) {
        onCommand({ cmd: 'join', platform, channel: counterpart.channel });
        return;
      }
      toast(`No ${FCM.PLATFORM_META[platform].name} channel matched — type it in below`);
      openSheet('link');
    }

    // ── The cross-platform prompt ─────────────────────────────────────────────

    const dismissed = new Set();

    function promptKey() {
      return `${hostPlatform}:${channel}`;
    }

    function renderPrompt() {
      const other = otherPlatform;
      const connected = !!status[other].channel;
      const show = counterpart && counterpart.exists && counterpart.live
        && !connected
        && settings.crossPromptMode !== 'never'
        && !dismissed.has(promptKey());

      if (!show) { promptEl.classList.add('fcm-hidden'); return; }

      const meta = FCM.PLATFORM_META[other];
      const bits = [];
      if (counterpart.viewers) bits.push(`${counterpart.viewers.toLocaleString()} watching`);
      if (counterpart.category) bits.push(counterpart.category);
      const sub = counterpart.title || bits.join(' · ');

      promptEl.dataset.platform = other;
      promptEl.innerHTML = `
        ${counterpart.avatar ? `<img class="fcm-prompt-avatar" src="${FCM.escapeHtml(counterpart.avatar)}" alt="">` : ''}
        <div class="fcm-prompt-main">
          <div class="fcm-prompt-kicker"><span class="fcm-live-pip"></span>Also live on ${FCM.escapeHtml(meta.name)}</div>
          <div class="fcm-prompt-title"><b>${FCM.escapeHtml(counterpart.displayName)}</b> is streaming on ${FCM.escapeHtml(meta.name)} right now.</div>
          ${sub ? `<div class="fcm-prompt-sub" title="${FCM.escapeHtml(sub)}">${FCM.escapeHtml(bits.length ? `${bits.join(' · ')}` : sub)}</div>` : ''}
          <div class="fcm-prompt-actions">
            <button class="fcm-btn fcm-btn-primary" data-act="accept">Add ${FCM.escapeHtml(meta.name)} chat</button>
            <button class="fcm-btn fcm-btn-ghost" data-act="dismiss">Not now</button>
            <button class="fcm-btn fcm-btn-ghost" data-act="always" title="Connect the other platform automatically from now on">Always</button>
            <button class="fcm-btn fcm-btn-ghost" data-act="never" title="Stop offering this">Never</button>
          </div>
        </div>
      `;
      promptEl.classList.remove('fcm-hidden');

      promptEl.querySelectorAll('button[data-act]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const act = btn.dataset.act;
          if (act === 'accept' || act === 'always') {
            if (act === 'always') {
              settings = await FCM.saveSettings({ crossPromptMode: 'always' });
              FCM.setViewSettings(settings);
              toast('The other platform will connect automatically from now on');
            }
            onCommand({ cmd: 'join', platform: other, channel: counterpart.channel });
          } else if (act === 'never') {
            settings = await FCM.saveSettings({ crossPromptMode: 'never' });
            FCM.setViewSettings(settings);
            toast('Cross-platform prompts turned off — re-enable them in settings');
          }
          dismissed.add(promptKey());
          renderPrompt();
          renderChips();
        });
      });
    }

    // ── Settings sheet ────────────────────────────────────────────────────────

    let sheet = null;
    const displayFont = FCM.createDisplayFont(() => pipWindow || window, applyDisplayFont);

    function applyDisplayFont() {
      const size = displayFont.size(FCM.clampNumber(settings.fontSize, 10, 22, FCM.DEFAULT_SETTINGS.fontSize));
      root.style.setProperty('--fcm-size', `${size}px`);
      const input = sheet && sheet.querySelector('[data-display-font]');
      if (input && shadow.activeElement !== input) input.value = size;
      feed.resettle();
    }

    /**
     * Writes a settings change down.
     *
     * Whatever comes back is the whole of what is stored, including anything
     * another tab changed while this was in flight — but not anything typed
     * here since, which is newer than the write and has to survive it.
     */
    async function persistSetting(patch) {
      const saved = await FCM.saveSettings(patch);
      if (destroyed) return;
      settings = { ...saved, ...(settlingPatch || {}) };
      applySettings(settings);
    }

    // The same, once the slider or the keyboard has been still for a moment.
    // Changes made in the meantime are collected rather than each waiting for a
    // timer of its own, so the whole adjustment goes down as one write.
    function persistSettingSoon(patch) {
      settlingPatch = { ...(settlingPatch || {}), ...patch };
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = null;
        const pending = settlingPatch;
        settlingPatch = null;
        if (pending) persistSetting(pending);
      }, SETTINGS_SETTLE_MS);
    }

    // Closing the sheet, leaving the channel or closing the tab must not lose a
    // change the viewer has just made and can see on screen.
    function flushSettings() {
      if (!settleTimer) return;
      clearTimeout(settleTimer);
      settleTimer = null;
      const pending = settlingPatch;
      settlingPatch = null;
      if (pending) FCM.saveSettings(pending);
    }

    function closeSheet() {
      flushSettings();
      if (sheet) { sheet.remove(); sheet = null; }
    }

    /**
     * Draws the sheet again, keeping what is being typed into it.
     *
     * Rebuilding is how the sheet picks up a change in connection state, and
     * every control in it writes itself down as it changes — except the
     * channel-link box, which is read when Save is pressed. So an account event
     * arriving mid-word (the worker being recycled is enough, and the sheet is
     * opened on that field precisely when a channel could not be matched) threw
     * away what had been typed, scrolled back to the top and took the focus.
     */
    function refreshSheet() {
      if (!sheet) return;
      const typed = sheet.querySelector('[data-link-input]');
      const value = typed ? typed.value : null;
      const hadFocus = !!typed && shadow.activeElement === typed;
      const caret = typed ? typed.selectionStart : null;
      closeSheet();
      openSheet();
      const next = sheet && sheet.querySelector('[data-link-input]');
      if (!next || value === null) return;
      next.value = value;
      if (!hadFocus) return;
      next.focus({ preventScroll: true });
      try { next.setSelectionRange(caret, caret); } catch (e) { /* not a text field */ }
    }

    /**
     * Opens the settings sheet, optionally on the thing that sent you there.
     *
     * "Set one in settings" is not much help against a sheet this long, so the
     * caller can name the field it means and it is scrolled to and focused.
     */
    function openSheet(landOn) {
      if (sheet) { closeSheet(); return; }
      sheet = document.createElement('div');
      sheet.className = 'fcm-sheet';
      const linkedTo = counterpart && counterpart.exists ? counterpart.channel : '';
      // Firefox's address for the add-on is not Chrome's, so a Twitch app set
      // up from Chrome does not list it — and somebody following instructions
      // written for Chrome needs telling that both can be there at once.
      const onFirefox = signInAddress.browser === 'firefox';
      const accountRows = FCM.SEND_PLATFORMS.map((platform) => {
        const meta = FCM.PLATFORM_META[platform];
        const acct = accounts[platform] || { connected: false };
        return `<div class="fcm-field">
            <label>${FCM.escapeHtml(meta.name)}
              <small>${acct.connected
                ? `Connected${acct.login ? ` as ${FCM.escapeHtml(acct.login)}` : ''}`
                : 'Not connected — read-only'}</small>
            </label>
            <button class="fcm-btn" data-account="${platform}">${acct.connected ? 'Disconnect' : 'Connect'}</button>
          </div>`;
      }).join('');

      sheet.innerHTML = `
        <div class="fcm-sheet-head">
          <span>Overlay settings</span>
          <button class="fcm-icon-btn" data-act="close-sheet">${ICONS.close}</button>
        </div>
        <div class="fcm-sheet-body">
          <div class="fcm-section-title">Accounts</div>
          <p class="fcm-note">Reading chat needs no account. Connect one only to send
            messages — and to send to the platform you are <em>not</em> currently browsing.</p>
          ${accountRows}
          ${authProblem ? `<div class="fcm-authfail">
            <b>${FCM.escapeHtml(FCM.PLATFORM_META[authProblem.platform].name)} sign-in failed</b>
            <p>${FCM.escapeHtml(authProblem.message)}</p>
            ${authProblem.needsRedirectSetup
              ? `<code class="fcm-code">${FCM.escapeHtml(authProblem.redirectUri || '')}</code>
                 <p class="fcm-authfail-hint">Click the URL to select it, then copy it. Add it under
                 <b>OAuth Redirect URLs</b> in the Twitch developer console, or the redirect list
                 for the Kick app behind the proxy. It must match exactly, trailing slash included.${
                   onFirefox && authProblem.redirectUri && authProblem.redirectUri === signInAddress.redirectUri
                     ? ` This is Firefox's address for the add-on; it is different from Chrome's, and the app can list both.`
                     : ''}</p>
                 <p class="fcm-authfail-hint">If that app is not yours to edit, register your own
                 application on the platform and put its client ID in the extension's options page
                 instead.</p>`
              : ''}
            ${authProblem.authUrl
              ? `<p class="fcm-authfail-hint"><b>To find out which half is wrong:</b> open the
                 sign-in link below in a normal tab. If it shows the consent screen, the redirect
                 is registered correctly and the problem is the sign-in window itself. If it shows
                 an error, that error names what still needs fixing.</p>
                 <button class="fcm-btn" data-act="open-auth-url">Open the sign-in page in a tab</button>`
              : ''}
            ${authProblem.raw && authProblem.raw !== authProblem.message
              ? `<p class="fcm-authfail-raw">${FCM.escapeHtml(authProblem.raw)}</p>` : ''}
          </div>` : ''}

          <div class="fcm-section-title">Cross-platform</div>
          <div class="fcm-field">
            <label>When they are live on the other platform
              <small>Currently watching ${FCM.escapeHtml(FCM.PLATFORM_META[hostPlatform].name)}/${FCM.escapeHtml(channel)}</small>
            </label>
            <select data-set="crossPromptMode">
              <option value="ask">Ask me</option>
              <option value="always">Connect automatically</option>
              <option value="never">Do nothing</option>
            </select>
          </div>
          <div class="fcm-field fcm-field-col">
            <label>${FCM.escapeHtml(FCM.PLATFORM_META[otherPlatform].name)} channel for this streamer
              <small>${counterpart && counterpart.match ? `Matched by: ${FCM.escapeHtml(counterpart.match)}` : 'No match found yet'} — set it by hand if the guess is wrong.</small>
            </label>
            <input type="text" data-link-input placeholder="${FCM.escapeHtml(FCM.PLATFORM_META[otherPlatform].name)} username" value="${FCM.escapeHtml(linkedTo)}">
          </div>
          <div class="fcm-field">
            <label>&nbsp;</label>
            <span style="display:flex;gap:6px;">
              <button class="fcm-btn" data-act="save-link">Save link</button>
              <button class="fcm-btn fcm-btn-ghost" data-act="clear-link">Reset</button>
            </span>
          </div>
          ${youtube ? `<div class="fcm-field fcm-field-col">
            <label>YouTube channel for this streamer
              <small>Save a channel to add its live chat automatically on future visits.</small>
            </label>
            <button class="fcm-btn" data-act="youtube-link">Link a YouTube channel</button>
          </div>` : ''}

          <div class="fcm-section-title">Overlay</div>
          <div class="fcm-field">
            <label for="fcm-multistream-only">Show only when the streamer is live on multiple platforms
              <small>Counts Twitch, Kick and YouTube with access enabled. Change this anytime in All settings.</small>
            </label>
            <input id="fcm-multistream-only" type="checkbox" data-set="multistreamOnly">
          </div>
          <div class="fcm-field">
            <label>Open automatically on a channel page</label>
            <input type="checkbox" data-set="autoOpen">
          </div>
          <div class="fcm-field">
            <label>Join this site's chat on open</label>
            <input type="checkbox" data-set="autoConnectHost">
          </div>
          ${hostPlatform === 'kick' ? `
          <div class="fcm-field">
            <label>Open the stream when Kick shows the profile
              <small>Kick gives a streamer their own Home/About/Videos page even while they are
                live. This presses its own Watch now for you, once, on arrival.</small>
            </label>
            <input type="checkbox" data-set="watchWhenLive">
          </div>` : ''}
          <div class="fcm-field">
            <label>Leave room for ${FCM.escapeHtml(FCM.PLATFORM_META[hostPlatform].name)}'s cards
              <small>Hype trains, polls, predictions and pinned messages stay visible above the panel</small>
            </label>
            <input type="checkbox" data-set="revealHighlights">
          </div>
          <div class="fcm-field">
            <label>Show bits and channel points
              <small>Read from this page, and clicking one opens ${FCM.escapeHtml(FCM.PLATFORM_META[hostPlatform].name)}'s own menu</small>
            </label>
            <input type="checkbox" data-set="showNativeStats">
          </div>
          <div class="fcm-field">
            <label>Claim channel point bonuses
              <small>Presses ${FCM.escapeHtml(FCM.PLATFORM_META[hostPlatform].name)}'s own claim
                button as soon as a bonus appears. Off, and there is a button here to press
                yourself.</small>
            </label>
            <input type="checkbox" data-set="autoClaimBonus">
          </div>
          <div class="fcm-field">
            <label>Theme<small>Follows the site's own dark or light mode</small></label>
            <select data-set="theme">
              <option value="auto">Match this site</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </div>
          <div class="fcm-field">
            <label>Opacity</label>
            <input type="range" min="50" max="100" step="1" data-set="opacity">
          </div>
          <div class="fcm-field fcm-field-col">
            <label for="fcm-display-font">Text size on this display<small>Adjust once on each screen. Matching display configurations share a size on this device.</small></label>
            <input id="fcm-display-font" aria-label="Text size on this display" type="number" min="10" max="22" step="1" data-display-font> <button class="fcm-btn" data-display-font-reset>Use default</button>
          </div>
          <div class="fcm-field">
            <label>Size and position
              <small>Puts a dragged or resized panel back over the site's own chat, at the size it
                first opened at. Double-clicking the title bar does the same.</small>
            </label>
            <button class="fcm-btn" data-act="reset-placement">Reset</button>
          </div>

          <div class="fcm-section-title">Feed</div>
          <div class="fcm-field">
            <label>Messages kept<small>${FCM.MAX_MESSAGES_MIN}–${FCM.MAX_MESSAGES_MAX}</small></label>
            <input type="number" min="${FCM.MAX_MESSAGES_MIN}" max="${FCM.MAX_MESSAGES_MAX}" step="50" data-set="maxMessages">
          </div>
          <div class="fcm-field">
            <label>Load recent history on join</label>
            <input type="checkbox" data-set="showHistory">
          </div>
          <div class="fcm-field">
            <label>Show subs, raids and other events</label>
            <input type="checkbox" data-set="showEvents">
          </div>
          <div class="fcm-field">
            <label>GIFs in chat<small>Tier 2 and Tier 3 subscribers' GIFs, drawn as pictures</small></label>
            <input type="checkbox" data-set="showGifs">
          </div>
          <div class="fcm-field">
            <label>Clip previews<small>The title and thumbnail under a linked Twitch or Kick clip</small></label>
            <input type="checkbox" data-set="showClipPreviews">
          </div>
          ${hostPlatform === 'twitch' ? `
          <div class="fcm-field">
            <label>Share reminders
              <small>When Twitch asks you to share a watch streak or a resub, say so here — the
                panel covers the prompt otherwise</small>
            </label>
            <input type="checkbox" data-set="showShareReminders">
          </div>` : ''}
          <div class="fcm-field">
            <label>Moderation strip on messages
              <small>Delete, timeout and ban on the row under the pointer, in chats you moderate</small>
            </label>
            <input type="checkbox" data-set="modHoverTools">
          </div>
          <div class="fcm-field">
            <label>Third-party emotes<small>7TV, BTTV, FrankerFaceZ</small></label>
            <input type="checkbox" data-set="thirdPartyEmotes">
          </div>
          <div class="fcm-field">
            <label for="fcm-show-recent-emotes">Recent emote bar<small>Remember recently sent Twitch and Kick emotes on this device</small></label>
            <input id="fcm-show-recent-emotes" type="checkbox" data-set="showRecentEmotes">
          </div>
          <div class="fcm-field">
            <label>Timestamps</label>
            <input type="checkbox" data-set="timestamps">
          </div>
          <div class="fcm-field">
            <label>Username badges<small>Mod, sub, VIP and channel badges</small></label>
            <input type="checkbox" data-set="showBadges">
          </div>
          <div class="fcm-field">
            <label>Fade in new messages</label>
            <input type="checkbox" data-set="animations">
          </div>
          <div class="fcm-field">
            <label>Mention and highlight sound<small>A short, soft chime; at most once every five seconds</small></label>
            <input type="checkbox" data-set="mentionSound">
          </div>
          <div class="fcm-field">
            <button type="button" data-act="preview-mention-sound">Preview sound</button>
          </div>
          <div class="fcm-field fcm-field-col">
            <label>Highlight these names<small>Comma separated</small></label>
            <input type="text" data-set="highlightNames" placeholder="yourname, your_other_name">
          </div>
        </div>
      `;
      panel.appendChild(sheet);
      applyDisplayFont();
      const fontInput = sheet.querySelector('[data-display-font]');
      fontInput.addEventListener('blur', applyDisplayFont);
      fontInput.addEventListener('change', async () => {
        const value = fontInput.value.trim() === '' ? null : Number(fontInput.value);
        if (!await displayFont.set(value)) toast('Could not save this display text size. Use a number from 10 to 22.');
        fontInput.value = root.style.getPropertyValue('--fcm-size').replace('px', '');
      });
      sheet.querySelector('[data-display-font-reset]').addEventListener('click', async () => {
        if (!await displayFont.set(null)) toast('Could not reset this display text size.');
      });

      /**
       * The number a numeric field is actually asking for.
       *
       * A `number` input hands back whatever was typed, including nothing at
       * all — `Number('')` is 0 — and, unlike a slider, the browser does not
       * hold it to the min and max written on the element. Storing that meant a
       * blank box wrote 0, and every reader clamped it back to something usable,
       * so the settings page and this sheet both showed a number that was not
       * the one in effect. The element's own bounds are the bounds.
       */
      function fieldNumber(el, fallback) {
        const raw = String(el.value).trim();
        // Mid-edit: the box is empty because the viewer is retyping it, which
        // is not a request for zero.
        if (!raw) return fallback;
        const min = el.min === '' ? -Infinity : Number(el.min);
        const max = el.max === '' ? Infinity : Number(el.max);
        return FCM.clampNumber(raw, min, max, fallback);
      }

      sheet.querySelectorAll('[data-set]').forEach((el) => {
        const key = el.dataset.set;
        if (el.type === 'checkbox') el.checked = !!settings[key];
        else el.value = settings[key];
        const continuous = el.type === 'range' || el.type === 'number' || el.type === 'text';
        const evt = continuous ? 'input' : 'change';
        el.addEventListener(evt, event => {
          let value;
          if (el.type === 'checkbox') value = el.checked;
          else if (el.type === 'range' || el.type === 'number') value = fieldNumber(el, settings[key]);
          else value = el.value;
          // Shown straight away, whichever kind of field it is. Only the write
          // waits, and only for the ones that fire while a hand is still moving.
          settings = { ...settings, [key]: value };
          applySettings(settings);
          if (key === 'mentionSound' && value === true) mentionSound?.arm(event);
          if (continuous) persistSettingSoon({ [key]: value });
          else persistSetting({ [key]: value });
        });
      });

      sheet.querySelector('[data-act="preview-mention-sound"]').addEventListener('click', async event => {
        if (!event.isTrusted) return;
        const played = await mentionSound?.preview(event);
        toast(played ? 'Soft chime preview' : 'Sound could not play. Click the chat and try again.');
      });

      const openAuth = sheet.querySelector('[data-act="open-auth-url"]');
      if (openAuth) {
        openAuth.addEventListener('click', () => {
          window.open(authProblem.authUrl, '_blank', 'noopener');
        });
      }

      sheet.querySelectorAll('[data-account]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const platform = btn.dataset.account;
          const connected = accounts[platform] && accounts[platform].connected;
          if (connected) {
            onCommand({ cmd: 'disconnectAccount', platform });
          } else {
            btn.textContent = 'Waiting…';
            btn.disabled = true;
            onCommand({ cmd: 'connectAccount', platform });
          }
        });
      });

      if (landOn === 'link') {
        const input = sheet.querySelector('[data-link-input]');
        if (input) {
          input.scrollIntoView({ block: 'center' });
          input.focus({ preventScroll: true });
          input.select();
        }
      }

      sheet.querySelector('[data-act="close-sheet"]').addEventListener('click', closeSheet);
      sheet.querySelector('[data-act="reset-placement"]').addEventListener('click', resetPlacement);
      sheet.querySelector('[data-act="save-link"]').addEventListener('click', () => {
        const value = FCM.channelFromInput(sheet.querySelector('[data-link-input]').value);
        onCommand({ cmd: 'setLink', target: value });
        toast(value ? `Linked to ${FCM.PLATFORM_META[otherPlatform].name}/${value}` : 'Link cleared');
        closeSheet();
      });
      sheet.querySelector('[data-act="clear-link"]').addEventListener('click', () => {
        onCommand({ cmd: 'clearLink' });
        toast('Reset — looking the channel up again');
        closeSheet();
      });
      if (youtube) sheet.querySelector('[data-act="youtube-link"]').addEventListener('click', () => {
        closeSheet();
        setCollapsed(false);
        $('.fcm-platform-section').open = true;
        youtube.openLinks();
      });
    }

    // ── Settings application ──────────────────────────────────────────────────

    function applySettings(next) {
      settings = { ...FCM.DEFAULT_SETTINGS, ...(next || {}) };
      FCM.setViewSettings(settings);
      mentionSound?.refresh();
      platformSection.open = settings.platformsCollapsed !== true;
      sendSection.open = settings.sendToCollapsed !== true;
      if (recentEmotes) recentEmotes.refresh();
      // Only the starting point. A channel that has been given targets of its
      // own keeps them: this runs again every time any setting changes in any
      // tab, and following it then is exactly how one stream's choice used to
      // land on every other stream open at the time.
      if (!sendTargetsPinned) {
        sendTargets = readTargets(settings.sendTargets) || new Set(FCM.SEND_PLATFORMS);
      }
      applyTheme();
      root.dataset.animate = String(!!settings.animations);
      root.dataset.timestamps = String(settings.timestamps !== false);
      root.dataset.badges = String(settings.showBadges !== false);
      root.dataset.gifs = String(settings.showGifs !== false);
      root.dataset.clips = String(settings.showClipPreviews !== false);
      root.dataset.modtools = String(settings.modHoverTools !== false);
      applyDisplayFont();
      panel.style.opacity = String(FCM.clampNumber(settings.opacity, 50, 100, 96) / 100);
      feed.trim();
      // The text size, timestamps and badges all change how tall every row is,
      // which moves the live end without a scroll, a message or a change to the
      // feed's own box — so the feed has to be told to go and look again.
      feed.resettle();
      renderPrompt();
      renderTargets();
      refreshSendNote();
      // Both of these can be switched off, so the bar and the reserved strip
      // have to be rebuilt rather than left as they were.
      statsSignature = '';
      refreshCards();
      renderNativeBar();
      syncPlacement();
    }

    // 'auto' mirrors the host page, so the overlay never looks like a light
    // panel pasted onto a dark site or the reverse.
    function applyTheme() {
      let theme = settings.theme;
      if (theme !== 'light' && theme !== 'dark') {
        theme = themeWatcher ? themeWatcher.current() : FCM.detectSiteTheme(site.chatContainer());
      }
      root.dataset.theme = theme;
    }

    // ── Misc UI ───────────────────────────────────────────────────────────────

    let toastTimer = null;
    /**
     * Hangs a card under a row for each clip it links.
     *
     * The row is drawn at once, as it always was, and the card lands when the
     * worker has asked the platform — a beat later, sometimes never. Nothing
     * about the row waits on it. A row that has already scrolled off the feed
     * by then is simply an element nothing is attached to any more, and the
     * card goes nowhere.
     *
     * One question per clip, however many rows link it: the answer is kept,
     * and a second row linking the same clip while the first is still being
     * asked about shares the same promise.
     */
    function previewClips(el, msg) {
      // Every supported clip URL has a slash. Skip tokenization and the
      // per-message duplicate set on ordinary conversation.
      if (!el || !msg || settings.showClipPreviews === false || !String(msg.text).includes('/')) return;
      FCM.findClipLinks(msg.text).forEach((link) => {
        lookupClip(link).then((clip) => {
          if (clip) feed.addClip(el, clip);
        });
      });
    }

    function lookupClip(link) {
      const key = `${link.platform}:${link.id}`;
      if (clipAnswers.has(key)) return clipAnswers.get(key);
      const answer = new Promise((resolve) => {
        const id = `c${++sendSeq}`;
        // The worker does answer, with null, when the platform has nothing;
        // this is for a port that went away with the question on it.
        const timer = setTimeout(() => { pendingClips.delete(id); resolve(null); }, 15000);
        pendingClips.set(id, (clip) => { clearTimeout(timer); resolve(clip); });
        onCommand({ cmd: 'clip', id, platform: link.platform, clipId: link.id });
      });
      // Bounded: a long night in a busy chat should not keep every clip ever
      // linked.
      if (clipAnswers.size >= CLIP_ANSWERS_LIMIT) clipAnswers.clear();
      clipAnswers.set(key, answer);
      return answer;
    }

    /**
     * The strip under the header that says a newer version exists.
     *
     * The toolbar icon already carries a dot for this, but only people who
     * pinned the icon ever see it. The overlay is where everyone else is
     * looking, so it gets one line: the version, the way to the release, and
     * a way to dismiss it that the worker remembers per version — the same
     * dismissal the popup uses, so closing it in either place closes it in
     * both.
     *
     * The way to the release is one link or two. A release carrying a file for
     * this browser gets *Get it* for the file and *What's new* for the notes,
     * because a version number is no reason to update and the file link on its
     * own left reading the notes to whoever thought to go looking. A release
     * with no file for this browser gets the one link it always had: its page
     * is where the file would be and where the notes are, so a second link to
     * the same page would say nothing.
     *
     * Never a link to a file on a build Firefox keeps up to date by itself.
     * The background makes no check there and so never sends one of these
     * (updates.js), but a strip that did arrive must not offer a file to
     * install by hand over the update Firefox is already fetching. The notes
     * stay: they fetch nothing and offer nothing, and that build is the one
     * whose updates arrive without anybody being told what was in them.
     */
    function renderUpdate(status) {
      if (!status || !status.available || !status.version) {
        updateEl.classList.add('fcm-hidden');
        updateEl.replaceChildren();
        return;
      }
      const byBrowser = FCM.updatedByBrowser();
      updateEl.replaceChildren();
      const text = document.createElement('span');
      text.className = 'fcm-update-text';
      text.textContent = byBrowser
        ? `v${status.version} is out · ${FCM.updatingBrowserName()} updates it by itself`
        : `v${status.version} is out`;
      updateEl.appendChild(text);

      // Everything put in an href here has been through FCM.releasePageUrl,
      // which answers with this repo's own releases or with nothing else at
      // all — so there is no second, weaker check of the same thing here.
      const addLink = (url, label) => {
        const link = document.createElement('a');
        link.className = 'fcm-update-link';
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = label;
        updateEl.appendChild(link);
      };

      // The release's own page, as GitHub gave it, or the one this version is
      // published under when the check has no address to give.
      const page = FCM.releasePageUrl(status.url, status.version);
      if (byBrowser) addLink(page, "What's new");
      else if (status.downloadUrl) {
        addLink(FCM.releasePageUrl(status.downloadUrl, status.version), 'Get it');
        addLink(page, "What's new");
      } else addLink(page, 'See release');
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'fcm-update-close';
      close.title = 'Dismiss until the next release';
      close.setAttribute('aria-label', 'Dismiss');
      close.innerHTML = ICONS.close;
      close.addEventListener('click', () => {
        updateEl.classList.add('fcm-hidden');
        try {
          chrome.runtime.sendMessage({ cmd: 'updateDismiss', version: status.version }, () => {
            // Read so a worker that has gone away does not leave the error
            // unread; nothing else depends on the reply.
            void chrome.runtime.lastError;
          });
        } catch (e) { /* the worker is gone; it will be told next time */ }
      });
      updateEl.appendChild(close);
      updateEl.classList.remove('fcm-hidden');
    }

    function toast(text) {
      toastEl.textContent = text;
      toastEl.classList.add('fcm-toast-on');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('fcm-toast-on'), 2600);
    }

    function setCollapsed(next) {
      collapsed = next;
      panel.classList.toggle('fcm-collapsed', collapsed);
      const btn = root.querySelector('[data-act="collapse"]');
      btn.innerHTML = collapsed ? ICONS.plus : ICONS.minus;
      btn.title = collapsed ? 'Expand' : 'Collapse';
      // Expanding has to restore the full chat-sized height, and collapsing
      // still needs the position and width kept in step.
      syncPlacement();
      // And expanding puts the feed back on the live end. It had no box while
      // it was collapsed, so it has no useful scroll position to return to —
      // only the one it happened to be left with, which is wherever the chat
      // was when the panel was put away.
      if (!collapsed) feed.scrollToBottom();
    }

    function setVisible(next) {
      // Hiding the panel while it is in a window of its own would leave an
      // empty window on screen and the launcher on a page nobody is looking
      // at. Coming home first is what the viewer meant by hiding it.
      if (!next && poppedOut()) popIn();
      visible = next;
      panel.classList.toggle('fcm-hidden', !next);
      launcher.classList.toggle('fcm-hidden', next);
      if (!next) {
        // Nothing of ours is on screen to be covered, so nothing is standing
        // aside for the site's menus either.
        setPeek(false);
        // Park the launcher where the panel was, so it is easy to find again.
        const left = panel.style.left;
        const top = panel.style.top;
        if (left && top) {
          launcher.style.cssText = `left:${left};top:${top};`;
        } else {
          launcher.style.cssText = 'right:18px;bottom:18px;';
        }
      }
      // As with expanding: a panel that was off screen has no scroll position
      // worth keeping, and coming back to the live chat is what showing it
      // again means.
      if (next) { syncPlacement(); feed.scrollToBottom(); }
    }

    function emoteWarning(home, targets, cheer) {
      if (!home) return '';
      if (home === 'conflict') return 'These emotes require different platforms. Remove one before sending.';
      if (cheer && home !== 'twitch') return 'Remove the Kick emote before sending a Twitch Cheer.';
      if (!targets.includes(home)) return `This emote requires ${FCM.PLATFORM_META[home].name}. Change the destination or remove it.`;
      return '';
    }

    function refreshSendNote() {
      const active = effectiveTargets();
      const replying = replyTo.size > 0;
      const live = [...FCM.SEND_PLATFORMS, 'youtube'].filter(
        (p) => active.has(p) && ['api', 'native', 'youtube'].includes(routeFor(p))
      );
      const emoteHome = FCM.emoteOnlyPlatform(inputEl.value);
      const warning = emoteWarning(emoteHome, live, FCM.findCheer(inputEl.value, cheermotes));
      if (warning) {
        sendNoteEl.textContent = sendNoteEl.title = inputEl.placeholder = warning;
        return;
      }
      const narrowedTo = emoteHome && live.length > 1 ? emoteHome : null;
      const going = narrowedTo ? [narrowedTo] : live;
      const names = going.map((p) => FCM.PLATFORM_META[p].name);

      if (replying) {
        const who = [...replyTo.values()].map((r) => r.name).join(', ');
        inputEl.placeholder = names.length
          ? `Reply to ${who} on ${names.join(' + ')}…`
          : `Cannot reply on ${[...replyTo.keys()].map((p) => FCM.PLATFORM_META[p].name).join(' + ')}`;
      } else {
        inputEl.placeholder = names.length
          ? 'Send a message'
          : 'Connect a chat to send a message…';
      }

      sendNoteEl.textContent = names.length
        ? `${replying ? 'replying on' : 'sending to'} ${names.join(' + ')}`
          + (narrowedTo ? ` — that emote is ${FCM.PLATFORM_META[narrowedTo].name}'s` : '')
        : (replying ? 'reply has nowhere to go' : 'nowhere to send');
      sendNoteEl.title = going.map((p) => {
        const meta = FCM.PLATFORM_META[p];
        if (p === 'youtube') return `YouTube: as ${youtubeSendState.accountLabel || 'the signed-in YouTube account'}; 200 characters maximum`;
        return routeFor(p) === 'api'
          ? `${meta.name}: as ${accounts[p].login || 'your connected account'}`
          : `${meta.name}: through this page's own chat box`;
      }).join('\n') || 'Connect an account, or connect this chat, to send a message.';
    }

    // ── Send targets ──────────────────────────────────────────────────────────

    // How a message to this platform would actually go out right now.
    // 'api'    — a connected account, so it works for either platform
    // 'native' — no account, but this is the site we are on, so the page's own
    //            chat box can be driven instead
    // 'blocked'— the other platform with no account: nothing we can do
    function routeFor(platform) {
      if (platform === 'youtube') return youtubeSendState.available ? 'youtube' : 'blocked';
      if (!status[platform].channel) return 'no-channel';
      if (accounts[platform] && accounts[platform].connected) return 'api';
      return platform === hostPlatform ? 'native' : 'blocked';
    }

    // Where a typed message actually goes. A reply wins over the chips: clicking
    // a Kick viewer's name and typing must not post to Twitch.
    function effectiveTargets() {
      if (replyTo.size) return new Set(replyTo.keys());
      return youtubeSelected ? new Set([...sendTargets, 'youtube']) : sendTargets;
    }

    function renderReplyBar() {
      if (!replyTo.size) { replyEl.classList.add('fcm-hidden'); replyEl.innerHTML = ''; return; }

      const parts = [...replyTo.entries()].map(([platform, info]) =>
        `<span class="fcm-reply-who"><span class="fcm-dot fcm-dot-${platform}"></span>`
        + `${FCM.escapeHtml(info.name)}<em>on ${FCM.escapeHtml(FCM.PLATFORM_META[platform].name)}</em></span>`);

      replyEl.innerHTML = `<span class="fcm-reply-label">Replying to</span>${parts.join('')}`
        + '<button class="fcm-reply-clear" title="Cancel the reply and send to the chosen chats">&times;</button>';
      replyEl.classList.remove('fcm-hidden');
      replyEl.querySelector('.fcm-reply-clear').addEventListener('click', () => {
        clearReplyTo();
        inputEl.focus();
      });
    }

    function clearReplyTo() {
      if (!replyTo.size) return;
      replyTo.clear();
      renderReplyBar();
      renderTargets();
      refreshSendNote();
    }

    function setReplyTo(platform, name, messageId) {
      if (!FCM.REPLY_PLATFORMS.includes(platform) || (platform === 'youtube' && !youtube)) return;
      // YouTube replies never inherit a reply on either API-backed platform.
      if (platform === 'youtube') replyTo.clear();
      else replyTo.delete('youtube');
      // Completing the same person's name from the autocomplete arrives here
      // with no message id, and overwriting the one the reply menu armed would
      // quietly turn a threaded reply back into a bare mention while the reply
      // bar still said otherwise. A name already being answered keeps its id.
      const held = replyTo.get(platform);
      const keep = !messageId && held && held.name === name ? held.messageId : '';
      replyTo.set(platform, platform === 'youtube'
        ? { name, messageId: '', sourceId: youtubeSendState.sourceId, accountLabel: youtubeSendState.accountLabel }
        : { name, messageId: messageId || keep });
      renderReplyBar();
      renderTargets();
      refreshSendNote();

      // Say so now rather than letting the user type a reply that cannot land.
      const route = routeFor(platform);
      const meta = FCM.PLATFORM_META[platform];
      if (route === 'no-channel') {
        toast(`${meta.name} chat is not connected here, so this reply cannot be sent`);
      } else if (route === 'blocked') {
        toast(platform === 'youtube' ? 'A signed-in YouTube chat box must be ready before you can send this reply'
          : `Connect a ${meta.name} account in settings to reply on ${meta.name}`);
      }
    }

    function renderTargets() {
      targetsEl.querySelectorAll('.fcm-target').forEach((el) => el.remove());
      const active = effectiveTargets();
      const locked = replyTo.size > 0;
      targetsEl.dataset.locked = String(locked);

      FCM.SEND_PLATFORMS.forEach((platform) => {
        const meta = FCM.PLATFORM_META[platform];
        const route = routeFor(platform);
        const on = active.has(platform) && route !== 'blocked' && route !== 'no-channel';

        const btn = document.createElement('button');
        btn.className = 'fcm-target';
        btn.dataset.platform = platform;
        btn.dataset.on = String(on);
        btn.dataset.route = route;

        const label = document.createElement('span');
        label.textContent = meta.name;
        btn.appendChild(label);

        if (route === 'native') {
          const tag = document.createElement('span');
          tag.className = 'fcm-target-tag';
          tag.textContent = 'as page login';
          btn.appendChild(tag);
          btn.title = `Messages go through this page's own ${meta.name} chat box, `
            + `as whoever is signed in here. Connect a ${meta.name} account in settings `
            + 'to send without it.';
        } else if (route === 'api') {
          const tag = document.createElement('span');
          tag.className = 'fcm-target-tag';
          // "as <name>" rather than the bare login: a name on its own reads as
          // who the message is addressed to, not who it is sent by.
          tag.textContent = accounts[platform].login
            ? `as ${accounts[platform].login}` : 'as your account';
          btn.appendChild(tag);
          btn.title = `Messages go to ${meta.name} chat, sent as `
            + `${accounts[platform].login || 'your connected account'}.`;
        } else if (route === 'no-channel') {
          btn.title = `${meta.name} chat is not connected in this overlay.`;
        } else {
          const tag = document.createElement('span');
          tag.className = 'fcm-target-tag';
          tag.textContent = 'connect';
          btn.appendChild(tag);
          btn.title = `Connect a ${meta.name} account to send there. Click to set it up.`;
        }

        btn.addEventListener('click', () => {
          if (route === 'blocked') { openSheet(); return; }
          if (route === 'no-channel') { toast(`${meta.name} chat is not connected yet`); return; }
          // Touching the chips is the user taking control back, so the reply
          // lock is released rather than silently ignoring the click.
          if (replyTo.size) {
            clearReplyTo();
            toast('Reply cancelled — sending to the chats you pick');
            return;
          }
          if (sendTargets.has(platform)) {
            // Never let the last target be switched off, or Send does nothing
            // with no explanation.
            const others = FCM.SEND_PLATFORMS.filter(
              (p) => p !== platform && sendTargets.has(p) && ['api', 'native'].includes(routeFor(p))
            );
            if (!others.length && !(youtubeSelected && youtubeSendState.available)) { toast('At least one target has to stay selected'); return; }
            sendTargets.delete(platform);
          } else {
            sendTargets.add(platform);
          }
          // This channel's choice, and only this channel's.
          sendTargetsPinned = true;
          saveSendTargets();
          renderTargets();
          refreshSendNote();
        });

        targetsEl.appendChild(btn);
      });
      if (youtube) renderYouTubeTarget(active);
      targetSummary.textContent = Array.from(targetsEl.querySelectorAll('.fcm-target'))
        .filter(button => button.dataset.on === 'true')
        .map(button => FCM.PLATFORM_META[button.dataset.platform].name).join(' / ') || 'None';
    }

    function youtubeNeedsAccessSetup() {
      return FCM.BROWSER === 'firefox' && !youtubeSendState.available
        && ['needed', 'denied', 'error'].includes(youtubeSendState.access);
    }

    function youtubeAccessSetupOpen() {
      return FCM.BROWSER === 'firefox' && !youtubeSendState.available
        && ['requesting', 'reloading'].includes(youtubeSendState.access);
    }

    function renderYouTubeTarget(active) {
      const setupAccess = youtubeNeedsAccessSetup();
      const cancelAccess = youtubeAccessSetupOpen();
      const accessHelp = {
        unknown: 'Firefox is checking whether the embedded chat can use your YouTube sign-in.',
        needed: 'Firefox needs permission to use your signed-in YouTube account here. Click to enable sending.',
        granted: 'Firefox has access to your YouTube sign-in. Sending still needs a signed-in account and an available YouTube chat box.',
        denied: 'Firefox did not allow YouTube sign-in access here. Click to try enabling sending again.',
        unsupported: 'Firefox cannot request YouTube sign-in access here. Receiving chat can still work.',
        error: 'Firefox could not check YouTube sign-in access. Click to try enabling sending again.',
        requesting: 'Cancel the YouTube sign-in access setup in Firefox. This does not send a chat message.',
        reloading: 'YouTube chat is reloading with Firefox sign-in access. Click to cancel setup.',
        failed: 'YouTube sending setup did not finish. Remove and add YouTube chat to try again.',
      };
      const btn = document.createElement('button');
      btn.className = 'fcm-target';
      btn.dataset.platform = 'youtube';
      btn.dataset.on = String(active.has('youtube'));
      btn.dataset.route = routeFor('youtube');
      btn.disabled = !youtubeSendState.available && !setupAccess && !cancelAccess;
      const label = document.createElement('span');
      label.textContent = 'YouTube';
      const tag = document.createElement('span');
      tag.className = 'fcm-target-tag';
      tag.textContent = cancelAccess ? 'cancel setup' : setupAccess ? 'enable sending' : youtubeSendState.accountLabel ? `as ${youtubeSendState.accountLabel}`
        : youtubeSendState.reason === 'signed-out' ? 'sign in on YouTube' : 'unavailable';
      btn.appendChild(label);
      btn.appendChild(tag);
      btn.title = youtubeSendState.available
        ? 'Turn sending to YouTube on or off for the account shown. Maximum 200 characters.'
        : (FCM.BROWSER === 'firefox' && accessHelp[youtubeSendState.access])
          || 'YouTube sending needs a connected chat, a signed-in YouTube account and an available chat box.';
      btn.addEventListener('click', (event) => {
        if (!event.isTrusted || destroyed) return;
        if (youtubeAccessSetupOpen()) { youtube.closeAccessSetup(); return; }
        if (youtubeNeedsAccessSetup()) {
          if (!youtube.openAccessSetup()) toast('YouTube access setup could not open. Check the attached chat and try again.');
          return;
        }
        if (!youtubeSendState.available) return;
        if (replyTo.size) { clearReplyTo(); toast('Reply cancelled — check the selected destinations before sending'); return; }
        if (youtubeSelected && !FCM.SEND_PLATFORMS.some(p => sendTargets.has(p) && ['api', 'native'].includes(routeFor(p)))) {
          toast('At least one target has to stay selected'); return;
        }
        youtubeSelected = !youtubeSelected;
        youtubeChoice = youtubeSelected;
        saveYouTubeChoice();
        renderTargets();
        refreshSendNote();
      });
      targetsEl.appendChild(btn);
    }

    const SEND_FAILURE_TEXT = {
      'youtube-not-sent': () => 'YouTube did not submit the message. Check its sign-in, chat restrictions and any existing draft.',
      'youtube-uncertain': () => 'YouTube submission could not be confirmed. Check YouTube chat before sending it again.',
      // Native-composer failures
      'no-composer': (name) => `No ${name} chat box on this page — sending needs the site's own composer.`,
      'composer-disabled': (name) => `${name}'s chat box is disabled — sign in, or the channel may be in a restricted mode.`,
      'insert-failed': (name) => `Could not type into ${name}'s chat box. Try sending from the site's own box.`,
      'not-submitted': (name) => `${name} did not accept the message — check for slow mode, follower-only mode, or a timeout.`,
      // A Cheer is never retried and never put back, so its line has to say
      // what to do instead of implying it can simply be sent again.
      'cheer-unconfirmed': (name) => `${name} has not said whether it took the Cheer. Check your Bits balance before cheering it again.`,
      // Connected-account failures
      'not-connected': (name) => `No ${name} account connected — set one up in settings.`,
      'no-channel': (name) => `${name} chat is not connected in this overlay.`,
      expired: (name) => `Your ${name} sign-in expired — reconnect it in settings.`,
      rejected: (name) => `${name} refused the message.`,
      dropped: (name) => `${name} accepted but did not post the message.`,
      network: (name) => `Could not reach ${name}.`,
      timeout: (name) => `${name} did not answer in time.`,
      error: (name) => `Something went wrong handing the message to ${name}.`,
    };

    function clearFocusTimers() {
      focusTimers.forEach(clearTimeout);
      focusTimers = [];
    }

    /**
     * Puts the caret back in the message box.
     *
     * `hold` keeps it there. Sending drives the site's own chat box, and both
     * sites put focus back into it a moment later on their own account — after
     * we have already handed it back — so a single call was being quietly
     * undone and the next thing typed went nowhere. Re-asserting for a few
     * hundred milliseconds wins that, and only takes focus from the page's own
     * composer or from nothing at all, so a viewer who has deliberately clicked
     * elsewhere keeps what they clicked on.
     */
    function focusInput(hold) {
      if (destroyed || !panel.isConnected) return;
      const put = () => {
        try {
          inputEl.focus({ preventScroll: true });
          const end = inputEl.value.length;
          inputEl.setSelectionRange(end, end);
        } catch (e) { /* the panel was torn down mid-send */ }
      };
      put();
      if (!hold) return;
      clearFocusTimers();
      focusTimers = [60, 160, 320, 600].map((ms) => setTimeout(() => {
        if (destroyed || !panel.isConnected) return;
        const active = document.activeElement;
        if (active === host) return;
        const nativeBox = site.composer && site.composer();
        if (active === document.body || active === document.documentElement
          || (nativeBox && (active === nativeBox || nativeBox.contains(active)))) {
          put();
        }
      }, ms));
    }

    // Resolved by the background worker's sendResult message.
    function sendViaApi(platforms, text, replies) {
      const id = `s${++sendSeq}`;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingSends.delete(id);
          const timedOut = {};
          platforms.forEach((p) => { timedOut[p] = { ok: false, reason: 'timeout' }; });
          resolve(timedOut);
        }, 12000);
        pendingSends.set(id, (results) => { clearTimeout(timer); resolve(results); });
        onCommand({ cmd: 'send', id, text, targets: platforms, replies: replies || {} });
      });
    }

    // Text only, scoped to this overlay/channel visit. Never persist drafts or
    // restore old destination/reply metadata when recalling a sent message.
    const sentHistory = [];
    let historyIndex = -1, historyDraft = null;
    function resetHistoryBrowse() {
      historyIndex = -1;
      historyDraft = null;
    }
    function recallSent(e) {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing
        || destroyed || sendEl.disabled || replyTo.size || !sentHistory.length) return false;
      const older = e.key === 'ArrowUp';
      // Picker insertions can change the draft without an input event.
      if (historyIndex >= 0 && inputEl.value !== sentHistory[historyIndex]) resetHistoryBrowse();
      if (historyIndex < 0 && !older) return false;
      const caret = inputEl.historyCaret(older);
      if (caret === null) return false;
      e.preventDefault();
      if (older && historyIndex === 0) return true;
      if (historyIndex < 0) {
        historyDraft = { text: inputEl.value, caret };
        historyIndex = sentHistory.length;
      }
      historyIndex += older ? -1 : 1;
      const restore = historyIndex === sentHistory.length;
      const text = restore ? historyDraft.text : sentHistory[historyIndex];
      const position = restore ? historyDraft.caret : text.length;
      inputEl.value = text;
      inputEl.setSelectionRange(position, position);
      if (restore) resetHistoryBrowse();
      refreshSendNote();
      // A programmatic selection can stay offscreen in a scrollable editor.
      inputEl.scrollTop = restore ? 0 : inputEl.scrollHeight;
      return true;
    }

    async function doSend(event) {
      if (sendEl.disabled) return;
      const text = inputEl.value.trim();
      if (!text) return;

      const active = effectiveTargets();
      const replying = replyTo.size > 0;
      const youtubeReply = replyTo.get('youtube');
      if (youtubeReply && (youtubeReply.sourceId !== youtubeSendState.sourceId
        || youtubeReply.accountLabel !== youtubeSendState.accountLabel)) {
        toast('YouTube connection changed. Select the recipient again before sending this reply.');
        return;
      }
      const wanted = [...FCM.SEND_PLATFORMS, 'youtube'].filter((p) => active.has(p));
      const emoteHome = FCM.emoteOnlyPlatform(text);
      const cheer = FCM.findCheer(text, cheermotes);
      const warning = emoteWarning(emoteHome, wanted, cheer);
      if (warning) {
        toast(warning);
        return;
      }
      const chosen = cheer && wanted.includes('twitch') ? ['twitch']
        : emoteHome ? [emoteHome] : wanted;
      if (chosen.includes('youtube')) {
        // Sending from an open shadow root still requires a real action.
        // Validate the whole mixed send before handing any site its copy.
        if (!event || !event.isTrusted || destroyed) return;
        if (!youtubeSendState.available) { toast('YouTube chat is not ready to send. Wait for its signed-in chat box.'); return; }
        if (text.length > 200 || /[\u0000-\u001f\u007f-\u009f]/.test(text)) {
          toast('YouTube messages must be at most 200 characters and contain no control characters.'); return;
        }
      }
      const routes = new Map(chosen.map((p) => [p, routeFor(p)]));

      // A Cheer cannot go through the API. Twitch has no endpoint that spends
      // Bits, so the connected account would post "Cheer100" as plain text and
      // take nothing from the balance — the message would look sent and the
      // streamer would receive nothing. The page's own chat box is the only
      // thing that actually cheers, so the message is routed through it
      // instead, exactly as it would be if it had been typed there by hand.
      if (cheer && chosen.includes('twitch')) {
        if (hostPlatform !== 'twitch') {
          // No Twitch chat box on this page to hand it to, and posting it
          // anyway would quietly cost the viewer nothing and the streamer
          // nothing. Better to say so than to send dead text.
          toast('Cheers can only be sent from a Twitch page — this one is Kick');
          return;
        }
        routes.set('twitch', 'native');
      }

      const apiTargets = chosen.filter((p) => routes.get(p) === 'api');
      const nativeTargets = chosen.filter((p) => routes.get(p) === 'native');
      const youtubeTarget = chosen.includes('youtube');
      const youtubeSource = youtubeSendState.sourceId;

      // What each platform is actually sent. Kick needs its emotes written as
      // the tokens it draws — see FCM.toKickMessage — and the box keeps what
      // was typed, so this is the only place the two differ.
      const bodyFor = (p) => (p === 'kick'
        ? FCM.toKickMessage(text, FCM.view.emotes.kick.native)
        : text);

      if (!apiTargets.length && !nativeTargets.length && !youtubeTarget) {
        const blocked = chosen.filter((p) => routes.get(p) === 'blocked');
        const who = blocked[0] || chosen[0];
        const name = who ? FCM.PLATFORM_META[who].name : '';
        if (replying) {
          // Falling back to the other chat would send the reply to people who
          // cannot see what it is answering, so refuse instead.
          toast(blocked.length
            ? `Connect a ${name} account in settings to reply on ${name}`
            : `${name} chat is not connected, so this reply cannot be sent`);
        } else {
          toast(blocked.length
            ? `Connect a ${name} account in settings to send there`
            : 'No connected chat selected to send to');
        }
        return;
      }

      sendEl.disabled = true;
      // Clear straight away so a slow send does not swallow the next message,
      // and put the text back if none of the targets accepted it.
      inputEl.value = '';
      resetHistoryBrowse();
      if (compose) compose.closeAll();

      const failures = [];
      let delivered = 0;
      const deliveredPlatforms = [];
      let youtubeUncertain = false;

      try {
        const work = [];
        if (youtubeTarget) {
          work.push(Promise.resolve().then(() => youtubeSource === youtubeSendState.sourceId && youtubeSendState.available
            ? youtube.send(text) : { outcome: 'not-sent' }).then(result => {
            if (destroyed) return;
            if (result && result.outcome === 'submitted') delivered++;
            else if (result && result.outcome === 'not-sent') failures.push({ platform: 'youtube', reason: 'youtube-not-sent' });
            else {
              youtubeUncertain = true;
              failures.push({ platform: 'youtube', reason: 'youtube-uncertain' });
              feed.addSys('YouTube submission could not be confirmed. Check YouTube chat before sending it again.');
            }
          }, () => {
            if (destroyed) return;
            youtubeUncertain = true;
            failures.push({ platform: 'youtube', reason: 'youtube-uncertain' });
            feed.addSys('YouTube submission could not be confirmed. Check YouTube chat before sending it again.');
          }));
        }
        if (apiTargets.length) {
          // Only where the reply names a specific message. Replying from the
          // autocomplete has no parent to thread onto, and that is still a
          // reply — it just goes out as an ordinary @mention.
          const replies = {};
          apiTargets.forEach((p) => {
            const info = replyTo.get(p);
            if (info && info.messageId) replies[p] = info.messageId;
          });
          // Twitch writes the name in itself on a threaded reply, so the
          // "@name " the reply menu typed into the box is the second one and
          // everybody would read it twice. It comes off the copy Twitch is
          // sent, and off nothing else: Kick's endpoint has no reply field at
          // all, so there the mention is the only thing addressing anybody.
          // The box keeps what the viewer typed, and so does the text put back
          // if the send fails.
          const twitchText = replies.twitch
            ? FCM.dropLeadingMention(text, replyTo.get('twitch').name)
            : text;
          // Grouped by the message each platform is actually sent, so the two
          // that differ cost two calls and the ordinary send stays the one it
          // has always been.
          const byBody = new Map();
          apiTargets.forEach((p) => {
            const body = p === 'twitch' ? twitchText : bodyFor(p);
            if (!byBody.has(body)) byBody.set(body, []);
            byBody.get(body).push(p);
          });
          const batches = [...byBody.entries()].map(([body, targets]) => [targets, body]);
          batches.forEach(([targets, body]) => {
            // Every group was created by pushing at least one target above.
            work.push(sendViaApi(targets, body, replies).then((results) => {
              targets.forEach((p) => {
                const r = results[p] || { ok: false, reason: 'timeout' };
                if (r.ok) { delivered++; deliveredPlatforms.push(p); }
                else failures.push({ platform: p, reason: r.reason, detail: r.detail });
              });
            }));
          });
        }
        nativeTargets.forEach((p) => {
          // Only Twitch's box is ever handed a Cheer, and it is the one message
          // that must not be submitted a second time to hurry it along.
          work.push(FCM.sendViaNativeComposer(site, bodyFor(p), { cheer: !!cheer && p === 'twitch' })
            .then((r) => {
              if (r.ok) { delivered++; deliveredPlatforms.push(p); }
              else failures.push({ platform: p, reason: r.reason });
            }));
        });
        // Said once, as the Cheer goes out, because it is the one case where the
        // message deliberately does not go the way the Send button says it will.
        if (cheer && nativeTargets.includes('twitch')) {
          toast(`Cheering ${cheer.total} Bits through Twitch's own chat box`);
        }
        await Promise.all(work);
      } finally {
        sendEl.disabled = false;
        // Always end up back in the box. Clicking Send moves focus to the
        // button, and the native-composer route moves it into the page's own
        // chat box, so without this the next thing typed goes nowhere visible.
        focusInput(true);
      }

      if (destroyed) return;
      // A Cheer Twitch never confirmed is the one failure whose text is not put
      // back. It may well have gone out — Twitch clears its own box when it is
      // ready, not when we stop watching — and Send pressed again on a message
      // that spends Bits spends them again. The line below says so, and the
      // viewer's own balance is the answer.
      const unconfirmedCheer = failures.some((f) => f.reason === 'cheer-unconfirmed');
      if (recentEmotes && deliveredPlatforms.length && !cheer && !unconfirmedCheer) recentEmotes.record(text, deliveredPlatforms);
      // Exclude paid Cheers and uncertain submissions from convenient replay.
      // A combined send is one entry even if several destinations accepted it.
      if (delivered && !cheer && !unconfirmedCheer && !youtubeUncertain
        && sentHistory[sentHistory.length - 1] !== text) {
        sentHistory.push(text);
        if (sentHistory.length > 50) sentHistory.shift();
      }
      if (!delivered && !unconfirmedCheer && !youtubeUncertain && !inputEl.value) inputEl.value = text;
      // The reply is finished with once the message has gone out; keep it if
      // nothing was delivered so a retry still goes to the right chat.
      if (delivered) clearReplyTo();

      if (failures.length) {
        const first = failures[0];
        const name = FCM.PLATFORM_META[first.platform].name;
        const describe = SEND_FAILURE_TEXT[first.reason];
        const message = describe ? describe(name) : `Could not send to ${name}.`;
        toast(failures.length > 1 ? `${message} (${failures.length} targets failed)` : message);
        // A failure worth acting on belongs in the feed too, not just a toast
        // that disappears.
        if (['expired', 'rejected', 'dropped', 'cheer-unconfirmed'].includes(first.reason)) {
          feed.addSys(`${name}: ${first.detail || message}`);
        }
      }
    }

    root.querySelectorAll('.fcm-actions [data-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const act = btn.dataset.act;
        if (act === 'collapse') setCollapsed(!collapsed);
        else if (act === 'close') setVisible(false);
        else if (act === 'settings') openSheet();
        else if (act === 'reset-placement') resetPlacement();
        else if (act === 'recheck') { onCommand({ cmd: 'recheck' }); toast('Re-checking the other platform…'); }
        else if (act === 'popout') popOut(e.shiftKey);
      });
    });

    launcher.addEventListener('click', () => setVisible(true));
    sendEl.addEventListener('click', doSend);
    gifBtn.addEventListener('click', () => {
      compose.closeAll();
      openGifKeyboard();
    });
    inputEl.addEventListener('input', () => {
      resetHistoryBrowse();
      // Clearing the box abandons the reply, so the targets go back to normal.
      if (!inputEl.value.trim()) clearReplyTo();
      // Where a message is going can depend on the message: an emote on its own
      // goes only where that emote exists. The row has to follow what is
      // actually in the box, or it promises both chats right up until Send.
      refreshSendNote();
    });
    inputEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      // Tab, the arrows, Enter and Escape belong to the suggestion list while it
      // is open, so it gets first refusal on every key.
      if (compose && compose.handleKey(e)) return;
      if (recallSent(e)) return;
      if (e.key === 'Escape' && replyTo.size) { e.preventDefault(); clearReplyTo(); return; }
      if (e.key === 'Enter') {
        // Both, not just the unshifted one: a contenteditable would happily
        // take Shift+Enter as a new line, and this box is a single line.
        e.preventDefault();
        if (!e.shiftKey) doSend(e);
      }
    });
    inputEl.addEventListener('keyup', (e) => e.stopPropagation());
    // Twitch and Kick both bind single-key shortcuts to the document.
    root.addEventListener('keydown', (e) => e.stopPropagation());

    // ── Public surface ────────────────────────────────────────────────────────

    const api = {
      async mount() {
        // Do not expose an automatic selection before a saved off choice loads.
        youtubeChoiceLoading = true;
        youtubeSelected = false;
        renderTargets();
        refreshSendNote();
        settings = await FCM.loadSettings();
        // destroy() can land while either of these reads is outstanding, which
        // is exactly what a channel switch does. Carrying on would put a host
        // nobody owns into the page, and start a poll and page listeners that
        // nothing is left holding a reference to remove.
        if (destroyed) return api;
        FCM.setViewSettings(settings);
        pageParent().appendChild(host);
        await Promise.all([loadGeometry(), loadSendTargets(), loadYouTubeChoice(), displayFont.refresh()]);
        if (destroyed) { host.remove(); return api; }
        applySettings(settings);
        renderChips();
        renderTargets();
        refreshSendNote();
        // From what the last check stored, the same way the popup does, so the
        // strip is there when the panel opens rather than after a check.
        try {
          chrome.runtime.sendMessage({ cmd: 'updateStatus' }, (status) => {
            if (chrome.runtime.lastError || destroyed) return;
            renderUpdate(status);
          });
        } catch (e) { /* no worker to ask; the next check will say */ }
        recentEmotes = FCM.createRecentEmotes({
          container: $('.fcm-recent-emotes'), inputEl, toast, getSettings: () => settings,
          getPlatforms: () => FCM.SEND_PLATFORMS.filter(p => status[p].channel),
        });
        compose = FCM.createCompose({
          panel, inputEl, feedEl, emoteBtn, gifBtn, toast,
          beforeEmotePicker: options.beforeEmotePicker,
          onReplyTo: setReplyTo,
          onFavourites: async (list) => {
            const saved = await FCM.saveSettings({ favouriteEmotes: list });
            // The picker has already applied this list and may have applied a
            // newer one since — saves are chained, so a second star pressed
            // while the first was still being written comes back stamped with
            // the older list and would put the star out again.
            settings = { ...saved, favouriteEmotes: FCM.view.settings.favouriteEmotes };
            FCM.setViewSettings(settings);
          },
          canModerate: (platform) => !!canModerate[platform],
          hostPlatform,
          hostChannel: channel,
          // What is publicly known about a chatter, for the head of their menu.
          // The menu opens before this resolves and fills in when it lands, so
          // a slow or failed lookup never delays the actions.
          onProfile: (platform, name) => {
            const id = `p${++sendSeq}`;
            return new Promise((resolve) => {
              const timer = setTimeout(() => {
                pendingProfiles.delete(id);
                resolve({ reason: 'timeout' });
              }, 8000);
              pendingProfiles.set(id, (profile) => {
                clearTimeout(timer);
                resolve(profile || { reason: 'failed' });
              });
              onCommand({ cmd: 'profile', id, platform, username: name });
            });
          },
          // Opening the site's own card means the site draws something over its
          // own chat, which the panel is sitting on top of — so it has to step
          // aside the same way it does for the site's own menus.
          onUserCard: (platform, name) => {
            if (platform !== hostPlatform) return false;
            native.expectMenu();
            peekHoldUntil = Date.now() + NATIVE_MENU_PEEK_MS;
            setPeek(true);
            if (!native.openUserCard(name)) {
              peekHoldUntil = 0;
              setPeek(false);
              return false;
            }
            schedulePeekCheck();
            return true;
          },
          onModerate: (platform, action, opts) => {
            onCommand({ cmd: 'moderate', id: `m${++sendSeq}`, platform, action, opts });
            const who = opts.username;
            const feedback = {
              pin: 'Pinning that message…',
              unpin: 'Unpinning that message…',
              delete: 'Deleting that message…',
              unban: `Lifting the ban on ${who}…`,
              ban: `Banning ${who}…`,
              timeout: `Timing ${who} out…`,
            };
            toast(feedback[action]);
          },
        });
        themeWatcher = FCM.watchSiteTheme(
          () => site.chatContainer(),
          () => { applyTheme(); }
        );
        applyTheme();
        watchPlacement();
        enableDragAndResize();
        setCollapsed(!!settings.startCollapsed);
        setVisible(settings.autoOpen !== false);
        // The version is on this line because reloading an extension does not
        // reload the pages already open — the old content script keeps running
        // in every one of them until each is reloaded. Without something on
        // screen saying which one is running, "I updated and it still does it"
        // and "I updated and the page is still on the old one" look identical,
        // and one of those was spent chasing a bug that was already fixed.
        const version = (() => {
          try { return chrome.runtime.getManifest().version; } catch (e) { return ''; }
        })();
        feed.addSys(`[Merged] v${version} · Watching `
          + `${FCM.PLATFORM_META[hostPlatform].name}/${channel}`);
        showEmpty();
        return api;
      },

      destroy() {
        // Before the flag goes up: a change still waiting on its timer is one
        // the viewer has already made and can see, and leaving the channel is
        // not a reason to throw it away.
        flushSettings();
        destroyed = true;
        sentHistory.length = 0;
        resetHistoryBrowse();
        mentionSound?.destroy();
        if (youtube) youtube.destroy();
        FCM.setYouTubeIdentity('');
        displayFont.destroy();
        if (recentEmotes) recentEmotes.destroy();
        // Only the handle. The window is Twitch's own chat, it may have a GIF
        // half-picked in it, and the channel it was opened for is still the
        // channel it will post to — closing it would throw away work the viewer
        // started, for the sake of a panel they were not looking at.
        gifWindow = null;
        feed.destroy();
        if (compose) compose.closeAll();
        pendingSends.clear();
        // Their timers are cleared by resolving them; a menu torn down mid-look
        // would otherwise keep a callback alive pointing at a dead panel.
        pendingProfiles.forEach((resolve) => resolve({ reason: 'closed' }));
        pendingProfiles.clear();
        clearInterval(placementTimer);
        nativeEvents.stop();
        clearPeekTimers();
        clearFocusTimers();
        hideEmotePeek();
        window.removeEventListener('resize', schedulePlacement);
        window.removeEventListener('scroll', schedulePlacement, true);
        if (placementFrame !== null && window.cancelAnimationFrame) {
          window.cancelAnimationFrame(placementFrame);
          placementFrame = null;
        }
        document.removeEventListener('click', schedulePeekCheck, true);
        document.removeEventListener('pointerdown', schedulePeekCheck, true);
        document.removeEventListener('keydown', armDialogScan, true);
        if (resizeObserver) resizeObserver.disconnect();
        if (themeWatcher) { themeWatcher.stop(); themeWatcher = null; }
        if (endDrag) endDrag();
        // Brings the host back to this document before it is removed, and
        // closes the window it was living in. Without this a channel switch
        // would leave an empty pop-out window on screen.
        if (pipWindow) popIn();
        // Every card forced back into view and the site's own chat itself go
        // back the way they were found, so hopping channels does not leave the
        // page with inline styles the overlay put there.
        native.release();
        host.remove();
      },

      sys(text) { feed.addSys(text); },

      event(platform, text, meta) {
        if (!settings.showEvents) return;
        feed.addEvent(platform, text, filter, meta);
      },

      chat(msg) { previewClips(feed.addMessage(msg, filter), msg); },

      batch(rows) { rows.forEach((row) => previewClips(feed.addMessage({ ...row, history: true }, filter), row)); },

      setStatus(platform, state, chan, modes = []) {
        const previous = status[platform].channel;
        status[platform] = { state, channel: chan || null, modes };
        chatModesEl.textContent = FCM.PLATFORMS.filter(p => status[p].channel && status[p].modes?.length)
          .map(p => `${FCM.PLATFORM_META[p].name}: ${status[p].modes.join(' · ')}`).join(' | ');
        chatModesEl.classList.toggle('fcm-hidden', !chatModesEl.textContent);
        if (recentEmotes) recentEmotes.refresh();
        syncNativeEvents();
        // Leaving takes that platform's emotes with it. Only a real leave gets
        // here: joining a different channel on the same platform leaves the old
        // one silently, and everything dropped is sent again on the next join.
        if (state === 'idle') {
          feed.dropPlatform(platform);
          FCM.resetPlatformView(platform);
          // Leaving can remove a whole set without a subsequent catalog update.
          if (previous) compose?.refreshEmotes?.();
        }
        // Only when this platform has arrived somewhere new. A socket dropping
        // and coming back reports connecting and connected for the same
        // channel, and turning the filter on for each of those quietly undid a
        // viewer who had clicked the chip to hide that platform: new messages
        // from it started arriving again, while the ones already on screen kept
        // the class that hides them, so the feed had a hole in it as well.
        if (chan && chan !== previous) filter.add(platform);
        renderChips();
        renderPrompt();
        renderTargets();
        refreshSendNote();
        // On a page that is not Twitch, joining or dropping Twitch chat is the
        // whole of what the GIF button follows: it is the difference between
        // having somewhere to send a GIF and not.
        updateGifButton();
        showEmpty();
      },

      setCounterpart(info, wentLive) {
        counterpart = info;
        if (youtube) youtube.updateCounterpart(info);
        renderChips();
        if (info && info.exists && info.live) {
          const other = FCM.PLATFORM_META[otherPlatform].name;
          if (settings.crossPromptMode === 'always' && !status[otherPlatform].channel) {
            feed.addSys(`[Merged] ${info.displayName} is also live on ${other} — connecting automatically`);
            onCommand({ cmd: 'join', platform: otherPlatform, channel: info.channel });
          } else if (wentLive) {
            feed.addSys(`[Merged] ${info.displayName} just went live on ${other}`);
          }
        }
        renderPrompt();
      },

      setEmotes(platform, kind, store, replace = false) {
        if (!FCM.setEmotes(platform, kind, store, replace)) return;
        if (recentEmotes) recentEmotes.refresh();
        if (compose?.refreshEmotes) compose.refreshEmotes();
      },

      // Re-applies settings changed elsewhere (the options page, another tab) to
      // an overlay that is already open.
      applyStoredSettings(next) {
        applySettings(next);
      },

      setModerator(platform, can) {
        canModerate[platform] = !!can;
        if (can) {
          feed.addSys(`[Merged] Moderation tools enabled for ${FCM.PLATFORM_META[platform].name}`);
        }
      },

      /**
       * This viewer's own subscription to a connected channel, as the platform
       * reported it. Said once in the feed, because how long you have been
       * subscribed is the one fact the site's own resub reminder is about, and
       * whether GIFs are unlocked is the one thing the GIF button turns on.
       */
      setSubscription(platform, info) {
        subscription[platform] = info || null;
        updateGifButton();
        if (platform !== 'twitch' || !info || !info.subscribed || subAnnounced) return;
        subAnnounced = true;
        const where = status.twitch.channel || channel;
        const standing = info.tier ? `Tier ${info.tier}` : (info.founder ? 'Founder' : 'subscriber');
        const months = info.months
          ? ` for ${info.months} month${info.months === 1 ? '' : 's'}` : '';
        // "Here" is only true on a Twitch page. On a Kick one the perk is real
        // and this is not where it is spent, so the sentence says where it is
        // and how to get at it from this side.
        const unlocked = hostPlatform === 'twitch'
          ? ' — GIFs in chat are unlocked for you here'
          : ' — GIFs in chat are unlocked for you there, and the GIF button opens'
            + ' the keyboard from here';
        feed.addSys(`[Twitch] You are subscribed to ${where}${months} (${standing})`
          + (info.tier >= 2 ? unlocked : ''));
      },

      // Answers a profile lookup the user menu is waiting on.
      profileResult(id, platform, username, profile) {
        const waiting = pendingProfiles.get(id);
        if (!waiting) return;
        pendingProfiles.delete(id);
        waiting(profile);
      },

      // Answers a clip lookup a row is waiting on.
      clipResult(id, clip) {
        const waiting = pendingClips.get(id);
        if (!waiting) return;
        pendingClips.delete(id);
        waiting(clip || null);
      },

      // A newer release than the one running, as the worker's check found it.
      updateNotice(status) { renderUpdate(status); },

      // The Cheermotes this channel accepts, including the broadcaster's own.
      // The prefixes tell a Cheer apart from a word ending in digits, which is
      // what decides how a typed one is sent; the tiers are what a Cheer that
      // arrives is drawn as. A list that never arrives costs the rarer custom
      // prefixes and leaves a Cheer as the text it came in as.
      setCheermotes(prefixes, tiers) {
        if (Array.isArray(prefixes) && prefixes.length) cheermotes = prefixes;
        FCM.setCheermotes(tiers);
      },

      // The worker already writes the outcome into the feed; this surfaces a
      // failure as a toast too, so it is not missed in a fast-moving chat.
      modResult(platform, result, text) {
        if (result && result.ok) return;
        toast(text || `${FCM.PLATFORM_META[platform].name}: the action failed`);
      },

      setAccounts(next, about) {
        accounts = next || accounts;
        FCM.setMentionAccounts?.(accounts);
        // Kept from the last summary that carried an address, so one without it
        // cannot blank the redirect guidance for a sign-in failure.
        if (about && about.redirectUri) {
          signInAddress = { redirectUri: String(about.redirectUri), browser: about.browser || FCM.BROWSER };
        }
        // A successful connection retires whatever the last failure was.
        if (authProblem && accounts[authProblem.platform]
          && accounts[authProblem.platform].connected) authProblem = null;
        renderTargets();
        refreshSendNote();
        // The settings sheet shows connection state, so rebuild it if it is open.
        refreshSheet();
      },

      authError(platform, info) {
        const name = FCM.PLATFORM_META[platform].name;
        const detail = info && info.message ? info.message : String(info || 'sign-in failed');
        // Held so the settings sheet can show it in full. A toast is no use for
        // something the user has to act on outside the browser.
        authProblem = { platform, ...(info || {}), message: detail };
        feed.addSys(`[Account] ${detail}`);
        toast(`${name} sign-in failed — see Accounts in settings`);
        if (sheet) refreshSheet();
        else openSheet();
      },

      sendResult(id, results) {
        const resolve = pendingSends.get(id);
        if (!resolve) return;
        pendingSends.delete(id);
        resolve(results || {});
      },

      setBadges(platform, badges) { FCM.setBadges(platform, badges); },

      deleteMessage(platform, messageId) { feed.markMessageDeleted(platform, messageId); },
      deleteUser(platform, username) { feed.markUserDeleted(platform, username); },

      toast,
      get channel() { return channel; },
      get hostPlatform() { return hostPlatform; },
    };

    function showEmpty() {
      const anyConnected = FCM.PLATFORMS.some((p) => status[p].channel);
      if (anyConnected || feed.hasMessages) {
        feed.clearPlaceholder();
        return;
      }
      feed.setPlaceholder(() => {
        const el = document.createElement('div');
        el.className = 'fcm-empty';
        el.innerHTML = '<div class="fcm-empty-icon">◈</div>'
          + `<div>Click a platform above to start watching ${FCM.escapeHtml(channel)}</div>`;
        return el;
      });
    }

    return api;
  };
})(self.FCM);
