// 打包前確認要包進完整安裝檔的模型都在、而且大小像樣；缺了就下載，下載完再檢查一次。
// 清單在 scripts/packaging-checks.cjs（electron-builder 的 beforePack 掛鉤也用同一份）。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import checks from "./packaging-checks.cjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

if (checks.modelProblems(root).length === 0) {
  console.log("[prepare:models] models are ready");
  process.exit(0);
}

const pythonCandidates = process.platform === "win32"
  ? [path.join(root, ".venv", "Scripts", "python.exe"), "python"]
  : [path.join(root, ".venv", "bin", "python3"), path.join(root, ".venv", "bin", "python"), "python3"];
const python = pythonCandidates.find((candidate) => candidate === "python" || candidate === "python3" || existsSync(candidate));

console.log(`[prepare:models] models are incomplete; downloading with ${python}\n  - ${checks.modelProblems(root).join("\n  - ")}`);
const result = spawnSync(python, [path.join(root, "download_all_models.py")], {
  cwd: root,
  stdio: "inherit",
  // 輸出被導到檔案或管線時，Windows 的 Python 會用 cp950 / cp1252 編碼，
  // 下載腳本印的 ✅ ❌ 編不出來就整支當掉（CI 是在 workflow 裡設同一個變數）。
  env: { ...process.env, PYTHONUTF8: "1" },
});

if (result.error) {
  throw new Error(`Model preparation failed to start: ${result.error.message}`);
}
const remaining = checks.modelProblems(root);
if (result.status !== 0 || remaining.length > 0) {
  throw new Error(
    `Model preparation failed (exit code ${result.status}):\n  - ${remaining.join("\n  - ") || "downloader reported a failure"}` +
      "\nA file that exists but is too small was cut off mid-download: delete that model folder under poc-sherpa/ and run this again."
  );
}

console.log("[prepare:models] models are ready");
