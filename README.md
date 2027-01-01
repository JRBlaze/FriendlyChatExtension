# Friendly Chat Extension

A Chrome and Firefox extension that merges **Twitch, Kick, and optional YouTube
live chat** into one feed on the Twitch or Kick stream page you are watching.
Read across platforms and choose where to send each message without switching chats.

Open a Twitch channel and the merged chat overlay appears over Twitch's own chat. If that
streamer is also live on Kick, the overlay says so and offers to add the Kick chat to the same
feed. Open a Kick channel and it works the other way round. You can also add
YouTube live chat to either page, using a suggested channel or a video/channel URL.
The overlay stays off non-channel pages, including Twitch Stories (`/<channel>/stories/...`) and Kick's
Drops, inventory and Collectibles pages.
On Kick it activates on public channel pages at `kick.com` and `www.kick.com`,
plus the live-chat page `dashboard.kick.com/stream`. Other creator dashboard
pages and service subdomains do not show the overlay. Moving between the live
dashboard and other dashboard pages shows or removes it automatically.

![Platform](https://img.shields.io/badge/Chrome-MV3-blue)
![Firefox](https://img.shields.io/badge/Firefox-140%2B-orange)
[![Version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FJRBlaze%2FFriendlyChatExtension%2Fmain%2Fmanifest.json&query=%24.version&label=version&color=green)](../../releases/latest)

## New in 1.23.21

- Find unlocked emotes under their channels. Twitch has six dedicated event collections. Kick shows Collectibles before other channels and emoji under Emotes. Use **Jump to channel or category** to reach any available group.

## New in 1.23.20

- **Twitch chat controls.** Open Chat Identity, Cheer and the emote and GIF picker from the message box. Bits, Power-ups & Rewards, available Drops, Chat Settings and Chat are below it.
- **Kick chat controls.** Use the identity shield and smiley in the message box. Channel Points, KICKs and Chat Settings are below it. The KICKs balance stays visible at zero and opens Send KICKs when Kick offers it.
- **Browse without searching.** Favorites and the current channel come first. Use Jump to channel or category to go directly to a channel, collection or emote provider.
- **Third-party emotes.** 7TV, BetterTTV and FrankerFaceZ have their own sections on both sites when enabled. Both sites load global sets and 7TV channel sets. Twitch also loads BetterTTV and FrankerFaceZ channel sets.
- **More reliable account lists.** Twitch follows all pages of account emotes. Kick checks a second catalog when other channels are missing and checks enabled entries in its native picker. Channel restrictions still apply.
- **Stable browsing.** Incoming messages leave the picker, search and scroll position in place. Clearing search or reopening restores the full list. The recent emotes bar stays in place.
- **Matching names in linked chats.** The current site’s usable emote takes priority in the picker and draft. Locked or expired entries and images seen only in chat no longer override usable codes or redirect messages.

## New in 1.23.19

- Chat messages now show the Twitch logo, Kick's green K or the YouTube play button
  in place of coloured dots. Hover over a logo to see the platform name.

## New in 1.23.18

- A Twitch-only or Kick-only emote sends the entire message only to that chat.
  If the required chat is unavailable or unselected, or the emotes require
  different chats, the composer explains why and keeps your draft.

## New in 1.23.17

- Twitch replies no longer repeat the recipient at the start of the message when
  the reply header already shows their name. Mention alerts and emotes still work.

## New in 1.23.16

- **Floating message controls:** hover to see icon shortcuts for Copy, Reply,
  Delete, Timeout, Ban and eligible Twitch pins without moving chat rows.
- **Multiline editing and history:** arrow keys move through wrapped text. Recall
  older messages from the first line and restore your draft and caret with Down.
- **Reduced chat resource usage:** skip unchanged image scans, defer hidden media
  and release temporary controls and gesture listeners.

## New in 1.23.15

- **Multistream-only overlay:** show Friendly Chat when a streamer is live on
  at least two of Twitch, Kick and YouTube. Enable it in All settings under Overlay.
- **Copied emotes:** adjacent Twitch and Kick emotes remain separate when pasted
  into the composer.

## New in 1.23.14

- **Reply and Copy without hovering:** Tab to a message, then Tab to its actions
  and press Enter or Space. On touchscreens, tap the message body to reveal the
  same controls, with larger touch targets. Links and buttons keep their normal
  behavior; reply destinations and message sending rules are unchanged.
- **Current in-extension release notes:** the update page includes versions
  1.23.12–1.23.14. Every release must include a nonempty latest notes section
  matching the manifest version; the automated test gate rejects missing notes.

## New in 1.23.13

- Hover a message to Reply or Copy its body without opening the username menu.
  These shortcuts work for viewers as well as moderators; replying keeps the
  existing platform-specific reply and send rules.
- Twitch and Kick restrictions appear above the composer: followers only,
  subscribers only, emotes only, slow mode, and Twitch unique-message mode.
  Partial updates preserve other restrictions; leaving a channel clears them.
- Pasting or expanding text replaces the selected range, preserving surrounding
  text and emote names. This fixes the duplicate shortcut suffix when a text
  expander selects the shortcut before pasting its expansion.
- On Twitch pages, native English shoutout notices with Twitch channel links
  are mirrored into the event feed. Show events controls these notices. This
  reads the native chat already in the tab; Twitch shoutouts on Kick-hosted
  overlays are not supplied by IRC. Live Twitch markup and OS TextExpander
  integration still need verification; isolated regression tests use fixtures.

## New in 1.23.12

- Keep the chat overlay off Kick Collectibles and Twitch Stories. Returning to a
  live channel restores the overlay.

## New in 1.23.11

- **Quieter system messages:** routine connections, reconnects, emote/cache
  loading and history counts stay out of chat. Personal notices, subscriptions,
  streaks, drops, platform events and actionable errors remain.
- **Brighter dark-mode notices:** clearer backgrounds, text and source labels.
- **Clearer Share controls:** slightly larger buttons, a solid purple Share
  action and a visible keyboard focus ring.

## New in 1.23.10

- **Less work alongside Kick video:** share native-control reads, batch resize
  placement and avoid repositioning the overlay when Kick's message list scrolls.
- **Native chat stays visible:** remove the Hide the site's own chat setting;
  older saved values are ignored without resetting other preferences.
- **Browser spellchecking:** enable spelling marks and right-click suggestions in
  the message box, including pop-outs, using your browser's language settings.

## New in 1.23.9

- **Kick reconnect loop fixed:** when Kick retires its chat connection details,
  Friendly Chat retrieves the current compatible connection automatically.
  History, emotes and existing chat controls continue to work.

## New in 1.23.8

- **Chat recovers after outages:** Twitch, Kick and YouTube pause for five minutes
  after their retry limit, then try again automatically. Manual reconnect still
  retries immediately, and leaving a chat cancels its pending retries.
- **Kick connection health:** more frequent heartbeats and a response deadline
  detect silent connections and restart them.
- **YouTube retry recovery:** stable reading resets its retry counter; reconnects
  recheck access and never replay an uncertain message.

## New in 1.23.7

- **One Share reminder per action:** Twitch stream/watch streaks, resubs and other
  Share prompts stay deduplicated when their text changes, their controls redraw,
  or chat reconnects. New milestones still appear, and existing reminders follow
  Twitch's current Share button.

## New in 1.23.6

- **Current emote access:** fresh Twitch/Kick availability updates remove expired
  native emotes from favorites, recent emotes and the picker, while preserving
  saved names and chat rendering.
- **First-time quick start:** a welcome guide, optional Twitch/Kick connection
  buttons and YouTube access, then All Settings or Skip and finish.
- **Clearer highlights:** your connected username and custom highlight words
  stand out with a tinted message row, red edges and a highlighted label.
- **Optional mention sound:** an off-by-default, short soft chime with Preview
  and a five-second shared cooldown; initial history and hidden rows stay silent.
- **Twitch moderator pins:** pin for five minutes or until stream ends, and
  unpin a selected message. Kick pinning stays in its native controls.
- **More room for chat:** slimmer header, platform/YouTube rows and footer with
  full channel names, discovery notices, replies and destinations retained.

## New in 1.23.5

- **Paid message isolation:** Cheers and their messages go only to Twitch;
  Kicks stay in Kick's native gift controls. Paid events remain in the merged feed.
- **Identifiable pop-outs:** ordinary chat windows show a temporary local address
  containing the source site and Friendly Chat channel label instead of `about:blank`.

## New in 1.23.4

- **Compact chat controls:** collapse Platforms and Send to independently, with
  found-channel notices and active send destinations still visible.
- **Remembered layout:** both sections start expanded; your choices are saved
  across visits and browser restarts, synced with preferences and included in backups.
- **Update notes:** a local release-notes page opens once after a version update,
  with highlights from 1.23.0 through 1.23.4. Reopen it from the popup or Settings.

## New in 1.23.3

- **Chat resource usage:** suspend offscreen feed images while retaining scrollback,
  and avoid unnecessary native-chat layout reads and recent-emote redraws.
- **YouTube send choices:** remember explicit on/off choices on this device per
  Twitch/Kick host channel, including after reloads and source/account changes.
- **Twitch live notifications:** leave the full popup and its buttons accessible,
  including stacked notifications inside Twitch's toast manager.

## New in 1.23.2

- **Recent emote bar:** shows up to eight newest Twitch/Kick emotes combined,
  reducing to as few as one in narrow windows without wrapping or horizontal scrolling.

## New in 1.23.1

- **Recent emote bar:** quickly reuse sent Twitch/Kick emotes, remembered separately
  on this device, with an option to hide the bar.
- **YouTube messaging:** sending selects automatically when its signed-in composer
  is ready; click a name or use @autocomplete for a YouTube-only mention reply.
- **Richer YouTube chat:** received emotes, available badge images without text
  replacements, links, mention highlights, paid messages and membership notices.
- **More chat tools:** YouTube feed visibility and author menus, plus **Copy message**
  on all three platforms for pasting a message elsewhere without its author header.

## New in 1.23.0

- **YouTube in the merged feed:** add a live-video or channel URL, choose a live
  suggestion, or save a channel link for automatic loading when that creator is live.
- **Optional YouTube sending:** sign into YouTube in the same browser, check the
  displayed account; its red send target turns on automatically when ready and can be toggled off.
- **Easier setup:** new and existing users receive an introduction with an optional
  YouTube access button. Firefox can enable embedded sign-in without disabling tracking protection.
- **Message recall:** use Up/Down to recall recently sent messages, edit them, and send again.
- **Browser and layout fixes:** Firefox Backspace/Delete, Twitch Gigantify emotes,
  visible Twitch/Kick notifications, and no unwanted overlay on Kick's non-chat pages.

### Platform support

| Feature | Twitch | Kick | YouTube |
| --- | --- | --- | --- |
| Merged reading | Yes | Yes | Optional, after allowing site access |
| Where the overlay appears | Twitch channel pages | Kick channel pages and dashboard `/stream` | Inside the overlay on Twitch/Kick; no overlay on YouTube pages |
| Sending | Connected account or the current site's native composer | Connected account or the current site's native composer | Signed-in embedded native composer; selected automatically when ready |
| Saved channel links | Twitch/Kick pairing | Twitch/Kick pairing | Link a YouTube channel to either or both manually paired hosts |
| Reply and moderation tools | With the required account/standing | With the required account/standing | Mention replies; no moderation |
| Rich emotes and badges | Native and supported third-party sets | Native and supported third-party sets | Captured native emotes, available badge images, and supported sticker images |

YouTube support uses its embedded live chat, so browser cookie restrictions and
YouTube page changes can affect availability. It needs no YouTube Data API key
and no server you operate. See [setup and limitations below](#add-youtube-chat)
and the [privacy policy](PRIVACY.md).

![Friendly Chat merging Twitch, Kick and YouTube messages](store-screenshots/2026-09-27/01-three-platform-chat.png)

Actual extension UI with sample chat and accounts. [More screenshots](store-screenshots/2026-09-27/README.md)
show YouTube sending, saved links, Kick, and access setup.

## First-time setup

A new installation opens a **Quick start** guide once:

1. **Welcome:** learn how Friendly Chat merges Twitch and Kick chat on stream
   pages, how to add the other chat, and how to choose where to send.
2. **Accounts:** use **Connect Twitch** and **Connect Kick** to sign in and approve
   the extension's existing account connections. The guide shows connected names.
   Use **Allow YouTube access** on the same step to approve the optional browser
   permission for YouTube chat. All three choices are optional; choose **Continue**
   to set them up later.
3. **Settings:** choose **Open All Settings** to customize Friendly Chat, or
   **Skip and finish** to start with the defaults. Both choices complete the guide.

Open a Twitch or Kick channel when finished. Refresh stream tabs that were open
before installation. Account connections do not change the account signed into
Twitch or Kick's website, and setup does not send a chat message. Existing accounts
are preserved; cancelled or failed sign-ins can be retried or skipped.

The guide does not repeat on extension reloads, browser restarts or ordinary
updates. Reopen it from **Quick start** in the toolbar popup or **Getting started**
in All Settings. Optional YouTube access remains available in the popup and
All Settings; no site-access prompt opens automatically during the guide.

## Compact chat controls

The header and footer use tighter spacing and flatter buttons, leaving more room
for chat on laptops and narrow panels. Expanded **Platforms** and **Send to**
share a row with their controls where space allows. YouTube visibility and its
setup disclosure share one row too. Long channel names still wrap, and discovery
notices keep their own space. Button targets remain usable without reducing the
chat font size; replies, recent emotes, balances and send status stay available.

Click **Platforms** above the feed to collapse or expand the Twitch, Kick and
YouTube selectors and setup prompts. The compact header still shows a notice
when another Twitch/Kick channel is found but not added, or an unadded live
YouTube suggestion is available. Expand it to review and add the chat.

Click **Send to** above the message box to hide or show its destination buttons.
The collapsed header lists the currently selected available destinations,
including the destination of a reply. Collapsing either section keeps chat
connections, feed filters, drafts and send choices intact. Both sections start
expanded by default. Your independent expand/collapse choices are saved in your
settings, so later channel visits and browser restarts restore your layout.
Opening YouTube links from Settings also expands Platforms.

After each version update, a local **Release notes** page opens once in a
background tab. It describes changes from 1.23.0 onward and is also linked from
the popup and Settings. Reloading the same version or restarting the browser
does not open it again. It works offline and requests no extra permissions.

## Copy a chat message

Hover over a Twitch, Kick or YouTube message to see **Copy** (two overlapping
squares) and **Reply** (a curved arrow) along its upper-right edge. The icons
float over the row so the text stays in place. Hover over an icon for its
description. You can also Tab to a message and then its buttons, or tap the
message body and then tap the action you want.

Right-clicking a message still offers **Copy message**. Paste the copied text
into another chat or app with your usual Paste command
(Ctrl+V on Windows). This is useful for carrying a raid message to the next channel.

Only the message body is copied: the author's name, timestamp, badges and reply
header are left out. Existing spaces, line breaks, links and mentions are
preserved. Copy adds a space when a rendered Twitch or Kick emote touches text
or another emote, so the composer can recognize each available emote when you
paste. Copying leaves your draft alone and does not send or automatically paste
anything. Empty or deleted messages cannot be copied through this action.
A confirmation appears after a
successful copy; if the browser blocks it, select the text and copy it manually.

## Highlighted messages

Messages mentioning you or a word in **Highlight these names** stand out with a
red-tinted row, red edges, a **HIGHLIGHTED** label, and a stronger highlight on the
matching text. This works across Twitch, Kick and YouTube, in dark and light
themes. It stays visible when you hover a message; chat tools and copying still
work normally.

Connected Twitch/Kick usernames are included automatically while this overlay
is open. The displayed YouTube sending name is also included for YouTube rows.
For another name or a keyword, add a comma-separated entry under **Highlight
these names** in All Settings or the stream panel's Settings. Matching remains
case-insensitive and respects word boundaries; links and emote names do not
create false highlights. Your own posts keep their existing full-row exemption.

Account names are held only in the current page's memory and removed when
accounts disconnect/change or you leave the channel. They do not rewrite your
saved highlight list. A new account/list applies when subsequent messages or
history are rendered; it does not rescan older rows already on screen.

## Optional mention sound

Turn on **Mention and highlight sound** in All Settings or the stream panel's
Settings to hear a short, soft chime when a new message matches your username
or highlight words. It starts **off**. **Preview sound** lets you try it without
enabling alerts. The chime uses two quiet sine notes, lasts about a quarter of
a second, and plays at most once every five seconds across open chat tabs.

Only accepted live highlighted rows can alert. Your own posts follow the visual
highlight exemption; duplicates, hidden platform messages and initial history
stay silent, including YouTube's initial captured chat. No delayed alert queue
plays when you return. After reloading or moving chat to a new pop-out window,
click that chat page once to enable browser audio. Turning the option off stops
its audio resources. Browser/device mute settings still apply.

The preference syncs and is included in normal settings backups. Sound is
synthesized on your device; there is no downloaded audio, new permission or
background audio service. Existing chat sending and account connections are
unchanged.

## Add YouTube chat

YouTube is an optional source in the merged feed on Twitch and Kick. Sending through
YouTube's own chat box turns on automatically when its signed-in composer is ready,
unless you previously turned that target off for this Twitch/Kick host channel.
New installations open the quick-start guide; Step 2 includes **Allow YouTube
access**. Access can also be enabled from All Settings or the toolbar popup. Existing users who have not received the
YouTube introduction get that introduction once in a background tab on update.
Click **Allow YouTube access** and approve your browser's request, or choose
**Not now** to keep using Twitch and Kick without YouTube.

The toolbar popup and extension settings also highlight **New in 1.23.0: YouTube
chat**, with an access button and a setup link. Already allowed access is shown
without asking again. This works in Chrome and Firefox; the introduction is not
reopened on ordinary browser starts, extension reloads or later updates.

You can also open **YouTube** on a stream page to start setup. After
allowing access, return to an already open stream and choose **Check YouTube** or
refresh the page. Granting permission enables live suggestions; chat capture starts
when you add it or visit a channel with an explicitly saved YouTube link.

With access allowed, the overlay looks for a live YouTube channel when you visit a
Twitch or Kick channel. It first checks visible YouTube channel links outside the
site's chat. If no valid channel link is available, it tries the current username
and any matched Twitch/Kick username as YouTube handles. Live candidates appear
with **Add YouTube chat**. A matching username is labelled a **possible same-name
match**; check the linked channel before adding it. Page links take priority over
name guesses. These checks read public channel metadata. Suggestions require Add
before capture; a channel you explicitly saved can load automatically on later visits.

You can also paste a live-video URL, an 11-character video ID, or a channel URL
such as `https://www.youtube.com/@Agent00`, then choose **Add chat**. Channel lookup
checks the current stream listing and verifies that its single live video belongs
to the channel. Replays and scheduled streams are excluded. If several broadcasts
are live, paste the specific video URL. Suggestions never replace a URL you typed.

**Dismiss**, **Remove YouTube**, and manual Add pause suggestions for this visit.
**Check YouTube** resumes them while capture is off, or retries your saved channel.
Remove stops capture and removes its rows for this visit. Hiding or collapsing the
panel keeps an attached chat running until you remove it or leave the channel.

To load the same creator automatically, open **Settings → Cross-platform → Link a
YouTube channel**, paste their **channel URL**, and choose **Save YouTube link**.
The link belongs to the Twitch or Kick page you are watching. If you have manually
paired that page with a Twitch/Kick counterpart, **Also link** lets you save the
same YouTube channel for that named counterpart too. It is unchecked by default;
guessed matches are never linked automatically. Each saved host can be changed or
forgotten separately, and changing a Twitch/Kick pair does not move a YouTube link.

Saving checks for a live stream immediately and again on each later visit. A saved
link takes priority over suggestions and works independently of Twitch/Kick's
Ask/Always/Never choice. Offline, ambiguous or unavailable channels stay saved
without opening chat; **Check YouTube** retries. The optional [multistream
visibility setting](#show-the-overlay-only-for-multistreams) checks live status
during the visit.
YouTube site access must still be granted. **Remove YouTube** pauses this visit;
**Forget YouTube link** also disables future automatic loading for this page.
Direct video URLs and ordinary Add actions remain temporary. Saved links are
local to this browser and included in settings backups; manage them individually
under **Saved YouTube links** on the extension's options page.

YouTube chat uses two hidden embedded frames on the current Twitch/Kick page:
one reads chat and the other handles messages sent to YouTube. Keeping capture
separate prevents YouTube's temporary local send preview from appearing as a
second message. Both close when the source stops; no separate tab opens.
It uses no YouTube Data API key and needs
no server you operate. Browser/site embedding restrictions, withheld permission,
or changes to YouTube's layout can prevent capture; the controls report failures
and pause for five minutes after three failed retries before starting another
cycle. Stable reading resets that retry counter. Normal YouTube page requests and browser-permitted
cookies still apply. See [Privacy](PRIVACY.md).

The feed shows ordinary messages, paid messages and supported membership events. Native YouTube emoji and channel emotes render inline when the captured
message exposes a supported image URL. Hover to preview the image and its name.
Unsupported or failed images keep their text alternatives. Timestamps show receipt time.
The initial recent chat can appear. Complete server history and some moderation
removals are not available through the attached reader.
Explicitly deleted rows are marked, and duplicate IDs are scoped to the video.
Emote rendering uses the images already identified in captured messages; it does not
add a YouTube emote picker, membership entitlement lookup or emote sending. Up to
32 emotes per message are rendered; additional emotes retain their text. Images
come from validated YouTube image hosts, with no referrer sent by the overlay.
**YouTube chat tools:** the YouTube button above its setup controls shows or hides
that source in the feed without disconnecting it. New messages respect that choice.
**Open YouTube chat** opens the attached video’s native chat in a separate tab for
moderation, polls, membership/emote selection and other controls that require
YouTube’s own interface. The shortcut disappears when this source is removed.

Links in captured messages are clickable, and mentions use the same highlighting
rules as other chats. Your currently displayed YouTube sending identity is included
automatically; names in **Highlight my names** still apply. This identity stays in
memory and clears on disconnect or leaving the channel. Emote names do not create
false mention highlights or turn into another platform’s emotes.

YouTube badges use the actual image exposed by its chat, when a supported image
URL is available. Badges without a usable image, including failed downloads, are
omitted; there are no MEMBER, MOD or other text replacements. Available captions
remain on hover. **Badges** hides these images like Twitch/Kick badges. Up to four
badge images are shown per message. They never grant moderation or membership
rights. Super Chats show their amount and message. Super Stickers show available
supported images or a text fallback. Membership milestones, gifted memberships and
gift-received notices retain available header text, even without a message body.
Turning **Events** off hides new membership/gift notices; paid chat remains visible.
Amounts and durations are displayed as supplied, without guessing a currency,
conversion, membership length or purchase entitlement.

Right-click a YouTube author for **Copy username**, **Reply on YouTube**, and the
last six messages from that person still in this feed. This is local recent history;
it does not fetch their account or older messages. A normal click still replies.

**Reply to a YouTube viewer** by clicking their name in the merged feed, or typing
`@` followed by part of their name and selecting the YouTube autocomplete entry
with Tab, Enter or a click. This inserts one `@mention`, preserves your draft,
and shows **Replying to ... on YouTube**. Press Send or Enter to send the reply
only to YouTube, even if Twitch and Kick are normally selected. The mention counts
toward YouTube's 200-character limit. Escape or the reply bar's cancel button
returns to your normal send targets.

These are plain-text mention replies, not native reply threads. A signed-in,
available YouTube composer is required. A source or account change blocks an
unfinished reply until you select its recipient again; it never reroutes that
reply to another chat. Suggestions use recently captured authors, and are cleared
when the YouTube source is replaced or removed. YouTube moderation remains
unavailable. Names have no extra YT badge; their color identifies the platform.

**Sending to YouTube turns on automatically** when the attached chat exposes an
editable, signed-in composer. Its send target shows the account that will post.
Check that account before sending; click the YouTube target to turn it off or on.
Your explicit off/on choice is remembered on this device for the current
Twitch/Kick host channel, including after reloads, reconnects and YouTube source
or account changes. Other host channels keep their own choices. With no saved
choice, the automatic default applies. Adding chat, allowing access or saving a link alone cannot send a
message. The native composer must be ready, and you must press Enter, Chat or Send.

YouTube accepts plain text up to **200 characters** here; longer messages and control
characters are refused, never shortened. Normal YouTube rules still apply, including
subscriber/member restrictions, slow mode and blocked accounts. An existing native
draft is preserved. Friendly Chat uses the native send button once and never retries
an uncertain send. Successful submission does not add a system status message.
Failures and uncertain results remain visible; check the chat before manually
repeating a message whose result is uncertain. A cleared native editor alone
does not establish server delivery.

Your browser must make your YouTube session available inside the attached chat.
Being signed in on a normal YouTube tab alone may not be enough, especially with
Firefox's cookie isolation. In Firefox, **YouTube · enable sending** opens a small
setup panel on the stream page. Choose **Allow YouTube sign-in**, then approve
Firefox's request if shown. This grants YouTube access to its own sign-in cookies
on the current site while keeping Enhanced Tracking Protection enabled. Twitch
and Kick have separate access grants. Sign into YouTube in the same Firefox
profile and interact with its page before trying setup if Firefox refuses access.

The setup briefly shows the sending frame, reloads that same frame after approval,
and hides it once its account is ready. The capture frame keeps reading throughout.
Check the displayed YouTube account before sending. Once its composer is ready,
the target turns on automatically unless an off choice was saved for this host
channel; approval alone never sends a message. Cancel, denial, or a timeout leaves reading available.
Use **Cancel setup** on the YouTube target to stop a pending setup or reload.
If sending setup fails after reloading, remove and add YouTube chat to try again.
On later visits, a browser permission already marked granted can be reactivated
without a new prompt. Expired or denied grants need another explicit setup click.
Firefox manages these site permissions; they are not Friendly Chat settings or
part of a backup. There is no separate YouTube account connection,
API key, hosted service, token reading or additional extension permission for sending.
Twitch/Kick account connections and their sending controls keep their existing behavior.

Channel checks omit cookies and credentials and have size/time limits. Up to six
candidates are checked per visit, with a 30-second cache of up to 64 results in
background memory. Three delayed page scans allow channel links to load; there is
no continuous polling. Add performs a fresh lookup. A missing page link, different
handle, blocked lookup, or unsupported listing may require a pasted video URL.
The source does not automatically switch to a later broadcast.

## Install

Both browsers run the same extension, built from the same source, and every release carries a
package for each. They are installed differently, because the two browsers trust different
things: Chrome loads the extension from a folder you unzip, and Firefox installs a copy Mozilla
has signed. Chrome is first below; Firefox is [further down](#install-in-firefox).

### Install in Chrome

There is nothing to build and nothing to install first — Chrome loads the folder as it is.

**[⬇ Download the latest release](../../releases/latest)** — grab
`FriendlyChatExtension-v1.23.21.zip` from the Assets list, then follow the steps below.

(You can also use the green **Code → Download ZIP** button, but that gives you the whole
repository — tests, the Cloudflare worker, and an extra folder named `FriendlyChatExtension-main`
wrapped around everything. The release zip is just the extension, with nothing wrapped around it.)

1. **Unzip it.** The zip opens straight onto the extension: `manifest.json`, `src` and `icons`,
   with nothing wrapped around them. Extracting it gives you one folder holding exactly those —
   Windows names that folder after the zip, and you can rename it to whatever you like. Put it
   somewhere it can stay: Chrome loads it from that location every time, so it must not be
   deleted or moved into the recycle bin.
2. **Open Chrome and go to `chrome://extensions`.** Type that into the address bar and press
   Enter. (It is also under ⋮ menu → Extensions → Manage Extensions.)
3. **Turn on Developer mode** using the switch in the top-right corner of that page.
4. **Click "Load unpacked"** — the button appears on the top left once Developer mode is on.
5. **Choose the folder you just extracted** and click Select Folder. Pick the folder that has
   `manifest.json` directly inside it — not the file itself, and not a folder above it.
6. **Check it loaded.** A card titled *Friendly Chat Extension* appears with no red error text.

That is the whole install. Now open any channel — for example `twitch.tv/somechannel` or
`kick.com/somechannel` — and the merged chat overlay appears over that site's own chat.

**Worth doing:** click the jigsaw-piece icon in Chrome's toolbar and pin *Friendly Chat Extension*,
so its button is always visible for quick settings.

### Install in Firefox

You need **Firefox 140 or newer, on a desktop computer** — Windows, macOS or Linux. That includes
Firefox ESR 140. Firefox for Android is not supported: the sign-in API the extension connects
accounts with does not exist there.

**[⬇ Download the latest release](../../releases/latest)** — grab
`FriendlyChatExtension-v1.23.21-firefox.xpi` from the Assets list. That file is the add-on, signed
by Mozilla, and there is nothing to unzip.

1. **Open the file with Firefox.** Click it in Firefox's downloads list, or drag the file from
   wherever it was saved onto any Firefox window. (Firefox's own *Add-ons and themes* page does
   the same from its gear menu → *Install Add-on From File…*.)
2. **Confirm the prompt.** Firefox names the add-on, the sites it asks to use — Twitch, Kick, and
   the emote, history and sign-in services the feed is built from — and the kinds of data it sends
   elsewhere to do its job, which are your sign-in to Kick (to the proxy that finishes it), the
   messages you type (to Twitch and Kick) and the channel you are watching (to the emote and
   history services). Press **Add**.
3. **Pin it.** Firefox puts an extension's button in the Extensions menu — the jigsaw-piece icon
   in the toolbar — until it is pinned. Open that menu, press the gear beside *Friendly Chat
   Extension* and choose *Pin to Toolbar*.

That is the whole install, and **it then updates itself automatically.** Every release tells
Firefox where the next version is, and Firefox fetches and installs it on its own schedule, with
your settings and sign-ins kept — there is no file to download a second time. See
[In Firefox](#in-firefox), under *Updating or removing it*.

Now open any channel, as in Chrome. A Twitch or Kick tab that was already open when the add-on
went in needs reloading first.

The add-on is not on addons.mozilla.org, and will not be: Mozilla signs it without listing it,
and this repository's releases are the only place it is published.

**Trying an unsigned build.** Each release also carries
`FriendlyChatExtension-v1.23.21-firefox-unsigned.xpi`, the same package before Mozilla signed it.
Opened the ordinary way, release Firefox refuses it as unverified; it loads only as a temporary
add-on: open `about:debugging`, choose *This Firefox*, press *Load Temporary Add-on…* and pick the
file itself, without unpacking it. A temporary add-on is removed when Firefox restarts, and its
settings go with it, and Firefox never updates it — its popup says *Loaded temporarily, so Firefox
does not update it*, and nothing announces a newer release — so it is for trying a build rather
than for using one. Install the signed `.xpi` for that. (It is not a `.zip`, though it is one
inside, because Chrome builds up to v1.20.1 take the first `.zip` on a release as their update.)

## What it does

- **Exactly covers the site's own chat.** The panel takes the chat column's own width, height
  and position — not an approximation — and keeps matching it as you drag Twitch's chat-width
  handle, toggle theatre mode, collapse the sidebar or resize the window.
- **Leaves the site's own cards showing, on both platforms.** A hype train, poll, prediction,
  pinned message or leaderboard at the top of chat is measured and the panel starts below it, so
  the real card stays visible and stays clickable. Nothing about it is redrawn or reimplemented.
  Kick has two of these slots and gets both: the gifter leaderboard, which pushes the chat down,
  and the pinned message, which floats over the top of it.
- **Balances below the message box.** On Twitch, both Bits and Channel Points open
  **Power-ups & Rewards**. On Kick, the points balance opens **Channel Points** and
  the Kicks balance opens **Send KICKs** even at zero. The overlay steps aside while a menu is open.
- **Settings can be backed up to a file, and put back.** Your portable preferences —
  settings, favourite emotes, channel links, where each channel's messages go, where you dragged
  the panel — export to one file from the options page. Chrome deletes an extension's storage
  when the extension is removed, which is one ordinary way to update one loaded unpacked, and
  nothing an extension does can prevent that. Account tokens are deliberately not in the file. See
  [Backing your settings up](#backing-your-settings-up).
- **Chat Identity and Chat Settings.** Click your badge on Twitch or the shield on
  Kick at the left of the message box to change your name colour or badges. The
  gear below the box opens the site's chat settings. The gear in the header still
  opens Friendly Chat settings.
- **Channel point bonuses are claimed for you.** The bonus chest is on screen for a couple of
  minutes and is the one part of channel points that is lost purely by not being at the keyboard.
  The overlay presses the site's own claim button the moment it appears — while the panel is
  collapsed, hidden or popped out, because the bonus is on the page either way. Turn it off and
  the *Claim bonus* gift icon lets you claim it yourself. See
  [Claiming the bonus](#claiming-the-bonus).
- **Drag and resize it, and put it back.** Move or resize the panel and it stays where you put
  it, on that platform, across reloads. A reset button appears in the title bar the moment you
  do, and snaps it back over the site's own chat at the size it first opened at.
- **Pop out several chats at once.** Each stream tab can open its own chat window on Chrome
  and Firefox. The same panel, draft, connections and native-send controls move with it.
  Keep the source tabs open; closing a chat window returns its panel to its tab. Shift-click
  opens an always-on-top Picture-in-Picture window where supported, subject to the browser's
  one-PiP-window limit. See [Popping the panel out](#popping-the-panel-out).
- **Where a message goes is remembered per channel.** Pick *Kick only* on one stream and it stays
  Kick only on that stream, next time too — without changing anything on the other streams you
  have open in other tabs. See [Which chats a message goes to](#which-chats-a-message-goes-to).
- **Opens the stream when Kick shows the profile.** Kick gives a streamer their own channel page —
  Home, About, Videos, Clips, Schedule — even while they are live, so the one person whose address
  does not open their own stream is the person sending it. The overlay presses Kick's own
  *Watch now* for them, once, on arrival. See
  [The profile the streamer never asked for](#the-profile-the-streamer-never-asked-for).
- **Tells you when they are live on the other platform.** While you watch Twitch it works out
  which Kick channel belongs to the same streamer, checks whether it is live, and offers to
  connect it. The same logic runs in reverse on Kick.
- **One merged feed.** Each message shows the Twitch logo, Kick’s green K or the YouTube
  play button. The logos stay visible when you hide timestamps or user badges. You can
  show or hide each platform’s messages independently. If you add YouTube, its native send
  target is selected automatically when its signed-in composer is ready.
- **Every emote you can actually use.** Twitch global, channel, subscriber, follower, bits-tier,
  hype-train, rewards and Prime emotes; Kick's channel, global and emoji sets, the emotes your
  Kick account has collected, and the sets of the other Kick channels you subscribe to; and 7TV,
  BetterTTV and FrankerFaceZ on both platforms. The picker starts with your favourites
  and the channel you are watching. Twitch determines which native emotes your account
  may send. Badges render inline on both platforms: Twitch's from its badge images, Kick's from
  the channel's own subscriber badges, the pictures Kick sends (the level badge), and drawn icons
  for the roles Kick sends only as a word — moderator, VIP, OG, founder, verified, gifter and the
  rest.
- **Twitch Gigantify emotes.** A Gigantify redemption displays its selected native Twitch
  emote at a larger size, in both live chat and recent history. Other emotes keep their normal size.
- **Recent history on join,** with the original timestamps, so you are not staring at an empty
  panel when you arrive mid-stream.
- **Events**: subs, resubs, gifted subs, raids, cheers, hype trains, redemptions, timeouts and
  bans, shown as muted rows so they never look like something a viewer typed. The half of an
  event the viewer actually typed — the message under a resub, the text of an announcement — is
  drawn with its emotes; the summary around it is not, so a display name that happens to spell an
  emote name stays a name.
- **Channel point redemptions**, including the ones that never reach a chat socket. A reward that
  asks for a message arrives over IRC and always has; a reward that asks for nothing is drawn by
  Twitch's own page from a private live-update channel and is sent to nobody. Those are read back
  off the page the site has already painted — Twitch only, only while the panel is showing the
  same channel the page is, and only for lines that actually say a redemption happened. See
  [Reading redemptions off the page](#reading-redemptions-off-the-page).
- **`/me` renders as an action**, not as `\x01ACTION waves\x01`. The wrapper comes off before
  anything else looks at the message, because the emote positions Twitch sends are counted from
  the text inside it.
- **Replies say what they are answering.** Both platforms send the original message alongside the
  reply, so the row carries a quoted line naming who was answered and what they said — which is
  the point, because the original has usually scrolled away by the time the answer arrives.
  Replying from the username menu threads the reply properly on Twitch rather than only
  @mentioning them.
- **First messages are marked**, on Twitch's own say-so. Twitch flags the first message a person
  has ever sent in a channel and that flag is the only thing this uses — never a guess from what
  the panel happens to have seen since it opened. The replayed history is left unmarked: the
  highlight is a prompt to do something about somebody who has just turned up, and acting on it an
  hour late is meaningless.
- **@mentions wear the mentioned person's colour**, once this feed has seen them speak. Somebody
  nobody here has heard from falls back to the platform's own tint rather than a colour invented
  for them.
- **A full composer**: an emote picker grouped by source with search, `:emote` and `@name`
  autocomplete with Tab completion, and click-a-username for reply.
- **Emotes appear as you type them.** Finish an emote name, press space, and it is drawn in the
  message box — so what you are about to send is what you can see. The message still goes out as
  text, because that is what chat is.
- **Favourite emotes.** Star one in the picker and it gets a row of its own at the top, and sorts
  first in `:` autocomplete.
- **Choose your send destinations.** Send to Twitch, Kick, or both with their target
  chips. YouTube becomes a selected destination automatically when its signed-in native
  composer is ready unless turned off; its chip remembers an explicit off/on choice
  on this device for that Twitch/Kick host channel.
- **Recent emote bar:** recently sent Twitch and Kick emotes appear above the message
  box. Click or keyboard-activate an emote to insert it at the caret without sending.
  Up to 12 names per platform are remembered on this device, separately for Twitch
  and Kick. The bar shows at most eight emotes, newest first across both platforms.
  Only emotes available in the current chat's loaded sets are shown; narrowing the
  window reduces the visible count down to one, keeping a single row without
  wrapping or horizontal scrolling. Widening restores up to eight. Existing saved lists remain
  available when switching platforms; their combined order starts being remembered
  with this update. **Recent emote bar** in overlay settings or the
  options page turns the bar off or on. Hiding it retains your recent names.
  The names are local only and excluded from sync and settings backups; the
  visibility preference syncs and is included in backups like other settings.
- **Platform-specific emotes restrict the whole message.** If a name is loaded as an
  emote only on Twitch or only on Kick, the composer sends the entire message
  only there, even with surrounding words. Shared emotes and ordinary words
  leave your destinations unchanged. If the required chat is unavailable or
  unselected, or exclusive emotes require different chats, the composer explains
  why and keeps your draft. Remove Kick-only emotes before sending a Twitch Cheer.
- **A quieter feed:** routine chat connection/reconnection, emote loading/cache,
  history counts and startup diagnostics stay out of chat. Personal subscription
  notices, streak/Share reminders, drops and platform events remain, along with
  actionable account, permission and send errors. Connection chips still show status.
- **Brighter notices:** system/event rows keep their labelled source chips and
  use a brighter background and text in dark mode. Share reminders have slightly
  larger buttons, a solid purple **Share** action and a visible keyboard focus ring.
- **Messages wrap under the username**, like the platforms' own chats, rather than into a narrow
  column beside it.
- **Timestamps and username badges can each be turned off**, and the change applies to the
  messages already on screen, not just the next one in.
- **Readable at WCAG AA throughout.** Every piece of text in the overlay, the options page and
  the popup clears 4.5:1 against what is actually painted behind it, in both themes. Event rows
  and timestamps follow the *Text size* setting rather than sitting at a fixed 10px, and a name
  colour the platform hands over is nudged until it is readable while keeping its hue. Connection
  state is carried by shape and words as well as colour, and every animation stops when the system
  asks for reduced motion.
- **Link two channels by hand when the names differ.** `twitch.tv/chefsteve330` and
  `kick.com/chefsteve` are one person; type the name (or paste the address) once and the pair is
  remembered both ways, so arriving from either side merges the right chat.
- **Moderation tools** in the username menu, for the channels you actually moderate — with the
  last few messages that person sent shown above the buttons, so a timeout is a judgement about
  something you can still read. And on the message itself: point at a row in a chat you moderate
  and a strip of delete, a ten-minute timeout and ban appears on it, so the ordinary actions are
  one click rather than three. Ban takes two presses on purpose. See [Moderating](#moderating).
- **GIFs in Twitch chat, from either page.** Click the smiley, then **GIF** to open
  Twitch's keyboard. On Kick, this opens a separate window for the linked Twitch
  chat. Twitch applies its subscription and channel rules. See [GIFs in chat](#gifs-in-chat).
- **Clip previews.** When somebody links a Twitch or Kick clip, the clip's thumbnail, title,
  channel and length appear as a card under the message, the whole card a link to the clip. A
  slug is four random words and a Kick id is a string of letters, so the address alone says
  nothing about what is behind it. *Clip previews* in the settings turns the cards off.
- **Watch streaks, and the prompts Twitch draws for you alone.** Somebody's watch streak arrives
  over IRC now and is shown as the event it is. The things Twitch asks *you* to do in its own chat
  — share your watch streak, share your resub and how long you have subscribed — were drawn under
  the panel where you could not see them. They now appear as a row in the feed with Twitch's own
  Share button behind it. See [Share reminders](#share-reminders-read-off-the-page).
- **Tells you when there is a new release, and what is in it.** The releases page is checked in
  the background and the toolbar icon gets a dot when there is something newer; the popup turns
  that into the file and the page to drop it on, and both it and the strip in the overlay carry a
  *What's new* link to that release's notes. Nothing installs itself — no extension outside the
  Web Store can — but the steps that are left are two clicks rather than a trip to GitHub you had
  to think of. That is Chrome. In Firefox the signed add-on is updated by Firefox itself, so none
  of the rest appears there: the popup says *Kept up to date by Firefox*, and the version number
  in its footer links what changed in the version you are now running.
- **Follows the site's own theme.** Twitch or Kick in dark mode gets a dark overlay, light mode
  gets a light one, and it switches the moment you change it on the site.
- **Several streams at once.** Each tab keeps its own sockets, channels and feed.

### If something looks wrong

| What you see | What to do |
| --- | --- |
| "Manifest file is missing or unreadable" | You picked the wrong folder. Go back and pick the one containing `manifest.json`. |
| The card loaded but no overlay on a channel | Reload the Twitch or Kick tab. The extension only attaches to pages opened after it was installed. |
| No overlay, and you are on a directory or settings page | The overlay only appears on an actual channel page, not on browse, search or settings pages. |
| Your own Kick channel opens on Home/About/Videos instead of your stream | That is Kick's own layout for a channel's owner. The overlay presses its *Watch now* for you on arrival; if you would rather it did not, turn off *Open the stream when Kick shows the channel's profile* in settings. |
| The pop-out button does nothing | Allow pop-ups for Twitch or Kick in your browser, then click again. Each source tab opens its own chat window. Shift-click requests always-on-top PiP, which still has a browser-wide limit. |
| Nothing at all after a Chrome restart | Developer-mode extensions stay installed, but Chrome may prompt you to keep them. Re-enable it on `chrome://extensions`. |
| Firefox: the add-on is gone after a restart, settings and all | It was loaded as a temporary add-on from `about:debugging`, and Firefox removes those every time it closes. Install the signed `.xpi` instead — see [Install in Firefox](#install-in-firefox). |
| Firefox: no panel on Twitch or Kick, and an amber **!** on the toolbar icon | Firefox has been told not to let the add-on use that site — any site can be taken back from `about:addons` or the Extensions menu, at any time. Open the add-on's popup and press **Allow access**, then reload the Twitch or Kick tab: Firefox does not add the panel to a page that was loaded before the site was allowed. |
| Firefox: chat windows | Ordinary pop-outs work on supported desktop Firefox versions without Document PiP. Shift-click uses PiP when available and an ordinary window otherwise. |
| Firefox: the Twitch sign-in window sits on a page that will not load | The Twitch application does not list Firefox's redirect URL, so Twitch sent the sign-in somewhere Firefox never picks up. Close the window; the overlay's *Settings → Accounts* then shows the exact URL, and the Twitch app it signs in against has to list it. For the shared app that is the maintainer's to add; if you put your own client ID in the options page, add it to your own app. See [Connecting accounts](#connecting-accounts). |

### Updating or removing it

Chrome installs loaded from an unpacked GitHub download need manual file updates. Signed
Firefox installs and Chrome Web Store installs are kept up to date by their browser.

**Activating browser-managed updates.** Chrome Web Store installs and signed Firefox installs
listen for the browser's `runtime.onUpdateAvailable` event and call `runtime.reload()` to
activate the downloaded version. No browser restart is needed for that activation. The browser
still decides when to check and download; this listener does not poll or fetch an update itself.
Existing Twitch or Kick tabs may need a refresh to load the new content scripts. Reloading the
extension interrupts its current connections; it does not reload stream pages or resend messages.
Unpacked Chrome installs still require replacing their files and manually reloading the extension.

#### In Chrome

Chrome only updates extensions it installed itself, and it did not install this one. So the
extension watches for you: it asks GitHub for the latest release every six hours, and when there
is one newer than the version running, the toolbar icon gets a dot and a one-line strip appears
at the top of the overlay — the icon is only there for people who pinned it, and the overlay is
where everyone else is looking. The strip names the version, links the zip and links *What's
new*; the popup names it too, offers the zip, offers `chrome://extensions` to drop it on, and
carries the same *What's new* link. Dismissing it in either place hides that one version, not
every future one. *Check for updates* in the popup's footer asks now.

*What's new* opens that release on GitHub, where the notes are. It is there because a version
number is not a reason to update, and the strip's one link went straight to the file whenever the
release carried one — so on exactly the releases you would most want to read about, nothing on
the strip led anywhere you could. A release with no file for this browser keeps the single *See
release* link it always had: that page is both the notes and where the file would be, and a
second link to it would say nothing.

Where the check has the release's own address, that is where the link goes. Where it has none —
a build whose check has never reached GitHub, or one that never asks — the tag a version is
published under is worked out from the version itself, so there is something to open either way.
An address that is not this repo's own releases is not opened at all; it falls back to the one
worked out here.

Nothing here can install the update. An extension cannot replace itself, and no permission
changes that — what this removes is having to remember to go and look.

- **After editing any file**, go back to `chrome://extensions` and click the circular reload arrow
  on the extension's card, then reload the Twitch or Kick tab.
- **To turn it off temporarily**, use the toggle on its card.
- **To remove it**, click *Remove* on its card. Deleting the folder while it is still loaded will
  break it, so remove it in Chrome first.

You can move or rename the folder freely. `manifest.json` pins the extension's ID with a `key`
field, so it stays `bbjieacidkcngofgddlfipiajcchdaik` wherever it lives — which is what keeps an OAuth
redirect registration valid. See [Connecting accounts](#connecting-accounts).

#### In Firefox

The signed add-on keeps itself up to date, and there is nothing to do. Its manifest names an update
address —
`https://github.com/JRBlaze/FriendlyChatExtension/releases/latest/download/updates.json` — and
Firefox asks it for a newer version on its own schedule, then downloads that version's signed
`.xpi` from the same release and installs it over this one. Settings, favourites and sign-ins
carry across, because they belong to the add-on's ID, and an update does not change it. To ask
now rather than wait, open `about:addons` and choose *Check for Updates* from the gear menu.

So everything the Chrome half describes is switched off in a signed Firefox build: no request to
GitHub of the extension's own, no dot on the icon, no strip in the overlay and no update card in
the popup, whose footer says *Kept up to date by Firefox* where *Check for updates* would be. They
could only announce an update already on its way.

What is not switched off is the version number in the popup's footer, which is a link to what
changed in that version. An update that installs itself is the case where you are least likely to
know what changed — nobody is asked and nothing is announced — and a signed install came from a
release, so the page for its version is there to open. It is worked out from the version rather
than fetched, which is why it needs no check and no access to GitHub: the Firefox package does
not even ask for access to `api.github.com`, which only that check used, so it is not among the
sites Firefox lists at install.

Two builds get a different answer, because for them that page does not exist. An add-on loaded
temporarily from `about:debugging` names the same update address but was never installed from a
release — it is whatever was built locally — and the popup already knows which it is, so its
version links the releases page instead. On the builds that do check, a version newer than
anything published is the same story told a different way, and the check is what notices: those
go to the releases page too, rather than to a tag that is not there.

One thing an update does not bring with it is a site the new version has started asking for.
Firefox installs the update without it and asks nobody, so the add-on asks instead: the popup
shows a *Site access* card, and the options page a *Site access* section, naming what is missing.

- **To turn it off temporarily**, use its switch on `about:addons`.
- **To remove it**, choose *Remove* from its menu on `about:addons`. Firefox deletes the add-on's
  storage when it goes, so export your settings first if you might want them back — see
  [Backing your settings up](#backing-your-settings-up).
- **A temporary add-on** loaded from `about:debugging` is not updated at all, and is removed when
  Firefox restarts. Its popup says *Loaded temporarily, so Firefox does not update it* in place of
  *Kept up to date by Firefox*, and nothing tells it about a newer release.

The add-on's ID is `friendly-chat-extension@jrblaze.org`, written into the Firefox package's
manifest by `tools/pack.js` in place of Chrome's `key`. It is how Firefox knows that a new version
is this add-on, and Firefox works the add-on's sign-in redirect URL out from it —
`https://91e887612fc28278646a28c0b1f4cceded6586a2.extensions.allizom.org/`, the same on every
machine and every install, temporary ones included. Neither will ever change: a new ID would be a
different add-on, with a redirect nobody has registered.

## How the cross-platform match works

The hard part is knowing that `twitch.tv/somebody` and `kick.com/somebodyelse` are the same
person. Candidates are tried in confidence order and the first one that resolves to a real
channel wins:

1. **A mapping you set by hand** — in the overlay's settings, under the other platform's name.
   This never expires and is never overwritten by a guess. See
   [Linking two channels yourself](#linking-two-channels-yourself).
2. **A cached result** from a previous visit (six hours).
3. **A link on the channel page itself.** The streamer's own about panel and social links are
   scanned for a URL pointing at the other platform. This is the strongest automatic signal,
   because the streamer put it there.
4. **The same name** on the other platform.

Misses are cached too, so a channel with no counterpart is not re-probed on every page view.
Everything found this way is listed in the extension's options page, where you can correct or
remove individual entries.

### Linking two channels yourself

The guesses run out when a streamer uses different names on the two platforms and links neither
page to the other. `twitch.tv/chefsteve330` and `kick.com/chefsteve` are one person; nothing on
either page says so, and the same-name guess from the Kick side lands on `twitch.tv/chefsteve`,
who is somebody else entirely.

So you can say it yourself. Open the overlay's settings, find **&lt;other platform&gt; channel for
this streamer** under *Cross-platform*, type the name and press *Save link*. If nothing matched at
all, clicking the greyed-out chip for the other platform takes you straight there with the field
focused.

- **Paste whatever you have.** A name, an `@name`, or the address of the channel —
  `https://kick.com/chefsteve`, `kick.com/chefsteve`, even a link to one of their videos. The
  channel name is taken out of it.
- **Say it once, from either side.** The pair is recorded both ways, so having linked
  chefsteve330 to chefsteve on Twitch, arriving at `kick.com/chefsteve` later already knows to
  merge chefsteve330 — and no longer guesses at the wrong `twitch.tv/chefsteve`.
- **It sticks.** Manual mappings never expire, are never overwritten by a guess, and survive
  *Clear* in the options page, which only drops the automatic ones.
- **Correct it or undo it.** Saving a different name moves both halves; the channel it used to
  point at stops pointing back. *Reset* forgets the pair and goes back to guessing.
- **Or say there is nobody.** Save an empty box to record that this channel has no counterpart,
  and the lookup stops running for it. That says nothing about any other channel, so nothing is
  written the other way.

Once a counterpart is known, its live state is re-checked every 90 seconds while you watch, so
if they start their Kick stream halfway through the Twitch one, the overlay notices and says so.

For a saved YouTube channel, use **Link a YouTube channel** in the same Cross-platform
section. See [Add YouTube chat](#add-youtube-chat) for automatic loading and both-host linking.

### What you are asked, and when

`Settings → When the streamer is also live on the other platform`:

- **Ask me** (default) — a banner appears at the top of the overlay with who they are, viewer
  count and category, and buttons to add that chat, dismiss, or change the setting.
- **Connect automatically** — the second chat joins on its own and a line in the feed says so.
- **Do nothing** — no banner. The other platform still shows a live pip in the header chips, and
  clicking that chip connects it.

Dismissing the banner keeps it dismissed for that channel until you reload the page.

### Show the overlay only for multistreams

Turn on **Show only when the streamer is live on multiple platforms** under
**All settings → Overlay**. The setting starts off. When enabled, Friendly Chat
shows the overlay on public Twitch and Kick channel pages after it confirms the
streamer is live on at least two of Twitch, Kick and YouTube. With fewer than two
confirmed services, the panel and its launcher stay hidden.
The Kick creator dashboard stays hidden in this mode because its URL lacks a
public channel name.

Friendly Chat looks for saved and page-linked Twitch/Kick channels first, then
checks the same Twitch/Kick username when no match is found. Both channels
must be live for that pair to count. For YouTube to count, allow YouTube access
and use a saved channel link or one visible on the streamer's page.
Friendly Chat rechecks about every 90 seconds, so the panel can appear or
disappear when streams start or end. If you need to set up a channel link while
the panel is hidden, turn the setting off temporarily from the toolbar popup's
**All settings** link.

## The composer

The message box follows the site you are watching. The recent emotes bar stays
above it. Use **Send to** to choose destinations and check the status below the box.

- **Twitch** puts Chat Identity on the left and the Cheer and emote buttons on
  the right. The confetti icon opens Cheer. To send your draft to the selected
  destinations, press Enter or click **Chat** beside the lower gear.
- **Kick** puts the identity shield on the left and the emote button on the right.
  Press Enter to send, or click the green **Send** button that appears with a draft.
- **Emote picker** — click the smiley to browse all available emotes without typing.
  Use **Jump to channel or category** to scroll straight to a section. The rest of
  the list remains available above and below it. Clearing search or reopening the
  menu restores the full list. ★ Favorites appear first in the order you starred
  them, followed by the channel you are watching. Each usable code appears once.
  When linked chats share a code, the current site's usable image and channel
  take priority. Empty sections are skipped.
  - Channel unlocks appear with their channel, including those for the channel
    you are watching. The jump menu lists the same sections in the same order.
  - On **Twitch**, other channels appear alphabetically, followed by **Legendary**,
    **TwitchHypeTrain**, **HAHAHAlidays**, **Streamerluv**, **StreamWithPride**,
    **Hindsight2020Emotes**, **Unlocked** and **Global**. Unassigned personal
    unlocks and linked Kick collectibles appear under **Unlocked**.
  - On **Kick**, **Collectibles** come next, then other channels alphabetically,
    **Global** and **Emotes**. The last group includes emoji and other emotes
    without a channel or a separate category.
  - On both sites, enabled third-party sections follow in order of **BTTV**,
    **7TV** and **frankerfacez**. Both hosts load all three global sets.
    Channel sets come from 7TV on both sites and from BetterTTV and FrankerFaceZ
    for Twitch channels.
  - Account-wide unlocks appear wherever the platform offers them. A channel-only
    emote stays in its own chat. Following a channel alone may leave subscriber
    emotes locked. Friendly Chat does not need to download your follow list.
  - Click an emote to insert it at the cursor. **GIF** appears beside the search
    box when a Twitch keyboard is available.
- **`:emote` autocomplete** — type a colon and at least two characters. Exact prefix matches sort
  first. **Tab** completes the highlighted row, arrows move, Escape closes.
- **`@name` autocomplete** — type an at-sign and a letter to complete the current page's
  streamer, even before they have typed in chat, or anyone who has spoken recently on either
  platform. Matching streamer names come first, followed by recent chatters, newest first; each
  row is tagged with its platform. Tab or clicking a suggestion inserts the full name.
- **Click a username** for reply, copy, or opening that person's channel. Reply drops
  `@name ` into the box, and doing it again appends rather than replacing, so you can address
  two people at once.
- **Recall sent messages** — **Up** and **Down** move the cursor through wrapped
  lines. Press **Up** on the first line to recall an older message. While browsing,
  press **Down** on the last line for a newer message. One more **Down** after the
  newest message restores your unfinished draft and the cursor position you left.
  Editing a recalled message makes it your new draft. Press **Enter** to send it
  using your current destinations. The last 50 messages accepted by at least one
  destination are kept for this channel visit. Consecutive duplicates take one slot.
  Autocomplete keeps its arrow keys, and recall pauses during a send or an
  active reply. Old reply threads and destinations
  are never restored. Failed-only sends, uncertain YouTube submissions and Cheers
  are excluded. History stays in this tab's memory and clears on reload or leaving
  the channel. It is never saved, synced or included in backups.

### Replies go to the chat the person is actually in

A merged feed makes it easy to reply into the wrong room: the Kick viewer you are answering
cannot see a message that went to Twitch. So addressing someone — from the username menu, or by
completing their name from the `@` list — points the send at *their* platform for that message
and shows a **Replying to** bar above the box saying who and where.

- Reply to two people on different platforms and the message goes to both chats, since both need
  to see it.
- If that chat cannot be posted to — no account connected, or its chat is not open in the overlay
  — the overlay says so when you click Reply, and **refuses to send rather than quietly
  rerouting** to the other platform.
- The scope lasts for one message. It clears when the message goes out, when you empty the box,
  on Escape, on the bar's `×`, or as soon as you touch the target chips yourself.
- Replying to the same person twice names them once. Appending is for addressing a *second*
  person; the menu is easy to reach twice, because the only sign the first press worked is the
  bar above the box.
- **The name is written once, whoever writes it.** A threaded reply on Twitch comes back down the
  socket with `@name` already on the front — Twitch puts it there, the same as it does for its own
  client — so the `@name` the menu typed into your box is taken off the copy Twitch is sent, and
  off nothing else. Your box keeps what you typed, and so does the text put back if the send
  fails. In the overlay, the Twitch reply header shows the recipient, so the body skips a matching
  leading @name when more content follows. Mention alerts still work. Kick's chat endpoint
  has no reply field at all, so there the mention *is* the reply and it stays.

### Sending to Twitch, Kick and YouTube

The **Send to** chips above the box decide where a typed message goes. Each one shows how it
would actually be delivered:

| Chip shows | What it means |
| --- | --- |
| `as <your account name>` | A connected account — works for either platform |
| `as page login` | No account, but this is the site you are on, so the page's own chat box is driven, as whoever is signed in there |
| `connect` | The other platform with no account connected — click to set one up |

The name on a chip is who the message is sent **as**, never who it is sent **to** — the platform
word next to it is the destination.

Paid Cheers and their accompanying message go only to Twitch, even when Kick or
YouTube is also selected. Twitch must be selected and the source page must be
Twitch so its native composer can spend the Bits. Kicks use Kick's native gift
controls and are never copied to another platform. Paid events still appear in
the merged feed. Your selected destinations remain available for ordinary messages.

At least one target always stays selected. If a send only partly succeeds, the toast names the
platform that refused and the reason lands in the feed as a system row.
The Twitch/Kick chips above retain those behaviors. YouTube adds an optional target
that starts unselected and shows its native signed-in account when available. Its
selection is never saved; see [Add YouTube chat](#add-youtube-chat) for its limits.

## Bits, points and the cards above chat

Both platforms put things in the chat column that are not messages. Twitch stacks cards at the
top — hype train, poll, prediction, pinned message, the bits leaderboard — and puts your bits and
channel-points balances at the bottom. Kick does much the same. An overlay sized to cover the
chat column covers all of it.

**The cards stay visible.** The panel measures whatever the site has stacked above its message
list and starts below it, so the real card is on screen and still fully interactive — you can
click through a prediction or vote in a poll exactly as you would without the overlay. That
costs feed height, so it is a setting: *Leave room for the site's cards*, on by default.

However tall the card is, the panel keeps 260 pixels for itself — enough for its header, a few
lines of chat, the composer and the status bar. That is a floor on the panel rather than a share
of the column, because the two sites' cards are not remotely the same size: Kick's gifter
leaderboard opens to 310 px, which a percentage generous enough for Twitch would have clipped.

Note that on many Twitch channels there is a card there permanently — the bits leaderboard —
so the panel will usually start an inch or so down the column. Turn the setting off if you would
rather have the height.

**Kick has two card slots and both are handled.** Its gifter leaderboard sits above the messages
and pushes them down, the same shape as Twitch's stack. Its pinned message does not: it is drawn
as a banner *over* the top of the message list. Both end up revealed, but only the second needed
new work — see *Finding the cards above chat* below.

**Balances come from the page.** The icons below the message box show the amounts
visible to the account signed in on the site, including a balance of zero. Reading
them requires no extra account, permissions or API calls. When Twitch supplies a
badge or channel points image, the overlay can display it in place of its standard icon.

On Kick the Kicks icon and count stay next to channel points. Click the icon
or focus it and press Enter to open **Send KICKs**, even with a zero balance.
The shortcut stays enabled and checks for the menu on every click. Kick can
display the amount separately from the menu button. If the amount is missing,
the icon shows a placeholder zero with a label explaining that the balance is
unavailable. If Kick has no active menu button, a notice explains why the menu
couldn't open. You can click again as soon as Kick makes it available.

The extension checks the site's chat controls before displaying shortcuts and again
when you click. A missing or disabled control can make a shortcut unavailable. Turning
off the balance row also hides Drops and the manual bonus icon. Identity, Cheer, chat
settings and the emote picker remain available independently.

**Redeeming opens the site's own menu.** Clicking a balance hands the click to Twitch's or
Kick's own button. The site's real rewards panel opens, over the site's own chat, with the
current costs, the paused rewards greyed out and the prompts that some rewards need — and the
overlay makes itself invisible and click-through for as long as it is up, then comes back when
you close it. Nothing here holds a token that could spend anything, and none of the redemption
rules are duplicated: the platform owns them.

Claiming a bonus is the one exception, because it is a single click with no menu behind it, so
the overlay just clicks it and tells you it did.

**Twitch Drops.** The purple chest appears only while Twitch shows its Drops
control for this channel. Click it to open **Drops & More** for progress, time
remaining and rewards. Twitch keeps these details inside its own panel.

Kick's emote-drop notices and Twitch's followed-channel live notifications use
their original page controls. The panel reserves
space for short notices overlapping the top half of chat, including notifications drawn
outside the chat column, even when *Leave room for the site's cards* is off. Stacked notices
remain clickable, and a manually moved panel also makes room when it overlaps them.
Notification clearance takes priority over the minimum chat height on a short or resized
panel. The panel returns when a notice disappears. Optional highlight cards still follow the
setting. The extension never clicks or redeems these notices automatically.
Twitch's dedicated live-notification toast manager is recognized even when its
outer animation wrappers measure zero size. The full visible popup, including
stacked notices and their action buttons, receives clearance; its height is not
limited to half the message list like generic alert/status surfaces.

## Readability

Everything the extension draws is measured against WCAG AA — 4.5:1 for text, 3:1 for large text —
and the measurement is taken from what is *rendered*, not from reading the stylesheet. That
distinction turned out to matter three times over — the third time to the auditor itself.

**Sizes follow the Text size setting.** Event and system rows, timestamps and the little tags on
them used to be pinned at 10px, 9.5px and 8.5px however large the messages were set. They are now
derived from that setting with a floor, so raising it raises all of them. The default is 14px,
which puts timestamps at 12, event rows at 13 and their tags at 10.5.

**A text size for each display.** In the overlay settings, adjust **Text size on this display**
once on each monitor (10-22px). Moving the window back restores that choice automatically,
including when the chat is popped out. Click **Use default**, or clear the number, to return to
**Default text size** in All settings. Existing users keep their current global size until they
choose a display-specific size. Finish an adjustment by leaving the number field.

Display configurations are matched by the screen width and height reported by the browser,
which can depend on OS scaling. Screens reporting identical dimensions share a preference;
this does not identify physical monitors or request extra display permissions. Detection uses
the existing half-second overlay poll and can take longer in background tabs. Browser zoom is
not changed. These small preferences stay in local extension storage on this device, are not
synced, and are excluded from portable backups; importing a backup leaves them in place.
Resolution alone cannot tell us how large text looks on a physical monitor, so this preserves
the user's chosen sizes rather than guessing a scale factor.

**Opacity is no longer used to dim text.** Several states were faded rather than recoloured — a
send target that is off, a filtered platform, a message a moderator deleted — and opacity
multiplies down the whole ancestor chain. A target chip at 0.4 inside a panel at 0.96 with a tag
at 0.75 came out at **1.55:1**. Those states are carried by colour and background now, which do
not compound, and a deleted message is struck through and muted rather than faded.

**The panel's own opacity is part of the sum.** It ships at 96%, which lifts every colour slightly
toward whatever is behind it and was quietly taking values that computed as 4.79 down to 4.49.
The palette is chosen with that margin built in. Turning the *Opacity* slider down further will
erode contrast — that is the point of the setting, and it is your call, but it is worth knowing
the default is the level the palette is designed around.

**A glyph inside an icon is painted, not styled.** The auditor read every element’s CSS `color`
and compared it against the CSS backgrounds behind it, which is right for HTML text and wrong
inside an SVG twice over. The letters cut out of Kick’s OG shield are filled with the panel’s own
surface colour while inheriting a `color` they are never drawn in, and what sits behind them is
not a background at all — it is the shield, a sibling shape. So the audit was reporting a figure
for a colour nothing on screen was using, against a surface those letters are not on, and
failing the badge at **4.38:1** on the strength of it.

It now reads `fill` for anything inside an SVG and composites the siblings painted under it, in
document order, which is paint order. The readable question — can you tell the letters from the
shield they are cut out of — measures **5.02:1** on the light theme and **9.62:1** on the dark
one. Nothing about the badge changed; the thing measuring it was wrong.

**Nothing is said in colour alone.** Whether a chat is connecting, connected, disconnected or not
connected at all was a coloured dot and nothing else — amber, green, red or grey — which is no
information at all to a viewer who cannot separate those. Each state now has its own *shape* as
well: a filled disc when connected, a hollow ring while connecting, a square when it has dropped,
and a dim ring when there is nothing there. The chip's tooltip and its accessible name say the
same thing in words, so it reads correctly out loud too.

**Motion is optional.** The pulsing dots run for as long as the panel is open, and new messages
fade in. Every one of those is decoration on top of something already said in text or shape, so
`prefers-reduced-motion: reduce` stops all of it rather than trying to be clever about which parts
are safe.

**Brand colours are split in two.** Twitch purple on its own tinted chip is 3.1:1: fine for a
border, not fine for a label. `--twitch` and `--kick` still draw dots, edges and the brand mark,
where the 3:1 non-text bar applies; anything carrying *words* uses a separate pair chosen to clear
4.5:1 on the tint it sits on, in each theme.

**Name colours are nudged, not replaced.** Twitch and Kick both let people pick their own colour
and plenty pick one that lands near 2:1 on a dark feed — pure blue is 2.26:1. The colour belongs
to the person who chose it, so only its lightness moves, and only until it is readable: the hue
and saturation are untouched, so a blue name stays blue. A colour that already reads well is
passed through byte for byte. Both a dark-theme and a light-theme value are emitted per name, so
switching theme under an already-rendered row still lands on a readable one.

## The message box

The message box enables your browser's built-in spellchecking. With spellchecking
enabled for your language in the browser, misspelled words can be marked and
right-clicked for suggested replacements. It stays enabled in pop-out chat too.
Friendly Chat adds no spelling service or automatic correction; spelling and
online checking follow your browser settings. See the [privacy policy](PRIVACY.md#browser-spellchecking).

Emotes are drawn where they are typed. Finish a name, press space, and the name becomes the
picture — so a message with six emotes in it can be read before it is sent rather than after.

An `<input>` cannot hold an image, so the box is a contenteditable. Nothing else in the composer
had to learn that. The autocomplete, the emote picker, the reply bar and the send path all treat
it as an input, and they are right to: `value`, `selectionStart` and `setSelectionRange` are the
whole vocabulary they need, so those three are defined over the contenteditable and every one of
those call sites carries on unchanged.

What makes that work is that **an emote is worth exactly its own name**. An `<img>` counts as
`alt.length` characters both when reading the value and when counting to the caret, so `Kappa`
typed and `Kappa` shown as a picture occupy the same offsets. Code that slices the value around
the cursor has no idea anything changed, and the message that goes out is still plain text.

The trigger is the separator rather than the name, so typing through a longer name that starts
with a shorter one is never interrupted — `KappaPride` does not turn into `Kappa` halfway
through. Drawing only happens when a name is actually finished; typing itself never rewrites the
box, because replacing its contents on every keystroke would take the caret with it.

**Kick is the exception, on the way out.** Twitch turns a name into a picture for everyone reading
it; Kick does not. Its own composer writes `[emote:<id>:<name>]` into the message when you pick an
emote, and that token is what every Kick client draws — a bare name is a word, and lands in the
room as one. So the message sent to Kick has its Kick emotes written that way, which is the only
reason an emote picked here arrives as an emote there rather than as its own name in plain text.
The box still holds what you typed, and Twitch is still sent the names.

Only Kick's own emotes are rewritten. A 7TV or BetterTTV emote is not something Kick can resolve —
it is a name other people's extensions draw for them — so wrapping it in a token Kick has never
heard of would take it away from the people who could see it and give nothing to anybody else.

**Favourites** are stored by name rather than by url, because the same emote can arrive from a
different provider tomorrow. Starring one puts it in a row of its own at the top of the picker,
newest first, and sorts it ahead of the alphabet in `:` autocomplete — which is the point of
starring it, rather than scrolling past everything else sharing its first two letters.

**The picker stays open until you send.** Picking an emote used to close it, so a message with
two emotes in it meant opening the picker again and finding your place in the grid again for
every emote after the first — on a surface whose whole job is browsing. Now a pick inserts at
the caret and leaves the grid up, and typing beside it leaves it up too, because words and
emotes get mixed in one message all the time. Sending closes it, along with Escape, the picker
button and a click anywhere in the panel outside it.

Focus is left wherever you put it. Searching the grid and then clicking a result keeps the caret
in the search box, so the second search is no harder than the first; if you had clicked into the
message box, that is where the caret goes back to, and Enter still sends.

The typed `:` autocomplete is the opposite case and still closes on a pick: it was completing
one word, and the word is now complete. Typing a `:` while the picker is open hands the popup
over to it, which is what asking for it looks like.

## Where the emotes come from

The picker, favorites and recent-emote bar offer native emotes only after current
platform responses establish access. Cached pictures and emotes posted by other
viewers remain available for reading chat, but do not unlock them for sending.
Fresh native lists hide emotes whose access has expired, including when the list
shrinks; your saved favorite and recent names stay intact and return if access
is restored. An open picker updates when emote availability or grouping changes.
Incoming chat messages leave the images, search text and scroll position in place,
even when another viewer posts an emote for the first time.

Friendly Chat uses [Twitch's Get User Emotes endpoint](https://dev.twitch.tv/docs/api/reference/chat/#get-user-emotes)
for the account-wide list and supplies the current broadcaster ID for eligible
follower emotes. It follows pagination cursors through sparse pages, stops if a
cursor repeats or the chat changes, and combines redundant queued requests.
Twitch's complete user-emote response takes precedence over channel catalogs and
older IRC emote sets. If that endpoint is unavailable, current IRC sets remain a
fallback. On Kick, subscriber-only emotes from the watched channel require a
current subscription or broadcaster response from the same website session used
to fetch the list. When that check is unavailable, those emotes stay hidden while
free emotes and chat reading remain available. Lists refresh on channel joins and
reconnects; reloading a page requests a fresh check. Cancellation alone does not
remove access while the platform still reports an active subscription.

Incoming Twitch messages never needed a lookup — an emote arrives as an id and a position in the
IRC tag, so it renders whether or not anyone has fetched a list. The picker is a different
question: it can only offer what it has been told about, and it was being told about nothing from
Twitch at all.

**Cheers are the exception, and they had to be fixed separately.** A Cheermote is not in that
tag. Twitch sends a Cheer as the plain word the viewer typed — `Cheer100` — with the amount in a
`bits` tag beside it, and leaves working out that the word is a picture to whoever is drawing the
message. So the feed showed `Cheer100` as text on the one message in chat somebody had actually
paid for, while every other client on the same stream showed the animation.

The channel's Cheermotes are now fetched on join, the same as its badges: each prefix, the tiers
under it, and for each tier the animated image and the colour Twitch writes the amount in. A word
is only turned into one when the message really did spend Bits, so typing the shape of a Cheer
with an empty balance still renders as the words it is — which is what Twitch does with it too.
The tier is the largest the amount reaches, so 999 Bits draws the 100 tier and 5000 draws the top
one, and the amount beside the picture carries that tier's colour: grey, then purple, then green,
then blue, then red. A prefix the channel never sold is left as text rather than guessed at, and
the list is dropped when you leave the channel — a broadcaster's own Cheermote belongs to them,
and keeping it would draw the last streamer's picture over this streamer's Cheer.

What an account may use comes from four places, and the difference between them matters:

| | what it knows | needs |
| --- | --- | --- |
| `chat/emotes/global` | what everyone has | nothing |
| `chat/emotes?broadcaster_id=` | the channel's own — sub, follower, bits tiers | nothing |
| `chat/emotes/user?user_id=` | **what this account may send**, everywhere | a connected account with `user:read:emotes` |
| `chat/emotes/set?emote_set_id=` | the sets Twitch names in USERSTATE | any connected account |

All four are asked and merged. The user endpoint is the authoritative answer and covers channels
you subscribe to that you are not currently watching; the emote-set ids cover the same ground from
the other direction and work with any token, which is how Chatterino does it. Each is allowed to
fail on its own. Channel catalogs provide pictures for reading, while globals and
current user/IRC responses establish which entries the picker may offer.

They arrive at different times — the join, then the room id, then USERSTATE — so the load runs
more than once. The view retains pictures for reading earlier messages, but each
fresh native list replaces send availability. A smaller list can revoke expired
access; the cache no longer treats the largest list as the best answer.

Kick's website returns a catalog for the active chat. Its signed-in response can
also include account collectibles and emotes from other channels. Friendly Chat
uses that response to populate the picker. On a Kick page, if the signed
`/emotes/<channel>` response is missing, empty or has no other channel sets, it
also checks `/api/v2/channels/<channel>/emotes`. A successful second response can
supply missing personal emotes while preserving the first list and its locks.
These are website routes. The [public Kick API](https://docs.kick.com/apis/chat)
does not document a separate account-wide emote catalog.

The picker also checks Kick's own enabled buttons for additional collectibles
and other channel groups when the signed list arrives and when you open the
picker. You can leave Kick's menu closed. This check needs a native panel
that clearly belongs to the current channel. It ignores chat messages, recent
items, favourites and disabled controls. [Kick's chat guide](https://help.kick.com/en/articles/14994494-how-to-use-kick-chat-as-a-viewer)
explains which emotes travel across channels.

On Kick the page uses its own website session. Changing the channel, connection
or session during a request discards the result. This keeps containers and
private windows separate. For a Kick chat linked on Twitch, the background uses
the default browser session. Personal Kick sets stay out of the shared cache.

Kick collectibles belong to the viewer. On Kick they appear between the current
channel and the other channels. On Twitch they appear with personal unlocks. Emotes
from other channels are grouped by channel name. A collectible that turns up in a message before the list
has loaded is labelled by guesswork — a message carries an emote's id and its name and says
nothing about which set it came from — and the list corrects it when it lands, picture included.
That last part matters: a message names its own emote id, so anybody in the room can bind any
picture on Kick's CDN to any name by typing it, and keeping that picture under a corrected label
would hang a stranger's choice of image under this viewer's own collectibles.

Asking the page also covers the older reason it existed. Kick sits behind Cloudflare, which can
refuse a request that did not come from a browser tab, and the worker is not one — so when the
worker's request comes back empty the page's own fetch is what fills the picker at all. A page
with no Kick session of its own does not make that second request when the worker already brought
back a list: there is nothing it could add, and it would only hand the same thing back to be
written to the cache again.

None of the personal half is written to the emote cache. That cache is keyed by the account
connected in settings, which is not the account kick.com is signed in as and is empty for everyone
who connected none — so a collectible kept there would be offered to whoever opened the channel
next, who does not have it. What is remembered is the answer a stranger gets, which is the same
answer for everybody.

## Moderating

**Twitch message pins:** if you moderate the Twitch channel, hover a message and
choose **Pin** to pin it for five minutes. The username menu also offers
**Pin this message for 5 minutes**, **Pin this message until stream ends**, and
**Unpin this message**. Pins are visible to everyone in that Twitch channel;
a new pin replaces the current one. Unpin applies to the selected message only,
so Twitch refuses it if that message is not currently pinned. A connected Twitch
account with the existing moderation permission is required; Twitch also checks
whether the channel permits that account to pin. No extra scope is requested.
The result appears in Friendly Chat as a feed notice and toast. Twitch draws its
native pinned banner; the overlay's existing **Reveal highlights** setting keeps
native banners visible on the host page. Counterpart pins are not mirrored into
the merged feed, and no local pinned-message history is saved.

**Kick pinning:** use Kick's native chat controls. Its public API does not yet
provide supported pin/unpin actions, so Friendly Chat does not offer a Kick pin
button. YouTube moderator actions remain unavailable.

If you are a moderator or the broadcaster in a channel, clicking a name in the feed adds a
**Moderate** section to the menu: timeout presets, Twitch pin/unpin choices,
delete this message, remove timeout / unban, and ban.

When you moderate a channel, the floating icons also include **Delete** (trash
can), **10-minute timeout** (clock), **Ban** (slashed circle), and **Pin** on
eligible Twitch messages. **Ban** changes to a check mark on the first press.
Press again within three seconds to confirm. Otherwise the button resets.

Turn off *Moderation strip on messages* to hide these shortcuts. Copy and Reply
remain available, and the username menu keeps the full set of moderation
options, including additional timeout lengths and unban.

- The tools appear **per platform**, and only where the platform itself says you hold the badge.
  Moderating Twitch does not put Kick buttons in a Kick viewer's menu. How each platform is asked
  is below, because the two are not alike.
- Actions apply to **the message you clicked**, so deleting removes that line rather than
  guessing at "their last one".
- Timeout presets are 1s, 1m, 10m, 1h and 24h on Twitch. Kick counts timeouts in whole minutes,
  so the 1s purge is not offered there — it would quietly cost the viewer a full minute.
- The worker re-checks the permission before acting, so a stale overlay cannot act on a badge
  you no longer hold.
- Every outcome is written into the feed in plain words, including refusals and why.

Connecting an account is what makes this possible, and the scopes are requested at sign-in
(`moderator:manage:banned_users` and `moderator:manage:chat_messages` on Twitch,
`moderation:ban` and `moderation:chat_message:manage` on Kick). If you connected an account
before this existed, disconnect and reconnect it to pick the new scopes up.

### How each platform is asked whether you moderate

**Twitch says so unprompted.** `USERSTATE` arrives after the join on an authenticated connection
and carries your badges for that room, so the answer is already in the chat socket.

**Kick will only tell the browser session that asks.** Its channel record — the thing the
extension fetches to find the chatroom — describes the *channel*, not the person reading it, so
it can settle exactly one case: the broadcaster, whose name is the channel's name. That is why an
ordinary moderator saw no tools at all. The answer lives at `channels/<slug>/me`, and it is
answered only to the signed-in web session — and only when that session arrives as a bearer
token, the way Kick's own site sends it. A valid OAuth token for Kick's public API is a different
thing entirely and gets `Unauthenticated`; so does the session cookie on its own, which is all a
plain fetch carries, and which is why the answer stayed `401` even when the page was the one
asking.

The session lives in kick.com's `session_token` cookie, which is not HttpOnly. The extension
holds the `cookies` permission so the background worker can read it and send it as the
`Authorization` header Kick reads — one request, and it works from a Twitch tab with Kick merged
in, where there is no kick.com page to ask. The cookie goes to kick.com and nowhere else. When
the worker cannot find out — no cookie, or Kick declining — the content script on kick.com asks
instead, reading the same cookie from the page, which needs no permission at all.

Three things follow, and each one says so in the feed rather than leaving you guessing:

- **Kick answers only about the account signed in to kick.com in this browser.** If that is not
  the account you connected to the extension, the tools stay off — a ban sent as somebody else is
  not a thing to get subtly wrong — and the feed names both accounts.
- **If you moderate but have no Kick account connected,** the feed says so and points at settings.
  The buttons act through that account's token, so there is nothing to offer until there is one.
- **The answer only ever turns the tools on.** Kick documents none of these field names, so they
  are read generously and a "no" is never acted on. A spelling that moves can cost you tools you
  would have had; it can never take away tools you have.

## GIFs in chat

Twitch lets Tier 2 and Tier 3 subscribers post GIFs, from a GIPHY-powered keyboard inside its
emote picker, on channels that have not switched the feature off, one every thirty seconds.

**Seeing them.** A GIF arrives as an ordinary chat message carrying a `gifs` tag: the span of the
message the picture stands in for, GIPHY's id, and the full address of the picture. The overlay
draws it from that tag and nothing else — a giphy link somebody pastes is a link, not a GIF — and
only ever from GIPHY's own hosts over https, because the address is what every viewer's panel
points an `<img>` at and a replayed history line is one nobody watched Twitch write. The picture
is a link to the full-size original. *GIFs in chat* in the settings turns the pictures off and
leaves a small **GIF** link in their place, on the rows already on screen as well as the next
ones. Rows carrying a GIF are marked `fcm-has-gif`, for a moderator looking for exactly those.

**Sending one.** Open the emote picker and click **GIF**. Friendly Chat steps
aside and opens the GIFs tab in Twitch's own keyboard. Twitch decides who can
send GIFs. If the channel has disabled GIFs, the panel explains why you see only
the emote picker.

**Sending one from Kick.** The merged panel already posts to Twitch from a kick.com page, but only
text, and a GIF is not text. The keyboard is the only thing that sends one and it only exists
inside a twitch.tv document, so the button opens one: Twitch's own popout chat for the Twitch
channel this panel is joined to, in a small window beside the stream, marked ↗ to say so before
you press it. That window presses Twitch's picker for you, lands on the GIFs tab, and says across
its top what it is for and which account it will post as — **whoever this browser is signed in to
on Twitch**, which is not necessarily the account you connected here. Nothing else happens in it:
no merged panel, no second chat socket. Pick a GIF, Twitch sends it under Twitch's rules, and it
arrives in the feed on your Kick page as a picture, down the Twitch socket that was already open.
The window requests 900 pixels of height, limited to the available screen, to leave room for
the GIF search field above the picker. Close the window, or press **GIF** again to bring it
back to the front. The Kick page is never
navigated and the stream never stops.

The button is there whenever Twitch chat is connected in the panel, and it never refuses: the tier
this panel knows is the connected account's, the account that actually sends is the browser's, and
they are not required to be the same person. What is known is said in the tooltip; Twitch gives
the real answer in its own words, in its own keyboard. There is no trip the other way — Kick has
no GIFs in chat.

**Your tier.** Twitch reports your own subscription on the channel in the badges it sends with
`USERSTATE` — a Tier 2 badge is numbered 2000 plus the months, Tier 3 is 3000 plus — and, for a
connected account carrying `user:read:subscriptions`, outright from Helix, which is the only
source that knows a founder's tier. The feed says once, on join, how long you have subscribed and
at which tier, the GIF button's tooltip repeats it, and the button lights up in Twitch's colour
once it knows the keyboard will take you. Nothing here enforces the rule — Twitch's keyboard
explains itself to a viewer it turns away — it only saves you a click to find out.

## Connecting accounts

Reading chat never needs an account. Connecting a Twitch or Kick account buys you two things: sending without
touching the page's own chat box, and — the part that matters — **sending to the platform you
are not currently browsing**, so a message can go to Twitch and Kick at once.

- **Twitch** uses the implicit grant, so a client id is all it needs — which is why its
  application has to be registered as a *public* client.
- **Kick** uses OAuth 2.1 with PKCE. Its token exchange requires a client secret, so the code is
  exchanged through the same Cloudflare Worker the desktop app uses; the secret stays on the
  worker and never reaches the browser. Kick needs no setup.

**Neither client id is written into this extension.** Both are asked for at sign-in, from the
same worker. For Kick that is a correctness argument — the worker holds the matching client
secret, so only the worker knows which application that secret belongs to, and a copy here could
only go stale. For Twitch it is a maintenance one: a client id is public by design (it travels in
the authorise URL and on every Helix call, so anyone running the extension can read it off their
own network tab), but an id written into the source is pinned there until every install has taken
an update, while one held by the worker can be rotated in a minute. If you have registered your
own Twitch application because Twitch refused the sign-in, put its id in the extension's options
page and it wins outright — the proxy is not asked at all.

Tokens live in `chrome.storage.local`, never in `storage.sync`, so they are not replicated across
your browsers — in Chrome and Firefox alike. Kick tokens refresh silently; a Twitch implicit token
cannot be refreshed, so when it expires the overlay says so and asks you to reconnect.

A connected Twitch account is also checked with Twitch when the background starts and every hour
after that, which Twitch requires of every app holding a viewer's token. It is how the extension
learns that the account was disconnected from Twitch's own settings, rather than finding out when a
message is refused. Only Twitch saying the token is no good forgets the account; Twitch being
unreachable does not.

### Where each browser's sign-in comes back to

A sign-in window ends by sending the browser to a redirect URL, and each browser only picks up
the one it made for the extension itself — which is different in Chrome and Firefox, because
Chrome's comes from the extension's ID and Firefox's from a hash of the add-on's:

| Browser | Redirect URL |
| --- | --- |
| Chrome | `https://bbjieacidkcngofgddlfipiajcchdaik.chromiumapp.org/` |
| Firefox | `https://91e887612fc28278646a28c0b1f4cceded6586a2.extensions.allizom.org/` |

**Twitch** sends the sign-in straight back to that address, so the Twitch application lists both
of them — one application can hold several redirect URLs. Ordinary *Settings → Accounts*
keeps these setup details out of view. A redirect-related sign-in failure shows the address
needed to diagnose that failure, with Firefox-specific guidance where applicable.
`node tools/pack.js` prints the Firefox address whenever it builds a Firefox package. If you
registered your own Twitch application, it needs the address for each browser you sign in from.

In Firefox a Twitch redirect nobody registered does not fail with an error. The sign-in window
simply sits on a page that will not load, and all Firefox ever reports is that the window was
closed. So in Firefox, a closed Twitch sign-in is answered with the URL to register, alongside
saying it was closed — the one thing actually known.

**Kick** has three ways back, under *Where Kick returns after sign-in* in the options page, and
Firefox has two of them:

- **Reuse the desktop app's URL** (the default) works the same in both. A tab opens on Kick's
  sign-in, Kick sends it to `http://localhost:8080/friendly-chat.html`, and the extension reads
  the code off the tab's address; nothing has to be listening there. Firefox only tells an add-on
  a tab's address when the add-on is allowed that site, though, so this needs *localhost* allowed
  under *Site access*. Taken back, the sign-in says so straight away instead of waiting for an
  address it will never be shown.
- **Via the proxy worker** works in Firefox too, with a proxy recent enough. Firefox will not open
  a sign-in window for a link whose `redirect_uri` is not the add-on's own address, and the proxy's
  `/kick-callback` is not, so in Firefox the sign-in starts at the proxy's `/kick-authorize`
  instead, which adds Kick's client id and the callback itself. A proxy deployed before that
  existed says nothing about it in `/kick-config`, and the sign-in then asks for it to be
  redeployed rather than failing somewhere less clear. See [Deploying the proxy](#deploying-the-proxy).
- **Straight back to the extension** is not offered in Firefox, and shows as *(not in Firefox)*.
  It needs the browser's own address registered with the Kick application, Firefox's is not
  Chrome's, and Kick's documentation describes only one redirect per application. A backup from
  Chrome that chose it signs in the default way in Firefox, and the choice is left as it was, so
  the same file still means the same thing back in Chrome.

## Backing your settings up

The options page has an **Export to a file** button, and an **Import from a file** button beside
it. The file holds every setting, your favourite emotes, the channel links, where each channel's
messages go and where you dragged the panel.

It exists because of how Chrome treats an unpacked extension. Storage belongs to the extension,
and Chrome deletes it when the extension is removed — so "remove it and load it again", which is
an ordinary way to update one, takes the favourites with it. Replacing the files in the folder and
pressing reload does *not*, because the ID never changes and the storage is still there. The
difference between those two is invisible while you are doing it and total afterwards, and nothing
in an extension can prevent the first one. `storage.sync` covers some of it, but only for
somebody signed into Chrome with sync switched on.

Firefox is kinder and stricter by turns. A signed install is updated in place, under an ID that
never changes, so updating never touches storage at all. But removing the add-on deletes it, and
a temporary add-on loaded from `about:debugging` loses it every time Firefox restarts, which the
options page says there. `storage.sync` in Firefox only syncs for somebody signed in to a Mozilla
account with *Add-ons* ticked among the things Sync keeps; for everyone else it stays on the one
computer, and the file is the only copy that can leave it.

**Account sign-ins are not in the file.** Tokens are per-device credentials — it is why they live
in `storage.local` and never in `storage.sync` — and a file you might mail yourself is
not where one belongs. Importing never signs you in anywhere.

Importing asks first, and says what the file contains before it replaces anything. A section the
file does not mention is left alone rather than emptied, so restoring a settings-only backup does
not delete the channel links found since. Every value is checked against the type of its own
default on the way in: a key this build does not recognise, or a boolean written as a word, is
dropped rather than applied — the file is text, and anybody can edit it. Open overlays pick the
new settings up without a reload, because an import writes through the same path a settings change
does.

## Where the data comes from

Chat, history and emotes come from Twitch, Kick, optional embedded YouTube chat,
and the emote services, with no Friendly Chat chat relay in between. Signing in is
the exception: which application Twitch/Kick signs in against,
and Kick's token exchange and refresh, go through the Cloudflare Worker — see
[Connecting accounts](#connecting-accounts).

| What | Source |
| --- | --- |
| Twitch chat | `wss://irc-ws.chat.twitch.tv` — anonymous `justinfan` login |
| Twitch live state, metadata, badges | `gql.twitch.tv`, using Twitch's own public web client id |
| Twitch history | `recent-messages.robotty.de` (the service Chatterino uses) |
| Kick chat | Anonymous Pusher subscriptions; current app key/cluster from `web.kick.com/api/v1/realtime/...` after the legacy application is retired |
| Kick channel, live state, history, emotes | `kick.com/api/v2/...` and `kick.com/emotes/...` |
| Optional YouTube live discovery | Public YouTube channel/video pages, fetched without credentials after site access is granted |
| Optional YouTube reading and sending | Two attached `youtube.com/live_chat` frames using YouTube's normal page requests and browser-permitted session |
| Third-party emotes | 7TV, BetterTTV, FrankerFaceZ |
| Sending, when an account is connected | `api.twitch.tv/helix/chat/messages`, `api.kick.com/public/v1/chat` |
| Cheermotes, so a Cheer draws as one | `api.twitch.tv/helix/bits/cheermotes`, on join |
| Which application to sign in against | the Cloudflare Worker's `/twitch-config` and `/kick-config`, at sign-in only |
| Kick sign-in: the token exchange and each refresh | the Cloudflare Worker's `/kick-token` and `/kick-refresh`, which hold Kick's client secret — plus `/kick-authorize` and `/kick-callback` when Kick returns through the proxy |
| Whether a newer release exists (unpacked Chrome build) | `api.github.com`, every six hours; Chrome Web Store builds use browser-managed updates instead |
| Updates to the signed Firefox add-on | fetched by Firefox itself from `github.com/JRBlaze/FriendlyChatExtension/releases/latest/download/updates.json` |

Twitch/Kick reading does not require connecting an account. Ordinary public Kick
requests omit credentials; permission-checked Kick moderation/standing requests
can use the site's session cookie. YouTube embeds may use browser-permitted cookies,
and its sending requires a signed-in native composer. Settings and saved channel
links are stored by the extension; connected Twitch/Kick tokens stay in
`chrome.storage.local`. See [Privacy](PRIVACY.md) for storage, services and retention.

## Architecture

```
manifest.json      Chrome's manifest; Firefox's is generated from it by tools/pack.js
src/
  shared/          loaded by BOTH the background and the content script
    namespace.js     the single FCM global everything hangs off, and FCM.BROWSER
    constants.js     endpoints, limits, defaults, reserved URL segments
    util.js          escaping, settings storage, system-message formatting
    irc.js           Twitch IRCv3 line/tag/emote-position parsing
    kick-events.js   Pusher event names -> readable summaries
    emote-parsers.js Kick emote payloads, 7TV url building
    youtube.js       YouTube input parsing and bounded message validation
    youtube-links.js saved YouTube channel-link validation
  background/      extension-managed network sessions: Chrome's service worker,
                   Firefox's event page
    service-worker.js  per-tab sessions, the port protocol, live polling; in
                       Chrome it loads everything else with importScripts, and
                       that call's list is what Firefox's background.scripts
                       is generated from
    twitch-source.js   IRC socket, reconnect/backoff, history
    kick-source.js     Kick Pusher socket, current app discovery, reconnect/backoff, history
    discovery.js       platform lookups, badges, counterpart matching
    emotes.js          third-party emote providers
    auth.js            Twitch implicit + Kick PKCE sign-in, token storage
    youtube-lookup.js  public YouTube channel and live-video resolution
    youtube-links.js   local saved-link operations
    youtube-relay.js   role-bound host/reader/sender bridge and optional access
    youtube-onboarding.js one-time install/update introduction
    send.js            posting a message to Twitch/Kick chat APIs
    profile.js         who a chatter is: join date, follow date, sub length
    emote-cache.js     last visit's emote lists, so a channel you have been
                       in before has them on arrival
    updates.js         the release check and toolbar badge; off in browser-managed
                       Firefox and Chrome Web Store builds
  content/         everything that touches the page
    boot.js          channel detection, SPA navigation, the port
    overlay.js       the shadow-DOM panel, prompt, targets and settings sheet
    compose.js       emote picker, : and @ autocomplete, favourites, the
                     username menu
    emote-input.js   the message box: draws emotes as they are typed, and
                     presents an input's interface over a contenteditable
    native.js        the site's own cards, balances and menus: measuring,
                     reading and driving them
    render.js        message tokenising and row building
    feed.js          the batched, bounded message feed
    sites.js         per-site selectors, the native composer and the
                     bits/points controls
    overlay.css
    youtube-source.js attached reader/sender frame lifecycle
    youtube-reader.js bounded native chat capture inside marked frames
    youtube-send.js   user-triggered native sends and result checking
    youtube-access.js Firefox embedded sign-in access setup
    youtube-controls.js add/remove/link controls and current-visit capture
    youtube-suggestions.js permitted live-channel suggestions
  youtube/         optional access introduction and setup page
  options/ popup/  settings, account controls and YouTube access cards;
                   Firefox also has the required-host Site access section
tools/
  pack.js          builds the packages: --target chrome|firefox|all, and
                   --unpacked <dir> for a folder to load straight from disk
  release.js       what a release run does and in what order: check the
                   packages, sign the Firefox one, draft, upload, publish
tests/
  run.js           offline test suite
  background.js    boots the real background with the platforms stubbed,
                   either the way Chrome loads it or the way Firefox does
  load-background.js  the two ways: importScripts in a service worker, or
                   Firefox's background.scripts one after another in a window
  endtoend.js      the real content script against the real background
  harness.html     the overlay against a mock channel page (?browser=firefox)
  options-harness.html  the real options page over stubbed storage
                   (?browser=firefox&grants=...)
  contrast.js      WCAG AA auditor, run from the harness or either page
cloudflare-worker.js   the token-exchange proxy and client-id source, deployed separately
wrangler.toml
.github/workflows/
  tests.yml        the suite, on every pull request and push to main
  release.yml      runs tools/release.js when a v* tag is pushed
```

### One background, loaded two ways

Chrome runs the background as a service worker. `service-worker.js` is the one file its manifest
names, and it pulls in everything else with a single `importScripts` call, listing the shared
modules and the background ones in the order they have to run.

Firefox runs no extension service workers. Its background is an *event page*: a window, with no
`importScripts` to call, loading each file its manifest lists under `background.scripts` in turn.
That list is not written anywhere by hand. `tools/pack.js` reads it out of the `importScripts`
call itself and puts `service-worker.js` last, so the two browsers cannot drift into loading
different files, or the same files in a different order — and the call is guarded with
`typeof importScripts === 'function'`, so that by the time Firefox reaches `service-worker.js`
the files it would import are already loaded. `manifest.json` stays exactly Chrome's; the Firefox
package carries a manifest generated from it, and only that file differs between the two.

Being a window is not free. Every background file's top-level names share a scope with the
window's own, so none of them may be called `window`, `document`, `location` or `top`, and the
`firefox` suite checks that no two files declare the same name either.

Which browser the code is in is read from the extension's own address, `moz-extension:` in
Firefox, and is `FCM.BROWSER`. It is never guessed from whether a `browser` global exists: Chrome
has had one of those too, since 148.

### Reading redemptions off the page

Almost everything in the feed arrives over a socket. Channel point redemptions are the exception,
and only some of them.

A reward that asks the viewer for a message is delivered over IRC as an ordinary `PRIVMSG` with a
`custom-reward-id` tag. Those have always been in the feed. A reward that asks for nothing — most
of them — is not sent over IRC at all: Twitch's own web client draws that line from a private
live-update channel, and the public API for redemptions only answers to the broadcaster's own
token, so there is nothing to subscribe to for a channel you are merely watching. The only copy of
that event in the tab is the one the site has already painted.

So `src/content/native-events.js` reads it back, and is written to fail closed at every step:

- Twitch only, and only while the panel is showing the very channel the page is. Reading one
  channel's page into a feed joined to another would be worse than the row being missing.
- Only lines the site marks as a notice, and only those carrying no chat message of their own —
  a reward with a message is already in the feed from IRC, and twice is not an improvement.
- Only lines that say a redemption happened. Subs, resubs, raids and watch streaks are drawn as
  notices too, and every one of them arrives as a `USERNOTICE` with the platform's own structured
  fields, which is a better source than words read off a screen.

The last of those is why nothing there tries to be clever about wording. If the site is not in
English, or Twitch rewrites the line, this finds nothing and the feed is exactly as complete as it
was before. It can go quiet; it cannot start inventing rows.

Watch streaks themselves no longer need this: since mid-2026 Twitch sends them over IRC as a
`USERNOTICE` of their own (`msg-id=viewermilestone`, `msg-param-category=watch-streak`, with the
count in `msg-param-value` and the channel points paid in `msg-param-copoReward`), and the feed
draws them from those fields. A modiversary arrives the same way. Any notice this has never heard
of is drawn from Twitch's own `system-msg` rather than as "somebody triggered something".

### Share reminders read off the page

The other thing Twitch draws in its own chat that never reaches a socket is a prompt for *you*
and nobody else: share your watch streak, share your resub — the card that says how long you
have been subscribed and offers to tell chat. Those are private to the signed-in session, are
sent to no one, and sat under the panel where they could not be seen.

The same watcher reads them, on the same terms, with one extra rule: a block of text only counts
as a prompt when it carries Twitch's own affirmative **Share** button. Labels such as
**Don't Share** are dismissal controls and are never selected. A chat line has none, a notice about
somebody else's streak has none, and the button is the whole test. The row that appears in the
feed says what Twitch asked, tagged *FOR YOU*, and offers three things:

- **Share** presses Twitch's own button, and the panel steps aside in case that opens a box to
  type a message into — a resub share does. Nothing is shared by the overlay itself.
- **Show me** steps the panel aside for twenty seconds and scrolls Twitch's own prompt into
  view, for anyone who would rather read it there.
- **×** hides the reminder.

The message list is watched for a prompt drawn as a row, and the rest of the chat column is
looked over every couple of seconds for one drawn above the composer instead. Each native Share
action produces one reminder, even when Twitch changes its wording, redraws its button, or chat
temporarily reconnects. Stream/watch streak counts and resub month counts identify the same
milestone across those redraws; different milestones still get their own reminders. Existing
reminders follow replacement native buttons. Reminder identities stay in memory for this
page/channel, with a bound of 200 text identities; a fresh page/channel starts fresh.
*Twitch share reminders* in the settings turns all of it off. This reader runs only on Twitch.

### Why the sockets live in the service worker

Twitch and Kick reconnect automatically after a dropped connection, with delays
from two to thirty seconds. After ten failed retries, that platform pauses for
five minutes before starting another retry cycle; its system row reports the
pause, and reconnecting from the overlay retries immediately. Leaving the chat
or changing channels cancels its pending retries. The other chats keep running.
If Kick retires its legacy Pusher application, the extension automatically asks
Kick for a current Pusher application and immediately switches to that public
app key and cluster. Pusher supports extension origins; Kick's alternative
Centrifugo service currently rejects them. Setup omits account credentials,
rejects redirects and has a ten-second deadline. The random reader identifier
stays in background memory for this tab session. Each migrated retry asks for
fresh connection details. Pusher sends heartbeats every 25 seconds or sooner
and closes after a thirty-second response deadline. Leaving or replacing a
chat cancels setup and heartbeat work.
The green Kick label on an ordinary system row names the platform; a red Kick
label marks an actionable error in that platform. Routine disconnect and retry
messages stay out of the feed; the connection chip still shows their state.
YouTube uses its own embedded reader: it retries after two, four and eight seconds,
then takes the same five-minute pause. Thirty seconds of connected reading resets
its retry counter. Each restart checks site permission again and uses fresh frame
identifiers; it never replays a sent or uncertain message. Add chat retries now,
and Remove YouTube or leaving the host channel cancels recovery.

Both WebSockets and every REST call run in the background worker, not the content script. A Kick
socket opened from a `twitch.tv` tab is a cross-origin connection that only the extension's host
permissions can make, and running there also puts the connections out of reach of the host page's
`connect-src` policy. The content script holds one long-lived `chrome.runtime` port, pings it
every 20 seconds to keep the worker alive, and re-issues its joins if the worker is ever recycled.

The same is true of Firefox's event page, which is where the sockets live there — and staying
alive is harder for it. Firefox puts an event page away after thirty seconds without an *event*,
and an open WebSocket is not one, however busy it is; a message arriving on the port is, which is
what the ping is for, but a background tab's timers are slowed down, so the ping cannot be the
only thing holding the page up. So while any tab has a session, a heartbeat alarm fires as well:
every thirty seconds in Chrome, and every fifteen in Firefox. An alarm firing is an event, Firefox
sets no shortest period for one, and thirty seconds there would be a race with the very timer it
is meant to beat. With no sessions left the alarm is cleared and the page is allowed to go. If
Firefox puts it away anyway, the port closes and the content script reconnects and replays its
joins — the same recovery a recycled Chrome worker gets.

### How the overlay is sized

The panel is `position: fixed` and its box is set from the chat column's own
`getBoundingClientRect()` every sync, so it is the same width and height as the chat underneath
rather than a fixed guess. It carries no minimum width or height of its own, which means a
narrow chat column gets a narrow overlay.

Finding that column is done in two ways. Each site's known chat-column selectors are tried
first. If none of them match — which is what happens whenever Twitch or Kick renames its
markup — the message list is located instead (a far more stable target) and the overlay climbs
up from it to the outermost ancestor that is still the same width. That ancestor is the chat
panel as the site draws it: header, messages and composer, and nothing of the page around it.

A sync that finds nothing keeps the last box that worked rather than jumping, so a re-render or
an ad break does not throw the overlay across the screen. Placement is re-checked on resize, on
scroll, by a `ResizeObserver` that re-attaches whenever the site swaps the chat node out, and by
a 500 ms poll for the layout changes that fire no event at all.

Dragging or resizing the panel by hand switches placement off and is remembered per platform
across reloads, so there has to be a way back: a reset button appears in the title bar the moment
you move it, there is a *Reset* in the overlay's settings under *Overlay*, and double-clicking
the title bar does the same. All three put the panel back over the chat column at the size it
first opened at.

### Finding the cards above chat

Twitch has hashed the class names off every wrapper around its highlight stack — there is no
`community-highlight-stack` to match on any more — and Kick's are generated Tailwind. So the
cards are found by position instead.

The message list is the anchor, because it is the one element on either site that has kept a
name. The search climbs from it until it reaches the first level where a sibling sits *wholly*
above or *wholly* below it, which is the level where both sites place their cards and their
composer. Everything above that line is the card block; the overlay starts at its bottom edge.

Most things overlapping the list are skipped rather than counted, which is what keeps the
absolutely-positioned layers both sites park over their messages — Twitch's viewer card, the
jump-to-bottom pill — from being mistaken for cards.

The exception is Kick's pinned message, which is drawn as a banner over the top of the messages
rather than pushing them down. That is still a card the overlay must not cover, so a sibling
overlapping the list counts as one when three things hold: it hugs the top of the list, it covers
less than half of it, and it actually has something in it. The last of those matters more than it
sounds — Kick keeps that banner slot in the page permanently and empty, where its own padding
still measures about 12 px, and counting it would have cost a strip of feed on every channel for
nothing.

The site's own chat stays visible underneath the overlay. The former **Hide the site's
own chat** setting has been removed from All Settings and the overlay settings sheet.
Older saved values are ignored, and older backups still import their supported settings.
The overlay continues to leave room for native cards and notifications and to step aside
for native menus.

### Claiming the bonus

The overlay never grants anything itself. It holds no token that could, and the rules — which
reward costs what, which are paused, which need text typing in — belong to the platform. So the
whole action is a press on the site's own claim control, the same one a person would press.

Two things matter when something presses a control on somebody's behalf.

**The right control.** The extension automatically presses only a named claim
control. On Twitch a recognised bonus icon without a label can still be claimed
manually. Kick requires a named claim control for either action.

**Once.** The press is held down by a flag that only clears when the control goes away, so a chest
that does not respond is pressed once rather than twice a second, and the next chest is still
claimed.

It runs on the same 500 ms tick as everything else, and deliberately not as part of the balance
bar's own render — that stops the moment the panel is hidden or collapsed, and somebody who has
collapsed the panel to watch has not stopped wanting their points.

Kick's half is written the same way and has not been seen working, because it is not clear Kick
draws a periodic bonus at all. The adapter looks for one by accessible name; if Kick does not
draw one, nothing is found, nothing is pressed, and nothing appears in the panel.

### Popping the panel out

Click the title-bar pop-out button to move this tab's panel into a separate chat window. Open
another stream in another tab and pop that chat out too: ordinary windows do not replace one
another. This works on supported Chrome and desktop Firefox versions without Document PiP.
If the browser blocks the window, allow pop-ups for the source site and try again.

The popup uses a local same-origin Blob document. Its address starts with `blob:`
and includes the source site and `#friendly-chat/<platform>/<channel>` instead of
`about:blank`. It is temporary and cannot be bookmarked or shared as a chat page.
Only the existing overlay element moves into it;
the content script, connections, draft and native-composer handlers remain owned by the source
tab. No second chat session or account connection is created. Keep that tab open. Closing the
popup, hiding the overlay, navigating the source tab or switching channels returns or tears
down that panel; other source tabs and their windows are independent.

Shift-click the button to request an always-on-top
[Document Picture-in-Picture window](https://developer.chrome.com/docs/web-platform/document-picture-in-picture).
That optional mode still follows the browser's single-PiP limit. Browsers without the API open
an ordinary window instead. Normal windows do not stay above other applications automatically.

While popped out, placement stops following the page's chat column. Balances, native sending
and redemptions still use the source page. Closing the window returns the same panel and draft
to that page.

### The channel chips

The chips naming the two connected channels have a row of their own, under the title bar.

They used to sit *in* the title bar, between the MERGED mark and the buttons — a strip about 130px
wide once those two have taken their share, for two chips that want rather more than that. There
is no arrangement of that strip that works: painting over the buttons and truncating the names are
the only two outcomes available, and both are worse than the row being one line taller.

So the constraint is removed rather than managed. Across the full width of the panel two ordinary
names sit side by side; two long ones wrap onto a second line. Nothing is ellipsised and nothing
is clipped at any width, which is the point — a channel name that has been cut off is not a
channel name, it is a guess.

One CSS detail earned a mention. Letting the name wrap *inside* a chip, for a panel dragged
narrower than a single name, has to use `overflow-wrap: break-word` and not `anywhere`. The two
break text identically and differ only in what they claim the element's smallest possible width
is — `anywhere` says one character, which let the chip collapse to a narrow column and stack its
name down the panel, 300px tall for a name that fits comfortably on one line.

### Which chats a message goes to

The Twitch/Kick *Send to* chips are remembered per channel, in `storage.local`,
under their own key. YouTube's explicit off/on choice is also remembered per host
platform/channel, separately under `fcm_youtube_send_targets_v1`. Reloading,
reconnecting, or selecting a different YouTube source/account does not reset it.
With no saved choice, YouTube is selected when its signed-in composer becomes
ready. Up to 200 host-channel choices are retained, with the oldest dropped when
another is saved. These YouTube choices do not sync or enter portable backups;
account labels remain in memory only. A saved on choice never bypasses readiness
or the requirement to press Enter, Chat or Send.

Both halves of that are deliberate. Settings live in one blob that is broadcast to every open tab
the moment any part of it changes, and every overlay re-reads the whole thing when it arrives —
which is exactly how picking *Kick only* on one stream re-picked it on every other stream already
open. And a choice about one channel is a choice about that channel, not a preference to
replicate to a person's other devices.

So an overlay reads its channel's entry once, on mount, and after that only its own chips change
it. A channel that has never been given one starts from the default, and a broadcast started by
another tab is allowed to change anything except this. The map is capped at 200 channels, oldest
dropped first.

### The profile the streamer never asked for

Kick draws a channel two ways. A visitor arriving at a live one gets the player and the chat; the
profile — Home, About, Videos, Clips, Schedule — is what an offline channel gets. The streamer is
the exception: Kick hands them their own profile whether or not they are live, so the one person
who cannot watch the stream by typing its address is the person sending it.

Kick's own way across is a *Watch now* button in the card floating over the collapsed player, and
pressing it swaps the profile for the player without touching the address. So there is nothing to
navigate and nothing to reload — the overlay finds Kick's button and presses it, once, on arrival.

Three things have to hold, and each one is a reason not to press:

- **The address is the channel itself.** `/name/about`, `/name/videos` and `/name/clips` are pages
  someone asked for by name, and taking them to the player instead would be taking away what they
  chose.
- **The profile is what is on screen.** The button stays in the page after the swap, sized and
  all, so it cannot report its own success. The tab strip going is what says it worked.
- **The button is there at all.** Kick only draws it while the channel is live, which makes its
  presence the liveness test as well as the control. Nothing has to ask an API whether to bother,
  and an offline profile is left exactly as it is.

Finding it is a matter of telling it from the video's own play control, which carries the same
`data-ds-icon="Play"`. What separates them is a label: the button in the card says what it does,
and the one in the player is an icon and nothing else. Matching on the icon rather than on the
words is what keeps this working in a language other than English; the words are still preferred
where they are there.

It is pressed once per arrival and then not again. Someone who goes back to their profile of their
own accord is left there, and a press that changes nothing — because Kick rewired the button —
stops too, because a page that fights whoever is using it is worse than one that gave up.

### Getting out of the way of the site's own menus

Twitch draws its rewards panel inside the chat column at `z-index: 2000`. The overlay sits at
`2147483000`, so a menu opened underneath it would be painted straight over.

So the panel watches for one. Any dialog, menu or balloon that overlaps the panel's box makes it
go `visibility: hidden` and `pointer-events: none` until that element goes away — the menu is
then both visible and usable, and clicking outside it closes it through the panel exactly as it
would without one. The check runs on the same 500 ms tick as placement, and a click anywhere on
the page brings the next few checks forward so a menu you just opened is noticed in under a tenth
of a second rather than half of one.

On Kick, the overlay also watches the visible Channel Points panel while it is standing
aside. Selecting a reward such as Hydrate replaces the tall list with a shorter confirmation
form; the overlay stays hidden for that form too, and returns when the rewards panel closes.

Two things stop that from ever stranding the panel invisible. Anything matching those selectors
that was already on screen when the overlay mounted is treated as the page's own furniture and
never triggers it, so one mismatched element cannot hide the overlay for good; and a "menu" that
nobody has closed in two minutes is written off as furniture too.

### How sending works

The overlay holds no token, so a message you type is handed to the page's own chat box and goes
out as the account already signed in there.

That is harder than it sounds. Neither site uses a plain `<input>`: Twitch's composer is Slate
and Kick's is Lexical, and both keep their own model of the text, so writing to the DOM changes
nothing they will read back. The send path therefore tries a sequence of insertion routes — a
real `paste` event carrying a `DataTransfer` (which both editors handle), then `execCommand`,
then a `beforeinput`/`input` pair, then a direct write for a plain contenteditable — and reads
the box back after each one to see whether the text actually took.

Driving that box means moving focus into it, so where focus was is captured first and handed
back the moment the message is away — otherwise the caret is left in the page's own chat box,
which the overlay is sitting on top of, and the next thing you type goes somewhere you cannot
see. The overlay's input is refocused after every send for the same reason, including when you
click Chat or Send.

It then clicks the site's send button if there is one, or presses Enter, and watches the composer
until it empties. An empty composer is the site confirming it accepted the message; anything still
sitting there after two and a half seconds means it did not go out, and the overlay says which of
those happened rather than reporting a silent success. Failed text is put back in the overlay's
input so it is not lost. An ordinary message that has not moved after the first third of a second
gets one more Enter, in case the box took the text and did nothing with it.

**A Cheer is watched, never nudged.** Twitch validates the Bits on its own server before it clears
its box, which takes longer than words do — a fixed fifth of a second used to call that a failure,
put the Cheer back in the overlay's box and say it had not been sent, for a Cheer that had. So a
Cheer gets the full wait and no second Enter, because a second Enter on a message that spends Bits
can spend them twice. If Twitch still has not said, the feed says so and the text is *not* put back:
pressing Send again on a Cheer that may already have gone out is the one mistake worth designing
away, and your own Bits balance is the answer.

If you have turned on *hide the site's own chat*, the composer's subtree is un-hidden for the
duration of the send and re-hidden afterwards — a hidden element cannot be focused or typed into.

### The GIF errand

A GIF is the one thing that route cannot carry, so it takes a different one. Pressing **GIF** on a
page that is not Twitch opens `twitch.tv/popout/<channel>/chat#fcm-gif` as a window, named
`fcm-gif-<channel>`. The extension's own content script is already matched on that address —
`/popout/<channel>/chat` has always counted as a channel page — and it recognises the window as an
errand from two places: the mark on the address, and the window's name. The name is the one that
matters. Twitch is a single-page app whose router may rewrite the address before a content script
at `document_idle` ever reads it, while a name given by `window.open` survives that and a reload.
Both are cleared the moment they are read, so reloading the window is an ordinary visit.

Recognising it is a `return` before anything else happens. No port is opened, so the worker never
makes a session for that tab and never opens a second Twitch socket for a channel this browser is
already reading; no panel is mounted, so nothing covers the composer the window was opened for. All
it does is draw one banner in a shadow root of its own, wait up to twenty seconds for Twitch to
draw a chat box — a window opened from cold is a page load, not a React frame, and pressing at
mount finds no picker at all — and then call the same `openNativeGifKeyboard` the button on a
Twitch page calls, with longer to find the GIFs tab.

Nothing comes back. The two windows never talk: one holds a handle on the other only so that a
second press raises it instead of reloading a GIF out from under you, and no message is ever
listened for. The GIF returns the way every other subscriber's does — down the Twitch socket the
original tab's session already holds, as a `PRIVMSG` with a `gifs` tag, drawn by the code that has
always drawn them. That is the receipt, and it is a better one than a status line: it is the actual
picture, in the actual merged chat.

### Several streams at once

Every session in the background worker is keyed by tab id, so two channels open side by side
each keep their own sockets, their own joined channels and their own counterpart state. A
message that arrives on one tab's socket is posted only to that tab. Closing one tab drops that
tab's sockets and leaves the others running. Two tabs on the *same* channel deliberately keep
separate connections rather than sharing one, so leaving in one tab cannot cut the other off.

The lookup caches (channel records, live state, Twitch's global badge list) *are* shared across
tabs, which is the point: the second tab on a channel costs no extra requests.

### Why the overlay is in a shadow root

Twitch and Kick both ship large, aggressive stylesheets. A shadow root means the page cannot
restyle the overlay and the overlay cannot leak styles onto the page. The panel is positioned
`fixed` and synced to the chat column's bounding box rather than being inserted into the site's
DOM, so nothing in the page's layout or stacking contexts has to be fought with.

## Development

Open-issue regressions: `node tests/run.js issuefixes` (also included in the full suite).
Optional isolated browser checks use an existing Playwright install:
`node tests/issue-fixes-browser.js <artifact-directory>`; set `FCM_PLAYWRIGHT_PATH` if it is
outside normal Node resolution. Every nonlocal request is blocked. These run the actual UI in
Chrome, with Chrome and simulated Firefox harness modes; they are not live-site or native
Firefox verification. Coverage: `node tests/issue-fixes-coverage.js <node-output.json>
<artifact-directory>/browser-coverage.json`. The gate derives changed JavaScript lines from the
working diff and requires current browser sources. It measures changed executable lines,
functions and V8 ranges, not whole-repository coverage. CSS layout has rendered geometry checks.

Update/display regression tests: `node tests/run.js updatedisplay`. Dependency-free coverage
for the new update and preference logic: `node tests/update-display-coverage.js <node-output.json>`.
Pass raw Chromium Playwright JS coverage as a third argument to also measure the changed overlay
bindings: `node tests/update-display-coverage.js <node-output.json> <browser-coverage.json>`.
The report measures executable lines, functions, and V8 execution ranges in the changed behavior;
it is not whole-repository coverage. The normal full suite includes the update/display tests.

```bash
node tests/run.js
```

2600+ assertions, no network. It drives the real parsers with real payload shapes: IRC lines with
tags and emote positions, Kick Pusher events, emote sets from every provider, and the
counterpart matcher against stubbed platform APIs — including the cases that matter most, like a
manual mapping beating a same-name guess and a failing emote provider not taking the others down.

`tests/background.js` boots the **real service worker** with `chrome.*`, `WebSocket` and `fetch`
stubbed, then drives it exactly as a content script does — connect a port, say hello, join
channels, push raw IRC and Pusher frames in, and read back what it posts to the tab. That covers
the handshake order, ping/pong, reconnect backoff, moderation permissions, session teardown and
multi-tab isolation. It boots the background either way a browser does, through
`tests/load-background.js`: as Chrome's service worker with `importScripts`, or, given
`loadPath: 'scripts'` and `browser: 'firefox'`, as Firefox's event page loading
`background.scripts` in order with no `importScripts` to call. `tests/endtoend.js` joins the real
content script to the real background the same two ways.

Two suites exist specifically to break things rather than to confirm they work:

- **`resilience`** feeds malformed and hostile input to everything that renders — truncated IRC
  lines, emote payloads of every wrong shape, 50k-character messages, astral emoji, RTL marks,
  and markup injection through usernames, emote names, emote URLs and badge URLs. Its strongest
  assertion is that every tag in the rendered output is one the renderer itself emits, so an
  injected element of any kind would fail it.
- **`errors`** points the background worker at platforms that are down, slow, or lying: every
  request failing, unparseable JSON, a channel with no chatroom, junk arriving on both sockets,
  and malformed commands from the page.

Run one suite with `node tests/run.js <name>` (
`irc`, `kick`, `render`, `settings`, `compose`, `favourites`, `reply`, `authpages`,
`sites`, `discovery`, `twitchEmotes`, `emotes`, `theme`, `native`, `nativefooter`, `auth`, `send`,
`states`, `resilience`, `errors`, `feed`, `navigation`, `moderation`, `channelswitch`,
`endtoend`, `reload`, `linking`, `multitab`, `background`, `pack`, `rowheight`, `gifs`,
`giferrand`, `cheersend`, `replymention`, `giftab`, `firefox`, `release`, `popup`, `options`,
`emoteinput`).

Five of those are about there being two browsers:

- **`firefox`** is where the Firefox way of doing things is shown to arrive at the same place: the
  manifest `tools/pack.js` generates, the background booted through `background.scripts` posting
  exactly what Chrome's worker posts, `FCM.BROWSER`, the redirect URL, the proxy's
  `/kick-authorize` and what `/kick-callback` will forward to, the fifteen-second heartbeat, the
  release file the update check asks for, and Site access in the background, the badge and both
  harnesses.
- **`release`** runs `tools/release.js` with a stand-in for `gh` and `web-ext` that records every
  command and fails when told to, and holds it to its rules: publishing is the last command and
  never follows a failure, nothing is created without the credentials to sign, a published release
  is only looked at, a draft that already holds the signed add-on is not signed again or uploaded
  again, only a newer version becomes the latest, and each command is handed only the credentials
  it needs. It also runs the update matcher every Chrome build up to v1.20.1 still uses over a
  release's files in every order, which has to find Chrome's zip each time. The packages and the
  signed file are checked against real archives built for the test, and broken in the ways that
  matter.
- **`popup`** and **`options`** run the real pages' scripts, in each browser: the update card and
  what it tells a Chrome user and a Firefox one, the Site access card and section and the rule
  that Firefox only asks from a click, the Kick sign-in choice Firefox cannot offer, and the backup
  text.
- **`emoteinput`** is the caret, which Chrome reads from the shadow root's own selection and
  Firefox from the standard one, before and after Firefox 142 had it — and puts back after an
  emote, a paste or a completion, in the pop-out window's selection once the panel is popped out.

The **`native`** suite covers the part of the overlay that reads the page rather than a protocol:
splitting the message list's siblings into the cards above and the bar below against both sites'
real nesting, reading a balance out of text or an accessible name, driving the site's own buttons
without ever clicking one that is not on screen, hiding the site's chat while keeping its cards,
and the rules that stop a popup from stranding the panel invisible.

To look at the overlay without loading the extension, serve the project root and open the
harness. It mocks a channel page, the `chrome.*` APIs, and — importantly — a *controlled* chat
composer that reconciles the DOM back to its own model the way Slate and Lexical do, with a
switch for which input route it honours. That is what makes the send path testable offline:

```bash
python -m http.server 8123
```

Then open `http://127.0.0.1:8123/tests/harness.html`. The buttons along the bottom push messages,
events and the cross-platform prompt through the real rendering path, resize the mock chat column
to check the overlay tracks it, drop the chat-column selectors to exercise the walk-up fallback,
and fake connected accounts so the send-target chips and the send-to-both path can be driven
without signing in to anything.

The mock page also carries the furniture this version reads and drives. *+ hype train card* and
*+ pinned card* stack cards above the message list, so the panel can be watched shrinking out of
their way and coming back when they clear; *toggle claim bonus* puts a bonus chest in the mock
rewards row; and clicking a balance opens a mock menu at the same `z-index` Twitch uses, so the
panel can be watched standing aside for it. The mock column mirrors Twitch's real nesting,
including keeping the chat header *outside* the chat-room section — that detail is why the header
is not a sibling of the message list and so is never mistaken for a card.

**The options page has a harness of its own**, at `tests/options-harness.html`. It is the
real page — it fetches `src/options/options.html`, stubs the handful of `chrome.*`
calls it makes over an in-memory store, and runs its own scripts in order, so nothing about the
page is reimplemented. It exists for the backup section, where export builds a file out of storage
and import writes one back into it: `window.__store` is the two storage areas,
`window.__lastDownload` is what the last export would have saved, and
`window.__importFile(text)` hands the page a file the way choosing one does. The round trip
that matters — seed, export, wipe both areas, import — is a few lines in the console.

**Contrast is checked from the harness too.** *check contrast* loads `tests/contrast.js` and
reports anything below WCAG AA to the console, measured from the rendered page rather than the
stylesheet so the panel's opacity and any inherited fading are composited in. It works on the
options page and the popup as well — load the script and call `__auditContrast([document])`.
Turn transitions off before measuring: a colour part-way through one reads as its start value,
and in a window that is not compositing it never finishes at all.

**There is a Kick column too**, and *site: twitch* / *site: kick* rebuild the overlay against the
other adapter the way a navigation would, taking the other column out of the layout so that
site's selectors stop matching. It mirrors Kick's real nesting, including the second zero-sized
copy of the chat carrying the same ids — placed first in the document, so the layout-aware
lookups are actually exercised. *kick: leaderboard* fills the slot that pushes the chat down and
*kick: pinned banner* the one that floats over it, which are the two different shapes Kick uses.
Both columns have a composer wired to the same controlled-editor mock, so the send path can be
driven on either site. Setting `window.autoSendResult` answers a send with a canned
per-platform result, which is how the partial-failure and expired-token paths get exercised. Setting `composerMode` in the console to `paste-only`, `beforeinput`, `plain`,
`readonly` or `no-submit` switches how the mock composer behaves, which covers each branch of
the send path.

### Working on the Firefox build

The repository loads in Chrome as it stands — *Load unpacked*, pointed at the repository folder —
but not in Firefox, because its manifest names only a service worker, which Firefox never starts.
So a Firefox build is written to a folder first:

```bash
node tools/pack.js --target firefox --unpacked dist/firefox
```

`--unpacked` takes the folder and no output directory beside it, builds Firefox's package unless
told `--target chrome`, never deletes anything already in the folder, and refuses to write into
the repository itself, which would put Firefox's manifest over Chrome's. It prints the Firefox
redirect URL too. Then open `about:debugging` in Firefox, choose *This Firefox*, press *Load
Temporary Add-on…* and pick `manifest.json` inside that folder. After changing a file, run the
same command again, press *Reload* on the add-on's card there, and reload the Twitch or Kick tab.
The add-on is gone when Firefox restarts, as every temporary one is.

To lint that folder the way a release does:

```bash
npx --yes web-ext@8.10.0 lint --source-dir dist/firefox --self-hosted
```

`--self-hosted` is not optional. Without it the linter assumes a listing on addons.mozilla.org,
where an `update_url` is refused, and fails the package for carrying one. The warnings about
`innerHTML` are expected.

Both harnesses take `?browser=firefox`, which has their stubs answer the way Firefox does wherever
the code can tell — `FCM.BROWSER`, the redirect URL — so the Firefox copy, the disabled Kick
choice and the redirect note can be looked at without Firefox. The options harness also takes
`&grants=twitch.tv,7tv.io`, naming the sites Firefox is letting the add-on use, to show *Site
access* with every other one missing; `grants=` with nothing after it allows none.

Three rules keep the Chrome build what it was while the Firefox one changes around it:

- **`manifest.json` is Chrome's.** Anything only Firefox's manifest says belongs in
  `firefoxManifest()` in `tools/pack.js`, which the `pack` suite holds to what Firefox and Mozilla
  need; the Chrome package ships the file on disk byte for byte.
- **Anything Firefox does differently asks `FCM.BROWSER === 'firefox'`**, and never whether a
  `browser` global exists. The one exception is the update check, which asks
  `FCM.updatedByBrowser()` — whether the running manifest names an `update_url` — because that,
  not the browser, is what decides whether Firefox is updating the add-on.
- **A new host permission has to work through Site access.** Firefox grants host permissions
  when the add-on is installed, and an update that adds one is installed *without* it: nobody who
  already has the add-on is asked, and nothing tells them. Anyone can take any site back at any
  time, too. So a host added to `manifest.json` must never be assumed granted. Whatever depends on
  it has to hold up until the add-on's own request is answered — `FCM.hostAccess()` finds what is
  missing, the popup's *Allow access* card and the options page's *Site access* section ask for it
  from a click, and meanwhile the feed names a missing service and the toolbar badge a missing
  site. The comment on `firefoxManifest()` says the same, at the point a host permission is handed
  on to Firefox. Twitch or Kick allowed only on the address its channel pages are on —
  `www.twitch.tv`, `kick.com`, as Firefox's Extensions menu can leave it — counts as allowed,
  since the overlay is drawn there. And `https://api.github.com/*` is left out of any Firefox
  package that names an `update_url`, because only the update check such a package switches off
  uses it; a Firefox build without an `update_url` keeps it, and one ever shipped as an update to
  installs that lack it would find it not granted.

### Cutting a release

```bash
node tools/pack.js          # -> dist/FriendlyChatExtension-v<version>.zip
                            #    dist/FriendlyChatExtension-v<version>-firefox-unsigned.xpi
```

The archives have **no wrapper directory**. Each opens straight onto `manifest.json`, next to `src`
and `icons`, because Chrome's *Load unpacked* wants the folder the manifest is directly inside
and Windows already makes a folder of its own when it extracts. A wrapper puts the manifest one
level deeper than the install steps say it will be, and the install fails with *Manifest file is
missing or unreadable*. Firefox, and Mozilla's signing, want a package laid out the same way.

That is not hypothetical: v1.18.2 and v1.18.3 both shipped wrapped, because the zip was whatever
the person making the release happened to select and nothing checked afterwards. So there is now
one way to build it and two things that check it — the `pack` suite reads the archive back
through its central directory and asserts what is in it and what is not, and the release
workflow refuses to publish one whose root is not the extension.

Releases are made by pushing a tag:

```bash
git tag v1.2.3 && git push origin v1.2.3
```

`.github/workflows/release.yml` runs the suite, checks the tag against `manifest.json`, builds
both packages and checks them with `node tools/release.js verify-packages`, then hands everything
else to `node tools/release.js publish`, which is where the order below is decided and where the
`release` suite can walk it without a network. A release carries four files:

| File | What it is |
| --- | --- |
| `FriendlyChatExtension-v<version>.zip` | Chrome's package, for *Load unpacked* |
| `FriendlyChatExtension-v<version>-firefox-unsigned.xpi` | Firefox's package, unsigned, for `about:debugging` |
| `FriendlyChatExtension-v<version>-firefox.xpi` | the same package signed by Mozilla, which is what Firefox users install |
| `updates.json` | where every signed Firefox install finds this version |

Bump `manifest.json` and the README's file names together — the Chrome zip and both Firefox files.
The `repo` suite fails if they drift, and the workflow fails if the tag disagrees with either.

**Only Chrome's file may end in `.zip`.** Every Chrome build from v1.11.0 to v1.20.1 finds its
update by taking the first `.zip` on the latest release, in whatever order GitHub lists the files
— and GitHub lists them by name, where a `-firefox.zip` would come first. Those builds are
installed and cannot be changed, and that notice is how their users reach every later version, so
a second `.zip` would hand them Firefox's package, which Chrome cannot run. That is why the
unsigned Firefox package is an `.xpi`. The run refuses a draft holding any other `.zip`, and the
`release` suite puts a release's files to that old matcher in every order.

**Signing.** Mozilla signs the Firefox package *unlisted*: signed, so any Firefox will install it,
and never listed on addons.mozilla.org. The run does it with `web-ext sign --channel unlisted`,
pinned to web-ext 8.10.0, using the add-on's API credentials from the addons.mozilla.org Developer
Hub, kept as the repository secrets **`AMO_JWT_ISSUER`** and **`AMO_JWT_SECRET`**. They reach
web-ext as `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET` in its environment, never on a command line
or in the log, and a run without both is refused before anything is created. They are in no other
command's environment: `web-ext lint` runs without them, and without gh's token, which reaches gh
alone. The package is linted first, with `--self-hosted`; the file Mozilla sends back is checked
for its signature files, the add-on's ID and the version, and compared file by file with the
package it was signed from, before any of it is uploaded. Every file outside `META-INF/` has to
match the package's by checksum and size, except `manifest.json`, which Mozilla writes out again
when it signs (1.21.0's came back without its final newline), so that one is compared by what it
says instead: its key order and formatting may differ, but its content may not — the same keys
and values, every list in the same order, and no key named twice. The two packages are held to
the bytes that were checked, too, and a run whose packages changed on disk in the meantime
uploads nothing.

**Draft first, publish last — and never a release without `updates.json` and the signed `.xpi`.**
Every signed Firefox install asks
`https://github.com/JRBlaze/FriendlyChatExtension/releases/latest/download/updates.json` for its
next version, and GitHub answers with the file from whichever release was published last. A
published release without `updates.json` answers every one of those checks with a 404 for as long
as it is the latest. No harm comes of it — Firefox simply asks again later — but no update gets
through either, to anybody. So the run makes the release as a draft, attaches all four files,
reads the draft back to see them there, and publishes it as the very last thing it does. Anything
that fails before that leaves the draft unpublished, and the previous release still the latest.
That address is written into every install there is, and must never change.

A few rules follow from that:

- **Notes written by hand go on a draft.** Create the release yourself as a draft for the tag
  before pushing it (`gh release create v1.2.3 --draft --notes-file notes.md`), and the run fills
  that draft and publishes it. A release that is already published is refused, with nothing
  changed, because filling it in afterwards is exactly the window the order exists to close: turn
  it back into a draft with `gh release edit v1.2.3 --draft=true` and re-run the workflow.
- **Anything that must not become the latest goes out as a prerelease.** Mark the draft as a
  prerelease before the run, and it is published as one. GitHub never counts a prerelease as the
  latest, so Firefox installs go on reading the `updates.json` of the release that is.
- **Re-running is safe.** Mozilla signs each version once and refuses to sign it again, so a run
  that finds the signed `.xpi` already on the draft downloads that file, checks it — file by file
  against the package the run has just built — and carries on from there, without asking Mozilla,
  and without uploading that file again either: gh replaces a file by deleting the one on the
  draft first, and an upload failing after that would lose the only copy. If Mozilla signed a
  version but the run stopped before the file reached the draft, download it from the Developer
  Hub or from the `signed-firefox-xpi` artifact of the run that signed it, attach it to the draft
  under its release name, and re-run. Only a file signed from the tagged commit's package gets
  through; one signed from other code is refused, and the log says to release the next version.
  The log of a failed run says which of these applies, and whether anything was left behind.
- **An older version never takes "latest" back.** Whether a release becomes the latest is decided
  as it is published, against the release that is latest at that moment: only a newer version
  takes it. A draft for an older version — a stopped run re-run after the next version shipped,
  or two tags whose signing finished in the wrong order — is published without becoming the
  latest, and the log says so, so Firefox installs keep reading the newer `updates.json`.
- **To release again, bump the version.** Once Mozilla has signed a version, nothing different can
  go out under that number, so a fix is never released by moving a tag that has been signed: it
  is the next version.

### Deploying the proxy

The worker in `cloudflare-worker.js` does two jobs: it performs Kick's token exchange, which
needs a client secret an extension cannot hold, and it hands out both platforms' client ids so
neither is written into the source. It is deployed separately from the extension, and the
extension reaches it at the URL in `FCM.DEFAULT_KICK_PROXY_URL` unless the options page names
another one.

Three values live on it, all set as secrets so none of them is in this repository:

| Secret | What it is |
| --- | --- |
| `KICK_CLIENT_ID` | the Kick application's client id |
| `KICK_CLIENT_SECRET` | its secret — the only one that is genuinely secret |
| `TWITCH_CLIENT_ID` | the Twitch application's client id |

From the project root:

```bash
npm install -g wrangler
```

```bash
wrangler login
```

```bash
wrangler secret put TWITCH_CLIENT_ID
```

```bash
wrangler deploy
```

`wrangler secret put` prompts for the value and stores it on the worker; it is never written to
disk here. Secrets survive a redeploy, so the two Kick ones only need setting if they have never
been set or if the Kick application changes. Deploying from this folder replaces the worker
already running under the same name, so the URL does not change and nothing in the extension
needs reconfiguring.

Check it afterwards by opening `/health` in a browser. It reports which of the three values are
set without ever echoing one back:

```json
{"ok":true,"service":"friendly-chat-proxy","kick_client_id":true,"kick_client_secret":true,"twitch_client_id":true}
```

A `false` there is the whole diagnosis. If `twitch_client_id` is false the Twitch sign-in fails
with a message naming the secret to set, rather than failing silently later on.

**Where `/kick-callback` sends a browser back to.** A Kick sign-in made through the proxy returns
to the worker's `/kick-callback`, which passes Kick's answer on to the address the extension named
in the sign-in's `state` — but only to an address shaped like a browser's own extension sign-in
redirect. That is `https://`, then 32 letters from *a* to *p* and `.chromiumapp.org`, which is
Chrome's, or 40 lowercase hex characters and `.extensions.allizom.org`, which is Firefox's, with
nothing after the host but an optional `/`. Anything else gets an error page instead, so the
worker cannot be used to send anybody anywhere else.

**`/kick-authorize` exists for Firefox.** Firefox will not open a sign-in window for a link that
names any `redirect_uri` but the add-on's own, so a Firefox sign-in in proxy mode starts here,
naming none. The worker adds its own Kick client id and its own `/kick-callback`, passes on only
the scope, the PKCE challenge and the state, and sends the browser to Kick — the one place it can
send it. `/kick-config` lists the endpoint under `features`, which is how the extension tells a
worker that has it from one deployed before it existed.

**Redeploy before a release that relies on it.** Everything the worker has gained only adds to
what it answers, so an older extension goes on working against a newer worker. It is the other way
round that fails: a Firefox install in proxy mode, in front of a worker without `/kick-authorize`,
is told the proxy is older than the extension and needs redeploying. Chrome is unaffected either
way, and so is the default *Reuse the desktop app's URL*.

**Pinning it to this extension, if you want to.** Set `ALLOWED_REDIRECT_HOSTS` — as a variable,
or with `wrangler secret put` — to a comma-separated list of exact hosts, and `/kick-callback`
forwards to those extensions alone. For this one, in both browsers:

```
bbjieacidkcngofgddlfipiajcchdaik.chromiumapp.org,91e887612fc28278646a28c0b1f4cceded6586a2.extensions.allizom.org
```

It can only narrow the shapes above, never widen them. Unset, which is the default, any Chrome or
Firefox extension's address is forwarded to, which is what a fork signing in through the shared
proxy needs — and pinning it breaks exactly that.

## Bugs this testing found

- **The panel came back over the Channel Points it had just opened.** Pressing the Channel Points
  chip on Kick stood the panel aside, Kick drew its rewards, and about a second and a half later
  the panel reappeared on top of them — with no way to get them back, because pressing the chip
  again only toggled Kick's menu shut. Measured on a live channel: the peek was released at 2.8s
  with the menu still open, and never returned.

  Two things had to be true at once. Kick's rewards panel is drawn *inside* the chat column and
  settles upward into place rather than appearing where it lands, so for the first second or so it
  sits below the messages; and it carries no role, no open state and no portal to the end of
  `<body>`, so `dialogOver` — the check the panel uses when it is *not* already standing aside —
  cannot see it at all. The only test that can see it is `coveringChat`, which asks what is
  actually painted over the chat, and that answers "no" for exactly as long as the panel is still
  settling. The 1200ms hold expired inside that gap. Once the peek was released there was nothing
  left that could ever notice the rewards, so the panel stayed over them.

  The hold for a menu the viewer deliberately opened is now four seconds — long enough to bridge
  the drawing, after which `coveringChat` holds the peek by itself for as long as the menu is up.
  1200ms was measuring the wrong thing: how long the site takes to *start* drawing, not to finish.

- **The GIFs tab stopped being a tab, and nothing noticed.** The GIF button opened Twitch's emote
  picker and stopped there, reporting that the channel had probably switched GIFs off — on a
  channel whose viewers were posting GIFs in that very chat. `gifTab()` asked for
  `[role="tab"]`, four ways. There is no longer a tab of any kind in that picker: Twitch draws
  Emotes and GIFs as a two-way segmented control.

  ```
  div[role="group"][aria-label="Content type"]
   +- label.tw-segmented-button-option
   |   +- input[type=radio][name="emote-picker-top-tab"]   <- hidden by the control's own styling
   |   +- div > div  "Emotes"
   +- label.tw-segmented-button-option
       +- input[type=radio][name="emote-picker-top-tab"]
       +- div > div  "GIFs"                                <- the only thing that says which is which
  ```

  Not one element in it carries the word "gif" in an attribute — no `data-a-target`, no
  `aria-label`, no role. Only the label's own words say so, and the radio that carries the state
  is invisible, so the press has to land on the `<label>` a mouse could actually hit. This is the
  kind of break no offline test can find: every fixture in the suite was written from the markup
  as it used to be, and they all still passed. It took opening the real picker on a real signed-in
  channel to see that the thing being looked for was not there any more.

- **The account menu and the notifications popover were painted straight over.** Every test for
  "is one of the site's menus open" asks what an element *measures*, which is what makes it
  survive both sites renaming their markup. Twitch's top-right menus defeated all of them at once
  by having nothing to measure. The menu is drawn through four nested elements:

  ```
  body
   +- div.tw-dialog-layer          1440x0, position: relative, parked below the fold
      +- div.ReactModal__Overlay      1x1, position: fixed
         +- div[role="dialog"]        1x0, position: static
            +- div[data-popper-...] 207x193   <- the only part anyone can see
  ```

  The one element carrying a role measures 1x0. The one that is a child of `<body>` measures
  1440x0 and sits at y=900. The panel with a box is three levels down, carries no role, no id and
  no test hook, and is a child of nothing that was being looked at. So the search found the
  wrappers, measured nothing, and concluded no menu was open — while the menu sat there under the
  overlay.

  Twitch positions those panels with Popper, which stamps `data-popper-placement` onto the
  floating element as it places it. That is a mark on the thing actually being painted, which
  makes it the same kind of hook `data-state="open"` already is for Kick's Radix menus, and it is
  why both are now asked for by name. The account menu, the notifications popover and the chat
  settings menu are the same wrappers around a different panel, so one hook covers all three.

  A hook can be renamed, though, so it is backed by shape as well: a named panel that measures
  nothing is descended into, breadth-first and four levels at most, for the box it is drawing —
  stopping if the tree fans out, because a menu is drawn through wrappers with one child each and
  anything wider is the page. That is the same answer the cards above chat already needed, for the
  same reason: a wrapper collapsing to no size does not mean nothing is on screen, it means the box
  is further in.

  The existing floors do the rest of the work unchanged. Twitch positions its *tooltips* with the
  same attribute, and hiding the whole overlay for a tooltip would be worse than letting the
  tooltip be covered — so the 80x80 minimum and the 40px overlap test are what keep this to menus.

- **Fixing that truncated them instead.** Making the chips give way was the right half of the
  answer and the wrong place to apply it: the title bar has about 130px going spare, and two
  channel names do not fit in 130px however politely they shrink. So the names came out ellipsised
  and unreadable, which is not better than the previous version, only differently wrong. The chips
  have their own full-width row now and wrap onto a second line rather than losing characters. The
  measurement that settles it: two thirty-character names come out 302px and 275px wide inside a
  322px panel, on two lines, with nothing clipped and nothing outside the panel.

- **A long channel name painted over the title bar's buttons.** The chips carrying the channel's
  name sit between the *MERGED* mark and the row of buttons on the right. They set their own width
  from their own text and were told never to wrap it, and nothing told them they could give way —
  so a thirty-character name, which is as long as either platform allows, drew a chip 267px wide
  into a strip with 131px for it and straight over full screen, refresh, settings, minimize and
  close. Measured against the real panel, the chip's right edge landed 128px past where the first
  button starts.

  A flex item will not shrink below its own content unless it is told it may, which is the whole
  fix: the chips may shrink, the name inside them ellipsises, the row no longer wraps to a second
  line, and anything that still does not fit is clipped rather than painted outside. The status
  dot and the disconnect cross are held at their own size, so a squeezed chip still says what it
  is doing and can still be clicked to leave.

- **Picking where messages go on one stream changed it on all the others.** The *Send to* chips
  wrote to the settings blob. Every setting is broadcast to every open tab the moment any part of
  it changes, and every overlay re-applies the whole thing when it lands — so choosing *Kick only*
  on one stream reached every other stream open at the time, and there was nowhere for a choice
  about one channel to live anyway. It is now kept per channel, in `storage.local`, under its own
  key, and read once on mount. See [Which chats a message goes to](#which-chats-a-message-goes-to).

- **The panel came straight back over the menu it had just opened.** Clicking a balance hides the
  panel and then asks the site to open its rewards menu, and the panel is meant to stay out of the
  way until that menu closes. It stayed hidden for about a second and then reappeared on top of
  it. The peek was ended by a hold expiring rather than by the menu going away, because the check
  that keeps a peek alive only ever tracked a menu already *found* — and a peek the overlay starts
  itself begins before the site has drawn anything to find. Nothing went looking afterwards. It
  does now.

  That fix alone did not cover Kick, which turned out to draw menus in two different shapes.
  Its emote picker is a Radix dialog portalled to the end of `<body>` — a full-screen backdrop
  plus a panel centred on the window, so only the backdrop covers the overlay. Its rewards and
  gift-shop panels are anchored *inside the chat column* instead, and are not portalled at all.
  Neither shape carries a role. Watching for an element being *added* did not work either,
  because Radix leaves a closed panel mounted and reuses it: nothing is added the second time.

  So the question asked is whether a menu has just **opened**, not whether one has just been
  added. Candidates are anything carrying a dialog role, anything carrying `data-state="open"` —
  which is how Radix announces itself, and finds a panel wherever it is drawn — and any
  positioned child of `<body>`. Whatever is already on screen when the overlay looks is the
  page's own furniture; anything going from closed to open that covers the panel is the menu.

  Two details earned their place the hard way. "Open" cannot be judged from a rectangle alone:
  Kick keeps body children sized 300x150 and 1280x1 permanently `visibility: hidden`, and
  counting those as open made them furniture on the first look, so the panel that mattered could
  never be seen opening later. And nothing inside the message list is ever a menu, because a
  busy channel adds rows constantly and a tall one covers plenty of the panel.

  Recognising the panel is not the whole answer, though, and three attempts at it in a row is
  enough to say so. While the overlay is standing aside there is a better question available:
  is anything painted over the chat right now? That is asked by sampling what is actually on top
  at four points inside the message list — off-centre, because both sites float a jump-to-bottom
  pill down the middle. If what comes back is the messages, or something the messages sit inside,
  nothing is covering them. It needs no knowledge of the site's markup at all, which is the
  point: it was checked against a live Kick channel, where it reports nothing while the chat is
  idle and reports a cover the moment a panel opens over it.

- **The feed could freeze permanently, and silently.** Rows are batched and flushed on the next
  animation frame. Frames stop arriving whenever the page is not being drawn — a background tab,
  but also a window merely covered by another one, which leaves `document.hidden` false — and the
  code chose between a frame and a timer at the moment of scheduling. That was not enough: the
  page can stop being drawn *after* the frame is asked for. The frame never arrived, the
  "already scheduled" flag stayed set, and every message after it returned early without asking
  again. Chat stopped drawing for the rest of the session while the message counter carried on
  climbing, so the overlay looked alive and was not. Both a frame and a timer are now started and
  whichever arrives first does the work, cancelling the other. Found by running the overlay in a
  window that never composites, which is the same condition as a covered one.

- **Kick renders its whole chat twice and lookups could select the wrong copy.** Kick ships a second,
  zero-sized copy of the chat inside a `display: none` streaming placeholder, carrying the same
  `id`s — `#channel-chatroom`, `#chatroom-messages`, `#chatroom-footer` all match twice. Anything
  resolving them with a plain `querySelector` gets whichever comes first in the document, which
  is not something to depend on across a hydration. Native chat lookups could therefore select
  the invisible copy. Those lookups now skip anything the page is not laying out.

- **Kick's send button was never found.** It carries no test selector, no `aria-label` and no
  `title` — only `id="send-message-button"`. The send path fell through to pressing Enter, which
  works, but is a guess about a key binding rather than the button the site actually wired up.

- **A navigation that overtook a mount left no overlay at all.** Mounting is asynchronous — it
  reads settings and geometry out of `chrome.storage` — and a second channel change lands inside
  that window readily enough on a fast connection. When the overtaken call resumed, it checked
  that it had been superseded and correctly tore an overlay down, but it tore down whichever one
  the module variable currently held: by then, the *newer* navigation's. The page was left with
  no panel until the next navigation. `mountFor` now returns the overlay it built and the caller
  tears down that one by identity. Separately, `mount()` itself carried on after a `destroy()`
  landed mid-flight, appending a host nobody owned and starting a poll and page listeners that
  nothing was left holding a reference to remove; it now bails at each await point. The
  `navigation` suite reproduces both by holding each mount open until the test releases it —
  with the old code, zero overlays survive.

- **A card that appeared while the site's chat was hidden stayed hidden with it.** The exemption
  that keeps hype trains and polls visible was applied when a *setting* changed, but both sites
  replace those nodes outright when a card starts, and a fresh node inside a hidden subtree
  inherits the hiding. So turning on *hide the site's own chat* and then waiting for a hype train
  got a gap where the card should be. The card search now runs on the tick and re-applies the
  exemption whenever the set of cards changes, not just when a setting does.

- **Switching channels churned between connect and disconnect.** Two races, either of which
  alone was enough. A socket's `close()` is asynchronous, so the one being replaced reported its
  close *after* the replacement had already reset the shared "closing on purpose" flag — the drop
  then read as unexpected and queued a reconnect to the channel just left, which closed the new
  socket, whose close did the same in reverse. Separately, `joinChannel` awaits two storage reads
  between leaving one channel and opening the next, so clicking through quickly let a stale join
  finish last and connect to the wrong channel. Sockets now carry a generation and joins a
  sequence number; anything superseded stands down. Reverting either fix makes the `endtoend`
  suite fail on socket count and on a reported drop.

- **A message deleted the instant it arrived stayed on screen for good.** Rows are batched and
  attached on the next animation frame, and every operation that changed the feed — a deletion, a
  ban, a platform filter, leaving a chat — looked only at what was already attached. Twitch sends
  a message and the CLEARMSG that deletes it down the same socket, often in the same read, so the
  delete landed while the message was still in the queue, found nothing, and the message flushed a
  moment later looking perfectly ordinary. The overlay then showed a message the platform had
  removed, permanently. Everything that changes rows now sees the queued ones too, and leaving a
  chat drops its queued messages rather than drawing them after the leave. The `feed` suite holds
  each case open across the flush.

- **Renaming the markup quietly switched off "hide the site's own chat".** The overlay finds the
  chat column by climbing from the message list, so a site redrawing itself leaves the panel
  correctly placed — but the block to hide was looked up by name alone, and when the name went it
  returned nothing and the setting simply stopped working, with nothing to say so. It now falls
  back to the same climb: the block one short of the column. Cards are still forced visible
  through it, so a hype train stays on screen either way. The `sites` suite runs both platforms
  with every hook but one renamed.

- **Reloading a channel page came back to an empty overlay.** A reload is a new page on the same
  channel, and the worker's sockets are not part of the page: they carry on. Nothing re-joined,
  and history, badges and emotes only ever ran on a join — so the fresh tab reattached to a live
  chat with nothing above the first message that happened to arrive next, and an empty emote
  picker. The worker now re-sends everything a new page needs whenever a tab says hello about a
  channel it is already connected to, without touching the socket. Repeating it is safe by
  construction: the feed drops messages it has already seen, emote stores merge rather than
  replace, and badges are a straight swap. Kick needed one more thing — replaying its history
  takes the chatroom id, which is only learnt when the socket subscribes, so that id is now kept
  on the connection instead of being passed straight through. The `reload` suite is the whole
  sequence against the real worker: join, confirm, reload, and assert the second page is told
  everything the first one was, on one unbroken socket.

- **Switching channels flipped back to the previous one.** Each channel change opened a new port
  to the background worker without closing the old one, so the channel being left kept delivering
  messages — and those messages repopulated the record of what was joined. The worker's
  confirmation for the *new* channel then saw a join already registered and skipped it, leaving
  the overlay on the old channel. The port is now closed before the new one opens, every message
  and timer carries the navigation it belongs to and stale ones bow out, and the worker refuses to
  let a disconnecting port clear one that has already replaced it. The `navigation` suite
  reproduces the original symptom exactly: with the old code, the new channel is never joined.

- **The overlay mounted on the platforms' own sign-in pages.** `twitch.tv/login` was not on the
  reserved-path list, so the extension treated `login` as a channel name: it mounted a chat panel
  over the login form and tried to join a channel called "login". That page is exactly where the
  Twitch OAuth flow redirects, so it landed in the middle of signing in. Both reserved lists now
  cover the sign-in, consent and account paths, and the content script additionally refuses to
  attach to any page carrying OAuth parameters, whatever its path.


Two of these would have been visible to users, and both were found by feeding the code input it
was never going to see in a friendly test:

- **A malformed emote range hung the tab and ate memory until it died.** Twitch sends emote
  positions as `id:start-end`. A range where `end` came *before* `start` sent the tokenizer's
  cursor backwards to a position it had already passed, so it looped forever, allocating a token
  each time. Node reached its 4 GB heap limit and aborted. The tokenizer now refuses to move the
  cursor backwards, and the tag parser drops ranges that do not run forwards from a real
  position — so nonsense is discarded before it ever reaches the renderer.
- **An unrecognised platform name in a command crashed the whole service worker**, which would
  have taken down chat in *every* open tab at once, not just the one that sent it. Commands are
  now validated against the known platforms, and the whole handler runs inside an error boundary
  so no single bad message can leave the worker broken.
- Two `null`-versus-`undefined` traps in the Kick event helpers: a default parameter only covers
  `undefined`, and a Pusher frame can carry a literal `null`. Both now coerce.

## Known limits

- **YouTube is an optional attached source.** The overlay runs on Twitch/Kick,
  not YouTube watch pages. Reading/sending depend on YouTube's live-chat page and
  browser embedding/session rules. Sending turns on when signed in and ready, accepts up to 200 plain-text
  characters including mentions, and provides no native reply threads or moderation controls. See
  [YouTube setup](#add-youtube-chat) for supported content and sign-in details.
- **Sending between Twitch and Kick needs a connected account.** Without one, a typed message can
  only go to the site you are on, through its own chat box. The target chips say which case you
  are in, and connecting an account is what unlocks sending to both at once. YouTube instead
  uses its attached native composer and requires an available signed-in session. Its
  target is selected automatically when ready unless an off choice was saved;
  explicit off/on choices are remembered on this device per Twitch/Kick host channel.
- **Sign-in needs a one-off registration step.** Both platforms reject the OAuth redirect until
  the extension's redirect URL is registered with them. The overlay's *Settings -> Accounts*
  panel shows the URL when a redirect-related sign-in failure needs attention, alongside what
  the platform actually said, until the account connects. Chrome and
  Firefox each have a redirect URL of their own, so a Twitch application has to list both — see
  [Where each browser's sign-in comes back to](#where-each-browsers-sign-in-comes-back-to).
- **Firefox for Android is not supported.** Firefox's sign-in API does not exist there, and the
  add-on is neither built for Android nor tested on it: the package names desktop Firefox 140 as
  its floor and says nothing about Android at all.
- **Always-on-top pop-outs need Document PiP.** Ordinary chat windows work without it.
  The optional Shift-click PiP mode remains subject to browser support and its single-window limit.
- **Kick signed in only inside a Firefox container tab.** The background reads Kick's session
  cookie from Firefox's default cookie store, and a container keeps its cookies apart from that
  store, so the background finds none. On a kick.com page in that container the content script
  reads the page's own cookie instead, the same fallback as when Kick declines, and moderating
  works as usual. From a Twitch tab there is no kick.com page to ask, so the Kick half of a merged
  feed offers no moderation tools — the same limit as the one below, reached a different way.
- **Cheers only animate with a Twitch account connected.** The Cheermote list comes from
  `helix/bits/cheermotes`, and Helix answers nobody without a token — so an anonymous viewer,
  who is the one case reading chat otherwise needs no account for, still sees `Cheer100` as the
  text it arrived as. Everything else about the message is unaffected. Twitch's public GQL
  endpoint can answer this one without a token, the way the live-state lookup already does; that
  is the route out if it matters.
- **Moderation needs a connected account** on the platform in question, with the scopes granted
  at sign-in. Without one there is no token to act with, so the tools stay hidden rather than
  appearing and then failing — on Kick the feed says so, because Kick will still tell the page
  that you moderate.
- **Moderating Kick from a Twitch tab usually will not work.** Kick answers "do you moderate
  here" to a browser session, and on a twitch.tv page there is no kick.com page to ask. The
  background request is still made and Chrome usually withholds the cookie from it, so the Kick
  half of a merged feed generally offers no moderation tools unless you are the broadcaster. Open
  the channel on kick.com and merge Twitch into it instead, and both halves work.
- **GIFs can only be sent through Twitch's own keyboard.** Twitch offers no endpoint for it, so
  the GIF button opens Twitch's picker rather than a picker of the overlay's own — in place on a
  Twitch page, and in a small twitch.tv window on a Kick one. Either way the picking happens on
  Twitch, under Twitch's rules and as whoever this browser is signed in to there, and the extension
  sends nothing itself. The window rests on Twitch's popout chat carrying the same emote picker as
  its channel page; if Twitch ever moves it, the window says so rather than pretending. Kick has no
  GIFs in chat, so there is no trip the other way. Seeing GIFs needs nothing: the tag is on the
  message.
- **Share reminders are found by their Share button, in English.** Twitch's prompts for you are
  recognised by the button that answers them, and that button is matched on the word *Share*. On
  a Twitch page in another language the prompt is left where it is, and the feed says nothing
  rather than guessing. The prompt itself is still on Twitch's own chat, under the panel.
- **Your tier is read off your badges unless the account carries `user:read:subscriptions`.**
  The badge says it for anyone wearing the subscriber badge; a founder's does not, and a token
  from before that scope was requested cannot ask Helix. Reconnecting picks the scope up.
- **Site selectors move.** Twitch and Kick both reshuffle their DOM periodically. The overlay
  falls back to locating the message list and climbing to its column, so a renamed wrapper does
  not break sizing; only if that fails too does the panel dock to the right of the window.
  `src/content/sites.js` is the one file to update when that happens.
- **Kick's gift menu and purchase page are separate.** The Kicks balance opens the
  **Send KICKs** menu even when the balance is zero. Friendly Chat looks for
  Kick’s `gift-shop-button` in the chat footer and reads the amount from its
  `kicks-value` span. It excludes **Get KICKs** purchase buttons. If Kick changes
  its markup, check `kick.nativeControls()` in `src/content/sites.js`.
- **The Opacity setting can take contrast below AA.** The palette is built to clear 4.5:1 at the
  default 96%. Below roughly 90% the panel starts blending enough of the page underneath to erode
  that, and how far depends on what is behind it. Nothing is stopping you — it is a deliberate
  setting — but AA is only guaranteed at the default.
- **A name colour is nudged, never guaranteed.** The clamp targets the feed background of each
  theme. A name sitting on the highlight tint of a mention row, rather than the plain feed, can
  land slightly under.
- **The card strip costs feed height.** Twitch keeps a bits leaderboard above chat on many
  channels, so *Leave room for the site's cards* usually gives up an inch of column even when
  there is no hype train running. Turning it off puts the panel back over the whole column.
- **Twitch emotes from other channels need a connected account.** Global emotes and the current
  channel's own load for anyone. The list of what *your* account may send — every channel you
  subscribe to, follower emotes, bits tiers, hype train rewards — comes from an endpoint that
  needs `user:read:emotes`, which is requested at sign-in. A token created before that scope was
  asked for still works for everything else; the overlay says so and reconnecting fixes it.
- **Kick emotes on a Twitch tab depend on the background request working.** The page-side fallback
  only applies when the tab is actually on Kick, because a content script cannot make a
  cross-origin request the way the worker can. Watching Twitch with Kick chat merged, Kick's emote
  list is whatever the worker managed to fetch.
- **Kick's API sits behind Cloudflare.** The endpoints used here are the public ones and are
  currently reachable, but if Cloudflare starts challenging them, Kick channel lookups will fail
  and the overlay will say so.
- **Same-name matching is a guess.** Two unrelated people can hold the same handle on the two
  platforms. A link on the channel page always beats the guess, and you can override either from
  the overlay's settings.

## Performance

The feed defers loading emotes, badges, GIFs, quoted images, event images and
clip thumbnails until their rows approach the visible area. It suspends images
when you hide a platform, collapse chat or switch tabs. Turning off badges, GIFs
or clip previews also suspends those images on existing rows. Scrollback text
and the message limit stay the same. Browsers without `IntersectionObserver`
use the existing lazy-loading fallback.

A layout refresh skips image scans for rows whose visibility and media settings
haven't changed. When several rows leave the screen, the feed measures their
images together before changing any sources. The overlay creates action icons
only for hovered or focused rows and removes them when both hover and focus
leave. Moving the pointer no longer measures every emote under the buttons.

Twitch's native-chat observer checks for an actual Share control before reading
layout-dependent prompt text. Ordinary messages therefore avoid that extra
layout read. The recent-emote bar also ignores storage changes outside its own
records, avoiding redraws caused by other open streams updating their caches.

The overlay shares one fresh native-control reading per half-second tick for
the balance bar and automatic bonus checks, including while hidden or popped
out. Chat-column resize callbacks share a placement frame with window resize
and page scroll. Kick's native message-list scrolling does not reposition the
overlay; page movement, column resizing and the existing half-second backstop
still update its position. This reduces extension work alongside player startup
and layout changes; it does not control Kick's video quality or buffering.

Resource regressions: `node tests/run.js performance`. The changed-source gate is
`node tests/release-coverage.js --changed-only <node-output.json>`; it measures
changed executable lines, functions and V8 ranges, separately from the full suite.
The optional isolated browser check is
`node tests/feed-performance-browser.js <artifact-directory>` with an existing
Playwright installation available through `FCM_PLAYWRIGHT_PATH`.
`node tests/kick-playback-browser.js <artifact-directory>` compares the current
overlay with the pinned pre-optimization revision (override `FCM_PLAYBACK_BASE`
with another pre-optimization ref) using local Kick markup, resize/scroll bursts, refreshes and
a moving canvas video whose dimensions change between 360p, 720p and 1080p.
It checks installed Chrome and simulated Firefox mode in Chrome. These are
isolated layout regressions, not a live Kick bitrate-switch or native Firefox test.

The measurements below describe the earlier tuning baseline.

The feed is the part that has to survive a busy channel, so it is measured rather than assumed.
Numbers below are from `tests/harness.html` driving the real render path with 3,000 emotes
loaded — roughly what 7TV global plus BTTV plus FFZ comes to:

| | before tuning | now |
| --- | --- | --- |
| 3,000 messages queued | 118 µs each | **97 µs each** |
| `:` autocomplete, worst case | 3.69 ms per keystroke | **1.66 ms** |
| `:` autocomplete, typical | 2.56 ms | **1.05 ms** |
| Emote picker open | 11 ms | **7 ms** |

Three things were doing far more work than they needed to:

- **The emote index was rebuilt on every keystroke.** Autocomplete called it for each character
  typed, rebuilding a few thousand entries every time. It is now cached against a version
  counter that only moves when an emote store actually gains something.
- **Every emote name was lower-cased on every search.** The folded name is now computed once,
  when the index is built.
- **The mention-highlight pattern was compiled per message.** On a busy channel that was a regex
  build for every line that arrived; it is now compiled when the setting changes.

Two costs went the wrong way when the overlay learned to read the page, and were measured on
twitch.tv rather than the harness — the harness page has 79 nodes and a real channel has upwards
of 1,500, which is the difference between a `querySelectorAll` that costs nothing and one that
does not:

- **Finding the site's cards ran on every scroll event.** Placement is bound to `scroll` with
  capture, and on a busy channel the site's own message list scrolls on every message that
  arrives. Adding the structural card search to it took that path from 55 µs to 109 µs, each one
  forcing layout. The search now runs on the 500 ms tick and keeps the elements it found;
  everything in between re-measures those, which put the scroll path back to **64 µs**.
- **Looking for the site's menus was a document-wide query every tick.** At 169 µs it cost more
  than everything else on the tick combined, to answer "no" almost every time. A menu can only
  appear because the viewer did something, so the scan is now armed by clicks and keystrokes,
  with a five-second backstop; while one *is* open the check is against that element alone. Idle
  cost went from 169 µs every tick to **2 µs**, measured as one scan per five seconds instead of
  ten.

The same two paths were then measured on kick.com, which is the larger page of the two — about
2,980 nodes against Twitch's 1,554:

| | Twitch | Kick |
| --- | --- | --- |
| scroll → placement | 64 µs | **6 µs** |
| card search (on the 500 ms tick) | 78 µs | 28 µs |
| balance read (on the tick) | 43 µs | 29 µs |
| menu scan, when armed | 169 µs | **339 µs** |

Kick's chat is addressed by `id`, which is why its hot path is an order of magnitude cheaper than
Twitch's attribute selectors. Its menu scan is twice as expensive, being a bigger document —
which is the argument for arming that scan by input rather than running it every tick, twice over.

Emote search also stopped sorting the whole match set. A two-character query can match thousands
of emotes when only thirty are ever shown, so matches are split into prefix and substring groups
in one pass and the second group is only sorted when it is actually needed.

Bounds hold under sustained load. A soak of **8,000 messages** across eight rounds — each round
also running autocomplete and Tab completion, opening and closing the emote picker, toggling a
filter twice, opening a user menu and replying, and flipping the site theme — held the overlay
at **2,797 DOM nodes and 400 rows on every single round**, with the JS heap at 3 MB and no
uncaught errors. Twenty-five mount/unmount cycles (the equivalent of hopping between channels
all evening) left exactly one host element behind and the page's own node count unchanged.

The worker's own caches are bounded too: channel lookups are capped at 120 entries with the
least recently written evicted, and the saved channel-link table at 400, dropping automatic
matches oldest first and never the ones set by hand.

## Credit

Built on the chat parsing, emote handling and rendering from
[JRBlaze/FriendlyChat](https://github.com/JRBlaze/FriendlyChat).
