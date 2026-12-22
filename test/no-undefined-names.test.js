const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");

const { ESLint } = require("eslint");
const globals = require("globals");

// 搬程式最容易出的錯：搬過去的那段用到一個沒跟著搬、也沒 import 的名稱。
// 這種錯在按鈕的 onClick 裡要等使用者按下去才爆，所以用 ESLint 的 no-undef 整個掃一遍。
// （專案沒有 eslint 設定檔，npm run lint 跑不起來；這裡只開這一條規則，設定寫在測試裡。）

const root = path.join(__dirname, "..");

// 已知、還沒修的：macOS / Linux 貼上成功後要不要還原剪貼簿，讀的是另一個方法裡的區域變數。
// 修它會改變行為，另案處理；修好後把這兩行刪掉。
const KNOWN = new Set([
  "src/helpers/clipboard.js 'keepDictation' is not defined.",
]);

test("主程序與畫面的程式沒有用到未定義的名稱", async () => {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: [
      { ignores: ["src/dist/**"] },
      {
        files: ["**/*.{js,jsx,mjs}"],
        languageOptions: {
          ecmaVersion: "latest",
          sourceType: "module",
          parserOptions: { ecmaFeatures: { jsx: true } },
          globals: { ...globals.browser, ...globals.node },
        },
        rules: { "no-undef": "error" },
      },
    ],
  });

  const results = await eslint.lintFiles(["src/**/*.{js,jsx,mjs}", "main.js", "preload.js"]);
  assert.ok(results.length > 50, `只掃到 ${results.length} 個檔，路徑可能寫錯了`);

  const problems = [];
  for (const result of results) {
    const file = path.relative(root, result.filePath).split(path.sep).join("/");
    for (const message of result.messages) {
      if (KNOWN.has(`${file} ${message.message}`)) continue;
      problems.push(`${file}:${message.line} ${message.message}`);
    }
  }
  assert.deepEqual(problems, []);
});
