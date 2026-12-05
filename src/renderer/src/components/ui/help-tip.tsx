import { CircleHelp } from 'lucide-react'
import { useId, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@renderer/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from './popover'

/**
 * "?" next to a label or control that explains it on click, tap or keyboard activation.
 * The explanation is also the button's accessible description, so screen readers get it without opening.
 */
export function HelpTip({
  children,
  className,
  side = 'top',
  align = 'center'
}: {
  children: ReactNode
  className?: string
  side?: ComponentProps<typeof PopoverContent>['side']
  align?: ComponentProps<typeof PopoverContent>['align']
}): React.JSX.Element {
  const { t } = useTranslation()
  const descId = useId()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('help.label')}
          aria-describedby={descId}
          className={cn(
            "relative inline-grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground before:absolute before:-inset-2 before:content-[''] sm:size-4 sm:before:hidden [@media(pointer:coarse)]:before:block",
            className
          )}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <CircleHelp className="size-3.5" aria-hidden />
        </button>
      </PopoverTrigger>
      <span id={descId} className="sr-only">
        {children}
      </span>
      <PopoverContent
        side={side}
        align={align}
        collisionPadding={16}
        className="w-auto max-w-[min(18rem,calc(100vw-2rem))] px-3 py-2 text-xs leading-relaxed"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
