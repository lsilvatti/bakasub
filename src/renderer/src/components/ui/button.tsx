import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@renderer/lib/utils'

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        /** The one filled button of a screen. Disabled it drops the gradient for a neutral surface. */
        default:
          'bg-brand text-white shadow-sm hover:opacity-90 disabled:bg-none disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none',
        outline: 'border bg-card hover:bg-accent',
        ghost: 'text-muted-foreground hover:bg-accent hover:text-foreground',
        destructive: 'text-destructive hover:bg-destructive/10',
        /** A choice written as text: it never competes with the primary action. */
        link: 'text-primary underline-offset-4 hover:underline'
      },
      size: {
        sm: 'h-9 px-3 text-xs sm:h-7 sm:px-2.5 [@media(pointer:coarse)]:min-h-9',
        default: 'h-10 px-3.5 text-sm sm:h-9 [@media(pointer:coarse)]:min-h-10',
        lg: 'h-11 px-5 text-sm',
        icon: 'size-10 sm:size-8 [@media(pointer:coarse)]:size-10',
        inline:
          "relative text-sm before:absolute before:-inset-x-1 before:-inset-y-2 before:content-[''] sm:before:hidden [@media(pointer:coarse)]:before:block"
      }
    },
    defaultVariants: { variant: 'outline', size: 'default' }
  }
)

export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = 'button',
  ...props
}: ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }): React.JSX.Element {
  const Comp = asChild ? Slot : 'button'
  // `type` defaults to "button": inside a <form>, a plain Button must not submit it.
  return (
    <Comp
      className={cn(buttonVariants({ variant, size }), className)}
      {...(asChild ? {} : { type })}
      {...props}
    />
  )
}
