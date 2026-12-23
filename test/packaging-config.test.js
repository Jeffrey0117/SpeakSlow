const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { builtinModules } = require("node:module");
const { spawnSync } = require("node:child_process");

// 安裝檔的打包設定：塞了什麼、漏了什麼，打出來才發現就太晚了（一次打包十幾分鐘）。
// 這裡不跑打包，只檢查設定檔與守門腳本。

const root = path.join(__dirname, "..");
const pkg = require("../package.json");
const full = pkg.build;
const lite = require("../electron-builder.lite.json");
const checks = require("../scripts/packaging-checks.cjs");
const { ASR_MODEL_CONFIG, STREAMING_MODEL_CONFIG } = require("../src/helpers/sherpaModelFiles");

const RENDERER_ONLY = ["lucide-react", "next-themes", "react", "react-dom", "sonner"];

function mainProcessFiles() {
  const out = [path.join(root, "main.js"), path.join(root, "preload.js")];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(c?js)$/.test(entry.name)) out.push(file);
    }
  };
  walk(path.join(root, "src", "helpers"));
  return out;
}

function packageName(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

test("主行程 require 的套件都在 dependencies（devDependencies 不會進安裝檔）", () => {
  const builtin = new Set([...builtinModules, "electron"]);
  const missing = [];
  for (const file of mainProcessFiles()) {
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(/require\(\s*["']([^"'.][^"']*)["']\s*\)/g)) {
      const specifier = match[1];
      if (specifier.startsWith("node:") || builtin.has(packageName(specifier))) continue;
      if (!pkg.dependencies[packageName(specifier)]) {
        missing.push(`${path.relative(root, file)} → ${specifier}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("只給畫面用的套件（Vite 已打進 src/dist）不放在 dependencies", () => {
  const stillPacked = RENDERER_ONLY.filter((name) => pkg.dependencies[name]);
  assert.deepEqual(stillPacked, []);
  for (const name of RENDERER_ONLY) {
    assert.ok(pkg.devDependencies[name], `${name} 要留在 devDependencies，build:renderer 才裝得到`);
  }
});

test("完整版與輕量版的打包內容一致，只差模型、更新來源與檔名", () => {
  for (const key of ["files", "asarUnpack", "beforePack", "npmRebuild"]) {
    assert.deepEqual(lite[key], full[key], `electron-builder.lite.json 的 ${key} 與 package.json 不同`);
  }
  assert.deepEqual(lite.win, full.win);
  assert.deepEqual(
    { ...lite.nsis, artifactName: null },
    { ...full.nsis, artifactName: null }
  );
});

test("安裝檔不收行銷圖、原始碼地圖、沒在用的原始碼", () => {
  const files = full.files;
  assert.ok(!files.includes("assets/**/*"), "assets 只收執行時用到的圖示");
  assert.ok(files.includes("assets/icon.ico") && files.includes("assets/icon.png"));
  assert.ok(!files.includes("src/utils/**/*"), "src/utils 只有畫面在用，已經在 src/dist 裡");
  assert.ok(files.some((entry) => entry.startsWith("!") && entry.includes(".map")), "要排除 *.map");
  // Chromium 的語系檔原本 55 個（約 49 MB）；介面只有這三種語言。只設在 win：mac 的語系資料夾命名不同，沒在這台驗過。
  assert.deepEqual(full.win.electronLanguages, ["en-US", "zh-CN", "zh-TW"]);
  assert.equal(full.beforePack, "./scripts/packaging-checks.cjs");
});

test("平台區塊不自己設 files：electron-builder 會拿它取代上層的 files，不是合併", () => {
  // 2026-12-23 實際發生：win.files 只放了兩條排除規則，主程式那一輪就只剩這兩條，
  // electron-builder 於是自動補上「**/*」，整個專案資料夾（web/、website/、行銷圖）進了 app.asar，
  // 55 MB 變 1.5 GB。要排除的東西一律寫在上層的 files。
  for (const config of [full, lite]) {
    for (const platform of ["win", "mac", "linux"]) {
      assert.equal(config[platform].files, undefined, `${platform}.files 會蓋掉上層的 files`);
    }
    assert.ok(config.files.some((entry) => !entry.startsWith("!")), "files 至少要有一條收進來的規則");
  }
});

test("排除規則沒有把執行時要載入的原生模組排掉", () => {
  const excludes = full.files.filter((entry) => entry.startsWith("!"));
  const mustStay = [
    "node_modules/better-sqlite3/prebuilds/win32-x64.node",
    "node_modules/better-sqlite3/lib/index.js",
    "node_modules/uiohook-napi/prebuilds/win32-x64/uiohook-napi.node",
    "node_modules/opencc-js/dist/umd/full.js",
    "node_modules/opencc-js/dist/umd/package.json",
    "node_modules/js-yaml/index.js",
  ];
  for (const file of mustStay) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} 不在 node_modules，這條檢查的前提不成立`);
    const hit = excludes.find((pattern) => path.matchesGlob(file, pattern.slice(1)));
    assert.equal(hit, undefined, `${file} 被 ${hit} 排掉了`);
  }
});

test("每個模型資料夾的 filter 都收齊執行時要讀的檔", () => {
  const byFolder = new Map(
    full.extraResources
      .filter((entry) => entry.from.startsWith("poc-sherpa/"))
      .map((entry) => [entry.from.slice("poc-sherpa/".length), entry])
  );
  for (const [folder, required] of Object.entries(checks.REQUIRED_MODEL_FILES)) {
    const entry = byFolder.get(folder);
    assert.ok(entry, `extraResources 少了 ${folder}`);
    if (folder.endsWith(".onnx")) continue; // 單檔，不用 filter
    assert.ok(Array.isArray(entry.filter), `${folder} 沒有 filter，整個資料夾（測試音檔、腳本、用不到的量化版）都會進安裝檔`);
    for (const file of Object.keys(required)) {
      assert.ok(entry.filter.includes(file), `${folder} 的 filter 少了 ${file}`);
    }
  }
  assert.ok(lite.extraResources.every((entry) => !entry.from.startsWith("poc-sherpa/")), "輕量版不含模型");
});

test("畫面端檢查的模型檔都在守門清單裡", () => {
  for (const config of [ASR_MODEL_CONFIG, STREAMING_MODEL_CONFIG]) {
    const listed = Object.keys(checks.REQUIRED_MODEL_FILES[config.name] || {});
    for (const file of config.required_files) {
      assert.ok(listed.includes(file), `${config.name}/${file} 不在 REQUIRED_MODEL_FILES`);
    }
  }
});

test("會跑 electron-builder 的指令都帶 --publish never，本機打包不會上傳", () => {
  const offenders = Object.entries(pkg.scripts)
    .filter(([, command]) => /(^|\s|&&\s*)electron-builder(\s|$)/.test(command))
    .filter(([, command]) => !command.includes("--publish never"))
    .map(([name]) => name);
  assert.deepEqual(offenders, []);
});

// ---- 守門腳本：缺東西時要擋下來，不是打出一個壞的安裝檔 ----

const fakeProjects = [];
test.after(() => {
  for (const dir of fakeProjects) fs.rmSync(dir, { recursive: true, force: true });
});

function fakeProject({ models = true, backend = true, renderer = true, staleBackend = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "speakslow-pack-"));
  fakeProjects.push(dir);
  const write = (relative, bytes = 1) => {
    const file = path.join(dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.alloc(bytes));
    return file;
  };
  for (const source of checks.BACKEND_SOURCES) write(source);
  if (renderer) for (const page of checks.RENDERER_PAGES) write(path.join("src", "dist", page));
  if (backend) {
    const exe = write(checks.backendExePath("win32"));
    const when = new Date(Date.now() + (staleBackend ? -60_000 : 60_000));
    fs.utimesSync(exe, when, when);
  }
  if (models) {
    for (const [folder, files] of Object.entries(checks.REQUIRED_MODEL_FILES)) {
      // 一律只寫 1 byte：真的模型有幾百 MB，測試只需要分辨「在不在」與「夠不夠大」
      for (const file of Object.keys(files)) write(path.join("poc-sherpa", folder, file));
    }
  }
  return dir;
}

// 真的模型有幾百 MB；測試把門檻全部降到 1 byte 就夠分辨「在不在」。
const tiny = Object.fromEntries(
  Object.entries(checks.REQUIRED_MODEL_FILES).map(([folder, files]) => [
    folder,
    Object.fromEntries(Object.keys(files).map((file) => [file, 1])),
  ])
);

test("東西都齊：守門腳本不擋", () => {
  const dir = fakeProject();
  assert.deepEqual(checks.findProblems({ projectDir: dir, platform: "win32", config: full, required: tiny }), []);
});

test("少了後端 exe、畫面或模型：各自擋下來並說缺什麼", () => {
  const cases = [
    [{ backend: false }, /sherpa_server\.exe/],
    [{ renderer: false }, /src[\\/]dist[\\/]index\.html/],
    [{ models: false }, /model\.int8\.onnx/],
    [{ staleBackend: true }, /比 .*\.py 舊/],
  ];
  for (const [options, expected] of cases) {
    const dir = fakeProject(options);
    const problems = checks.findProblems({ projectDir: dir, platform: "win32", config: full, required: tiny });
    assert.ok(problems.some((line) => expected.test(line)), `${JSON.stringify(options)} → ${problems.join(" | ")}`);
  }
});

test("模型檔在但只有幾 byte（下載到一半）：照真的門檻會擋", () => {
  const dir = fakeProject();
  const problems = checks.findProblems({ projectDir: dir, platform: "win32", config: full });
  assert.ok(problems.some((line) => /太小/.test(line)), problems.join(" | "));
});

test("輕量版不檢查模型，但還是要有後端與畫面", () => {
  const dir = fakeProject({ models: false });
  assert.deepEqual(checks.findProblems({ projectDir: dir, platform: "win32", config: lite, required: tiny }), []);
  const broken = fakeProject({ models: false, backend: false });
  assert.notDeepEqual(checks.findProblems({ projectDir: broken, platform: "win32", config: lite, required: tiny }), []);
});

test("beforePack 掛鉤：有問題就丟錯，讓 electron-builder 停下來", async () => {
  const dir = fakeProject({ backend: false });
  const context = { electronPlatformName: "win32", packager: { projectDir: dir, config: lite } };
  await assert.rejects(() => checks.default(context), /sherpa_server\.exe/);
});

// ---- 下載腳本：只看「代表檔在不在」會把缺檔的模型當成已下載 ----

function findPython() {
  for (const [cmd, args] of [["py", ["-3"]], ["python", []], ["python3", []]]) {
    const probe = spawnSync(cmd, [...args, "-c", "import sys"], { windowsHide: true });
    if (probe.status === 0) return { cmd, args };
  }
  return null;
}
const python = findPython();

test("下載腳本：模型少了任何一個必要檔就不算已下載", { skip: python ? false : "找不到 Python" }, () => {
  const script = [
    "import json, os, sys, tempfile",
    "sys.path.insert(0, sys.argv[1])",
    "import download_all_models as d",
    "out = {}",
    "for name, url, folder, files in d.MODELS:",
    "    tmp = tempfile.mkdtemp()",
    "    for f in files: open(os.path.join(tmp, f), 'w').close()",
    "    complete = d.has_all_files(tmp, files)",
    "    os.remove(os.path.join(tmp, files[-1]))",
    "    out[folder] = [list(files), complete, d.has_all_files(tmp, files)]",
    "    for f in os.listdir(tmp): os.remove(os.path.join(tmp, f))",
    "    os.rmdir(tmp)",
    "print(json.dumps(out))",
  ].join("\n");
  const run = spawnSync(python.cmd, [...python.args, "-X", "utf8", "-c", script, root], {
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  for (const [folder, [files, whenComplete, whenOneMissing]] of Object.entries(result)) {
    assert.equal(whenComplete, true, folder);
    assert.equal(whenOneMissing, false, `${folder} 少了一個檔還被當成已下載`);
    // 下載腳本認定的必要檔，要跟打包守門的清單一樣
    assert.deepEqual([...files].sort(), Object.keys(checks.REQUIRED_MODEL_FILES[folder]).sort(), folder);
  }
});
