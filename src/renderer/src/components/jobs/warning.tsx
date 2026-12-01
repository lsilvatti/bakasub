import { AlertTriangle } from 'lucide-react'

/** Something to know before confirming: a tinted line, no box of its own. */
export function Warning({
  role,
  children
}: {
  role: 'alert' | 'status'
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <p role={role} className="flex gap-2 rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  )
}
