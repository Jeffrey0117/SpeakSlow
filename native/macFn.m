#include <node_api.h>
#import <AppKit/AppKit.h>
#include <IOKit/hidsystem/IOLLEvent.h>
#include "macFnGesture.h"

// 只在 Electron 主行程的主 run loop 使用。只將單按 Fn 通知 JS，不傳其他按鍵。
static CFMachPortRef tap;
static napi_threadsafe_function onTap;
static FnGesture gesture;

static CGEventRef observe(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void *info) {
    if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        gesture = (FnGesture){0};
        CGEventTapEnable(tap, true);
        return event;
    }
    // 音量、亮度等媒體鍵會走 systemDefined。
    if (type == NX_SYSDEFINED &&
        [NSEvent eventWithCGEvent:event].subtype != NX_SUBTYPE_AUX_CONTROL_BUTTONS) return event;
    CGKeyCode key = type == NX_SYSDEFINED ? 0
        : CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode);
    if (consumeFnEvent(&gesture, type, key, CGEventGetFlags(event))) {
        napi_call_threadsafe_function(onTap, NULL, napi_tsfn_nonblocking);
    }
    return event;
}

static void cleanup(void *data) {
    if (tap) {
        CFMachPortInvalidate(tap);
        CFRelease(tap);
        tap = NULL;
    }
    if (onTap) {
        napi_release_threadsafe_function(onTap, napi_tsfn_abort);
        onTap = NULL;
    }
    gesture = (FnGesture){0};
}

static napi_value start(napi_env env, napi_callback_info info) {
    if (tap) return NULL;
    napi_value callback, name;
    size_t argc = 1;
    napi_get_cb_info(env, info, &argc, &callback, NULL, NULL);
    napi_create_string_utf8(env, "SpeakSlow.Fn", NAPI_AUTO_LENGTH, &name);
    if (!argc || napi_create_threadsafe_function(env, callback, NULL, name, 0, 1,
            NULL, NULL, NULL, NULL, &onTap) != napi_ok) {
        napi_throw_error(env, NULL, "Invalid Fn callback");
        return NULL;
    }
    CGEventMask mask = CGEventMaskBit(kCGEventFlagsChanged) | CGEventMaskBit(kCGEventKeyDown)
                     | CGEventMaskBit(kCGEventKeyUp) | CGEventMaskBit(NX_SYSDEFINED);
    tap = CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap,
                           kCGEventTapOptionListenOnly, mask, observe, NULL);
    CFRunLoopSourceRef source = tap ? CFMachPortCreateRunLoopSource(NULL, tap, 0) : NULL;
    if (!source) {
        cleanup(NULL);
        napi_throw_error(env, NULL, "Cannot monitor Fn events on macOS");
        return NULL;
    }
    CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes);
    CFRelease(source);
    return NULL;
}

static napi_value stop(napi_env env, napi_callback_info info) {
    cleanup(NULL);
    return NULL;
}

NAPI_MODULE_INIT() {
    napi_add_env_cleanup_hook(env, cleanup, NULL);
    napi_property_descriptor methods[] = {
        { .utf8name = "start", .method = start },
        { .utf8name = "stop", .method = stop },
    };
    napi_define_properties(env, exports, 2, methods);
    return exports;
}
