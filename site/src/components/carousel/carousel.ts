/**
 * Progressive enhancement for `Carousel.astro`: the scroll-snap strip already works without JS.
 * Adds previous/next, dots, arrow/Home/End keys and tracks the active slide with IntersectionObserver.
 * No autoplay. Smooth scrolling only when the user has not asked for reduced motion.
 */
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

function setup(root: HTMLElement): void {
  const track = root.querySelector<HTMLElement>('[data-carousel-track]')
  const controls = root.querySelector<HTMLElement>('[data-carousel-controls]')
  const prev = root.querySelector<HTMLButtonElement>('[data-carousel-prev]')
  const next = root.querySelector<HTMLButtonElement>('[data-carousel-next]')
  const slides = [...root.querySelectorAll<HTMLElement>('[data-carousel-slide]')]
  const dots = [...root.querySelectorAll<HTMLButtonElement>('[data-carousel-dot]')]
  if (!track || !controls || !prev || !next || slides.length < 2) return
  let active = 0

  const render = (): void => {
    dots.forEach((dot, i) =>
      i === active ? dot.setAttribute('aria-current', 'true') : dot.removeAttribute('aria-current')
    )
    prev.disabled = active === 0
    next.disabled = active === slides.length - 1
  }
  const goTo = (index: number): void => {
    const target = slides[Math.max(0, Math.min(slides.length - 1, index))]
    track.scrollTo({
      left: target.offsetLeft,
      behavior: reducedMotion.matches ? 'instant' : 'smooth'
    })
  }

  prev.addEventListener('click', () => goTo(active - 1))
  next.addEventListener('click', () => goTo(active + 1))
  dots.forEach((dot, i) => dot.addEventListener('click', () => goTo(i)))
  root.addEventListener('keydown', (event) => {
    const moves: Record<string, number> = {
      ArrowLeft: active - 1,
      ArrowRight: active + 1,
      Home: 0,
      End: slides.length - 1
    }
    if (!(event.key in moves) || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    goTo(moves[event.key])
  })

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.isIntersecting) active = slides.indexOf(entry.target as HTMLElement)
      render()
    },
    { root: track, threshold: 0.6 }
  )
  slides.forEach((slide) => observer.observe(slide))
  controls.hidden = false
  render()
}

/** Click (or Enter on the focused image) opens the screenshot at its real size in a modal dialog. */
function setupZoom(root: HTMLElement): void {
  const dialog = root.querySelector<HTMLDialogElement>('[data-zoom-dialog]')
  const image = root.querySelector<HTMLImageElement>('[data-zoom-image]')
  const caption = root.querySelector<HTMLElement>('[data-zoom-caption]')
  const close = root.querySelector<HTMLButtonElement>('[data-zoom-close]')
  const hint = root.querySelector<HTMLElement>('[data-carousel-hint]')
  if (!dialog || !image || !caption || !close || typeof dialog.showModal !== 'function') return

  root.querySelectorAll<HTMLImageElement>('img[data-zoom-src]').forEach((thumb) => {
    thumb.tabIndex = 0
    thumb.setAttribute('role', 'button')
    const open = (): void => {
      image.src = thumb.dataset.zoomSrc ?? thumb.src
      image.alt = thumb.alt
      caption.textContent = thumb.closest('figure')?.querySelector('figcaption')?.textContent ?? ''
      dialog.showModal()
    }
    thumb.addEventListener('click', open)
    thumb.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
      open()
    })
  })
  close.addEventListener('click', () => dialog.close())
  // A click on the backdrop lands on the dialog element itself.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
  // Arrow keys inside the dialog must not move the carousel behind it.
  dialog.addEventListener('keydown', (event) => event.stopPropagation())
  if (hint) hint.hidden = false
}

export function initCarousels(): void {
  document.querySelectorAll<HTMLElement>('[data-carousel]').forEach((root) => {
    setup(root)
    setupZoom(root)
  })
}
