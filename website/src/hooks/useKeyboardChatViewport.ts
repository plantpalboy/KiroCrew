import { createContext, useEffect, type RefObject } from 'react'
import { useReducedMotion } from 'framer-motion'
import { useIsTouchDevice } from './useIsTouchDevice'
import { DEFAULT_BOTTOM_THRESHOLD } from './virtualizer/FollowController'
import { deepActiveElement, isTypingElement } from '../utils/editableTarget'
import { focusWithoutPan, watchFieldTaps } from '../utils/focusWithoutPan'
import { springAt, springFrames, springVelocity, type Spring } from '../utils/keyboardSpring'
import { safeGetItem, safeSetItem } from '../utils/safeStorage'

export const KeyboardChatViewportContext = createContext(false)
// Leave some space above the keyboard when there is room in portrait.
const KEYBOARD_CLEARANCE_PX = 20
// A visible area this much shorter than the resting one has a keyboard over it.
const KEYBOARD_MIN_PX = 80
// The spring rate of the iOS keyboard, measured at 60 fps.
const KEYBOARD_RATE = 23
// The keyboard's own Done key tells the page only once the keyboard is well on
// its way down. Set off at speed to catch up: a share of the distance per second.
const CATCH_UP_RATE = 32
const CATCH_UP_START = 12
const TAP_BLUR_MS = 500
// The phone reports the new size this long after the keyboard starts to move.
const REPORT_LAG_MS = 67
const LONGEST_LEAD_MS = 150
// A tapped field whose keyboard has not shown by now has a hardware keyboard.
const EXPECT_MS = 700
// While the pane is held above a keyboard, look again this often: the phone can
// put the keyboard away without a last event.
const RECHECK_MS = 250
const KEYBOARD_LS_KEY = 'mc-keyboard-size'

/** The last keyboard at one viewport width: its height, and how long after the tap it moved. */
interface SeenKeyboard { height: number; lead: number }

function readAllSeen(): Record<string, SeenKeyboard | undefined> {
  try { return JSON.parse(safeGetItem(KEYBOARD_LS_KEY) ?? '{}') ?? {} } catch { return {} }
}

function readSeen(width: number): SeenKeyboard | undefined {
  const seen = readAllSeen()[Math.round(width)]
  return seen && seen.height > KEYBOARD_MIN_PX && seen.lead >= 0 ? seen : undefined
}

function writeSeen(width: number, seen: SeenKeyboard | undefined): void {
  safeSetItem(KEYBOARD_LS_KEY, JSON.stringify({ ...readAllSeen(), [Math.round(width)]: seen }))
}

function isLandscape(): boolean {
  // The keyboard can make a portrait viewport wider than it is tall.
  const type = window.screen.orientation?.type
  if (type) return type.startsWith('landscape')
  if (typeof window.orientation === 'number') return Math.abs(window.orientation) === 90
  return window.screen.width > window.screen.height
}

interface Motion {
  spring: Spring
  /** The pane's laid-out height, which stays put while the parts slide. */
  tall: number
  /** When it set off, on the page's clock. */
  startedAt: number
  animations: Animation[]
  /** The messages' scroll offset at `tall`, and what it would be in a pane `h` tall. */
  scrollTop: number
  scrollAt: (h: number) => number
}

/**
 * Keep the message list and composer above the keyboard, and move them with it.
 *
 * The pane is laid out once per keyboard move, at the taller of the two heights.
 * The composer and the messages then slide on the compositor, so nothing is laid
 * out again until they arrive. The pane has a height of its own only while a
 * field in it has focus or it is moving. At rest the stylesheet decides, so no
 * missed event can leave a gap below the composer.
 */
export function useKeyboardChatViewport(slot: RefObject<HTMLElement | null>, pane: RefObject<HTMLElement | null>): boolean {
  const touch = useIsTouchDevice()
  const reduced = useReducedMotion()
  const enabled = touch && typeof window !== 'undefined' && !!window.visualViewport

  useEffect(() => {
    const outer = slot.current
    const inner = pane.current
    const vv = window.visualViewport
    if (!enabled || !outer || !inner || !vv) return
    let started = false
    let closing = false
    let frame = 0
    let recheck = 0
    let width = 0
    let slotHeight = 0
    let viewportWidth = vv.width
    let viewportBottom = vv.offsetTop + vv.height
    let viewportMoved = false
    let restingViewportHeight = vv.height
    let target = 0
    let motion: Motion | undefined
    // The keyboard a tap is about to bring up, until the phone reports it.
    let expected: (SeenKeyboard & { since: number }) | undefined
    let tappedAt = 0
    let movedAt = 0
    let lead = 0
    let touchedAt = -Infinity
    let remembered = ''

    const messages = () => inner.querySelector<HTMLElement>('[data-keyboard-messages]')
    const dock = () => inner.querySelector<HTMLElement>('[data-keyboard-dock]')
    const isFocused = () => outer.contains(document.activeElement) && isTypingElement(deepActiveElement())
    // Use whole pixels to match the message list's clientHeight.
    const setHeight = (value: number) => { inner.style.height = `${Math.round(value)}px` }

    /** Keep the size of the keyboard on screen for the next tap. */
    const remember = () => {
      const height = restingViewportHeight - vv.height
      if (!isFocused() || height <= KEYBOARD_MIN_PX) return
      const size = `${vv.width} ${height} ${lead}`
      if (size === remembered) return
      remembered = size
      writeSeen(vv.width, { height, lead })
    }
    /** The height on screen, and how fast it is changing. */
    const shown = () => {
      if (!motion) return { at: target, velocity: 0 }
      const ms = performance.now() - motion.startedAt
      return { at: Math.min(motion.tall, springAt(motion.spring, ms)), velocity: springVelocity(motion.spring, ms) }
    }
    const clearMotion = () => {
      if (!motion) return
      for (const animation of motion.animations) {
        animation.onfinish = null
        animation.cancel()
      }
      motion = undefined
      const list = messages()
      for (const el of [list, dock()]) if (el) el.style.translate = ''
      if (list?.parentElement) list.parentElement.style.overflow = ''
    }
    /** Lay the pane out at its final height, with nothing left sliding. */
    const settle = () => {
      const list = messages()
      const top = list && motion ? list.scrollTop + motion.scrollAt(target) - motion.scrollTop : undefined
      clearMotion()
      if (isFocused()) setHeight(target)
      else inner.style.height = ''
      if (list && top !== undefined && Math.abs(list.scrollTop - top) >= 0.5) list.scrollTop = top
      remember()
      watch()
    }
    /** How far the messages would be scrolled in a pane of any height. */
    const scrollPlan = (list: HTMLElement, at: number, next: number): Motion['scrollAt'] => {
      if (motion) {
        // The reader may have scrolled, or a reply grown, since the last plan.
        const { scrollAt, scrollTop } = motion
        const moved = list.scrollTop - scrollTop
        return h => Math.max(0, scrollAt(h) + moved)
      }
      const before = list.scrollTop
      const distance = list.scrollHeight - list.clientHeight - before
      const above = at - list.clientHeight
      let content = list.scrollHeight + above
      if (list.scrollHeight <= list.clientHeight + 1) {
        // Nothing to scroll yet. Only a shorter pane can tell how tall the messages are.
        if (next >= at) return () => 0
        const { height } = inner.style
        setHeight(next)
        content = list.scrollHeight > list.clientHeight + 1 ? list.scrollHeight + above : next
        inner.style.height = height
      }
      if (distance <= DEFAULT_BOTTOM_THRESHOLD) return h => Math.max(0, content - distance - h)
      return h => Math.min(before, Math.max(0, content - h))
    }
    const slide = (next: number, startedAt: number) => {
      const list = messages()
      const box = dock()
      const from = shown()
      target = next
      // A tap in the page takes the focus first, and the keyboard follows it.
      const late = next > from.at && performance.now() - touchedAt > TAP_BLUR_MS
      if (late && !motion) from.velocity = (next - from.at) * CATCH_UP_START
      const rate = late ? CATCH_UP_RATE : KEYBOARD_RATE
      if (!box || typeof box.animate !== 'function') { settle(); return }
      const tall = Math.max(from.at, next, motion?.tall ?? 0)
      const plan = list ? scrollPlan(list, from.at, next) : () => 0
      clearMotion()
      setHeight(tall)
      if (list) {
        list.scrollTop = plan(tall)
        // The messages slide up under the header, never over it.
        if (list.parentElement) list.parentElement.style.overflow = 'clip'
      }
      const scrollTop = list?.scrollTop ?? 0
      const spring: Spring = { from: from.at, to: next, velocity: from.velocity, rate }
      const { positions, duration } = springFrames(spring)
      const move = (el: HTMLElement, offset: (h: number) => number) => {
        const frames = positions.map(h => `0px ${offset(Math.min(h, tall)).toFixed(2)}px`)
        // The end position is the element's own, so it holds even if the finish is never heard.
        el.style.translate = frames[frames.length - 1]
        const animation = el.animate({ translate: frames }, { duration, easing: 'linear', fill: 'backwards' })
        // Tie it to the clock: however late the phone draws the first frame, it shows
        // where the keyboard is by then.
        animation.startTime = startedAt
        return animation
      }
      const animations = [move(box, h => h - tall)]
      if (list) animations.push(move(list, h => scrollTop - plan(h)))
      animations[0].onfinish = settle
      motion = { spring, tall, startedAt, animations, scrollTop, scrollAt: plan }
      watch()
    }
    const measure = () => {
      if (!started) return
      const rect = outer.getBoundingClientRect()
      const widthChanged = Math.abs(width - rect.width) >= 0.5
      const bottom = vv.offsetTop + vv.height
      // Some phones lay the page out for the keyboard first, and send the event later.
      const relaid = Math.abs(rect.height - slotHeight) >= KEYBOARD_MIN_PX
      if (relaid) movedAt ||= performance.now()
      slotHeight = rect.height
      viewportMoved ||= relaid || bottom !== viewportBottom
      viewportBottom = bottom
      if (Math.abs((vv.scale ?? 1) - 1) > 0.01) {
        // Pinch zoom also shrinks the view. Let the browser handle it.
        clearMotion()
        inner.style.height = ''
        target = inner.getBoundingClientRect().height
        viewportMoved = false
        return
      }
      if (Math.abs(viewportWidth - vv.width) >= 0.5) {
        // The viewport and page can finish rotating in different frames.
        restingViewportHeight = vv.height
        viewportWidth = vv.width
        expected = undefined
      }
      restingViewportHeight = Math.max(restingViewportHeight, vv.height)
      const css = getComputedStyle(outer)
      const naturalBottom = rect.bottom - (parseFloat(css.borderBottomWidth) || 0) - (parseFloat(css.paddingBottom) || 0)
      const focused = isFocused()
      let keyboardOpen = focused && restingViewportHeight - vv.height > KEYBOARD_MIN_PX
      let visibleBottom = bottom
      if (keyboardOpen) {
        if (tappedAt) {
          lead = Math.min(LONGEST_LEAD_MS, Math.max(0, Math.round(movedAt - tappedAt - REPORT_LAG_MS)))
          remember()
        }
        tappedAt = 0
        expected = undefined
      } else if (expected && performance.now() - expected.since < EXPECT_MS) {
        keyboardOpen = true
        visibleBottom = vv.offsetTop + restingViewportHeight - expected.height
      } else if (expected) {
        // No keyboard came: a hardware one is attached. Do not guess again.
        writeSeen(vv.width, undefined)
        remembered = ''
        expected = undefined
        tappedAt = 0
        viewportMoved = true
      }
      // A shorter page after rotation must not keep the gap after blur.
      const clearance = !isLandscape() && keyboardOpen ? KEYBOARD_CLEARANCE_PX : 0
      if (!focused) restingViewportHeight = vv.height
      // After blur, the visible viewport can still have the old landscape height.
      const availableBottom = focused ? Math.min(naturalBottom, visibleBottom) : naturalBottom
      const next = Math.max(0, availableBottom - inner.getBoundingClientRect().top - clearance)
      width = rect.width
      if (Math.abs(next - target) < 0.5 && !widthChanged) {
        if (!motion) settle()
        return
      }
      // Smooth big keyboard jumps, and let a running motion use the latest height.
      const animated = !reduced && !widthChanged && (motion || closing || expected || (viewportMoved && Math.abs(next - target) >= KEYBOARD_MIN_PX))
      viewportMoved = false
      closing = false
      if (animated) {
        slide(next, expected && !motion ? expected.since + expected.lead : performance.now())
      } else {
        clearMotion()
        target = next
        settle()
      }
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; measure() })
    }
    /** Look again now and then, but only while the pane is moving or held above a keyboard. */
    const watch = () => {
      const held = !!motion || (isFocused() && target < outer.getBoundingClientRect().height - 0.5)
      if (held && !recheck) {
        recheck = window.setInterval(() => {
          if (motion?.animations[0].playState === 'finished') settle()
          measure()
        }, RECHECK_MS)
      } else if (!held && recheck) {
        window.clearInterval(recheck)
        recheck = 0
      }
    }
    const focus = () => {
      if (!isTypingElement(deepActiveElement())) return
      closing = false
      if (!inner.style.height) {
        // Start from the height on screen before handling keyboard resizes.
        // A rotation before the first focus changes the resting viewport height.
        if (Math.abs(viewportWidth - vv.width) >= 0.5) restingViewportHeight = vv.height
        started = true
        const slotNow = outer.getBoundingClientRect()
        width = slotNow.width
        slotHeight = slotNow.height
        viewportWidth = vv.width
        target = inner.getBoundingClientRect().height
        setHeight(target)
      }
      schedule()
    }
    const blur = () => {
      // Focus can leave before the browser starts its keyboard resize.
      closing = true
      expected = undefined
      tappedAt = 0
      schedule()
    }
    const unwatchTaps = watchFieldTaps(inner, '[data-composer-input]', (field, x, y) => {
      if (restingViewportHeight - vv.height <= KEYBOARD_MIN_PX) {
        const seen = readSeen(vv.width)
        tappedAt = performance.now()
        movedAt = 0
        lead = seen?.lead ?? 0
        expected = seen && { ...seen, since: tappedAt }
      }
      if (!focusWithoutPan(field, x, y)) {
        expected = undefined
        tappedAt = 0
        return false
      }
      if (expected) measure()
      return true
    })
    const resized = () => { movedAt ||= performance.now(); schedule() }
    const touched = () => { touchedAt = performance.now() }
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(outer)
    outer.addEventListener('focusin', focus)
    outer.addEventListener('focusout', blur)
    window.addEventListener('touchend', touched, { capture: true, passive: true })
    vv.addEventListener('resize', resized)
    vv.addEventListener('scroll', schedule)
    window.addEventListener('resize', schedule)
    window.addEventListener('orientationchange', schedule)
    window.addEventListener('pageshow', schedule)
    document.addEventListener('visibilitychange', schedule)
    window.screen.orientation?.addEventListener('change', schedule)
    if (outer.contains(document.activeElement)) focus()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      if (recheck) window.clearInterval(recheck)
      clearMotion()
      unwatchTaps()
      observer?.disconnect()
      inner.style.height = ''
      outer.removeEventListener('focusin', focus)
      outer.removeEventListener('focusout', blur)
      window.removeEventListener('touchend', touched, { capture: true })
      vv.removeEventListener('resize', resized)
      vv.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('orientationchange', schedule)
      window.removeEventListener('pageshow', schedule)
      document.removeEventListener('visibilitychange', schedule)
      window.screen.orientation?.removeEventListener('change', schedule)
    }
  }, [slot, pane, enabled, reduced])

  return enabled
}
