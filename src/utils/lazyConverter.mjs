// 簡繁轉換器：用到才載入 opencc-js（1.2 MB），載一次之後重複使用。
//
// 每個視窗（錄音藥丸、速查表、設定、歷史）都會載入 i18n，但只有主視窗在
// 「辨識完那一刻」需要轉換；所以不在開場載，改在開始錄音時暖機。

const noop = () => {};

/**
 * @param {() => Promise<{Converter: Function}>} load 載入 opencc-js
 * @param {(err: Error) => void} [onError]
 */
export function createLazyConverter(load, onError = noop) {
  let pending = null;

  const getConverters = () => {
    if (!pending) {
      pending = load()
        .then((mod) => {
          const OpenCC = mod.Converter ? mod : mod.default;
          return {
            "zh-TW": OpenCC.Converter({ from: "cn", to: "tw" }),
            "zh-CN": OpenCC.Converter({ from: "tw", to: "cn" }),
          };
        })
        .catch((err) => {
          pending = null; // 下次再試
          throw err;
        });
    }
    return pending;
  };

  /** 其他語言（例如 en）不做簡繁轉換，原文回傳。 */
  const convertText = async (text, targetLang) => {
    if (!text) return text;
    if (targetLang !== "zh-TW" && targetLang !== "zh-CN") return text;
    try {
      const converters = await getConverters();
      return converters[targetLang](text);
    } catch (err) {
      onError(err);
      return text; // 轉不了也要把字交出去
    }
  };

  const prewarm = () => getConverters().then(noop, onError);

  return { convertText, prewarm };
}
