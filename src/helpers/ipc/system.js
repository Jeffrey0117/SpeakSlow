const { ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");

module.exports = function register(ctx) {
  // 音訊檔案操作。
  // 安全：路徑來自渲染層（可能被 XSS 污染），必須限制在 userData/audio 內，
  // 否則 get-audio-file 等於「任意檔案讀取」、save-audio-file 等於「任意檔案複製」。
  const resolveAudioPath = (p) => {
    if (!p || typeof p !== "string") return null;
    const audioRoot = path.join(
      require("electron").app.getPath("userData"),
      "audio"
    );
    const resolved = path.resolve(p);
    return resolved.startsWith(audioRoot + path.sep) ? resolved : null;
  };

  ipcMain.handle("get-audio-file", async (event, audioPath) => {
    try {
      const safePath = resolveAudioPath(audioPath);
      if (!safePath || !fs.existsSync(safePath)) {
        return { success: false, error: '音訊檔案不存在' };
      }
      const buffer = fs.readFileSync(safePath);
      return { success: true, data: buffer.toString('base64'), mimeType: 'audio/wav' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle("save-audio-file", async (event, audioPath, savePath) => {
    try {
      // 來源限制在 audio 目錄；目的地由系統存檔對話框產生（使用者明確選擇）
      const safeSource = resolveAudioPath(audioPath);
      if (!safeSource || !fs.existsSync(safeSource)) {
        return { success: false, error: '來源音訊檔案不存在' };
      }
      if (!savePath || typeof savePath !== "string") {
        return { success: false, error: '無效的儲存路徑' };
      }
      fs.copyFileSync(safeSource, savePath);
      return { success: true, path: savePath };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle("show-save-dialog", async (event, options) => {
    const { dialog } = require('electron');
    const result = await dialog.showSaveDialog(options);
    return result;
  });

  ipcMain.handle("open-external", (event, url) => {
    try {
      if (new URL(url).protocol !== "https:") return;
    } catch (e) {
      return;
    }
    require("electron").shell.openExternal(url);
  });

  // 应用信息
  ipcMain.handle("get-app-version", () => {
    return require("electron").app.getVersion();
  });

  // 调试和日志
  ipcMain.handle("log", (event, level, message, data) => {
    ctx.logger[level](`[渲染进程] ${message}`, data || "");
    return true;
  });
};
