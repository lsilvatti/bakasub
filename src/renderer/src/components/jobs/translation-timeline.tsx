import type { TimelineRange, TranslationTimeline as Timeline } from '@shared/ipc-contract'
import { cn } from '@renderer/lib/utils'

type Layer = 'cached' | 'translated' | 'active' | 'failed'

/** Paint order: the later layer wins (in flight covers "to do", a failure covers everything). */
const LAYERS: readonly { key: Layer; className: string }[] = [
  { key: 'cached', className: 'bg-violet/45' },
  { key: 'translated', className: 'bg-primary' },
  { key: 'active', className: 'bg-primary/45 motion-safe:animate-pulse' },
  { key: 'failed', className: 'bg-destructive' }
]

const pct = (n: number, total: number): string => `${(n / total) * 100}%`

/**
 * The whole episode in timestamp order: cache, lines back from the AI, the chunks in flight (one
 * per lane) and the failures. Thin cuts mark where the file was split into lanes, so each segment
 * fills on its own. No legend: the counts live in the text around the bar, and the accessible
 * value is the line count (`label` / `valueText`).
 */
export function TranslationTimeline({
  timeline,
  done,
  label,
  valueText
}: {
  timeline: Timeline
  done: number
  label: string
  valueText: string
}): React.JSX.Element {
  const { total } = timeline
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={valueText}
      className="relative h-2 w-full overflow-hidden rounded-md bg-muted"
    >
      {total > 0
        ? LAYERS.map((l) =>
            timeline[l.key].map(([from, to]: TimelineRange, i) => (
              <span
                // By position in the layer, so a growing range keeps its element and animates.
                key={`${l.key}-${i}`}
                data-layer={l.key}
                className={cn(
                  'absolute inset-y-0 motion-safe:transition-[left,width] motion-safe:duration-300 motion-safe:ease-out',
                  l.className
                )}
                style={{ left: pct(from, total), width: pct(to - from, total) }}
              />
            ))
          )
        : null}
      {total > 0 && timeline.lanes.length > 1
        ? timeline.lanes
            .slice(1)
            .map(([from]) => (
              <span
                key={`cut-${from}`}
                data-layer="cut"
                aria-hidden
                className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-background"
                style={{ left: pct(from, total) }}
              />
            ))
        : null}
    </div>
  )
}
