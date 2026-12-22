const path = require("path");

// 讀 .env 進 process.env。dotenv 17 起每次載入都會印一行提示（沒有 .env 也印），
// 這裡一律關掉；已經存在的環境變數不會被 .env 蓋掉。
function loadEnv(envPath = path.join(process.cwd(), ".env")) {
  return require("dotenv").config({ path: envPath, quiet: true });
}

module.exports = { loadEnv };
