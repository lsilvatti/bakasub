import * as PopoverPrimitive from '@radix-ui/react-popover'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@renderer/lib/utils'

/**
 * Entry and exit of anything that floats next to its trigger (popover, select, tooltip): a fade
 * and 4px from the side it opens on. Radix sets `data-state` and `data-side`.
 */
export const floatingMotion =
  'animate-slide-in data-[state=closed]:animate-slide-out data-[side=top]:[--slide-y:4px] data-[side=bottom]:[--slide-y:-4px] data-[side=left]:[--slide-x:4px] data-[side=right]:[--slide-x:-4px]'

export const Popover = PopoverPrimitive.Root
export const PopoverTrigger = PopoverPrimitive.Trigger
export const PopoverAnchor = PopoverPrimitive.Anchor
export const PopoverClose = PopoverPrimitive.Close

export function PopoverContent({
  className,
  align = 'start',
  sideOffset = 4,
  collisionPadding = 12,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Content>): React.JSX.Element {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'z-50 w-72 max-w-[calc(100vw-2rem)] rounded-md border bg-popover p-3 text-popover-foreground shadow-lg outline-none',
          floatingMotion,
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

export const TooltipProvider = TooltipPrimitive.Provider

/** Short explanation on hover/focus. The trigger must be focusable. */
export function Tooltip({
  content,
  children,
  side = 'top'
}: {
  content: ReactNode
  children: ReactNode
  side?: ComponentProps<typeof TooltipPrimitive.Content>['side']
}): React.JSX.Element {
  return (
    // Own provider: works anywhere (dialogs, tests) without relying on the app root.
    // Keep the trigger mounted across `content` transitions without flipping controlled/uncontrolled.
    <TooltipPrimitive.Provider delayDuration={300}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        {content ? (
          <TooltipPrimitive.Portal>
            <TooltipPrimitive.Content
              side={side}
              sideOffset={6}
              collisionPadding={12}
              className={cn(
                'z-50 max-w-[min(16rem,calc(100vw-2rem))] rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg',
                floatingMotion
              )}
            >
              {content}
            </TooltipPrimitive.Content>
          </TooltipPrimitive.Portal>
        ) : null}
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  )
}
