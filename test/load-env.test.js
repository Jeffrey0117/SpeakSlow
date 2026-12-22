// .env 的載入：值要進得來、不能蓋掉已有的環境變數、而且不能往終端機印任何東西
// （dotenv 17 起預設每次啟動都印一行，沒有 .env 也印）。
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const helper = path.join(__dirname, "..", "src", "helpers", "loadEnv.js");
const script = `require(${JSON.stringify(helper)}).loadEnv(); process.stdout.write(String(process.env.SS_LOADENV_PROBE));`;

function runIn(dir, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  if (!("SS_LOADENV_PROBE" in extraEnv)) delete env.SS_LOADENV_PROBE;
  return spawnSync(process.execPath, ["-e", script], { cwd: dir, env, encoding: "utf8" });
}

function tempDir(withEnvFile) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-loadenv-"));
  if (withEnvFile) fs.writeFileSync(path.join(dir, ".env"), "SS_LOADENV_PROBE=from-file\n");
  return dir;
}

test("loadEnv: .env 的值進到 process.env，而且什麼都不印", (t) => {
  const dir = tempDir(true);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = runIn(dir);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "from-file");
  assert.equal(r.stderr, "");
});

test("loadEnv: 沒有 .env 時不出錯、也不印", (t) => {
  const dir = tempDir(false);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = runIn(dir);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "undefined");
  assert.equal(r.stderr, "");
});

test("loadEnv: 已經設好的環境變數不會被 .env 蓋掉", (t) => {
  const dir = tempDir(true);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = runIn(dir, { SS_LOADENV_PROBE: "from-shell" });
  assert.equal(r.stdout, "from-shell");
  assert.equal(r.stderr, "");
});
