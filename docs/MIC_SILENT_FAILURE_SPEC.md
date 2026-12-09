# 麥克風無聲失敗要講出來（Mic Silent Failure）

狀態：已實作（v1.0.40）

## 要解決什麼

聲聲慢有兩條**完全安靜的失敗路徑**。兩條都「成功」地走完全部流程，所以 log 的 error 層級乾淨、
後端回 `success: true`，使用者端什麼都沒有——講完沒出字，體感是「壞了」或「變慢」。

### 真實事件（2026-12-09）

Razer Seiren V3 Mini 的 USB 掉了（`Get-PnpDevice` 全部 `Present=False`）。聲聲慢：

1. `getUserMedia({ deviceId: { exact: 存的id } })` 失敗 → 退回系統預設，**只寫一行 `warn` log**，
   使用者完全不知道換了裝置。
2. 退到的預設是主機板 3.5mm 的「麥克風 (High Definition Audio Device)」，那個孔沒插東西 →
   錄到的只有底噪。
3. 後端 VAD 判定無語音，回 `{ success: true, text: "", no_speech: true }`。
4. 前端 `processAudio` 的防幻聽第二道防線 `console.log('未偵測到語音，跳過貼上與儲存'); return;`
   ——**什麼都不顯示**。

結果：13:48、22:11、22:12 三次錄音全部無聲落空，橫跨約 8 小時才被發現，而且是靠人去翻 log。
解碼本身只花 13～153ms；效能從來不是問題，但第一反應都會往效能方向誤查。

## 設計

### 1. 用音量把「沒收到聲音」和「你沒講話」分開

空結果只回一句「沒聽到語音」是不夠的——使用者無法分辨是自己沒講清楚，還是麥克風根本沒接。
錄音過程中本來就在算 RMS/峰值（餵給藥丸的音量條），把**整段的峰值**留下來即可判斷。

門檻 `SILENT_PEAK = 0.02`（-34 dBFS），用當天實測的數字定的：

| 來源 | 峰值 | dBFS |
|---|---|---|
| 12/05 正常口述（362 秒） | 0.1395 | -17.1 |
| 12/09 底噪 ×3 | 0.0097 ~ 0.0115 | -40.3 ~ -38.8 |

兩群差一個量級，-34 dBFS 落在中間，兩邊都有餘裕。

- 峰值 < 門檻 → `silent-input`：「麥克風沒收到聲音」＋叫人去檢查麥克風／重新選裝置
- 峰值 ≥ 門檻 → `no-speech`：「沒聽到語音，請再說一次」（有聲音但 VAD 不認）
- 峰值量不到（NaN / undefined）→ 當 `no-speech`。**寧可少講，不要憑空指控硬體壞掉。**

純函式放 `src/utils/micSignal.mjs`，比照 `recordingSanity.mjs`，用 `node --test` 守住。

### 2. 退回預設裝置要讓人看見

`useRecording.js` 的退回路徑除了原本的 log，另外發一則使用者看得到的提示，**帶上實際用的裝置名**
（「改用『麥克風 (High Definition Audio Device)』」），否則使用者無法判斷那是不是他要的那支。

### 3. 送到看得見的地方：口述時主面板是隱藏的

這是整件事的關鍵。口述（TypeLess）是對著別的 app 講話，主面板通常隱藏或迷你，**sonner toast
在隱藏視窗裡等於沒有**。既有的錄音藥丸（`typelessIndicatorWindow`）才是口述時唯一在畫面上的東西，
而且已經有 `flashTypelessIndicator()` 這條管線（剪貼簿手勢在用）。

所以提示走兩路：

- `showNotification()`：主面板／迷你模式看得到
- 新 IPC `flash-indicator` → `windowManager.flashTypelessIndicator()`：口述模式借藥丸閃字

藥丸是 240px 固定寬、`whitespace-nowrap`，**訊息必須 ≤ 12 個中文字**，所以 i18n 另備短句
（`panel.*Short`），不要把長訊息丟進去被切掉。

## 不在這次範圍

- **串流模式（`useStreamingRecording.js`）**沒有這個空結果守門，流程不同（持續吐部分結果），
  這次不動。
- 不加任何新設定，不做常駐橫幅。提示就是閃一下，不要變成另一個要關的東西。

## 驗收

- `npm test` 綠（含 `test/mic-signal.test.js`，fixtures 直接用上面那張表的實測值）
- `node scripts/check-i18n-keys.mjs` 三語系 key 與佔位符一致
- 拔掉麥克風 → 錄一次 → 藥丸閃「麥克風沒收到聲音」，log 有 dBFS 數字可事後對帳
