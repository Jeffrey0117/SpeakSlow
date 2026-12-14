const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
  BACKGROUND_SWITCHES,
  applyBackgroundSwitches,
} = require("../src/helpers/backgroundPerformance");

// 2026-12-15：聲聲慢常駐在系統匣時，從放開按鍵到貼上要 4.6 秒（原本 0.4 秒）。
// 兩個原因，各鎖一組測試：
//   1. Windows 對辨識程序做省電節流 → 解碼 2 秒（取消後 0.2 秒）
//   2. Chromium 把看不到的視窗降成閒置 → 辨識完到貼上多 2 秒

const root = path.join(__dirname, "..");

function findPython() {
  for (const [cmd, args] of [["py", ["-3"]], ["python", []], ["python3", []]]) {
    const probe = spawnSync(cmd, [...args, "-c", "print(1)"], { encoding: "utf8" });
    if (probe.status === 0) return { cmd, args };
  }
  return null;
}

test("視窗看不到時也不降速：三個開關都在 app ready 前加上", () => {
  const added = [];
  const fakeApp = { commandLine: { appendSwitch: (name) => added.push(name) } };

  applyBackgroundSwitches(fakeApp);

  assert.deepEqual(added, [
    "disable-renderer-backgrounding",
    "disable-background-timer-throttling",
    "disable-backgrounding-occluded-windows",
  ]);
  assert.equal(BACKGROUND_SWITCHES.length, 3);
});

test("main.js 在 whenReady 之前呼叫 applyBackgroundSwitches", () => {
  const main = fs.readFileSync(path.join(root, "main.js"), "utf8");
  const applyAt = main.indexOf("applyBackgroundSwitches(app)");
  const readyAt = main.indexOf("app.whenReady()");

  assert.ok(applyAt > 0, "main.js 沒有呼叫 applyBackgroundSwitches(app)");
  assert.ok(applyAt < readyAt, "要在 app.whenReady() 之前呼叫，之後才加沒有作用");
});

test("辨識程序啟動時就要求 Windows 不節流", () => {
  const server = fs.readFileSync(path.join(root, "sherpa_server.py"), "utf8");
  const callAt = server.indexOf("disable_power_throttling()");
  const serverAt = server.indexOf("server = SherpaServer(");

  assert.ok(server.includes("from power_qos import disable_power_throttling"), "sherpa_server.py 沒有 import power_qos");
  assert.ok(callAt > 0 && callAt < serverAt, "要在載入模型之前呼叫");
});

test("power_qos 真的把自己設成不節流（只在 Windows 驗）", (t) => {
  if (process.platform !== "win32") return t.skip("只有 Windows 有這個機制");
  const python = findPython();
  if (!python) return t.skip("這台沒有 Python");

  const run = spawnSync(python.cmd, [...python.args, path.join(root, "power_qos.py")], {
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);

  const report = JSON.parse(run.stdout.trim());
  assert.equal(report.applied, true);
  assert.equal(report.opted_out, true);
  // ControlMask 的 EXECUTION_SPEED 位元開著、StateMask 那一位關著
  assert.equal(report.after[0] & 1, 1);
  assert.equal(report.after[1] & 1, 0);
});
