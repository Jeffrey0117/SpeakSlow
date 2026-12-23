# AGENTS.md

給在這個 repo 裡工作的 AI 助手看的指引。使用者看得到的功能說明在 `README.md`。

## 這是什麼

聲聲慢（SpeakSlow）：常駐系統匣的 Electron 語音輸入工具。按一下觸發鍵錄音、再按一下停止，
文字貼到游標處。辨識由 Python 後端用 sherpa-onnx 在本機跑。
原始專案是 yan5xu/ququ（FunASR），這裡已全面改成 sherpa-onnx；看到 FunASR 字樣的檔案多半是遺跡。

## 指令（用 npm，不是 pnpm）

- `npm run dev`：Vite 開發伺服器（從 `src/` 跑，port 5173）+ Electron。不需要先 build。
- `npm start`：載入 `src/dist`，要先 `npm run build:renderer`。
- `npm test`：`node --test test/*.test.js`。
- `npm run lint` 目前跑不起來：根目錄與 `src/` 都沒有 `eslint.config.*`（只有 `web/` 有）。
- `npm run dev:restart` / `dev:restart:fast` / `dev:stop`：重建並用原始碼重啟。
  **Windows 上會用名字關掉正在執行的安裝版 `SpeakSlow.exe` 與 `sherpa_server.exe`**，
  使用者正在用聽寫時不要跑。
- `npm run selfcheck`：拿本機真實的 log 與資料庫檢查不變量（Windows 路徑）。
- `npm run build:backend`：PyInstaller 把 `sherpa_server.py` 打成 `build_pyi/dist/sherpa_server`。
- `npm run dist:win`：Windows 完整安裝檔（模型 → 後端 → 畫面 → electron-builder）。
  `build:win` 只檢查模型再跑 electron-builder，後端與畫面要已經建好。
  「模型」這一步（`scripts/prepare-models.mjs`）檢查每個要包進去的模型檔在不在、大小像不像樣，缺了才下載。
  產物在 `dist/SpeakSlow-Setup.exe`（約 1.0 GB，打一次十分鐘上下，很吃電腦，不要同時打兩個）。
- 打包前的守門在 `scripts/packaging-checks.cjs`（electron-builder 的 `beforePack`）：缺後端 exe、後端比 `.py` 舊、
  缺畫面、缺模型都會停下來，不會打出不能用的安裝檔。模型檔清單也在這裡，
  要跟 `package.json` 的 `extraResources` filter 一起改（`test/packaging-config.test.js` 會對）。
- 安裝檔收什麼由 `package.json` 的 `build.files` 決定，`electron-builder.lite.json` 要保持一致（同一支測試會對）。
  只給畫面用的套件放 `devDependencies`（Vite 已經打進 `src/dist`），放在 `dependencies` 會整包進安裝檔。
- 本機打包需要專案裡的 `.venv`（Python 3.10～3.12，`pip install -r requirements.txt`）；系統 Python 的套件版本不一定對。
- `npm run build:win:lite`：不含模型的輕量版（`electron-builder.lite.json`）。
- `npm run build:mac`：準備 `.venv` 與模型後打 arm64 dmg。
- Linux AppImage、macOS x64 只在 CI 打包（`.github/workflows/`）。

## 架構

### Python 後端
- `sherpa_server.py` 透過 stdin/stdout 傳 JSON，由 `src/helpers/sherpaManager.js` 啟動與管理。
- 開發模式由 `src/helpers/pythonResolver.js` 找 Python：先 `python/bin/python3.11`（舊的嵌入式路徑，
  現在沒有東西會產生它），再 `.venv`，再系統 Python。
  安裝版直接執行 PyInstaller 打好的 `resources/sherpa-backend/sherpa_server`，不需要 Python。
- 文字後處理（簡轉繁、標點規則、去口吃、數字還原、語音符號）在 `text_processing.py`。
- `power_qos.py`：要求 Windows 不要對辨識程序做省電節流。
- Python 依賴釘在 `requirements.txt`（sherpa-onnx、numpy、opencc、edge-tts、pyinstaller）。

### 模型
- 開發模式放在 `poc-sherpa/`，用 `python download_all_models.py` 下載
  （Paraformer、ct-transformer 標點、Zipformer 串流；Paraformer-small 與 Silero VAD 已在 git 裡）。
- 完整安裝檔把模型包進 `extraResources`；輕量版第一次開啟時下載到使用者資料目錄。
- 模型檔的檢查與下載在 `src/helpers/sherpaModelFiles.js`。

### 主行程
- `main.js` 啟動；管理器與模組在 `src/helpers/`（有 class 也有單純的函式模組）。
- IPC 處理器分在 `src/helpers/ipc/*.js`（ai、database、dictionary、emoji、hotkeys、system、
  transcription、window），由 `src/helpers/ipcHandlers.js` 載入。對外 API 經 `preload.js` 暴露。
- 錄音觸發鍵（右 Alt / 右 Ctrl / F8～F10、Esc 取消、連按兩下）由 `typelessManager.js` 用 uiohook 處理；
  其他全域快捷鍵由 `hotkeyManager.js` 用 Electron globalShortcut 註冊。
- 貼上與剪貼簿在 `clipboard.js`、`clipboardSwap.js`、`clipboardConvert.js`。
- 操作模式（語音指令）在 `commandMode.js`，翻譯 `translate.js`，朗讀 `tts.js`。
- 更新 `updateManager.js`（只在 Windows 安裝版生效）；選用的統計上傳 `statsReporter.js`、登入 `loginFlow.js`。

### 畫面
- Vite 以 `src/` 為根目錄，三個入口：`index.html`（主面板）、`history.html`、`settings.html`。
- 視窗由 `src/helpers/windowManager.js` 建立；開發模式載入 Vite，否則載入 `src/dist`。
- 沒有外部狀態庫：React hooks（`src/hooks/`）加 Electron IPC。
- 介面文字在 `src/i18n/`（zh-TW、zh-CN、en），新增字串三份都要加。
- Tailwind 4；Electron 專用的 class 有 `.draggable`、`.non-draggable`。

### 資料
- better-sqlite3，結構在 `src/helpers/database.js`；轉錄同時存 `raw_text` 與 `processed_text`，
  設定是 JSON 序列化的鍵值表。
- 資料分在兩個目錄：資料庫（歷史、字典、設定）在 `environment.js` 的 `getDataDirectory()`
  （Windows 是 `%APPDATA%\聲聲慢`）；錄音、log、筆記、熱詞、下載的模型在 Electron 的 userData。
- 錄音是 userData 下的 `audio/rec_*.wav`（當機救回的是 `recovered_*.wav`），啟動時依保留天數清掉舊檔。
- 安裝版與開發版共用同一份資料。

## 約定

- 記 log 用 `src/helpers/logManager.js`，不要 `console.log`；**聽寫內容、熱詞、AI 處理的文字不可以寫進 log**。
- `ELECTRON_USER_DATA` 由主行程設定，Python 端靠它找 log 與資料位置。
- 啟動 Python 子程序要帶 `windowsHide: true`。
- 已知未修：`clipboard.js` 的 `sendMacOSPaste` / `pasteLinux` 讀了 `pasteText` 裡的區域變數 `keepDictation`
  （`test/no-undefined-names.test.js` 的 KNOWN 清單），macOS / Linux 貼上後的剪貼簿還原因此不會執行。
- 環境變數只有 `DEEPSEEK_API_KEY`（AI 備援金鑰）與 `SHERPA_PROVIDER`（cpu / cuda）會影響桌面程式。

## 其他目錄

- `sherpa_web_server.py`、`web_security.py`、`requirements-web.txt`：選用的 FastAPI 辨識伺服器，與桌面程式獨立。
- `web/`：官方網站原始碼（Vite + React + TypeScript，GitHub Pages）。`website/` 是更早的靜態版。
- `docker/`、`docker-compose*.yml`：Web 伺服器的容器設定。
- `docs/`：規格與研究筆記；`docs/MACOS_SETUP.md` 是 macOS 開發與打包步驟。
