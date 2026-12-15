const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { uIOhook, UiohookKey } = require('uiohook-napi');
const { TypelessManager } = require('../src/helpers/typelessManager');

// 不註冊實際的全域監聽，也不要求輔助使用權限。
function setup(t, platform = 'darwin', id = 'fn') {
  t.mock.method(uIOhook, 'start', () => {});
  t.mock.method(uIOhook, 'stop', () => {});
  const taps = [];
  const calls = [];
  const monitor = {
    start: callback => taps.push(callback),
    stop: t.mock.fn(),
  };
  const manager = new TypelessManager({ info() {} }, { platform, loadFnMonitor: () => monitor });
  manager._hasMacAccessibility = () => true;
  manager.setCallbacks({
    onStartRecording: () => calls.push('start'),
    onStopRecording: () => calls.push('stop'),
    onCancelRecording: () => calls.push('cancel'),
    onToggleClipboard: () => calls.push('swap'),
  });
  manager.setTriggerById(id);
  manager.enable();
  t.after(() => manager.cleanup());
  return { manager, taps, monitor, calls };
}

test('Mac 選用 Fn 連按兩次只開始與結束，右 Option 不觸發', t => {
  const { manager, taps, calls } = setup(t);
  manager.setTriggerById('fn');
  assert.equal(taps.length, 1);
  manager.handleKeyDown({ keycode: UiohookKey.AltRight });
  taps[0]();
  taps[0]();
  assert.deepEqual(calls, ['start', 'stop']);
});

test('Fn 支援滑鼠開始後停止、Esc 取消後重新錄音', t => {
  const { manager, taps, calls } = setup(t);
  manager.syncActiveState(true);
  taps[0]();
  taps[0]();
  manager.handleKeyDown({ keycode: UiohookKey.Escape });
  taps[0]();
  assert.deepEqual(calls, ['stop', 'start', 'cancel', 'start']);
});

test('尊重已儲存的 F8，錄音中切換 Fn 及右 Option，停用後不觸發', t => {
  const { manager, taps, monitor, calls } = setup(t, 'darwin', 'f8');
  assert.equal(taps.length, 0);
  manager.handleKeyDown({ keycode: UiohookKey.F8 });
  manager.setTriggerById('fn');
  taps[0]();
  manager.setTriggerById('default');
  taps[0]();
  manager.handleKeyDown({ keycode: UiohookKey.AltRight });
  manager.setTriggerById('fn');
  manager.disable();
  taps[1]();
  assert.equal(monitor.stop.mock.callCount(), 2);
  assert.deepEqual(calls, ['start', 'stop', 'start']);
});

test('Mac 預設仍可用右 Option，未知設定也不啟用 Fn', t => {
  const { manager, taps, calls } = setup(t, 'darwin', 'default');
  manager.handleKeyDown({ keycode: UiohookKey.AltRight });
  assert.deepEqual(calls, ['start']);
  manager.setTriggerById('unknown');
  assert.deepEqual(manager.triggerKeys, [UiohookKey.AltRight, UiohookKey.CtrlRight]);
  assert.equal(taps.length, 0);
});

test('切換 Fn 時無法啟動監聽，原本的快捷鍵仍可用', t => {
  const { manager, monitor, calls } = setup(t, 'darwin', 'f9');
  monitor.start = () => { throw new Error('Cannot monitor Fn'); };
  assert.throws(() => manager.setTriggerById('fn'), /Cannot monitor Fn/);
  manager.handleKeyDown({ keycode: UiohookKey.F9 });
  assert.deepEqual(calls, ['start']);
});

for (const platform of ['win32', 'linux']) {
  test(platform + ' 即使讀到 Fn 設定也沿用右 Alt / 右 Ctrl，不載入原生模組', t => {
    const { manager, taps } = setup(t, platform, 'fn');
    assert.deepEqual(manager.triggerKeys, [UiohookKey.AltRight, UiohookKey.CtrlRight]);
    assert.equal(taps.length, 0);
  });
}

test('原生 Fn 判斷只接受完整單按，不攔截組合鍵', { skip: process.platform !== 'darwin' }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'speakslow-fn-'));
  const binary = path.join(tmp, 'gesture');
  try {
    execFileSync('clang', [path.join(__dirname, 'mac-fn-gesture.c'), '-o', binary]);
    execFileSync(binary);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
