import { useTranslation } from 'react-i18next'
import type { SidecarToolStatus } from '@shared/ipc-contract'

/** Which tool stopped being available and what happened to it, one line each. */
export function ToolLosses({
  tools
}: {
  tools: readonly SidecarToolStatus[]
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const lost = tools.flatMap(({ name, lost }) => (lost ? [{ name, ...lost }] : []))
  if (lost.length === 0) return null
  return (
    <ul className="grid gap-0.5">
      {lost.map((l) => (
        <li key={l.name} className="break-all">
          {t(`videoTools.lost.${l.reason}`, {
            name: l.name,
            path: l.path,
            version: l.foundVersion,
            minimum: l.minimumVersion
          })}
        </li>
      ))}
    </ul>
  )
}
