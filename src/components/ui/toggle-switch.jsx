import React from "react";

// 設定頁的開關。checked 是現在的狀態，onChange 會收到按下去之後該變成的值。
const TONES = {
  blue: { on: "bg-blue-600", ring: "focus:ring-2 focus:ring-blue-500 focus:ring-offset-2" },
  orange: { on: "bg-orange-500", ring: "focus:ring-2 focus:ring-orange-500 focus:ring-offset-2" },
  sky: { on: "bg-sky-500", ring: "" },
};

const TRACK =
  "relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none";
const KNOB =
  "inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out";

export function ToggleSwitch({ checked, onChange, tone = "blue" }) {
  const { on, ring } = TONES[tone];
  const track = [checked ? on : "bg-gray-300 dark:bg-gray-600", TRACK, ring].filter(Boolean).join(" ");
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={track}
    >
      <span aria-hidden="true" className={`${checked ? "translate-x-4" : "translate-x-0"} ${KNOB}`} />
    </button>
  );
}
