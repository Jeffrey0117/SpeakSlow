const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const React = require("react");

const { loadJsx, renderHtml } = require("./helpers/renderJsx");

// 主面板的小元件（原本全擠在 App.jsx 開頭）畫出來的 HTML 要跟存檔一樣。
// 存檔是搬出 App.jsx 之前、從 App.jsx 裡的原版畫出來的。
// 畫面真的要改時：UPDATE_GOLDEN=1 npm test 重新存檔，並確認 diff 只有你要改的地方。

const GOLDEN = path.join(__dirname, "fixtures", "panel-render.json");
const t = (key) => `[${key}]`;
const child = React.createElement("span", null, "按鈕");

// 每一列：存檔裡的名字、元件在哪個檔、匯出名稱、props
const CASES = [
  ["SoundWaveIcon 靜止", "src/components/panel/indicators.jsx", "SoundWaveIcon", { size: 20, isActive: false }],
  ["SoundWaveIcon 動", "src/components/panel/indicators.jsx", "SoundWaveIcon", { size: 20, isActive: true }],
  ["SoundWaveIcon 預設", "src/components/panel/indicators.jsx", "SoundWaveIcon", {}],
  ["LoadingIndicator", "src/components/panel/indicators.jsx", "LoadingIndicator", { size: 20 }],
  ["VoiceWaveIndicator 聽", "src/components/panel/indicators.jsx", "VoiceWaveIndicator", { isListening: true }],
  ["VoiceWaveIndicator 停", "src/components/panel/indicators.jsx", "VoiceWaveIndicator", { isListening: false }],
  ["ProcessingProgressBar", "src/components/panel/indicators.jsx", "ProcessingProgressBar", {}],
  ["Tooltip 上", "src/components/ui/Tooltip.jsx", "Tooltip", { content: "說明", children: child }],
  ["Tooltip 下", "src/components/ui/Tooltip.jsx", "Tooltip", { content: "說明", position: "bottom", children: child }],
  ["TextDisplay 原文", "src/components/panel/TextDisplay.jsx", "TextDisplay", { originalText: "今天天氣很好", processedText: "", t }],
  ["TextDisplay 優化後", "src/components/panel/TextDisplay.jsx", "TextDisplay", { originalText: "今天天氣很好", processedText: "今天天氣很好。", t }],
  ["TextDisplay 空", "src/components/panel/TextDisplay.jsx", "TextDisplay", { originalText: "", processedText: "", t }],
  ["IdlePlaceholder", "src/components/panel/IdlePlaceholder.jsx", "IdlePlaceholder", {}],
];

const modules = new Map();
const load = (file) => {
  if (!modules.has(file)) modules.set(file, loadJsx(file));
  return modules.get(file);
};

test("主面板小元件畫出來的 HTML 與存檔相同", async () => {
  const rendered = {};
  for (const [name, file, exportName, props] of CASES) {
    const mod = await load(file);
    assert.ok(mod[exportName], `${file} 沒有匯出 ${exportName}`);
    rendered[name] = renderHtml(mod[exportName], props);
  }

  if (process.env.UPDATE_GOLDEN) {
    fs.writeFileSync(GOLDEN, JSON.stringify(rendered, null, 2) + "\n");
    return;
  }
  const golden = JSON.parse(fs.readFileSync(GOLDEN, "utf8"));
  assert.deepEqual(rendered, golden);
});

test("shuffleArray：不改原陣列、元素一個不少，順序由 Math.random 決定", async () => {
  const { shuffleArray } = await load("src/hooks/useFunMessages.js");
  const input = ["a", "b", "c", "d"];
  const realRandom = Math.random;
  const rolls = [0.9, 0.1, 0.5];
  Math.random = () => rolls.shift();
  try {
    const out = shuffleArray(input);
    assert.deepEqual(input, ["a", "b", "c", "d"]);
    assert.deepEqual(out, ["c", "b", "a", "d"]);
  } finally {
    Math.random = realRandom;
  }
});

test("App.jsx 仍然用得到這些元件（從新檔 import，不是自己再寫一份）", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "App.jsx"), "utf8");
  for (const name of ["SoundWaveIcon", "LoadingIndicator", "VoiceWaveIndicator", "ProcessingProgressBar", "Tooltip", "TextDisplay", "IdlePlaceholder", "useFunMessages", "useRandomMessage"]) {
    assert.match(app, new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from`), `App.jsx 沒有 import ${name}`);
    assert.doesNotMatch(app, new RegExp(`(const|function) ${name}\\b`), `App.jsx 裡還留著一份 ${name}`);
  }
});
