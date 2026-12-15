#include <Carbon/Carbon.h>

// 方向鍵與 F1…F12 也可能帶 SecondaryFn，必須確認是實體 Fn 的 flagsChanged。
typedef enum { FnIdle, FnPressed, FnChord } FnGesture;

static inline bool consumeFnEvent(FnGesture *state, CGEventType type,
                                  CGKeyCode key, CGEventFlags flags) {
    if (type != kCGEventFlagsChanged || key != kVK_Function) {
        if (*state == FnPressed) *state = FnChord;
        return false;
    }

    const CGEventFlags modifiers = kCGEventFlagMaskShift | kCGEventFlagMaskControl |
                                   kCGEventFlagMaskAlternate | kCGEventFlagMaskCommand;
    if (flags & kCGEventFlagMaskSecondaryFn) {
        if (flags & modifiers) *state = FnChord;
        else if (*state == FnIdle) *state = FnPressed;
        return false;
    }

    // 放開才確認單按，組合鍵、重複事件、啟動時已按住都不觸發。
    bool tapped = *state == FnPressed && !(flags & modifiers);
    *state = FnIdle;
    return tapped;
}
