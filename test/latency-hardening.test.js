const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");

test("windowManager: 主視窗關閉 backgroundThrottling 避免背景降頻卡頓", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/helpers/windowManager.js"), "utf8");
  assert.match(src, /backgroundThrottling:\s*false/);
});

test("useRecording: 移除 100ms 人工延遲並先貼上再背景存庫", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/hooks/useRecording.js"), "utf8");
  assert.doesNotMatch(src, /setIsOptimizing\(true\);\s*setTimeout\(/);
  const pasteIdx = src.indexOf("window.onAIOptimizationComplete(payload)");
  const saveIdx = src.indexOf("window.electronAPI.saveTranscription(finalData)");
  assert.ok(pasteIdx > 0 && saveIdx > 0, "應同時存在貼上回調與存庫呼叫");
  assert.ok(pasteIdx < saveIdx, "應先觸發貼上回調，再背景存庫");
});

test("sherpa_server: _detect_optimal_threads 邊界值與防呆驗證", () => {
  const pyCode = [
    "import os, sys, types",
    "sys.modules['numpy'] = types.ModuleType('numpy')",
    `sys.path.insert(0, ${JSON.stringify(ROOT)})`,
    "import sherpa_server",
    "fn = sherpa_server.SherpaServer._detect_optimal_threads",
    "os.environ.pop('SHERPA_NUM_THREADS', None)",
    "default_t = fn()",
    "assert 1 <= default_t <= 8, f'unexpected default {default_t}'",
    "os.environ['SHERPA_NUM_THREADS'] = '6'",
    "assert fn() == 6",
    "os.environ['SHERPA_NUM_THREADS'] = '999'",
    "assert fn() == 16, f'expected clamp 16, got {fn()}'",
    "os.environ['SHERPA_NUM_THREADS'] = '0'",
    "assert fn() == default_t",
    "os.environ['SHERPA_NUM_THREADS'] = '-3'",
    "assert fn() == default_t",
    "os.environ['SHERPA_NUM_THREADS'] = 'abc'",
    "assert fn() == default_t",
    "print('OK', default_t)",
  ].join("\n");

  const out = execFileSync("python3", ["-c", pyCode], { encoding: "utf8" });
  assert.match(out, /OK \d+/);
});
