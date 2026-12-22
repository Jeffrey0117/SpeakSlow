// 量「視窗載入要多久、常駐吃多少記憶體」，不碰正在用的聲聲慢。
//
//   npm run build:renderer
//   npx electron scripts/measure-windows.js                  只開主視窗
//   npx electron scripts/measure-windows.js --control-panel  再多開一個隱藏的控制面板（舊的開機行為）
//
// 自己一個暫存的 userData、不註冊熱鍵、不啟動辨識後端、不搶單一實例鎖，
// 所以可以在聲聲慢開著的時候跑。electronAPI 用假的（每個呼叫都回 undefined）。
delete process.env.ELECTRON_RUN_AS_NODE;

const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");

const DIST = path.join(__dirname, "..", "src", "dist");
const SETTLE_MS = 4000;
const withControlPanel = process.argv.includes("--control-panel");

const TEMP_PREFIX = "speakslow-measure-";

// 自己的 userData 在執行中刪不掉（Chromium 佔著），所以每次開跑先清前幾次留下的
for (const name of fs.readdirSync(os.tmpdir())) {
  if (!name.startsWith(TEMP_PREFIX)) continue;
  try { fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true }); } catch (e) { /* 還被佔用就留到下次 */ }
}

const userData = fs.mkdtempSync(path.join(os.tmpdir(), TEMP_PREFIX));
app.setPath("userData", userData);

const stubPreload = path.join(userData, "stub-preload.js");
fs.writeFileSync(
  stubPreload,
  `window.electronAPI = new Proxy({}, {
     get: (_t, name) => String(name).startsWith("on")
       ? () => () => {}
       : () => Promise.resolve(undefined),
   });`
);

async function openWindow(query, show) {
  const win = new BrowserWindow({
    width: 472,
    height: 470,
    show,
    webPreferences: { contextIsolation: false, nodeIntegration: false, sandbox: false, preload: stubPreload },
  });
  const started = Date.now();
  await win.loadFile(path.join(DIST, "index.html"), query ? { query } : undefined);
  const loadMs = Date.now() - started;
  const page = await win.webContents.executeJavaScript(`
    new Promise((resolve) => requestAnimationFrame(() => setTimeout(() => {
      resolve({
        domContentLoadedMs: Math.round(performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd),
        rendered: document.getElementById("root").childElementCount > 0,
      });
    }, 1500)))
  `);
  return { loadMs, ...page };
}

async function measure() {
  const main = await openWindow(null, true);
  const controlPanel = withControlPanel ? await openWindow({ panel: "control" }, false) : null;
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

  const metrics = app.getAppMetrics();
  const mb = (kb) => Math.round(kb / 1024);
  const result = {
    scenario: withControlPanel ? "main + hidden control panel" : "main only",
    main,
    controlPanel,
    processes: metrics.length,
    renderers: metrics.filter((m) => m.type === "Tab").length,
    workingSetMB: mb(metrics.reduce((n, m) => n + m.memory.workingSetSize, 0)),
    privateMB: mb(metrics.reduce((n, m) => n + (m.memory.privateBytes || 0), 0)),
  };
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

// 載入失敗（例如還沒 build:renderer）也要結束，不留一個沒人管的 Electron
app.whenReady()
  .then(measure)
  .then(() => app.quit(), (err) => {
    process.stderr.write(`measure failed: ${err.message}\n`);
    process.exitCode = 1;
    app.quit();
  });
