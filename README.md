<div align="center">

<br/>

<img src="assets/icon.png" width="110" alt="聲聲慢 logo">

# 聲聲慢 (SpeakSlow)

### 用講的，比打字快好幾倍

**專為中文打造的本地語音輸入。開口說，文字直接落在你游標的位置。語音辨識全程在你電腦本地跑，聲音不上雲。免費、開源。**

<img src="https://img.shields.io/github/stars/Jeffrey0117/SpeakSlow?style=social" alt="Stars">
<img src="https://img.shields.io/badge/license-Apache_2.0-blue.svg" alt="License">
<img src="https://img.shields.io/badge/platform-Windows_｜_macOS_｜_Linux-0078D6" alt="Platform">
<img src="https://img.shields.io/badge/ASR-sherpa--onnx-orange" alt="ASR">
<img src="https://img.shields.io/badge/ASR-100%25_local-success" alt="Local ASR">

🌐 **[官方網站](https://jeffrey0117.github.io/SpeakSlow/)** ・ 📖 **[使用教學](https://jeffrey0117.github.io/SpeakSlow/#/guide)** ・ ⬇️ **[直接下載](#-下載windows--macos--linux)**

</div>

<br/>

> 按一下 **右 Alt 或右 Ctrl**（Mac 是右 Option）→ 講中文 → 再按一下，文字**自動貼到你游標所在的位置**。
> 語音辨識**完全在你電腦本地運行**，聲音不上傳。

<div align="center">

<img src="assets/demo.gif" width="300" alt="30 秒實測：講完即貼，全程本機">

🎬 <a href="https://jeffrey0117.github.io/SpeakSlow/demo.mp4">高畫質影片版</a>（講完即貼，全程本機）

</div>

<br/>

## 為什麼有人一天用它講了一萬八千字？

因為**講話本來就比打字快**，尤其中文。你只是需要一個「講完馬上變乾淨文字、直接落在游標處」的工具，而且不想把聲音上傳到任何地方。

> 「與同為本地端的 WhisperDesktop 相比，聲聲慢的轉譯速度**極快**，中文辨識表現不錯……本身也支援擴充 API KEY，可以再提升精準度。」
> <br/>出自「電腦王阿達」使用心得

- 🚀 **快**：講完就貼上。長講邊錄邊算，停下來時只剩最後一小段要解碼。
- 💬 **為 AI 對話而生**：跟 ChatGPT / Claude / Cursor 講很多話時，用講的比打字快太多；講完直接貼進對話框。
- 🔒 **辨識 100% 本地**：聲音不上傳任何伺服器。
- 🆓 **免費開源**：不用訂閱、不用註冊。

<br/>

## ⬇️ 下載（Windows / macOS / Linux）

<div align="center">

| 🪟 Windows | 🍎 macOS | 🐧 Linux |
|:---:|:---:|:---:|
| **[下載 .exe](https://github.com/Jeffrey0117/SpeakSlow/releases/latest/download/SpeakSlow-Setup.exe)**（完整版，約 1.2 GB） | **[Apple Silicon .dmg](https://github.com/Jeffrey0117/SpeakSlow/releases/latest/download/SpeakSlow-arm64.dmg)** | **[下載 .AppImage](https://github.com/Jeffrey0117/SpeakSlow/releases/latest/download/SpeakSlow.AppImage)** |
| **[輕量版 .exe](https://github.com/Jeffrey0117/SpeakSlow/releases/latest/download/SpeakSlow-Setup-lite.exe)**（約 190 MB） | **[Intel .dmg](https://github.com/Jeffrey0117/SpeakSlow/releases/latest/download/SpeakSlow-x64.dmg)** | |
| 完整版模型已內建；輕量版第一次開啟時才下載模型 | 見下方權限說明 | 貼上功能需要 `xdotool`（X11） |

</div>

> 🪟 **Windows 完整安裝版**會自動檢查 GitHub Releases 上的新版，背景下載、關閉程式時安裝；預設開機自動啟動（設定頁可關）。macOS 與 Linux 需自行下載新版。
>
> 🍎 **macOS 首次開啟**若顯示「已毀損」，不是檔案壞掉，是未簽章被系統擋。拖進「應用程式」後執行一次：`xattr -cr /Applications/SpeakSlow.app`。全域熱鍵與自動貼上需到「系統設定 → 隱私權與安全性 → 輔助使用」勾選 SpeakSlow。Mac 的預設觸發鍵是右 Option，也可在設定頁改成 F8～F10。

<br/>

## ✨ 它能做什麼

### 🎙️ 本地辨識
- **本地** sherpa-onnx **Paraformer（int8）**；弱 CPU 的電腦可在設定切到「效能模式」，改用較小的 Paraformer-small
- **輸出台灣標準繁體字**（OpenCC `s2tw`：「吃」不是「喫」）；中英混用時英文保留原文、不亂翻。介面語言設成簡體中文時輸出簡體
- **長講邊錄邊算**：錄音超過 12 秒後，講完的段落就先在背景解碼，停止時只剩尾巴要算
- **防幻聽**：Silero VAD 判定沒有人聲就不解碼、不貼字；超過 15 秒的錄音自動依停頓分段
- **自訂字典**：辨識後自動把錯字換成你指定的寫法（人名、產品、術語），可分類、匯入匯出；在面板上選字改過的詞（兩個字以上）會自動記進字典
- **語音打符號**：說「火焰表情」打出 🔥、說「書名號符號」打出《》，也能自己加
- **即時串流模式（實驗功能，預設關）**：邊講邊出字，用 Zipformer 串流模型；「熱詞」只在這個模式下生效

### 🧹 乾淨的輸出（以下全部**不需要 AI**、純本地規則）
- **自動標點**：ct-transformer 標點模型 + 句末語助詞規則（嗎 → ？、啊 → ！）
- **去口吃**：重複的字詞收成一次（我我我想 → 我想）、刪掉「呃」，但保留正常疊字（慢慢、謝謝）
- **阿拉伯數字還原**：連續三個以上逐字唸的數字變回阿拉伯數字（一二三 → 123、二〇二四 → 2024）
- **全形英數 → 半形**：`ｈｅｌｌｏ` → `hello`
- **自動列點、依停頓分行**：可選，預設關（分行只作用在短錄音）

### ⌨️ 順手的互動
- **按一下開始、再按一下停止並貼上**；錄音中 `Esc` 取消。觸發鍵預設是右 Alt 與右 Ctrl（兩顆都有效），可改成只用其中一顆或 F8～F10
- **貼到游標處**：貼完後剪貼簿預設留著剛講的那段話；可在設定改成「還原原本複製的內容」（目前只有 Windows 會還原），或連按兩下觸發鍵在兩者之間切換
- **修改上一句**（`Ctrl+Shift+E`）：打字或重講一次來改，還能用「北方的北、爛掉的爛」這種講法選字
- **貼上前先確認、貼上後自動 Enter**：可選，預設關
- **主控台也能用**（Windows）：傳統的 cmd / PowerShell 主控台視窗不接受貼上，會改成逐字輸入
- **面板一鍵 AI 開關**：不需要潤飾時直接關掉，要時再開
- 其他快捷鍵：顯示視窗 `Ctrl+Shift+Q`、複製上一句 `Ctrl+Shift+C`、把剪貼簿轉成繁體 `Ctrl+Alt+T` ／ 簡體 `Ctrl+Alt+S`（這幾個和操作模式的快捷鍵可在設定頁自訂）、快捷鍵小抄 `Ctrl+Shift+H`。Mac 的 Ctrl 是 Cmd

### 🗣️ 操作模式（`Ctrl+Shift+K`）
選一段文字，用講的下指令，內建指令可以串在一起講（「全選然後翻成英文」）：
- **繁簡轉換、翻譯**（英 / 中 / 日；翻譯走 Google 翻譯，會連網）
- **念出來**（Edge TTS，會連網；連不上時 Windows 與 macOS 改用系統內建語音）
- **記下來**：把選取的文字存進本機的筆記檔
- **潤稿、總結、寫成文案**，以及單獨講一句話的自由指令（這些需要設定 AI）
- **全選、複製、貼上、送出、清除**

### 📁 檔案轉錄
把影片或音檔拖進來（mp4、mov、webm、mp3、wav、m4a、ogg、flac），輸出純文字或 **SRT 字幕**，可複製或存檔。

### 🤖 AI 文字優化（可選，預設關）
- 接任何**相容 OpenAI** 的服務：內建 DeepSeek / Gemini / OpenAI 與**本地 Ollama** 的一鍵設定，其他服務（例如 LM Studio）自己填網址
- 內建為**台灣口語**調校的 prompt：潤飾、糾錯、去贅字、整理排版

### 📊 數據與歷史
- **數據儀表板**：總口述時間、字數、節省時間、平均速度、近 14 天每日字數
- **歷史**：搜尋（最近 100 筆）、統計、刪除、一鍵清空；錄音還在的那幾筆可以播放、下載
- **錄音保存與重新辨識**：錄音預設保留 30 天（可改成 7 天、90 天、永久，或不保存），錄音還在就能**一鍵重新辨識**
- **當機救援**：錄到一半程式中斷，下次開啟時那段錄音會回到歷史裡等你重新辨識

介面語言：繁體中文、簡體中文、English。

## 📊 作者本人天天在用（不是做好看的）

<div align="center">
<img src="assets/usage-dashboard.jpg" width="46%" alt="累計 36,707 字、省下 17 小時 22 分">
<img src="assets/usage-history.jpg" width="46%" alt="單日口述一萬八千字的歷史紀錄">

<em>口述 3 小時 = 省下 17 小時打字。有一天講了一萬八千字，可以出書了，書名就叫《我說的》。</em>
</div>

## 🔒 隱私：辨識在本地，聲音不外流

語音辨識在**你自己的電腦**跑，**聲音不上傳任何伺服器**。歷史、錄音、字典都存在本機的使用者資料目錄，跟程式碼分開。刪除或清空歷史只刪文字紀錄，錄音檔要等保留天數到了才清掉。

只有你主動使用下面這些功能時，**文字**才會離開電腦：

- **AI 文字優化 / 潤稿 / 自由指令**：文字送到你設定的 AI 服務。接本機的 Ollama 就整條都在本地。
- **面板上選字改錯**：只要設定頁存了 AI 金鑰，在面板的結果上選一小段字，就會把那句話送去 AI 服務要候選詞，面板的 AI 開關關著也一樣。
- **翻譯**：選取的文字送到 Google 翻譯。
- **念出來**：文字送到 Edge TTS。
- **使用統計上傳與排行榜**：預設關閉，要登入並自己打開才會送；只送字數、次數、時長、天數、版本與平台這些數字，不含任何文字或聲音。

另外，Windows 安裝版會連 GitHub 檢查更新；輕量版與即時串流模式會從 GitHub 下載模型。

## ⚖️ 跟其他工具比

| | **聲聲慢** | 雲端語音服務 | 其他本地工具 |
|---|:---:|:---:|:---:|
| 速度 | **快（不用上傳）** | 中（要上傳） | 慢～中 |
| 中文 / 台灣用字 | **專門優化** | 一般 | 一般 |
| 隱私 | **辨識 100% 本地** | ⚠️ 聲音上雲 | 本地 |
| 自動貼到游標處 | **✅** | 多半沒有 | 多半沒有 |
| 價格 | **免費開源** | 多為付費 / 訂閱 | 不一定 |

## 🚀 開發者：從原始碼執行

需 **Node.js 22.13+**、**Python 3.11 或 3.12**：

```bash
git clone https://github.com/Jeffrey0117/SpeakSlow.git
cd SpeakSlow

# Node 依賴
npm install

# Python 環境（開發模式會自動找 .venv，找不到才用系統 Python）
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements.txt   # macOS / Linux：.venv/bin/python

# 下載模型到 poc-sherpa/（Paraformer、標點、串流 Zipformer，約 1 GB；Paraformer-small 與 VAD 已在 repo 裡）
.venv/Scripts/python.exe download_all_models.py

# 啟動（Vite + Electron，改檔自動重載）
npm run dev
```

> 這三個大模型已在 `.gitignore` 排除，需執行 `download_all_models.py` 下載。macOS 的完整步驟見 [docs/MACOS_SETUP.md](docs/MACOS_SETUP.md)。

### 常用指令

| 指令 | 做什麼 |
|---|---|
| `npm run dev` | 開發模式：Vite 開發伺服器 + Electron |
| `npm start` | 用建好的畫面啟動（先跑 `npm run build:renderer`） |
| `npm test` | 跑 `test/*.test.js`（Node 內建測試） |
| `npm run dev:restart` | 重建畫面並用原始碼重啟；**Windows 上會先關掉正在執行的安裝版聲聲慢**。`dev:restart:fast` 不重建，`dev:stop` 只停掉 |
| `npm run selfcheck` | 拿本機真實的 log 與資料庫檢查近 7 天有沒有異常，並檢查最新 release 的檔案是否齊全（Windows，需要 `gh`） |
| `npm run dist:win` | 打包 Windows 完整安裝檔（模型 → PyInstaller 後端 → 畫面 → 安裝檔） |
| `npm run build:win:lite` | 打包不含模型的 Windows 輕量版 |
| `npm run build:mac` | 打包 macOS arm64 的 dmg |

Linux 的 AppImage 與 macOS Intel 版由 GitHub Actions 打包（`.github/workflows/`）。

### 設定

使用者設定都在程式的設定頁，存在本機資料庫。環境變數只有兩個會影響桌面程式，可寫在專案根目錄的 `.env`（範例見 `.env.example`）：

| 變數 | 作用 |
|---|---|
| `DEEPSEEK_API_KEY` | 設定頁沒填 AI 金鑰時用它當備援（走 DeepSeek） |
| `SHERPA_PROVIDER` | 標準辨識用的運算裝置，預設 `cpu`；`cuda` 需要自行安裝 CUDA 版的 sherpa-onnx（效能模式與標點固定用 CPU） |

### Web 辨識伺服器（選用）

`sherpa_web_server.py` 把同一套辨識包成 HTTP / WebSocket 服務，跟桌面程式各自獨立：

```bash
pip install -r requirements-web.txt
python sherpa_web_server.py      # http://127.0.0.1:8765
```

端點：`GET /health`、`GET /status`、`POST /transcribe`（Base64）、`POST /transcribe/file`、`GET` / `POST /hotwords`、`WS /ws/stream`。
預設只聽本機。可用環境變數調整：`HOST`、`PORT`、`ALLOWED_ORIGINS`、`API_TOKEN`、`MAX_AUDIO_BYTES`、`MAX_PENDING_JOBS`、`MAX_WS_CONNECTIONS`、`WS_HEARTBEAT_SECONDS`、`WS_IDLE_SECONDS`。

`web/` 是官方網站的原始碼（Vite + React + TypeScript）。

## 🛠️ 技術棧

- **前端**：React 19、Tailwind CSS 4、Vite ｜ **桌面端**：Electron（Windows / macOS / Linux）
- **語音辨識（本地）**：[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)：Paraformer（離線）、Silero VAD、ct-transformer（標點）、Zipformer（串流）；安裝版的後端用 PyInstaller 打包，使用者不需要裝 Python
- **資料庫**：better-sqlite3 ｜ **全域熱鍵**：uiohook-napi ｜ **簡繁轉換**：OpenCC

## 🗺️ Roadmap

- [x] Windows / macOS / Linux 三平台安裝檔
- [x] 可自訂觸發鍵、阿拉伯數字還原
- [ ] 內建本地 LLM 一鍵設定
- [ ] 用音量 / 音高判斷問號、驚嘆號（韻律標點）

## 🤝 貢獻

歡迎 issue / PR！這是給中文使用者的工具，你的回饋就是方向。

### 程式碼貢獻者

[![Contributors](https://contrib.rocks/image?repo=Jeffrey0117/SpeakSlow)](https://github.com/Jeffrey0117/SpeakSlow/graphs/contributors)

### 社群回饋 🙌

感謝這些朋友的回報、建議、修法與實測，把產品一點一點推得更好：

[@webeasyplay](https://github.com/webeasyplay) · [@yhlhenry](https://github.com/yhlhenry) · [@MeteorVE](https://github.com/MeteorVE) · [@adamjwchen](https://github.com/adamjwchen) · [@Drava008](https://github.com/Drava008) · [@NaotoSama](https://github.com/NaotoSama) · [@m45801ch](https://github.com/m45801ch) · [@jaylooloomi](https://github.com/jaylooloomi) · [@artexwear](https://github.com/artexwear) · [@RYN6666999](https://github.com/RYN6666999) · [@Skywalker95241](https://github.com/Skywalker95241) · [@dick922](https://github.com/dick922) · [@GenKoKo](https://github.com/GenKoKo)

## 🙏 致謝

- [ququ (yan5xu/ququ)](https://github.com/yan5xu/ququ)：原始專案，本專案在其基礎上改用 sherpa-onnx 引擎並重做 UI 與互動。
- [sherpa-onnx (k2-fsa)](https://github.com/k2-fsa/sherpa-onnx)：本地語音辨識引擎。
- [Wispr Flow](https://wisprflow.ai/)：產品概念的啟發。

## ⭐ Star History

如果聲聲慢對你有幫助，給顆星支持一下，這是最實際的鼓勵 🌟

<a href="https://www.star-history.com/#Jeffrey0117/SpeakSlow&Date">
  <img alt="Star History Chart" src="assets/star-history.png" width="620" />
</a>

<sub>點圖看即時曲線</sub>

## 📄 授權

本專案採用 [Apache License 2.0](LICENSE)。
