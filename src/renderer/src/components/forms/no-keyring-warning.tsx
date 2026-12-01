import { ShieldAlert } from 'lucide-react'

/** A saved secret that the OS does not protect (`protection: 'none'`). The text names the secret. */
export function NoKeyringWarning({ children }: { children: string }): React.JSX.Element {
  return (
    <p className="flex gap-2 text-xs text-warning">
      <ShieldAlert className="size-4 shrink-0" />
      {children}
    </p>
  )
}
