/** `23.976` and `23.98` are the same rate. The epsilon keeps an exact 0.01 inside the tolerance. */
const TOLERANCE = 0.01 + 1e-9

const isRate = (fps: number | undefined): fps is number =>
  fps !== undefined && Number.isFinite(fps) && fps > 0

/**
 * Whether two frame rates differ enough to warn. A side without a rate says nothing, and equal
 * rates do not mean the timing matches (another cut or opening also shifts it).
 */
export const frameRatesDiffer = (a: number | undefined, b: number | undefined): boolean =>
  isRate(a) && isRate(b) && Math.abs(a - b) > TOLERANCE
