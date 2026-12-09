const { ipcMain } = require("electron");

module.exports = function register(ctx) {
  // 剪贴板相关
  ipcMain.handle("copy-text", async (event, text) => {
    try {
      return await ctx.clipboardManager.copyText(text);
    } catch (error) {
      ctx.logger.error("复制文本失败:", error);
      return { success: false, error: error.message };
    }
  });

  // 「主控台輸入方式」的唯一合法值白名單：auto（偵測自動切換）/ type（一律逐字打字）/ paste（一律貼上）
  const CONSOLE_INPUT_MODES = ["auto", "type", "paste"];
  // 貼完之後剪貼簿留哪一份：dictation＝留剛講的話（預設）/ restore＝還原原本複製的內容
  const CLIPBOARD_AFTER_PASTE = ["dictation", "restore"];
  ipcMain.handle("paste-text", async (event, text) => {
    // 讀設定並以白名單收斂：非合法值一律當 auto，避免把任意值往下傳
    let consoleInputMode = "auto";
    let clipboardAfterPaste = "dictation";
    try {
      const v = ctx.databaseManager?.getSetting?.("console_input_method", "auto");
      consoleInputMode = CONSOLE_INPUT_MODES.includes(v) ? v : "auto";
    } catch (e) { /* 讀取失敗就用預設 auto */ }
    try {
      const v = ctx.databaseManager?.getSetting?.("clipboard_after_paste", "dictation");
      clipboardAfterPaste = CLIPBOARD_AFTER_PASTE.includes(v) ? v : "dictation";
    } catch (e) { /* 讀取失敗就用預設 dictation */ }
    return ctx.clipboardManager.pasteText(text, { consoleInputMode, clipboardAfterPaste });
  });

  // 發送 Enter 鍵（完全信任模式）
  ipcMain.handle("send-enter", async () => {
    return ctx.clipboardManager.sendEnter();
  });

  ipcMain.handle("insert-text-directly", async (event, text) => {
    try {
      return await ctx.clipboardManager.insertTextDirectly(text);
    } catch (error) {
      ctx.logger.error("直接插入文本失败:", error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("enable-macos-accessibility", async () => {
    try {
      if (process.platform === "darwin") {
        const result = await ctx.clipboardManager.enableMacOSAccessibility();
        return { success: result };
      }
      return { success: true, message: "非 macOS 平台，无需设置" };
    } catch (error) {
      ctx.logger.error("启用 macOS accessibility 失败:", error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("read-clipboard", async () => {
    try {
      const text = await ctx.clipboardManager.readClipboard();
      return { success: true, text };
    } catch (error) {
      ctx.logger.error("读取剪贴板失败:", error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("write-clipboard", async (event, text) => {
    try {
      return await ctx.clipboardManager.writeClipboard(text);
    } catch (error) {
      ctx.logger.error("写入剪贴板失败:", error);
      return { success: false, error: error.message };
    }
  });

  // 焦點管理 - 儲存和恢復前景視窗
  ipcMain.handle("save-foreground-window", () => {
    try {
      return ctx.clipboardManager.saveForegroundWindow();
    } catch (error) {
      ctx.logger.error("儲存前景視窗失敗:", error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("restore-foreground-window", async () => {
    try {
      return await ctx.clipboardManager.restoreForegroundWindow();
    } catch (error) {
      ctx.logger.error("恢復前景視窗失敗:", error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("get-clipboard-history", () => {
    // TODO: 实现剪贴板历史功能
    return [];
  });

  ipcMain.handle("clear-clipboard-history", () => {
    // TODO: 实现清除剪贴板历史功能
    return true;
  });

  // 窗口管理相关
  ipcMain.handle("hide-window", () => {
    if (ctx.windowManager.mainWindow) {
      ctx.windowManager.mainWindow.hide();
    }
    return true;
  });

  ipcMain.handle("show-window", () => {
    if (ctx.windowManager.mainWindow) {
      ctx.windowManager.mainWindow.show();
    }
    return true;
  });

  ipcMain.handle("minimize-window", () => {
    if (ctx.windowManager.mainWindow) {
      ctx.windowManager.mainWindow.minimize();
    }
    return true;
  });

  ipcMain.handle("close-window", () => {
    if (ctx.windowManager.mainWindow) {
      ctx.windowManager.mainWindow.close();
    }
    return true;
  });

  ipcMain.handle("show-control-panel", () => {
    ctx.windowManager.showControlPanel();
    return true;
  });

  ipcMain.handle("hide-control-panel", () => {
    ctx.windowManager.hideControlPanel();
    return true;
  });

  ipcMain.handle("open-control-panel", () => {
    ctx.windowManager.showControlPanel();
    return true;
  });

  ipcMain.handle("close-control-panel", () => {
    ctx.windowManager.hideControlPanel();
    return true;
  });

  ipcMain.handle("open-history-window", () => {
    ctx.windowManager.showHistoryWindow();
    return true;
  });

  ipcMain.handle("close-history-window", () => {
    ctx.windowManager.closeHistoryWindow();
    return true;
  });

  ipcMain.handle("hide-history-window", () => {
    ctx.windowManager.hideHistoryWindow();
    return true;
  });

  ipcMain.handle("open-settings-window", () => {
    ctx.windowManager.showSettingsWindow();
    return true;
  });

  ipcMain.handle("close-settings-window", () => {
    ctx.windowManager.closeSettingsWindow();
    return true;
  });

  ipcMain.handle("hide-settings-window", () => {
    ctx.windowManager.hideSettingsWindow();
    return true;
  });

  ipcMain.handle("close-app", () => {
    require("electron").app.quit();
  });

  // =====================================================
  // 視窗控制設定 API
  // =====================================================

  // 設置主視窗置頂狀態
  ipcMain.handle("set-mini-mode", async (event, enabled) => {
    try { return ctx.windowManager.setMiniMode(enabled); }
    catch (error) { return { success: false, error: error.message }; }
  });

  // 錄音音量轉送：主面板算好後推給錄音膠囊畫波形
  //（高頻訊息，用 on/send 單向轉送，不走 invoke 避免來回開銷）
  ipcMain.on("mic-level", (event, payload) => {
    const win = ctx.windowManager?.typelessIndicatorWindow;
    if (win && !win.isDestroyed()) {
      try { win.webContents.send("mic-level", payload); } catch (e) { /* ignore */ }
    }
  });

  // 借錄音膠囊閃一句話。口述（TypeLess）時主面板是隱藏的，sonner toast 等於沒有，
  // 膠囊是畫面上唯一看得見的東西 —— 麥克風沒收到聲音這種事只能從這裡講。
  // 膠囊 240px 固定寬且 nowrap，呼叫端要傳短句（≤ 12 個中文字）。
  ipcMain.on("flash-indicator", (event, payload) => {
    const message = payload && typeof payload.message === "string" ? payload.message : "";
    if (!message) return;
    const ms = Number(payload?.ms);
    try {
      ctx.windowManager?.flashTypelessIndicator(
        message,
        Number.isFinite(ms) && ms > 0 ? ms : 2200
      );
    } catch (e) { /* 提示失敗不影響主流程 */ }
  });

  // 使用統計：登入 / 登出 / 立刻上傳一次 / 查狀態
  ipcMain.handle("stats-login", async () => {
    try {
      const { startLogin } = require("../loginFlow");
      const { isAllowedEndpoint, DEFAULT_ENDPOINT } = require("../statsReporter");
      const { shell } = require("electron");
      let baseUrl = ctx.databaseManager?.getSetting?.("stats_endpoint", DEFAULT_ENDPOINT) || DEFAULT_ENDPOINT;
      // 這個值會被接成登入網址丟進 shell.openExternal（＝交給作業系統照 scheme 開）。
      // 不是 https（或本機 http）就退回預設，別讓一個被改掉的設定值變成
      // 「用系統預設程式開任意東西」的入口。
      try {
        if (!isAllowedEndpoint(new URL(baseUrl))) baseUrl = DEFAULT_ENDPOINT;
      } catch (e) {
        baseUrl = DEFAULT_ENDPOINT;
      }
      const r = await startLogin({ baseUrl, shell, logger: ctx.logger });
      ctx.databaseManager.setSetting("letmeuse_token", r.token);
      ctx.databaseManager.setSetting("letmeuse_name", r.name || "");
      return { success: true, name: r.name || "", email: r.email || "" };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle("stats-logout", async () => {
    try {
      ctx.databaseManager.setSetting("letmeuse_token", null);
      ctx.databaseManager.setSetting("letmeuse_name", "");
      return { success: true };
    } catch (error) { return { success: false, error: error.message }; }
  });

  ipcMain.handle("stats-upload-now", async () => {
    try { return (await ctx.statsReporter?.uploadOnce?.()) || { skipped: "unavailable" }; }
    catch (error) { return { ok: false, error: error.message }; }
  });

  ipcMain.handle("stats-status", async () => {
    try {
      return {
        loggedIn: !!ctx.databaseManager?.getSetting?.("letmeuse_token", null),
        name: ctx.databaseManager?.getSetting?.("letmeuse_name", "") || "",
        enabled: ctx.databaseManager?.getSetting?.("stats_upload_enabled", false) === true,
      };
    } catch (error) { return { loggedIn: false, name: "", enabled: false }; }
  });

  // 新手教學視窗
  ipcMain.handle("open-onboarding", async () => {
    try { await ctx.windowManager.createOnboardingWindow(); return { success: true }; }
    catch (error) { return { success: false, error: error.message }; }
  });

  ipcMain.handle("close-onboarding", async () => {
    try { ctx.windowManager.closeOnboardingWindow(); return { success: true }; }
    catch (error) { return { success: false, error: error.message }; }
  });

  // 快捷鍵速查表
  ipcMain.handle("open-cheat-sheet", async () => {
    try { await ctx.windowManager.createCheatSheetWindow(); return { success: true }; }
    catch (error) { return { success: false, error: error.message }; }
  });

  ipcMain.handle("close-cheat-sheet", async () => {
    try { ctx.windowManager.closeCheatSheetWindow(); return { success: true }; }
    catch (error) { return { success: false, error: error.message }; }
  });

  // 快速修改卡依內容大小調整視窗（renderer 依字數算好尺寸後呼叫）
  ipcMain.handle("resize-edit-card", async (event, width, height) => {
    try { return ctx.windowManager.resizeEditCard(width, height); }
    catch (error) { return { success: false, error: error.message }; }
  });

  // 撤銷目標視窗裡剛剛貼上的內容（快速修改「取代」路徑用）：
  // 還原焦點到錄音時的目標視窗再送 Ctrl+Z。失敗不致命，上層會照常貼上。
  ipcMain.handle("undo-in-target", async (_e, oldText) => {
    try { return ctx.clipboardManager.undoInTargetFast(typeof oldText === "string" ? oldText : ""); }
    catch (error) { return false; }
  });

  // 快速修改模式：主視窗變身置中大字編輯卡 / 還原
  ipcMain.handle("set-edit-mode", async (event, enabled) => {
    try {
      // 卡片開著時鎖住目標視窗記憶：卡片內重講會讓前景變成聲聲慢自己，
      // 不鎖的話撤銷/貼上會打到自己身上（見 clipboard.setForegroundLock）
      try { ctx.clipboardManager.setForegroundLock(enabled); } catch (e) { /* 不擋變身 */ }
      return ctx.windowManager.setEditMode(enabled);
    } catch (error) { return { success: false, error: error.message }; }
  });

  // 渲染端重載後查詢目前是否迷你（同步狀態，避免視窗尺寸與版面錯位）
  ipcMain.handle("get-mini-mode", async () => {
    try { return ctx.windowManager.getMiniState(); }
    catch (error) { return false; }
  });

  // 操作模式狀態：主視窗 toggle 時鏡像到主行程 → 廣播給錄音指示器藥丸
  ipcMain.handle("set-command-mode", async (event, enabled) => {
    try { return ctx.windowManager.setCommandMode(enabled); }
    catch (error) { return { success: false, error: error.message }; }
  });

  ipcMain.handle("get-command-mode", async () => {
    try { return ctx.windowManager.getCommandMode(); }
    catch (error) { return false; }
  });

  // 視窗透明度（迷你 / 一般共用）：套用 + 存設定
  ipcMain.handle("set-window-opacity", async (event, value) => {
    try {
      const res = ctx.windowManager.setWindowOpacity(value);
      try { ctx.databaseManager?.setSetting?.('window_opacity', res.opacity); } catch (e) { /* ignore */ }
      return res;
    } catch (error) { return { success: false, error: error.message }; }
  });

  ipcMain.handle("set-always-on-top", async (event, value) => {
    try {
      ctx.windowManager.setMainWindowAlwaysOnTop(value);
      // 同時保存到設定
      await ctx.databaseManager.setSetting('window_always_on_top', value);
      return { success: true };
    } catch (error) {
      ctx.logger.error("設置置頂狀態失敗:", error);
      return { success: false, error: error.message };
    }
  });

  // 獲取主視窗置頂狀態
  ipcMain.handle("get-always-on-top", () => {
    try {
      if (ctx.windowManager.mainWindow && !ctx.windowManager.mainWindow.isDestroyed()) {
        return { success: true, value: ctx.windowManager.mainWindow.isAlwaysOnTop() };
      }
      return { success: false, error: "主視窗不存在" };
    } catch (error) {
      ctx.logger.error("獲取置頂狀態失敗:", error);
      return { success: false, error: error.message };
    }
  });
};
