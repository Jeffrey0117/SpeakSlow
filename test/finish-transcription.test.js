const assert = require("node:assert/strict");
const test = require("node:test");

const mod = import("../src/utils/finishTranscription.mjs");

// 2026-12-23 體驗快健檢：辨識完到貼上之間，原本固定先等 100 ms，再等資料庫寫完才貼。
// 寫入平常 3~20 ms，但 log 裡量到 122、325、783、1547 ms 的尖峰——使用者感覺就是「字晚出來」。
// 存檔是給歷史頁看的，不該擋在使用者等的那個字前面。

const base = { raw_text: "你好", text: "你好", language: "zh-TW" };

test("先貼字再存檔：貼上不等資料庫", async () => {
  const { finishTranscription } = await mod;
  const order = [];
  await finishTranscription({
    transcriptionData: base,
    deliver: () => { order.push("deliver"); },
    save: async () => { order.push("save"); },
  });
  assert.deepEqual(order, ["deliver", "save"]);
});

test("存檔很慢時，貼上早就送出去了", async () => {
  const { finishTranscription } = await mod;
  let delivered = false;
  let deliveredBeforeSaveFinished = null;
  await finishTranscription({
    transcriptionData: base,
    deliver: () => { delivered = true; },
    save: () => new Promise((resolve) => setTimeout(() => {
      deliveredBeforeSaveFinished = delivered;
      resolve();
    }, 30)),
  });
  assert.equal(deliveredBeforeSaveFinished, true);
});

// GPT 審查抓到的：貼上和存檔若同時送給主行程，better-sqlite3 的同步寫入會卡住主行程，
// 正在進行中的貼上（等剪貼簿、等按鍵送出）一樣被拖住。所以要等貼上整個做完才開始存。
test("貼上還沒做完之前，不開始存檔", async () => {
  const { finishTranscription } = await mod;
  let pasteDone = false;
  let saveStartedAfterPaste = null;
  await finishTranscription({
    transcriptionData: base,
    deliver: () => new Promise((resolve) => setTimeout(() => { pasteDone = true; resolve(); }, 30)),
    save: async () => { saveStartedAfterPaste = pasteDone; },
  });
  assert.equal(saveStartedAfterPaste, true);
});

test("貼上失敗也照樣存檔（歷史裡找得回來）", async () => {
  const { finishTranscription } = await mod;
  const errors = [];
  let saved = false;
  await finishTranscription({
    transcriptionData: base,
    deliver: async () => { throw new Error("no focus"); },
    save: async () => { saved = true; },
    onError: (stage, err) => errors.push(`${stage}:${err.message}`),
  });
  assert.equal(saved, true);
  assert.deepEqual(errors, ["deliver:no focus"]);
});

test("存檔失敗不會把字吞掉，錯誤有回報", async () => {
  const { finishTranscription } = await mod;
  const delivered = [];
  const errors = [];
  await finishTranscription({
    transcriptionData: base,
    deliver: (r) => { delivered.push(r); },
    save: async () => { throw new Error("disk full"); },
    onError: (stage, err) => errors.push(`${stage}:${err.message}`),
  });
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].text, "你好");
  assert.deepEqual(errors, ["save:disk full"]);
});

test("沒開 AI：貼原文，存原文", async () => {
  const { finishTranscription } = await mod;
  let saved;
  let delivered;
  await finishTranscription({
    transcriptionData: base,
    deliver: (r) => { delivered = r; },
    save: async (d) => { saved = d; },
  });
  assert.deepEqual(delivered, { text: "你好", enhanced_by_ai: false });
  assert.deepEqual(saved, base);
  assert.notEqual(saved, base, "要存新物件，不改呼叫端的資料");
});

test("AI 有改字：貼 AI 版，兩個版本都存", async () => {
  const { finishTranscription } = await mod;
  let saved;
  let delivered;
  await finishTranscription({
    transcriptionData: base,
    optimize: async () => "你好。",
    deliver: (r) => { delivered = r; },
    save: async (d) => { saved = d; },
  });
  assert.deepEqual(delivered, { text: "你好。", processed_text: "你好。", enhanced_by_ai: true });
  assert.equal(saved.text, "你好。");
  assert.equal(saved.processed_text, "你好。");
  assert.equal(saved.raw_text, "你好");
});

test("AI 失敗或回一樣的字：照樣貼原文", async () => {
  const { finishTranscription } = await mod;
  const errors = [];
  const results = [];
  await finishTranscription({
    transcriptionData: base,
    optimize: async () => { throw new Error("timeout"); },
    deliver: (r) => { results.push(r); },
    save: async () => {},
    onError: (stage) => errors.push(stage),
  });
  await finishTranscription({
    transcriptionData: base,
    optimize: async () => " 你好 ",
    deliver: (r) => { results.push(r); },
    save: async () => {},
  });
  assert.deepEqual(errors, ["optimize"]);
  assert.equal(results[0].enhanced_by_ai, false);
  assert.equal(results[0].text, "你好");
  assert.equal(results[1].text, "你好");
});
