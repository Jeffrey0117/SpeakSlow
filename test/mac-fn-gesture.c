#include <assert.h>
#include "../native/macFnGesture.h"

int main(void) {
    FnGesture state = {0};
    const CGEventFlags fn = kCGEventFlagMaskSecondaryFn;
    const CGEventFlags cmd = kCGEventFlagMaskCommand;
    const CGEventType change = kCGEventFlagsChanged;
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));

    // 先按住方向鍵，再快速點按 Fn，不必等到方向鍵自動重複。
    assert(!consumeFnEvent(&state, kCGEventKeyDown, kVK_LeftArrow, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));

    // 自動重複只算一顆鍵。多鍵同時按住時，放開其中一顆仍是組合鍵。
    assert(!consumeFnEvent(&state, kCGEventKeyDown, kVK_LeftArrow, fn));
    assert(!consumeFnEvent(&state, kCGEventKeyDown, kVK_ANSI_A, 0));
    assert(!consumeFnEvent(&state, kCGEventKeyUp, kVK_LeftArrow, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(!consumeFnEvent(&state, kCGEventKeyUp, kVK_ANSI_A, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(consumeFnEvent(&state, change, kVK_Function, 0));

    // Fn + F8、先後按下的修飾鍵都不可觸發。
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(!consumeFnEvent(&state, kCGEventKeyDown, kVK_F8, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, kCGEventKeyUp, kVK_F8, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn | cmd));
    assert(!consumeFnEvent(&state, change, kVK_Function, cmd));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(!consumeFnEvent(&state, change, kVK_Command, fn | cmd));
    assert(!consumeFnEvent(&state, change, kVK_Command, fn));
    assert(!consumeFnEvent(&state, change, kVK_Function, 0));
    assert(!consumeFnEvent(&state, change, kVK_Function, fn));
    assert(consumeFnEvent(&state, change, kVK_Function, 0));
}
