import { useTranslation } from 'react-i18next'
import type { PreflightSampleLine } from '@shared/ipc-contract'
import { formatTimecode } from '@renderer/lib/format'

/**
 * A few real lines of the file that go to the AI, so the user can see the right track was
 * picked before paying. The text is plain text (never HTML); formatting tags are dimmed.
 */
export function SampleLines({
  sample
}: {
  sample?: readonly PreflightSampleLine[]
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (!sample || sample.length === 0) return null
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-1" aria-label={t('preflight.sample')}>
      <h3 className="text-xs text-muted-foreground">{t('preflight.sample')}</h3>
      <ul className="grid grid-cols-[minmax(0,1fr)] divide-y">
        {sample.map((l) => (
          <li
            key={l.cueId}
            className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-3 py-1 text-xs"
          >
            <span className="data text-muted-foreground">{l.line}</span>
            <span className="data text-muted-foreground">{formatTimecode(l.startMs)}</span>
            <span
              className="data min-w-0 truncate text-foreground/90"
              title={l.parts.map((p) => p.text).join('')}
            >
              {l.parts.map((p, i) =>
                p.kind === 'text' ? (
                  <span key={i}>{p.text}</span>
                ) : (
                  <span key={i} className="text-primary">
                    {p.text}
                  </span>
                )
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
