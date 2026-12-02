import { Fragment } from 'react'
import { cn } from '@renderer/lib/utils'

const SEPARATOR = /([.\-_\])/\\]+)/

/**
 * A file name that wraps at its separators (`.`, `-`, `_`, `]`, `)`, `/`) before it ever splits a
 * word. Spaces already break; an unbroken run longer than the line still wraps as a last resort.
 */
export function FileName({
  text,
  className
}: {
  text: string
  className?: string
}): React.JSX.Element {
  return (
    <span className={cn('[overflow-wrap:anywhere]', className)}>
      {text.split(SEPARATOR).map((part, i) =>
        i % 2 === 1 ? (
          <Fragment key={i}>
            {part}
            <wbr />
          </Fragment>
        ) : (
          part
        )
      )}
    </span>
  )
}
