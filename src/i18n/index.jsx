import { useState, useEffect, useCallback, createContext, useContext } from 'react';
import { createLazyConverter } from '../utils/lazyConverter.mjs';
import zhCN from './zh-CN';
import zhTW from './zh-TW';
import en from './en';

// 翻译资源
const resources = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'en': en
};

// 簡繁轉換器：opencc-js 有 1.2 MB，用到才載入（見 utils/lazyConverter.mjs）
const converter = createLazyConverter(
  () => import('opencc-js'),
  (err) => window.electronAPI?.log?.('error', '簡繁轉換器載入失敗:', err?.message || String(err))
);

// 语言上下文
const LanguageContext = createContext(null);

// 获取嵌套对象的值
const getNestedValue = (obj, path) => {
  return path.split('.').reduce((current, key) => {
    return current && current[key] !== undefined ? current[key] : null;
  }, obj);
};

// 翻译函数
const translate = (key, lang, params = {}) => {
  const translation = getNestedValue(resources[lang], key);

  if (translation === null) {
    console.warn(`Translation missing for key: ${key} in language: ${lang}`);
    return key;
  }

  // 替换参数 {param}
  let result = translation;
  Object.keys(params).forEach(param => {
    result = result.replace(new RegExp(`\\{${param}\\}`, 'g'), params[param]);
  });

  return result;
};

// 简繁转换函数（非同步：第一次會載入轉換器；其他語言如 'en' 直接回原文）
export const convertText = (text, targetLang) => converter.convertText(text, targetLang);

// 開始錄音時呼叫：講話的那幾秒把轉換器備好，講完不用等
export const prewarmConverter = () => converter.prewarm();

// useTranslation Hook
export const useTranslation = () => {
  const context = useContext(LanguageContext);
  const [language, setLanguageState] = useState('zh-TW'); // 默认繁体中文

  useEffect(() => {
    // 从设置加载语言
    const loadLanguage = async () => {
      if (window.electronAPI) {
        const savedLang = await window.electronAPI.getSetting('language', 'zh-TW');
        setLanguageState(savedLang);
      }
    };
    loadLanguage();

    // 监听语言变化（同視窗事件）
    const handleLanguageChange = async () => {
      if (window.electronAPI) {
        const newLang = await window.electronAPI.getSetting('language', 'zh-TW');
        setLanguageState(newLang);
      }
    };
    window.addEventListener('language-changed', handleLanguageChange);

    // 跨視窗同步：設定視窗切語言 → 主面板/其他視窗透過 setting-changed IPC 更新。
    // （window.dispatchEvent 只在同一視窗有效，少了這段主面板不會跟著切。）
    let unsubscribe;
    if (window.electronAPI?.onSettingChanged) {
      unsubscribe = window.electronAPI.onSettingChanged((data) => {
        if (data?.key === 'language' && data?.value) setLanguageState(data.value);
      });
    }

    return () => {
      window.removeEventListener('language-changed', handleLanguageChange);
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  const t = useCallback((key, params = {}) => {
    return translate(key, context?.language || language, params);
  }, [context?.language, language]);

  const setLanguage = useCallback(async (newLang) => {
    if (window.electronAPI) {
      await window.electronAPI.setSetting('language', newLang);
      setLanguageState(newLang);
      window.dispatchEvent(new Event('language-changed'));
    } else {
      setLanguageState(newLang);
    }
  }, []);

  const convert = useCallback((text) => {
    return convertText(text, context?.language || language);
  }, [context?.language, language]);

  return {
    t,
    language: context?.language || language,
    setLanguage,
    convert,
    languages: Object.keys(resources)
  };
};

// LanguageProvider 组件
export const LanguageProvider = ({ children }) => {
  const [language, setLanguage] = useState('zh-TW');

  useEffect(() => {
    const loadLanguage = async () => {
      if (window.electronAPI) {
        const savedLang = await window.electronAPI.getSetting('language', 'zh-TW');
        setLanguage(savedLang);
      }
    };
    loadLanguage();

    const handleLanguageChange = async () => {
      if (window.electronAPI) {
        const newLang = await window.electronAPI.getSetting('language', 'zh-TW');
        setLanguage(newLang);
      }
    };
    window.addEventListener('language-changed', handleLanguageChange);

    // 跨視窗同步（同 useTranslation 的說明）
    let unsubscribe;
    if (window.electronAPI?.onSettingChanged) {
      unsubscribe = window.electronAPI.onSettingChanged((data) => {
        if (data?.key === 'language' && data?.value) setLanguage(data.value);
      });
    }

    return () => {
      window.removeEventListener('language-changed', handleLanguageChange);
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
};

export default { useTranslation, LanguageProvider, convertText };
