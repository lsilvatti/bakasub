import type { Job } from '@shared/ipc-contract'
import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { episodeCode } from '@renderer/lib/episode'

/** Names what is about to be translated: the title when it was recognized, else the file. */
export function ReviewHeader({ job: { media, source } }: { job: Job }): React.JSX.Element {
  if (!media)
    return (
      <h2 className="min-w-0 font-mono text-sm font-semibold">
        <MiddleTruncate text={source} />
      </h2>
    )
  const { episode, year, title } = media
  return (
    <header className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
      <h2 className="text-lg font-semibold">
        {episode
          ? `${title} · ${episodeCode(episode.season, episode.episode)}`
          : `${title}${year ? ` (${year})` : ''}`}
      </h2>
      <p className="min-w-0 font-mono text-xs text-muted-foreground">
        <MiddleTruncate text={source} />
      </p>
    </header>
  )
}
