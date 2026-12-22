const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");

// 2026-12-23 體驗快健檢：品牌字型原本整套 22 MB 打包進去，只為了畫「聲聲慢」三個字。
// 現在只帶用得到的字（39 KB）。代價是：品牌名改了字，就要重跑 scripts/subset-brand-font.py，
// 不然新字會悄悄掉回系統字型。這個測試負責在那時候變紅。

function brandStrings() {
  const dir = path.join(root, "src", "i18n");
  const found = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".js"))) {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    for (const key of ["appName", "brandSub"]) {
      for (const m of text.matchAll(new RegExp(`\\b${key}:\\s*'([^']*)'`, "g"))) {
        found.push({ file, key, value: m[1] });
      }
    }
  }
  return found;
}

test("品牌名用到的每個字都在裁過的字型裡", () => {
  const chars = fs.readFileSync(path.join(root, "src", "fonts", "brand-title.chars.txt"), "utf8");
  const strings = brandStrings();
  assert.ok(strings.length >= 6, `應該找到三種語言的 appName 與 brandSub，實際 ${strings.length}`);
  for (const { file, key, value } of strings) {
    for (const ch of value) {
      assert.ok(chars.includes(ch), `${file} 的 ${key}「${value}」有字型裡沒有的字「${ch}」：重跑 scripts/subset-brand-font.py`);
    }
  }
});

test("畫面載的是裁過的字型，不是 22 MB 的原檔", () => {
  for (const file of ["index.css", "index.html"]) {
    const text = fs.readFileSync(path.join(root, "src", file), "utf8");
    assert.match(text, /fonts\/brand-title\.woff2/, file);
    assert.doesNotMatch(text, /GenWanMin2TC/, file);
  }
  const size = fs.statSync(path.join(root, "src", "fonts", "brand-title.woff2")).size;
  assert.ok(size < 200 * 1024, `裁過的字型應該很小，實際 ${size} bytes`);
});

test("打包時不把整個 assets/ 複製進畫面的輸出", () => {
  const config = fs.readFileSync(path.join(root, "src", "vite.config.js"), "utf8");
  assert.doesNotMatch(config, /publicDir:\s*'\.\.\/assets'\s*,/);
});
