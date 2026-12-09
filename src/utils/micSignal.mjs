// 空結果的成因判定：「麥克風沒收到聲音」還是「你沒講話」。
//
// ⛔ 為什麼需要：2026-12-09 的無聲失敗——Razer 的 USB 掉了，聲聲慢默默退回主機板
// 3.5mm 的空孔，錄到的只有底噪；後端 VAD 判無語音回空字串，前端 console.log 一行
// 就 return。三次錄音橫跨 8 小時全部落空，使用者只知道「講完沒出字」，最後是靠人
// 去翻 log 才找出來（而且第一反應是往解碼效能誤查——解碼其實只花 13~153ms）。
//
// 只回一句「沒聽到語音」不夠：使用者無法分辨是自己沒講清楚，還是麥克風根本沒接。
// 錄音過程中本來就在算峰值（餵藥丸的音量條），拿整段峰值就能把兩者分開。

/**
 * 低於這個峰值就視為「根本沒收到聲音」（0.02 ≈ -34 dBFS）。
 *
 * 用 2026-12-09 當天的實測值定的，兩群差一個量級：
 *   正常口述（362 秒）   峰值 0.1395  → -17.1 dBFS
 *   底噪（三段）         峰值 0.0097 ~ 0.0115 → -40.3 ~ -38.8 dBFS
 * -34 dBFS 落在中間，兩邊都有餘裕（test/mic-signal.test.js 守著這件事）。
 */
export const SILENT_PEAK = 0.02;

/**
 * 線性峰值（0~1）轉 dBFS。log 要留得下數字，事後才對帳得起來。
 * @param {number} peak
 * @returns {number} 全零回 -Infinity，不回 NaN
 */
export function peakToDbfs(peak) {
  const p = Number(peak);
  if (!Number.isFinite(p) || p <= 0) return -Infinity;
  return 20 * Math.log10(Math.min(1, p));
}

/**
 * 辨識回了空字串時，判斷該跟使用者說什麼。
 *
 * @param {number} peak 這次錄音整段的峰值（0~1，取 |sample| 的最大值）
 * @returns {{kind: 'silent-input'|'no-speech', messageKey: string, shortKey: string, dbfs: number}}
 *   messageKey 是完整訊息（主面板 toast），shortKey 是錄音藥丸用的短句
 *   （藥丸 240px 固定寬且 nowrap，長句會被切掉）。
 */
export function classifyEmptyTranscription(peak) {
  const p = Number(peak);
  const dbfs = peakToDbfs(p);

  // 量不到峰值（null / undefined / NaN / 負數 / 非數字）→ 當一般的沒聽到語音。
  // 寧可少講一句，也不要憑空指控使用者的硬體壞掉。
  //
  // ⚠️ null 一定要先擋掉：`Number(null) === 0`，不擋的話「沒量到」會被當成
  // 「量到了，而且是全零」→ 反而變成最強烈的硬體故障指控。真正全零的錄音是以
  // 數字 0 進來的（麥克風在驅動層被靜音），那個才該判 silent-input。
  const measurable =
    peak !== null && peak !== undefined && Number.isFinite(p) && p >= 0;

  if (measurable && p < SILENT_PEAK) {
    return {
      kind: 'silent-input',
      messageKey: 'errors.micNoSignal',
      shortKey: 'panel.micNoSignalShort',
      dbfs,
    };
  }

  return {
    kind: 'no-speech',
    messageKey: 'errors.noSpeechDetected',
    shortKey: 'panel.noSpeechShort',
    dbfs,
  };
}
