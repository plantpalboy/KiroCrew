import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { focusWithoutPan, takeover, watchFieldTaps } from './focusWithoutPan'

describe('focusing a tapped field without moving the page', () => {
  let field: HTMLTextAreaElement
  let onTap: ReturnType<typeof vi.fn<(field: HTMLTextAreaElement, x: number, y: number) => boolean>>
  let stop = () => {}
  const watch = (ios = true) => {
    vi.stubGlobal('CSS', { supports: () => ios })
    stop = watchFieldTaps(document.body, '[data-mine]', onTap)
  }
  beforeEach(() => {
    vi.useFakeTimers()
    onTap = vi.fn(() => true)
    field = document.createElement('textarea')
    field.dataset.mine = ''
    document.body.append(field)
  })
  afterEach(() => {
    stop()
    takeover.waiting?.stop()
    takeover.waiting = undefined
    takeover.trusted = true
    document.body.replaceChildren()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  function press(target: HTMLElement, { dx = 0, held = 50, fingers = 1 } = {}) {
    const at = (x: number) => ({ clientX: x, clientY: 20 })
    const send = (type: string, timeStamp: number, lists: object) => {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), lists)
      Object.defineProperty(event, 'timeStamp', { value: timeStamp })
      target.dispatchEvent(event)
      return event
    }
    send('touchstart', 1000, { touches: Array.from({ length: fingers }, () => at(10)) })
    return send('touchend', 1000 + held, { touches: [], changedTouches: [at(10 + dx)] })
  }

  it('takes over a plain tap', () => {
    watch()
    expect(press(field).defaultPrevented).toBe(true)
    expect(onTap).toHaveBeenCalledExactlyOnceWith(field, 10, 20)
  })

  it.each([
    ['a scroll', { dx: 30 }],
    ['a long press', { held: 600 }],
    ['two fingers', { fingers: 2 }],
  ])('leaves %s to the phone', (_name, how) => {
    watch()
    expect(press(field, how).defaultPrevented).toBe(false)
    expect(onTap).not.toHaveBeenCalled()
  })

  it('leaves a field that has focus, is read-only, is not a text box or is another one to the phone', () => {
    watch()
    field.focus()
    press(field)
    field.blur()
    field.readOnly = true
    press(field)
    const button = document.createElement('button')
    const other = document.createElement('textarea')
    document.body.append(button, other)
    press(button)
    press(other)
    expect(onTap).not.toHaveBeenCalled()
  })

  it('does nothing in browsers that do not pan', () => {
    watch(false)
    expect(press(field).defaultPrevented).toBe(false)
    expect(onTap).not.toHaveBeenCalled()
  })

  it('is out of sight only while it takes focus, and still gets its mouse events', () => {
    let seen = ''
    const sent: string[] = []
    field.addEventListener('focus', () => { seen = field.style.transform })
    // As a menu that closes on a press outside it listens.
    for (const type of ['mousedown', 'mouseup', 'click']) document.addEventListener(type, () => sent.push(type), { once: true })
    focusWithoutPan(field, 10, 20)
    expect(document.activeElement).toBe(field)
    expect(seen).toContain('-2000px')
    expect(sent).toEqual(['mousedown', 'mouseup', 'click'])
    vi.advanceTimersToNextFrame()
    expect(field.style.transform).toBe('')
  })

  describe('when the phone does not play along', () => {
    /** A view that a keyboard makes shorter, and a finger on the field as the phone would treat it. */
    const view = Object.assign(new EventTarget(), { height: 800, scale: 1 })
    const keyboard = (up: boolean) => { view.height = up ? 460 : 800; view.dispatchEvent(new Event('resize')) }
    const tap = () => {
      const taken = press(field).defaultPrevented
      if (!taken) field.focus()
      return taken
    }
    beforeEach(() => {
      view.height = 800
      vi.stubGlobal('visualViewport', view)
      vi.stubGlobal('CSS', { supports: () => true })
      stop = watchFieldTaps(document.body, '[data-mine]', focusWithoutPan)
    })

    it('hands the same tap on when the field does not take focus, and takes no more', () => {
      const clicked = vi.fn()
      field.addEventListener('click', clicked)
      const focus = vi.spyOn(field, 'focus').mockImplementation(() => {})
      const first = press(field)
      expect(first.defaultPrevented).toBe(false)
      expect(field.style.transform).toBe('')
      expect(clicked).not.toHaveBeenCalled()
      // The phone's own focus works.
      focus.mockRestore()
      field.focus()
      expect(document.activeElement).toBe(field)
      field.blur()
      expect(tap()).toBe(false)
      expect(document.activeElement).toBe(field)
    })

    it('loses one tap at most when no keyboard follows', () => {
      expect(tap()).toBe(true)
      vi.advanceTimersByTime(200)
      const left = vi.fn()
      field.addEventListener('blur', left)
      // The next tap starts from no focus, so the phone brings the keyboard up itself.
      expect(tap()).toBe(false)
      expect(left).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(field)
      field.blur()
      expect(tap()).toBe(false)
    })

    it('takes no more after a tap elsewhere, when no keyboard followed', () => {
      tap()
      vi.advanceTimersByTime(500)
      field.blur()
      press(document.body)
      expect(tap()).toBe(false)
    })

    it('goes on taking taps while the keyboard comes', () => {
      expect(tap()).toBe(true)
      vi.advanceTimersByTime(120)
      keyboard(true)
      vi.advanceTimersByTime(2000)
      field.blur()
      keyboard(false)
      expect(tap()).toBe(true)
    })

    it('does not wait for a keyboard that another field already has up', () => {
      const other = document.createElement('input')
      document.body.append(other)
      other.focus()
      expect(tap()).toBe(true)
      vi.advanceTimersByTime(2000)
      field.blur()
      expect(tap()).toBe(true)
    })
  })
})
