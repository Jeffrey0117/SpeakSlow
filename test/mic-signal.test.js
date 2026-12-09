const assert = require("node:assert/strict");
const test = require("node:test");

let mod;
test.before(async () => {
  mod = await import("../src/utils/micSignal.mjs");
});

// 2026-12-09 的真實事件：Razer 的 USB 掉了，聲聲慢默默退回主機板 3.5mm 的空孔，
// 錄到的只有底噪，後端 VAD 回空結果，前端 console.log 一行就 return——使用者
// 講完沒出字，完全沒有提示，橫跨 8 小時才靠翻 log 發現。
//
// 下面的峰值都是當天從實際 wav 量出來的（16-bit 原值 / 32768），不是編的。
const REAL = {
  speech362s: 4571 / 32768, // 12/05 正常口述 362 秒 → -17.1 dBFS
  noise10s: 317 / 32768,    // 12/09 22:11 底噪 10.4 秒 → -40.3 dBFS
  noise1p5s: 336 / 32768,   // 12/09 22:12 底噪 1.5 秒 → -39.8 dBFS
  noise1s: 376 / 32768,     // 12/09 13:48 底噪 1.0 秒 → -38.8 dBFS
};

test("⛔ 那三段底噪要被判成『麥克風沒收到聲音』", () => {
  const { classifyEmptyTranscription } = mod;
  for (const [name, peak] of Object.entries(REAL)) {
    if (name === "speech362s") continue;
    const r = classifyEmptyTranscription(peak);
    assert.equal(r.kind, "silent-input", `${name} (peak=${peak}) 應判為 silent-input`);
    assert.match(r.messageKey, /micNoSignal/, "要指向叫人檢查麥克風的訊息");
  }
});

test("有講話但 VAD 不認 → 只說沒聽到語音，不要亂指控麥克風", () => {
  const { classifyEmptyTranscription } = mod;
  const r = classifyEmptyTranscription(REAL.speech362s);
  assert.equal(r.kind, "no-speech");
  assert.doesNotMatch(r.messageKey, /micNoSignal/);
});

test("量不到峰值時當 no-speech（寧可少講，不要憑空說硬體壞了）", () => {
  const { classifyEmptyTranscription } = mod;
  for (const bad of [undefined, null, NaN, -1, "abc"]) {
    const r = classifyEmptyTranscription(bad);
    assert.equal(r.kind, "no-speech", `peak=${String(bad)} 不該判成 silent-input`);
  }
});

test("門檻邊界：剛好等於門檻不算靜音", () => {
  const { classifyEmptyTranscription, SILENT_PEAK } = mod;
  assert.equal(classifyEmptyTranscription(SILENT_PEAK).kind, "no-speech");
  assert.equal(classifyEmptyTranscription(SILENT_PEAK - 0.001).kind, "silent-input");
});

test("門檻必須落在實測的底噪與人聲之間，而且兩邊留餘裕", () => {
  const { SILENT_PEAK } = mod;
  const loudestNoise = Math.max(REAL.noise10s, REAL.noise1p5s, REAL.noise1s);
  assert.ok(SILENT_PEAK > loudestNoise * 1.5,
    `門檻 ${SILENT_PEAK} 要高過最大底噪 ${loudestNoise.toFixed(4)} 至少 1.5 倍`);
  assert.ok(SILENT_PEAK < REAL.speech362s / 3,
    `門檻 ${SILENT_PEAK} 要低於人聲 ${REAL.speech362s.toFixed(4)} 的三分之一`);
});

test("每種判定都要給藥丸用的短句（240px nowrap 放不下長句）", () => {
  const { classifyEmptyTranscription } = mod;
  for (const peak of [REAL.noise10s, REAL.speech362s]) {
    const r = classifyEmptyTranscription(peak);
    assert.equal(typeof r.shortKey, "string");
    assert.ok(r.shortKey.length > 0);
    assert.notEqual(r.shortKey, r.messageKey, "短句要有自己的 key");
  }
});

test("dBFS 換算：log 要留得下數字才能事後對帳", () => {
  const { peakToDbfs } = mod;
  assert.ok(Math.abs(peakToDbfs(REAL.speech362s) - -17.1) < 0.2);
  assert.ok(Math.abs(peakToDbfs(REAL.noise10s) - -40.3) < 0.2);
  assert.equal(peakToDbfs(1), 0);
  assert.equal(peakToDbfs(0), -Infinity, "全零不能算出 NaN");
  assert.equal(peakToDbfs(undefined), -Infinity);
});

test("judgement 帶著 dBFS，呼叫端不用自己再算一次", () => {
  const { classifyEmptyTranscription } = mod;
  const r = classifyEmptyTranscription(REAL.noise10s);
  assert.ok(Math.abs(r.dbfs - -40.3) < 0.2, `dbfs=${r.dbfs}`);
});
