# Chrome Web Store 上架資料

這份文件整理「開發人員主控台」表單需要填的所有文字與數值，照抄貼上即可。最後更新：2026-12-10。

## 這次要上傳的：0.8.2（2026-12-10）

商店頁面：<https://chromewebstore.google.com/detail/abbkcakjnoagipikiagmmfmcjcopafld>

0.8.1 與 0.8.2 只改了設定頁與工具列小視窗的外觀（左側導覽、切換開關、線條圖示），功能、權限、資料處理都沒變，所以**說明文字、單一用途、權限理由、資料使用揭露都不用改**。

1. 開[開發人員主控台](https://chrome.google.com/webstore/devconsole) → Claude Queue →「套件」→「上傳新套件」，選 `dist/claude-queue-0.8.2.zip`
2. 「商店資訊」→ 螢幕截圖：加入（或換掉舊的）`store/screenshots/<語言>/2-popup.png` 與 `4-options.png`。主控台右上角可以切換語言，各語言傳各自資料夾裡的圖；只想傳一組就用 `zh_TW`（或 `en`）
3. 其他欄位不動，按「送審」

套件已經確認過：

- `dist/claude-queue-0.8.2.zip` 的內容和 GitHub `main`（`184ca23`）逐檔相同，`manifest.json` 版本是 0.8.2，權限仍是 `storage`、`alarms`、`notifications` 與 `https://claude.ai/*`
- 把這個 zip 解開後實際載入 Chrome：設定頁與小視窗都正常顯示、沒有主控台錯誤，切換設定會寫入並顯示「已儲存」
- 137 個單元測試通過

沒確認到的：新介面沒有在登入 claude.ai 的狀態下跑過完整流程（攔截、還原、送出）。這兩版沒有改那些程式，但如果想保險，上傳前在 `chrome://extensions` 用「載入未封裝項目」開一次。

## 0. 打包上傳檔

```bash
scripts/build-store.sh        # 語法檢查 + 單元測試 + 檢查 manifest 引用檔案 → dist/claude-queue-<version>.zip
```

zip 只含 `manifest.json`、`_locales/`、`icons/`、`src/`、`LICENSE`。在主控台「套件」頁上傳這個 zip。之後每次更新商店版都要先提高 `manifest.json` 的 `version`（商店不接受相同或較低的版本號），再重新打包上傳。

## 1. 基本資訊

| 欄位 | 值 |
|---|---|
| 名稱 | Claude Queue |
| 類別 (Category) | Productivity（生產力工具） |
| 語言 (Language) | 介面支援 English、繁體中文、简体中文、日本語（`_locales`），商店說明可分別填入各語言 |
| 版本 | 0.8.2（照 `manifest.json`） |

## 2. 單一用途說明（Single purpose）

審核表單會要求一句話說明「這個擴充功能只做一件事」。填：

> 在 claude.ai 用量達到上限時，自動保存你要送出的訊息，並在額度重置後協助你送出。
>
> (EN) Saves the message you tried to send when claude.ai's usage limit is reached, and helps you send it once your quota resets.

> ⚠ 2026-11 新增的「自動重設」功能超出上面這句話的範圍（它會在沒有排隊訊息時也自動送出訊息），審核可能會把它視為第二個用途。目前做法：保留功能（預設關閉），單一用途說明改填下面這段把它涵蓋進「管理 claude.ai 用量額度」這個單一用途；若審核仍退件，再考慮在商店版移除。
>
> 管理你在 claude.ai 的用量額度：用量達到上限時保存你要送出的訊息並在額度重置後協助送出，也可選擇在工作階段結束時自動開始下一個工作階段。
>
> (EN) Helps you manage your claude.ai usage limits: saves the message you tried to send when the limit is reached and helps you send it once your quota resets, and can optionally start your next session automatically when the current one ends.

> ⚠ 0.8.0 新增的「定時送出」也超出最初那句話的範圍：用量沒滿時，使用者可以把打好的訊息排到指定時間送出。它沿用同一個佇列與送出流程，到時間仍會先確認用量，所以上面那段「管理 claude.ai 用量額度」的說明還算涵蓋得到。審核若有疑問，可以補這一句：
>
> 使用者也可以自己指定時間，把已經打好的訊息排進同一個佇列，到時間後由相同流程送出。
>
> (EN) Users can also pick a time themselves to place a message they have already typed into the same queue; it is sent through the same flow when that time comes.

## 3. 簡短描述（Short description，上限 132 字元）

**繁體中文**（目前 `_locales/zh_TW/messages.json` 的 `extDescription`，可直接沿用）：

```
claude.ai 用量達上限時保存你要送出的訊息，額度重置後協助你送出。
```

**English**：

```
Saves messages you try to send when claude.ai usage is maxed out, and helps you send them after the limit resets.
```

## 4. 詳細描述（Detailed description，上限 16,000 字元）

### 繁體中文版

```
⚠️ Claude Queue 是社群開發的非官方工具，與 Anthropic 沒有隸屬、合作或背書關係。「Claude」是 Anthropic 的商標，這裡只用來說明本工具適用的網站。

訊息寫好按下送出，才發現 5 小時額度或每週額度已經用完，只好把整段提示詞先複製到別的地方，等額度重置後再回來貼上，還得記得回來。Claude Queue 會在這時候攔下訊息、存進本機佇列，額度重置後通知你，點一下就回到原本的對話，文字和附件都已經放回輸入框。

【運作方式】
1. 送出訊息時，如果偵測到用量已達上限，Claude Queue 會攔下這則訊息，不送到 claude.ai，改存進本機佇列並清空輸入框。
2. 額度重置後，你會收到桌面通知。
3. 點通知會開啟原本的對話，填回文字並重新加入附件，輸入框旁會出現確認列，可以選「送出」、「取消」或「保留在佇列」。
4. 不想每次手動確認的話，可以在設定頁開啟「重置後自動送出」，訊息還原後倒數 3 秒就會自動送出。這個選項預設關閉，開啟前會先跳出警告。

【自動重設（選用，預設關閉）】
claude.ai 的 5 小時工作階段要等你送出第一則訊息才開始倒數。開啟自動重設後，每次工作階段結束，Claude Queue 會在一個專用對話送出一則短訊息，讓下一個工作階段馬上開始倒數，例如睡覺時開著，起床時目前的工作階段很快就會重置，可以連續用到兩個工作階段。送出的訊息可以自訂，也可以指定這個對話使用的模型（預設 Haiku，最省額度），不會改到你平常的預設模型。電腦需要保持開機、不能睡眠，Chrome 也要開著。

【功能】
- 文字和你從電腦加入的附件（圖片、PDF 等）都能排隊，附件只存在本機，送出後就刪除。Google Drive 等連接的附件無法保存，這類訊息會照原本的方式處理。
- 工具列小視窗顯示 5 小時工作階段與每週用量的百分比，以及距離重置的時間。
- 佇列裡的訊息可以編輯、刪除、調整順序，或手動立即嘗試送出。失敗的訊息可以一次重試或清除。
- 用量超過門檻（預設 80%、95%）時通知你，工具列圖示與 claude.ai 頁面上也能顯示用量和離重置的時間（選用）。
- 定時送出：用量沒滿時，也能把打好的訊息排到指定時間送出。
- 排隊時選的模型（Haiku、Sonnet、Opus）會記下來，送出前切回去。
- 開著自動送出時，可以把單則訊息標成「這則要我確認」。放了好幾天沒送出的訊息也不會自動送出。
- 設定與佇列文字可以匯出成備份檔再匯入。也可以選擇保留最近 50 則已送出的訊息（預設關閉），方便複製或重新排隊。
- 同時開著好幾個 claude.ai 分頁時，各分頁會互相協調，同一則訊息不會送出兩次。
- 介面支援繁體中文、简体中文、English 與日本語，依瀏覽器語言自動切換。

【權限】
- storage、alarms、notifications：在本機儲存佇列與設定、排程重置檢查、發送通知。
- 網站權限只有 https://claude.ai/*，不會在其他網站執行任何動作。

【隱私】
所有資料都存在你自己的瀏覽器裡，沒有外部伺服器，不上傳任何資料，也不載入遠端程式碼，開發者收不到任何資料。隱私權政策：
https://github.com/ivantw829/claude-queue/blob/main/PRIVACY.md

【原始碼】
本專案以 MIT 授權開源，原始碼與完整說明：
https://github.com/ivantw829/claude-queue
新手教學：
https://ivantw829.github.io/claude-queue/

本專案由 Anthropic 的 Claude（Opus 5.5）在 Claude Code 中開發，作者提供需求規格。

【問題回報與建議】
請到 GitHub Issues，或加入 Discord：
https://discord.gg/yEpS7vSJtv

【已知限制】
- 只支援 claude.ai 網頁版聊天（含 Projects），不支援 Claude Code、桌面 App 與行動版。
- 用量資料與頁面結構不是公開 API，claude.ai 改版後，可能要等擴充功能更新才能繼續運作。
```

### English version

```
⚠️ Claude Queue is an unofficial, community-built tool. It is not affiliated with, endorsed by, or sponsored by Anthropic. "Claude" is a trademark of Anthropic, used here only to describe the site this tool works with.

You finish a message, hit send, and only then find out your 5-hour or weekly usage limit is maxed out. Now you have to copy the prompt somewhere, wait for the reset, and remember to come back and paste it. Claude Queue catches the message at that moment and saves it to a local queue. When your quota resets you get a notification, and one click takes you back to the conversation with your text and attachments already in the composer.

HOW IT WORKS
1. When you send a message and Claude Queue detects that your usage limit has been reached, it stops the message from going to claude.ai, saves it to a local queue, and clears the composer.
2. You get a desktop notification once your quota resets.
3. Clicking the notification opens the original conversation, fills your text back in, re-attaches your files, and shows a confirmation bar: Send, Cancel, or Keep in queue.
4. If you'd rather not confirm each time, turn on "Auto-send after reset" in settings: the restored message is sent after a 3-second countdown. This option is off by default and shows a warning before you turn it on.

AUTO RESET (OPTIONAL, OFF BY DEFAULT)
claude.ai's 5-hour session only starts counting down when you send your first message. With auto reset on, Claude Queue sends a short message in a dedicated conversation each time a session ends, so the next session starts right away. Leave it on overnight, for example, and the current session will be close to resetting when you wake up, so you get two sessions back to back. You can choose the message and the model used in that conversation (Haiku by default, the cheapest); your usual default model is not changed. Your computer must stay on and awake, with Chrome open.

FEATURES
- Queues text plus files you attached from your computer (images, PDFs, etc.). Files are stored only on your device and deleted once sent. Connected attachments such as Google Drive can't be saved, so those messages are left as they are.
- The toolbar popup shows your 5-hour session and weekly usage as percentages, plus the time until reset.
- Queued messages can be edited, deleted, reordered, or sent right away. Failed ones can be retried or cleared all at once.
- Warns you when usage passes a threshold (80% and 95% by default). The toolbar badge and a label on the claude.ai page can also show usage and the time until reset (optional).
- Send at a set time: even when you still have quota, a message you have typed can be queued for a time you pick.
- Remembers the model (Haiku, Sonnet or Opus) selected when a message was queued and switches back to it before sending.
- With auto-send on, single messages can be marked "Ask me first". Messages left unsent for several days are not sent automatically either.
- Settings and queued text can be exported to a backup file and imported again. Optionally keeps the last 50 sent messages (off by default) so you can copy or queue them again.
- With several claude.ai tabs open, the tabs coordinate so the same message is never sent twice.
- Interface in English, Traditional Chinese, Simplified Chinese and Japanese, following your browser's language.

PERMISSIONS
- storage, alarms, notifications: store the queue and settings locally, schedule reset checks, and show notifications.
- Site access is limited to https://claude.ai/*; nothing runs on any other site.

PRIVACY
All data stays in your own browser. There is no external server, no data upload and no remote code, and the developer receives nothing. Privacy policy:
https://github.com/ivantw829/claude-queue/blob/main/PRIVACY.md

SOURCE CODE
Open source under the MIT license. Source and full documentation:
https://github.com/ivantw829/claude-queue
Getting started guide:
https://ivantw829.github.io/claude-queue/en/

This project was built by Anthropic's Claude (Opus 5.5) in Claude Code, from requirements provided by the author.

FEEDBACK
Use GitHub Issues, or join the Discord:
https://discord.gg/yEpS7vSJtv

KNOWN LIMITATIONS
- Only works with the claude.ai web chat (including Projects); not with Claude Code, the desktop app, or mobile.
- The usage data and page structure are not a public API, so after a claude.ai redesign the extension may need an update before it works again.
```

## 5. 隱私權政策網址（Privacy policy URL）

上架表單「隱私權」頁籤要填一個公開網址。先把 `PRIVACY.md` push 到 GitHub（已經是這個 repo 的一部分），填：

```
https://github.com/ivantw829/claude-queue/blob/main/PRIVACY.md
```

> 若想要更正式、渲染更好看的頁面，可以之後用 GitHub Pages 把它發佈成一個獨立網頁，但 GitHub 直接渲染 Markdown 的頁面也符合「公開可讀的隱私權政策網址」的要求。

## 6. 權限理由（Permission justification，表單會逐一要求填寫）

| 權限 | 理由（可直接貼） |
|---|---|
| `storage` | 需要在使用者本機儲存待送出的訊息佇列、用量快照與使用者設定，才能在額度重置後正確還原並送出訊息。不涉及任何伺服器端儲存。 |
| `alarms` | 需要在預估的額度重置時間排程一次檢查（並在未重置時定期重試），才能即時通知使用者，而不需要持續輪詢消耗效能。 |
| `notifications` | 用量重置或有佇列項目需要使用者確認送出時，透過桌面通知提醒使用者，這是這個擴充功能的核心功能。 |
| Host permission `https://claude.ai/*` | 擴充功能只在 claude.ai 網頁聊天上運作：需要讀取頁面上的用量資訊、攔截使用者在額度已滿時的送出動作、並在重置後把文字填回輸入框。不會存取或執行於任何其他網域。 |

### 給審核人員的備註：程式碼裡的 GitHub 請求

程式碼裡有一段新版本檢查（`checkForUpdate`），會讀取 `https://raw.githubusercontent.com/ivantw829/claude-queue/main/manifest.json` 的版本號。它只在 `chrome.management.getSelf()` 回報 `installType === 'development'`（從原始碼載入）時執行，**商店安裝的版本不會發出這個請求**。它只讀取 JSON 裡的版本字串，不執行任何下載的內容，也不送出任何資料。審核若詢問，可貼：

> The code contains a version check that reads the version string from the public manifest.json on GitHub. It only runs for unpacked (developer mode) installs, as detected by chrome.management.getSelf().installType === 'development', so the Web Store build never makes this request. No code is downloaded or executed and no user data is sent.

## 7. 資料使用揭露（Data usage / "Are you using any of the following..." 表單）

CWS 的隱私權頁籤會問是否收集以下類別資料。因為本擴充功能**完全在本機運作、不傳送任何資料出裝置**，以下項目應全部勾選「否／不適用」：

- 個人識別資訊：否
- 健康資訊：否
- 財務與付款資訊：否
- 身分驗證資訊（密碼等）：否
- 個人通訊內容：否（訊息文字只存在本機 `chrome.storage.local`、附件只存在擴充功能的本機 IndexedDB，不會被傳送出裝置；重置後是透過 claude.ai 頁面本身送出，等同使用者自己操作。使用者開啟「保留已送出的訊息」時，最近 50 則的文字同樣只留在本機；匯出的備份檔由使用者自己存到電腦上，擴充功能不會傳送它）
- 網站內容：否
- 使用者活動（瀏覽紀錄、點擊等）：否
- 網站使用紀錄：否

並勾選聲明：
- 「我不會把使用者資料用於與本擴充功能核心功能無關的用途」：是
- 「我不會把使用者資料出售給第三方」：是
- 「我不會把使用者資料用於與核准用途無關的信用評分或放貸決策」：是

## 8. 截圖與圖示需求

| 素材 | 規格 | 狀態 |
|---|---|---|
| Store icon | 128×128 PNG，已有 `icons/icon128.png` | ✅ 已有，建議上架前再檢查一次邊角辨識度（見下方商標風險備註） |
| 螢幕截圖 | 1280×800 或 640×400 PNG/JPEG（不可有 alpha 透明通道），最少 1 張、最多 5 張 | ✅ #2、#4 已有（`store/screenshots/<語言>/`，四種語言，1280×800、無 alpha）；#1、#3、#5 要登入 claude.ai 手動拍，選用 |
| 小型宣傳圖（Small tile） | 440×280，選填但建議 | ❌ 待製作 |
| 行銷橫幅（Marquee） | 1400×560，只有被 Chrome 精選時才需要 | 可先略過 |

### 建議拍攝的 5 張截圖（依優先順序）

1. **用量達上限被攔截**：claude.ai 對話頁，輸入框下方或附近顯示「已存入佇列」的 toast 提示，搭配用量已達 100% 的畫面
2. **Popup 用量條 + 佇列列表**：點擴充功能圖示，顯示 5 小時／每週用量百分比、倒數計時，以及佇列中 1-2 筆項目。✅ `2-popup.png`：左邊是標語，右邊是工具列加上真的小視窗（示範資料）
3. **重置後的確認列**：還原流程跑完後，輸入框已填入文字、下方出現「送出／取消／保留在佇列」確認列
4. **設定頁**：左側區塊導覽加上最上面的「送出」「通知」兩區，看得到自動送出開關（含警告文字）與通知設定。視窗寬度要超過 860px，左側導覽才會出現。✅ `4-options.png`
5. **桌面通知**：macOS/Windows 系統通知彈出「額度已重置」的畫面截圖

> #2 與 #4 由 `scripts/store-screenshots/build.sh` 用無頭 Chrome 產生：載入真的 popup 與設定頁（`test/harness/preview.html?demo=1` 的示範資料），所以介面改了以後重跑一次就會更新。#2 的標語文字在 `scripts/store-screenshots/popup.html` 的 `T` 表，和 OG 圖用同一組。
>
> #1、#3、#5 需要真的登入 claude.ai 的帳號才能拍，建議跟 HANDOFF.md 第 9 節「在真實 claude.ai 上測試」一起做。

## 9. 商標與命名風險備註

- README 已有非官方聲明（第 9 行），詳細描述文字（本文件第 4 節）也放了同樣聲明在最前面 —— 這是 Google impersonation 政策要求的「不得暗示官方授權／背書／製作」最直接的因應方式，應該保留並放在每個使用者會看到的入口（store 描述開頭、README 開頭、選項頁 footer 都已經有或建議加）。
- 名稱「Claude Queue」直接使用了 Anthropic 的商標「Claude」。Google 的 impersonation 政策條文本身沒有明文禁止在名稱中使用第三方商標，重點在「是否暗示官方關係」；但這類名稱仍可能被 Anthropic 以商標申訴方式要求下架（Google 有提供 DMCA/商標申訴管道），風險無法完全排除。
- 圖示目前是橘色底＋放大鏡圖案（`icons/icon128.png`），橘色與 Anthropic 的品牌色系相近，但圖形本身不是 Anthropic 的 logo，整體仍算是低風險的原創圖示。
- **建議**：先以目前名稱＋明確非官方聲明送審；若被 Chrome Web Store 或 Anthropic 要求修改，備用方案是改名為不含「Claude」的名稱（例如「Queue Helper for AI Chat」「額度排隊小幫手」），並在描述裡改用「適用於 claude.ai」的說法。不建議現在就預防性改名，因為目前的聲明已經符合 Google 政策字面要求，等實際收到異議再改成本更低。
