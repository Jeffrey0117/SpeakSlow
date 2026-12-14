#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
叫 Windows 不要對這個程序做省電節流。

聲聲慢常駐在系統匣，Windows 把辨識程序當背景程式，排到省電核心、壓低時脈。
2026-12-15 實測（i5-14400F，同一份模型、同一段 4.8 秒錄音）：
被節流時解碼約 2.1 秒，取消節流後約 0.2 秒。

用法：程序啟動時呼叫 disable_power_throttling()。任何失敗都只回 False，不丟例外。
自我檢查：python power_qos.py  → 印出 JSON，applied 與 opted_out 都該是 true。
"""

import ctypes
import json
import sys

PROCESS_POWER_THROTTLING = 4  # PROCESS_INFORMATION_CLASS.ProcessPowerThrottling
EXECUTION_SPEED = 0x1  # PROCESS_POWER_THROTTLING_EXECUTION_SPEED
CURRENT_VERSION = 1


class _ThrottlingState(ctypes.Structure):
    _fields_ = [
        ("Version", ctypes.c_ulong),
        ("ControlMask", ctypes.c_ulong),
        ("StateMask", ctypes.c_ulong),
    ]


def _kernel32():
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    for name in ("SetProcessInformation", "GetProcessInformation"):
        fn = getattr(kernel32, name)
        fn.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_ulong]
        fn.restype = ctypes.c_int
    return kernel32


def disable_power_throttling():
    """ControlMask 設 EXECUTION_SPEED、StateMask 設 0 = 明確要求不節流。成功回 True。"""
    if sys.platform != "win32":
        return False
    try:
        kernel32 = _kernel32()
        state = _ThrottlingState(CURRENT_VERSION, EXECUTION_SPEED, 0)
        ok = kernel32.SetProcessInformation(
            kernel32.GetCurrentProcess(),
            PROCESS_POWER_THROTTLING,
            ctypes.byref(state),
            ctypes.sizeof(state),
        )
        return bool(ok)
    except Exception:
        return False


def read_power_throttling():
    """回 (control_mask, state_mask)；讀不到回 None。"""
    if sys.platform != "win32":
        return None
    try:
        kernel32 = _kernel32()
        state = _ThrottlingState(CURRENT_VERSION, 0, 0)
        ok = kernel32.GetProcessInformation(
            kernel32.GetCurrentProcess(),
            PROCESS_POWER_THROTTLING,
            ctypes.byref(state),
            ctypes.sizeof(state),
        )
        return (state.ControlMask, state.StateMask) if ok else None
    except Exception:
        return None


def is_opted_out(masks):
    """有明確控制 EXECUTION_SPEED，而且那一位沒有被打開節流。"""
    if not masks:
        return False
    control, state = masks
    return bool(control & EXECUTION_SPEED) and not (state & EXECUTION_SPEED)


if __name__ == "__main__":
    before = read_power_throttling()
    applied = disable_power_throttling()
    after = read_power_throttling()
    print(json.dumps({
        "platform": sys.platform,
        "before": before,
        "applied": applied,
        "after": after,
        "opted_out": is_opted_out(after),
    }))
