// Message rendering.
//
// Bodies are built as a token list and serialized exactly once at the end.
// Running regexes over half-built HTML (the obvious shortcut) double-escapes
// ampersands inside links, can replace text inside an anchor with an emote, and
// breaks on emote names containing characters that escaping rewrites.
//
// Token kinds: {type:'text',text} | {type:'emote',url,name,cls,source}
//              {type:'link',url,text} | {type:'mention',text}
//              {type:'cheer',url,name,amount,color}
//              {type:'gif',url,id,name}
(function (FCM) {
  'use strict';

  // The feed background each theme paints behind a username, which is what a
  // name colour has to be readable against.
  const AUTHOR_BACKDROP = { dark: [13, 13, 15], light: [245, 247, 251] };
  const HIGHLIGHT_BACKDROP = { dark: [48, 26, 33], light: [255, 240, 240] };
  // Aimed well above the 4.5 bar on purpose. The panel ships at 96% opacity,
  // which lifts every colour slightly toward the background behind it, so names
  // clamped to exactly 4.5 measured about 4.3 once actually rendered. This is
  // the margin that survives the default setting.
  const AUTHOR_MIN_CONTRAST = 5.2;

  const srgb = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const luminance = ([r, g, b]) => 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  function toHsl([r, g, b]) {
    const R = r / 255; const G = g / 255; const B = b / 255;
    const max = Math.max(R, G, B); const min = Math.min(R, G, B);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === R) h = ((G - B) / d + (G < B ? 6 : 0)) / 6;
    else if (max === G) h = ((B - R) / d + 2) / 6;
    else h = ((R - G) / d + 4) / 6;
    return [h, sat, l];
  }

  function toRgb([h, sat, l]) {
    if (sat === 0) { const v = Math.round(l * 255); return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
    const p = 2 * l - q;
    const channel = (t) => {
      let x = t;
      if (x < 0) x += 1;
      if (x > 1) x -= 1;
      if (x < 1 / 6) return p + (q - p) * 6 * x;
      if (x < 1 / 2) return q;
      if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
      return p;
    };
    return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)].map((v) => Math.round(v * 255));
  }

  const hex2 = (n) => n.toString(16).padStart(2, '0');
  const toHex = ([r, g, b]) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

  /**
   * Moves a name colour's lightness until it is readable on the given
   * background, leaving its hue and saturation alone.
   *
   * The colour belongs to the person who picked it, so this is the smallest
   * change that works: step the lightness away from the background — up on a
   * dark feed, down on a light one — and stop at the first step that clears the
   * contrast bar. A colour that is already readable is returned untouched.
   */
  function readableOn(rgb, backdrop) {
    if (contrast(rgb, backdrop) >= AUTHOR_MIN_CONTRAST) return rgb;
    const [h, sat] = toHsl(rgb);
    const up = luminance(backdrop) < 0.5;
    let best = rgb;
    for (let i = 1; i <= 100; i++) {
      const l = up ? Math.min(1, toHsl(rgb)[2] + i / 100) : Math.max(0, toHsl(rgb)[2] - i / 100);
      const candidate = toRgb([h, sat, l]);
      best = candidate;
      if (contrast(candidate, backdrop) >= AUTHOR_MIN_CONTRAST) return candidate;
      if (l === 0 || l === 1) break;
    }
    return best;
  }

  /**
   * The inline style for a username, carrying one readable value per theme so a
   * theme switch under an already-rendered row still lands on a readable name.
   * Returns an empty string when the platform sent no usable colour, which
   * leaves the row on the stylesheet's own platform colour.
   */
  FCM.authorColorStyle = function (value, highlighted = false) {
    if (!/^#[0-9a-fA-F]{6}$/.test(String(value || ''))) return '';
    const raw = [1, 3, 5].map((i) => parseInt(String(value).slice(i, i + 2), 16));
    const backdrop = highlighted ? HIGHLIGHT_BACKDROP : AUTHOR_BACKDROP;
    const dark = toHex(readableOn(raw, backdrop.dark));
    const light = toHex(readableOn(raw, backdrop.light));
    return ` style="--author-dark:${dark};--author-light:${light}"`;
  };

  const view = {
    emotes: {
      twitch: { native: {}, thirdparty: {} },
      kick: { native: {}, thirdparty: {} },
    },
    badges: {
      twitch: { global: {}, channel: {} },
      // The channel's subscriber badges by months, largest first, as the
      // worker read them off the channel record. Everything else Kick puts
      // beside a name is either a role, drawn from an icon here, or arrives
      // with its own picture.
      kick: { subscriber: [] },
    },
    // Lowercased Cheermote prefix -> its tiers, largest first. Empty until the
    // worker has asked Twitch what this channel accepts, which is why a Cheer
    // is only ever drawn from what arrived rather than guessed at.
    cheermotes: new Map(),
    settings: { ...FCM.DEFAULT_SETTINGS },
    selfNames: [],
    accountNames: [],
  };
  FCM.view = view;

  // Only selectable entries affect the picker, autocomplete and recent bar.
  // Images learned from chat still belong in the store for message rendering.
  view.emoteVersion = 0;

  function canPick(emote) {
    return !!emote?.url && !emote.learned && emote.selectable !== false;
  }

  // Return whether the composer needs to refresh. An empty replacement can
  // revoke access, while receiving the same catalog again changes nothing.
  FCM.setEmotes = function (platform, kind, store, replace = false) {
    const target = view.emotes[platform] && view.emotes[platform][kind];
    if (!target || !store) return false;
    let changed = false;
    if (replace) Object.keys(target).forEach((name) => {
      const existing = target[name];
      if (!Object.prototype.hasOwnProperty.call(store, name) && canPick(existing)) {
        existing.selectable = false;
        changed = true;
      }
    });
    Object.keys(store).forEach((name) => {
      const incoming = store[name];
      const existing = target[name];
      if (!existing) {
        target[name] = incoming;
        if (canPick(incoming)) changed = true;
        return;
      }
      // A message cannot change the ownership or access of a known emote.
      if (incoming.learned) return;

      // A name first seen in a live message is a guess, and the whole record is
      // replaced rather than topped up when the real list arrives. A message
      // says nothing about which set an emote came from, so "this channel's" is
      // only the likeliest label — and a collectible posted before the list
      // loaded would otherwise stay filed under the channel for the rest of the
      // visit, which in a chat where people are posting them is most of them.
      //
      // The picture goes with it. A message names its own emote id, so anybody in
      // the room can bind any picture on Kick's CDN to any name by typing it —
      // and keeping that picture under a corrected label would hang a stranger's
      // choice of image under this viewer's own collectibles. Nothing drawn
      // from a guess is worth keeping once the list that knows has spoken.
      // Fresh native responses can resolve a name to a different usable ID.
      // Keep its image, owner, and outgoing Kick token together.
      if (existing.learned || (replace && kind === 'native' && canPick(incoming)
          && existing.url !== incoming.url)) {
        target[name] = { ...incoming };
        if (canPick(incoming)) changed = true;
        return;
      }

      const wasSelectable = canPick(existing);
      if (typeof incoming.selectable === 'boolean') existing.selectable = incoming.selectable;
      const selectable = canPick(existing);
      if (selectable !== wasSelectable) changed = true;

      // The same emote arrives more than once, and the first arrival is not the
      // best informed. Emotes come from the cache before the network answers,
      // and on Twitch the account's own emote list arrives before the channel's
      // does — so a subscriber's emotes for the channel they are watching land
      // unowned first and were then locked that way for good. The picker groups
      // by owner, so the channel's section came up empty on the very load where
      // it matters most.
      //
      // The url is still first-come: replacing it would swap the picture under
      // a message already on screen. Who an emote belongs to is different — it
      // is only ever learnt, never contradicted, so a later arrival that knows
      // is allowed to say so.
      if (incoming.channel && !existing.channel) {
        existing.channel = true;
        if (selectable) changed = true;
      }
      if (incoming.owner && !existing.owner) {
        existing.owner = incoming.owner;
        if (selectable) changed = true;
      }
      // Not `collectible`, for the same reason. It says which set the record
      // being drawn came from, and that is the record already here — a name the
      // cache had as this channel's is drawn as this channel's, and filing it
      // under collectibles because a later list has the name too would move a
      // whole section on the strength of one emote.
    });
    if (changed) view.emoteVersion++;
    return changed;
  };

  /**
   * The Cheermote tiers this channel accepts, as the worker read them off
   * Twitch on join.
   *
   * Replaced rather than merged, unlike the emote stores: this is the whole
   * answer for one channel and it arrives in one piece, and the broadcaster's
   * own Cheermotes in it are theirs alone — the next channel's Cheer of the
   * same name is a different picture.
   */
  FCM.setCheermotes = function (tiers) {
    if (!Array.isArray(tiers) || !tiers.length) return;
    const next = new Map();
    tiers.forEach((tier) => {
      if (!tier || !tier.prefix || !tier.url) return;
      const minBits = Number(tier.minBits);
      if (!Number.isFinite(minBits) || minBits < 1) return;
      const key = String(tier.prefix).toLowerCase();
      const list = next.get(key) || [];
      list.push({ minBits, url: String(tier.url), color: String(tier.color || '') });
      next.set(key, list);
    });
    // Largest first, so the tier a Cheer lands in is simply the first one its
    // amount reaches.
    next.forEach((list) => list.sort((a, b) => b.minBits - a.minBits));
    view.cheermotes = next;
  };

  FCM.setBadges = function (platform, badges) {
    if (!badges) return;
    if (platform === 'kick') {
      view.badges.kick.subscriber = Array.isArray(badges.subscriber) ? badges.subscriber : [];
      return;
    }
    if (platform !== 'twitch') return;
    if (badges.global) view.badges.twitch.global = badges.global;
    if (badges.channel && Object.keys(badges.channel).length) {
      view.badges.twitch.channel = badges.channel;
    }
  };

  // Everyone who has spoken recently, newest first, for @mention autocomplete.
  const chatters = new Map(); // "platform:lowername" -> { name, platform, time }
  const CHATTER_LIMIT = 200;

  FCM.rememberChatter = function (platform, author, color) {
    if (!FCM.REPLY_PLATFORMS.includes(platform)) return;
    if (platform === 'youtube') author = String(author || '').replace(/^@+/, '');
    if (!author) return;
    const key = `${platform}:${String(author).toLowerCase()}`;
    const existing = chatters.get(key);
    if (existing) {
      existing.time = Date.now();
      // A colour is only ever learnt here, never unlearnt: a message that
      // arrived without one must not blank the colour an earlier message
      // established, or an @mention of them would flicker between the two.
      if (color) existing.color = color;
      // Re-inserted so the map's own order is recency order. Without this the
      // oldest *key* was dropped rather than the least recently heard from, so
      // in a channel with more than a few hundred names a regular who had been
      // talking since you arrived was evicted ahead of somebody who said one
      // word and left.
      chatters.delete(key);
      chatters.set(key, existing);
      return;
    }
    chatters.set(key, { name: author, platform, time: Date.now(), color: color || '' });
    if (chatters.size > CHATTER_LIMIT) chatters.delete(chatters.keys().next().value);
  };

  /**
   * The colour a person's own name is drawn in, for the times their name is
   * written by somebody else.
   *
   * Only from what this feed has actually seen: there is no lookup for
   * "what colour is this name", and inventing one would mean an @mention
   * rendering in a colour the person does not have.
   *
   * @returns {string} a #rrggbb colour, or '' when nobody by that name has
   *   spoken here yet
   */
  function chatterColor(platform, name) {
    const hit = chatters.get(`${platform}:${String(name).toLowerCase()}`);
    return (hit && hit.color) || '';
  }
  FCM.chatterColor = chatterColor;

  FCM.forgetChatters = function (platform) {
    for (const [key, chatter] of chatters) {
      if (chatter.platform === platform) chatters.delete(key);
    }
  };

  FCM.recentChatters = function () {
    return [...chatters.values()];
  };

  /**
   * Forgets everything that belonged to the channel being left.
   *
   * This module is loaded once for the page and outlives the overlay, which is
   * torn down and rebuilt on every channel change. Nothing here was ever
   * cleared, so a session spent moving between channels kept every one of their
   * emote sets — tens of thousands of entries after an hour, and worse than the
   * memory: a name that is an emote somewhere you have been renders as that
   * emote here, where the real chat shows plain text and you could not send it
   * if you tried.
   *
   * Everything dropped here is sent again by the worker when the next channel
   * is joined, so this costs nothing but the re-send that already happens.
   */
  /**
   * The same, for one platform on its own.
   *
   * Correcting a linked counterpart leaves one chat and joins another without
   * the host channel changing at all, so the whole view is never rebuilt — and
   * the chat that was left went on contributing its emotes. The picker still
   * listed them, the autocomplete still offered them, and typing one drew it as
   * a picture in this feed while the people being written to saw the name.
   */
  FCM.resetPlatformView = function (platform) {
    if (!view.emotes[platform]) return;
    view.emotes[platform] = { native: {}, thirdparty: {} };
    // Global badges are the same everywhere and are re-sent on join regardless;
    // the channel's own are the ones that would be wrong here.
    if (platform === 'kick') view.badges.kick.subscriber = [];
    if (platform === 'twitch') {
      view.badges.twitch.channel = {};
      // Cheermotes go the same way, and for a sharper reason than badges: a
      // custom one belongs to the channel that sells it, so keeping the list
      // would draw the last streamer's Cheermote over this streamer's Cheer.
      view.cheermotes = new Map();
    }
    // Anything cached against this — the picker list, the autocomplete index —
    // has to rebuild rather than keep offering what is no longer loaded.
    view.emoteVersion++;
  };

  FCM.resetChannelView = function () {
    FCM.PLATFORMS.forEach((platform) => FCM.resetPlatformView(platform));
    chatters.clear();
    FCM.setYouTubeIdentity('');
    FCM.setMentionAccounts(null);
  };

  FCM.setYouTubeIdentity = function (name) {
    view.youtubeSelfName = String(name || '').replace(/^@+/, '').slice(0, 100).trim().toLowerCase();
    const names = [...view.selfNames, view.youtubeSelfName].filter(Boolean).sort((a, b) => b.length - a.length);
    view.youtubeMentionPattern = names.length ? new RegExp(`@?(?:${names.map(FCM.escapeRegExp).join('|')})`, 'giu') : null;
  };

  // Account summaries already expose these names to this overlay. Keep them
  // transient and rebuild matches without changing the user's saved word list.
  FCM.setMentionAccounts = function (accounts) {
    view.accountNames = FCM.PLATFORMS.map(platform => accounts?.[platform]?.connected === true ? accounts[platform].login : '')
      .filter(name => typeof name === 'string').map(FCM.normalizeChannel).filter(Boolean);
    FCM.setViewSettings(view.settings);
  };

  FCM.setViewSettings = function (settings) {
    view.settings = { ...FCM.DEFAULT_SETTINGS, ...(settings || {}) };
    const configured = String(view.settings.highlightNames || '')
      .split(/[,\n]/)
      .map((n) => FCM.normalizeChannel(n))
      .filter(Boolean);
    view.selfNames = [...new Set([...configured, ...view.accountNames])].sort((a, b) => b.length - a.length);
    // Compiled once here rather than per message: on a busy channel that was a
    // regex build for every line that arrived.
    view.mentionPattern = view.selfNames.length
      ? new RegExp(`@?(?:${view.selfNames.map(FCM.escapeRegExp).join('|')})`, 'gi')
      : null;
    FCM.setYouTubeIdentity(view.youtubeSelfName);
  };

  /**
   * The same emote at the largest size its provider offers.
   *
   * Every store holds the size the feed draws at, which is the right choice
   * there and far too small blown up in a preview — a 28px image at 112px is a
   * smear. Each provider spells its sizes into the url, so the bigger one is a
   * substitution rather than another request to find out.
   *
   * Anything not recognised comes back untouched: a preview of the size we
   * already have is worth more than a broken image, and providers add hosts
   * without asking.
   */
  FCM.largerEmoteUrl = function (url) {
    const value = String(url || '');
    if (!value) return '';
    // Twitch: .../<id>/default/dark/2.0
    if (value.includes('static-cdn.jtvnw.net/emoticons')) {
      return value.replace(/\/[0-9](?:\.0)?$/, '/3.0');
    }
    // 7TV: .../2x.webp, and whatever extension it was served as
    if (value.includes('7tv.app') || value.includes('7tv.io')) {
      return value.replace(/\/[1-4]x(\.[a-z0-9]+)$/i, '/4x$1');
    }
    // BTTV: .../emote/<id>/2x
    if (value.includes('betterttv.net')) {
      return value.replace(/\/[1-3]x$/, '/3x');
    }
    // FFZ: .../<id>/2, sometimes with an extension
    if (value.includes('frankerfacez.com') || value.includes('cdn.ffz')) {
      return value.replace(/\/[124](\.[a-z0-9]+)?$/i, '/4$1');
    }
    // Cheermotes: .../actions/<prefix>/<theme>/<animated|static>/<tier>/<size>.
    // Matched on the shape of the path rather than the host, which Twitch has
    // moved before and would move again.
    if (/\/actions\/[^/]+\/(?:dark|light)\/(?:animated|static)\/\d+\/[0-9.]+\.[a-z0-9]+$/i.test(value)) {
      return value.replace(/\/[0-9.]+(\.[a-z0-9]+)$/i, '/4$1');
    }
    // Kick already serves one size, and it is the big one.
    return value;
  };

  function selectableEmote(platform, name) {
    const sets = view.emotes[platform];
    const native = sets?.native?.[name];
    if (canPick(native)) return native;
    const provider = sets?.thirdparty?.[name];
    return canPick(provider) ? provider : null;
  }

  // Match the picker's host preference in a draft. Keep a picture for reading
  // even if the name is no longer available to send on either platform.
  FCM.findEmote = function (name) {
    if (!name) return null;
    let chosen = null;
    let fallback = null;
    for (const platform of FCM.PLATFORMS) {
      const hit = selectableEmote(platform, name);
      if (hit && (!chosen || FCM.currentSite?.()?.id === platform)) chosen = hit;
      if (!chosen && !fallback) fallback = lookupEmote(platform, name);
    }
    return chosen || fallback;
  };

  // Only a usable name can constrain a draft's destination.
  FCM.emotePlatforms = function (name) {
    if (!name) return [];
    return FCM.PLATFORMS.filter(platform => selectableEmote(platform, name));
  };

  // Return the required destination, null for unrestricted drafts, or
  // 'conflict' when no single destination supports all exclusive emotes.
  FCM.emoteOnlyPlatform = function (text) {
    let only = null;
    for (const word of String(text || '').split(/\s+/)) {
      const on = FCM.emotePlatforms(word);
      if (on.length !== 1) continue;
      if (only && only !== on[0]) return 'conflict';
      [only] = on;
    }
    return only;
  };

  function lookupEmote(platform, name) {
    const sets = view.emotes[platform];
    if (!sets) return null;
    // The same `hit.url` test findEmote makes above, and for the same reason:
    // both stores are ordinary objects, so "constructor", "toString" and
    // "valueOf" find something on Object.prototype rather than an emote. A
    // viewer typing "the constructor is broken" had the word replaced by an
    // empty image box. Nothing on that chain carries a url.
    const hit = sets.native[name] || sets.thirdparty[name];
    return (hit && hit.url) ? hit : null;
  }

  // Captures opening punctuation the URL is wrapped in — "(https://x)" is a
  // link with a stray bracket either side, not plain text.
  const URL_RE = /^([([{<"']*)(https?:\/\/[^\s]+)$/i;

  // The same shape with the scheme left off. Almost nobody types the https:
  // "kick.com/name" and "youtu.be/xYz" are what people actually paste, and both
  // Twitch's and Kick's own chats draw them as links.
  const BARE_RE = /^([([{<"']*)((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24})([^\s]*)$/i;

  // Trailing punctuation is almost never part of the link.
  const TRAILING_PUNCT = /[.,!?;:'")\]}>]+$/;

  // "@name," — a name on both platforms is letters, digits and underscores, and
  // whatever sentence punctuation follows it is not part of it.
  const AT_MENTION_RE = /^@([A-Za-z0-9_]{2,30})([^A-Za-z0-9_]*)$/;

  /**
   * A token for one person's name written into a message, drawn in the colour
   * that person's own name is drawn in.
   *
   * Someone else's name is the case this handles. The viewer's own names are
   * deliberately left as text so `highlightMentionTokens` still turns them into
   * the highlight that says the message is addressed to them — that is a
   * different fact from "this row names somebody", and the louder one wins.
   *
   * @returns {{token: object, tail: string}|null}
   */
  function mentionTokenFor(word, platform) {
    if (!platform || word.charCodeAt(0) !== 64) return null;
    const match = (platform === 'youtube' ? /^@([\p{L}\p{N}\p{M}_.·-]{1,100})([!?,;:]*)$/u : AT_MENTION_RE).exec(word);
    if (!match) return null;
    const name = match[1];
    if (view.selfNames.includes(name.toLowerCase()) || (platform === 'youtube' && name.toLowerCase() === view.youtubeSelfName)) return null;
    return {
      token: { type: 'user', text: `@${name}`, platform, color: chatterColor(platform, name) },
      tail: match[2],
    };
  }

  // A bare host only becomes a link when its last label is a real top-level
  // domain, because "any dotted word" would turn "node.js", "README.md" and
  // "run.sh" into links pointing at nothing. Anything under www. is taken on
  // the prefix alone.
  const BARE_TLDS = new Set([
    'com', 'net', 'org', 'edu', 'gov', 'int', 'mil', 'info', 'biz', 'name', 'pro',
    'io', 'co', 'tv', 'gg', 'me', 'ai', 'app', 'dev', 'xyz', 'link', 'live', 'stream',
    'online', 'site', 'shop', 'store', 'news', 'blog', 'wiki', 'art', 'fun', 'club',
    'life', 'world', 'today', 'space', 'cloud', 'tech', 'media', 'video', 'watch',
    'games', 'gallery', 'design', 'studio', 'social', 'chat', 'fm', 'am', 'ly', 'gl',
    'to', 'be', 'cc', 'ws', 'uk', 'us', 'ca', 'de', 'fr', 'nl', 'es', 'it', 'se',
    'no', 'fi', 'dk', 'br', 'au', 'nz', 'jp', 'kr', 'cn', 'in', 'ru', 'ua', 'tr',
    'mx', 'ar', 'cl', 'pt', 'gr', 'cz', 'ro', 'hu', 'at', 'ch', 'ie', 'il',
    'za', 'ph', 'id', 'th', 'vn', 'my', 'sg', 'hk', 'tw', 'eu',
  ]);

  /**
   * A link token for one whitespace-separated word, or null when the word is
   * not a link. The punctuation that has to stay as text comes back alongside
   * it, because "(kick.com/name)." is a link with three characters of sentence
   * wrapped around it.
   *
   * The visible text is always exactly what was typed, so a row can never show
   * one address while pointing at another.
   */
  function linkTokenFor(word) {
    const scheme = word.match(URL_RE);
    if (scheme) {
      const clean = scheme[2].replace(TRAILING_PUNCT, '');
      // "https://" on its own is punctuation, not a destination.
      if (!/^https?:\/\/[^/\s]/i.test(clean)) return null;
      return {
        lead: scheme[1],
        token: { type: 'link', url: clean, text: clean },
        tail: scheme[2].slice(clean.length),
      };
    }

    const bare = word.match(BARE_RE);
    if (!bare) return null;
    const host = bare[2];
    const tld = host.slice(host.lastIndexOf('.') + 1).toLowerCase();
    if (!/^www\./i.test(host) && !BARE_TLDS.has(tld)) return null;
    const rest = bare[3].replace(TRAILING_PUNCT, '');
    // Whatever follows the host has to look like a path, a query or a fragment.
    // Anything else means the dotted word was never an address.
    if (rest && !/^[/?#]/.test(rest)) return null;
    const text = host + rest;
    return {
      lead: bare[1],
      // The scheme people left off. http would be a downgrade nobody asked for.
      token: { type: 'link', url: `https://${text}`, text },
      tail: bare[3].slice(rest.length),
    };
  }

  /**
   * The Cheermote a word spells out, or null when it spells nothing.
   *
   * Only ever asked of a message that actually spent Bits. Twitch leaves
   * Cheermotes out of the emotes tag — a Cheer arrives as the plain word the
   * viewer typed — so the alternative to reading it back out of the text is
   * the feed showing "Cheer100" where every other chat shows the animation.
   */
  function cheerTokenFor(word) {
    const m = FCM.CHEER_TOKEN.exec(word);
    if (!m) return null;
    // Nothing is guessed: a prefix with no tiers loaded is left as text, which
    // is what the whole message did before this channel's list arrived.
    const tiers = view.cheermotes.get(m[1].toLowerCase());
    if (!tiers || !tiers.length) return null;
    const amount = Number(m[2]);
    if (!Number.isSafeInteger(amount) || amount < 1) return null;
    // Sorted largest first, so the first tier the amount reaches is its own.
    // Below the smallest is still a Cheer — Twitch's ladder starts at 1, but a
    // channel whose list starts higher should not lose the picture over it.
    const tier = tiers.find((t) => amount >= t.minBits) || tiers[tiers.length - 1];
    return {
      type: 'cheer',
      url: tier.url,
      name: word,
      amount: String(amount),
      color: tier.color,
    };
  }

  function expandTextRun(text, platform, cheers) {
    const out = [];
    if (!text) return out;
    let buffer = '';
    const flush = () => { if (buffer) { out.push({ type: 'text', text: buffer }); buffer = ''; } };

    // Split keeping the whitespace so spacing is preserved verbatim.
    String(text).split(/(\s+)/).forEach((word) => {
      if (!word) return;
      if (/^\s+$/.test(word)) { buffer += word; return; }

      // Before the emote lookup, because Twitch has already decided: the
      // message carried Bits, so this word is what they were spent on, even
      // where somebody's emote set happens to hold the same name.
      const cheer = cheers ? cheerTokenFor(word) : null;
      if (cheer) {
        flush();
        out.push(cheer);
        return;
      }

      const emote = lookupEmote(platform, word);
      if (emote) {
        flush();
        out.push({ type: 'emote', url: emote.url, name: word, cls: 'thirdparty-emote', source: emote.source });
        return;
      }

      const mention = mentionTokenFor(word, platform);
      if (mention) {
        flush();
        out.push(mention.token);
        if (mention.tail) buffer += mention.tail;
        return;
      }

      const link = linkTokenFor(word);
      if (link) {
        buffer += link.lead;
        flush();
        out.push(link.token);
        if (link.tail) buffer += link.tail;
        return;
      }

      buffer += word;
    });

    flush();
    return out;
  }

  /**
   * A GIF token, for the picture a Tier 2 or Tier 3 subscriber posted.
   *
   * Only ever built from the `gifs` tag Twitch attached, never from a link
   * somebody typed: a pasted giphy address is a link like any other, and the
   * tag is what says Twitch itself put the picture in the message.
   */
  function gifToken(gif, name) {
    return { type: 'gif', url: gif.url, id: gif.id || '', name: name || '' };
  }

  function tokenizeTwitch(text, emoteMap, gifs) {
    const gifAt = {};
    const loose = [];
    (Array.isArray(gifs) ? gifs : []).forEach((gif) => {
      if (!gif || !FCM.isGifUrl(gif.url)) return;
      if (gif.start >= 0 && gif.end >= gif.start) gifAt[gif.start] = gif;
      else loose.push(gif);
    });
    const hasEmotes = !!(emoteMap && Object.keys(emoteMap).length);
    const hasGifs = !!Object.keys(gifAt).length;
    const tokens = [];
    if (!hasEmotes && !hasGifs) {
      if (text) tokens.push({ type: 'text', text });
    } else {
      // Twitch emote positions are Unicode codepoint indices, so the string has
      // to be walked as codepoints or any emoji in the message shifts every
      // position. GIF positions are counted the same way.
      const chars = [...String(text)];
      let run = '';
      let i = 0;
      while (i < chars.length) {
        const hit = hasEmotes ? emoteMap[i] : null;
        const gif = gifAt[i];
        // `end` must be at or past the cursor. A range that points backwards —
        // malformed, or crafted — would otherwise send the cursor back to where
        // it has already been and spin here forever, allocating a token each
        // time until the tab dies.
        if (gif && gif.end >= i) {
          if (run) { tokens.push({ type: 'text', text: run }); run = ''; }
          tokens.push(gifToken(gif, chars.slice(i, gif.end + 1).join('')));
          i = gif.end + 1;
        } else if (hit && hit.end >= i) {
          if (run) { tokens.push({ type: 'text', text: run }); run = ''; }
          tokens.push({
            type: 'emote',
            url: `https://static-cdn.jtvnw.net/emoticons/v2/${hit.id}/default/dark/2.0`,
            name: chars.slice(i, hit.end + 1).join(''),
            cls: 'twitch-emote',
            source: 'Twitch',
          });
          i = hit.end + 1;
        } else {
          run += chars[i];
          i++;
        }
      }
      if (run) tokens.push({ type: 'text', text: run });
    }
    // A GIF whose positions were unusable still goes in, after the words.
    loose.forEach((gif) => {
      if (tokens.length) tokens.push({ type: 'text', text: ' ' });
      tokens.push(gifToken(gif, ''));
    });
    return tokens;
  }

  function tokenizeKick(text, emotes) {
    const tokens = [];
    const metadata = FCM.normalizeKickEmoteMeta(emotes);
    const byName = new Map(metadata.map((e) => [e.name, e]));

    String(text).split(/(\[emote:\d+:[^\]]+\])/).forEach((part) => {
      if (!part) return;
      const m = part.match(/^\[emote:(\d+):([^\]]+)\]$/);
      if (m) {
        const id = m[1];
        const name = m[2];
        const known = byName.get(name);
        tokens.push({
          type: 'emote',
          url: (known && known.url) || `https://files.kick.com/emotes/${id}/fullsize`,
          name,
          cls: 'kick-emote',
          source: 'Kick',
        });
        return;
      }
      tokens.push({ type: 'text', text: part });
    });

    // History payloads sometimes ship emote metadata separately from the text.
    if (!byName.size) return tokens;
    const expanded = [];
    tokens.forEach((token) => {
      if (token.type !== 'text') { expanded.push(token); return; }
      let buffer = '';
      token.text.split(/(\s+)/).forEach((word) => {
        const hit = byName.get(word);
        if (hit) {
          if (buffer) { expanded.push({ type: 'text', text: buffer }); buffer = ''; }
          expanded.push({ type: 'emote', url: hit.url, name: hit.name, cls: 'kick-emote', source: 'Kick' });
        } else {
          buffer += word;
        }
      });
      if (buffer) expanded.push({ type: 'text', text: buffer });
    });
    return expanded;
  }

  // Splits text tokens so each occurrence of one of the user's names becomes its
  // own token. Word boundaries are checked by hand because names can contain
  // underscores and may be preceded by '@'.
  function highlightMentionTokens(tokens, pattern = view.mentionPattern, unicode = false) {
    if (!pattern) return { tokens, mentioned: false };
    const isWordChar = (ch) => (unicode ? /[\p{L}\p{N}\p{M}_.·-]/u : /[A-Za-z0-9_]/).test(ch);
    let mentioned = false;

    const out = [];
    tokens.forEach((token) => {
      if (token.type !== 'text') { out.push(token); return; }
      const text = token.text;
      let last = 0;
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const start = match.index;
        const end = start + match[0].length;
        const beforeOk = start === 0 || !isWordChar(text[start - 1]) || text[start] === '@';
        const afterOk = end >= text.length || !isWordChar(text[end]);
        if (!beforeOk || !afterOk) {
          continue;
        }
        if (start > last) out.push({ type: 'text', text: text.slice(last, start) });
        out.push({ type: 'mention', text: match[0] });
        mentioned = true;
        last = end;
      }
      if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
    });

    return { tokens: out, mentioned };
  }

  function serializeTokens(tokens, deferImages = false) {
    const sourceAttribute = deferImages ? 'data-fcm-src' : 'src';
    return tokens.map((token) => {
      if (token.type === 'emote') {
        // No `title`: the overlay draws its own preview on hover, and the
        // browser's tooltip appears on the same pause, in the same place, with
        // less in it. Two tooltips for one emote is worse than either alone.
        // `alt` still carries the name, for a screen reader and for the preview
        // to look the emote up by.
        return `<img class="fcm-emote ${token.cls}" ${sourceAttribute}="${FCM.escapeHtml(token.url)}"`
          + ` alt="${FCM.escapeHtml(token.name)}" loading="lazy"${token.cls === 'youtube-emote' ? ' referrerpolicy="no-referrer"' : ''}>`;
      }
      if (token.type === 'gif') {
        // The picture, and behind it a link to the same address so it can be
        // opened full size. The label is what shows when GIFs are switched off
        // in the settings: the row still says a GIF was here, and the link
        // still opens it, so nothing about the message is lost — only the
        // motion. Both are always built and CSS picks, so the setting applies
        // to the rows already on screen.
        //
        // The address has already been checked against GIPHY's hosts; it is
        // escaped here the way every other attribute is.
        return `<a class="fcm-gif" href="${FCM.escapeHtml(token.url)}" target="_blank"`
          + ' rel="noopener noreferrer">'
          + `<img class="fcm-gif-img" ${sourceAttribute}="${FCM.escapeHtml(token.url)}" alt="GIF" loading="lazy">`
          + '<span class="fcm-gif-label">GIF</span></a>';
      }
      if (token.type === 'cheer') {
        // Drawn the way every Twitch chat draws one: the Cheermote with what
        // it cost written beside it, in the colour of the tier it reached.
        // The colour is the point — it is what makes a 10000 Bit Cheer read as
        // bigger than a 100 without anybody counting digits.
        //
        // Through the same per-theme pair a username gets, because Twitch's
        // ladder is chosen for a dark chat and this panel has a light theme:
        // the 1-Bit grey measures 2.8:1 on it, well under the 4.5 everything
        // else here is held to. Only the lightness moves, so the tier is still
        // recognisably its own colour, and the pair means a panel switched to
        // light stays readable without redrawing rows already on screen.
        const style = FCM.authorColorStyle(token.color);
        return '<span class="fcm-cheer">'
          + `<img class="fcm-emote twitch-emote fcm-cheer-emote" ${sourceAttribute}="${FCM.escapeHtml(token.url)}"`
          + ` alt="${FCM.escapeHtml(token.name)}" loading="lazy">`
          + `<span class="fcm-cheer-amount"${style}>${FCM.escapeHtml(token.amount)}</span></span>`;
      }
      if (token.type === 'link') {
        return `<a href="${FCM.escapeHtml(token.url)}" target="_blank" rel="noopener noreferrer"`
          + ` class="fcm-link">${FCM.escapeHtml(token.text)}</a>`;
      }
      if (token.type === 'mention') {
        return `<span class="fcm-mention">${FCM.escapeHtml(token.text)}</span>`;
      }
      if (token.type === 'user') {
        // The same per-theme colour pair a username carries, so a mention stays
        // readable when the panel switches theme under a row already drawn. No
        // colour known yet falls back to the platform's own tint in CSS.
        return `<span class="fcm-mention-user fcm-mention-${token.platform}"`
          + `${FCM.authorColorStyle(token.color)}>${FCM.escapeHtml(token.text)}</span>`;
      }
      return FCM.escapeHtml(token.text);
    }).join('');
  }

  /**
   * Text with its links made clickable and everything else escaped, for the
   * rows that are not chat: status lines, account notices, channel events.
   * A sign-in page or a channel address named in one of those is worth clicking
   * rather than retyping, and emotes are deliberately not expanded here — a
   * status line is not something a viewer typed.
   */
  FCM.renderLinkedText = function (text) {
    // No platform, so the emote lookup finds nothing and only links are split
    // out of the run.
    return serializeTokens(expandTextRun(String(text === null || text === undefined ? '' : text), null));
  };

  FCM.renderMessageBody = function (platform, text, opts = {}, deferImages = false) {
    // YouTube images come only from validated positions in captured text.
    // Never reinterpret ordinary words as another provider's emotes or markup.
    if (platform === 'youtube') {
      const content = text == null ? '' : String(text);
      const tokens = [];
      let end = 0;
      for (const emote of FCM.youtube.sanitizeEmotes(opts.youtubeEmotes, content)) {
        tokens.push(...expandTextRun(content.slice(end, emote.start), 'youtube'),
          { type: 'emote', cls: 'youtube-emote', url: emote.url, name: content.slice(emote.start, emote.end) });
        end = emote.end;
      }
      tokens.push(...expandTextRun(content.slice(end), 'youtube'));
      const result = highlightMentionTokens(tokens, view.youtubeMentionPattern, true);
      return { html: serializeTokens(result.tokens, deferImages), mentioned: result.mentioned };
    }
    let tokens;
    if (platform === 'twitch') tokens = tokenizeTwitch(text, opts.emoteMap, opts.gifs);
    else if (platform === 'kick') tokens = tokenizeKick(text, opts.emotes);
    else tokens = [{ type: 'text', text }];

    // Twitch includes the recipient already shown in the reply header.
    // Resolve native offsets first and keep mention alerts for the hidden prefix.
    let replyMentioned = false;
    if (platform === 'twitch' && opts.reply?.name && tokens[0]?.type === 'text') {
      const first = tokens[0];
      const prefix = /^@(\S+)\s+/.exec(first.text);
      if (prefix && (tokens.length > 1 || prefix[0].length < first.text.length)
          && [opts.reply.name, opts.reply.login].some(name => name && name.toLowerCase() === prefix[1].toLowerCase())) {
        replyMentioned = highlightMentionTokens([{ type: 'text', text: prefix[0] }]).mentioned;
        first.text = first.text.slice(prefix[0].length);
      }
    }

    // Gigantify applies to the last native Twitch emote, including when the
    // same emote appears earlier. Do this before text expands into third-party
    // emotes, so those and ordinary messages never inherit the paid effect.
    if (platform === 'twitch' && opts.gigantifiedEmote === true) {
      const emote = tokens.findLast(token => token.type === 'emote');
      if (emote) {
        emote.cls += ' fcm-emote-gigantified';
        emote.url = FCM.largerEmoteUrl(emote.url);
      }
    }

    // A Cheer is only a Cheer because the message paid for it. Somebody typing
    // "Cheer100" with no Bits behind it spends nothing and Twitch draws it as
    // the words they are — so the Bits count is what unlocks the picture here,
    // rather than the text looking right.
    const cheers = platform === 'twitch' && Number(opts.bits) > 0;

    const expanded = [];
    tokens.forEach((token) => {
      if (token.type === 'text') expanded.push(...expandTextRun(token.text, platform, cheers));
      else expanded.push(token);
    });

    const result = highlightMentionTokens(expanded);
    return { html: serializeTokens(result.tokens, deferImages), mentioned: replyMentioned || result.mentioned };
  };

  // ── Badges ──────────────────────────────────────────────────────────────────

  // Short labels for the roles worth calling out when no badge image is
  // available. Anything not listed here is decoration, not a role, so an
  // unresolved badge is dropped rather than dumped into the row as raw text.
  const ROLE_LABELS = {
    broadcaster: 'HOST', moderator: 'MOD', subscriber: 'SUB', vip: 'VIP',
    founder: 'FOUNDER', staff: 'STAFF', admin: 'ADMIN', global_mod: 'GMOD',
    verified: 'VERIFIED', partner: 'PARTNER', artist: 'ARTIST',
    gifter: 'GIFTER', gifted: 'GIFTED', og: 'OG', event: 'EVENT',
    sub_gifter: 'GIFTER', 'sub-gifter': 'GIFTER', sidekick: 'SIDEKICK',
  };

  function twitchBadgeVersion(setId, version) {
    const channel = view.badges.twitch.channel[setId];
    const global = view.badges.twitch.global[setId];
    const map = (channel && channel[version]) ? channel : global;
    return map ? map[version] : null;
  }

  function renderTwitchBadges(badgesTag, sourceAttribute) {
    if (!badgesTag) return '';
    const rendered = [];
    badgesTag.split(',').forEach((entry) => {
      const slash = entry.indexOf('/');
      if (slash === -1) return;
      const setId = entry.slice(0, slash);
      const version = entry.slice(slash + 1);
      const badge = twitchBadgeVersion(setId, version);
      const img = badge && (badge.image_url_1x || badge.image_url_2x || badge.image_url_4x);
      if (img) {
        const title = (badge && badge.title) || setId;
        rendered.push(`<img class="fcm-badge-img" ${sourceAttribute}="${FCM.escapeHtml(img)}"`
          + ` alt="${FCM.escapeHtml(setId)}" title="${FCM.escapeHtml(title)}">`);
        return;
      }
      // Badge images have not arrived yet (or this set is unknown): fall back to
      // a label, but only for the roles that actually say something.
      const label = ROLE_LABELS[setId];
      if (label) {
        rendered.push(`<span class="fcm-kbadge fcm-kbadge-${FCM.escapeHtml(setId)}">${label}</span>`);
      }
    });
    return rendered.length ? `<span class="fcm-badges">${rendered.join('')}</span>` : '';
  }

  // ── Kick's role badges, drawn ──
  //
  // Kick sends a role badge as a type and a caption and nothing else: its own
  // chat draws the picture from icons built into the site, which is why the
  // feed here spelled them out as MOD, OG, VIP. These are the icons for that
  // job — one per role, in the shape Kick's reads as, coloured by CSS so both
  // themes stay readable. `currentColor` throughout; a cut-out (the tick in
  // the verified circle, the star on the founder shield) is painted in the
  // panel's surface colour by the class rather than in a second fill.
  const KICK_ICON_PATHS = {
    // A sword, hilt at the bottom left.
    moderator: '<path d="M14.6 1.4h-2.3L6 7.7l2.3 2.3 6.3-6.3zM5.1 8.6l-1.8 1.8-1.5-.4-.9.9L2.3 12l-1 1 .7.7 1-1 1.4 1.4.9-.9-.4-1.5 1.8-1.8z"/>',
    // A camera: the host of the room.
    broadcaster: '<path d="M1.5 4.5A1.5 1.5 0 0 1 3 3h6.2a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H3a1.5 1.5 0 0 1-1.5-1.5zm10.2 2.3 2.8-1.6v5.6l-2.8-1.6z"/>',
    // A gem.
    vip: '<path d="M4.2 2h7.6l3 4.1L8 14.2.8 6.1z"/>',
    // A shield with the letters on it. Their font is set in overlay.css rather
    // than as an attribute here: a var() inside an SVG presentation attribute
    // is not something every browser can be relied on to resolve, and the
    // default font it falls back to may not fit the shield.
    og: '<path d="M8 .8 14 3.9v5.6c0 2.8-2.4 5-6 6.2-3.6-1.2-6-3.4-6-6.2V3.9z"/>'
      + '<text class="fcm-kbadge-cut" x="8" y="10.4" text-anchor="middle" font-size="5.6"'
      + ' font-weight="700">OG</text>',
    // A shield with a star cut out of it.
    founder: '<path d="M8 .8 14 3.9v5.6c0 2.8-2.4 5-6 6.2-3.6-1.2-6-3.4-6-6.2V3.9z"/>'
      + '<path class="fcm-kbadge-cut" d="M8 4.1l1.1 2.3 2.5.3-1.8 1.7.5 2.5L8 9.7l-2.3 1.2.5-2.5-1.8-1.7 2.5-.3z"/>',
    // A disc with a tick cut out of it.
    verified: '<circle cx="8" cy="8" r="7"/>'
      + '<path class="fcm-kbadge-cut" d="M4.4 8.3l2.3 2.3 4.9-4.9-1.1-1.1-3.8 3.8-1.2-1.2z"/>',
    // The plain shield.
    staff: '<path d="M8 .8 14 3.9v5.6c0 2.8-2.4 5-6 6.2-3.6-1.2-6-3.4-6-6.2V3.9z"/>',
    // A wrapped box: subs given away.
    sub_gifter: '<path d="M1.5 6.3h13v2.4h-13zm1 3.4h5V15h-5zm6 0h5V15h-5zM1.5 3.6h13v2.3h-13z"/>'
      + '<path class="fcm-kbadge-cut" d="M8 1.3c.6.9.9 1.7.9 2.6H7.1c0-.9.3-1.7.9-2.6z"/>',
    // A star: a subscriber of a channel that has not made badges of its own.
    subscriber: '<path d="M8 1.1l2.1 4.4 4.8.6-3.5 3.3 1 4.8L8 11.8l-4.4 2.4 1-4.8L1.1 6.1l4.8-.6z"/>',
    // A bolt.
    sidekick: '<path d="M9.6.8 3 9.2h4.2L6.4 15.2 13 6.8H8.8z"/>',
  };
  // The one badge Kick tiers by a number: how many subs the gifter has given.
  // The steps are Kick's own, and each is a colour of its own in CSS.
  const GIFTER_TIERS = [200, 100, 50, 25, 1];

  function gifterTier(count) {
    const n = Number(count) || 0;
    return GIFTER_TIERS.find((step) => n >= step) || 1;
  }

  /**
   * The picture for a Kick role badge, or '' for a type there is no icon
   * for — which falls back to the label, as before.
   */
  function kickBadgeIcon(type, badge, title) {
    const paths = KICK_ICON_PATHS[type];
    if (!paths) return '';
    const tier = type === 'sub_gifter' ? ` data-tier="${gifterTier(badge.count)}"` : '';
    return `<svg class="fcm-kbadge-icon fcm-kbadge-icon-${FCM.escapeHtml(type)}"${tier}`
      + ` viewBox="0 0 16 16" role="img" aria-label="${FCM.escapeHtml(title)}">`
      + `<title>${FCM.escapeHtml(title)}</title>${paths}</svg>`;
  }

  /**
   * The channel's own badge for a subscriber of this many months, or '' when
   * the channel has none — or none yet, the list arriving a beat after the
   * join.
   */
  function kickSubscriberBadgeUrl(months) {
    const n = Number(months);
    if (!Number.isFinite(n)) return '';
    const hit = view.badges.kick.subscriber.find((b) => n >= b.months);
    return hit ? hit.url : '';
  }

  function kickBadgeImageUrl(badge) {
    if (!badge || typeof badge !== 'object') return '';
    const direct = badge.image_url || badge.image || badge.icon || badge.badge_image || badge.badge_url;
    if (typeof direct === 'string' && direct) return direct;
    return (badge.image && badge.image.url)
      || (badge.icon && badge.icon.url)
      || (badge.badge && (badge.badge.image_url || (badge.badge.image && badge.badge.image.url)))
      || (badge.asset && badge.asset.url)
      || (badge.urls && (badge.urls.small || badge.urls.medium || badge.urls.large))
      || '';
  }

  /**
   * Kick's badges, as pictures where there is one to draw.
   *
   * In order of preference: the picture Kick sent with the badge; for a
   * subscriber, the channel's own badge for their months; the icon for the
   * role; and, for a type none of those cover, the short label — which is
   * what every badge used to be.
   *
   * The caption Kick sent is the tooltip, because it says more than the type
   * does: "Subscriber" for a type, but Kick's caption for a gifter says how
   * many. A subscriber's months are added, the way Kick's own tooltip has it.
   */
  function renderKickBadges(badges, sourceAttribute) {
    if (!Array.isArray(badges) || !badges.length) return '';
    const rendered = badges.map((badge) => {
      if (!badge || typeof badge !== 'object') return '';
      const type = String(badge.type || '').toLowerCase();
      const label = ROLE_LABELS[type]
        || (type ? type.replace(/[_-]+/g, ' ').toUpperCase() : 'BADGE');
      const months = type === 'subscriber' ? Number(badge.count) : NaN;
      // Kick always captions a badge; the type spelled out covers one that
      // arrives without.
      const caption = String(badge.text || '').trim() || type.split(/[_-]+/)
        .map((w) => (w.length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(' ');
      const title = Number.isFinite(months) && months > 0
        ? `${caption} (${months} month${months === 1 ? '' : 's'})` : caption;
      const imageUrl = kickBadgeImageUrl(badge)
        || (type === 'subscriber' ? kickSubscriberBadgeUrl(months) : '');
      if (imageUrl) {
        return `<img class="fcm-badge-img" ${sourceAttribute}="${FCM.escapeHtml(imageUrl)}"`
          + ` alt="${FCM.escapeHtml(label)}" title="${FCM.escapeHtml(title)}">`;
      }
      const icon = kickBadgeIcon(type, badge, title);
      if (icon) return icon;
      const cls = type ? `fcm-kbadge-${FCM.escapeHtml(type)}` : 'fcm-kbadge-default';
      return `<span class="fcm-kbadge ${cls}" title="${FCM.escapeHtml(title)}">${FCM.escapeHtml(label)}</span>`;
    }).filter(Boolean);
    return rendered.length ? `<span class="fcm-badges">${rendered.join('')}</span>` : '';
  }

  FCM.renderBadges = function (platform, badgesRaw, deferImages = false) {
    const sourceAttribute = deferImages ? 'data-fcm-src' : 'src';
    if (platform === 'youtube') {
      const badges = FCM.youtube.sanitizeBadges(badgesRaw);
      return badges.length ? '<span class="fcm-badges">' + badges.map(badge =>
        `<img class="fcm-badge-img youtube-badge" ${sourceAttribute}="${FCM.escapeHtml(badge.url)}"`
        + ` alt="" role="img" aria-label="${FCM.escapeHtml(badge.label)}" title="${FCM.escapeHtml(badge.label)}" referrerpolicy="no-referrer">`).join('') + '</span>' : '';
    }
    if (platform === 'twitch') return renderTwitchBadges(String(badgesRaw || ''), sourceAttribute);
    return renderKickBadges(Array.isArray(badgesRaw) ? badgesRaw : [], sourceAttribute);
  };

  // ── Row builders ────────────────────────────────────────────────────────────

  /**
   * The line above a reply saying what it is answering.
   *
   * Both platforms send the original's text along with the reply, which is what
   * makes this worth drawing: the message being answered is usually long gone
   * from the feed by the time the answer arrives, and a bare "@someone" leaves
   * the reader scrolling for something that is no longer there.
   *
   * Rendered through the message pipeline so an emote quoted back is an emote,
   * and trimmed to one line by CSS rather than by cutting the text, so nothing
   * is lost from the title.
   */
  function replyContextHtml(platform, reply, deferImages) {
    if (!reply || !reply.name) return '';
    const name = FCM.escapeHtml(`@${reply.name}`);
    const quoted = reply.text
      ? FCM.renderMessageBody(platform, reply.text, {}, deferImages).html
      : '<span class="fcm-replyto-gone">message unavailable</span>';
    return '<span class="fcm-replyto" aria-label="Replying to">'
      + '<span class="fcm-replyto-icon" aria-hidden="true">&#8617;</span>'
      + `<span class="fcm-replyto-name fcm-mention-${platform}"`
      + `${FCM.authorColorStyle(FCM.chatterColor(platform, reply.name))}>${name}</span>`
      + `<span class="fcm-replyto-text">${quoted}</span></span>`;
  }

  // m:ss, the way a clip's length is written under it everywhere else.
  function clipLength(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    if (!total) return '';
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  /**
   * A card for a clip somebody linked: the thumbnail, the title, and whose
   * channel it came from, the whole thing a link to the clip.
   *
   * Built as an element rather than into the row's HTML because it arrives
   * later than the row does — the worker has to ask the platform — and is
   * hung under the message once it has. Only ever an https address in either
   * attribute: the worker has already held the thumbnail to the platforms' own
   * hosts, and the link is the clip's canonical page.
   *
   * @returns {HTMLElement|null} null for anything that is not a clip worth a
   *   card, so the row simply keeps its link
   */
  FCM.buildClipCardEl = function (clip, deferImages = false) {
    if (!clip || typeof clip !== 'object') return null;
    if (!/^https:\/\//i.test(String(clip.url || ''))) return null;
    const platform = clip.platform === 'kick' ? 'kick' : 'twitch';
    const el = document.createElement('a');
    el.className = `fcm-clip fcm-clip-${platform}`;
    el.href = String(clip.url);
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    const sourceAttribute = deferImages ? 'data-fcm-src' : 'src';
    const thumb = /^https:\/\//i.test(String(clip.thumbnail || ''))
      ? `<img class="fcm-clip-thumb" ${sourceAttribute}="${FCM.escapeHtml(clip.thumbnail)}" alt="" loading="lazy">`
      : '<span class="fcm-clip-thumb fcm-clip-thumb-none" aria-hidden="true">&#9654;</span>';
    const bits = [
      platform === 'kick' ? 'Kick clip' : 'Twitch clip',
      String(clip.channel || '').trim(),
      clipLength(clip.duration),
    ].filter(Boolean);
    el.innerHTML = `${thumb}<span class="fcm-clip-meta">`
      + `<span class="fcm-clip-title">${FCM.escapeHtml(String(clip.title || '').trim() || 'Clip')}</span>`
      + `<span class="fcm-clip-sub">${FCM.escapeHtml(bits.join(' \u00b7 '))}</span></span>`;
    return el;
  };

  // Build these once from fixed paths. Source logos stay visible even when
  // author badges are hidden or the feed is deferring image downloads.
  function platformLogo(name, size, paths) {
    return `<svg class="fcm-platform-logo" viewBox="0 0 ${size} ${size}" role="img" aria-label="${name}">`
      + `<title>${name}</title>${paths}</svg>`;
  }

  const PLATFORM_LOGOS = new Map([
    ['twitch', platformLogo('Twitch', 24,
      '<path d="M6 0H23V12L15 20H11L7 24V20H1V5Z"/>'
      + '<path fill="#fff" fill-rule="evenodd" d="M6 2H21V11L17 15H13L9 19V15H6ZM11 5V11H13V5ZM16 5V11H18V5Z"/>')],
    ['kick', platformLogo('Kick', 20,
      '<path d="M2 1H8V5H10V3H12V1H18V7H16V9H14V11H16V13H18V19H12V17H10V15H8V19H2Z"/>')],
    ['youtube', platformLogo('YouTube', 24,
      '<path d="M12 3.5C9 3.5 5 3.6 3 4Q.9 4.4 .5 6.5C0 9 0 15 .5 17.5Q.9 19.6 3 20C7 20.7 17 20.7 21 20Q23.1 19.6 23.5 17.5C24 15 24 9 23.5 6.5Q23.1 4.4 21 4C19 3.6 15 3.5 12 3.5Z"/>'
      + '<path fill="#fff" d="M9.6 8.4V15.6L16 12Z"/>')],
  ]);

  FCM.buildMessageEl = function (msg, activeFilter, deferImages = false) {
    const platform = msg.platform;
    const el = document.createElement('div');
    // Focusing a row reveals its lazy Reply/Copy controls without a pointer.
    el.tabIndex = 0;
    const classes = ['fcm-msg'];
    if (activeFilter && !activeFilter.has(platform)) classes.push('fcm-hide');

    const body = FCM.renderMessageBody(platform, msg.text, msg, deferImages);
    const authorLower = String(msg.author || '').toLowerCase();
    const isSelf = view.selfNames.includes(authorLower) || (platform === 'youtube' && authorLower.replace(/^@+/, '') === view.youtubeSelfName);
    const highlighted = body.mentioned && !isSelf;
    if (highlighted) classes.push('fcm-mentioned');
    // `/me`: the platform's own chats drop the colon and paint the whole line
    // in the sender's colour, which is the only thing that tells an action
    // apart from an ordinary message once the wrapper has been taken off.
    if (msg.action) classes.push('fcm-action');
    // Only ever set from the platform's own flag. There is no guessing here on
    // purpose: "we have not seen them since the panel opened" is a different
    // claim from "they have never spoken in this channel", and it is the second
    // one this row makes.
    if (msg.firstMessage) classes.push('fcm-first');
    // A row carrying a GIF, so it can be found — a moderator deciding what to
    // do about GIFs in their chat is looking for exactly these rows.
    if (Array.isArray(msg.gifs) && msg.gifs.length) classes.push('fcm-has-gif');

    el.className = classes.join(' ');
    el.dataset.platform = platform;
    if (msg.messageId) el.dataset.msgId = String(msg.messageId);
    // Kept so a moderation action can name the sender directly instead of
    // resolving their id from the username all over again.
    if (msg.userId) el.dataset.userId = String(msg.userId);
    el.dataset.user = authorLower;
    // Kept apart from the display name above: the platform names one of them
    // when it deletes somebody's messages, and it is not always this one.
    if (msg.login) el.dataset.login = String(msg.login).toLowerCase();
    FCM.rememberChatter(platform, msg.author, msg.color);

    // The per-badge labels already say MOD/SUB/VIP, so the summary chip is only
    // rendered when nothing else identified the role — otherwise every Kick row
    // reads "SUBSUBname".
    const badgeHtml = FCM.renderBadges(platform, platform === 'youtube' ? msg.youtubeBadges : msg.badgesRaw, deferImages);
    const chip = (platform !== 'youtube' && !badgeHtml && msg.badgeClass)
      ? `<span class="fcm-chip fcm-chip-${msg.badgeClass}">${msg.badgeClass.toUpperCase()}</span>`
      : '';
    // Timestamps and badges are always built and hidden with CSS rather than
    // skipped here, so turning either off applies to the whole feed at once
    // instead of only to messages that arrive afterwards.
    const time = `<span class="fcm-time">${FCM.ftime(msg.timestamp || null)}</span>`;
    // Twitch hands out per-user name colours; Kick does the same via identity.
    // Both let people pick one, and plenty pick a dark blue that lands at 2:1 on
    // a dark feed. The hue is theirs to choose, so it is kept and only the
    // lightness is moved until the name is readable — and because the panel can
    // switch between light and dark under an already-rendered row, a value for
    // each theme is emitted and CSS picks.
    const colorAttr = FCM.authorColorStyle(msg.color, highlighted);

    const firstTag = msg.firstMessage
      ? '<span class="fcm-first-tag" title="Their first ever message in this channel">'
        + 'FIRST MESSAGE</span>'
      : '';

    const youtubeEvent = platform === 'youtube' && FCM.youtube.sanitizeEvent(msg.youtubeEvent);
    let eventHtml = '';
    if (youtubeEvent) {
      el.classList.add('fcm-youtube-event');
      if (!youtubeEvent.header && msg.text === FCM.youtube.EVENT_LABELS[youtubeEvent.kind]) body.html = '';
      eventHtml = `<span class="fcm-youtube-event-label">${FCM.youtube.EVENT_LABELS[youtubeEvent.kind]}`
        + `${youtubeEvent.amount ? ' · ' + FCM.escapeHtml(youtubeEvent.amount) : ''}</span>`;
      if (youtubeEvent.header && youtubeEvent.header !== msg.text) eventHtml += `<span class="fcm-youtube-event-header">${FCM.escapeHtml(youtubeEvent.header)}</span>`;
    }

    const highlightTag = highlighted ? '<span class="fcm-highlight-tag">HIGHLIGHTED</span>' : '';
    el.innerHTML = highlightTag + replyContextHtml(platform, msg.reply, deferImages)
      + (PLATFORM_LOGOS.get(platform) || '')
      + time
      + firstTag
      + `<span class="fcm-author fcm-author-${platform}"${colorAttr}`
      + ` data-name="${FCM.escapeHtml(msg.author)}" data-platform="${platform}"`
      + ` title="${platform === 'youtube' ? 'click to reply on YouTube with an @mention' : `${FCM.escapeHtml(msg.author)} — click for reply and more`}">`
      + `${badgeHtml}${chip}${FCM.escapeHtml(msg.author)}</span>`
      + (msg.action ? '' : '<span class="fcm-colon">:</span>')
      + eventHtml
      + `<span class="fcm-body"${msg.action ? colorAttr : ''}>${body.html}</span>`;

    if (platform === 'youtube') el.addEventListener('error', event => {
      const img = event.target;
      if (img.classList.contains('youtube-emote')) img.replaceWith(document.createTextNode(img.alt));
      else if (img.classList.contains('youtube-badge')) {
        const group = img.parentElement;
        img.remove();
        if (!group.childElementCount) group.remove();
      }
    }, true);


    return el;
  };

  // System and event rows are built the same way the desktop app builds them:
  // time, a SYSTEM/EVENT tag, a labelled chip naming the source, then the body.
  // Keeping the tag matters — it is what stops a status line from reading like
  // something a viewer typed.
  FCM.buildSysEl = function (text) {
    const sys = FCM.formatSystemMessage(text);
    const el = document.createElement('div');
    el.className = `fcm-sys${sys.type === 'error' ? ' fcm-sys-error' : ''}`;
    el.innerHTML = `<span class="fcm-sys-time">${FCM.ftime()}</span>`
      + '<span class="fcm-sys-tag">SYSTEM</span>'
      + `<span class="fcm-sys-label fcm-sys-${FCM.escapeHtml(sys.type)}">${FCM.escapeHtml(sys.label)}</span>`
      + `<span class="fcm-sys-body">${FCM.renderLinkedText(sys.message)}</span>`;
    return el;
  };

  /**
   * An event row: a sub, a raid, a gift, a redemption.
   *
   * Two halves, and they are not rendered the same way. The summary is ours and
   * goes through `renderLinkedText`, which draws no emotes — a display name
   * that happens to spell an emote name is a name, not a picture. Anything the
   * viewer actually typed alongside it — the message under a resub, the text of
   * an announcement — is theirs, and goes through the same pipeline a chat
   * message does, so the emotes in it are emotes.
   *
   * @param {object} [meta] { body, emoteMap, emotes } — the viewer's own half
   *   of the event and whatever the platform said about the emotes in it
   */
  FCM.buildEventEl = function (platform, text, activeFilter, meta, deferImages = false) {
    const el = document.createElement('div');
    el.className = `fcm-sys fcm-sys-event${activeFilter && !activeFilter.has(platform) ? ' fcm-hide' : ''}`;
    el.dataset.platform = platform;
    const said = meta && meta.body
      ? ` <span class="fcm-sys-said">${FCM.renderMessageBody(platform, meta.body, meta, deferImages).html}</span>`
      : '';
    el.innerHTML = `<span class="fcm-sys-time">${FCM.ftime()}</span>`
      + '<span class="fcm-sys-tag">EVENT</span>'
      + `<span class="fcm-sys-label fcm-sys-${platform}">${FCM.escapeHtml(FCM.PLATFORM_META[platform].name)}</span>`
      + `<span class="fcm-sys-body">${FCM.renderLinkedText(text)}${said}</span>`;
    return el;
  };
})(self.FCM);
