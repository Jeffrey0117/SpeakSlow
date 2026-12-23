// 去口吃不可以吃掉數字串裡本來就重複的數字。
// 修之前：「二零二二年」→「202年」、「零九八八一二三四五六」→「098123456」（少一碼）。
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");

function findPython() {
  for (const [cmd, args] of [["py", ["-3"]], ["python", []], ["python3", []]]) {
    const probe = spawnSync(cmd, [...args, "-c", "import opencc"], { encoding: "utf8", windowsHide: true });
    if (probe.status === 0) return { cmd, args };
  }
  return null;
}

const python = findPython();

function clean(inputs) {
  const script = [
    "import sys, json",
    "sys.path.insert(0, sys.argv[1])",
    "import text_processing as tp",
    "print(json.dumps([tp.clean_transcript(s) for s in json.loads(sys.argv[2])]))",
  ].join("\n");
  const run = spawnSync(python.cmd, [...python.args, "-X", "utf8", "-c", script, root, JSON.stringify(inputs)], {
    encoding: "utf8",
    windowsHide: true,
  });
  assert.strictEqual(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

const skip = python ? false : "找不到裝了 opencc 的 Python";

test("數字串裡重複的數字要留著（年份、電話、號碼）", { skip }, () => {
  const [year, phone, emergency, zeros] = clean([
    "二零二二年",
    "电话零九八八一二三四五六",
    "打一一九",
    "二零零五年",
  ]);
  assert.strictEqual(year, "2022年");
  assert.strictEqual(phone, "电话0988123456");
  assert.strictEqual(emergency, "打119");
  assert.strictEqual(zeros, "2005年");
});

test("口吃還是照樣收：一般字、單一數字重複、兩個字的數字", { skip }, () => {
  const [plain, sameDigit, twoDigits, kept] = clean([
    "我我我想去吃吃牛肉",
    "三三三个人",
    "七七个人",
    "慢慢来",
  ]);
  assert.strictEqual(plain, "我想去吃牛肉");
  assert.strictEqual(sameDigit, "三个人");
  assert.strictEqual(twoDigits, "七个人");
  assert.strictEqual(kept, "慢慢来");
});

test("號碼裡重複的「一組數字」也要留著", { skip }, () => {
  const [phone, pairs] = clean(["零九八八一二一二一二", "八六八六八六"]);
  assert.strictEqual(phone, "0988121212");
  assert.strictEqual(pairs, "868686");
});

test("後面接十百千萬的不是逐字唸的號碼，口吃照收", { skip }, () => {
  const [times, sixty, hundreds, phrase] = clean([
    "九九八十一",
    "五五六十个人",
    "二二三百个",
    "其实其实其实我想去",
  ]);
  assert.strictEqual(times, "九八十一");
  assert.strictEqual(sixty, "五六十个人");
  assert.strictEqual(hundreds, "二三百个");
  assert.strictEqual(phrase, "其实我想去");
});

test("接十百千萬的數詞：前面不論多長、怎麼重複，都當口吃收", { skip }, () => {
  const [longer, phrase] = clean(["五六六六十个人", "一二一二一二十个人"]);
  assert.strictEqual(longer, "五六十个人");
  assert.strictEqual(phrase, "一二十个人");
});
