// 用 PyInstaller 打包 Python 後端為 onedir exe。
// 優先用專案內的 .venv python（裡面才有 PyInstaller + sherpa_onnx），
// 找不到才退回系統 `python`。這樣 `npm run dist:win` 不會再因為
// 裸 `python` 指到沒裝 PyInstaller 的直譯器而「靜默失敗打包出舊版」。
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, statSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const candidates = [
  path.join(root, ".venv", "Scripts", "python.exe"), // Windows venv
  path.join(root, ".venv", "bin", "python3"), // POSIX venv
  path.join(root, ".venv", "bin", "python"),
];
const py = candidates.find(existsSync) || "python";
console.log(`[build:backend] python: ${py}`);

// 先確認這支 python 真的有 PyInstaller，否則早點報清楚的錯
const check = spawnSync(py, ["-c", "import PyInstaller"], { cwd: root });
if (check.status !== 0) {
  console.error(
    `[build:backend] 這支 python 沒有 PyInstaller：${py}\n` +
      `請先安裝後端依賴： npm run prepare:python`
  );
  process.exit(1);
}

const args = [
  "-m", "PyInstaller", "--onedir", "--noconfirm", "--clean",
  // 有沒有 UPX 每台機器不同；明講不用，打出來的東西才一樣（UPX 壓過的 DLL 也常被防毒誤判）
  "--noupx",
  "--collect-all", "sherpa_onnx",
  "--collect-all", "opencc",
  "--collect-all", "edge_tts",
  "--collect-all", "aiohttp",
  "--collect-all", "certifi",
  "--hidden-import", "edge_tts",
  "--distpath", "build_pyi/dist",
  "--workpath", "build_pyi/work",
  "--specpath", "build_pyi",
  "sherpa_server.py",
];
const r = spawnSync(py, args, { stdio: "inherit", cwd: root });
if (r.status !== 0) process.exit(r.status ?? 1);

// --collect-all 會把套件裡「編譯別的程式才用得到」的東西一起收進來：
// OpenCC 的靜態庫、標頭檔、命令列工具，sherpa-onnx 的 .lib 與標頭檔。執行時都不會載入。
const internal = path.join(root, "build_pyi", "dist", "sherpa_server", "_internal");
const dirSize = (dir) =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + statSync(path.join(entry.parentPath, entry.name)).size, 0);
const prune = [
  path.join("opencc", "clib", "lib"),
  path.join("opencc", "clib", "bin"),
  path.join("opencc", "clib", "include"),
  path.join("sherpa_onnx", "include"),
];
let freed = 0;
for (const relative of prune) {
  const target = path.join(internal, relative);
  if (!existsSync(target)) continue;
  freed += dirSize(target);
  rmSync(target, { recursive: true, force: true });
}
const sherpaLib = path.join(internal, "sherpa_onnx", "lib");
if (existsSync(sherpaLib)) {
  for (const name of readdirSync(sherpaLib).filter((file) => file.endsWith(".lib"))) {
    freed += statSync(path.join(sherpaLib, name)).size;
    rmSync(path.join(sherpaLib, name));
  }
}
console.log(`[build:backend] pruned build-only files: ${(freed / 1024 / 1024).toFixed(1)} MB`);
