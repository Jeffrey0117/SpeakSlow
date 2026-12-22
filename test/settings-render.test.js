const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const { loadJsx, renderHtml } = require("./helpers/renderJsx");

// 設定頁畫出來的 HTML 要跟存檔一模一樣。
// 這是為了能放心拆 settings.jsx（兩千行、十幾個長得一樣的開關）：
// 拆之前先把畫面存下來，拆之後一個字都不能差。
// 畫面真的要改時：UPDATE_GOLDEN=1 npm test 重新存檔，並在 diff 裡確認改到的只有你要改的地方。

const GOLDEN_DIR = path.join(__dirname, "fixtures", "settings-render");
const SETTINGS = "src/settings.jsx";

// 靜態畫一次不會跑 useEffect，所以「載入中」要先關掉，並指定一開始停在哪個分頁
const base = (tab) => [
  { file: SETTINGS, from: "const [loading, setLoading] = useState(true);", to: "const [loading, setLoading] = useState(false);" },
  { file: SETTINGS, from: "useState('general');", to: `useState('${tab}');` },
];
// 把設定的預設值整批反過來，讓每個開關的「開」與「關」兩種樣子都被畫到
const flipDefaults = {
  file: SETTINGS,
  from: "const [settings, setSettings] = useState({",
  to: "const [settings, setSettings] = __useFlipped({",
};
const flipHelper = {
  file: SETTINGS,
  from: "const SettingsPage = () => {",
  to:
    "const __useFlipped = (value) => useState(Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v === 'boolean' ? !v : v])));\n" +
    "const SettingsPage = () => {",
};
const asWindows = {
  file: SETTINGS,
  from: 'const IS_WINDOWS = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);',
  to: "const IS_WINDOWS = true;",
};

const CASES = [
  { name: "general", patches: [...base("general"), asWindows] },
  { name: "general-flipped", patches: [...base("general"), asWindows, flipHelper, flipDefaults] },
  { name: "ai", patches: base("ai") },
  { name: "ai-flipped", patches: [...base("ai"), flipHelper, flipDefaults] },
  { name: "permissions", patches: base("permissions") },
  { name: "about", patches: base("about") },
];

// 一個標籤一行（diff 才看得懂）；class 裡的順序對畫面沒有影響，排序後再比
function normalize(html) {
  const sorted = html.replace(/class="([^"]*)"/g, (_, value) =>
    `class="${value.split(/\s+/).filter(Boolean).sort().join(" ")}"`
  );
  return sorted.replace(/></g, ">\n<") + "\n";
}

for (const { name, patches } of CASES) {
  test(`設定頁「${name}」畫出來的 HTML 與存檔相同`, async () => {
    const { SettingsPage } = await loadJsx(SETTINGS, { patches });
    const html = normalize(renderHtml(SettingsPage));
    const goldenPath = path.join(GOLDEN_DIR, `${name}.html`);

    if (process.env.UPDATE_GOLDEN) {
      fs.mkdirSync(GOLDEN_DIR, { recursive: true });
      fs.writeFileSync(goldenPath, html);
      return;
    }
    assert.ok(fs.existsSync(goldenPath), `沒有存檔：${goldenPath}（UPDATE_GOLDEN=1 npm test 產生）`);
    const golden = fs.readFileSync(goldenPath, "utf8").replace(/\r\n/g, "\n");
    assert.equal(html, golden);
  });
}

test("存檔真的畫到了開關：一般分頁至少 15 個，而且開、關兩種都有", () => {
  const read = (name) => fs.readFileSync(path.join(GOLDEN_DIR, `${name}.html`), "utf8");
  const general = read("general");
  const flipped = read("general-flipped");
  const count = (html, re) => (html.match(re) || []).length;

  assert.ok(count(general, /role="switch"/g) >= 15, `只畫到 ${count(general, /role="switch"/g)} 個開關`);
  assert.ok(count(general, /aria-checked="true"/g) > 0);
  assert.ok(count(general, /aria-checked="false"/g) > 0);
  assert.notEqual(
    count(general, /aria-checked="true"/g),
    count(flipped, /aria-checked="true"/g),
    "反過來的那份應該有不同數量的開關是開的"
  );
});
