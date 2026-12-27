import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { takeover } from '../utils/focusWithoutPan'
import { useKeyboardChatViewport } from './useKeyboardChatViewport'

const motion = vi.hoisted(() => ({ touch: true, reduced: false, animations: [] as SlideStub[] }))
vi.mock('./useIsTouchDevice', () => ({ useIsTouchDevice: () => motion.touch }))
vi.mock('framer-motion', async importOriginal => ({
  ...await importOriginal<typeof import('framer-motion')>(),
  useReducedMotion: () => motion.reduced,
}))

const px = (translate?: string) => parseFloat(translate?.split(' ')[1] ?? '0') || 0

/** A slide of one element, on the page's clock. */
class SlideStub {
  startTime = 0
  playState = 'running'
  onfinish: (() => void) | null = null
  cancel = vi.fn(() => { this.playState = 'idle' })
  constructor(readonly el: HTMLElement, private frames: string[]) {}
  offset() {
    const at = Math.max(0, performance.now() - this.startTime) / (1000 / 60)
    return px(this.frames[Math.min(this.frames.length - 1, Math.round(at))])
  }
  finish() {
    if (this.playState !== 'running') return
    this.playState = 'finished'
    this.onfinish?.()
  }
}
const running = (el: Element | null) => motion.animations.filter(a => a.el === el && a.playState === 'running').at(-1)

class LayoutObserver {
  static instances: LayoutObserver[] = []
  targets = new Set<Element>()
  constructor(private callback: ResizeObserverCallback) { LayoutObserver.instances.push(this) }
  observe(target: Element) { this.targets.add(target) }
  disconnect() { this.targets.clear() }
  deliver(target: Element) { if (this.targets.has(target)) this.callback([], this as unknown as ResizeObserver) }
}

describe('shared chat keyboard viewport', () => {
  let originalViewport: PropertyDescriptor | undefined
  let viewport: EventTarget & { width: number; height: number; offsetTop: number; scale: number }
  let orientation: EventTarget & { type: string; angle: number }
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T20:00:00Z'))
    motion.touch = true
    motion.reduced = false
    motion.animations = []
    LayoutObserver.instances = []
    vi.stubGlobal('ResizeObserver', LayoutObserver)
    orientation = Object.assign(new EventTarget(), { type: 'portrait-primary', angle: 0 })
    vi.stubGlobal('screen', { orientation })
    localStorage.clear()
    Element.prototype.animate = function (this: HTMLElement, frames: { translate: string[] }) {
      const slide = new SlideStub(this, frames.translate)
      motion.animations.push(slide)
      return slide as unknown as Animation
    } as unknown as typeof Element.prototype.animate
    originalViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport')
    viewport = Object.assign(new EventTarget(), { width: 390, height: 659, offsetTop: 0, scale: 1 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  })
  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
    delete (Element.prototype as { animate?: unknown }).animate
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    if (originalViewport) Object.defineProperty(window, 'visualViewport', originalViewport)
    else delete (window as { visualViewport?: VisualViewport }).visualViewport
    vi.useRealTimers()
  })
  const frame = () => act(() => vi.advanceTimersToNextFrame())
  function mount(focusNow = true) {
    const outer = document.createElement('div')
    const inner = document.createElement('div')
    const field = document.createElement('textarea')
    field.dataset.composerInput = ''
    const list = document.createElement('div')
    const dock = document.createElement('div')
    list.setAttribute('data-keyboard-messages', '')
    dock.setAttribute('data-keyboard-dock', '')
    dock.append(field)
    inner.append(list, dock)
    outer.append(inner)
    document.body.append(outer)
    let naturalHeight = 617
    let width = 390
    vi.spyOn(outer, 'getBoundingClientRect').mockImplementation(() => DOMRect.fromRect({ y: 42, height: naturalHeight, width }))
    vi.spyOn(inner, 'getBoundingClientRect').mockImplementation(() => DOMRect.fromRect({ y: 42, height: parseFloat(inner.style.height) || naturalHeight, width }))
    const slot = { current: outer }
    const pane = { current: inner }
    const view = renderHook(() => useKeyboardChatViewport(slot, pane))
    if (focusNow) {
      act(() => field.focus())
      frame()
    }
    /** Where the composer's bottom edge shows, measured from the pane's top. */
    const height = () => {
      const slide = running(dock)
      return Math.round(inner.getBoundingClientRect().height + (slide ? slide.offset() : px(dock.style.translate)))
    }
    return { ...view, outer, inner, field, list, dock, height, resize: (h: number, w = width) => {
      naturalHeight = h
      width = w
      act(() => LayoutObserver.instances.forEach(observer => observer.deliver(outer)))
    } }
  }
  function viewportHeight(height: number) {
    act(() => { viewport.height = height; viewport.dispatchEvent(new Event('resize')) })
    frame()
  }
  const finishMotion = () => act(() => [...motion.animations].forEach(a => a.finish()))
  /** Let the slides run for `ms`. */
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms))
  function rotate(view: ReturnType<typeof mount>, landscape: boolean, viewportH: number, slotH: number, layoutFirst: boolean) {
    orientation.type = landscape ? 'landscape-primary' : 'portrait-primary'
    orientation.angle = landscape ? 90 : 0
    const width = landscape ? 844 : 390
    const viewportResize = () => { viewport.width = width; viewportHeight(viewportH) }
    if (layoutFirst) { view.resize(slotH, width); viewportResize() }
    else { viewportResize(); view.resize(slotH, width) }
    act(() => orientation.dispatchEvent(new Event('change')))
    frame()
    finishMotion()
  }

  for (const reduced of [false, true]) {
    for (const layoutFirst of [false, true]) {
      const events = layoutFirst ? 'layout first' : 'viewport first'
      it(`restores portrait after rotating with an open keyboard for three cycles (${events}, reduced=${reduced})`, () => {
        motion.reduced = reduced
        const view = mount()
        for (let cycle = 0; cycle < 3; cycle++) {
          act(() => view.field.focus())
          viewportHeight(394)
          view.resize(352)
          finishMotion()
          const portraitGap = 352 - view.height()
          rotate(view, true, 200, 158, layoutFirst)
          const landscapeGap = 158 - view.height()
          act(() => view.field.blur())
          viewportHeight(350)
          view.resize(308)
          finishMotion()
          const closedLandscape = view.height()
          // The width can turn back before the visible height catches up.
          rotate(view, false, 350, 617, layoutFirst)
          const returningPortrait = view.height()
          viewportHeight(659)
          finishMotion()
          expect({ cycle, portraitGap, landscapeGap, closedLandscape, returningPortrait, restoredPortrait: view.height() }).toEqual({
            cycle, portraitGap: 20, landscapeGap: 0, closedLandscape: 308, returningPortrait: 617, restoredPortrait: 617,
          })
        }
      })

      it(`restores portrait after repeated landscape focus and blur (${events}, reduced=${reduced})`, () => {
        motion.reduced = reduced
        const view = mount(false)
        for (let cycle = 0; cycle < 3; cycle++) {
          rotate(view, true, 350, 308, layoutFirst)
          act(() => view.field.focus())
          frame()
          viewportHeight(200)
          view.resize(158)
          finishMotion()
          const landscapeGap = 158 - view.height()
          act(() => view.field.blur())
          viewportHeight(350)
          view.resize(308)
          finishMotion()
          const closedLandscape = view.height()
          rotate(view, false, 350, 617, layoutFirst)
          const returningPortrait = view.height()
          viewportHeight(659)
          finishMotion()
          expect({ cycle, landscapeGap, closedLandscape, returningPortrait, restoredPortrait: view.height() }).toEqual({
            cycle, landscapeGap: 0, closedLandscape: 308, returningPortrait: 617, restoredPortrait: 617,
          })
        }
      })
    }
  }

  it('slides from where it is, with one layout per keyboard move', () => {
    const view = mount()
    for (let cycle = 0; cycle < 2; cycle++) {
      act(() => view.field.focus())
      viewportHeight(394)
      expect(view.height()).toBe(617)
      expect(view.inner.style.height).toBe('617px')
      advance(100)
      const halfway = view.height()
      expect(halfway).toBeGreaterThan(332)
      expect(halfway).toBeLessThan(617)
      // The page catching up with the keyboard changes nothing on screen.
      view.resize(352)
      expect(view.height()).toBe(halfway)
      expect(view.inner.style.height).toBe('617px')
      finishMotion()
      expect(view.inner.style.height).toBe('332px')
      expect(view.height()).toBe(332)
      act(() => view.field.blur())
      viewportHeight(659) // The page still has its keyboard-open height.
      expect(view.height()).toBe(332)
      advance(50)
      const leaving = view.height()
      view.resize(617)
      expect(Math.abs(view.height() - leaving)).toBeLessThan(20)
      finishMotion()
      expect(view.height()).toBe(617)
      expect(view.inner.style.height).toBe('')
    }
  })

  it('slides when the page is laid out for the keyboard before the event', () => {
    const view = mount()
    view.resize(352)
    expect(view.height()).toBe(617)
    advance(50)
    expect(view.height()).toBeLessThan(617)
    expect(view.height()).toBeGreaterThan(332)
    viewportHeight(394)
    finishMotion()
    expect(view.height()).toBe(332)
  })

  it('turns round halfway without a jump', () => {
    const view = mount()
    viewportHeight(394)
    advance(50)
    const before = view.height()
    advance(1000 / 60)
    const turned = view.height()
    const speed = (before - turned) / (1000 / 60)
    const turnedAt = performance.now()
    act(() => view.field.blur())
    viewportHeight(659)
    // It carries on at its speed for a moment, then comes back.
    expect(view.height()).toBeLessThan(turned)
    expect((turned - view.height()) / (performance.now() - turnedAt)).toBeLessThanOrEqual(speed)
    finishMotion()
    expect(view.height()).toBe(617)
  })

  it('leaves the pane to the stylesheet once the keyboard is gone', () => {
    const view = mount()
    viewportHeight(394)
    finishMotion()
    act(() => view.field.blur())
    viewportHeight(659)
    finishMotion()
    expect(view.inner.style.height).toBe('')
    expect(view.dock.style.translate).toBe('')
    expect(view.list.style.translate).toBe('')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('comes back down when the phone closes the keyboard without saying so', () => {
    const view = mount()
    viewportHeight(394)
    finishMotion()
    expect(view.height()).toBe(332)
    // The field keeps focus and no event is sent.
    viewport.height = 659
    act(() => vi.advanceTimersByTime(300))
    finishMotion()
    expect(view.height()).toBe(617)
  })

  it('settles a finished move whose finish was never heard', () => {
    const view = mount()
    viewportHeight(394)
    act(() => view.field.blur())
    frame()
    const slides = motion.animations.filter(a => a.playState === 'running')
    slides.forEach(a => { a.playState = 'finished' })
    expect(view.height()).toBe(617)
    act(() => vi.advanceTimersByTime(300))
    expect(view.inner.style.height).toBe('')
    expect(vi.getTimerCount()).toBe(0)
  })

  /** Give the list a scroll range of `content` px in the pane it sits in. */
  function scrollable(view: ReturnType<typeof mount>, content: number, top: number) {
    const paneHeight = () => parseFloat(view.inner.style.height) || 617
    let at = top
    const limit = () => Math.max(0, content - paneHeight())
    Object.defineProperties(view.list, {
      clientHeight: { get: paneHeight },
      scrollHeight: { get: () => Math.max(content, paneHeight()) },
      scrollTop: { get: () => (at = Math.min(at, limit())), set: (v: number) => { at = Math.min(Math.max(0, v), limit()) } },
    })
    return { shownTop: () => view.list.scrollTop - (running(view.list)?.offset() ?? px(view.list.style.translate)) }
  }

  it('keeps the newest message on the composer all the way', () => {
    const view = mount()
    const { shownTop } = scrollable(view, 5000, 5000 - 617)
    const gap = () => 5000 - shownTop() - view.height()
    viewportHeight(394)
    for (let i = 0; i < 12; i++) {
      expect(Math.abs(gap())).toBeLessThan(1)
      advance(1000 / 60)
    }
    finishMotion()
    expect(view.list.scrollTop).toBe(5000 - 332)
    act(() => view.field.blur())
    viewportHeight(659)
    expect(Math.abs(gap())).toBeLessThan(1)
    finishMotion()
    expect(view.list.scrollTop).toBe(5000 - 617)
  })

  it('keeps the row of someone reading further up where it is', () => {
    const view = mount()
    const { shownTop } = scrollable(view, 5000, 2000)
    viewportHeight(394)
    advance(100)
    expect(shownTop()).toBe(2000)
    finishMotion()
    expect(shownTop()).toBe(2000)
    act(() => view.field.blur())
    viewportHeight(659)
    finishMotion()
    expect(shownTop()).toBe(2000)
  })

  it('moves a short chat only by what no longer fits', () => {
    const view = mount()
    const { shownTop } = scrollable(view, 400, 0)
    viewportHeight(394)
    advance(50)
    expect(shownTop()).toBe(0)
    finishMotion()
    expect(shownTop()).toBe(400 - 332)
  })

  describe('on a phone that pans to a focused field', () => {
    beforeEach(() => {
      vi.stubGlobal('CSS', { supports: () => true })
      takeover.waiting?.stop()
      takeover.waiting = undefined
      takeover.trusted = true
    })
    function tap(field: HTMLElement) {
      const point = { clientX: 10, clientY: 10 }
      const touch = (type: string, lists: object) => act(() => { field.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), lists)) })
      touch('touchstart', { touches: [point] })
      touch('touchend', { touches: [], changedTouches: [point] })
    }

    it('starts with the keyboard once it has seen one', () => {
      const view = mount(false)
      tap(view.field)
      frame()
      expect(view.height()).toBe(617)
      expect(running(view.dock)).toBeUndefined()
      act(() => vi.advanceTimersByTime(100))
      viewportHeight(394)
      finishMotion()
      act(() => view.field.blur())
      viewportHeight(659)
      finishMotion()
      tap(view.field)
      expect(running(view.dock)).toBeDefined()
      const slides = motion.animations.length
      viewportHeight(394)
      expect(motion.animations).toHaveLength(slides)
      finishMotion()
      expect(view.height()).toBe(332)
    })

    it('stays where it is when the field does not take focus', () => {
      localStorage.setItem('mc-keyboard-size', JSON.stringify({ 390: { height: 265, lead: 0 } }))
      const view = mount(false)
      vi.spyOn(view.field, 'focus').mockImplementation(() => {})
      tap(view.field)
      act(() => vi.advanceTimersByTime(1000))
      expect(motion.animations).toHaveLength(0)
      expect(view.inner.style.height).toBe('')
    })

    it('sets off when the keyboard does, not before', () => {
      localStorage.setItem('mc-keyboard-size', JSON.stringify({ 390: { height: 265, lead: 60 } }))
      const view = mount(false)
      tap(view.field)
      advance(55)
      expect(view.height()).toBe(617)
      advance(25)
      expect(view.height()).toBeLessThan(617)
      expect(view.height()).toBeGreaterThan(570)
    })

    it('times the keyboard by the page layout when that comes before the event', () => {
      const view = mount(false)
      act(() => vi.advanceTimersByTime(1000))
      tap(view.field)
      act(() => vi.advanceTimersByTime(107))
      view.resize(352)
      act(() => vi.advanceTimersByTime(60))
      viewportHeight(394)
      expect(JSON.parse(localStorage.getItem('mc-keyboard-size')!)).toEqual({ 390: { height: 265, lead: 40 } })
    })

    it('goes back down and stops guessing when a hardware keyboard is attached', () => {
      localStorage.setItem('mc-keyboard-size', JSON.stringify({ 390: { height: 265, lead: 0 } }))
      const view = mount(false)
      tap(view.field)
      finishMotion()
      expect(view.height()).toBe(332)
      act(() => vi.advanceTimersByTime(1000))
      finishMotion()
      expect(view.height()).toBe(617)
      act(() => view.field.blur())
      frame()
      tap(view.field)
      expect(running(view.dock)).toBeUndefined()
    })
  })

  it('follows native small steps without a second animation', () => {
    const view = mount()
    for (const height of [630, 600, 570, 540, 510, 480, 450, 420, 394]) {
      viewportHeight(height)
      expect(view.inner.style.height).toBe(`${height - 42 - (659 - height > 80 ? 20 : 0)}px`)
    }
    expect(motion.animations).toHaveLength(0)
  })

  it('applies reduced motion immediately while retaining a shared viewport', () => {
    motion.reduced = true
    const view = mount()
    viewportHeight(394)
    expect(view.inner.style.height).toBe('332px')
    expect(motion.animations).toHaveLength(0)
  })

  it('leaves desktop layout to the existing shell', () => {
    motion.touch = false
    const view = mount()
    viewportHeight(394)
    expect(view.result.current).toBe(false)
    expect(view.inner.style.height).toBe('')
  })

  it('accounts for native pan and recovers after pinch zoom ends', () => {
    motion.reduced = true
    const view = mount()
    viewport.offsetTop = 165
    viewportHeight(394)
    expect(view.inner.style.height).toBe('497px')
    viewport.scale = 2
    viewport.width = 195
    viewportHeight(200)
    expect(view.inner.style.height).toBe('')
    viewport.scale = 1
    viewport.width = 390
    viewport.offsetTop = 0
    viewportHeight(394)
    expect(view.inner.style.height).toBe('332px')
  })

  it('uses the page height after blur even if the visible viewport has not expanded', () => {
    motion.reduced = true
    const view = mount()
    viewportHeight(394)
    view.resize(352)
    act(() => view.field.blur())
    view.resize(617)
    frame()
    expect(view.height()).toBe(617)
    const button = document.createElement('button')
    view.inner.append(button)
    act(() => button.focus())
    frame()
    expect(view.height()).toBe(617)
  })

  for (const reduced of [false, true]) {
    it(`clears the gap after blur even when the page stays shorter for three cycles (reduced=${reduced})`, () => {
      motion.reduced = reduced
      const view = mount()
      for (let cycle = 0; cycle < 3; cycle++) {
        act(() => view.field.focus())
        viewportHeight(394)
        view.resize(352)
        finishMotion()
        expect(view.height()).toBe(332)
        act(() => view.field.blur())
        viewportHeight(659)
        finishMotion()
        expect(view.height()).toBe(352)
        // Browser chrome can leave a different resting height after rotation.
        view.resize(500)
        finishMotion()
        expect(view.height()).toBe(500)
      }
    })
  }

  for (const focusButton of [false, true]) {
    it(`starts closing at blur, before the keyboard resizes (focus button=${focusButton})`, () => {
      const view = mount()
      viewportHeight(394)
      finishMotion()
      expect(view.height()).toBe(332)
      if (focusButton) {
        const button = document.createElement('button')
        view.inner.append(button)
        act(() => button.focus())
      } else {
        act(() => view.field.blur())
      }
      frame()
      expect(view.height()).toBe(332)
      advance(50)
      expect(view.height()).toBeGreaterThan(400)
      viewportHeight(659)
      finishMotion()
      expect(view.height()).toBe(617)
    })
  }

  it('updates the gap on screen orientation events before the viewport resizes', () => {
    motion.reduced = true
    const view = mount()
    viewportHeight(394)
    expect(view.height()).toBe(332)
    orientation.type = 'landscape-primary'
    act(() => orientation.dispatchEvent(new Event('change')))
    frame()
    expect(view.height()).toBe(352)
    orientation.type = 'portrait-primary'
    act(() => orientation.dispatchEvent(new Event('change')))
    frame()
    expect(view.height()).toBe(332)
  })

  it('uses the legacy orientation angle when the screen orientation API is missing', () => {
    motion.reduced = true
    vi.stubGlobal('screen', { width: 390, height: 844 })
    vi.stubGlobal('orientation', 0)
    const view = mount()
    viewportHeight(394)
    expect(view.height()).toBe(332)
    vi.stubGlobal('orientation', 90)
    act(() => window.dispatchEvent(new Event('orientationchange')))
    frame()
    expect(view.height()).toBe(352)
    vi.stubGlobal('orientation', 0)
    act(() => window.dispatchEvent(new Event('orientationchange')))
    frame()
    expect(view.height()).toBe(332)
  })

  it('keeps the keyboard gap when only the pane width changes, then releases it on close', () => {
    motion.reduced = true
    const view = mount()
    viewportHeight(394)
    view.resize(352)
    for (const width of [300, 390]) {
      view.resize(352, width)
      expect(view.inner.style.height).toBe('332px')
    }
    act(() => view.field.blur())
    viewportHeight(659)
    expect(view.inner.style.height).toBe('')
    expect(view.height()).toBe(352)
    view.resize(617)
    expect(view.height()).toBe(617)
  })

  it('adds no keyboard gap when the device rotates before the first focus', () => {
    motion.reduced = true
    const view = mount(false)
    orientation.type = 'landscape-primary'
    viewport.width = 844
    viewport.height = 350
    view.resize(308, 844)
    act(() => view.field.focus())
    frame()
    expect(view.inner.style.height).toBe('308px')
    viewportHeight(200)
    expect(view.inner.style.height).toBe('158px')
  })

  it('cancels motion after a viewport width change reaches the layout and releases height on unmount', () => {
    const view = mount()
    viewportHeight(394)
    const opening = motion.animations[0]
    orientation.type = 'landscape-primary'
    viewport.width = 844
    viewportHeight(394)
    view.resize(352, 844)
    expect(opening.cancel).toHaveBeenCalled()
    expect(view.inner.style.height).toBe('352px')
    view.unmount()
    expect(view.inner.style.height).toBe('')
    expect(LayoutObserver.instances.every(observer => observer.targets.size === 0)).toBe(true)
  })
})
