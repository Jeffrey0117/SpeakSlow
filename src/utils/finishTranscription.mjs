// 辨識完之後的收尾：（可選）AI 潤稿 → 把字交出去貼上 → 存進歷史。
//
// 順序是重點：字先交出去、貼完，才存檔。存檔是給歷史頁看的，
// 使用者等的是那個字；資料庫寫入偶爾會卡上幾百毫秒，不該擋在前面。
// 存檔失敗也不能讓字不見。

const noop = () => {};

/**
 * @param {object} args
 * @param {object} args.transcriptionData 要存的資料（raw_text、text…）；不會被修改
 * @param {(() => Promise<string|null>)|null} [args.optimize] AI 潤稿；沒開就不傳
 * @param {(result: object) => unknown} args.deliver 把要貼的字交出去
 * @param {(data: object) => Promise<unknown>} args.save 存進歷史
 * @param {(stage: 'optimize'|'deliver'|'save', err: Error) => void} [args.onError]
 * @returns {Promise<object>} 實際存下去的資料
 */
export async function finishTranscription({ transcriptionData, optimize = null, deliver, save, onError = noop }) {
  const rawText = transcriptionData.raw_text;
  let processedText = null;

  if (optimize) {
    try {
      processedText = (await optimize()) || null;
    } catch (err) {
      onError("optimize", err);
    }
  }

  const improved = !!processedText && processedText.trim() !== String(rawText).trim();
  const finalData = {
    ...transcriptionData,
    ...(processedText ? { processed_text: processedText } : {}),
    ...(improved ? { text: processedText } : {}),
  };

  const result = improved
    ? { text: processedText, processed_text: processedText, enhanced_by_ai: true }
    : { text: rawText, enhanced_by_ai: false };

  // 等貼上整個做完才存：主行程的資料庫寫入是同步的，跟貼上同時送的話，
  // 寫入卡住的那段時間，進行到一半的貼上也會被拖住。
  try {
    await deliver(result);
  } catch (err) {
    onError("deliver", err);
  }

  try {
    await save(finalData);
  } catch (err) {
    onError("save", err);
  }

  return finalData;
}
