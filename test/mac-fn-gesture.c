#include <assert.h>
#include "../native/macFnGesture.h"

int main(void) {
    FnGesture state = FnIdle;
    const CGEventFlags fn = kCGEventFlagMaskSecondaryFn;
    const CGEventFlags cmd = kCGEventFlagMaskCommand;
    const CGEventType change = kCGEventFlagsChanged;
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));

    // 方向鍵、Fn + F8、先後按下的修飾鍵都不可觸發。
    assert(!consumeFnEvent(&state, kCGEventKeyDown, kVK_LeftArrow, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(!consumeFnEvent(&state, kCGEventKeyDown, kVK_F8, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn | cmd));
    assert(!consumeFnEvent(&state, change, kVK_Function, cmd));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(!consumeFnEvent(&state, change, kVK_Command, fn | cmd));
    assert(!consumeFnEvent(&state, change, kVK_Command, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(consumeFnEvent(&state, change, kVK_Function, 0));
}
