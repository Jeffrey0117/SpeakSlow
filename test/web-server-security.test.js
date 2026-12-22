// Web API（sherpa_web_server.py）的資安回歸測試。
// 規則是 Python 寫的，所以實際的測試在 test/py/test_web_server_security.py；
// 這裡把它帶進 `npm test`，Python 那邊紅這裡就紅。
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "py", "test_web_server_security.py");

function findPython() {
  for (const exe of process.platform === "win32" ? ["python", "py"] : ["python3", "python"]) {
    const probe = spawnSync(exe, ["--version"], { encoding: "utf8", windowsHide: true });
    if (probe.status === 0) return exe;
  }
  return null;
}

const python = findPython();
const hasFastApi =
  python !== null &&
  spawnSync(python, ["-c", "import fastapi, httpx"], { windowsHide: true }).status === 0;

function runSuite(className) {
  const run = spawnSync(python, ["-X", "utf8", SCRIPT, className], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
  });
  const output = `${run.stdout || ""}\n${run.stderr || ""}`;
  assert.strictEqual(run.status, 0, output);
  // 跑了 0 條或有被跳過的，都不算驗過。
  assert.match(output, /Ran [1-9]\d* tests?/, output);
  assert.doesNotMatch(output, /skipped=/, output);
}

test("web server security: rules (bind host, formats, origins, who may write)", { skip: python ? false : "找不到 Python" }, () => {
  runSuite("WebSecurityRulesTest");
});

// 端點測試要真的把 FastAPI app 跑起來；沒裝的機器明講跳過（pip install fastapi httpx），不假裝綠。
test("web server security: endpoints refuse traversal, oversize, strangers", { skip: hasFastApi ? false : "需要 Python 的 fastapi 與 httpx" }, () => {
  runSuite("WebServerSecurityTest");
});

// 對外時任何人都能叫它辨識：一個請求不能讓整台停擺，排隊、連線數、閒置、WAV 檔頭都要有上限。
test("web server security: one anonymous client cannot stall or exhaust the server", { skip: hasFastApi ? false : "需要 Python 的 fastapi 與 httpx" }, () => {
  runSuite("WebServerLoadTest");
});
