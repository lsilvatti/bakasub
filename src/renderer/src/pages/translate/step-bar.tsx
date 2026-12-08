import { Fragment, useEffect, useRef } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { motionAllowed } from '@renderer/lib/motion'
import { cn } from '@renderer/lib/utils'

/**
 * Steps in a row with arrows between them. Done steps show a check; any step the user can
 * reach (see `canGo`) is a button. On narrow viewports (`< sm`) the strip stays on one
 * horizontally scrollable line with snap so five-step batch wizards never wrap with orphan
 * chevrons.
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
  const listRef = useRef<HTMLOListElement>(null)

  useEffect(() => {
    const list = listRef.current
    if (!list || list.scrollWidth <= list.clientWidth) return
    const active = list.querySelector<HTMLElement>('[aria-current="step"]')
    if (!active) return
    const listRect = list.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    const left =
      list.scrollLeft +
      (activeRect.left - listRect.left) -
      (list.clientWidth - activeRect.width) / 2
    list.scrollTo?.({ left: Math.max(0, left), behavior: motionAllowed() ? 'smooth' : 'auto' })
  }, [current])

  return (
    <ol
      ref={listRef}
      aria-label={t('translate.stepsLabel')}
      className="mx-auto flex w-fit max-w-full flex-nowrap items-center gap-1 overflow-x-auto px-0.5 py-0.5 snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:w-auto sm:flex-wrap sm:justify-center sm:gap-1.5 sm:overflow-visible sm:p-0"
    >
      {steps.map((s, i) => {
        const active = s === current
        const ok = !active && done(s)
        return (
          <Fragment key={s}>
            {i > 0 ? (
              <li aria-hidden className="shrink-0 text-muted-foreground/60">
                <ChevronRight className="size-3.5 sm:size-4" />
              </li>
            ) : null}
            <li className="shrink-0 snap-center">
              <button
                type="button"
                disabled={!reachable(s)}
                aria-current={active ? 'step' : undefined}
                onClick={() => onGo(s)}
                className={cn(
                  'relative isolate flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs transition-colors disabled:cursor-default sm:gap-2 sm:px-3.5 sm:text-sm',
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
                    'grid size-5 shrink-0 place-items-center rounded-full border text-[11px]',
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
