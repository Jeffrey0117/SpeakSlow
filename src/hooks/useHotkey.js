import { useState, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from '../i18n';

export const isMac = window.electronAPI?.platform === 'darwin';

export function recordingTriggerLabel(id, t) {
  if (isMac && id === 'fn') return 'Fn';
  if (id === 'altRight') return t(isMac ? 'settings.typelessTriggerOption' : 'settings.typelessTriggerAltRight');
  if (id === 'ctrlRight') return t('settings.typelessTriggerCtrlRight');
  if (['f8', 'f9', 'f10'].includes(id)) return id.toUpperCase();
  return t(isMac ? 'settings.typelessTriggerOption' : 'panel.hotkeyName');
}

export function useRecordingTrigger(t) {
  const [trigger, setTrigger] = useState('default');
  useEffect(() => {
    let pending = true;
    const api = window.electronAPI;
    api?.getSetting('typeless_trigger', 'default').then(value => {
      if (pending) setTrigger(value);
    }).catch(() => {});
    const unsubscribe = api?.onSettingChanged(({ key, value }) => {
      if (key !== 'typeless_trigger') return;
      pending = false;
      setTrigger(value);
    });
    return () => {
      pending = false;
      unsubscribe?.();
    };
  }, []);
  return { label: recordingTriggerLabel(trigger, t), usingFn: isMac && trigger === 'fn' };
}

/**
 * 热键管理Hook
 * 处理全局快捷键功能，包括F2双击功能
 */
export const useHotkey = () => {
  const { t } = useTranslation();
  const { label: trigger } = useRecordingTrigger(t);
  const [hotkey, setHotkey] = useState(null);
  const [isRegistered, setIsRegistered] = useState(false);
  const registeredHotkeyRef = useRef(null); // 跟踪已注册的热键

  // 移除F2双击相关的复杂逻辑，专注于传统热键

  // 注册传统热键 - 添加防重复注册机制
  const registerHotkey = async (newHotkey) => {
    try {
      // 防重复注册：如果已经注册了相同的热键，直接返回成功
      if (registeredHotkeyRef.current === newHotkey && isRegistered) {
        console.log(`热键 ${newHotkey} 已注册，跳过重复注册`);
        return true;
      }

      if (window.electronAPI) {
        const result = await window.electronAPI.registerHotkey(newHotkey);
        if (result.success) {
          registeredHotkeyRef.current = newHotkey;
          setHotkey(newHotkey);
          setIsRegistered(true);
          return true;
        }
      }
      return false;
    } catch (error) {
      if (window.electronAPI && window.electronAPI.log) {
        window.electronAPI.log('error', '注册热键失败:', error);
      }
      return false;
    }
  };

  // 注销传统热键
  const unregisterHotkey = async (hotkeyToUnregister) => {
    try {
      if (window.electronAPI) {
        const result = await window.electronAPI.unregisterHotkey(hotkeyToUnregister || hotkey);
        if (result.success) {
          setIsRegistered(false);
        }
      }
    } catch (error) {
      if (window.electronAPI && window.electronAPI.log) {
        window.electronAPI.log('error', '注销热键失败:', error);
      }
    }
  };

  // 同步录音状态到主进程
  const syncRecordingState = useCallback(async (isRecording) => {
    try {
      if (window.electronAPI) {
        await window.electronAPI.setRecordingState(isRecording);
      }
    } catch (error) {
      if (window.electronAPI && window.electronAPI.log) {
        window.electronAPI.log('error', '同步录音状态失败:', error);
      }
    }
  }, []);

  // 格式化热键显示
  const formatHotkey = (hotkeyString) => {
    return hotkeyString
      .replace('CommandOrControl', navigator.platform.includes('Mac') ? '⌘' : 'Ctrl')
      .replace('Shift', '⇧')
      .replace('Alt', '⌥')
      .replace('Space', t('settings.hotkeysTab.spaceKey'))
      .replace('F2', 'F2')
      .replace('+', ' + ');
  };

  return {
    hotkey: hotkey ? formatHotkey(hotkey) : trigger,
    rawHotkey: hotkey || trigger,
    isRegistered,
    registerHotkey,
    unregisterHotkey,
    syncRecordingState
  };
};
