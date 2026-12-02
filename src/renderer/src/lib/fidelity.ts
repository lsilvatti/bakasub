import type { TFunction } from 'i18next'

/**
 * "Fidelity" is the temperature as people understand it: three points, each a fixed value.
 * A preset saved with another value (an older one, an import) shows the nearest point and keeps
 * its exact number until the person picks a point.
 */
export const FIDELITY_POINTS = [
  { key: 'faithful', temperature: 0.2 },
  { key: 'balanced', temperature: 0.4 },
  { key: 'free', temperature: 0.8 }
] as const

export type FidelityKey = (typeof FIDELITY_POINTS)[number]['key']

/** The point closest to `temperature`; a tie goes to the more faithful one. */
export function nearestFidelity(temperature: number): FidelityKey {
  let best: (typeof FIDELITY_POINTS)[number] = FIDELITY_POINTS[1]
  let gap = Infinity
  for (const point of FIDELITY_POINTS) {
    const d = Math.abs(point.temperature - temperature)
    if (d < gap - 1e-9) {
      best = point
      gap = d
    }
  }
  return best.key
}

export const fidelityLabel = (temperature: number, t: TFunction): string =>
  t(`fidelity.${nearestFidelity(temperature)}`)
