const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SherpaManager = require("../src/helpers/sherpaManager");

// 模型檔的檢查、進度、下載：把這幾支搬出 sherpaManager.js 之前先鎖住它們現在的行為。
// 這裡不連網路、不跑 tar：httpsGet 與 downloadFile/extractTarBz2 都換成假的。

const quiet = { info() {}, warn() {}, error() {} };
const tmpDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `speakslow-${name}-`));

function managerAt(modelPath, options = {}) {
  const manager = new SherpaManager(quiet, options);
  manager.getModelCachePath = () => modelPath;
  manager._clearModelCache(); // 檢查結果有 2 秒的全域快取，每個測試從乾淨的開始
  return manager;
}

// 假的 https.get：依序回應 responses 裡的每一筆
function fakeHttps(responses, seen = []) {
  return (url, onResponse) => {
    seen.push(url);
    const spec = responses.shift();
    const request = new EventEmitter();
    request.destroy = () => {};
    setImmediate(() => {
      if (spec.networkError) return request.emit("error", spec.networkError);
      const response = new PassThrough();
      response.statusCode = spec.statusCode;
      response.headers = spec.headers || {};
      onResponse(response);
      for (const chunk of spec.chunks || []) response.write(chunk);
      response.end();
    });
    return request;
  };
}

test("checkModelFiles：模型資料夾不存在 → 回報缺 asr", async () => {
  const missing = path.join(tmpDir("check-none"), "nope");
  const manager = managerAt(missing);

  const result = await manager.checkModelFiles();

  assert.deepEqual(result, {
    success: true,
    models_downloaded: false,
    missing_models: ["asr"],
    details: { model_path: missing, exists: false },
  });
  assert.equal(manager.modelsDownloaded, false);
});

test("checkModelFiles：缺檔時列出缺哪些；齊了就回報已下載", async () => {
  const dir = tmpDir("check-partial");
  fs.writeFileSync(path.join(dir, "tokens.txt"), "t");
  const manager = managerAt(dir);

  const partial = await manager.checkModelFiles();
  assert.deepEqual(partial, {
    success: true,
    models_downloaded: false,
    missing_models: ["asr"],
    details: { model_path: dir, missing_files: ["model.int8.onnx"] },
  });

  fs.writeFileSync(path.join(dir, "model.int8.onnx"), "m");
  manager._clearModelCache();
  const full = await manager.checkModelFiles();
  assert.deepEqual(full, {
    success: true,
    models_downloaded: true,
    missing_models: [],
    details: { model_path: dir, missing_files: [] },
  });
  assert.equal(manager.modelsDownloaded, true);
});

test("checkModelFiles：2 秒內回同一份快取，清快取或伺服器就緒後才重查", async () => {
  const dir = tmpDir("check-cache");
  const manager = managerAt(dir);

  const first = await manager.checkModelFiles();
  fs.writeFileSync(path.join(dir, "tokens.txt"), "t");
  fs.writeFileSync(path.join(dir, "model.int8.onnx"), "m");

  assert.equal(await manager.checkModelFiles(), first, "快取期間回同一個物件");

  // 快取是整個程序共用的：另一個 manager 也會拿到同一份
  const other = new SherpaManager(quiet);
  other.getModelCachePath = () => dir;
  assert.equal(await other.checkModelFiles(), first);

  manager.serverReady = true; // 伺服器就緒後不走快取
  assert.equal((await manager.checkModelFiles()).models_downloaded, true);

  manager.serverReady = false;
  manager._clearModelCache();
  assert.equal((await manager.checkModelFiles()).models_downloaded, true);
});

test("checkModelFiles：查的過程出錯 → success:false，不往外丟", async () => {
  const manager = new SherpaManager(quiet);
  manager._clearModelCache();
  manager.getModelCachePath = () => {
    throw new Error("boom");
  };

  assert.deepEqual(await manager.checkModelFiles(), {
    success: false,
    error: "boom",
    models_downloaded: false,
    missing_models: ["asr"],
    details: {},
  });
});

test("getDownloadProgress：依模型檔大小換算進度", async () => {
  const dir = tmpDir("progress");
  const manager = managerAt(path.join(dir, "nope"));
  const total = 223 * 1024 * 1024;

  assert.deepEqual(await manager.getDownloadProgress(), {
    success: true,
    overall_progress: 0,
    models: { asr: { progress: 0, downloaded: 0, total } },
  });

  manager.getModelCachePath = () => dir;
  assert.deepEqual(await manager.getDownloadProgress(), {
    success: true,
    overall_progress: 0,
    models: { asr: { progress: 0, downloaded: 0, total } },
  });

  manager.modelConfig = { ...manager.modelConfig, expected_size: 1000 };
  fs.writeFileSync(path.join(dir, "model.int8.onnx"), Buffer.alloc(255));
  assert.deepEqual(await manager.getDownloadProgress(), {
    success: true,
    overall_progress: 25.5,
    models: { asr: { progress: 25.5, downloaded: 255, total: 1000 } },
  });

  fs.writeFileSync(path.join(dir, "model.int8.onnx"), Buffer.alloc(5000));
  assert.equal((await manager.getDownloadProgress()).overall_progress, 100);
});

test("downloadFile：寫到目的檔並回報進度", async () => {
  const dest = path.join(tmpDir("dl-ok"), "file.bin");
  const events = [];
  const manager = new SherpaManager(quiet, {
    httpsGet: fakeHttps([
      { statusCode: 200, headers: { "content-length": "8" }, chunks: [Buffer.from("abcd"), Buffer.from("efgh")] },
    ]),
  });

  await manager.downloadFile("https://example.test/a", dest, (e) => events.push(e));

  assert.equal(fs.readFileSync(dest, "utf8"), "abcdefgh");
  assert.deepEqual(events, [
    { stage: "downloading", model: "streaming", downloaded: 4, total: 8, progress: 50 },
    { stage: "downloading", model: "streaming", downloaded: 8, total: 8, progress: 100 },
  ]);
});

test("downloadFile：沒有 content-length 就不回報進度，但照樣下載", async () => {
  const dest = path.join(tmpDir("dl-nolen"), "file.bin");
  const events = [];
  const manager = new SherpaManager(quiet, {
    httpsGet: fakeHttps([{ statusCode: 200, chunks: [Buffer.from("xyz")] }]),
  });

  await manager.downloadFile("https://example.test/a", dest, (e) => events.push(e));

  assert.equal(fs.readFileSync(dest, "utf8"), "xyz");
  assert.deepEqual(events, []);
});

test("downloadFile：跟著轉址走", async () => {
  const dest = path.join(tmpDir("dl-redirect"), "file.bin");
  const seen = [];
  const manager = new SherpaManager(quiet, {
    httpsGet: fakeHttps(
      [
        { statusCode: 302, headers: { location: "https://example.test/real" } },
        { statusCode: 200, chunks: [Buffer.from("ok")] },
      ],
      seen
    ),
  });

  await manager.downloadFile("https://example.test/a", dest);

  assert.deepEqual(seen, ["https://example.test/a", "https://example.test/real"]);
  // 轉址前那個空檔要先關好、刪掉，才用同一個路徑寫第二次。
  // 沒等的話 Windows 上偶爾會 EPERM（整套測試一起跑時大約六次中一次）。
  assert.equal(fs.readFileSync(dest, "utf8"), "ok");
});

test("downloadFile：非 200 或網路錯誤都要丟出來", async () => {
  const dir = tmpDir("dl-fail");
  const notFound = new SherpaManager(quiet, { httpsGet: fakeHttps([{ statusCode: 404 }]) });
  await assert.rejects(
    () => notFound.downloadFile("https://example.test/a", path.join(dir, "a.bin")),
    /Download failed with HTTP 404/
  );

  const offline = new SherpaManager(quiet, {
    httpsGet: fakeHttps([{ networkError: new Error("ENOTFOUND") }]),
  });
  await assert.rejects(
    () => offline.downloadFile("https://example.test/a", path.join(dir, "b.bin")),
    /ENOTFOUND/
  );
});

// downloadModels 用的假下載：記下順序，並在「解壓」時把關鍵檔放進去
function fakeDownloads(manager, root, calls, { extract = true } = {}) {
  manager.getDownloadedModelsRoot = () => root;
  manager.getModelCachePath = () => path.join(root, "sherpa-onnx-paraformer-zh-2023-09-14");
  manager.downloadFile = async (url, dest, onProgress) => {
    calls.push(`download ${path.basename(url)}`);
    onProgress?.({ progress: 50 });
    fs.writeFileSync(dest, "archive");
  };
  manager.extractTarBz2 = async (tarPath, targetRoot) => {
    assert.equal(path.dirname(tarPath), targetRoot, "壓縮檔要跟解壓目標同一層");
    const spec = manager.getCoreModelSpecs().find((s) => s.folder && path.basename(tarPath).startsWith(`${s.folder}-`));
    calls.push(`extract ${spec.id}`);
    if (!extract) return;
    fs.mkdirSync(path.join(targetRoot, spec.folder), { recursive: true });
    fs.writeFileSync(path.join(targetRoot, spec.folder, spec.keyFile), "m");
    if (spec.id === "asr") fs.writeFileSync(path.join(targetRoot, spec.folder, "tokens.txt"), "t");
  };
}

test("downloadModels：模型已在就不下載", async () => {
  const dir = tmpDir("models-have");
  fs.writeFileSync(path.join(dir, "tokens.txt"), "t");
  fs.writeFileSync(path.join(dir, "model.int8.onnx"), "m");
  const manager = managerAt(dir);
  manager.downloadFile = async () => assert.fail("不該下載");

  assert.deepEqual(await manager.downloadModels(), { success: true, message: "模型已存在，無需下載" });
});

test("downloadModels：先抓必要的兩個並回報整體進度，其餘在背景補，壓縮檔用完就刪", async () => {
  const root = path.join(tmpDir("models-dl"), "poc-sherpa");
  const calls = [];
  const events = [];
  const manager = new SherpaManager(quiet);
  manager._clearModelCache();
  fakeDownloads(manager, root, calls);
  let optionalDone;
  const original = manager._downloadOptionalModels.bind(manager);
  manager._downloadOptionalModels = (specs, r) => (optionalDone = original(specs, r));

  const result = await manager.downloadModels((e) => events.push(e));

  assert.deepEqual(result, {
    success: true,
    model_path: path.join(root, "sherpa-onnx-paraformer-zh-2023-09-14"),
  });
  assert.deepEqual(
    events.map((e) => [e.model, e.stage, e.progress, e.overall_progress]),
    [
      ["asr", "downloading", 0, 0],
      ["asr", "downloading", 50, 25],
      ["asr", "extracting", 100, 50],
      ["asr", "verifying", 100, 50],
      ["vad", "downloading", 0, 50],
      ["vad", "downloading", 50, 75],
      ["vad", "verifying", 100, 100],
    ]
  );
  assert.equal(events[0].label, "離線辨識 Paraformer");

  await optionalDone;
  assert.deepEqual(calls, [
    "download sherpa-onnx-paraformer-zh-2023-09-14.tar.bz2",
    "extract asr",
    "download silero_vad.onnx",
    "download sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12.tar.bz2",
    "extract punct",
    "download sherpa-onnx-paraformer-zh-small-2024-03-09.tar.bz2",
    "extract asr-small",
  ]);
  assert.deepEqual(
    fs.readdirSync(root).filter((name) => name.endsWith(".tar.bz2")),
    [],
    "壓縮檔不該留在模型資料夾"
  );
  assert.ok(fs.existsSync(path.join(root, "silero_vad.onnx")));
});

test("downloadModels：解壓後缺關鍵檔 → 回報失敗，壓縮檔照樣刪掉", async () => {
  const root = path.join(tmpDir("models-bad"), "poc-sherpa");
  const calls = [];
  const manager = new SherpaManager(quiet);
  manager._clearModelCache();
  fakeDownloads(manager, root, calls, { extract: false });

  const result = await manager.downloadModels();

  assert.deepEqual(result, {
    success: false,
    error: "解壓後缺少關鍵檔案：sherpa-onnx-paraformer-zh-2023-09-14/model.int8.onnx",
  });
  assert.deepEqual(fs.readdirSync(root), []);
});

test("_downloadOptionalModels：已有的跳過，單一個失敗不影響下一個", async () => {
  const root = tmpDir("models-optional");
  const calls = [];
  const manager = new SherpaManager(quiet);
  fakeDownloads(manager, root, calls);
  const optional = manager.getCoreModelSpecs().filter((s) => !s.required);
  fs.mkdirSync(path.join(root, optional[1].folder));
  fs.writeFileSync(path.join(root, optional[1].folder, optional[1].keyFile), "m");
  manager.downloadFile = async () => {
    calls.push("download");
    throw new Error("offline");
  };

  await manager._downloadOptionalModels(optional, root);

  assert.deepEqual(calls, ["download"], "punct 試了一次失敗，asr-small 已存在所以沒碰");
});
