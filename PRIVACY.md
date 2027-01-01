# Privacy Policy — Friendly Chat Extension

_Last updated: October 24, 2026_

Friendly Chat Extension shows merged Twitch and Kick chat on the stream you
are watching, with optional YouTube chat and native sending when signed in and ready. This page explains what
information it uses, where that information goes, and what it never does.

The short version: **your information stays in your browser, except when the
extension sends it to Twitch, Kick, YouTube, or the emote and chat services listed below
so the chat can work. Friendly Chat adds no ads, analytics or tracking, and
does not sell your information.** Third-party platform pages and services have
their own data practices, described below.

## What the extension uses

### First-time setup

A new installation opens a bundled quick-start guide once, introducing Friendly
Chat, optional Twitch/Kick account connections, optional YouTube access, and
All Settings. It reuses the
existing device-local introduction marker; no new setup history, completion
record, analytics or browser permission is added. The marker stays outside sync
and backups. Reloads, restarts and ordinary updates do not reopen the guide.

The guide reads only connected-account flags and display names from the
background; account tokens never enter its message responses or page. Connecting
requires an explicit Connect Twitch or Connect Kick button press and uses the
existing OAuth flows described below. Existing connections are preserved.
Finishing or skipping does not disconnect an account, change preferences, or
send a chat message. Opening All Settings is an explicit action. Names and the
current guide step stay in the page's memory; the guide can be reopened from the
popup or All Settings. Step 2 also checks whether the existing optional YouTube
origin permission is granted. Its Allow YouTube access button requests only
`https://www.youtube.com/*`, directly from your explicit button action. Existing
access is shown without another prompt; denial or failure leaves Continue
available. Permission status stays in page memory and is managed by the browser,
not synced or backed up as a setup choice. Opening the guide never requests it.
The existing background token-validation lifecycle is unchanged.

### Optional YouTube chat

New installations use the general quick-start guide. The first eligible update
for an existing user who has not seen the YouTube introduction opens its local
access page. Its access button is available on Step 2 of the quick-start guide,
from the toolbar popup, and in All Settings. No permission is requested until you click it.
The popup and settings offer the same control. A local version marker
(`fcm_youtube_onboarding_v1`, value `1.23.0`) prevents repeated introductions;
it contains no channel or account information and is not synced, backed up or sent
to a server. Opening setup itself makes no YouTube request.

YouTube requires optional site access. After you grant it, visiting a
Twitch/Kick channel allows bounded public-page lookups for
YouTube suggestions. The extension considers visible YouTube channel links outside
site chat. If no valid channel link is available, it tries the current and
matched Twitch/Kick usernames as possible YouTube handles. YouTube receives the requested channel/video and your network address.
These metadata requests omit cookies and credentials. Without site access, they
do not contact YouTube.

Three delayed scans let the channel page finish loading. At most six distinct
candidates are checked per visit; up to 64 results are cached in background memory
for 30 seconds to reduce repeat requests. The cache is not stored, synced or
included in backups, and disappears when the background stops. Dismiss, manual
Add and Remove pause these suggestions until
you choose Check YouTube or visit another channel. No suggested identity is saved.

The optional **Show only when the streamer is live on multiple platforms**
setting checks public Twitch and Kick live status and, with YouTube site access,
the public live status of a saved or page-linked YouTube channel. When no
Twitch/Kick match is available, it looks up the current channel's username on the
other service. It checks at the start of the visit and about every 90 seconds,
including while the overlay is hidden. These checks omit credentials, reuse the
existing metadata caches and do not open chat frames on their own. The
preference syncs and is included in settings backups.

An explicit Add action or a saved YouTube link loads two hidden YouTube
chat frames. One only captures messages; the other provides the native composer
for messages you choose to send. Message rows in the sending frame are not
forwarded to the merged feed, so its temporary send previews cannot duplicate
captured messages. Both frames use normal YouTube page requests and may consume
more browser resources than a single chat frame. Both close when capture stops.
Saving opts the selected Twitch/Kick host into a fresh live lookup and
automatic capture on future visits. A paired host is included only when you select
the named Also link option. Offline or failed lookups do not load a frame, and site
access is always required. Saved links take priority over suggestions.
The extension reads the frame's displayed author names, message IDs, plain
message text, emoji alternatives, supported emote/sticker/badge image URLs, displayed
author-role captions, paid/membership/gift event details and explicit deletion markers. It does not read
YouTube account tokens, moderate chat or change a normal YouTube page's layout.
The reader runs in the extension's isolated content-script world
only in a marked chat frame. A channel URL is resolved again when you choose Add,
Save, Check for a saved link, or visit a host with a saved link;
a failed lookup does not load chat. Direct video input does not need discovery.

Captured native emotes and available badges may load images from `yt3.ggpht.com`,
`yt3.googleusercontent.com` or YouTube's `/s/gaming/emoji/` directory. The overlay
validates HTTPS URLs and emote positions, renders at most 32 emotes and four badge
images per message, and sends no referrer for these images or emote hover previews. Image requests
reach those services under your browser's network and cookie policies; normal
browser caching may apply. Image metadata stays with the current feed in memory,
is not saved in extension storage, synced or backed up, and gives no membership
or sending rights. Unsupported or failed emotes retain their text alternatives;
unsupported or failed badge images are omitted, with no visible text replacement.

When the sending frame exposes a signed-in editable composer, the extension reads
its displayed account label, shows it beside the YouTube send target and selects
that target automatically unless you saved an off choice. Check the account before
sending; you can turn the target off or on. Explicit off/on choices are saved in
local extension storage, keyed by the Twitch/Kick host platform and channel, with
up to 200 entries. They survive reloads and YouTube source/account changes, stay
on this device, and are not synced or included in portable backups. No YouTube
account labels or source identifiers are saved with these choices; account labels
remain in memory. With no saved choice, the automatic default applies.
Granting access, adding chat or saving a
link alone never sends a message. You must still press Send or Enter.

An explicit send passes the typed text through the extension's local message bridge
to the sending frame's native composer and presses its Send button once. YouTube receives the
message under the displayed account, using its normal website session and requests.
Friendly Chat does not read or copy YouTube tokens or cookies for sending and adds
no API, hosted relay or browser permission. Messages are limited to 200 characters;
normal YouTube restrictions remain in effect. Existing native drafts are preserved.
The extension treats a cleared editor as submitted, without claiming server delivery,
and never retries an uncertain result. The native composer must be available in the
embedded context; a separate signed-in YouTube tab does not guarantee that, particularly
when the browser partitions or blocks third-party cookies. You can click a captured
YouTube author's name or select an @mention suggestion to prepare a plain-text
reply addressed only to YouTube. Recently captured author names are held in the
bounded in-memory chatter list; they are not saved, synced or backed up. YouTube
candidates are cleared when that source is replaced, removed or destroyed. Replies
still require your Send/Enter action and an available signed-in composer. A source
or account change blocks an unfinished reply until you choose the recipient again.
YouTube moderation and native reply threads are not provided.
Clickable message links and the **Open YouTube chat** shortcut open only when you
choose them. The shortcut points to the attached video’s native chat. The
extension does not perform YouTube moderation, poll voting, gifting or purchases.
Role badges are descriptive only. The right-click author menu copies a username
only when you choose Copy, and shows at most six messages already in the current
feed; it makes no profile or message-history request. The displayed sender name
is used in memory for mention highlighting, and is cleared on disconnect or
leaving the channel. The feed visibility choice is also in memory for this visit.
Event amounts, labels and badge captions are bounded and escaped before display;
these records are not saved, synced or backed up.

In Firefox, an optional **Enable sending** setup briefly shows the sender frame
with a Friendly Chat permission button. Clicking that button inside the frame
uses the browser's Storage Access API to let YouTube use its own sign-in cookies
on the current Twitch or Kick site. Enhanced Tracking Protection remains enabled.
These are separate browser-managed site grants, which can expire or be revoked;
they are not saved in extension settings, sync, or backups. The extension reads
only access/permission status, never cookie contents or account credentials.
When Firefox reports a previously granted permission and the native sender is
unavailable, the extension can reactivate that existing grant without a prompt.
It never requests new access automatically when permission is prompt, denied,
unknown, or unsupported. After a grant, the same sender frame reloads once to
load YouTube with that browser-approved session. The capture frame keeps running.
Setup can be cancelled, and failed access leaves reading available. Successful
setup selects YouTube once its signed-in composer is ready unless an off choice
was saved for this host channel. Check the displayed
account before sending; setup never sends a message or changes Twitch/Kick choices.

Temporary input and captured rows stay in the current tab's memory/feed,
not extension storage, sync or settings backups. Explicit saved links store only
the Twitch/Kick host, canonical YouTube channel URL and save time in local storage
(`fcm_youtube_links_v1`, at most 400 hosts). They are included in portable settings
backups and do not sync automatically. No video IDs, chat history or tokens are
stored in those records. Remove stops the current capture; Forget removes the
current host's saved link. The options page also offers individual removal.
Changing channels or reloading stops that reader; a saved host can then start a
fresh reader for its current live stream. Browser caching and YouTube's own retention
are separate. YouTube receives normal embedded-page requests, including your
network address, video selection and embedding site; browser-permitted cookies
may accompany them. Its page loads its own normal website scripts and resources.
No Google API key or additional hosted relay is used.

As with the existing merged feed, the overlay has an open shadow root: the Twitch
or Kick page can access the messages displayed on it. Captured rows are not sent
by the extension to an analytics service or stored by a Friendly Chat server.
You can revoke YouTube site access in the browser's extension settings.

### Message highlights

The overlay matches your configured highlight words/names and the connected
Twitch/Kick usernames already present in its account summary. YouTube uses the
sending identity described above. Matches receive a more visible row and text
highlight. Twitch/Kick names are held only in the current page's memory, cleared
on account changes/navigation, and never added automatically to the saved,
synced or backed-up highlight list. No new account lookup, site-session reading,
analytics, notification permission or message storage is introduced.

### Optional highlight sound

Mention and highlight sound is off by default. Enabling it stores one boolean
in existing preference storage, sync and portable backups. A new accepted live
highlighted message can trigger a short chime synthesized with Web Audio on the
current chat page. Preview is an explicit action and does not enable alerts.
No audio file is downloaded and no microphone or notification permission is
requested. Your device/browser manages playback and muting.

The current feed suppresses duplicates, hidden sources, own-post highlights and
initial history before alerting. YouTube's initial reader scan carries an
optional in-memory history flag through the existing bounded message bridge;
it is not persisted. A background request contains only an alert request, not
message text, keywords, usernames or credentials. A single in-memory timestamp
coalesces alerts across open chat tabs to at most once every five seconds; it
is never logged, stored, synced or backed up. No sound queue or scheduled job
is created. Turning the option off closes audio contexts; leaving the overlay removes
interaction listeners and closes its contexts; a moved chat uses its current window and requires
user interaction to enable audio there.

### Copying messages

Choosing the **Copy** icon or **Copy message** in the menu writes only that
message's body to your system clipboard. It copies emote names as text and adds
spaces where Twitch or Kick emotes need to be separated for pasting. It omits the author, timestamp,
badges and reply header. This action does not read the clipboard, send or paste
a message, or add message history to extension storage, sync or backups. Your
current draft is unchanged. You choose where to paste the copied text.

### Sent-message recall

The composer keeps up to 50 recently sent message texts in the current tab's
memory so Up/Down can recall them for editing or an explicit resend. It keeps
texts accepted by at least one destination, excluding uncertain YouTube sends
and Cheers. Consecutive identical texts use one entry. Your unfinished draft
and its cursor position stay in the tab's memory while you browse. Moving back
past the newest entry restores both.
This history is discarded when the overlay is destroyed, including on channel
navigation or page reload. It is not written to extension storage, synced,
included in backups or sent to any service by recalling it. A resend uses the
currently selected destinations and their existing sending paths.

### Browser spellchecking

The message box enables the browser's built-in spellchecking. Spelling marks,
suggestions and languages follow your browser and operating-system settings.
Friendly Chat adds no external spelling service and does not upload drafts for
spelling checks itself. Browser-provided online checking follows your browser's
own privacy settings; for example, Chrome's optional Enhanced spell check sends
typed text to Google, while Basic spell check does not, as described in
[Chrome's spell check documentation](https://support.google.com/chrome/answer/12027911?hl=en).
The extension does not change those browser settings.

### Recent emotes

The recent-emote bar remembers up to 12 successfully sent emote names for each of
Twitch and Kick, separately, in local extension storage on this device
(`fcm_recent_emotes_v1:twitch` and `fcm_recent_emotes_v1:kick`). It does not store
message text, image URLs, account identifiers or timestamps with those names.
An additional local list (`fcm_recent_emotes_v1:order`) remembers the order of up
to 24 platform/name pairs so the bar can show up to eight newest available emotes
across Twitch and Kick. Existing platform lists keep their names; combined ordering
is remembered starting with this update, without adding timestamps.
The names and their ordering are not synced, backed up or sent to a service. Images and availability
come from the current chat's loaded emote sets and current platform access
responses. Cached native images and emotes received from other viewers do not
unlock picker access. Kick's watched-channel subscriber emotes use a subscription
or broadcaster flag read from the same website session's channel-standing response.
On Kick, Friendly Chat checks enabled channel and collectible buttons in the
current chat's native picker to fill gaps in a signed response. These additional
names and image IDs stay in the current tab's memory. The emote loader does
not collect your Following or Subscriptions pages. Only the shared part of a
Kick page's catalog goes to the background cache. No session credential is sent
over the emote message bridge.
Unavailable emotes are hidden without deleting saved favorite or recent names. The bar's on/off preference syncs
and is included in settings backups. Hiding the bar retains recent names; removing
the extension deletes its local records.

### Layout and update notes

The Platforms and Send to sections start expanded. Your independent collapse
choices use the existing preference storage, sync with browser settings, and
are included in settings backups. The extension also stores the last installed
version whose release notes it offered in a device-local installation marker.
That marker is not synced or exported. Update notes are bundled with the
extension, open once after a version update, and make no network requests.

### Existing Twitch/Kick data

- **Your Twitch and Kick sign-ins.** When you connect an account, the extension
  receives a sign-in token from Twitch or Kick. It uses the token for the chat,
  account, emote and moderation features you use, subject to that platform's
  permissions, and stores the token in your browser's local
  extension storage on that device.
- **Your Kick session cookie.** If you are signed in to kick.com, the extension
  reads Kick's `session_token` cookie so it can ask Kick about your standing in
  a channel (for example, whether you are a moderator), the same way Kick's own
  website does. The cookie is sent only to kick.com and is never stored or
  shared anywhere else.
- **Chat and channel information.** The extension reads the chat messages,
  channel names, and emotes for the streams you watch so it can display them.
  It does not keep a history of what you watch.
- **Anonymous Kick connection setup.** When Kick retires its legacy chat
  connection, the extension asks `web.kick.com` for the current public chat
  transport using the channel ID and a random reader identifier. That identifier
  stays in background memory for the current tab session, and is sent only to
  Kick. These setup and renewal requests omit cookies and account tokens and
  reject redirects. Kick returns a public Pusher app key and cluster for
  anonymous chat subscriptions. This does not sign you in or obtain an account
  token. The reader identifier is not saved in extension storage, synced,
  backed up, logged or sent to the page.
- **Your settings.** Your preferences, favourites, and channel pairings are
  stored in your browser's extension storage. General preferences use the browser's
  sync storage and can follow your browser account when sync is enabled. Tokens,
  saved YouTube links, per-channel send choices and display-specific sizes stay
  local. If you choose to export your
  settings to a file, that file is saved only where you put it. Sign-in tokens
  are never included in an export.
- **Display text sizes.** If you choose a text size for a display, the extension
  stores that size alongside the screen width and height reported by your browser.
  This stays in local extension storage on that device. It is not sent to a service,
  synced to other devices, or included in portable settings exports.
- **Channel and account identifiers.** Display names, usernames, account IDs,
  channel URLs and selected video IDs identify the chats and accounts needed for
  reading, linking and sending. The extension checks the current supported page
  and channel links; it does not collect a general browsing-history log or read
  unrelated pages through the browser history API.
- **Rewards and transaction-related chat information.** The overlay can display
  the Bits, Kicks and channel-point balances shown by the native page, along with
  subscription, gift and Cheer events and related chat metadata. On Twitch, the
  overlay may load the chat identity badge and channel points image displayed
  on the page from `static-cdn.jtvnw.net` over HTTPS without a referrer.
  The extension does not save these footer images or balances in its settings.
  These features can involve virtual-currency amounts or paid activity. Purchases and their
  confirmation remain with the platform's own controls. Friendly Chat does not
  request or store credit-card numbers, bank details or billing credentials.
- **Chat interactions.** Typed drafts, selected destinations, replies, supported
  moderation actions and recalled messages are handled to carry out your chat
  actions. Twitch pin/unpin requests send the selected message ID, channel ID,
  connected moderator account ID and optional pin duration to Twitch, using the
  existing connected account permission. Pinning is an explicit moderator action
  that changes the native channel pin for all viewers. No pinned-message history
  is stored or synced; Kick pins stay in its native controls. There is no general
  click, pointer, scroll or keystroke analytics log.
  Services contacted over the network receive your IP address as part of normal
  requests. Friendly Chat does not obtain GPS coordinates or use IP geolocation.

## Who the extension talks to

To make the chat work, the extension connects to these services. Each one
receives only what it needs, such as a channel name or your sign-in token for
that same platform:

- **Twitch** (twitch.tv) and **Kick** (kick.com): to read and send chat and
  sign you in.
- **YouTube / Google** (youtube.com and its normal page-resource services):
  for optional permitted channel suggestions, explicitly attached chat, and messages you
  choose to send through its native composer, as described above.
- When third-party emotes are enabled, **7TV**, **BetterTTV** and
  **FrankerFaceZ** supply global emotes on both Twitch and Kick. Channel lookups
  send the numeric Twitch channel ID to those providers or the numeric Kick
  channel ID to 7TV. These requests do not include your Twitch or Kick token.
- **recent-messages.robotty.de**: to show recent Twitch chat when you open a
  channel.
- **GitHub** (api.github.com): unpacked Chrome builds check for newer releases.
  Chrome Web Store builds instead use Chrome's update system and do not include
  this GitHub API host permission. Firefox uses its browser-managed update feed.
- **The extension's own sign-in helper** (friendly-chat-kick-proxy.jrblaze.workers.dev,
  run on Cloudflare): Kick requires a private key to finish signing in, which
  cannot be kept safely inside an extension, so this small helper completes the
  Kick sign-in and passes the result straight back to your browser. It does not
  store or log your token, sign-in codes, or requests.

Each of these services has its own privacy policy, which applies to what they
receive.

## What the extension never does

- It never sells or rents your information.
- It never uses your information for advertising, profiling, or anything
  unrelated to showing and sending chat.
- It never sends your information to any service other than the ones listed
  above.
- Its extension code is bundled with the installed package; it does not download
  and execute remote code as extension code. The embedded YouTube page loads and
  runs YouTube's own website scripts, as described above.

## Limited Use

Friendly Chat Extension's use and transfer of information received through
browser permissions follows the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data),
including its Limited Use requirements. Information is used only for the
extension's disclosed chat features and shared with the services needed to
provide them. It is not sold, used for advertising, used for creditworthiness or
lending decisions, or transferred for unrelated purposes. Friendly Chat does not
operate a service that stores chat conversations for the developer to read.

## Removing your information

You can disconnect an account at any time in the extension's settings. Removing
the extension from your browser deletes everything it has stored on your
device. You can also revoke the extension's access from your Twitch or Kick
account's connection settings.

## Changes and contact

If this policy changes, the new version will be posted here with a new date.
Questions are welcome at
[github.com/JRBlaze/FriendlyChatExtension/issues](https://github.com/JRBlaze/FriendlyChatExtension/issues).
