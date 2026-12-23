// 打包前的守門：electron-builder 遇到不存在的 extraResources 來源只印一行警告就繼續，
// 於是「沒有後端」「沒有模型」的安裝檔照樣打得出來，裝起來才發現不能用。
// 這裡在開始打包前把該有的東西檢查一遍，缺了就停。
// 用在兩個地方：electron-builder 的 beforePack 掛鉤，以及 scripts/prepare-models.mjs。
const fs = require("node:fs");
const path = require("node:path");

const MB = 1024 * 1024;

// 執行時真的會打開的模型檔，與「小於這個大小就一定是壞的」門檻（實際大小的八成左右）。
// 檔名與 sherpa_server.py、src/helpers/sherpaModelFiles.js、package.json 的 extraResources filter 是同一份清單。
const REQUIRED_MODEL_FILES = {
  "sherpa-onnx-paraformer-zh-2023-09-14": {
    "model.int8.onnx": 190 * MB,
    "tokens.txt": 1024,
  },
  "sherpa-onnx-paraformer-zh-small-2024-03-09": {
    "model.int8.onnx": 60 * MB,
    "tokens.txt": 1024,
  },
  "sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12": {
    "model.onnx": 220 * MB,
  },
  "sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20": {
    "encoder-epoch-99-avg-1.onnx": 250 * MB,
    "decoder-epoch-99-avg-1.onnx": 10 * MB,
    "joiner-epoch-99-avg-1.onnx": 10 * MB,
    "tokens.txt": 1024,
    "bpe.vocab": 1024,
  },
  // 單一檔案，不是資料夾：鍵是空字串
  "silero_vad.onnx": { "": 500 * 1024 },
};

const BACKEND_SOURCES = ["sherpa_server.py", "text_processing.py", "power_qos.py"];
const RENDERER_PAGES = ["index.html", "history.html", "settings.html"];

function backendExePath(platform) {
  const name = platform === "win32" ? "sherpa_server.exe" : "sherpa_server";
  return path.join("build_pyi", "dist", "sherpa_server", name);
}

function sizeOf(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return -1;
  }
}

function modelProblems(projectDir, required = REQUIRED_MODEL_FILES) {
  const problems = [];
  for (const [folder, files] of Object.entries(required)) {
    for (const [name, minBytes] of Object.entries(files)) {
      const relative = path.join("poc-sherpa", folder, name);
      const size = sizeOf(path.join(projectDir, relative));
      if (size < 0) problems.push(`缺模型檔：${relative}`);
      else if (size < minBytes) problems.push(`模型檔太小（${size} bytes，至少要 ${minBytes}）：${relative}`);
    }
  }
  return problems;
}

function backendProblems(projectDir, platform) {
  const exe = backendExePath(platform);
  const exeFile = path.join(projectDir, exe);
  if (sizeOf(exeFile) < 0) return [`缺後端：${exe}（先跑 npm run build:backend）`];
  const builtAt = fs.statSync(exeFile).mtimeMs;
  return BACKEND_SOURCES.filter((source) => {
    const file = path.join(projectDir, source);
    return sizeOf(file) >= 0 && fs.statSync(file).mtimeMs > builtAt;
  }).map((source) => `後端 ${exe} 比 ${source} 舊（重跑 npm run build:backend）`);
}

function rendererProblems(projectDir) {
  return RENDERER_PAGES.map((page) => path.join("src", "dist", page))
    .filter((relative) => sizeOf(path.join(projectDir, relative)) < 0)
    .map((relative) => `缺畫面：${relative}（先跑 npm run build:renderer）`);
}

function shipsModels(config) {
  return (config.extraResources || []).some(
    (entry) => typeof entry.from === "string" && entry.from.startsWith("poc-sherpa/")
  );
}

function findProblems({ projectDir, platform, config, required }) {
  return [
    ...backendProblems(projectDir, platform),
    ...rendererProblems(projectDir),
    ...(shipsModels(config) ? modelProblems(projectDir, required) : []),
  ];
}

// electron-builder 的 beforePack 掛鉤
async function beforePack(context) {
  const problems = findProblems({
    projectDir: context.packager.projectDir,
    platform: context.electronPlatformName,
    config: context.packager.config,
  });
  if (problems.length > 0) {
    throw new Error(`打包前檢查沒過，這樣打出來的安裝檔不能用：\n  - ${problems.join("\n  - ")}`);
  }
}

module.exports = beforePack;
module.exports.default = beforePack;
Object.assign(module.exports, {
  REQUIRED_MODEL_FILES,
  BACKEND_SOURCES,
  RENDERER_PAGES,
  backendExePath,
  modelProblems,
  findProblems,
});
