# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Claude Queue: a Chrome MV3 extension in plain JavaScript (no build step, no dependencies). When claude.ai's 5-hour or weekly usage limit is hit, it intercepts the outgoing message, stores it in a local queue, and restores it (or auto-sends it) after the quota resets. Optional "auto reset" sends a short message when a session ends so the next 5-hour session starts immediately.

The UI is localized into English, Traditional Chinese, Simplified Chinese and Japanese (`_locales/en`, `zh_TW`, `zh_CN`, `ja`); `zh_HK` is an exact copy of `zh_TW`, kept so Hong Kong users do not fall back to English, and a test fails if they differ; `en` is the `default_locale`, used when Chrome's UI language has no translation. Communicate with the user in Traditional Chinese.

## Commands

```bash
node --test test/                                   # all unit tests (Node built-in runner, ~15s; CI runs them too)
node --test --test-name-pattern="RESTORE_RETRY" test/   # run a single test by name
for f in $(find src -name '*.js'); do node --check "$f"; done   # syntax check
node scripts/run-harness.mjs                        # all browser scenarios in headless Chrome, 6 parallel groups (~1 min; CI runs them too)
python3 -m http.server 8765                         # then open http://localhost:8765/test/harness/index.html
(cd docs && python3 -m http.server 8799)            # preview the guide site at http://localhost:8799/ (`docs` config in launch.json)
scripts/og-image/build.sh                           # re-render the guide's 4 Open Graph images with headless Chrome
node scripts/bump-version.mjs 0.9.3                 # version + dates in manifest.json, the 8 site pages and the sitemap
scripts/guide-screenshots/build.sh                  # re-render the guide's popup/options screenshots → docs/assets/shots/ (needs cwebp)
scripts/build-store.sh                              # Chrome Web Store zip → dist/claude-queue-<version>.zip (runs checks + tests first)
scripts/store-screenshots/build.sh                  # re-render store screenshots #2 (popup) and #4 (options) → store/screenshots/<locale>/
```

- `test/sw.test.js` loads the real `service-worker.js` into a `vm` context with in-memory `chrome.*` stubs. `test/helpers/sw-env.js` is the same environment as a reusable helper, used by most newer SW tests (its `fetch` throws unless a test passes one, and `installType`/`version` are options). `test/keepalive.test.js` has its own env with a fake clock. Top-level function declarations in the SW become globals of the `vm` context, so tests can call them directly (`env.ctx.checkForUpdate(...)`). The SW also runs `reconcile()` once at load, so startup work can race with a test's own `onStartup` call.
- `test/harness/index.html` runs the real content scripts against a fake claude.ai page with a real ProseMirror editor (also startable as the `harness` config in `.claude/launch.json`). `?group=0&groups=6` runs one share of the scenarios; `scripts/run-harness.mjs` uses that to run them in parallel, one Chrome profile per group, and exits 1 on any failure or missing scenario. A full run in one page takes about 4 minutes; every case should show PASS at the bottom of the page and `window.__done` becomes true. The browser caches the scripts, so after editing them reload with the cache bypassed or you will test stale code. Synthetic events are not `isTrusted`, so the harness drives capture and interception through the test-only hooks `CQ.attachments._record` and `CQ.interceptor._handleSendAttempt`.
- Popup and options pages call `chrome.*` at load, so they cannot be opened directly in a normal browser tab. `test/harness/preview.html?page=popup&lang=zh_TW` (or `page=options`, any `_locales` folder as `lang`, `empty=1` for an empty queue) loads the real page with the in-memory `chrome` stub in `test/harness/chrome-stub.js` and a sample queue; messages meant for the service worker are only recorded in `window.__sent`. `demo=1` swaps in the store-screenshot data (two waiting messages, default settings, the real manifest version). `scripts/build-store.sh` overwrites `dist/claude-queue-<manifest version>.zip`, so running it as a check before bumping the version replaces the already-released zip of that version.
- Load the extension in Chrome via `chrome://extensions` → Developer mode → Load unpacked (pick the repo root), then reload any open claude.ai tabs.
- `test/i18n.test.js` checks that every locale has the same keys and placeholders, that each locale's guide page exists with `#install`, and the multilingual limit-text / reset-time parsing in `usage.js`. `test/session.test.js` covers `CQ.session` (popup status lines, stale-snapshot refresh).
- Headless Chrome screenshots of the guide site at phone width are misleading: `--window-size` below ~500px still lays out at ~500px, so the page looks cut off. Put the page in a 390px-wide `<iframe>` instead.
- `test/site.test.js` checks the guide site: FAQ text equals the JSON-LD, versions equal the manifest, the four languages have the same ids / nav / item counts, internal links and anchors exist, every `<img>` has `alt`, `width` and `height`.
- `TESTING.md` has the manual checklist. It also explains how to simulate "usage full": settings page → 模擬用量已滿.

## Architecture

**Shared code via `globalThis.CQ`.** Everything is a classic script that attaches to `CQ` (`CQ.STORAGE_KEYS`, `CQ.MSG`, `CQ.settings`, `CQ.t`, …). The service worker loads `src/shared/*` with `importScripts`. Popup and options pages load them with `<script>` tags. Content scripts load in the exact order listed in `manifest.json`, and later files depend on earlier ones, so new content files must be inserted in the right position.

**Service worker files.** `service-worker.js` only has `importScripts`, `reconcile()` and the event listeners (register every listener there, synchronously). The rest is in `src/background/`, all top-level function declarations sharing one global scope: `core.js` (queue and settings access, `locked()`, `newQueueItem()`), `notices.js` (notifications, badge, usage warnings), `reset.js` (reset alarm, `markReady`), `dispatch.js` (`openNext`, `openItem`, `handleAutoNext`, `giveUp`), `keepalive.js`, `update.js`, `handlers.js` (the message handlers), `filestore.js`.

**Service worker is the single writer of the queue.** Every queue mutation goes through a message handler in `src/background/handlers.js` (the `handlers` map keyed by `CQ.MSG.*`) and is serialized by the `locked()` promise mutex. Content scripts and the popup never write `queue` to storage directly. They send messages, and they read state through `chrome.storage.onChanged`.

**Restoring a queued message:**
1. `alarms` (`cq-reset-check`) fires at the reset time + 30s.
2. The SW asks a tab for usage (`USAGE_REFRESH`), then runs `markReady` → `openNext` → `openItem`.
3. `openItem` focuses or creates the tab and writes `pendingRestore`, or sends `RESTORE_START` directly to a tab that is already loaded.
4. `src/content/restore.js` runs the flow:
   - verify it is in the right conversation (`conversationKey`)
   - re-check usage
   - check for a duplicate message
   - handle attachments already in the composer, then a text draft already in the editor
   - re-attach the item's files and wait for their upload to finish
   - fill the editor
   - show the confirm bar, or a 3s countdown in auto mode
   - wait for uploads → `QUEUE_CLAIM` (gets a token) → re-check usage, text and attachments → `QUEUE_CLAIM_RENEW` (no answer or a refusal means do not send) → last synchronous conversation check → click send → `QUEUE_MARK_SENT` (with the token)

**Duplicate-send protection is the core invariant:**
- Sending requires a claim token.
- Sent ids are recorded in `sentIds`.
- `pendingRestore` can only be claimed once.
- Auto mode restores one item at a time: `openNext('auto')` picks and reserves the item inside one `locked()` call and does nothing while another item is `restoring` or claimed. The alarm `cq-auto-next` reopens a restore that no tab picked up once, then gives up and notifies.
- Auto mode never sends to a conversation other than the item's own: it reopens the right one, or gives up and notifies.
- An "uncertain" send is marked failed and never retried.
- The next message of a conversation is never sent while the previous reply is generating: `waitForReply` renews the hold (`RESTORE_NEXT` with `peek`) every 10 minutes and after `MAX_GENERATION_WAITS` rounds gives up the whole conversation (`still-generating`), or releases the item in manual mode.

Keep these guarantees when changing the send path.

**Queue item flags with special handling across SW, restore, and popup:**
- `draft`: never auto-sent.
- `newChatGroup` / `awaitRebind`: several messages queued on `/new` are sent in order into the conversation the first one creates.
- `restoring`: `{tabId, at, mode, pickups, startedAt, waitUntil}`, the item is assigned to a tab and must not be opened twice. `startedAt` is set when the tab picks it up; `waitUntil` covers waiting for Claude's reply before the next message.
- `autoOwed`: became ready while auto-send was on and has not had its turn yet. Cleared when it is opened, released or given up, so an item the user kept in the queue is not reopened.
- `title`: conversation name from the tab title (null for new chats), shown in the popup. Never logged and not in backups.
- `order`: manual position set by `QUEUE_MOVE` (`sortKey` falls back to `createdAt`). A new-chat group moves as one block (`CQ.text.queueBlocks`).
- `manualOnly`: never auto-sent even with `autoSend` on, but still opened by the notification click and "try now" (unlike `draft`).
- `model`: the model family (`haiku` / `sonnet` / `opus`) selected when the item was queued. With `restoreModel` on, the restore flow switches back to it before filling, except on `/new`; a failed switch never blocks the send. Effort is not stored.
- `scheduledAt`: "send at a set time" (`SCHEDULE_FROM_EDITOR` → `CQ.interceptor.scheduleFromEditor`). `resetAt` is set to it and the usual flow runs at that time; a usage snapshot showing free quota must not release it early.
- `keepalive`: an auto-reset message. It is removed instead of being marked failed or waiting, and it is excluded from the badge and from manual `openNext`. State lives in the `keepalive` storage key: `conversationUrl`, `lastSentAt`, `lastKnownEnd`, `failCount`, `lastCheck`, `lastModelSwitch`, `lastResult` (`{at, result: sent | session-active | weekly-full | failed, reason?}`, the outcome of the last real attempt; routine checks never overwrite it). The last three are shown on the options page even without debug log. In the restore flow an auto-reset item counts down and re-checks usage *before* touching the editor (other auto items fill first), so a skipped one never leaves text behind; skips go through `KEEPALIVE_SKIPPED`, which is not a failure.

Whether to send an auto-reset message is decided by `CQ.session.keepaliveCheck()` in `src/shared/session.js`, shared by the SW, restore flow and popup. It reads only the usage API buckets, never the page's limit banner: a stale banner stays on an unrefreshed tab after the session ends, and its reset time re-parses as the next day. After a session ends the API may return `five_hour: null`, `{0, null}`, or 100% with a past `resets_at`; all count as idle (`test/keepalive.test.js` covers each).

`isAutoEligible` in the SW is the single gate for auto mode: it excludes drafts, `manualOnly` items and items older than `staleDays` after their reset (`CQ.session.isStale`). `keepaliveCheck` also takes the auto-reset time window and weekly threshold (`CQ.session.keepaliveOptions`) and can return `outside-window` / `weekly-threshold`.

**Other state kept by the SW**, all numbers or opt-in: `usageWarn` (thresholds already notified this session), `sentNotice` (batching of "auto-sent N" notifications), `usageStats` (peak % and limit-hit time per session, max 60; a session cut short by a reset card gets `early`, `end` = the real end and `due` = the planned end, detected when the next session starts before the previous one was due; a start before the previous record's `lastAt` means another account and is ignored), `usageWeekly` (the same per weekly reset period plus `lastPct`/`lastAt`, max 12; a mid-week drop of 10+ points seen in two snapshots a minute apart is a reset: `resets` holds the earlier segments' peaks, `seg` the current one; alarm `cq-weekly-snapshot` asks a claude.ai tab for a fresh snapshot 10 minutes before the weekly reset and never opens one), `sentLog` (text of the last 50 sent messages, only while the `sentHistory` setting is on; turning it off deletes the log). `DATA_IMPORT` (backup restore) turns every imported message into a draft and never changes `autoSend`, `autoReset` or the debug-simulate settings.

**Attachments** (`src/content/attachments.js`, `src/background/filestore.js`):
- Capture: trusted `change` / `drop` / `paste` events record `File` objects as they are attached; `collect()` (synchronous, called by the interceptor) maps each composer attachment card to a recorded file, by filename when visible, else by count. Any mismatch → not queueable.
- IndexedDB is at version 2: `files` holds the full records, `meta` the metadata (authoritative for `itemId`), so `gc()` and size checks never read file contents. The v1 → v2 upgrade is tested in the harness.
- Storage: content sends each file as base64 via `FILE_STAGE`; `QUEUE_ADD` with `attachments: [stageId]` links them to the item, which keeps only metadata (`attachments: [{fileId, name, type, size}]`). Content lives in the extension's IndexedDB (not `chrome.storage`, which caps at 10MB without `unlimitedStorage`). `saveQueue()` runs `fileStore.gc()` after every write, so any removal path deletes the item's files; failed items keep theirs. Tests use the in-memory backend (no `indexedDB` in Node).
- Restore: files are re-added through the page's `<input type="file">` (fallback: synthetic drop) and must finish uploading before text is filled; `doSend` re-checks. In auto mode, a pre-existing composer attachment, a missing file, or a failed/timeout upload never sends.

**Usage detection** (`src/content/usage.js`) runs in the page with the user's cookies:
- `GET /api/organizations` → `/api/organizations/{uuid}/usage`, reading `five_hour` / `seven_day` `utilization` and `resets_at`.
- Falls back to scanning the page for limit text. `classifyLimitText()` returns `full`, `warning` (approaching, a percentage below 100) or null; only `full` blocks, and unclear limit text counts as full. The exact warning wording on claude.ai has not been verified.
- The organization id is read from the `lastActiveOrg` cookie on every call, so switching organizations in a tab takes effect at once; an id the server refuses is not retried.
- `CQ.session.isDomOnly(snap)`: the API shows free quota and only a page banner says full. Such a snapshot must not block other tabs or reschedule the queue, because a stale banner's reset time re-parses as the next day.
- Snapshots are stored in `usage` and shared by all tabs. The foreground tab polls first.

The `interceptor.js` blocking decision must be synchronous (`preventDefault`), so it relies on the latest snapshot plus the page's limit banner.

**Versions and the user guide** (`src/shared/version.js`, `checkForUpdate` / `handleInstalled` in the SW):
- Unpacked installs never auto-update, so the SW reads `manifest.json` from GitHub `main` once a day (alarm `cq-update-check`), notifies once per new version (`notifiedVersion`), and the popup shows a notice until dismissed (`UPDATE_DISMISS`). State lives in the `update` storage key. Store installs (`chrome.management.getSelf().installType !== 'development'`) skip all of this.
- `onInstalled` with reason `install` opens the guide (`CQ.version.GUIDE_URL`); reason `update` with a higher version sets `updatedFrom` for the popup's "已更新到" notice. Reloading in developer mode fires `update` with the same version, which is ignored.
- The guide is published on GitHub Pages at https://ivantw829.github.io/claude-queue/ in four hand-written pages: `docs/index.html` (Traditional Chinese), `docs/en/`, `docs/ja/`, `docs/zh-CN/` (they share `docs/styles.css` and `docs/app.js`, whose UI strings are keyed by `<html lang>`). Content changes must be made in all four. Each locale's `guideUrl` message points to its page and `CQ.version.GUIDE_URL` reads it. The advanced section shows real screenshots per locale from `scripts/guide-screenshots/build.sh`; re-run it after a visible change to the popup or options page and at each release (the popup shows the version). `docs/404.html` uses `/claude-queue/…` absolute paths because GitHub Pages serves it at any depth. Notifications link to the `#install` anchor, so that anchor must stay on every page (`test/i18n.test.js` checks).
- Extension page design: the options page and the popup both load `src/shared/ui.css` (colour tokens, per-language `:lang()` fonts, `.ico-*` mask icons) before their own stylesheet. The tokens and icon spec are copied from `docs/styles.css`, so a palette change goes in both; dark mode follows `prefers-color-scheme` only. The popup (`src/popup/popup.css`) is styled to match the guide's hero mockup (`.popup-sim` in `docs/styles.css`) and the OG image, so a visible change to one needs the others checked. Its icon-only buttons hold an `<i class="ico">`, and the attachment line gets its paperclip from CSS (`popupFiles` has no emoji). Options layout is a sticky section nav (a horizontal strip below 860px) plus eight sections (`#send`, `#notify`, `#display`, `#auto-reset`, `#stats`, `#data`, `#debug`, `#about`); `GUIDE.md` §9 and the README list follow the same grouping. Checkboxes are styled as switches; in a row that also has other inputs the checkbox must stay first in the DOM (CSS `order` moves it to the right) so that clicking the label toggles it. Nav clicks are handled in JS because the preview harness adds a `<base>` tag that would break plain `#anchor` links.
- Guide design (`docs/styles.css`): colours match `src/shared/ui.css`. Icons are CSS masks (`.ico-*`), not emoji. `.band` sections (how-it-works, community) redefine the colour tokens for a dark background. Fonts are set per language with `:lang()`. The timeline times (18:06, 18:30) match the hero mockup, and `SIM_TEXT` in `app.js` uses the same ones. The auto-reset diagram (`.session-fig`) positions its bars with `--s` / `--e` hours on a 00:00–14:00 axis.
- Guide SEO: each page's JSON-LD `FAQPage` must list exactly the page's visible FAQ (`<summary>` text and answer, word for word), so editing a FAQ means editing both. Each locale has its own Open Graph image (`docs/assets/og-image.png` for zh-TW, `og-image-{zh-CN,en,ja}.png`), rendered from `scripts/og-image/template.html` (texts per language in its `T` table, no version number on the image). The image follows the guide's hero: the colour tokens are copied from `docs/styles.css`, the right side is the browser-toolbar popup mockup, and the ink band at the bottom is the 18:06 → 18:30 → 18:31 timeline, so a change to the guide's palette, mockup or timeline times needs the template updated and the four images re-rendered with `scripts/og-image/build.sh`. Check each rendered PNG, because longer languages wrap differently (the sample message is clamped to two lines). `og:image`, `twitter:image`, JSON-LD `image`/`screenshot` and the `<image:image>` entries in `docs/sitemap.xml` point to them. Chrome Web Store links are used without the `utm_source` parameter.
- Releasing: feature branches are merged into `main` locally (`--no-ff`), then `main` is pushed. Bump `manifest.json` `version` in the same push, or users will not be notified. The guide pages hard-code the version too (`v0.x.y` tags and JSON-LD `softwareVersion`, 3 per page × 4 pages); `scripts/bump-version.mjs` updates them. Pushing `main` also redeploys GitHub Pages. Each release also gets a user-facing entry (plain language, no internals) at the top of the four changelog pages, `docs/changelog/`, `docs/en/changelog/`, `docs/ja/changelog/`, `docs/zh-CN/changelog/`: move the `release-latest` tag to the new version, keep the same `kind-new` / `kind-improved` / `kind-fixed` labels, and mention a skipped version number in the page intro. The popup's 「已更新到」 notice links to `changelog/#v<version>` in the UI language (`CQ.version.changesUrl`) and the options page's About section links to the changelog, so `test/i18n.test.js` fails when the manifest version has no `#v<version>` entry on every changelog page. The changelog pages copy each locale's header and footer, so a nav or footer change on the guide pages goes there too; the nav's changelog item (`.nav-changelog`) is hidden between 861 and 1080px, where seven items do not fit.

## Fragile parts (claude.ai changes)

All DOM selectors live in `src/content/selectors.js`, each as a list of fallbacks; when a selector breaks, add the new one at the front of its list. Entries commented "2026-11 實測" were checked against the live site (composer, attachment cards, remove buttons, upload state, file input). One finding to keep in mind: claude.ai does not disable the send button while an attachment is uploading, so the code waits for the card's `data-state="pending"` / `aria-busy` to clear. `attachmentItem` takes the union of all its candidates (innermost matches only), unlike other groups that use the first candidate with results. The model picker (`modelSelector`, used by `src/content/model.js` to switch the auto-reset conversation to `autoResetModel` / `autoResetEffort`, default Haiku / medium) is a Base UI menu that only opens on the full pointerdown → mousedown → pointerup → mouseup → click sequence; effort levels are matched by position (低/中/高/超高/最高), models by name. Switching on `/new` changes the account-wide default model, while switching inside an existing conversation affects only that conversation, so the restore flow skips switching on `/new` (the first auto-reset message in a new dedicated conversation uses the current model). A failed switch is logged and reported (`keepalive.lastModelSwitch`), and the message is still sent. Endpoint paths and response-field aliases live in `usage.js` (`ENDPOINTS`, `FIELD_ALIASES`). Editor filling (`editor.js`) uses `execCommand('insertText')` first because ProseMirror ignores direct DOM edits. The README section "claude.ai 改版時最容易壞的地方" maps symptoms to files.

## Constraints from the original spec

- Permissions stay minimal: `storage`, `alarms`, `notifications`, host `https://claude.ai/*`.
- No external servers, no remote code, no data upload. The single exception is the new-version check (`checkForUpdate` in the SW): once a day, only for unpacked/development installs and only while the `updateCheck` setting is on, it GETs the public `manifest.json` on GitHub (`CQ.version.MANIFEST_URL`) with no parameters or cookies. Pushing a higher manifest version to `main` therefore notifies every GitHub user.
- Never forge or replay claude.ai's internal chat requests. Sending is always done by filling the editor and clicking the real send button.
- Text plus files the user attached from their computer are queued. Attachments the extension can't capture (Drive/GitHub, long-paste attachments, files attached before the content script loaded) mean the message is left alone. Attachment-only messages (no text) are never queued.
- Debug logs must not contain message content or attachment file names.
- New UI strings go in every `_locales/*/messages.json` file (the four languages plus the `zh_HK` copy) with the same key (`test/i18n.test.js` fails otherwise). They use named `{placeholder}` syntax, substituted by `CQ.t`, not chrome's `$1`. `htmlLang` sets `<html lang>` of the popup and options pages.
- claude.ai itself can be in any UI language, so text-based fallbacks (aria-label selectors in `selectors.js`, `LIMIT_PATTERNS` and `parseResetTimeFromText` in `usage.js`) cover English, Traditional/Simplified Chinese and Japanese.
- `data-i18n-label` in the popup and options HTML translates `aria-label`; never hard-code one (`test/i18n.test.js` checks).
- README, the guide pages and the store listing credit Claude Opus 5.5 up to 0.8.4 and Claude Opus 5.6 from 0.9.0. Commits carry the `Co-Authored-By` trailer of the model that wrote them. "Opus 5.5" in tests and selector comments is a model-menu label, not a credit.

`GUIDE.md` is the beginner-facing user guide (Traditional Chinese only; the other guide pages label their links to it). `store/STORE_LISTING.md` holds the Chrome Web Store listing text. `PRIVACY.md` is the privacy policy linked from the guide. `HANDOFF.md` (untracked) is a running Chinese-language log of decisions, unverified risks, and open TODOs. Read it when picking up work.
