import { useTranslation } from 'react-i18next'
import type { PreflightSampleLine } from '@shared/ipc-contract'
import { formatTimecode } from '@renderer/lib/format'

/** Signs, overlays, or vector drawings: older jobs recorded these in the sample. */
const SIGN = /\\(?:pos|move|org|i?clip|fn|fr[xyz]?|p0*[1-9])/
const LETTER = /\p{L}/u

/** Outline of a burned-in subtitle, readable over any artwork. */
const OUTLINE =
  '0 0 2px #000, 0 0 2px #000, 1px 1px 0 #000, -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000'

/** The text rows of a recorded line, tags left out. */
function rowsOf(line: PreflightSampleLine): string[] {
  const rows = ['']
  for (const part of line.parts) {
    if (part.kind === 'break') rows.push('')
    else if (part.kind === 'text') rows[rows.length - 1] += part.text
  }
  return rows.map((r) => r.trim()).filter(Boolean)
}

const isDialogue = (line: PreflightSampleLine): boolean =>
  !line.parts.some((p) => p.kind === 'tag' && SIGN.test(p.text)) &&
  LETTER.test(rowsOf(line).join(''))

/**
 * One real line of the file that goes to the AI, drawn as a subtitle over the title's artwork.
 * Text only (never HTML, never tags); hidden when no recorded line is dialogue.
 */
export function SubtitleStill({
  sample,
  backdropUrl
}: {
  sample?: readonly PreflightSampleLine[]
  backdropUrl?: string
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const line = sample?.find(isDialogue)
  if (!line) return null
  return (
    <figure
      aria-label={t('preflight.sample')}
      className="relative grid min-h-28 items-end overflow-hidden rounded-lg bg-black/40"
    >
      {backdropUrl ? (
        <img
          src={backdropUrl}
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full object-cover opacity-60"
        />
      ) : null}
      <div aria-hidden className="absolute inset-0 bg-linear-to-t from-black/60 to-transparent" />
      <span className="data absolute top-2 left-3 text-[11px] text-white/70">
        {formatTimecode(line.startMs)}
      </span>
      <figcaption
        className="relative px-4 pt-7 pb-3 text-center text-base leading-snug font-medium break-words text-white sm:px-6"
        style={{ textShadow: OUTLINE }}
      >
        {rowsOf(line).map((row, i) => (
          <span key={i} className="block">
            {row}
          </span>
        ))}
      </figcaption>
    </figure>
  )
}
