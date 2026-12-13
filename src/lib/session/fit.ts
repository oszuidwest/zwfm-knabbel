export interface Fit {
  /** Font size in pixels. */
  size: number
  /** False when even the smallest size overflows; the text then scrolls. */
  fits: boolean
}

/**
 * Finds the largest font size at which the text fits the available height,
 * between `min` and `max`, so a reader never has to scroll. `measure` returns
 * the text's height at a given size.
 */
export function fitFontSize(
  measure: (size: number) => number,
  available: number,
  min: number,
  max: number
): Fit {
  if (measure(min) > available) return { size: min, fits: false }
  let low = min
  let high = max
  // Half a pixel is finer than anyone can see.
  while (high - low > 0.5) {
    const mid = (low + high) / 2
    if (measure(mid) <= available) low = mid
    else high = mid
  }
  return { size: Math.floor(low), fits: true }
}
