<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="Claude Queue 圖示">
</p>

<h1 align="center">Claude Queue</h1>

<p align="center">
  claude.ai 用量滿了先排隊，額度重置後再幫你送出。
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/abbkcakjnoagipikiagmmfmcjcopafld"><img src="https://img.shields.io/chrome-web-store/v/abbkcakjnoagipikiagmmfmcjcopafld?label=Chrome%20%E5%95%86%E5%BA%97&color=d97757" alt="Chrome 線上應用程式商店版本"></a>
  <img src="https://img.shields.io/badge/Manifest-V3-3d3929" alt="Manifest V3">
  <img src="https://img.shields.io/badge/%E7%9B%B8%E4%BE%9D%E5%A5%97%E4%BB%B6-0-3d3929" alt="零相依套件">
  <img src="https://img.shields.io/badge/%E8%B3%87%E6%96%99-%E5%8F%AA%E5%AD%98%E5%9C%A8%E6%9C%AC%E6%A9%9F-d97757" alt="資料只存在本機">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-3d3929" alt="MIT License"></a>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/abbkcakjnoagipikiagmmfmcjcopafld"><b>從 Chrome 商店安裝</b></a>
  ・
  <a href="https://ivantw829.github.io/claude-queue/"><b>使用教學</b></a>
  ・
  <a href="https://ivantw829.github.io/claude-queue/changelog/">更新紀錄</a>
  ・
  <a href="https://discord.gg/yEpS7vSJtv">Discord 討論群組</a>
</p>

<p align="center">
  使用教學另有 <a href="https://ivantw829.github.io/claude-queue/en/">English</a>・<a href="https://ivantw829.github.io/claude-queue/ja/">日本語</a>・<a href="https://ivantw829.github.io/claude-queue/zh-CN/">简体中文</a> 版本
</p>

<p align="center">
  <img src="docs/assets/og-image.png" alt="Claude Queue：用量滿了先排隊，重置後自動送出" width="760">
</p>

---

Claude Queue 是 Chrome 擴充功能。claude.ai 用量達上限（5 小時工作階段上限或每週上限）時，你照常按下送出，訊息和附件會先存進佇列，等額度重置後通知你，並把訊息填回原本的對話，由你確認後送出。不需另外註冊帳號，沒有自己的伺服器，資料只存在你的電腦。

> 這是**非官方**的社群專案，與 Anthropic 沒有隸屬或合作關係，也未經 Anthropic 認可。「Claude」是 Anthropic 的商標，這裡只用來說明本工具適用的網站。
>
> **本專案完全由 Anthropic 的 Claude 開發。** 0.8.4 以前由 Claude Opus 5.5 開發，0.9.0 起由 Claude Opus 5.6 接手。作者提供需求規格，所有程式碼、介面文字、文件與測試都由 Claude 在 Claude Code 中撰寫完成。詳見[關於這個專案的開發方式](#關於這個專案的開發方式)。

## 目錄

**給使用者**：[為什麼需要](#為什麼需要-claude-queue)・[安裝](#安裝)・[使用方式](#使用方式)・[功能](#功能)・[進階功能](#進階功能)・[工具列視窗與設定頁](#工具列視窗與設定頁)・[隱私](#隱私)・[使用限制](#使用限制)・[常見問題](#常見問題)・[問題回報與社群](#問題回報與社群)

**給開發者**：[設計原則](#設計原則)・[從原始碼安裝與測試](#從原始碼安裝與測試)・[使用教學網站](#使用教學網站docs)・[運作方式](#運作方式)・[邊緣情況](#邊緣情況)・[資料儲存與網路請求](#資料儲存與網路請求)・[已知的技術限制](#已知的技術限制)・[改版對照表](#claudeai-改版時最容易壞的地方)・[專案結構](#專案結構)・[參與貢獻](#參與貢獻)・[開發方式](#關於這個專案的開發方式)

## 為什麼需要 Claude Queue

用量滿的時候，常常是你正想到一個好問題，或剛打完一大段 prompt。這時通常只能把文字複製到別處、記住幾點要回來，到時候再找回原本的對話貼上。

裝了 Claude Queue 之後，流程變成這樣：

1. 用量滿時照常按送出，訊息和附件會存進佇列，資料只存在你自己的電腦
2. 額度重置時，你會收到桌面通知
3. 點通知會開啟原本的對話、把文字和附件填回輸入框，你按「送出」就好

用量沒滿的時候完全不會攔截，跟沒裝一樣。Claude Queue 不會繞過任何用量限制，只是幫你把訊息延後送出。

## 安裝

| 方式 | 說明 |
| :--- | :--- |
| Chrome 線上應用程式商店（建議） | 一般使用者請用這個，Chrome 會自動更新，步驟見下方 |
| 從原始碼載入 | 想搶先試用 `main` 上的新功能或參與開發時使用，見[從原始碼安裝與測試](#從原始碼安裝與測試)。這種安裝不會自動更新，擴充功能會每天檢查一次有沒有新版本並通知你 |

商店版安裝步驟：

1. 打開 [Chrome 線上應用程式商店的 Claude Queue 頁面](https://chromewebstore.google.com/detail/abbkcakjnoagipikiagmmfmcjcopafld)，按「加到 Chrome」
2. 把 Claude Queue 釘選到工具列（拼圖圖示 → 圖釘）
3. 已經開著的 claude.ai 分頁要重新整理一次，擴充功能才會生效

商店版會自動更新，每個版本改了什麼可以看[更新紀錄](https://ivantw829.github.io/claude-queue/changelog/)。第一次安裝可以看[使用教學](https://ivantw829.github.io/claude-queue/)，裡面有更詳細的步驟、睡前自動重設的檢查清單與疑難排解。

需要 Google Chrome 116 以上，並在 Chrome 裡登入 claude.ai。只支援 claude.ai 網頁版（含 Projects），不支援 Claude 桌面 App、手機 App 與 Claude Code。

## 使用方式

### 平常

什麼都不用做。用量未滿時，擴充功能不會攔截任何東西。

### 用量滿了

1. 照常輸入訊息，按 Enter 或送出按鈕
2. 擴充功能會攔下這次送出、再查一次用量確認真的滿了，然後把文字、附件、對話網址與時間存入佇列
3. 確認存檔成功後才清空輸入框（附件也會從輸入區移除），頁面下方會顯示「用量已滿，訊息已排入佇列，預計 HH:MM 重置」。重置時間如果是從頁面提示文字推估，或完全解析不到（預設 5 小時後），會加註「（時間為估計）」
4. 工具列圖示會顯示佇列數量，橘色是等待中，綠色是可送出，紅色是有失敗項目

### 額度重置後

1. 到了重置時間（加 30 秒緩衝），擴充功能會確認用量真的已重置。還沒重置就每 2 分鐘重試，最多 10 次
2. 發出桌面通知「Claude 額度已重置」
3. 點通知後會開啟（或切換到）原對話分頁，文字自動填入輸入框
4. 頁面下方出現確認列「已還原訊息，要送出嗎？」，有三個選擇：
   - 送出：按下頁面上的送出按鈕，確認訊息出現在對話中後才從佇列移除
   - 取消：從佇列移除這則訊息，文字留在輸入框讓你自行處理
   - 保留在佇列：清空輸入框，訊息留在佇列，之後可以從工具列視窗再試
5. 同一個對話若有多則排隊訊息，會等 Claude 回應完成後依序還原下一則

## 功能

### 排隊與送出

- **用量沒滿時不干涉**：完全不攔截，跟沒裝一樣。
- **訊息不會弄丟**：確認存檔成功才清空輸入框，任何一步失敗都會把訊息保留在佇列，並提供「複製文字」。
- **附件一起排隊**：圖片、PDF 等你從電腦加入的檔案會連同文字存起來，重置後用頁面上的上傳按鈕加回去，等上傳完成才送出。
- **由你決定何時送出**：預設是通知加確認列，自動送出要你自己到設定頁開啟。
- **防止重複送出**：多個分頁、手動送出、送出中關閉分頁等情況都有處理。
- **記住模型**：排隊時選的是 Opus，重置後送出前會切回 Opus。

### 自動化（選用）

- **定時送出**：用量沒滿時，也能把訊息排到指定時間送出。
- **重置後自動送出**：不用確認，3 秒倒數後直接送出，倒數期間可以取消。
- **自動重設**：5 小時工作階段歸零時自動送出一則短訊息，讓下一個工作階段馬上開始倒數，起床時可以連續用到兩個工作階段。

### 用量與管理

- **準確的重置時間**：優先讀 claude.ai 的用量資訊，讀不到才解析頁面提示文字，推估的時間會標示「估計」。
- **用量快滿時提醒**：工作階段或每週用量超過門檻（預設 80%、95%）時通知一次，工具列圖示和 claude.ai 頁面右下角也可以顯示用量與重置倒數。
- **佇列管理**：調整順序、一次重試或清除失敗的訊息、把單則訊息改成「要我確認」、匯出與匯入備份。
- **多國語言介面**：英文、繁體中文、簡體中文、日文，跟著 Chrome 的語言設定自動切換。
- **新版本通知**：從 GitHub 安裝時，每天檢查一次有沒有新版本，有的話發通知並附上更新步驟（只讀版本號，可關閉）。商店版由 Chrome 自動更新。

## 進階功能

### 重置後自動送出（選用，預設關閉）

在設定頁開啟後，重置時會自動開啟分頁、填入訊息，3 秒倒數後送出，倒數期間可以取消。開啟前會跳出確認對話框。

自動送出需要 Chrome 開著、電腦沒有睡眠、claude.ai 維持登入。不符合時，會在下次 Chrome 啟動或電腦喚醒後補做。

### 自動重設（選用，預設關閉）

claude.ai 的 5 小時工作階段要等你送出第一則訊息才開始倒數。晚上睡覺時，工作階段結束後就一直停在歸零，起床送出第一則訊息後才重新開始。

開啟「自動重設」後：

1. 工作階段結束（加 90 秒緩衝）時，擴充功能確認目前沒有進行中的工作階段，而且每週上限沒滿
2. 開啟一個專用對話，倒數 3 秒並再確認一次用量，然後填入訊息（預設 `Hello World!`，可在設定頁修改）並送出。如果工作階段已經從別處開始（例如你用了手機或 Claude Code），這次就不送，頁面上會說明。第一次會開新對話，之後都用同一個，被刪除時會自動再開一個
3. 送出前會在專用對話的模型選單切到設定的模型與投入程度，預設是最省額度的 Haiku／中。切換只影響這個對話，不會改到你平常的預設模型。專用對話剛建立時的第一則用目前的模型送出，之後才切換
4. 下一個 5 小時工作階段就從這時開始倒數。例如凌晨 3 點自動送出，早上 7 點起床時，目前的工作階段 8 點就會重置，可以先用 1 小時，再接著用一個完整的新工作階段

注意事項：

- Chrome 必須開著，電腦不能睡眠（macOS 可以在終端機執行 `caffeinate -i`，或調整「電池／能源」設定），claude.ai 要保持登入
- 送出時會把 Chrome 視窗帶到最前面（全天都會運作，包含白天）
- 如果佇列裡有訊息正在自動送出，就不另外送，因為那則訊息本身就會開始新的工作階段。你自己已經用手機等裝置送過訊息時也不會送
- 連續失敗 3 次會暫停並發桌面通知，你再次使用 Claude 或重新開啟設定後恢復

### 定時送出

先在 claude.ai 分頁打好訊息，再從工具列視窗選時間，訊息會移進佇列，到時間後照一般流程確認用量再送。

## 工具列視窗與設定頁

### 工具列視窗（點工具列圖示）

- 工作階段（5 小時）與每週用量百分比、重置時間與倒數、資料來源
- 佇列清單：每則可以編輯文字、立即嘗試（開啟原對話並還原）、刪除（兩段式確認），以及用 ▲▼ 調整送出順序。在新對話頁一起排的幾則會整組移動
- 佇列上方的批次按鈕：重試失敗的、清除失敗的、清空佇列。批次重試會略過可能已經送出的訊息，那幾則要逐則按「立即嘗試」
- 開著自動送出時，每則多一個「這則要我確認」，那一則重置後不會自動送出，等你按「立即嘗試」
- 定時送出
- 已送出（要先在設定頁開啟「保留已送出的訊息」）：最近 50 則送出的訊息，可以複製或重新排隊

### 設定頁（工具列視窗右上角 ⚙，或在擴充功能頁按「詳細資料 → 擴充功能選項」）

設定頁左邊是區塊導覽（視窗窄於 860px 時收成頂端橫列），右邊依序是八個區塊，改了就自動儲存：

- **送出**：重置後自動送出（不需確認，預設關閉）；記住排隊時選的模型（預設開啟，送出前切回排隊當下的模型，新對話頁不切換）；放太久的訊息不自動送出（預設 3 天，超過的要你自己按「立即嘗試」）；保留已送出的訊息（預設關閉）
- **通知**：桌面通知開關；自動送出成功後通知我（預設關閉）；用量快滿時提醒我（預設 80%、95%）
- **顯示**：在 claude.ai 頁面上顯示用量（預設關閉）；工具列圖示顯示用量或倒數（預設不顯示）；用量輪詢頻率（預設 2 分鐘，多個分頁共用結果）
- **自動重設**：是否開啟、要送出的文字、使用的模型與投入程度（預設 Haiku／中，可選「不切換」）；只在指定時段送出（例如 06:00 到 23:00）；每週用量達到設定的百分比就暫停；區塊底部顯示上次結果（送出、略過或失敗）與最後一次檢查的結論
- **用量統計**：最近 7 天有幾個工作階段、碰到上限幾次、最近 10 個工作階段的最高用量，以及最近 12 週每週的最高用量（每週重置前 10 分鐘會再抓一次）
- **資料**：匯出／匯入備份（設定與佇列文字存成 JSON 檔；匯入的訊息一律是草稿，匯入也不會打開自動送出或自動重設）；清除所有資料
- **除錯**：debug log 開關，以及檢視、複製、清除 log；模擬「用量已滿」（測試用，見 [TESTING.md](TESTING.md)）
- **關於**：版本、教學與專案連結；自動檢查新版本的開關與上次檢查結果

## 隱私

- 佇列、設定與附件都只存在你自己的電腦，沒有自己的伺服器，不上傳任何資料
- 只在 `https://claude.ai/*` 運作，權限只有 `storage`、`alarms`、`notifications`
- 只有在你按送出，而且判斷為「用量已滿」時，才會讀取輸入框內容
- 送出一律透過頁面上的輸入框與送出按鈕，跟你自己操作一樣，不會重放或偽造 claude.ai 的內部請求
- 唯一對外的連線，是從 GitHub 安裝時每天讀一次 GitHub 上的版本號，可以關閉，商店版不會連

完整內容見[隱私權政策](PRIVACY.md)，儲存與網路請求的細節見下方的[資料儲存與網路請求](#資料儲存與網路請求)。

## 使用限制

- 只支援 claude.ai 網頁聊天（含 Projects），不支援 Claude Code、桌面 App、行動版
- 附件只支援你從電腦加入的檔案（選檔、拖放、貼上圖片）。Google Drive／GitHub 等連接的附件、長文字貼上自動轉成的附件、重新整理前就加入的檔案不會排隊，照原本方式處理
- 只有附件、沒有文字的訊息不會排隊
- 排隊時會記下模型（Haiku、Sonnet、Opus），投入程度與延伸思考等設定不會保存。在新對話頁排的訊息不會自動切換模型，還原時沿用頁面當下的設定
- 富文字格式（例如貼上的程式碼區塊）會以純文字還原
- 如果 claude.ai 在用量滿時把輸入框整個停用（不能打字），擴充功能也無法取得文字
- 用量資訊與頁面結構都不是 claude.ai 的公開 API，claude.ai 改版就可能失效，遇到時請回報

## 常見問題

**Q：這會讓我多用額度或繞過限制嗎？**
不會。Claude Queue 只是在你被擋的時候把訊息存起來，等額度恢復後再透過頁面上的送出按鈕送出，跟你自己晚點回來貼上送出完全一樣，不會呼叫 claude.ai 的聊天 API，也不會重放任何請求。

**Q：我的訊息會被傳到哪裡？**
哪裡都不會。佇列只存在你自己 Chrome 的 `chrome.storage.local`（附件在擴充功能的 IndexedDB），重置後是透過 claude.ai 頁面本身的上傳按鈕送出，跟你自己操作一樣。擴充功能對 claude.ai 的網路請求，只有以你的登入狀態讀取用量資訊（GET）。從 GitHub 安裝時另外會每天讀一次 GitHub 上的版本號，不帶參數也不帶 cookie，可以關閉。

**Q：可以傳檔案或圖片嗎？**
可以。用量沒滿時完全正常，擴充功能不會干涉。用量已滿時，你從電腦加入的檔案（選檔、拖放、貼上圖片）會連同文字一起排隊，重置後自動加回輸入區、等上傳完成再送出。自動送出模式也一樣，有任何一個檔案加不回去就不送，改發通知。Google Drive 等連接的附件、長文字貼上轉成的附件無法保存，這種訊息會照原本方式處理並提示你。附件處理依賴 DOM 選擇器，建議裝好後先照 [TESTING.md](TESTING.md) 第 3b 節測一次。

**Q：電腦睡眠或 Chrome 關閉時會怎樣？**
Chrome 關閉時無法通知。下次開啟 Chrome 時，擴充功能會依佇列重建排程，如果重置時間已經過了，會立刻檢查並通知你。電腦睡眠中錯過的排程，醒來後也會補觸發。

**Q：重置時沒開著 claude.ai，怎麼確認真的重置了？**
沒辦法確認，所以通知會寫「預計已重置（尚未確認）」。你點通知開啟對話後，頁面會再查一次用量，如果還沒重置，訊息會放回等待，不會硬送。

**Q：自動送出安全嗎？**
自動送出預設關閉。開啟後，訊息可能在你不在電腦前時送出，而那時對話情境可能已經改變。就算開啟了，送出前仍有 3 秒倒數可以取消。建議只在確定需要時使用。

**Q：同一個對話排了好幾則訊息會怎樣？**
會依排隊順序一則一則處理：送出第一則後，等 Claude 回應完成，再還原下一則並顯示確認列。

**Q：工具列視窗一直顯示「用量端點讀取失敗」？**
claude.ai 可能改了內部端點。擴充功能會改用頁面提示文字判斷，大部分情況仍能運作，但重置時間可能是估計值。請到 Discord 或 GitHub Issues 回報，並附上 debug log。

**Q：支援 Edge、Brave、Arc 嗎？**
Brave、Arc 等 Chromium 系瀏覽器可以直接從 Chrome 線上應用程式商店安裝，Edge 要先在擴充功能頁開啟「允許來自其他市集的擴充功能」。也可以用「載入未封裝項目」安裝。開發與測試主要在 Chrome 上進行，歡迎回報其他瀏覽器的使用結果。

**Q：支援 Claude 桌面 App 或 Claude Code 嗎？**
不支援，只支援 claude.ai 網頁版（含 Projects）。

## 問題回報與社群

使用心得、問題回報、claude.ai 改版通報與功能討論，都歡迎到 [Discord 討論群組](https://discord.gg/yEpS7vSJtv)或 [GitHub Issues](https://github.com/ivantw829/claude-queue/issues)。

回報問題時，請在設定頁開啟 debug log、重現問題，再按「複製 log」附上。log 不含訊息內容與檔名。

如果你用的是 ChatGPT，可以看姊妹專案 [ChatGPT Queue](https://github.com/ivantw829/chatgpt-queue)（預覽版，尚未在實際碰到上限時驗證）。

---

## 技術文件

以下是給開發者與貢獻者的說明。

## 設計原則

- Manifest V3、純 JavaScript，不需要建置，沒有相依套件
- 只在 `https://claude.ai/*` 運作，權限只有 `storage`、`alarms`、`notifications`
- 沒有自己的伺服器、不上傳任何資料、不載入遠端程式碼。唯一的外部連線是每天讀一次 GitHub 上的版本號（可關閉，商店版不會連）
- 不重放或偽造 claude.ai 的內部請求，送出一律透過頁面上的輸入框與送出按鈕，跟使用者自己操作一樣
- 不繞過任何用量限制，只延後送出
- DOM 選擇器與用量解析各自集中在一個檔案，claude.ai 改版時容易修，找不到元素會明確提示

| 層級 | 技術 |
| :--- | :--- |
| 擴充功能 | Chrome Manifest V3，純 JavaScript classic script，共用程式掛在 `globalThis.CQ` |
| 背景 | service worker：佇列的唯一寫入者（promise mutex 序列化）、`chrome.alarms` 排程、通知 |
| 頁面內 | content scripts 依 `manifest.json` 順序載入，頁面內 UI 用 Shadow DOM |
| 儲存 | `chrome.storage.local`（佇列、設定、用量快照）、擴充功能的 IndexedDB（附件） |
| 介面語言 | `_locales/` 四種語言，`CQ.t` 代換具名佔位符 |
| 測試 | Node 內建測試執行器，用 `vm` 載入真正的 service worker；瀏覽器測試頁跑真正的 ProseMirror |
| 使用教學 | `docs/` 手寫靜態網站，發布在 GitHub Pages |

## 從原始碼安裝與測試

不需要 `npm install`，也沒有建置步驟。

1. `git clone https://github.com/ivantw829/claude-queue.git`
2. 在 `chrome://extensions` 打開「開發人員模式」，按「載入未封裝項目」選這個資料夾
3. 重新整理已開著的 claude.ai 分頁

改了程式碼後，在擴充功能頁按重新整理鈕，再重新整理 claude.ai 分頁。跑測試需要 Node.js，預覽頁面需要 Python 3，產生圖片的腳本需要 Google Chrome。

| 指令 | 說明 |
| :--- | :--- |
| `node --test test/` | 全部單元測試（Node 內建測試執行器，約 15 秒） |
| `node --test --test-name-pattern="<名稱>" test/` | 只跑名稱符合的測試 |
| `for f in $(find src -name '*.js'); do node --check "$f"; done` | 語法檢查 |
| `node scripts/run-harness.mjs` | 用無頭 Chrome 分組平行跑全部瀏覽器情境（約 1 分鐘） |
| `python3 -m http.server 8765` | 再開 <http://localhost:8765/test/harness/index.html>，在瀏覽器裡逐一看情境執行（約 4 分鐘） |
| `(cd docs && python3 -m http.server 8799)` | 預覽使用教學網站 <http://localhost:8799/> |
| `scripts/build-store.sh` | 產生上架用的 `dist/claude-queue-<版本>.zip`（會先跑檢查與測試） |
| `node scripts/bump-version.mjs <版本>` | 發版時一次更新 `manifest.json` 與教學網站各頁的版本號和日期 |
| `scripts/guide-screenshots/build.sh` | 重新產生教學網站裡的小視窗與設定頁截圖，四種語言（需要 `cwebp`） |
| `scripts/og-image/build.sh` | 用無頭 Chrome 重新產生教學網站的四張預覽圖 |
| `scripts/store-screenshots/build.sh` | 重新產生商店截圖 #2（小視窗）與 #4（設定頁），四種語言 |

送出 PR 前，至少要通過單元測試、語法檢查與瀏覽器情境，GitHub Actions 也會跑這三項（`.github/workflows/test.yml`）。`test/site.test.js` 會檢查教學網站四種語言是否同步、FAQ 與結構化資料是否一致、內部連結是否有效。

`test/harness/index.html` 會在模擬的 claude.ai 頁面上，用真正的 ProseMirror 編輯器執行 content script。工具列視窗與設定頁會在載入時呼叫 `chrome.*`，不能直接在一般分頁開啟，請改用 `test/harness/preview.html?page=popup&lang=zh_TW`（或 `page=options`），它會用模擬的 `chrome` 物件與範例佇列載入真正的頁面。手動測試清單與模擬「用量已滿」的方法見 [TESTING.md](TESTING.md)。

### 使用教學網站（`docs/`）

使用教學發布在 GitHub Pages，推送 `main` 就會重新部署。四種語言各是一份手寫的頁面：`docs/index.html`（繁體中文）、`docs/en/`、`docs/ja/`、`docs/zh-CN/`，共用 `docs/styles.css` 與 `docs/app.js`。改內容時四個頁面都要改。

每種語言另有一頁給使用者看的更新紀錄（`docs/changelog/`、`docs/en/changelog/`、`docs/ja/changelog/`、`docs/zh-CN/changelog/`），最新版在最上面。發版時四頁都要在最上面補一筆，用一般使用者看得懂的說法寫，並把「最新」標籤移到新版本。

- 配色沿用工具列視窗（`src/popup/popup.css`），圖示是 CSS mask，不用 emoji
- 首頁示意圖、時間軸與 `app.js` 的模擬文字都用同一組時間（18:06 用量已滿、18:30 重置），改其中一個要一起改
- 每頁的 JSON-LD `FAQPage` 必須和頁面上的常見問題逐字一致
- 擴充功能的通知會連到 `#install` 錨點，每個語言的頁面都要保留
- 每種語言各有一張 1200×630 的預覽圖（`docs/assets/og-image*.png`），由 `scripts/og-image/template.html` 產生，版面照教學網站首頁畫：左邊是標語，右邊是工具列視窗示意，底部是 18:06 → 18:30 → 18:31 的時間軸。改了網站的配色、示意圖或時間軸，就要更新範本並重跑 `scripts/og-image/build.sh`，產生後逐張檢查，因為各語言的文字長度不同、斷行位置也不同

## 運作方式

### 用量偵測（`src/content/usage.js`）

content script 在 claude.ai 頁面內以你的登入狀態做 GET 請求（與頁面同源，不需要額外權限）：

| 端點 | 用途 |
|---|---|
| `GET /api/organizations` | 取得組織 uuid（優先讀 cookie `lastActiveOrg`） |
| `GET /api/organizations/{uuid}/usage` | `five_hour` / `seven_day` 的 `utilization`（0–100）與 `resets_at` |

這兩個都是非公開的內部端點。2026-11 查證時，`/api/organizations` 確實存在（未登入會回 `account_session_invalid`）。回應格式是根據社群工具的紀錄，與 Claude Code 的 `/api/oauth/usage` 格式相同：`five_hour`/`seven_day` 物件，各有 `utilization` 與 `resets_at`。解析器也接受欄位別名與 epoch 時間戳。**第一次使用請照 TESTING.md 的第 0 步，用 DevTools 確認你帳號的實際回應。**

- 輪詢：開著 claude.ai 時每 N 分鐘一次，前景分頁優先，結果存在 `chrome.storage.local` 給所有分頁共用
- 送出前再查：你聚焦輸入框時會重新查一次，攔下送出後會再查一次（最多等 3 秒），如果其實已恢復，就不排隊並提示你再按一次
- 備援：端點失敗時，掃描頁面上**特定區域**（`role=alert/status`、輸入框附近的提示列，且文字少於 400 字）是否出現「usage limit」「已達上限」等字樣，並解析重置時間。解析失敗就以 5 小時後作為保守預設，標示「時間為估計」
- 模型別的週上限（如 `seven_day_opus`）只顯示，不列入「已滿」判斷，因為擴充功能無法得知你目前使用哪個模型。如果真的被擋，頁面上的提示會讓 DOM 備援偵測接手

### 攔截（`src/content/interceptor.js`）

- 在 `window` 的 capture 階段監聽 `keydown`（Enter，不含 Shift+Enter，**也不含輸入法選字中的 Enter**）、`click`（送出按鈕），以及 disabled 送出按鈕上的 `pointerdown`
- 只處理 `isTrusted` 的真實使用者事件，擴充功能自己觸發的送出不會被攔
- 有附件時（`src/content/attachments.js`）：
  - 你親手加入檔案的當下（選檔、拖放、貼上圖片，只看 `isTrusted` 事件）就記下 `File`。排隊時把輸入區的每張附件卡片和記下的檔案一一對應，看得到檔名就比檔名，否則數量要相同
  - 對不上的附件（Google Drive／GitHub、長文字貼上轉成的附件、擴充功能載入前就加的）→ 顯示「這則訊息有無法保存的附件…」，**不攔截**，照原本行為處理
  - 單檔超過 30 MB、超過 20 個附件，或佇列裡的附件總共超過 300 MB → 不排隊
  - 只有附件、沒有文字的訊息不排隊（重複送出偵測靠文字比對）
  - 檔案先逐一交給 service worker，存在擴充功能自己的 IndexedDB（`src/background/filestore.js`），項目建立成功才清空輸入區
- 還原有附件的項目時：用頁面上的 `<input type="file">` 把檔案加回去（備援：合成拖放），等附件卡片到齊、上傳指示消失才填文字與倒數，按送出前會再確認一次
  - 輸入區原本就有附件 → 自動模式不送並通知，手動模式讓你選「移除後重新檢查／一起送出／保留在佇列」
  - 檔案加不回去或上傳逾時 → 自動模式重新整理後重試（最多 2 次），仍失敗就通知，手動模式可以「下載附件」自己加入

### 填入輸入框（`src/content/editor.js`）

claude.ai 的輸入框是 ProseMirror 富文字編輯器，直接改 DOM 會被編輯器的內部狀態覆蓋，React 端也不會知道「有內容可送出」。依序嘗試以下方法，每一步都會讀回比對，成功就停：

1. **`document.execCommand('insertText')`（主要方法）**：瀏覽器會產生真實的 `beforeinput`/`input` 事件與 DOM 變更，ProseMirror 會把它讀回自己的 model，最接近真實打字。`execCommand` 雖然已標示 deprecated，Chrome 仍完整支援，而且是目前唯一能產生「可信」編輯的方法。用真正的 ProseMirror 實測過：多行、空行、中文、60 行長文都能正確轉成段落
2. **逐行 `insertText` + `insertParagraph`**：如果方法 1 把換行合併了，就改用這個
3. **合成 `paste` 事件**（`ClipboardEvent` + `DataTransfer`）：ProseMirror 的貼上處理器能正確解析多行文字，但 claude.ai 會把長文字貼上自動轉成附件，所以只用在 2000 字以內
4. 全部失敗：確認列提供「複製文字」，讓你手動貼上（訊息仍保留在佇列，不會遺失）

### 佇列與排程（`src/background/`）

- 所有佇列異動都由 service worker 序列化處理（promise mutex），避免多分頁同時寫入造成覆蓋
- 每個項目：`id`（UUID）、`status`（`waiting` / `ready` / `sent` / `failed`）、`claim`（送出鎖定）
- **防重複送出**：送出前必須取得 claim（同一時間只會有一個分頁拿到），標記已送出要帶正確 token。按下送出前還會再確認並延長一次 claim，確認不了就不送。已送出的 id 另外記錄，就算有過時的請求也無法再送一次
- 自動送出一次只處理一則。指派給分頁後 1 分鐘還沒被領取，會重開一次，仍沒有回應就標記失敗並通知
- `chrome.alarms` 排在最早的重置時間加 30 秒。service worker 每次被喚醒、瀏覽器啟動（`onStartup`）、安裝更新（`onInstalled`）時都會依佇列重建 alarm
- 只有被指派給該分頁的還原工作才會填入（點通知或「立即嘗試」），同時開多個 claude.ai 分頁不會每個都填

## 邊緣情況

| 情況 | 處理 |
|---|---|
| 分頁被關閉（等待中） | 不影響，重置時會開新分頁 |
| 送出過程中分頁被關閉 | 標記 `failed`（「請確認是否已送出」），**不會自動重送** |
| 瀏覽器重啟、alarm 遺失 | `onStartup` 與每次喚醒都會依佇列重建 |
| 多個 claude.ai 分頁 | 用量快照共用、輪詢由前景分頁負責，還原只指派給一個分頁，claim 防止重複送出 |
| 原對話已刪除／網址變了 | 確認列詢問「要在目前這個對話送出嗎？」 |
| 你已經手動送出相同內容 | (a) 用量未滿時你手動送出與佇列相同的文字 → 送出成功後自動從佇列移除。(b) 還原時若對話最後 3 則訊息有相同內容 → 詢問「標記為已送出 / 仍要還原 / 保留」 |
| 輸入框已有其他文字 | 詢問是否覆蓋 |
| 重置時沒開 claude.ai | 無法確認，仍會通知（標示「預計已重置」），開啟頁面時會再確認一次。如果還沒重置，就放回等待 |
| 重試 10 次仍未重置 | 發通知說明，項目留在佇列，下次開 claude.ai 輪詢到已恢復時會自動標為可送出 |
| 擴充功能更新後舊分頁 | 提示重新整理頁面 |

## 資料儲存與網路請求

- 所有資料只存在 `chrome.storage.local`（佇列文字、對話名稱、用量快照、設定、log），排隊訊息的附件存在擴充功能自己的 IndexedDB
- 附件只存在這台電腦上，訊息送出、刪除或「清除所有資料」時一起刪除。送出失敗的項目會保留附件，讓你之後再試
- 只有在你按送出，且判斷為「用量已滿」時，才會讀取輸入框內容
- 為了確認送出成功、偵測重複，會在本機比對對話中**最近幾則你自己的訊息**的文字，只做比對，不保存、不傳送
- 已送出的訊息預設不保留。開啟「保留已送出的訊息」後，最近 50 則的文字會留在這台電腦上，關掉設定就刪除
- 用量統計只有數字（每個工作階段與每一週的最高用量、碰到上限的時間），工作階段約保留兩週，每週用量保留 12 週
- 匯出的備份檔含有佇列訊息的文字，存在你選的位置，之後由你自己保管
- debug log 只記錄事件、id、文字長度、附件數量與大小與狀態，**不記錄訊息內容、對話名稱與檔名**
- 網路請求只有同源 GET 用量端點（以你的登入狀態），以及從 GitHub 安裝時每天讀一次 GitHub 上 `manifest.json` 的版本號（不帶參數、不帶 cookie，可在設定頁關閉）

## 已知的技術限制

- 用量端點與 DOM 結構都不是公開 API，claude.ai 改版就可能失效（見下一節）
- 自動送出需要 **Chrome 開著、電腦沒有睡眠、claude.ai 維持登入**。不符合時會在下次 Chrome 啟動／電腦喚醒後補做。擴充功能會開啟分頁並把視窗帶到前景（`execCommand` 需要輸入框有焦點）
- 自動送出的保護原則是「寧可不送，也不送錯對話、不重複送」：
  - 送出前一刻會再確認目前就是原對話，不是就改開原對話，原對話已刪除則停止並通知
  - 確定沒送出時（文字仍完整在輸入框）會重新整理分頁再試，最多 2 次
  - 可能已送出但無法確認時，標記失敗並發桌面通知，不會自動重試
  - 輸入框原有的草稿會先存進佇列（標記「草稿」，不會自動送出）再覆蓋
  - 在新對話頁排入的多則訊息，會依序送進第一則建立的同一個新對話
- 確認送出成功的方法是偵測使用者訊息氣泡。如果該選擇器失效，會改用「輸入框清空＋開始生成」的弱判斷並提示
- 重置時間是 claude.ai 回報的時間。以頁面文字推估時精度只到分鐘，解析失敗時是保守估計（5 小時）

## claude.ai 改版時最容易壞的地方

| 症狀 | 原因 | 要改的檔案 |
|---|---|---|
| popup 顯示「用量端點讀取失敗」、來源一直是「頁面提示」或「無」 | 用量端點路徑或回應欄位改了 | `src/content/usage.js`：`ENDPOINTS`、`FIELD_ALIASES`、`parseUsageResponse()` |
| 用量滿了卻沒攔截（端點也失敗時） | 上限提示的文字或位置改了 | `src/content/usage.js` 的 `LIMIT_PATTERNS`、`parseResetTimeFromText()`，以及 `src/content/selectors.js` 的 `limitBanner` |
| 頁面跳出「找不到頁面元素『editor／sendButton／userMessage』，介面可能已改版」 | DOM 結構或 aria-label 改了 | `src/content/selectors.js`：在對應清單最前面加上新的選擇器 |
| 還原時顯示「無法自動填入輸入框」 | 編輯器換掉了（不再是 ProseMirror），或填入方式失效 | `src/content/editor.js` 的 `fill()` / `getText()` |
| 送出後被標記「失敗」，但其實有送出 | 使用者訊息氣泡的選擇器改了 | `src/content/selectors.js` 的 `userMessage` |
| 有附件時沒有排隊、提示「無法保存的附件」 | 附件卡片的選擇器改了，數量對不上 | `src/content/selectors.js` 的 `attachmentItem`（每個附件一張卡片） |
| 附件訊息排隊了，但輸入區的附件沒被移除 | 附件移除按鈕的選擇器改了 | `src/content/selectors.js` 的 `attachmentRemove` |
| 還原時「附件沒辦法自動加回輸入區」 | 上傳用的 `<input type="file">` 改了，或不再接受程式設定的檔案 | `src/content/selectors.js` 的 `fileInput`，以及 `src/content/attachments.js` 的 `attach()` |
| 設定頁「最後一次檢查」顯示「模型切換失敗」，自動重設用了別的模型 | 模型選單的按鈕或項目結構改了 | `src/content/selectors.js` 的 `modelSelector`，以及 `src/content/model.js` |
| 附件加回去了卻一直等不到送出（上傳逾時） | 上傳中指示的選擇器抓到別的元素 | `src/content/selectors.js` 的 `attachmentUploading` |

## 專案結構

```
manifest.json
_locales/
  en/messages.json           英文（預設語系：Chrome 介面語言沒有對應翻譯時使用）
  zh_TW/messages.json        繁體中文
  zh_HK/messages.json        與 zh_TW 完全相同，讓香港使用者不會顯示成英文
  zh_CN/messages.json        簡體中文
  ja/messages.json           日文
icons/                       16/32/48/128 px
src/
  shared/                    service worker、content script、popup、options 共用
    constants.js             storage key、狀態、時間常數、訊息類型
    i18n.js                  t()、applyI18n()、時間格式化
    settings.js              設定預設值、讀寫、跨環境同步
    logger.js                debug log（環狀緩衝 500 筆）
    text.js                  文字比對、對話網址正規化、uuid
    session.js               工作階段狀態、是否該送自動重設訊息、訊息是否放太久
    version.js               版本比較、使用教學與版本檢查的網址
    ui.css                   設定頁與小視窗共用的顏色、各語言字型、線條圖示（與 docs/styles.css 同一套）
  background/
    service-worker.js        進入點：載入其他檔案、註冊事件監聽、啟動時整理狀態
    core.js                  佇列與設定的存取（唯一寫入者）、共用工具
    notices.js               通知、工具列圖示、用量提醒
    reset.js                 重置時間的排程與確認
    dispatch.js              把訊息指派給分頁還原、自動接續下一則、放棄並通知
    keepalive.js             自動重設
    update.js                新版本檢查、安裝與更新後的處理
    handlers.js              各種訊息的處理函式
    filestore.js             佇列附件的存放（擴充功能的 IndexedDB）
  content/                   依 manifest 順序載入
    selectors.js             ⚠ 所有 DOM 選擇器與備用選擇器
    usage.js                 ⚠ 用量端點、欄位解析、DOM 備援、重置時間解析、模擬
    editor.js                ⚠ ProseMirror 讀取／清空／填入
    model.js                 ⚠ 自動重設送出前切換模型與投入程度（操作模型選單）
    attachments.js           ⚠ 記下你加入的檔案、排隊時對應附件、還原時加回去
    ui.js                    頁面內提示與確認列（Shadow DOM）
    sender.js                與 SW 溝通、按送出、確認送出成功
    interceptor.js           攔截 Enter 與送出按鈕
    restore.js               重置後還原流程
    main.js                  進入點：用量狀態、輪詢、換頁偵測
  popup/                     工具列彈出視窗
  options/                   設定頁
test/                        單元測試與瀏覽器測試頁（test/harness/）
docs/                        使用教學網站（GitHub Pages）
  index.html                 繁體中文（en/、ja/、zh-CN/ 是其他語言）
  changelog/                 更新紀錄（每種語言資料夾下各有一份）
  styles.css、app.js         四個語言共用的樣式與互動
  404.html                   找不到頁面時顯示，四種語言的連結
  assets/                    圖示、各語言的預覽圖（og-image*.png）與介面截圖（shots/）
scripts/
  build-store.sh             產生上架用的 zip
  bump-version.mjs           更新各處的版本號
  guide-screenshots/         教學網站介面截圖的產生腳本（輸出到 docs/assets/shots/）
  og-image/                  預覽圖範本與產生腳本
  store-screenshots/         商店截圖的範本與產生腳本（輸出到 store/screenshots/）
store/STORE_LISTING.md       Chrome 線上應用程式商店的上架文字
GUIDE.md                     新手教學（繁體中文）
PRIVACY.md                   隱私權政策
TESTING.md                   手動測試清單
```

標 ⚠ 的檔案依賴 claude.ai 的內部結構，改版時最可能需要修改。

### 新增語系

介面語言跟著 Chrome 的語言設定（`chrome://settings/languages`）自動切換，目前支援英文、繁體中文、簡體中文、日文，其他語言顯示英文。

新增語系：複製 `_locales/en/messages.json` 到 `_locales/<語系代碼>/messages.json`（例如 `ko`），翻譯 `message` 的值即可。`{name}` 是具名佔位符，請保留。`htmlLang` 填該語言的 BCP 47 代碼（例如 `ko`）。`test/i18n.test.js` 會檢查每個語系的 key 與佔位符是否和英文一致。

新增介面文字時，每個語系的 `messages.json` 都要加同一個 key，`zh_HK` 要和 `zh_TW` 保持完全相同。

## 參與貢獻

歡迎各種形式的貢獻：

- 回報問題：開 GitHub Issue，說明 Chrome 版本、重現步驟，並附上設定頁「複製 log」的內容（log 不含訊息內容）
- claude.ai 改版修正：最常見的貢獻。請參考上面的[改版對照表](#claudeai-改版時最容易壞的地方)，通常只需要修改 `selectors.js` 或 `usage.js`
- 翻譯：新增 `_locales/<語系>/messages.json`
- 功能建議：先到 Discord 或 Issues 討論，再開 PR

開 PR 前請：

1. 保持零依賴、不需建置（不引入框架或打包工具）
2. 不新增權限，除了現有的版本檢查之外不加入外部網路請求，也不載入遠端程式碼
3. 不加入任何呼叫或重放 claude.ai 聊天 API 的行為
4. 介面文字放在 `_locales`，不要寫死在程式碼裡
5. 依照 [TESTING.md](TESTING.md) 跑過相關的測試項目

## 關於這個專案的開發方式

這個專案**完全由 Anthropic 的 Claude 開發**，透過 Claude Code 完成。0.8.4 以前由 Claude Opus 5.5（`claude-opus-5-5`）開發，0.9.0 起由 Claude Opus 5.6（`claude-opus-5-6`）接手。

- 作者提供的：需求規格，包括目標流程、MVP 範圍、技術限制、安全與隱私要求、交付內容
- Claude 完成的：
  - 查證 claude.ai 用量端點
  - 架構設計與全部程式碼（manifest、service worker、content scripts、popup、options）
  - 介面文字與 i18n 結構
  - 圖示（用程式產生）
  - README 與手動測試清單
  - 四種語言的使用教學網站與預覽圖
  - 交付前的自我測試：單元測試、在真正 ProseMirror 編輯器上的操作測試、以模擬 chrome API 測試 service worker 流程（詳見 [TESTING.md](TESTING.md) 最後一節）

給 AI 程式助理的專案規範（架構、不可破壞的防重複送出保證、發版步驟、claude.ai 改版時要改哪裡）寫在 [CLAUDE.md](CLAUDE.md)，用 Claude Code 參與開發時會自動讀取，人類貢獻者也可以當成架構導覽。

AI 寫的程式碼一樣可能有錯，claude.ai 的內部結構也隨時可能改變。使用前請自行測試，發現問題歡迎回報或直接修正。

## 授權

[MIT License](LICENSE)。可以自由使用、修改、散布，但請保留授權聲明。本軟體依「現狀」提供，不附任何保證。
