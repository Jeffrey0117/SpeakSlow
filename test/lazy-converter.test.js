const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const mod = import("../src/utils/lazyConverter.mjs");

// 2026-12-23 體驗快健檢：opencc-js 有 1.2 MB，原本每個視窗一開就載入並建好兩個轉換器
// （錄音藥丸、速查表、設定、歷史都一樣），佔主視窗開場 JS 的八成。真正用到它只有「辨識完那一刻」。

function fakeOpenCC(calls) {
  return {
    Converter: ({ from, to }) => {
      calls.push(`build:${from}>${to}`);
      return (text) => `[${from}>${to}]${text}`;
    },
  };
}

test("沒有要轉換就不載入", async () => {
  const { createLazyConverter } = await mod;
  let loads = 0;
  const c = createLazyConverter(async () => { loads += 1; return fakeOpenCC([]); });
  assert.equal(await c.convertText("hello", "en"), "hello");
  assert.equal(await c.convertText("", "zh-TW"), "");
  assert.equal(loads, 0);
});

test("轉繁體、轉簡體各走對的方向，套件只載一次", async () => {
  const { createLazyConverter } = await mod;
  let loads = 0;
  const calls = [];
  const c = createLazyConverter(async () => { loads += 1; return fakeOpenCC(calls); });
  const [a, b] = await Promise.all([
    c.convertText("软件", "zh-TW"),
    c.convertText("軟體", "zh-CN"),
  ]);
  assert.equal(a, "[cn>tw]软件");
  assert.equal(b, "[tw>cn]軟體");
  await c.convertText("再来", "zh-TW");
  assert.equal(loads, 1);
  assert.deepEqual(calls.sort(), ["build:cn>tw", "build:tw>cn"]);
});

test("開始錄音時先暖機，講完那一刻不用等", async () => {
  const { createLazyConverter } = await mod;
  let loads = 0;
  const c = createLazyConverter(async () => { loads += 1; return fakeOpenCC([]); });
  await c.prewarm();
  assert.equal(loads, 1);
  await c.convertText("软件", "zh-TW");
  assert.equal(loads, 1);
});

test("載入失敗：字照樣出來（不轉），下次再試", async () => {
  const { createLazyConverter } = await mod;
  let loads = 0;
  const errors = [];
  const c = createLazyConverter(async () => {
    loads += 1;
    if (loads === 1) throw new Error("chunk missing");
    return fakeOpenCC([]);
  }, (err) => errors.push(err.message));
  assert.equal(await c.convertText("软件", "zh-TW"), "软件");
  assert.deepEqual(errors, ["chunk missing"]);
  assert.equal(await c.convertText("软件", "zh-TW"), "[cn>tw]软件");
});

test("i18n 不再一開場就 import opencc-js", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "i18n", "index.jsx"), "utf8");
  assert.doesNotMatch(src, /^import .*from ['"]opencc-js['"]/m);
  assert.match(src, /import\(['"]opencc-js['"]\)/);
});
