// 聲聲慢大部分時間沒有可見的視窗，但按下快捷鍵那一刻要馬上反應。
// Chromium 預設會把看不到的視窗降成閒置優先權、計時器降頻，
// 實測（2026-12-15）辨識完成到貼上之間因此多出約 2 秒。
// 這三個開關要在 app ready 之前加上才有效。

const BACKGROUND_SWITCHES = Object.freeze([
  "disable-renderer-backgrounding",
  "disable-background-timer-throttling",
  "disable-backgrounding-occluded-windows",
]);

function applyBackgroundSwitches(app) {
  for (const name of BACKGROUND_SWITCHES) {
    app.commandLine.appendSwitch(name);
  }
  return BACKGROUND_SWITCHES;
}

module.exports = { BACKGROUND_SWITCHES, applyBackgroundSwitches };
