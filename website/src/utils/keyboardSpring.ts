/**
 * The curve the phone's keyboard moves on: a spring that never overshoots.
 * Position and speed are known at any time, so a motion that turns round halfway
 * carries on from where it is, at the speed it has.
 */
export interface Spring { from: number; to: number; velocity: number; rate: number }

/** Where the spring is after `ms`. */
export function springAt({ from, to, velocity, rate }: Spring, ms: number): number {
  const t = Math.max(0, ms) / 1000
  const away = from - to
  return to + (away + (velocity + rate * away) * t) * Math.exp(-rate * t)
}

/** How fast it moves after `ms`, in px per second. */
export function springVelocity({ from, to, velocity, rate }: Spring, ms: number): number {
  const t = Math.max(0, ms) / 1000
  return (velocity - rate * (velocity + rate * (from - to)) * t) * Math.exp(-rate * t)
}

const FRAME_MS = 1000 / 60
const LONGEST_MS = 800

/** One position per 60 Hz frame, from the start until it is within half a pixel of the end. */
export function springFrames(spring: Spring): { positions: number[]; duration: number } {
  const positions = [spring.from]
  let previous = spring.from
  for (let ms = FRAME_MS; ms < LONGEST_MS; ms += FRAME_MS) {
    const at = springAt(spring, ms)
    if (Math.abs(at - spring.to) < 0.5 && Math.abs(at - previous) < 0.5) break
    positions.push(at)
    previous = at
  }
  positions.push(spring.to)
  return { positions, duration: (positions.length - 1) * FRAME_MS }
}
