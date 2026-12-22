// 畫面 ↔ preload.js ↔ 主程序 的對照表，從原始碼讀出來（不啟動 Electron）。
//   preload：每個 electronAPI 的名字用了哪個頻道、是 invoke / send / on 哪一種
//   主程序：ipcMain.handle / ipcMain.on 註冊了哪些頻道、webContents.send 送了哪些頻道
//   畫面：用到了哪些 electronAPI 的名字

const fs = require("node:fs");
const path = require("node:path");
const acorn = require("acorn");

// 走過語法樹的每個節點，遇到 visitors 裡有的型別就呼叫（專案裡沒有 acorn-walk，這樣就夠用）
const walk = {
  simple(node, visitors) {
    if (!node || typeof node.type !== "string") return;
    visitors[node.type]?.(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((child) => walk.simple(child, visitors));
      else if (value && typeof value === "object") walk.simple(value, visitors);
    }
  },
};

const root = path.join(__dirname, "..", "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

function listFiles(dir, keep, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === "dist" || entry.name === "node_modules") continue;
      listFiles(relative, keep, out);
    } else if (keep(relative)) {
      out.push(relative);
    }
  }
  return out;
}

const MAIN_FILES = () => ["main.js", ...listFiles("src/helpers", (f) => f.endsWith(".js"))];
const RENDERER_FILES = () =>
  listFiles("src", (f) => /\.(jsx?|mjs|html)$/.test(f) && !f.startsWith("src/helpers/"));

const parse = (code) => acorn.parse(code, { ecmaVersion: "latest", sourceType: "script", locations: true });
const literal = (node) => (node && node.type === "Literal" && typeof node.value === "string" ? node.value : null);
const isCall = (node, object, method) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === object &&
  node.callee.property.name === method;

// preload.js：electronAPI 的每個名字 → { key, kind, channel, start, end }
function preloadApi() {
  const code = read("preload.js");
  const entries = [];
  walk.simple(parse(code), {
    CallExpression(node) {
      if (!isCall(node, "contextBridge", "exposeInMainWorld")) return;
      if (literal(node.arguments[0]) !== "electronAPI") return;
      for (const prop of node.arguments[1].properties) {
        const uses = [];
        walk.simple(prop.value, {
          CallExpression(call) {
            for (const kind of ["invoke", "send", "on"]) {
              if (isCall(call, "ipcRenderer", kind)) uses.push({ kind, channel: literal(call.arguments[0]) });
            }
          },
        });
        const first = uses[0] || { kind: "other", channel: null };
        entries.push({ key: prop.key.name, kind: first.kind, channel: first.channel, start: prop.start, end: prop.end });
      }
    },
  });
  return entries;
}

// 主程序：ipcMain.handle / ipcMain.on 註冊的頻道 → [{ channel, file, start, end }]
function mainHandlers() {
  const handlers = [];
  for (const file of MAIN_FILES()) {
    const code = read(file);
    walk.simple(parse(code), {
      ExpressionStatement(statement) {
        const call = statement.expression;
        if (call.type !== "CallExpression") return;
        if (!isCall(call, "ipcMain", "handle") && !isCall(call, "ipcMain", "on")) return;
        handlers.push({ channel: literal(call.arguments[0]), file, start: statement.start, end: statement.end });
      },
    });
  }
  return handlers;
}

// 主程序送給畫面的頻道：任何 .send("頻道", …) 或把頻道名字當字串傳給轉送函式的地方。
// 寬鬆地抓（只要字串出現在主程序原始碼裡就算），寧可漏報「沒人送」也不要誤報。
function mainMentions(channel) {
  return MAIN_FILES().some((file) => {
    const code = read(file);
    return code.includes(`"${channel}"`) || code.includes(`'${channel}'`);
  });
}

// 畫面用到的 electronAPI 名字
function rendererUsage() {
  const used = new Set();
  for (const file of RENDERER_FILES()) {
    const code = read(file);
    for (const match of code.matchAll(/electronAPI\s*\??\.\s*([A-Za-z_$][\w$]*)/g)) used.add(match[1]);
    // const { a, b } = window.electronAPI
    for (const match of code.matchAll(/\{([^{}]+)\}\s*=\s*(?:window\.)?electronAPI\b/g)) {
      for (const name of match[1].split(",")) used.add(name.split(":")[0].trim());
    }
  }
  return used;
}

module.exports = { preloadApi, mainHandlers, mainMentions, rendererUsage, root };
