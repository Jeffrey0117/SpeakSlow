const { spawn } = require("child_process");
const fs = require("fs");
const https = require("https");
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const PythonResolver = require("./pythonResolver");
const { SherpaModelFiles, ASR_MODEL_CONFIG, STREAMING_MODEL_CONFIG } = require("./sherpaModelFiles");

// 熱詞是使用者自己填的人名、專有名詞：日誌只記數量，不記詞本身。
const summarizeHotwords = (result) => ({
  success: !!result?.success,
  enabled: result?.enabled,
  score: result?.score,
  count: Array.isArray(result?.words) ? result.words.length : 0,
  ...(result?.error ? { error: result.error } : {}),
});

// 模型檔的檢查、下載、解壓在 sherpaModelFiles.js（父類別）；這裡管後端程序與辨識指令。
class SherpaManager extends SherpaModelFiles {
  constructor(logger = null, options = {}) {
    super();
    this.logger = logger || console;
    this.pythonResolver = new PythonResolver(this.logger);
    this.platform = options.platform || process.platform;
    this.userDataPath = options.userDataPath || null;
    this.projectRoot = options.projectRoot || path.join(__dirname, "..", "..");
    this.spawnFn = options.spawnFn || spawn;
    this.httpsGet = options.httpsGet || https.get;
    this.sherpaInstalled = null;
    this.isInitialized = false;
    this.modelsInitialized = false;
    this.initializationPromise = null;
    this.serverProcess = null;
    this.serverReady = false;
    this.modelsDownloaded = null;

    // Sherpa-ONNX 模型配置（比 FunASR 簡單得多）
    this.modelConfig = { ...ASR_MODEL_CONFIG, required_files: [...ASR_MODEL_CONFIG.required_files] };
    this.streamingModelConfig = STREAMING_MODEL_CONFIG;
  }

  getSherpaServerPath() {
    // 獲取 Sherpa 服務器腳本路徑
    const isDevelopment =
      process.env.NODE_ENV === "development" ||
      !require("electron").app?.isPackaged;

    if (isDevelopment) {
      return path.join(__dirname, "..", "..", "sherpa_server.py");
    } else {
      return path.join(
        process.resourcesPath,
        "app.asar.unpacked",
        "sherpa_server.py"
      );
    }
  }

  getBundledServerExe() {
    // 打包後的 PyInstaller 後端（resources/sherpa-backend/sherpa_server[.exe]）。
    // 開發時這個路徑不存在 → 自動退回用 Python 跑 sherpa_server.py。
    // （Windows = sherpa_server.exe；macOS / Linux = sherpa_server。舊版在非 win32
    //  直接回 null，導致 Mac/Linux 打包版永不使用 bundled 後端 → 卡在「模型載入中」。
    //  by webeasyplay PR #3）
    if (!process.resourcesPath) return null;
    const executableName = process.platform === "win32" ? "sherpa_server.exe" : "sherpa_server";
    return path.join(
      process.resourcesPath,
      "sherpa-backend",
      executableName
    );
  }

  // Python 解析（嵌入式/系統 Python 尋找、環境變數）抽至 pythonResolver.js；
  // 保留同名委派讓內部呼叫點不變。
  getEmbeddedPythonPath() { return this.pythonResolver.getEmbeddedPythonPath(); }
  setupIsolatedEnvironment() { return this.pythonResolver.setupIsolatedEnvironment(); }
  buildPythonEnvironment() { return this.pythonResolver.buildPythonEnvironment(); }
  findPythonExecutable() { return this.pythonResolver.findPythonExecutable(); }


  async restartServer() {
    /**
     * 重啟 Sherpa 服務器
     */
    try {
      this.logger.info && this.logger.info("重啟 Sherpa 服務器...");

      if (this.serverProcess) {
        await this._stopSherpaServer();
        this.logger.info && this.logger.info("已停止現有 Sherpa 服務器");
      }

      this.serverReady = false;
      this.modelsInitialized = false;
      this.initializationPromise = null;
      this.startupFailed = false; // 手動重啟 = 重新計算啟動失敗狀態
      this._clearModelCache();

      const modelStatus = await this.checkModelFiles();
      if (!modelStatus.models_downloaded) {
        throw new Error("模型文件未下載，無法啟動服務器");
      }

      this.initializationPromise = this._startSherpaServer();
      await this.initializationPromise;

      this.logger.info && this.logger.info("Sherpa 服務器重啟完成");
      return { success: true, message: "Sherpa 服務器重啟成功" };
    } catch (error) {
      this.logger.error && this.logger.error("重啟 Sherpa 服務器失敗:", error);
      return { success: false, error: error.message };
    }
  }


  async initializeAtStartup() {
    try {
      this.logger.info && this.logger.info("Sherpa 管理器啟動初始化開始");

      // 打包版有自帶的 sherpa_server.exe → 跳過所有系統/嵌入式 Python 檢查
      const bundledExe = this.getBundledServerExe();
      if (bundledExe && fs.existsSync(bundledExe)) {
        this.logger.info &&
          this.logger.info("使用打包的 sherpa_server.exe", { bundledExe });
      } else {
        const pythonCmd = await this.findPythonExecutable();
        this.logger.info &&
          this.logger.info("Python 可執行文件找到", { pythonCmd });

        const sherpaStatus = await this.checkSherpaInstallation();
        this.logger.info &&
          this.logger.info("Sherpa-ONNX 安裝狀態檢查完成", sherpaStatus);
      }

      this.isInitialized = true;

      // 預初始化模型
      this.preInitializeModels();
      this.logger.info && this.logger.info("Sherpa 管理器啟動初始化完成");
    } catch (error) {
      this.logger.warn &&
        this.logger.warn("Sherpa 啟動初始化失敗，但不影響應用啟動", error);
      this.isInitialized = true;
    }
  }

  async preInitializeModels() {
    if (this.initializationPromise) {
      return this.initializationPromise;
    }

    // 啟動未就緒（超時/早退）自動重試一次：冷開機、防毒掃描會拖慢第一次
    // 模型載入，第二次因檔案已進系統快取通常數秒內完成。兩次都失敗才標記
    // startupFailed，讓前端能顯示錯誤並提供重試，而不是永遠轉圈。
    this.initializationPromise = (async () => {
      this.startupFailed = false;
      await this._startSherpaServer();
      if (!this.serverReady) {
        this.logger.warn &&
          this.logger.warn("Sherpa 首次啟動未就緒，自動重試一次");
        if (this.serverProcess) {
          try { await this._stopSherpaServer(); } catch (e) { /* 盡力而為 */ }
        }
        // 等舊進程的 close 事件收尾，避免它把新進程的引用清掉
        await new Promise((r) => setTimeout(r, 1000));
        await this._startSherpaServer();
      }
      if (!this.serverReady) {
        this.startupFailed = true;
        this.logger.error &&
          this.logger.error("Sherpa 服務器重試後仍未就緒，標記啟動失敗");
      }
    })();
    return this.initializationPromise;
  }

  async _startSherpaServer() {
    try {
      this.logger.info && this.logger.info("啟動 Sherpa 服務器...");

      const launch = await this._resolveServerLaunch();
      if (!launch) return;

      this.setupIsolatedEnvironment();
      const pythonEnv = this.buildPythonEnvironment();

      return new Promise((resolve) => {
        const modelPath = this.getModelCachePath();

        this.serverProcess = spawn(
          launch.command,
          [...launch.baseArgs, "--model-dir", modelPath],
          {
            stdio: ["pipe", "pipe", "pipe"],
            ...(process.platform === "win32" ? { windowsHide: true } : {}),
            env: pythonEnv,
          }
        );

        // 後端回了第一行 JSON（不論成功或失敗）之後，啟動流程就算結束
        const startup = { responded: false, resolve };

        this.serverProcess.stdout.on("data", (data) => this._onServerStartupOutput(data, startup));

        this.serverProcess.stderr.on("data", (data) => {
          const errorOutput = data.toString();
          this.logger.error &&
            this.logger.error("Sherpa 服務器錯誤輸出", { errorOutput });
        });

        this.serverProcess.on("close", (code) => {
          this.logger.warn &&
            this.logger.warn("Sherpa 服務器進程退出", { code });
          this.serverProcess = null;
          this.serverReady = false;
          this.modelsInitialized = false;

          if (!startup.responded) {
            resolve();
          }
        });

        this.serverProcess.on("error", (error) => {
          this.logger.error &&
            this.logger.error("Sherpa 服務器進程錯誤", error);
          this.serverProcess = null;
          this.serverReady = false;

          if (!startup.responded) {
            resolve();
          }
        });

        // 啟動超時：冷開機或防毒掃描會把第一次模型載入拖到 30 秒以上
        // （實測同一台機器冷快取 14 秒＋、熱快取 1.3 秒），放寬到 90 秒；
        // 真的超時由 preInitializeModels 再自動重試一次。
        setTimeout(() => {
          if (!startup.responded) {
            this.logger.warn &&
              this.logger.warn("Sherpa 服務器啟動超時");
            if (this.serverProcess) {
              this.serverProcess.kill();
            }
            resolve();
          }
        }, 90000);
      });
    } catch (error) {
      this.logger.error && this.logger.error("啟動 Sherpa 服務器異常", error);
    }
  }

  // 決定後端要怎麼啟動：打包後用 PyInstaller 的 sherpa_server.exe（免 Python），
  // 開發時退回用 Python 跑 sherpa_server.py。啟動不了就回 null（原因已寫進 log）。
  async _resolveServerLaunch() {
    const bundledExe = this.getBundledServerExe();
    const useBundled = bundledExe && fs.existsSync(bundledExe);

    // 打包的 sherpa_server.exe 自帶 sherpa-onnx，免檢查系統 Python。
    if (!useBundled) {
      const status = await this.checkSherpaInstallation();
      if (!status.installed) {
        this.logger.warn &&
          this.logger.warn("Sherpa-ONNX 未安裝，跳過服務器啟動");
        return null;
      }
    }

    const command = useBundled ? bundledExe : await this.findPythonExecutable();
    const serverPath = useBundled ? bundledExe : this.getSherpaServerPath();
    const baseArgs = useBundled ? [] : [serverPath];

    this.logger.info &&
      this.logger.info("Sherpa 服務器配置", {
        mode: useBundled ? "bundled-exe" : "python-script",
        command,
        serverPath,
        serverExists: fs.existsSync(serverPath),
      });

    if (!fs.existsSync(serverPath)) {
      this.logger.error &&
        this.logger.error("Sherpa 服務器未找到，跳過服務器啟動", {
          serverPath,
        });
      return null;
    }
    return { command, baseArgs };
  }

  // 啟動期間後端印出來的東西：一行一行看，是 JSON 就交給 _onServerStartupResponse
  _onServerStartupOutput(data, startup) {
    // 這個監聽器在啟動後不會拆掉，之後流過來的每一行都是指令的回覆——
    // 也就是使用者講的話（text / raw_text）、選取的文字、熱詞清單。
    // 啟動已經有結果就什麼都不記：那些內容不該進 app.log。
    if (startup.responded) return;

    const lines = data
      .toString()
      .split("\n")
      .filter((line) => line.trim());

    for (const line of lines) {
      // 同一包資料裡，啟動回覆後面可能緊跟著第一個指令的回覆
      if (startup.responded) return;
      this.logger.debug &&
        this.logger.debug("Sherpa 服務器輸出", { line });
      try {
        this._onServerStartupResponse(JSON.parse(line), startup);
      } catch (parseError) {
        this.logger.debug &&
          this.logger.debug("Sherpa 服務器非 JSON 輸出", { line });
      }
    }
  }

  // 只有第一個回應算數：成功就標記就緒，失敗只記 log；兩種都讓啟動流程結束
  _onServerStartupResponse(result, startup) {
    if (startup.responded) return;
    startup.responded = true;

    if (!result.success) {
      this.logger.error &&
        this.logger.error("Sherpa 服務器初始化失敗", result);
      startup.resolve();
      return;
    }

    this.serverReady = true;
    this.modelsInitialized = true;
    this._clearModelCache();
    this.logger.info &&
      this.logger.info("Sherpa 服務器啟動成功，模型已初始化");
    // 重送使用者自訂符號（啟動 / 後端重啟後都要補回）
    if (this.customEmojis && Object.keys(this.customEmojis).length) {
      this._sendServerCommand({ action: "set_custom_emojis", emojis: this.customEmojis }).catch(() => {});
    }
    startup.resolve();
  }

  async _sendServerCommand(command) {
    if (!this.serverProcess || !this.serverReady) {
      throw new Error("Sherpa 服務器未就緒");
    }

    // 序列化佇列：stdin/stdout 單一管道、回應沒有請求 id，
    // 一次只能在飛一個請求 —— 否則併發時（串流 feed + 狀態查詢）
    // A 的回應會被同時掛著 listener 的 B 搶走，造成回應錯配。
    const run = () => this._dispatchServerCommand(command);
    const result = (this._commandQueue || Promise.resolve()).then(run, run);
    this._commandQueue = result.catch(() => {}); // 佇列不因單一失敗而中斷
    return result;
  }

  _dispatchServerCommand(command) {
    return new Promise((resolve, reject) => {
      let responseReceived = false;

      const onData = (data) => {
        if (responseReceived) return;

        const lines = data
          .toString()
          .split("\n")
          .filter((line) => line.trim());

        for (const line of lines) {
          try {
            const result = JSON.parse(line);
            responseReceived = true;
            this.serverProcess.stdout.removeListener("data", onData);
            resolve(result);
            return;
          } catch (parseError) {
            // 忽略非 JSON 輸出
          }
        }
      };

      this.serverProcess.stdout.on("data", onData);
      this.serverProcess.stdin.write(JSON.stringify(command) + "\n");

      setTimeout(() => {
        if (!responseReceived) {
          responseReceived = true;
          this.serverProcess.stdout.removeListener("data", onData);
          reject(new Error("服務器響應超時"));
        }
      }, 60000);
    });
  }

  async _stopSherpaServer() {
    if (this.serverProcess) {
      try {
        await this._sendServerCommand({ action: "exit" });
      } catch (error) {
        this.serverProcess.kill();
      }

      this.serverProcess = null;
      this.serverReady = false;
      this.modelsInitialized = false;
    }
  }

  async checkSherpaInstallation() {
    // 如果有緩存結果則返回
    if (this.sherpaInstalled !== null) {
      return this.sherpaInstalled;
    }

    // 打包版自帶 sherpa_server.exe（內含 sherpa-onnx），不需要也不該檢查 Python。
    // 注意：transcribeAudio 每次都會呼叫這裡 — 漏了這個分支會讓乾淨機器
    // （沒有 Python）的每一次辨識都誤報「Sherpa-ONNX 未安裝」。
    const bundledExe = this.getBundledServerExe();
    if (bundledExe && fs.existsSync(bundledExe)) {
      this.sherpaInstalled = { installed: true, version: "bundled" };
      return this.sherpaInstalled;
    }

    try {
      const pythonCmd = await this.findPythonExecutable();

      const result = await new Promise((resolve) => {
        const pythonEnv = this.buildPythonEnvironment();

        const checkProcess = spawn(
          pythonCmd,
          ["-c", 'import sherpa_onnx; print("OK")'],
          { env: pythonEnv }
        );

        let output = "";
        let errorOutput = "";

        checkProcess.stdout.on("data", (data) => {
          output += data.toString();
        });

        checkProcess.stderr.on("data", (data) => {
          errorOutput += data.toString();
        });

        checkProcess.on("close", (code) => {
          if (code === 0 && output.includes("OK")) {
            resolve({ installed: true, working: true });
          } else {
            this.logger.error &&
              this.logger.error("Sherpa-ONNX 檢查失敗", {
                code,
                output,
                errorOutput,
              });
            resolve({
              installed: false,
              working: false,
              error: errorOutput || output,
            });
          }
        });

        checkProcess.on("error", (error) => {
          resolve({ installed: false, working: false, error: error.message });
        });
      });

      this.sherpaInstalled = result;
      return result;
    } catch (error) {
      const errorResult = {
        installed: false,
        working: false,
        error: error.message,
      };
      this.sherpaInstalled = errorResult;
      return errorResult;
    }
  }

  async transcribeAudio(audioBlob, options = {}) {
    const status = await this.checkSherpaInstallation();
    if (!status.installed) {
      throw new Error("Sherpa-ONNX 未安裝。請先安裝 Sherpa-ONNX。");
    }

    if (!this.serverReady && this.initializationPromise) {
      this.logger.info && this.logger.info("等待 Sherpa 服務器就緒...");
      await this.initializationPromise;
    }

    const tempAudioPath = await this.createTempAudioFile(audioBlob);

    try {
      if (!this.serverReady) {
        throw new Error("Sherpa 服務器未就緒，請稍後重試");
      }

      this.logger.info &&
        this.logger.info("使用 Sherpa 服務器模式進行轉錄");
      const result = await this._sendServerCommand({
        action: "transcribe",
        audio_path: tempAudioPath,
        options: options,
      });

      if (!result.success) {
        throw new Error(result.error || "轉錄失敗");
      }

      // 保存原始錄音（永不丟失），供日後「重新辨識」使用。
      // 路徑先定好、複製放背景做（不擋住結果回傳 → 貼上更快）；
      // 複製完成後才刪暫存檔。
      // 檔案轉錄（逐字稿/SRT）逐段呼叫，no_persist 時不存錄音、只清暫存檔。
      // save_audio === false：使用者關掉「保存錄音檔」→ 不寫磁碟(省 SSD、不留存)，
      // 只清暫存;這筆就沒有 audio_path(之後不能重新辨識,但那是使用者的選擇)。
      let persistedAudioPath = null;
      if (options && (options.no_persist || options.save_audio === false)) {
        this.cleanupTempFile(tempAudioPath).catch(() => {});
      } else {
        persistedAudioPath = this._persistAudioInBackground(tempAudioPath);
      }

      return {
        success: true,
        text: (result.text || "").trim(),
        segments: result.segments, // SRT 模式：逐句時間軸 [{start,end,text}]
        raw_text: result.raw_text,
        confidence: result.confidence || 0.95,
        language: result.language || "zh-CN",
        duration: result.duration || 0,
        audio_path: persistedAudioPath,
      };
    } catch (error) {
      await this.cleanupTempFile(tempAudioPath);
      throw error;
    }
  }

  // 背景持久化錄音：立刻回傳目的路徑，複製與暫存清理非同步完成。
  _persistAudioInBackground(tempAudioPath) {
    try {
      const userDataPath = require("electron").app.getPath("userData");
      const audioDir = path.join(userDataPath, "audio");
      const destPath = path.join(audioDir, `rec_${crypto.randomUUID()}.wav`);
      (async () => {
        try {
          await fs.promises.mkdir(audioDir, { recursive: true });
          await fs.promises.copyFile(tempAudioPath, destPath);
        } catch (e) {
          this.logger.warn && this.logger.warn("保存錄音檔失敗:", e?.message || e);
        } finally {
          this.cleanupTempFile(tempAudioPath).catch(() => {});
        }
      })();
      return destPath;
    } catch (e) {
      this.cleanupTempFile(tempAudioPath).catch(() => {});
      return null;
    }
  }

  // 保留策略（建議 1）：刪掉 audio/ 裡超過 retentionDays 天的錄音檔，避免無限增長。
  // retentionDays <= 0 視為「永久保留」。被刪檔的歷史紀錄仍在,只是「重新辨識」會
  // 提示檔案不存在(既有的優雅處理)。開機時呼叫一次。
  async cleanupOldAudio(retentionDays) {
    try {
      const days = Number(retentionDays);
      if (!days || days <= 0) return { removed: 0 };
      const userDataPath = require("electron").app.getPath("userData");
      const audioDir = path.join(userDataPath, "audio");
      if (!fs.existsSync(audioDir)) return { removed: 0 };
      const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
      const files = await fs.promises.readdir(audioDir);
      let removed = 0;
      for (const f of files) {
        if (!f.toLowerCase().endsWith(".wav")) continue;
        const fp = path.join(audioDir, f);
        const st = await fs.promises.stat(fp).catch(() => null);
        if (st && st.mtimeMs < cutoff) {
          await fs.promises.unlink(fp).catch(() => {});
          removed++;
        }
      }
      if (removed && this.logger?.info) this.logger.info(`保留策略：清掉 ${removed} 個超過 ${days} 天的錄音檔`);
      return { removed };
    } catch (e) {
      this.logger?.warn && this.logger.warn("清理舊錄音失敗:", e?.message || e);
      return { removed: 0, error: e?.message };
    }
  }

  async createTempAudioFile(audioBlob) {
    const tempDir = os.tmpdir();
    const filename = `sherpa_audio_${crypto.randomUUID()}.wav`;
    const tempAudioPath = path.join(tempDir, filename);

    this.logger.info && this.logger.info("創建臨時文件:", tempAudioPath);

    let buffer;
    if (audioBlob instanceof ArrayBuffer) {
      buffer = Buffer.from(audioBlob);
    } else if (audioBlob instanceof Uint8Array) {
      buffer = Buffer.from(audioBlob);
    } else if (typeof audioBlob === "string") {
      buffer = Buffer.from(audioBlob, "base64");
    } else if (audioBlob && audioBlob.buffer) {
      buffer = Buffer.from(audioBlob.buffer);
    } else {
      throw new Error(`不支持的音頻數據類型: ${typeof audioBlob}`);
    }

    this.logger.debug && this.logger.debug("緩衝區創建，大小:", buffer.length);

    await fs.promises.writeFile(tempAudioPath, buffer);

    const stats = await fs.promises.stat(tempAudioPath);
    this.logger.info &&
      this.logger.info("臨時音頻文件創建:", {
        path: tempAudioPath,
        size: stats.size,
        isFile: stats.isFile(),
      });

    if (stats.size === 0) {
      throw new Error("音頻文件為空");
    }

    return tempAudioPath;
  }

  async cleanupTempFile(tempAudioPath) {
    try {
      await fs.promises.unlink(tempAudioPath);
    } catch (cleanupError) {
      // 臨時文件清理錯誤不是關鍵問題
    }
  }

  // 直接用既有檔案路徑辨識（給「重新辨識」用，不建暫存、不重複保存）
  async transcribeFilePath(audioPath, options = {}) {
    if (!this.serverReady && this.initializationPromise) {
      await this.initializationPromise;
    }
    if (!this.serverReady) {
      throw new Error("Sherpa 服務器未就緒");
    }
    const result = await this._sendServerCommand({
      action: "transcribe",
      audio_path: audioPath,
      options: options,
    });
    if (!result.success) {
      throw new Error(result.error || "轉錄失敗");
    }
    return {
      success: true,
      text: result.text.trim(),
      raw_text: result.raw_text,
      confidence: result.confidence || 0.95,
      language: result.language || "zh-CN",
    };
  }

  // 把暫存 WAV 複製到永久目錄（userData/audio），回傳路徑；失敗回 null 不影響辨識

  async checkStatus() {
    try {
      this.logger.info && this.logger.info("checkStatus 被調用", { serverReady: this.serverReady });

      if (this.serverReady) {
        const result = await this._sendServerCommand({ action: "status" });
        this.logger.info && this.logger.info("checkStatus 服務器返回", result);
        // 將 Python 返回的 initialized 映射到前端期望的 models_initialized
        return {
          ...result,
          models_initialized: result.initialized,
          server_ready: true,
        };
      } else {
        const installStatus = await this.checkSherpaInstallation();
        const modelStatus = await this.checkModelFiles();

        let error = "Sherpa-ONNX 未安裝";
        if (installStatus.installed) {
          if (!modelStatus.models_downloaded) {
            error = "模型文件未下載，請先下載模型";
          } else {
            error = "Sherpa 服務器正在啟動中...";
          }
        }

        return {
          success: installStatus.installed && modelStatus.models_downloaded,
          error: error,
          installed: installStatus.installed,
          models_downloaded: modelStatus.models_downloaded,
          missing_models: modelStatus.missing_models || [],
          initializing: this.initializationPromise !== null,
        };
      }
    } catch (error) {
      return {
        success: false,
        error: error.message,
        installed: false,
        models_downloaded: false,
      };
    }
  }

  // =====================================================
  // 串流辨識 API
  // =====================================================

  /**
   * 初始化串流辨識會話
   * @param {Object} options - 選項
   * @param {number} options.sampleRate - 採樣率，預設 16000
   * @returns {Promise<{success: boolean, sessionId: string}>}
   */
  async streamingStart(options = {}) {
    const modelStatus = await this.ensureStreamingModelAvailable();
    if (!modelStatus.success) {
      return modelStatus;
    }

    if (!this.serverReady) {
      if (this.initializationPromise) {
        await this.initializationPromise;
      }
      if (!this.serverReady) {
        return { success: false, error: "Sherpa 服務器未就緒" };
      }
    }

    try {
      const sessionId = crypto.randomUUID();
      const result = await this._sendServerCommand({
        action: "stream_init",
        session_id: sessionId,
        options: {
          sample_rate: options.sampleRate || 16000,
        },
      });

      if (result.success) {
        this.activeStreamSession = sessionId;
        this.logger.info && this.logger.info("串流會話已創建:", sessionId);
      }

      return result;
    } catch (error) {
      this.logger.error && this.logger.error("創建串流會話失敗:", error);
      return { success: false, error: error.message };
    }
  }

  // ===== 邊錄邊算（precog）=====
  // 錄音進行中先把已講完的段落解碼掉（同一顆 Paraformer，精度零損失），
  // 停止時 transcribeAudio 帶 use_precog 取用結果 → 長講停止延遲降一個數量級。
  // 操作模式：對文字做純轉換（簡繁互轉等），走 sherpa server 的 opencc
  async transformText(text, mode) {
    if (!this.serverReady) return { success: false, error: "服務器未就緒" };
    return await this._sendServerCommand({ action: "text_transform", mode, text });
  }

  // 操作模式「念出來」：Edge 神經網路語音，回傳 base64 MP3
  async tts(text, voice = "zh-TW-HsiaoChenNeural", rate = "+0%") {
    if (!this.serverReady) return { success: false, error: "服務器未就緒" };
    return await this._sendServerCommand({ action: "tts", text, voice, rate });
  }

  // 語音符號：把使用者自訂的 {觸發詞: 符號} 送進後端（即時生效）
  async setCustomEmojis(emojis) {
    if (!this.serverReady) return { success: false, error: "服務器未就緒" };
    return await this._sendServerCommand({ action: "set_custom_emojis", emojis: emojis || {} });
  }
  // 取得內建符號對照表（給設定頁顯示）
  async getEmojiMap() {
    if (!this.serverReady) return { success: false, error: "服務器未就緒" };
    return await this._sendServerCommand({ action: "get_emoji_map" });
  }

  async precogStart(profile = "standard") {
    if (!this.serverReady) return { success: false, error: "服務器未就緒" };
    return await this._sendServerCommand({ action: "precog_start", profile });
  }

  async precogFeed(audioB64) {
    if (!this.serverReady) return { success: false, error: "服務器未就緒" };
    return await this._sendServerCommand({ action: "precog_feed", audio_data: audioB64 });
  }

  async precogAbort() {
    if (!this.serverReady) return { success: true };
    try {
      return await this._sendServerCommand({ action: "precog_abort" });
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * 發送音頻數據到串流會話
   * @param {string} audioData - Base64 編碼的音頻數據
   * @param {boolean} isFinal - 是否為最後一段
   * @returns {Promise<{success: boolean, partialText: string}>}
   */
  async streamingFeed(audioData, isFinal = false) {
    if (!this.activeStreamSession) {
      return { success: false, error: "沒有活動的串流會話" };
    }

    if (!this.serverReady) {
      return { success: false, error: "Sherpa 服務器未就緒" };
    }

    try {
      const result = await this._sendServerCommand({
        action: "stream_feed",
        session_id: this.activeStreamSession,
        audio_data: audioData,
        is_final: isFinal,
      });

      return result;
    } catch (error) {
      this.logger.error && this.logger.error("發送串流數據失敗:", error);
      return { success: false, error: error.message };
    }
  }

  /**
   * 結束串流會話並獲取最終結果
   * @returns {Promise<{success: boolean, finalText: string, rawText: string}>}
   */
  async streamingEnd() {
    if (!this.activeStreamSession) {
      return { success: false, error: "沒有活動的串流會話" };
    }

    if (!this.serverReady) {
      return { success: false, error: "Sherpa 服務器未就緒" };
    }

    try {
      const result = await this._sendServerCommand({
        action: "stream_end",
        session_id: this.activeStreamSession,
      });

      this.activeStreamSession = null;
      // 只記長度：final_text / raw_text 是使用者講的話，不進日誌
      this.logger.info &&
        this.logger.info("串流會話已結束:", {
          success: !!result?.success,
          chars: typeof result?.final_text === "string" ? result.final_text.length : 0,
          duration: result?.duration,
        });

      return result;
    } catch (error) {
      this.logger.error && this.logger.error("結束串流會話失敗:", error);
      this.activeStreamSession = null;
      return { success: false, error: error.message };
    }
  }

  /**
   * 預載串流模型以減少首次延遲
   * @returns {Promise<{success: boolean}>}
   */
  async preloadStreamingModel() {
    const modelStatus = await this.ensureStreamingModelAvailable();
    if (!modelStatus.success) {
      return modelStatus;
    }

    if (!this.serverReady) {
      if (this.initializationPromise) {
        await this.initializationPromise;
      }
      if (!this.serverReady) {
        return { success: false, error: "Sherpa 服務器未就緒" };
      }
    }

    try {
      const result = await this._sendServerCommand({
        action: "init_streaming",
      });

      this.logger.info && this.logger.info("串流模型預載結果:", result);
      return result;
    } catch (error) {
      this.logger.error && this.logger.error("預載串流模型失敗:", error);
      return { success: false, error: error.message };
    }
  }

  // =====================================================
  // 熱詞功能 API
  // =====================================================

  /**
   * 取得熱詞設定
   * @returns {Promise<{success: boolean, enabled: boolean, score: number, words: string[]}>}
   */
  async getHotwords() {
    if (!this.serverReady) {
      if (this.initializationPromise) {
        await this.initializationPromise;
      }
      if (!this.serverReady) {
        return { success: false, error: "Sherpa 服務器未就緒" };
      }
    }

    try {
      const result = await this._sendServerCommand({ action: "get_hotwords" });
      this.logger.info && this.logger.info("取得熱詞設定:", summarizeHotwords(result));
      return result;
    } catch (error) {
      this.logger.error && this.logger.error("取得熱詞設定失敗:", error);
      return { success: false, error: error.message };
    }
  }

  /**
   * 設定熱詞
   * @param {Object} config - 熱詞設定
   * @param {boolean} config.enabled - 是否啟用熱詞
   * @param {number} config.score - 熱詞提升分數 (1.0-3.0)
   * @param {string[]} config.words - 熱詞列表
   * @returns {Promise<{success: boolean}>}
   */
  async setHotwords(config) {
    if (!this.serverReady) {
      if (this.initializationPromise) {
        await this.initializationPromise;
      }
      if (!this.serverReady) {
        return { success: false, error: "Sherpa 服務器未就緒" };
      }
    }

    try {
      // 後端 sherpa_server.py 從巢狀的 config 讀（command.get("config")），
      // 之前送扁平欄位 → 後端永遠拿到空設定 → 熱詞從沒寫入 hotwords.txt（PR #20 yhlhenry）。
      const result = await this._sendServerCommand({
        action: "set_hotwords",
        config: {
          enabled: config.enabled,
          score: config.score,
          words: config.words,
        },
      });
      this.logger.info && this.logger.info("設定熱詞結果:", summarizeHotwords(result));
      return result;
    } catch (error) {
      this.logger.error && this.logger.error("設定熱詞失敗:", error);
      return { success: false, error: error.message };
    }
  }

  /**
   * 新增單一熱詞
   * @param {string} word - 要新增的熱詞
   * @returns {Promise<{success: boolean, words: string[]}>}
   */
  async addHotword(word) {
    if (!word || typeof word !== "string" || word.trim() === "") {
      return { success: false, error: "熱詞不能為空" };
    }

    try {
      // 先取得現有熱詞設定
      const currentConfig = await this.getHotwords();
      if (!currentConfig.success) {
        return currentConfig;
      }

      const words = currentConfig.words || [];
      const trimmedWord = word.trim();

      // 檢查是否已存在
      if (words.includes(trimmedWord)) {
        return { success: false, error: "熱詞已存在" };
      }

      // 加入新熱詞
      words.push(trimmedWord);

      // 設定新的熱詞列表
      const result = await this.setHotwords({
        enabled: currentConfig.enabled !== false,
        score: currentConfig.score || 1.5,
        words: words,
      });

      if (result.success) {
        return { success: true, words: words };
      }
      return result;
    } catch (error) {
      this.logger.error && this.logger.error("新增熱詞失敗:", error);
      return { success: false, error: error.message };
    }
  }

  /**
   * 刪除單一熱詞
   * @param {string} word - 要刪除的熱詞
   * @returns {Promise<{success: boolean, words: string[]}>}
   */
  async removeHotword(word) {
    if (!word || typeof word !== "string") {
      return { success: false, error: "熱詞不能為空" };
    }

    try {
      // 先取得現有熱詞設定
      const currentConfig = await this.getHotwords();
      if (!currentConfig.success) {
        return currentConfig;
      }

      const words = currentConfig.words || [];
      const trimmedWord = word.trim();

      // 檢查是否存在
      const index = words.indexOf(trimmedWord);
      if (index === -1) {
        return { success: false, error: "熱詞不存在" };
      }

      // 移除熱詞
      words.splice(index, 1);

      // 設定新的熱詞列表
      const result = await this.setHotwords({
        enabled: currentConfig.enabled !== false,
        score: currentConfig.score || 1.5,
        words: words,
      });

      if (result.success) {
        return { success: true, words: words };
      }
      return result;
    } catch (error) {
      this.logger.error && this.logger.error("刪除熱詞失敗:", error);
      return { success: false, error: error.message };
    }
  }
}

module.exports = SherpaManager;
