const assert = require("node:assert/strict");
const test = require("node:test");

const { preloadApi, mainHandlers, mainMentions, rendererUsage } = require("./helpers/ipcMap");

// 畫面 ↔ preload.js ↔ 主程序 三邊要對得上。
// 這個專案曾經累積到 163 個 preload 名字、165 個處理器，其中四成沒有人呼叫：
// 加功能時三邊各加一筆，拿掉功能時卻只拿掉畫面那一筆。這組測試讓「只拿掉一邊」會紅。

const api = preloadApi();
const handlers = mainHandlers();
const used = rendererUsage();

// 已知、還沒處理的不一致（處理掉之後把那一行刪掉）
const KNOWN_MISSING_IN_PRELOAD = new Set([
  // App.jsx / settings.jsx 用 ?.() 呼叫，preload 從來沒有這個名字，所以永遠拿到 undefined
  "getRuntimeInfo",
]);
const KNOWN_NEVER_SENT = new Set([
  // 畫面有訂閱，但主程序沒有任何地方送這兩個頻道
  "toggle-dictation",
  "processing-update",
]);

test("讀得到東西（路徑或寫法變了的話，下面的檢查會全部空過）", () => {
  assert.ok(api.length > 80, `preload 只讀到 ${api.length} 個名字`);
  assert.ok(handlers.length > 80, `主程序只讀到 ${handlers.length} 個處理器`);
  assert.ok(used.size > 80, `畫面只讀到 ${used.size} 個用到的名字`);
});

test("畫面用到的 electronAPI 名字，preload 都有", () => {
  const names = new Set(api.map((entry) => entry.key));
  const missing = [...used].filter((name) => !names.has(name) && !KNOWN_MISSING_IN_PRELOAD.has(name));
  assert.deepEqual(missing, []);
});

test("preload 的每個名字，畫面都有人用", () => {
  const dead = api.filter((entry) => !used.has(entry.key)).map((entry) => entry.key);
  assert.deepEqual(dead, []);
});

test("preload 會呼叫的頻道，主程序都有處理器", () => {
  const registered = new Set(handlers.map((handler) => handler.channel));
  const missing = api
    .filter((entry) => entry.kind === "invoke" || entry.kind === "send")
    .filter((entry) => !registered.has(entry.channel))
    .map((entry) => `${entry.key} → ${entry.channel}`);
  assert.deepEqual(missing, []);
});

test("主程序的每個處理器，preload 都接得到", () => {
  const reachable = new Set(api.filter((entry) => entry.kind !== "on").map((entry) => entry.channel));
  const orphans = handlers
    .filter((handler) => !reachable.has(handler.channel))
    .map((handler) => `${handler.file} ${handler.channel}`);
  assert.deepEqual(orphans, []);
});

test("同一個頻道不會註冊兩個處理器", () => {
  const seen = new Set();
  const twice = handlers.map((handler) => handler.channel).filter((channel) => seen.size === seen.add(channel).size);
  assert.deepEqual(twice, []);
});

test("畫面訂閱的頻道，主程序都有送", () => {
  const silent = api
    .filter((entry) => entry.kind === "on")
    .filter((entry) => !mainMentions(entry.channel) && !KNOWN_NEVER_SENT.has(entry.channel))
    .map((entry) => `${entry.key} ← ${entry.channel}`);
  assert.deepEqual(silent, []);
});

test("真的跑一次註冊：不會丟錯，註冊到的頻道就是 preload 會呼叫的那些", () => {
  const Module = require("node:module");
  const path = require("node:path");
  const fs = require("node:fs");

  // 什麼都能呼叫、什麼屬性都有的替身：註冊階段只是把函式掛上去，不該真的用到 Electron
  const anything = () =>
    new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => "" : anything()), apply: () => anything() });
  const registered = [];
  const fakeElectron = new Proxy(
    { ipcMain: { handle: (channel) => registered.push(channel), on: (channel) => registered.push(channel) } },
    { get: (target, key) => (key in target ? target[key] : anything()) }
  );

  const realLoad = Module._load;
  Module._load = function (request, ...rest) {
    return request === "electron" ? fakeElectron : realLoad.call(this, request, ...rest);
  };
  try {
    const dir = path.join(__dirname, "..", "src", "helpers", "ipc");
    for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(".js"))) {
      require(path.join(dir, file))(anything());
    }
  } finally {
    Module._load = realLoad;
  }

  const expected = api.filter((entry) => entry.kind !== "on").map((entry) => entry.channel);
  assert.deepEqual([...new Set(registered)].sort(), [...new Set(expected)].sort());
  assert.equal(registered.length, new Set(registered).size, "有頻道被註冊兩次");
});
