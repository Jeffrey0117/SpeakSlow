const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

// 模型檔：放在哪、齊不齊、怎麼下載與解壓。
// SherpaManager 繼承這個類別，所以這裡的方法照舊用 manager.xxx() 呼叫；
// 欄位（logger、platform、modelConfig、spawnFn、httpsGet…）由 SherpaManager 的建構式設定。

// 簡單的全局緩存，避免頻繁檢查
let globalModelCheckCache = null;
let globalModelCheckTime = 0;
const GLOBAL_CACHE_TIME = 2000; // 2秒緩存

// 模型名稱與下載來源：JS 這邊只寫在這裡。
// （Python 端 sherpa_server.py / download_all_models.py 與 package.json 的 extraResources 各有一份，改名時要一起改。）
const RELEASE_BASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
const MODELS_DIR_NAME = "poc-sherpa";
const ASR_MODEL_NAME = "sherpa-onnx-paraformer-zh-2023-09-14";
const ASR_MODEL_CONFIG = {
  name: ASR_MODEL_NAME,
  expected_size: 223 * 1024 * 1024, // 約 223MB
  required_files: ["model.int8.onnx", "tokens.txt"],
};
const STREAMING_MODEL_NAME = "sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20";

const STREAMING_MODEL_CONFIG = {
  name: STREAMING_MODEL_NAME,
  url: `${RELEASE_BASE}/asr-models/${STREAMING_MODEL_NAME}.tar.bz2`,
  required_files: [
    "encoder-epoch-99-avg-1.onnx",
    "decoder-epoch-99-avg-1.onnx",
    "joiner-epoch-99-avg-1.onnx",
    "tokens.txt",
  ],
};

class SherpaModelFiles {
  getModelCachePath() {
    // Sherpa-ONNX 模型路徑（依優先序）
    const name = this.modelConfig.name;
    const candidates = [];
    // 打包版：模型隨安裝檔放在 resources/sherpa-backend/poc-sherpa
    if (process.resourcesPath) {
      candidates.push(
        path.join(process.resourcesPath, "sherpa-backend", MODELS_DIR_NAME, name)
      );
    }
    // 首次下載的位置：userData/models/poc-sherpa
    try {
      const userData = require("electron").app.getPath("userData");
      candidates.push(path.join(userData, "models", MODELS_DIR_NAME, name));
    } catch (e) {
      /* 非 Electron 環境忽略 */
    }
    // 開發 / 後備：項目內 poc-sherpa、使用者快取
    candidates.push(path.join(__dirname, "..", "..", MODELS_DIR_NAME, name));
    candidates.push(path.join(os.homedir(), ".cache", "sherpa-onnx", name));

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        // 每 3 秒的輪詢都會走到這裡；路徑沒變就不重複寫 log
        if (candidate !== this._lastLoggedModelCachePath) {
          this._lastLoggedModelCachePath = candidate;
          this.logger.info && this.logger.info("找到模型緩存路徑:", candidate);
        }
        return candidate;
      }
    }

    // 默認返回 poc-sherpa 路徑（可能需要下載）
    return path.join(__dirname, "..", "..", MODELS_DIR_NAME, name);
  }

  getUserDataPath() {
    if (this.userDataPath) return this.userDataPath;
    return require("electron").app.getPath("userData");
  }

  isStreamingSupportedPlatform() {
    // 串流模型用 tar -xjf 解壓:macOS / Linux 原生支援,Windows 10/11 內建的
    // System32 bsdtar 也帶 bz2lib(實測可解)。三平台皆可,不再限定 macOS。
    return ["darwin", "win32", "linux"].includes(this.platform);
  }

  getStreamingModelTargetPath() {
    const userData = this.getUserDataPath();
    return path.join(userData, "models", MODELS_DIR_NAME, this.streamingModelConfig.name);
  }

  getStreamingModelSearchPaths() {
    const name = this.streamingModelConfig.name;
    const candidates = [];
    // 打包版：串流模型隨安裝檔放在 resources/sherpa-backend/poc-sherpa。
    if (process.resourcesPath) {
      candidates.push(
        path.join(process.resourcesPath, "sherpa-backend", MODELS_DIR_NAME, name)
      );
    }
    try {
      candidates.push(this.getStreamingModelTargetPath());
    } catch (error) {
      // Non-Electron tests or early startup can still use project fallback.
    }
    candidates.push(path.join(this.projectRoot, MODELS_DIR_NAME, name));
    return candidates;
  }

  findStreamingModelPath() {
    for (const candidate of this.getStreamingModelSearchPaths()) {
      const hasAllFiles = this.streamingModelConfig.required_files.every((file) =>
        fs.existsSync(path.join(candidate, file))
      );
      if (hasAllFiles) return candidate;
    }
    try {
      return this.getStreamingModelTargetPath();
    } catch (error) {
      return path.join(this.projectRoot, MODELS_DIR_NAME, this.streamingModelConfig.name);
    }
  }

  async checkStreamingModelFiles() {
    if (!this.isStreamingSupportedPlatform()) {
      return {
        success: false,
        unsupported: true,
        models_downloaded: false,
        error: "Streaming Zipformer is currently available on macOS only",
      };
    }

    const modelPath = this.findStreamingModelPath();
    const missingFiles = this.streamingModelConfig.required_files.filter((file) =>
      !fs.existsSync(path.join(modelPath, file))
    );

    return {
      success: true,
      unsupported: false,
      models_downloaded: missingFiles.length === 0,
      missing_models: missingFiles.length > 0 ? ["streaming"] : [],
      details: {
        model_path: modelPath,
        missing_files: missingFiles,
        download_url: this.streamingModelConfig.url,
      },
    };
  }

  async downloadStreamingModel(progressCallback = null) {
    if (!this.isStreamingSupportedPlatform()) {
      return {
        success: false,
        unsupported: true,
        error: "Streaming Zipformer is currently available on macOS only",
      };
    }

    const existing = await this.checkStreamingModelFiles();
    if (existing.models_downloaded) {
      return { success: true, already_downloaded: true, model_path: existing.details.model_path };
    }

    const targetRoot = path.dirname(this.getStreamingModelTargetPath());
    await fs.promises.mkdir(targetRoot, { recursive: true });
    await this._downloadAndExtract(this.streamingModelConfig, targetRoot, {
      onDownloadProgress: progressCallback,
      onExtracting: () => progressCallback?.({ stage: "extracting", model: "streaming", progress: 100 }),
    });
    progressCallback?.({ stage: "verifying", model: "streaming", progress: 100 });
    const checkResult = await this.checkStreamingModelFiles();
    if (!checkResult.models_downloaded) {
      return {
        success: false,
        error: `Streaming model download incomplete: ${checkResult.details.missing_files.join(", ")}`,
        ...checkResult,
      };
    }
    return { success: true, model_path: checkResult.details.model_path };
  }

  // 下載一個 .tar.bz2 到 root 並解壓在 root，壓縮檔用完（成功或失敗）就刪。
  // 壓縮檔一定放在解壓目標同一層：放 tmpdir 時若與 userData 不同磁碟，
  // extractTarBz2 算出的相對路徑會帶磁碟代號（C:），又會踩到 tar 把冒號
  // 當遠端主機的地雷。
  async _downloadAndExtract({ name, url }, root, { onDownloadProgress = null, onExtracting = null } = {}) {
    const tarPath = path.join(root, `${name}-${crypto.randomUUID()}.tar.bz2`);
    try {
      await this.downloadFile(url, tarPath, onDownloadProgress);
      onExtracting?.();
      await this.extractTarBz2(tarPath, root);
    } finally {
      // 要 await：壓縮檔跟模型放在同一層，不等它刪完就回傳的話，
      // 使用者剛好去看模型資料夾會看到一個幾百 MB 的殘骸。
      await fs.promises.unlink(tarPath).catch(() => {});
    }
  }

  async ensureStreamingModelAvailable(progressCallback = null) {
    const status = await this.checkStreamingModelFiles();
    if (status.models_downloaded) {
      return { success: true, already_downloaded: true, model_path: status.details.model_path };
    }
    if (status.unsupported) {
      return status;
    }
    return await this.downloadStreamingModel(progressCallback);
  }

  downloadFile(url, destPath, progressCallback = null) {
    return new Promise((resolve, reject) => {
      const file = fs.createWriteStream(destPath);
      const request = this.httpsGet(url, (response) => {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          // 轉址後用同一個路徑重新下載：要等這次的空檔「關好、刪掉」才開始，
          // 否則 Windows 上新檔會撞到還在刪除中的舊檔（EPERM），下載無故失敗。
          file.close(() => {
            fs.promises
              .unlink(destPath)
              .catch(() => {})
              .then(() => this.downloadFile(response.headers.location, destPath, progressCallback))
              .then(resolve, reject);
          });
          return;
        }
        if (response.statusCode !== 200) {
          file.close();
          reject(new Error(`Download failed with HTTP ${response.statusCode}`));
          return;
        }

        const total = Number(response.headers["content-length"] || 0);
        let downloaded = 0;
        response.on("data", (chunk) => {
          downloaded += chunk.length;
          if (progressCallback && total > 0) {
            progressCallback({
              stage: "downloading",
              model: "streaming",
              downloaded,
              total,
              progress: Math.round((downloaded / total) * 1000) / 10,
            });
          }
        });
        response.pipe(file);
        file.on("finish", () => {
          file.close(resolve);
        });
      });
      request.on("error", (error) => {
        file.close();
        fs.promises.unlink(destPath).catch(() => {});
        reject(error);
      });
      file.on("error", (error) => {
        request.destroy();
        reject(error);
      });
    });
  }

  extractTarBz2(tarPath, targetRoot) {
    return new Promise((resolve, reject) => {
      // Windows 地雷：GNU tar 會把 "C:\\..." 的冒號當成「遠端主機:路徑」，
      // 報 "Cannot connect to C: resolve failed" 然後解壓失敗（lite 版實測踩到，
      // 使用者會下載完卻裝不起來）。Windows 自帶的是 bsdtar 沒這問題，但 PATH 上
      // 若有 Git/MSYS 的 GNU tar 就會被選到。
      // 解法：把工作目錄設成目標資料夾、只傳檔名，指令裡完全不出現冒號——
      // bsdtar 與 GNU tar 都吃得下。
      const path = require("path");
      const archiveDir = path.dirname(tarPath);
      const archiveName = path.basename(tarPath);
      const relFromTarget = path.relative(targetRoot, archiveDir);
      // 壓縮檔與目標同一層時直接用檔名；否則用相對路徑（仍然不含冒號）
      const archiveArg = relFromTarget
        ? path.join(relFromTarget, archiveName).split(path.sep).join("/")
        : archiveName;

      const child = this.spawnFn("tar", ["-xjf", archiveArg], {
        cwd: targetRoot,
        stdio: ["ignore", "ignore", "pipe"],
        ...(process.platform === "win32" ? { windowsHide: true } : {}),
      });
      let stderr = "";
      child.stderr.on("data", (data) => {
        stderr += data.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(stderr.trim() || `tar exited with code ${code}`));
        }
      });
    });
  }

  async checkModelFiles() {
    /**
     * 檢查模型文件是否存在
     */
    const now = Date.now();

    if (
      globalModelCheckCache &&
      now - globalModelCheckTime < GLOBAL_CACHE_TIME &&
      !this.serverReady
    ) {
      return globalModelCheckCache;
    }

    try {
      const modelPath = this.getModelCachePath();

      if (!fs.existsSync(modelPath)) {
        this.logger.info && this.logger.info("模型目錄不存在");
        this.modelsDownloaded = false;
        const result = {
          success: true,
          models_downloaded: false,
          missing_models: ["asr"],
          details: {
            model_path: modelPath,
            exists: false,
          },
        };

        globalModelCheckCache = result;
        globalModelCheckTime = now;
        return result;
      }

      // 檢查必要的文件
      const missingFiles = [];
      for (const file of this.modelConfig.required_files) {
        const filePath = path.join(modelPath, file);
        if (!fs.existsSync(filePath)) {
          missingFiles.push(file);
        }
      }

      const allDownloaded = missingFiles.length === 0;
      this.modelsDownloaded = allDownloaded;

      // 這個方法被前端每 3 秒輪詢；結果沒變就不重複寫 log
      //（曾把 app.log 灌到 28MB、也會洗版啟動它的終端機）
      const summary = JSON.stringify({ allDownloaded, missingFiles, modelPath });
      if (summary !== this._lastModelCheckSummary) {
        this._lastModelCheckSummary = summary;
        this.logger.info &&
          this.logger.info("模型檢查完成:", {
            allDownloaded,
            missingFiles,
            modelPath,
          });
      }

      const result = {
        success: true,
        models_downloaded: allDownloaded,
        missing_models: missingFiles.length > 0 ? ["asr"] : [],
        details: {
          model_path: modelPath,
          missing_files: missingFiles,
        },
      };

      globalModelCheckCache = result;
      globalModelCheckTime = now;
      return result;
    } catch (error) {
      this.logger.error && this.logger.error("檢查模型文件失敗:", error);
      this.modelsDownloaded = false;
      return {
        success: false,
        error: error.message,
        models_downloaded: false,
        missing_models: ["asr"],
        details: {},
      };
    }
  }

  async getDownloadProgress() {
    /**
     * 獲取模型下載進度
     * Sherpa-ONNX 模型較小，通常一次性下載，這裡簡化處理
     */
    try {
      const modelPath = this.getModelCachePath();

      if (!fs.existsSync(modelPath)) {
        return {
          success: true,
          overall_progress: 0,
          models: {
            asr: {
              progress: 0,
              downloaded: 0,
              total: this.modelConfig.expected_size,
            },
          },
        };
      }

      // 檢查模型文件大小
      const modelFile = path.join(modelPath, "model.int8.onnx");
      let fileSize = 0;
      if (fs.existsSync(modelFile)) {
        const stats = fs.statSync(modelFile);
        fileSize = stats.size;
      }

      const progress = Math.min(
        100,
        (fileSize / this.modelConfig.expected_size) * 100
      );

      return {
        success: true,
        overall_progress: Math.round(progress * 10) / 10,
        models: {
          asr: {
            progress: Math.round(progress * 10) / 10,
            downloaded: fileSize,
            total: this.modelConfig.expected_size,
          },
        },
      };
    } catch (error) {
      this.logger.error && this.logger.error("獲取下載進度失敗:", error);
      return {
        success: false,
        error: error.message,
        overall_progress: 0,
        models: {},
      };
    }
  }

  // 首次啟動要下載的核心模型（lite 版安裝檔不內建模型，靠這裡補齊）。
  // 來源與 download_all_models.py 相同，都是 sherpa-onnx 官方 release。
  getCoreModelSpecs() {
    const BASE = RELEASE_BASE;
    return [
      // required：沒有就不能用，首次啟動必須等它下載完（約 225MB）
      {
        id: "asr",
        label: "離線辨識 Paraformer",
        url: `${BASE}/asr-models/${ASR_MODEL_NAME}.tar.bz2`,
        folder: ASR_MODEL_NAME,
        keyFile: "model.int8.onnx",
        required: true,
      },
      {
        id: "vad",
        label: "語音偵測 Silero VAD",
        url: `${BASE}/asr-models/silero_vad.onnx`,
        plainFile: "silero_vad.onnx", // 單檔，不是壓縮包
        required: true,
      },
      // 以下在背景補：缺了仍可正常聽寫，只是少了對應的加強功能，
      // 不該讓使用者在首次啟動時多等 340MB。
      {
        id: "punct",
        label: "標點 ct-transformer",
        url: `${BASE}/punctuation-models/sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12.tar.bz2`,
        folder: "sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12",
        keyFile: "model.onnx",
        required: false, // 缺少時後端自動退回規則式標點
      },
      {
        id: "asr-small",
        label: "快速辨識 Paraformer-small",
        url: `${BASE}/asr-models/sherpa-onnx-paraformer-zh-small-2024-03-09.tar.bz2`,
        folder: "sherpa-onnx-paraformer-zh-small-2024-03-09",
        keyFile: "model.int8.onnx",
        required: false, // 只有「效能模式＝fast」才會用到
      },
    ];
  }

  // 背景補下載「非必要」模型（標點、快速模式）。失敗只記 log，
  // 因為缺了仍可正常聽寫；下次啟動 downloadModels 會再補一次。
  async _downloadOptionalModels(specs, root) {
    for (const spec of specs) {
      try {
        const folderPath = path.join(root, spec.folder);
        if (fs.existsSync(path.join(folderPath, spec.keyFile))) continue;
        this.logger.info && this.logger.info(`背景下載補充模型：${spec.label}`);
        await this._downloadAndExtract({ name: spec.folder, url: spec.url }, root);
        this.logger.info && this.logger.info(`補充模型完成：${spec.label}`);
      } catch (e) {
        this.logger.warn && this.logger.warn(`補充模型下載失敗：${spec.label}`, { message: e.message });
      }
    }
  }

  // 模型下載的落點：userData/models/poc-sherpa（本來就是 getModelCachePath 的搜尋路徑之一）
  getDownloadedModelsRoot() {
    const userData = require("electron").app.getPath("userData");
    return path.join(userData, "models", MODELS_DIR_NAME);
  }

  async downloadModels(progressCallback = null) {
    /**
     * 下載核心模型（約 250MB）。lite 安裝檔不內建模型，首次啟動時呼叫這裡補齊；
     * 完整安裝檔則因為模型已在 resources 內而直接跳過。
     */
    try {
      const checkResult = await this.checkModelFiles();
      if (checkResult.models_downloaded) {
        this.logger.info && this.logger.info("模型已存在，無需下載");
        return { success: true, message: "模型已存在，無需下載" };
      }

      this.logger.info && this.logger.info("開始下載 Sherpa-ONNX 核心模型…");
      const root = this.getDownloadedModelsRoot();
      await fs.promises.mkdir(root, { recursive: true });

      const all = this.getCoreModelSpecs();
      const specs = all.filter((s) => s.required);
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        // 單一模型的進度換算成整體進度，前端進度條才不會每個模型都從 0 重跑
        const report = (stage, progress) => {
          progressCallback?.({
            stage,
            model: spec.id,
            label: spec.label,
            progress,
            overall_progress: Math.round(((i + progress / 100) / specs.length) * 100),
          });
        };

        if (spec.plainFile) {
          const dest = path.join(root, spec.plainFile);
          if (fs.existsSync(dest)) { report("verifying", 100); continue; }
          report("downloading", 0);
          await this.downloadFile(spec.url, dest, (p) => report("downloading", p?.progress ?? 0));
          report("verifying", 100);
          continue;
        }

        const folderPath = path.join(root, spec.folder);
        if (fs.existsSync(path.join(folderPath, spec.keyFile))) { report("verifying", 100); continue; }

        report("downloading", 0);
        await this._downloadAndExtract({ name: spec.folder, url: spec.url }, root, {
          onDownloadProgress: (p) => report("downloading", p?.progress ?? 0),
          onExtracting: () => report("extracting", 100),
        });
        if (!fs.existsSync(path.join(folderPath, spec.keyFile))) {
          throw new Error(`解壓後缺少關鍵檔案：${spec.folder}/${spec.keyFile}`);
        }
        report("verifying", 100);
      }

      this._clearModelCache(); // 下載完要重查，否則會讀到「尚未下載」的舊快取
      const after = await this.checkModelFiles();
      if (!after.models_downloaded) {
        return {
          success: false,
          error: `模型下載後仍不完整：${(after.details?.missing_files || []).join(", ")}`,
        };
      }
      this.logger.info && this.logger.info("核心模型下載完成", { root });

      // 必要模型就緒＝已經可以開始用；其餘（標點、快速模式）在背景補，不擋使用者
      const optional = all.filter((s) => !s.required);
      if (optional.length) {
        this._downloadOptionalModels(optional, root).catch((e) => {
          this.logger.warn && this.logger.warn("補充模型下載失敗（不影響基本使用）", { message: e.message });
        });
      }
      return { success: true, model_path: after.details?.model_path };
    } catch (error) {
      this.logger.error && this.logger.error("模型下載失敗:", error);
      return { success: false, error: error.message };
    }
  }

  _clearModelCache() {
    globalModelCheckCache = null;
    globalModelCheckTime = 0;
  }
}

module.exports = { SherpaModelFiles, ASR_MODEL_CONFIG, STREAMING_MODEL_CONFIG };
