import { textareaDropTargetAtPoint } from './textareaPointOffset'
import { deepActiveElement, isTypingElement } from './editableTarget'

// A finger that moved this far was scrolling, and one that stayed this long is
// asking for the text menu. Both are left to the phone.
const TAP_SLOP_PX = 10
const LONG_PRESS_MS = 400
// A view this much shorter has a keyboard over it. One comes well within this time.
const KEYBOARD_PX = 80
const KEYBOARD_DUE_MS = 400

/**
 * Whether this page may take taps over. Once a field does not take focus, or no
 * keyboard follows, the phone handles every later tap itself until a reload.
 */
export const takeover: { trusted: boolean; waiting?: { field: HTMLElement; since: number; stop: () => void } } = { trusted: true }

/** Only WebKit on iPhone and iPad moves the page to show a focused field. */
function pansToFocusedField(): boolean {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('-webkit-touch-callout', 'none')
}

function stopWaiting(): void {
  takeover.waiting?.stop()
  takeover.waiting = undefined
}

/** Wait for the keyboard that *field* should bring up. */
function awaitKeyboard(field: HTMLElement): void {
  stopWaiting()
  const vv = window.visualViewport
  if (!vv) return
  const seen = () => vv.height * (vv.scale ?? 1)
  const tall = seen(), page = window.innerHeight
  const look = () => { if (tall - seen() >= KEYBOARD_PX || page - window.innerHeight >= KEYBOARD_PX) stopWaiting() }
  vv.addEventListener('resize', look)
  window.addEventListener('resize', look)
  takeover.waiting = {
    field,
    since: performance.now(),
    stop: () => { vv.removeEventListener('resize', look); window.removeEventListener('resize', look) },
  }
}

/** Focus *field* while it is out of sight. False when it did not take focus: it is back in place then. */
function focusOutOfSight(field: HTMLTextAreaElement): boolean {
  const typing = isTypingElement(deepActiveElement())
  const { transform } = field.style
  field.style.transform = 'translateY(-2000px)'
  field.focus({ preventScroll: true })
  if (deepActiveElement() !== field) {
    field.style.transform = transform
    takeover.trusted = false
    return false
  }
  requestAnimationFrame(() => { field.style.transform = transform })
  // From one field to another the keyboard stays up, and there is none to wait for.
  if (!typing) awaitKeyboard(field)
  return true
}

/**
 * Call `onTap` for a plain tap on a text box that matches `fields` and does not
 * have focus yet. It returns whether the box took focus. When it did not, the same
 * tap goes on to the phone. Returns the cleanup.
 */
export function watchFieldTaps(root: HTMLElement, fields: string, onTap: (field: HTMLTextAreaElement, x: number, y: number) => boolean): () => void {
  if (!pansToFocusedField()) return () => {}
  let start: { field: HTMLTextAreaElement; x: number; y: number; at: number; again: boolean } | undefined
  const down = (e: TouchEvent) => {
    const field = e.target
    const { waiting } = takeover
    // This tap is on a box that has focus but no keyboard.
    const again = !!waiting && waiting.field === field && deepActiveElement() === field
    if (waiting && (again || performance.now() - waiting.since >= KEYBOARD_DUE_MS)) {
      takeover.trusted = false
      stopWaiting()
    }
    start = undefined
    if (!(field instanceof HTMLTextAreaElement) || !field.matches(fields) || field.disabled || field.readOnly) return
    if (!again && (!takeover.trusted || deepActiveElement() === field)) return
    const touch = e.touches[0]
    if (e.touches.length === 1) start = { field, x: touch.clientX, y: touch.clientY, at: e.timeStamp, again }
  }
  const up = (e: TouchEvent) => {
    const from = start
    start = undefined
    if (!from) return
    const touch = e.changedTouches[0]
    if (!touch || !e.cancelable || e.defaultPrevented || e.timeStamp - from.at > LONG_PRESS_MS) return
    if (Math.hypot(touch.clientX - from.x, touch.clientY - from.y) > TAP_SLOP_PX) return
    // Without focus, this tap gives it from scratch, and the keyboard with it.
    if (from.again) { from.field.blur(); return }
    // Taken over: the phone would focus the field itself after this event, and pan.
    if (onTap(from.field, touch.clientX, touch.clientY)) e.preventDefault()
  }
  const cancel = () => { start = undefined }
  root.addEventListener('touchstart', down, { passive: true })
  root.addEventListener('touchend', up)
  root.addEventListener('touchcancel', cancel)
  return () => {
    root.removeEventListener('touchstart', down)
    root.removeEventListener('touchend', up)
    root.removeEventListener('touchcancel', cancel)
  }
}

/**
 * Focus a tapped text box without iOS sliding the whole page up to show it.
 * Returns whether it took focus.
 *
 * iOS reads where the box is as it takes focus. For that one moment the box is
 * placed far above the screen, where there is nothing to make room for. It must
 * run inside the tap, or iOS does not bring up the keyboard.
 */
export function focusWithoutPan(field: HTMLTextAreaElement, x: number, y: number): boolean {
  const caret = field.value ? textareaDropTargetAtPoint(field, x, y)?.offset : undefined
  if (!focusOutOfSight(field)) return false
  if (caret !== undefined) field.setSelectionRange(caret, caret)
  // The browser sends no mouse events for a tap that was taken over. Open menus close on them.
  const at = { bubbles: true, cancelable: true, clientX: x, clientY: y }
  field.dispatchEvent(new MouseEvent('mousedown', at))
  field.dispatchEvent(new MouseEvent('mouseup', at))
  field.click()
  return true
}
