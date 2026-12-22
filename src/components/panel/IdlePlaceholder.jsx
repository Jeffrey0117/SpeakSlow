import React, { useState, useEffect } from "react";
import { useTranslation } from "../../i18n";
import { useFunMessages } from "../../hooks/useFunMessages";

// 主面板空閒時輪播的一句話

export const IdlePlaceholder = React.memo(() => {
  const { t } = useTranslation();
  const idleMessages = useFunMessages(t);
  const [idx, setIdx] = useState(0);
  const [show, setShow] = useState(true);
  useEffect(() => {
    const iv = setInterval(() => {
      setShow(false);
      setTimeout(() => {
        setIdx((i) => (i + 1) % idleMessages.length);
        setShow(true);
      }, 300);
    }, 3500);
    return () => clearInterval(iv);
  }, []);
  return (
    <div className="h-full flex items-center justify-center text-center select-none">
      <p
        className={`text-sm text-gray-400 dark:text-gray-500 px-6 transition-opacity duration-300 ${
          show ? "opacity-100" : "opacity-0"
        }`}
      >
        {idleMessages[idx]}
      </p>
    </div>
  );
});
