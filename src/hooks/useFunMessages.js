import React, { useState, useEffect, useRef } from "react";

// 有趣的處理中訊息列表（幽默版）— 內容放在語系檔 panel.processingMessages

// Fisher-Yates shuffle 演算法
export const shuffleArray = (array) => {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
};

// 隨機訊息 Hook - Shuffle 輪播版本（像隨機播放音樂一樣）
// 每個訊息都會出現一次，播完一輪再重新打亂
export const useRandomMessage = (isActive, messages) => {
  const [message, setMessage] = useState('');
  const prevActiveRef = useRef(false);
  const shuffledQueueRef = useRef([]);
  const lastMessageRef = useRef('');

  useEffect(() => {
    // 只在狀態從 false 變成 true 時選擇新訊息
    if (isActive && !prevActiveRef.current) {
      // 如果隊列空了，重新 shuffle
      if (shuffledQueueRef.current.length === 0) {
        let newQueue = shuffleArray(messages);
        // 避免新一輪的第一個跟上一輪最後一個重複
        if (newQueue[0] === lastMessageRef.current && newQueue.length > 1) {
          // 把第一個移到後面去
          newQueue = [...newQueue.slice(1), newQueue[0]];
        }
        shuffledQueueRef.current = newQueue;
      }

      // 從隊列取出下一個訊息
      const nextMessage = shuffledQueueRef.current.shift();
      lastMessageRef.current = nextMessage;
      setMessage(nextMessage);
    }
    prevActiveRef.current = isActive;
  }, [isActive, messages]);

  return message;
};

// 空閒/錄音時的趣味輪播文字：重用使用者手寫的白爛句 + 幾句操作提示
// 內容放在語系檔 panel.processingMessages + panel.idleMessages
//
// 單一來源：主面板空閒輪播與迷你浮窗錄音提示都從這裡拿，
// 免得各寫一套變成語氣不一致（嘴砲 vs 肉麻）。
export function useFunMessages(t) {
  return React.useMemo(() => {
    const a = t('panel.processingMessages');
    const b = t('panel.idleMessages');
    return [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])];
  }, [t]);
}
