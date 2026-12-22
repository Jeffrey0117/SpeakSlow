const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");

// 2026-12-23 體驗快健檢：開機時會偷開一個隱藏的「控制面板」視窗，把整個 App 再載一次，
// 卻沒有任何畫面會打開它。scripts/measure-windows.js 量到多一個 renderer、
// 工作集 437 → 642 MB。要用時 showControlPanel() 會當場建立，不需要預先開。

test("開機流程不預先建立控制面板視窗", () => {
  const main = fs.readFileSync(path.join(root, "main.js"), "utf8");
  const startApp = main.slice(main.indexOf("async function startApp"), main.indexOf("const gotTheLock"));
  assert.ok(startApp.length > 0, "找不到 startApp");
  assert.doesNotMatch(startApp, /await\s+windowManager\.createControlPanelWindow\(\)/);
});

test("控制面板要用時仍然開得起來（當場建立再顯示）", () => {
  const wm = fs.readFileSync(path.join(root, "src", "helpers", "windowManager.js"), "utf8");
  const show = wm.slice(wm.indexOf("showControlPanel()"), wm.indexOf("hideControlPanel()"));
  assert.match(show, /this\.createControlPanelWindow\(\)\.then/);
});
