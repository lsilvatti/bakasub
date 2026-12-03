import { useEffect, useState } from 'react'
import { SetBackdrop } from './backdrop-context'

/** Artwork fade, in and out (the one motion over 300 ms, see docs/ui-guidelines.md, Motion). */
const FADE_MS = 700
/** Opacity of the artwork: the title's own on its screens, about half for the queue history. */
const OPACITY = { full: 0.55, dim: 0.28 }

interface Layer {
  url: string
  loaded: boolean
  /** Covered by a newer artwork (or the screen has none any more): fading out, then dropped. */
  leaving: boolean
}

/** The layers after `url` becomes the wanted artwork. */
function want(layers: Layer[], url: string | undefined): Layer[] {
  if (!url) return layers.map((l) => ({ ...l, leaving: true }))
  // What is on screen stays until the new image has loaded; one never shown is dropped.
  const kept = layers.filter((l) => l.url !== url && l.loaded)
  const same = layers.find((l) => l.url === url)
  return [...kept, same ? { ...same, leaving: false } : { url, loaded: false, leaving: false }]
}

/**
 * Media artwork behind a screen (wizard, queue). Panels on top stay ~92% opaque, never
 * transparent. A new artwork fades in over the previous one once loaded (crossfade), so changing
 * title never flashes the dark background; a missing or failed image simply shows nothing.
 */
export function Backdrop({
  url,
  dim = false
}: {
  url: string | undefined
  /** Artwork from the queue history on a screen without its own: kept in the background. */
  dim?: boolean
}): React.JSX.Element | null {
  const [layers, setLayers] = useState<Layer[]>(() => want([], url))
  const [wanted, setWanted] = useState(url)
  if (url !== wanted) {
    setWanted(url)
    setLayers((ls) => want(ls, url))
  }

  // Layers that faded out leave the DOM once the fade is over.
  useEffect(() => {
    if (!layers.some((l) => l.leaving)) return
    const t = setTimeout(() => setLayers((ls) => ls.filter((l) => !l.leaving)), FADE_MS)
    return () => clearTimeout(t)
  }, [layers])

  const loaded = (src: string): void =>
    setLayers((ls) =>
      ls.map((l) =>
        l.url === src
          ? { ...l, loaded: true }
          : // Only the newest artwork covers the older ones.
            src === wanted
            ? { ...l, leaving: true }
            : l
      )
    )

  if (!layers.length) return null
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {layers.map((l) => (
        <img
          key={l.url}
          src={l.url}
          alt=""
          onLoad={() => loaded(l.url)}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-700 motion-reduce:transition-none"
          style={{ opacity: l.loaded && !l.leaving ? OPACITY[dim ? 'dim' : 'full'] : 0 }}
        />
      ))}
      <div className="absolute inset-0 bg-linear-to-b from-background/40 via-background/75 to-background" />
    </div>
  )
}

/** The shell owns the artwork layer, outside the scrolling area (see `usePageBackdrop`). */
export function BackdropProvider({
  children
}: {
  children: (url: string | undefined) => React.ReactNode
}): React.JSX.Element {
  const [url, setUrl] = useState<string | undefined>()
  return <SetBackdrop value={setUrl}>{children(url)}</SetBackdrop>
}
