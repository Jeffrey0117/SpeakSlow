const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

// 每個視窗「用什麼選項開、載入哪一頁」要跟存檔一樣，開發模式與正式版各一份。
// 存檔是把七份重複的載入寫法併成 _loadPage 之前錄下來的。
// 用假的 Electron：只記錄 new BrowserWindow(選項) 與 loadURL / loadFile 的參數，不開任何視窗。
// 視窗真的要改時：UPDATE_GOLDEN=1 npm test 重新存檔，並確認 diff 只有你要改的地方。

const root = path.join(__dirname, "..");
const GOLDEN = path.join(__dirname, "fixtures", "window-loading.json");
const CREATORS = [
  "createMainWindow",
  "createControlPanelWindow",
  "createHistoryWindow",
  "createSettingsWindow",
  "createTypelessIndicatorWindow",
  "createOnboardingWindow",
  "createCheatSheetWindow",
];

const relative = (value) =>
  typeof value === "string" && path.isAbsolute(value) ? path.relative(root, value).split(path.sep).join("/") : value;

function fakeElectron(log) {
  const display = {
    id: 1,
    scaleFactor: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    size: { width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    workAreaSize: { width: 1920, height: 1040 },
  };
  const noop = () => {};
  class BrowserWindow {
    constructor(options) {
      const webPreferences = { ...options.webPreferences, preload: relative(options.webPreferences?.preload) };
      log.push({ step: "new BrowserWindow", options: { ...options, webPreferences } });
      this.webContents = new Proxy({}, { get: () => noop });
      return new Proxy(this, {
        get: (target, key) => {
          if (key in target) return target[key];
          if (key === "then") return undefined;
          return noop;
        },
      });
    }
    async loadURL(...args) {
      log.push({ step: "loadURL", args });
    }
    async loadFile(file, ...rest) {
      log.push({ step: "loadFile", args: [relative(file), ...rest] });
    }
    isDestroyed() {
      return false;
    }
    getBounds() {
      return { x: 100, y: 100, width: 472, height: 470 };
    }
    getPosition() {
      return [100, 100];
    }
    getSize() {
      return [472, 470];
    }
  }
  const screen = {
    on: noop,
    getPrimaryDisplay: () => display,
    getDisplayMatching: () => display,
    getDisplayNearestPoint: () => display,
    getCursorScreenPoint: () => ({ x: 200, y: 200 }),
    getAllDisplays: () => [display],
  };
  return { BrowserWindow, screen, app: { getPath: () => root, isPackaged: false } };
}

async function record(nodeEnv) {
  const log = [];
  const electron = fakeElectron(log);
  const realLoad = Module._load;
  const savedEnv = process.env.NODE_ENV;
  // 有些選項看作業系統（例如 skipTaskbar 只在 Windows 開）；存檔是 Windows 的樣子，
  // 所以在哪台機器跑都當成 Windows 來錄
  const savedPlatform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32", configurable: true });
  const savedLog = console.log;
  Module._load = function (request, ...rest) {
    return request === "electron" ? electron : realLoad.call(this, request, ...rest);
  };
  process.env.NODE_ENV = nodeEnv;
  console.log = () => {};
  try {
    const file = require.resolve("../src/helpers/windowManager");
    delete require.cache[file];
    const WindowManager = require(file);
    const result = {};
    for (const creator of CREATORS) {
      log.length = 0;
      await new WindowManager(null)[creator]();
      result[creator] = JSON.parse(JSON.stringify(log));
    }
    delete require.cache[file];
    return result;
  } finally {
    Module._load = realLoad;
    console.log = savedLog;
    Object.defineProperty(process, "platform", savedPlatform);
    if (savedEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedEnv;
  }
}

test("七個視窗的開法與載入的頁面（開發／正式）與存檔相同", async () => {
  const recorded = { development: await record("development"), production: await record("production") };

  for (const mode of Object.keys(recorded)) {
    for (const creator of CREATORS) {
      const steps = recorded[mode][creator].map((entry) => entry.step);
      assert.deepEqual(steps.slice(0, 1), ["new BrowserWindow"], `${mode} ${creator} 沒有開視窗`);
      assert.equal(steps.filter((step) => step.startsWith("load")).length, 1, `${mode} ${creator} 應該剛好載入一次`);
    }
  }

  if (process.env.UPDATE_GOLDEN) {
    fs.writeFileSync(GOLDEN, JSON.stringify(recorded, null, 2) + "\n");
    return;
  }
  assert.deepEqual(recorded, JSON.parse(fs.readFileSync(GOLDEN, "utf8")));
});
