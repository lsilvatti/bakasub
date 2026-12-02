import { Fragment } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@renderer/lib/utils'

/**
 * Steps in a row with arrows between them. Done steps show a check; any step the user can
 * reach (see `canGo`) is a button.
 */
export function StepBar<S extends string>({
  steps,
  current,
  label,
  done,
  reachable,
  onGo
}: {
  steps: readonly S[]
  current: S
  label: (s: S) => string
  done: (s: S) => boolean
  reachable: (s: S) => boolean
  onGo: (s: S) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <ol
      aria-label={t('translate.stepsLabel')}
      className="flex flex-wrap items-center justify-center gap-1.5"
    >
      {steps.map((s, i) => {
        const active = s === current
        const ok = !active && done(s)
        return (
          <Fragment key={s}>
            {i > 0 ? (
              <li aria-hidden className="text-muted-foreground/60">
                <ChevronRight className="size-4" />
              </li>
            ) : null}
            <li>
              <button
                type="button"
                disabled={!reachable(s)}
                aria-current={active ? 'step' : undefined}
                onClick={() => onGo(s)}
                className={cn(
                  'relative isolate flex items-center gap-2 rounded-md px-3.5 py-1.5 text-sm transition-colors disabled:cursor-default',
                  // Only steps still ahead are dimmed: the current and done ones stay legible.
                  !active && !ok && 'disabled:opacity-40',
                  active
                    ? 'font-medium text-primary'
                    : ok
                      ? 'text-foreground enabled:hover:bg-accent'
                      : 'text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground'
                )}
              >
                {active ? (
                  // The current-step marker: one named element, so a View Transition glides it
                  // from the old step to the new one.
                  <span
                    aria-hidden
                    className="absolute inset-0 -z-10 rounded-md bg-primary-soft ring-1 ring-primary/40 [view-transition-name:step-marker]"
                  />
                ) : null}
                <span
                  className={cn(
                    'grid size-5 place-items-center rounded-full border text-[11px]',
                    active
                      ? 'border-primary'
                      : ok
                        ? 'border-success bg-success/15 text-success'
                        : 'border-current'
                  )}
                >
                  {ok ? <Check className="size-3" strokeWidth={3} /> : i + 1}
                </span>
                {label(s)}
              </button>
            </li>
          </Fragment>
        )
      })}
    </ol>
  )
}
