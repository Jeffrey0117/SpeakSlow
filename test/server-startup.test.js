const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");

// 啟動辨識後端（_startSherpaServer）：把子程序換成假的，鎖住「第一行回應決定成敗、
// 之後的不再理會、沒回應就等到關閉／出錯／逾時」這套規則。
// 這個函式原本巢狀 9 層，這些測試是壓平它之前先補的。

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const tick = () => new Promise((resolve) => setImmediate(resolve));

// sherpaManager 在載入時就把 spawn 抓進區域變數，所以要先換掉再載入
function setup(t, { installed = true, serverPath = __filename } = {}) {
  const spawned = [];
  const realSpawn = childProcess.spawn;
  childProcess.spawn = (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stopRequests = 0;
    child.kill = () => (child.stopRequests += 1);
    spawned.push({ command, args, options, child });
    return child;
  };
  const file = require.resolve("../src/helpers/sherpaManager");
  delete require.cache[file];
  const SherpaManager = require(file);
  t.after(() => {
    childProcess.spawn = realSpawn;
    delete require.cache[file];
  });

  const manager = new SherpaManager(quiet);
  const sent = [];
  manager.checkSherpaInstallation = async () => ({ installed });
  manager.findPythonExecutable = async () => "python-for-test";
  manager.getSherpaServerPath = () => serverPath;
  manager.setupIsolatedEnvironment = () => {};
  manager.buildPythonEnvironment = () => ({ TEST_ENV: "1" });
  manager.getModelCachePath = () => "MODEL_DIR";
  manager._sendServerCommand = async (command) => {
    sent.push(command);
    return { success: true };
  };
  return { manager, spawned, sent };
}

// 呼叫 _startSherpaServer 並等它走到 spawn（前面有幾個 await）
async function start(manager, spawned) {
  const done = manager._startSherpaServer();
  for (let i = 0; i < 20 && spawned.length === 0; i++) await tick();
  assert.equal(spawned.length, 1, "應該啟動了一個子程序");
  return { done, child: spawned[0].child };
}

test("第一行回應成功：標記就緒、用對的參數啟動", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, spawned, sent } = setup(t);
  const { done, child } = await start(manager, spawned);

  const { command, args, options } = spawned[0];
  assert.equal(command, "python-for-test");
  assert.deepEqual(args, [__filename, "--model-dir", "MODEL_DIR"]);
  assert.deepEqual(options.stdio, ["pipe", "pipe", "pipe"]);
  assert.deepEqual(options.env, { TEST_ENV: "1" });
  assert.equal(manager.serverReady, false);

  child.stdout.emit("data", Buffer.from('{"success": true}\n'));
  await done;

  assert.equal(manager.serverReady, true);
  assert.equal(manager.modelsInitialized, true);
  assert.equal(manager.serverProcess, child);
  assert.deepEqual(sent, [], "沒有自訂符號就不用重送");
});

test("成功後把使用者自訂符號重送給後端", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, spawned, sent } = setup(t);
  manager.customEmojis = { 笑: "😄" };
  const { done, child } = await start(manager, spawned);

  child.stdout.emit("data", Buffer.from('{"success": true}\n'));
  await done;

  assert.deepEqual(sent, [{ action: "set_custom_emojis", emojis: { 笑: "😄" } }]);
});

test("第一行回應失敗：不標記就緒，但啟動流程照樣結束", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, spawned } = setup(t);
  const { done, child } = await start(manager, spawned);

  child.stdout.emit("data", Buffer.from('{"success": false, "error": "no model"}\n'));
  await done;

  assert.equal(manager.serverReady, false);
  assert.equal(manager.modelsInitialized, false);
});

test("不是 JSON 的輸出略過；只有第一個 JSON 回應算數", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, spawned, sent } = setup(t);
  manager.customEmojis = { a: "b" };
  const { done, child } = await start(manager, spawned);

  child.stdout.emit("data", Buffer.from("loading model...\n\n"));
  assert.equal(manager.serverReady, false);
  child.stdout.emit("data", Buffer.from('warming up\n{"success": true}\n{"success": false}\n'));
  await done;
  child.stdout.emit("data", Buffer.from('{"success": false}\n{"success": true}\n'));

  assert.equal(manager.serverReady, true, "之後的回應不會把狀態改回去");
  assert.equal(sent.length, 1, "自訂符號只重送一次");
});

test("還沒回應程序就關了／出錯：流程結束，狀態清掉", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const event of ["close", "error"]) {
    const { manager, spawned } = setup(t);
    const { done, child } = await start(manager, spawned);

    child.emit(event, event === "close" ? 1 : new Error("ENOENT"));
    await done;

    assert.equal(manager.serverProcess, null, event);
    assert.equal(manager.serverReady, false, event);
  }
});

test("就緒之後程序關掉：狀態清掉", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, spawned } = setup(t);
  const { done, child } = await start(manager, spawned);
  child.stdout.emit("data", Buffer.from('{"success": true}\n'));
  await done;

  child.emit("close", 0);

  assert.equal(manager.serverProcess, null);
  assert.equal(manager.serverReady, false);
  assert.equal(manager.modelsInitialized, false);
});

test("90 秒沒回應：要求子程序結束並收尾；89 秒時還在等", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, spawned } = setup(t);
  const { done, child } = await start(manager, spawned);
  let finished = false;
  done.then(() => (finished = true));

  t.mock.timers.tick(89999);
  await tick();
  assert.equal(finished, false);
  assert.equal(child.stopRequests, 0);

  t.mock.timers.tick(1);
  await done;
  assert.equal(child.stopRequests, 1);
});

test("已經回應過，90 秒到了不會動子程序", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, spawned } = setup(t);
  const { done, child } = await start(manager, spawned);
  child.stdout.emit("data", Buffer.from('{"success": true}\n'));
  await done;

  t.mock.timers.tick(90000);

  assert.equal(child.stopRequests, 0);
  assert.equal(manager.serverReady, true);
});

test("沒裝 sherpa-onnx 或找不到後端程式：不啟動任何程序", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const notInstalled = setup(t, { installed: false });
  assert.equal(await notInstalled.manager._startSherpaServer(), undefined);
  assert.equal(notInstalled.spawned.length, 0);

  const missing = setup(t, { serverPath: __filename + ".does-not-exist" });
  assert.equal(await missing.manager._startSherpaServer(), undefined);
  assert.equal(missing.spawned.length, 0);
});
