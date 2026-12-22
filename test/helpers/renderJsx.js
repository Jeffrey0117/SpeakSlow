// 讓 node --test 能載入畫面元件（.jsx）並算出它畫出來的 HTML。
// 用途：搬動或合併元件之前先存一份 HTML，之後每次測試都比對——畫面有沒有變，一比就知道。
// 做法：用 node_modules 裡現成的 rolldown 把 .jsx 與它 import 的本專案檔打成一包（套件不打進去），
// 在 node 裡執行，再用 react-dom/server 轉成靜態 HTML。不開瀏覽器、不碰 Electron。

const path = require("node:path");
const Module = require("node:module");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const root = path.join(__dirname, "..", "..");

// 樣式、圖片、字型在這裡用不到：一律當成空的
const ASSET = /\.(css|png|jpe?g|gif|svg|ico|woff2?|ttf|otf|mp3|wav)(\?.*)?$/;
const stubAssets = {
  name: "stub-assets",
  resolveId(id) {
    return ASSET.test(id) ? { id: "\0asset-stub.js" } : null;
  },
  load(id) {
    return id === "\0asset-stub.js" ? "export default '';" : null;
  },
};

// 假的 document：找不到任何元素；套件載入時想塞 <style>（sonner 會）就讓它塞進空氣裡
function fakeDocument() {
  const node = () => ({ style: {}, appendChild() {}, setAttribute() {}, insertBefore() {} });
  return {
    getElementById: () => null,
    getElementsByTagName: () => [node()],
    createElement: node,
    createTextNode: node,
    head: node(),
    documentElement: { lang: "" },
  };
}

// 元件在模組載入時會摸到的瀏覽器物件；只補「沒有就會整個載不起來」的最小量
function withBrowserGlobals(run) {
  const stubs = {
    document: fakeDocument(),
    window: globalThis,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  const saved = {};
  for (const [key, value] of Object.entries(stubs)) {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  try {
    return run();
  } finally {
    for (const key of Object.keys(stubs)) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else delete globalThis[key];
    }
  }
}

// 載入一個 .jsx / .js 模組（路徑相對於專案根目錄），回傳它的 exports。
// patches：載入前先改寫某個原始檔的文字（只在測試的這一包裡，不動磁碟上的檔），
// 例如把「載入中」的初始狀態改掉、指定一開始停在哪個分頁。每一條都必須剛好命中一次，
// 原始碼改到對不上時測試會直接說是哪一條，不會默默畫出別的畫面。
async function loadJsx(relativePath, { patches = [] } = {}) {
  const applied = new Set();
  const patchSource = {
    name: "patch-source",
    transform(code, id) {
      let next = code;
      for (const patch of patches) {
        if (!id.replace(/\\/g, "/").endsWith(patch.file)) continue;
        const parts = next.split(patch.from);
        if (parts.length !== 2) {
          throw new Error(`patch 要剛好命中一次（命中 ${parts.length - 1} 次）：${patch.file} «${patch.from}»`);
        }
        next = parts.join(patch.to);
        applied.add(patch);
      }
      return next === code ? null : { code: next };
    },
  };
  const { rolldown } = require("rolldown");
  const input = path.join(root, relativePath);
  const bundle = await rolldown({
    input,
    plugins: [stubAssets, patchSource],
    external: (id) => !id.startsWith(".") && !path.isAbsolute(id) && !id.startsWith("\0"),
    logLevel: "silent",
  });
  const { output } = await bundle.generate({ format: "cjs", codeSplitting: false });
  await bundle.close();
  const missed = patches.filter((patch) => !applied.has(patch));
  if (missed.length) {
    throw new Error(`patch 沒有用到：${missed.map((patch) => patch.file).join(", ")}`);
  }

  const mod = new Module(input);
  mod.filename = input;
  mod.paths = Module._nodeModulePaths(path.dirname(input));
  withBrowserGlobals(() => mod._compile(output[0].code, input));
  return mod.exports;
}

// 把元件畫成靜態 HTML。wrap 可以包一層 Provider。
function renderHtml(Component, props = {}, wrap = (node) => node) {
  return withBrowserGlobals(() =>
    renderToStaticMarkup(wrap(React.createElement(Component, props)))
  );
}

module.exports = { loadJsx, renderHtml };
