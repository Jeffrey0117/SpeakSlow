// 聽寫的內容不准進日誌檔。
// app.log 與 sherpa_server.log 會留在磁碟上，而使用者回報問題時被要求附的正是這兩個檔；
// 「清除歷史」也只刪資料庫、不刪日誌。4d5e502 修掉了 AI 那條路，這裡守住辨識後端這三條：
//   A. sherpaManager 把後端每一行回覆（含 text / raw_text）原樣 debug 出去
//   B. sherpa_server.py 自己把辨識結果 logger.info 出去（同時經 stderr 再進 app.log）
//   C. sherpaManager 把串流結果、熱詞清單整包 info 出去
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const SherpaManager = require("../src/helpers/sherpaManager");

const MARKER = "這句是使用者講的話不可以進日誌";

function recordingLogger() {
  const lines = [];
  const record = (...args) => lines.push(JSON.stringify(args));
  return { lines, debug: record, info: record, warn: record, error: record };
}

function managerWith(logger) {
  return new SherpaManager(logger, { spawnFn: () => { throw new Error("測試不該啟動後端"); } });
}

const assertNoMarker = (logger) => {
  for (const line of logger.lines) {
    assert.ok(!line.includes(MARKER), `日誌裡出現了使用者的內容：${line}`);
  }
};

test("A：後端啟動完成後的回覆（辨識結果）不進日誌", () => {
  const logger = recordingLogger();
  const manager = managerWith(logger);
  const reply = JSON.stringify({ success: true, text: MARKER, raw_text: MARKER }) + "\n";

  manager._onServerStartupOutput(Buffer.from(reply), { responded: true, resolve() {} });
  manager._onServerStartupOutput(Buffer.from(`not json ${MARKER}\n`), { responded: true, resolve() {} });

  assertNoMarker(logger);
});

test("A：啟動期間後端的第一行仍然記下來（除錯要靠它），也照常算啟動成功", () => {
  const logger = recordingLogger();
  const manager = managerWith(logger);
  let resolved = 0;
  const startup = { responded: false, resolve: () => { resolved += 1; } };

  manager._onServerStartupOutput(Buffer.from('{"success":true,"provider":"cpu"}\n'), startup);

  assert.equal(startup.responded, true);
  assert.equal(resolved, 1);
  assert.ok(logger.lines.some((line) => line.includes("provider")), "啟動訊息不見了");
});

test("A：啟動回覆和第一個辨識結果擠在同一包資料裡，後面那行也不進日誌", () => {
  const logger = recordingLogger();
  const manager = managerWith(logger);
  const startup = { responded: false, resolve() {} };
  const chunk =
    '{"success":true,"provider":"cpu"}\n' + JSON.stringify({ success: true, text: MARKER }) + "\n";

  manager._onServerStartupOutput(Buffer.from(chunk), startup);

  assert.equal(startup.responded, true);
  assertNoMarker(logger);
});

test("C：串流結束只記長度，不記辨識出來的字", async () => {
  const logger = recordingLogger();
  const manager = managerWith(logger);
  manager.serverReady = true;
  manager.activeStreamSession = "s1";
  manager._sendServerCommand = async () => ({ success: true, final_text: MARKER, raw_text: MARKER, duration: 1.5 });

  const result = await manager.streamingEnd();

  assert.equal(result.final_text, MARKER, "回傳給呼叫端的結果不能被動到");
  assertNoMarker(logger);
  assert.ok(logger.lines.some((line) => line.includes(String(MARKER.length))), "應該記下字數");
});

test("C：讀取與設定熱詞只記數量，不記使用者自訂的詞", async () => {
  const logger = recordingLogger();
  const manager = managerWith(logger);
  manager.serverReady = true;
  manager._sendServerCommand = async () => ({ success: true, enabled: true, score: 1.5, words: [MARKER, "另一個詞"] });

  const got = await manager.getHotwords();
  await manager.setHotwords({ enabled: true, score: 1.5, words: [MARKER] });

  assert.deepEqual(got.words, [MARKER, "另一個詞"]);
  assertNoMarker(logger);
});

// B：Python 後端。這裡不啟動它（要載入模型），直接檢查原始碼裡每一個 logger 呼叫：
// 帶著辨識文字的變數只能以 len(...) 的形式出現。
const TEXT_VARIABLES = /\b(partial_text|punctuated|text_with_punc|remaining_text|text_buffer|raw_text|last_partial_text|final_result)\b|repr\(result\)/;

function loggerCallsLeakingText(source) {
  const leaks = [];
  source.split("\n").forEach((line, index) => {
    if (!/\blogger\.(debug|info|warning|error|exception)\(/.test(line)) return;
    for (const expr of line.match(/\{[^{}]*\}/g) || []) {
      const withoutLengths = expr.replace(/len\([^()]*\)/g, "");
      if (TEXT_VARIABLES.test(withoutLengths)) leaks.push(`${index + 1}: ${line.trim()}`);
    }
  });
  return leaks;
}

test("B：檢查器本身抓得到洩漏、也放行只記長度的寫法", () => {
  assert.equal(loggerCallsLeakingText('logger.info(f"轉錄完成: {text_with_punc[:100]}...")').length, 1);
  assert.equal(loggerCallsLeakingText('logger.info(f"[串流] 即時結果: {partial_text}")').length, 1);
  assert.equal(loggerCallsLeakingText('logger.info(f"轉錄完成: {len(text_with_punc)} 字")').length, 0);
});

for (const file of ["sherpa_server.py", "sherpa_web_server.py"]) {
  test(`B：${file} 的日誌不含辨識出來的文字`, () => {
    const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    assert.deepEqual(loggerCallsLeakingText(source), []);
  });
}

test("B：sherpa_server.log 會輪替，不會無上限地長", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "sherpa_server.py"), "utf8");
  assert.match(source, /RotatingFileHandler\(\s*log_file_path/);
  assert.doesNotMatch(source, /logging\.FileHandler\(log_file_path/);
});
