#include <Carbon/Carbon.h>

// 方向鍵與 F1…F12 也可能帶 SecondaryFn，必須確認是實體 Fn 的 flagsChanged。
typedef struct {
    enum { FnIdle, FnPressed, FnChord } phase;
    bool held[UINT16_MAX + 1]; // CGKeyCode 是 uint16_t，只保留目前按住的鍵。
    unsigned heldCount;
} FnGesture;

static inline bool consumeFnEvent(FnGesture *state, CGEventType type,
                                  CGKeyCode key, CGEventFlags flags) {
    if (type != kCGEventFlagsChanged || key != kVK_Function) {
        if (type == kCGEventKeyDown && !state->held[key]) {
            state->held[key] = true;
            state->heldCount++;
        } else if (type == kCGEventKeyUp && state->held[key]) {
            state->held[key] = false;
            state->heldCount--;
        }
        if (state->phase == FnPressed) state->phase = FnChord;
        return false;
    }

    const CGEventFlags modifiers = kCGEventFlagMaskShift | kCGEventFlagMaskControl |
                                   kCGEventFlagMaskAlternate | kCGEventFlagMaskCommand;
    if (flags & kCGEventFlagMaskSecondaryFn) {
        if (state->heldCount || (flags & modifiers)) state->phase = FnChord;
        else if (state->phase == FnIdle) state->phase = FnPressed;
        return false;
    }

    // 放開才確認單按，組合鍵、重複事件、啟動時已按住都不觸發。
    bool tapped = state->phase == FnPressed && !(flags & modifiers);
    state->phase = FnIdle;
    return tapped;
}
