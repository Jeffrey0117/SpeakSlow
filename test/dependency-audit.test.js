// npm audit 列為「嚴重 / 高」而且不必跨大版本就能修的套件：鎖檔裡不准再退回有洞的版本。
// 每一條的下限是該公告的「第一個修好的版本」。鎖檔被還原或被舊分支蓋掉時，這裡會紅。
const { test } = require("node:test");
const assert = require("node:assert");
const lock = require("../package-lock.json");

// [套件, 適用的大版本（null = 全部）, 最低安全版本, 公告]
const FLOORS = [
  ["vite", 8, "8.3.7", "GHSA-p4f5-76q4-ffq7 開發伺服器對外時可遠端執行程式"],
  ["cross-spawn", 7, "7.1.1", "GHSA-ghv9-86vm-4v8m Windows 指令注入"],
  ["shell-quote", 1, "1.8.5", "GHSA-w7jw-789q-3m8p quote() 沒跳脫換行"],
  ["lodash", 4, "4.17.24", "GHSA-r5fr-rjxr-66jc _.template 程式碼注入"],
  ["js-yaml", 4, "4.3.2", "GHSA-h67p-54hq-rp68 合併鍵 DoS"],
  ["flatted", 3, "3.4.2", "GHSA-rf6f-7fwh-wjgh 原型污染"],
  ["http-cache-semantics", 4, "4.3.0", "GHSA-f27v-pv5m-c5g6 Vary 比對錯誤"],
  ["picomatch", 2, "2.3.2", "GHSA-c2c7-rcm5-vvqj ReDoS"],
  ["brace-expansion", 1, "1.1.21", "GHSA-f886-m6hf-6m8v 展開時卡死"],
  ["brace-expansion", 2, "2.1.7", "GHSA-f886-m6hf-6m8v 展開時卡死"],
  ["semver", 7, "7.8.6", "GHSA-rfgr-cjwv-66j6 範圍解析 ReDoS（隨 electron-updater 進安裝檔）"],
];

const parse = (v) => v.split("-")[0].split(".").map(Number);
const atLeast = (version, floor) => {
  const [a, b] = [parse(version), parse(floor)];
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
};

const installed = (name) =>
  Object.entries(lock.packages)
    .filter(([key]) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`))
    .map(([key, meta]) => ({ key, version: meta.version }));

for (const [name, major, floor, advisory] of FLOORS) {
  test(`lockfile: ${name}@${major}.x is at least ${floor}`, () => {
    const copies = installed(name).filter((c) => major === null || parse(c.version)[0] === major);
    for (const copy of copies) {
      assert.ok(atLeast(copy.version, floor), `${copy.key} 是 ${copy.version}，低於 ${floor}（${advisory}）`);
    }
  });
}

test("lockfile: the audited packages are actually present (the checks above are not vacuous)", () => {
  for (const name of ["vite", "cross-spawn", "shell-quote"]) {
    assert.ok(installed(name).length > 0, `${name} 不在鎖檔裡，上面的檢查等於沒檢查`);
  }
});
