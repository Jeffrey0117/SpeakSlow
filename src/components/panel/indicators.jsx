import React from "react";

// 主面板麥克風按鈕與處理中狀態用的小動畫

// 声波图标组件（空闲/悬停状态）- 使用 React.memo 優化
export const SoundWaveIcon = React.memo(({ size = 16, isActive = false }) => {
  return (
    <div className="flex items-center justify-center gap-1">
      {[...Array(4)].map((_, i) => (
        <div
          key={i}
          className={`bg-slate-600 dark:bg-gray-300 rounded-full transition-all duration-150 shadow-sm ${
            isActive ? "wave-bar" : ""
          }`}
          style={{
            width: size * 0.15,
            height: isActive ? size * 0.8 : size * 0.4,
            animationDelay: isActive ? `${i * 0.1}s` : "0s",
          }}
        />
      ))}
    </div>
  );
});

// 加载指示器组件（Sherpa 启动中）- 使用 React.memo 優化
export const LoadingIndicator = React.memo(({ size = 20 }) => {
  return (
    <div className="flex items-center justify-center gap-0.5">
      {[...Array(3)].map((_, i) => (
        <div
          key={i}
          className="w-1 bg-gray-500 rounded-full"
          style={{
            height: size * 0.6,
            animation: `loading-dots 1.4s ease-in-out infinite`,
            animationDelay: `${i * 0.2}s`,
          }}
        />
      ))}
    </div>
  );
});

// 语音波形指示器组件（处理状态）- 使用 React.memo 優化
export const VoiceWaveIndicator = React.memo(({ isListening }) => {
  return (
    <div className="flex items-center justify-center gap-0.5">
      {[...Array(4)].map((_, i) => (
        <div
          key={i}
          className={`w-0.5 bg-white rounded-full transition-all duration-150 drop-shadow-sm ${
            isListening ? "animate-pulse h-5" : "h-2"
          }`}
          style={{
            animationDelay: isListening ? `${i * 0.1}s` : "0s",
            animationDuration: isListening ? `${0.6 + i * 0.1}s` : "0s",
          }}
        />
      ))}
    </div>
  );
});

// 處理中小進度條 - 簡單一條放在文字下面（統一藍色，不變色）
export const ProcessingProgressBar = React.memo(() => {
  return (
    <div className="w-32 h-1 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden mx-auto mt-2">
      <div className="h-full bg-gradient-to-r from-blue-400 to-blue-500 rounded-full processing-progress-bar" />
    </div>
  );
});
