// 修復 VSCode/Claude Code 內開發 Electron 應用的問題
// 這些環境基於 Electron，會繼承 ELECTRON_RUN_AS_NODE=1，導致 Electron API 無法使用
delete process.env.ELECTRON_RUN_AS_NODE;

// 載入環境變數
require("dotenv").config();

const { app, globalShortcut, BrowserWindow, ipcMain, Menu } = require("electron");
const path = require("path");
const { spawn } = require("child_process");

// 导入日志管理器
const LogManager = require("./src/helpers/logManager");
const { setupAutoUpdater } = require("./src/helpers/updateManager");
const { applyBackgroundSwitches } = require("./src/helpers/backgroundPerformance");
const { StatsReporter } = require("./src/helpers/statsReporter");
const { hardenNavigation } = require("./src/helpers/navigationGuard");

// 每一個視窗都套導航防護（外部連結交給系統瀏覽器，不在 app 裡開）。
// 掛在 app 層級而非各個 createXxxWindow，新增視窗時不會漏掉。
app.on("web-contents-created", (_event, contents) => {
  hardenNavigation(contents);
});

// 初始化日志管理器
const logger = new LogManager();

// 添加全局错误处理
process.on("uncaughtException", (error) => {
  logger.error("Uncaught Exception:", error);
  if (error.code === "EPIPE") {
    return;
  }
  logger.error("Error stack:", error.stack);
});

process.on("unhandledRejection", (reason, promise) => {
  logger.error("Unhandled Rejection at:", { promise, reason });
});

// 导入助手模块
const EnvironmentManager = require("./src/helpers/environment");
const WindowManager = require("./src/helpers/windowManager");
const DatabaseManager = require("./src/helpers/database");
const ClipboardManager = require("./src/helpers/clipboard");
const SherpaManager = require("./src/helpers/sherpaManager");
const TrayManager = require("./src/helpers/tray");
const HotkeyManager = require("./src/helpers/hotkeyManager");
const IPCHandlers = require("./src/helpers/ipcHandlers");
const { TypelessManager } = require("./src/helpers/typelessManager");

// 设置生产环境PATH
function setupProductionPath() {
  logger.info('设置生产环境PATH', {
    platform: process.platform,
    nodeEnv: process.env.NODE_ENV,
    currentPath: process.env.PATH
  });

  if (process.platform === 'darwin' && process.env.NODE_ENV !== 'development') {
    const commonPaths = [
      '/usr/local/bin',
      '/opt/homebrew/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
      '/Library/Frameworks/Python.framework/Versions/3.12/bin',
      '/Library/Frameworks/Python.framework/Versions/3.11/bin',
      '/Library/Frameworks/Python.framework/Versions/3.10/bin',
      '/Library/Frameworks/Python.framework/Versions/3.9/bin',
      '/Library/Frameworks/Python.framework/Versions/3.8/bin',
      // 添加更多可能的Python路径
      '/opt/homebrew/opt/python@3.11/bin',
      '/opt/homebrew/opt/python@3.10/bin',
      '/opt/homebrew/opt/python@3.9/bin',
      '/usr/local/opt/python@3.11/bin',
      '/usr/local/opt/python@3.10/bin',
      '/usr/local/opt/python@3.9/bin'
    ];
    
    const currentPath = process.env.PATH || '';
    const pathsToAdd = commonPaths.filter(p => !currentPath.includes(p));
    
    if (pathsToAdd.length > 0) {
      const newPath = `${currentPath}:${pathsToAdd.join(':')}`;
      process.env.PATH = newPath;
      logger.info('PATH已更新', {
        添加的路径: pathsToAdd,
        新PATH: newPath
      });
    } else {
      logger.info('PATH无需更新，所有路径已存在');
    }
  } else if (process.platform === 'win32' && process.env.NODE_ENV !== 'development') {
    // Windows平台的Python路径设置
    const commonPaths = [
      'C:\\Python311\\Scripts',
      'C:\\Python311',
      'C:\\Python310\\Scripts',
      'C:\\Python310',
      'C:\\Python39\\Scripts',
      'C:\\Python39',
      'C:\\Users\\' + require('os').userInfo().username + '\\AppData\\Local\\Programs\\Python\\Python311\\Scripts',
      'C:\\Users\\' + require('os').userInfo().username + '\\AppData\\Local\\Programs\\Python\\Python311',
      'C:\\Users\\' + require('os').userInfo().username + '\\AppData\\Local\\Programs\\Python\\Python310\\Scripts',
      'C:\\Users\\' + require('os').userInfo().username + '\\AppData\\Local\\Programs\\Python\\Python310'
    ];
    
    const currentPath = process.env.PATH || '';
    const pathsToAdd = commonPaths.filter(p => !currentPath.includes(p));
    
    if (pathsToAdd.length > 0) {
      const newPath = `${currentPath};${pathsToAdd.join(';')}`;
      process.env.PATH = newPath;
      logger.info('Windows PATH已更新', {
        添加的路径: pathsToAdd,
        新PATH: newPath
      });
    }
  }
}

// 在初始化管理器之前设置PATH
setupProductionPath();

// 計算 BUILD 版本標記（git short hash + 啟動時間），方便確認「現在跑哪一版」
function getBuildInfo() {
  let commit = "unknown";
  try {
    commit = require("child_process")
      .execSync("git rev-parse --short HEAD", {
        cwd: __dirname,
        stdio: ["ignore", "pipe", "ignore"],
      })
      .toString()
      .trim();
  } catch (e) {
    commit = "n/a";
  }
  return { commit, version: app.getVersion(), startedAt: new Date().toISOString() };
}
const BUILD_INFO = getBuildInfo();
logger.info(
  `🏷️ BUILD ququ v${BUILD_INFO.version} commit=${BUILD_INFO.commit} started=${BUILD_INFO.startedAt}`
);

// ── macOS 應用程式選單 ──
function createMacAppMenu() {
  if (process.platform !== "darwin") return;

  const isDev = process.env.NODE_ENV === "development";

  const template = [
    {
      label: "聲聲慢",
      submenu: [
        {
          label: "關於 SpeakSlow",
          click: () => {
            const { dialog } = require("electron");
            dialog.showMessageBox({
              type: "info",
              title: "關於 SpeakSlow",
              message: "聲聲慢 SpeakSlow",
              detail:
                `版本 ${app.getVersion()}\n` +
                `Electron ${process.versions.electron}\n` +
                `專為中文打造、最快的本地語音輸入\n` +
                `100% 本地運作，不上雲`,
            });
          },
        },
        { type: "separator" },
        {
          label: "設定…",
          accelerator: "CmdOrCtrl+,",
          click: () => {
            if (windowManager) windowManager.showSettingsWindow();
          },
        },
        { type: "separator" },
        {
          label: "退出 SpeakSlow",
          accelerator: "CmdOrCtrl+Q",
          click: () => {
            if (windowManager) windowManager.isQuitting = true;
            app.quit();
          },
        },
      ],
    },
    {
      label: "檔案",
      submenu: [
        {
          label: "顯示主視窗",
          accelerator: "CmdOrCtrl+Shift+Q",
          click: () => {
            if (windowManager && windowManager.mainWindow) {
              windowManager.mainWindow.show();
              windowManager.mainWindow.focus();
            }
          },
        },
        {
          label: "隱藏主視窗",
          accelerator: "CmdOrCtrl+H",
          selector: "hide:",
        },
      ],
    },
    {
      label: "編輯",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "視窗",
      submenu: [
        { role: "minimize" },
        { role: "close" },
        { type: "separator" },
        { role: "front" },
      ],
    },
    {
      label: "說明",
      submenu: [
        {
          label: "SpeakSlow GitHub",
          click: () => {
            require("electron").shell.openExternal(
              "https://github.com/Jeffrey0117/SpeakSlow"
            );
          },
        },
        { type: "separator" },
        {
          label: "macOS 設定指南",
          click: () => {
            require("electron").shell.openExternal(
              "https://github.com/Jeffrey0117/SpeakSlow/blob/main/docs/MACOS_SETUP.md"
            );
          },
        },
      ],
    },
  ];

  // 開發模式加入「開發者工具」
  if (isDev) {
    template[template.length - 1].submenu.push(
      { type: "separator" },
      {
        label: "開發者工具",
        accelerator: "CmdOrCtrl+Shift+I",
        click: () => {
          const win = BrowserWindow.getFocusedWindow();
          if (win) win.webContents.openDevTools();
        },
      }
    );
  }

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// ── macOS Dock 快速選單 ──
function setupMacDockMenu() {
  if (process.platform !== "darwin" || !app.dock) return;

  const dockMenu = Menu.buildFromTemplate([
    {
      label: "開始/停止錄音",
      click: () => {
        const mainWindow = windowManager && windowManager.mainWindow;
        if (!mainWindow || mainWindow.isDestroyed()) return;

        // 與全域熱鍵一致：先記住 Dock 操作前的前景 app，完成辨識後才能貼回原 app。
        try {
          const result = clipboardManager.saveForegroundWindow();
          logger.info("Dock 錄音：儲存前景視窗結果:", result);
        } catch (err) {
          logger.warn("Dock 錄音：儲存前景視窗失敗:", err.message);
        }

        // 只通知主視窗；控制面板也載入 App.jsx，廣播會讓兩個 renderer 同時切換錄音。
        mainWindow.webContents.send("hotkey-triggered", { hotkey: "dock" });
      },
    },
    {
      label: "顯示主面板",
      click: () => {
        if (windowManager && windowManager.mainWindow) {
          windowManager.mainWindow.show();
          windowManager.mainWindow.focus();
        }
      },
    },
    {
      label: "設定…",
      click: () => {
        if (windowManager) windowManager.showSettingsWindow();
      },
    },
    { type: "separator" },
    {
      label: "退出",
      click: () => {
        if (windowManager) windowManager.isQuitting = true;
        app.quit();
      },
    },
  ]);
  app.dock.setMenu(dockMenu);
}

// 初始化管理器
const environmentManager = new EnvironmentManager();
const databaseManager = new DatabaseManager();
const clipboardManager = new ClipboardManager(logger); // 传递logger实例
const sherpaManager = new SherpaManager(logger); // 传递logger实例
const hotkeyManager = new HotkeyManager();
const typelessManager = new TypelessManager(logger);

// 初始化数据库
const dataDirectory = environmentManager.ensureDataDirectory();
databaseManager.initialize(dataDirectory);

// 崩潰救援：若上次錄音中途被砍，把遺留的音訊救回歷史（標「未轉錄」）
try {
  require("./src/helpers/recovery").recoverOnStartup(databaseManager, logger);
} catch (e) {
  logger && logger.warn && logger.warn("崩潰救援啟動檢查失敗:", e?.message || e);
}

// 初始化 windowManager，傳入 databaseManager 以支援設定讀取
const windowManager = new WindowManager(databaseManager);
const trayManager = new TrayManager();

// IPC处理器将在 app ready 后初始化
let ipcHandlers = null;
let statsReporter = null;

// 主应用启动函数
async function startApp() {
  // 在 app ready 后初始化 IPC 处理器
  if (!ipcHandlers) {
    // 統計上傳器要先建好，IPC 才拿得到（設定頁的「立刻上傳」會用到）
    if (!statsReporter) {
      try {
        statsReporter = new StatsReporter({ databaseManager, logger, app });
      } catch (e) {
        logger.warn('使用統計初始化失敗（不影響使用）', { message: e.message });
      }
    }
    ipcHandlers = new IPCHandlers({
      environmentManager,
      databaseManager,
      clipboardManager,
      sherpaManager,
      windowManager,
      hotkeyManager,
      typelessManager,
      statsReporter,
      logger,
    });
  }

  logger.info('应用启动开始', {
    nodeEnv: process.env.NODE_ENV,
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    appVersion: app.getVersion()
  });

  // 使用統計上傳（預設關閉；要在設定裡登入並明確開啟才會送，且只送計數不送內容）
  try {
    statsReporter?.start();
  } catch (e) {
    logger.warn('使用統計啟動失敗（不影響使用）', { message: e.message });
  }

  // 自動更新（Windows 打包版；背景下載、退出時自動安裝）
  setupAutoUpdater({ logger, databaseManager });

  // 開機自動啟動（Windows 打包版）：工具類 app 的留存命脈——
  // 重開機後不在，就等於從使用者的生活中消失。預設開啟，設定頁可關。
  if (process.platform === "win32" && app.isPackaged) {
    try {
      const launchAtLogin = databaseManager.getSetting("launch_at_login", true);
      app.setLoginItemSettings({
        openAtLogin: launchAtLogin !== false,
        args: ["--autostart"],
      });
      logger.info("開機自動啟動狀態", { openAtLogin: launchAtLogin !== false });
    } catch (e) {
      logger.warn("設定開機自動啟動失敗", { message: e.message });
    }
  }

  // 注释掉 accessibility 支持 - 可能干扰文本插入
  // try {
  //   app.setAccessibilitySupportEnabled(true);
  //   logger.info('✅ 已启用 Electron accessibility 支持');
  // } catch (error) {
  //   logger.warn('⚠️ 启用 accessibility 支持失败:', error.message);
  // }

  // 记录系统信息
  logger.info('系统信息', logger.getSystemInfo());

  // 开发模式下添加小延迟让Vite正确启动
  if (process.env.NODE_ENV === "development") {
    logger.info('开发模式，等待Vite启动...');
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  // 确保macOS上dock可见
  if (process.platform === 'darwin' && app.dock) {
    app.dock.show();
    logger.info('macOS Dock已顯示');
  }

  // macOS: 設定應用程式選單 & Dock 快速選單
  createMacAppMenu();
  setupMacDockMenu();

  // 移除預設應用選單列（Win/Linux）：按 Alt 會啟動選單列、把右 Alt 的 keyup 吃掉，
  // 導致錄音 toggle 卡在「錄音中」停不下來（採自 PR #14 jaylooloomi 的觀察）。
  // Mac 保留全域選單（Cmd 系快捷鍵需要）。
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
  }

  // 在启动时初始化 Sherpa 管理器（不等待以避免阻塞）
  logger.info('开始初始化 Sherpa 管理器...');
  sherpaManager.initializeAtStartup().catch((err) => {
    logger.warn("Sherpa 在启动时不可用，这不是关键问题", err);
  });

  // 保留策略（建議 1）：開機清掉超過保留天數的舊錄音，避免無限增長 + 減少 SSD 寫入。
  try {
    const retentionDays = databaseManager.getSetting('audio_retention_days', 30);
    sherpaManager.cleanupOldAudio(retentionDays).catch(() => {});
  } catch (e) { /* 不擋啟動 */ }

  // 创建主窗口
  try {
    logger.info('创建主窗口...');
    await windowManager.createMainWindow();
    logger.info('主窗口创建成功');

    // 首次啟動：跑一次新手教學。快捷鍵不少（錄音、快速修改、操作模式、複製），
    // 光靠文件沒人記得住；讓使用者真的按過一次才記得起來。
    try {
      if (databaseManager.getSetting('onboarding_done', false) !== true) {
        setTimeout(() => {
          windowManager.createOnboardingWindow().catch((e) => {
            logger.warn('開啟新手教學失敗（不影響使用）', { message: e.message });
          });
        }, 2500); // 等主視窗與後端就緒，別跟啟動流程搶資源
      }
    } catch (e) {
      logger.warn('新手教學檢查失敗', { message: e.message });
    }

    // 還原上次的視窗形態：迷你模式的人重啟後維持迷你，不會跳回大面板
    try {
      if (databaseManager.getSetting('mini_mode', false) === true) {
        windowManager.setMiniMode(true);
        logger.info('還原迷你模式');
      }
    } catch (e) { /* ignore */ }

    // 開機自動啟動的安靜模式：不彈主視窗打擾開機流程，
    // 托盤與全域熱鍵照常待命，按觸發鍵隨叫隨到
    if (process.argv.includes("--autostart")) {
      try {
        windowManager.mainWindow.hide();
        logger.info('開機自動啟動：主視窗保持隱藏（托盤待命）');
      } catch (e) { /* ignore */ }
    }
  } catch (error) {
    logger.error("创建主窗口时出错:", error);
  }

  // 创建控制面板窗口
  try {
    logger.info('创建控制面板窗口...');
    await windowManager.createControlPanelWindow();
    logger.info('控制面板窗口创建成功');
  } catch (error) {
    logger.error("创建控制面板窗口时出错:", error);
  }

  // 设置托盘
  logger.info('设置系统托盘...');
  trayManager.setWindows(
    windowManager.mainWindow,
    windowManager.controlPanelWindow
  );
  trayManager.setWindowManager(windowManager);
  trayManager.setCreateControlPanelCallback(() =>
    windowManager.createControlPanelWindow()
  );
  await trayManager.createTray();
  logger.info('系统托盘设置完成');

  logger.info('应用启动完成');
}

// 單一實例鎖定 - 防止多開
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  // 已有實例在運行，直接退出
  logger.info('偵測到另一個實例正在運行，退出');
  app.quit();
} else {
  // 沒有可見視窗時也要全速跑（要在 ready 之前設）
  applyBackgroundSwitches(app);

  // 收到第二個實例的請求時，聚焦現有視窗
  app.on('second-instance', (event, commandLine, workingDirectory) => {
    logger.info('收到第二個實例請求，聚焦現有視窗');
    const mainWindow = windowManager.mainWindow;
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // 应用事件处理器
  app.whenReady().then(() => {
    // 设置用户数据目录环境变量，供Python脚本使用
    process.env.ELECTRON_USER_DATA = app.getPath('userData');
    logger.info('设置用户数据目录环境变量', {
      ELECTRON_USER_DATA: process.env.ELECTRON_USER_DATA
    });
    startApp();
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  // macOS: 點 Dock 圖示時恢復視窗。close-to-tray 會隱藏主視窗但不銷毀，
  // 因此只檢查 getAllWindows().length 會叫不回視窗。
  if (process.platform === "darwin") {
    try { app.dock.show(); } catch (e) { /* ignore */ }
  }
  const win = windowManager.mainWindow;
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  } else {
    windowManager.createMainWindow();
  }
});

app.on("before-quit", () => {
  // 從 dock 右鍵「結束」或 Cmd+Q 退出時，標記為「真正退出」，否則 close handler 會把它
  // 當成一般關閉 → preventDefault + hide → Mac 上「關不掉、結束沒反應」（issue #16）。
  windowManager.isQuitting = true;
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  typelessManager.cleanup();
});

// 导出管理器供其他模块使用
module.exports = {
  environmentManager,
  windowManager,
  databaseManager,
  clipboardManager,
  sherpaManager,
  trayManager,
  hotkeyManager,
  typelessManager,
  logger
};