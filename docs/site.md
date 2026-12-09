# Website

The landing page lives in `site/`: Astro 5 + Tailwind CSS v4, static output, published at the root of `https://bakasub.silvatti.com.br` (GitHub Pages with a custom domain, `base: '/'`; the domain is set in the repository's Pages settings, and `public/CNAME` keeps it on every deploy). It is a separate npm project, outside the root package: its CI installs only `site/`, so the app's `postinstall` (sidecars, native rebuilds) never runs there.

```bash
cd site
npm ci           # site/.npmrc sets ignore-scripts=true, as in CI
npm run dev      # http://localhost:4321/ (docs at /docs/)
npm run build    # astro check + static build into site/dist (+ Pagefind search index)
npm run preview  # serves site/dist at /
```

## Brand sources, read in place

The site has no copy of the palette, the fonts or the logos. `site/astro.config.ts` aliases the folders outside `site/` and lists them in `vite.server.fs.allow`:

| Alias        | Folder                    | Used for                                                                       |
| ------------ | ------------------------- | ------------------------------------------------------------------------------ |
| `@brand`     | `src/shared/brand`        | `fonts.css`, `tokens.css`, `theme.css` (see [brand tokens](./brand-tokens.md)) |
| `@resources` | `resources`               | `icon.svg`: favicon, nav and footer mark                                       |
| `@assets`    | `src/renderer/src/assets` | `logo.svg`: hero lockup                                                        |
| `@docs`      | `docs`                    | README logos                                                                   |

`site/tsconfig.json` mirrors the aliases for `astro check`. In dev, Vite serves these files from their origin (`/@fs/...`); in the build they are emitted as hashed files in `dist/_astro/`. `build.assetsInlineLimit: 0` keeps SVGs as files instead of data URIs.

`src/shared/brand/fonts.css` imports `@fontsource-variable/*` by bare name; resolved from its own folder, that would reach the root `node_modules`. The config pins both packages to `site/node_modules`, and `site/package.json` declares them, so the fonts are self-hosted from the site's own install.

`site/package.json` overrides `vite` to the version Astro 5 ships (6.x): `@tailwindcss/vite` would otherwise pull a newer Vite, and two copies break the plugin types in `astro check`.

## Logos

`resources/icon.svg` (square app icon) and `src/renderer/src/assets/logo.svg` (icon + "Bakasub" wordmark, transparent background) draw the same mark; the lockup embeds the icon. The site uses the icon wherever a small square mark fits (favicon, nav, footer) and the lockup in the hero. `docs/bakasub-logo-*.svg` carry a localized tagline baked into the image and an opaque background: they stay for the READMEs, the site renders its text as HTML so it can be translated.

## Structure

- `src/layouts/Base.astro`: `<html lang>`, `<head>` (title, description, favicon, canonical, `hreflang` alternates, Open Graph with `og:locale`), global stylesheet. Accepts `path` (e.g. `''` for home, `'docker/'` for the Docker page) so canonical and `hreflang` links stay per-page.
- `src/components/`: `Nav`, `Hero`, `Screenshots`, `Features`, `Pipeline`, `Privacy`, `OtherVersions`, `DockerPage`, `DownloadPage`, `CodeBlock`, `Footer`, `GitHubIcon`, `carousel/`; shared pieces `SectionHeader` (`<h2>` and lead, left aligned, no label above the title) and `Icon`.
- `src/data/screenshots.ts`: the carousel slides (see below).
- `src/data/features.ts`: the feature grid, the three pipeline steps and the privacy points, as `{ id, icon, title, body }` where `title`/`body` are `TranslationKey`s (no text in components). `src/data/docker.ts`: copyable `docker-compose.yml`, `docker run`, Homepage (`customapi`) widget snippet, and typed spec/volume/env/endpoint rows keyed by `TranslationKey`. `src/data/icons.ts`: the stroke icons (24×24 paths) that `Icon.astro` draws.
- `src/styles/global.css`: Tailwind, then the shared brand files, then base rules. No token value is defined here.
- `src/components/HomePage.astro` and `src/components/DockerPage.astro`: full localized pages; `src/pages/{index,docker}.astro` (EN) and `src/pages/pt/{index,docker}.astro` (PT) only pass `locale`.
- `src/i18n/`: see [Languages](#languages). Components take a `locale` prop.
- `src/docs/`, `src/content.config.ts`, `src/components/docs/`, `src/styles/docs.css`: the documentation pages, see [Documentation](#documentation).

Download buttons are `components/DownloadButtons.astro` (in the hero), fed by `src/lib/release.ts`; see [Downloads](#downloads).

## Languages

English at `/`, Brazilian Portuguese at `/pt/` (`src/pages/pt/`), with localized Docker pages at `/docker/` and `/pt/docker/`. The config has **no** Astro `i18n` block: Starlight refuses to run next to one that has its own `locales`, and inferring its locales from it would generate `/pt/docs/*` fallback pages for the English-only docs. Locale URLs are therefore built by `src/i18n/index.ts` (`localePath`, `localeUrl`, `localeHomePath`, `localeHomeUrl`, `sitePath`), never by `astro:i18n`.

- `src/i18n/en.ts` is the reference dictionary; `Dictionary` derives from its keys. `src/i18n/pt.ts` is declared `satisfies Dictionary`, so a missing key **or** a key `en.ts` does not have fails `astro check` / `tsc` (hence `npm run build`).
- `src/i18n/index.ts`: `locales`, `localeInfo` (BCP 47 tag `en` / `pt-BR`, `og:locale`, endonym, short code), `useTranslations(locale)`, `format()`. `links.ts` holds the language-independent URLs.
- `Base.astro` sets `<html lang>` from the tag and emits reciprocal `<link rel="alternate" hreflang>` for every locale plus `x-default` (EN); URLs come from `localeUrl(..., path)`, so they follow `site` + `base` + page path.
- The `Nav` switcher is two plain links (`EN` / `PT`, no JS) to the current `path` in each locale (`/` ↔ `/pt/`, `/docker/` ↔ `/pt/docker/`), with `hreflang`, `lang` and the endonym as accessible name; the current one carries `aria-current="page"`. The brand link goes to the current locale's home.
- PT wording follows `README-pt.md`. The hero keeps the transparent lockup in both languages; the tagline is the translated HTML kicker (see [Logos](#logos)). Links to the user guide and to `/docs` say they are in English (`Docs (em inglês)` as the accessible name in the nav, `Documentação (em inglês)` in the footer).

**Adding a locale**: add it to `locales` and `localeInfo` in `src/i18n/index.ts`, write `src/i18n/<code>.ts` with `satisfies Dictionary`, and add `src/pages/<code>/index.astro` rendering `<HomePage locale="<code>" />`.

## Screenshot carousel

`components/carousel/Carousel.astro` renders the slides of `src/data/screenshots.ts` (`{ id, src?, alt, caption, icon? }`), no library. The slide has only the gradient border, no fake window frame.

- **Without JS** it is a horizontal strip with `overflow-x: auto` and `scroll-snap-type: x mandatory`: touch, trackpad and the arrow keys (the track is focusable) all work, and the controls stay `hidden`. The scrollbar is hidden (`scrollbar-width: none`): navigation is the arrows, dots, swipe and keys. The caption and the zoom hint are centred under the image.
- **`carousel.ts`** (progressive enhancement) shows previous/next buttons and dots, handles `ArrowLeft`/`ArrowRight`/`Home`/`End` anywhere inside the carousel, and tracks the active slide with an `IntersectionObserver` (threshold 0.6) to set `aria-current` on the dot and disable the buttons at the ends. No autoplay. Programmatic scrolls are `smooth` unless `prefers-reduced-motion: reduce`, in which case they jump; the CSS `scroll-behavior` follows the same media query.
- **Full size**: clicking an image (or Enter on it) opens it at its real 1600 px width in a native `<dialog>` that scrolls in both directions, so the text is legible on a phone too. Closing: the **Close** button, Escape or a click on the backdrop. Strings `carousel.zoomHint|zoomLabel|close`.
- **ARIA**: `<section aria-roledescription="carousel" aria-label>`, each slide a `<figure role="group" aria-roledescription="slide" aria-label="2 of 5">` with a visible `figcaption`.
- **Strings** come from i18n: `carousel.*` for the chrome (`{index}`/`{total}` filled by `format()` from `src/i18n`), `screenshots.<id>.caption|alt` per slide.

**Adding a screenshot**: put a 16:10 image (1600x1000) in `site/public/screenshots/` and set `src` to its file name in `src/data/screenshots.ts`. Without `src` the slide shows a placeholder (faded `icon`, caption); no component changes either way.

### Capturing the screenshots

The images are taken from the real renderer, not mock-ups, by `scripts/screenshots/`:

- `vite.config.mts` serves `src/renderer` in a plain browser, injecting `mock-api.ts` before `main.tsx` and dropping the CSP (dev-only, never part of the app build).
- `mock-api.ts` is an in-memory `window.api` typed against `BakaSubApi` (IPC contract changes break it at type level). It reuses `BUILTIN_PRESETS` and answers with copies (`structuredClone`), like the real IPC. The library is a fictional show ("Starlight Courier") with original SVG art from `art.ts`: no TMDB image or real release appears on the site.
- `capture.mjs` starts that server, drives each scene with Playwright (1600x1000, `en-US`, UTC, reduced motion) and writes `site/public/screenshots/<id>.png`.

```bash
npm i --no-save --ignore-scripts playwright-core   # once; not a project dependency
node scripts/screenshots/capture.mjs                 # all scenes
node scripts/screenshots/capture.mjs --only=cost,queue --chrome=/path/to/chrome
```

Scenes find elements by their English labels ("Browse files", "Continue", "Estimate cost"); renaming one of them in the app means updating `capture.mjs`. A failing scene saves the page to the OS temp folder and the script exits non-zero. Re-run it after visible UI changes.

## Documentation

`/docs/` publishes every `docs/*.md` except the contributor-process docs (`ui-guidelines.md`, `site.md`, `brand-tokens.md`, listed in `unpublishedDocs` in `src/docs/paths.ts`) with [Starlight](https://starlight.astro.build) (0.37, the last line that supports Astro 5). English only. The files are read in place; nothing is copied into `site/` and the docs keep no frontmatter, so they still read well on GitHub.

- **Loader** (`src/docs/loader.ts`, used by `src/content.config.ts`): Astro's `glob` loader on `../docs/*.md` (subfolders are not published). Ids are slugs: `user-guide.md` is the index (`docs`), anything else `docs/<name>`. It derives the frontmatter Starlight requires: `title` from the first `# Heading`, `description` from the first paragraph, `editUrl` to the GitHub editor. Frontmatter written in a doc still wins. Links to an unpublished doc become its GitHub URL.
- **Remark plugin** (`src/docs/remark-repo-docs.ts`, only for files directly in `docs/`): drops the leading `# Heading` (Starlight renders the title) and rewrites links: `./jobs.md#x` → `/docs/jobs/#x`, any other relative link (`../src/...`, `../README.md`) → its GitHub URL on `main`. Heading ids follow github-slugger as on GitHub, so anchors written for GitHub keep working.
- **Sidebar** (`src/docs/sidebar.ts`): **Guide** (`user-guide`, `docker`, `api`, `reporting-issues`) and **Development** (every other file, including `server`, in a reading order; a new `docs/*.md` not listed there is appended alphabetically). The build fails if the list names a file that no longer exists.
- **Theme**: `src/styles/docs.css` maps Starlight's `--sl-*` variables onto the brand tokens (after `@brand/fonts.css` and `@brand/tokens.css`). Dark only: `components/docs/ThemeProvider.astro` pins `data-theme="dark"` and `ThemeSelect.astro` removes the picker.
- **Route middleware** (`src/docs/route-middleware.ts`): Starlight only takes a favicon from `public/`, so the `<link rel="icon">` is pointed at the bundled `resources/icon.svg`; it also adds the landing's `og.png`.
- **Search**: Pagefind index, built by Starlight at `npm run build` (not available in `npm run dev`). Guide pages carry a high Pagefind weight and Development pages a low one (`data-pagefind-weight`, set on the body by the remark plugin and on the title by `components/docs/PageTitle.astro`), and `pagefind.ranking.pageLength: 0` stops the long user guide losing to short pages, so a search finds the Guide first unless a developer page is titled exactly like the query. Starlight also writes `sitemap-index.xml`.
- **Effects on the landing**: Starlight forces `scopedStyleStrategy: 'where'` for the whole site (scoped styles become `:where(.astro-xxx)` instead of `[data-astro-cid-xxx]`; no visual change, checked against screenshots). `prefetch: false` in the config keeps Starlight from adding its prefetch script to every page. `disable404Route: true` keeps Starlight's 404 off GitHub Pages' site-wide `404.html`.

Nav (`Docs`) and footer link to `/docs/`. To add a page, create `docs/<name>.md` starting with `# Title`, link it from other docs with `./<name>.md`, and add it to the order in `src/docs/sidebar.ts` if it is user-facing or needs a specific place.

## Content sections

`Features` (one card per point of the README "What it does" list, except translation and the MKV workflow, which the lead and `Pipeline` cover, and privacy, which has its own section: eight cards in a regular 4 × 2 grid, each led by a short monospace sample of real subtitle material, `features.<id>.sample`, with override tags and `→` in pink), `Pipeline` (Extract → Translate → Re-mux, an `<ol>` with inline SVG arrows), `Privacy` (no account, no telemetry, local key and data, as a 3-column row, then the full-width "what does leave the machine" card with OpenRouter, TMDB, OpenSubtitles, the media servers (Jellyfin, Bazarr, Sonarr, Radarr) and GitHub, 15 to 22 words each, in 3 columns; its link goes to the published guide at `/docs/#privacy-what-leaves-your-computer`) and `OtherVersions` (Docker `linux/amd64` headless server running `src/server/` without Electron, copyable `docker run` command, links to `/docker/` or `/pt/docker/`, GHCR, GitHub Releases, `/docs/docker/` and `/docs/api/`) take every string from `features.*`, `pipeline.*`, `privacy.*` and `otherVersions.*` in `en.ts`. Each section is a `<section aria-labelledby>` on its `<h2>`, items are `<h3>`; anchors `#features`, `#how-it-works`, `#privacy`, `#docker`.

The dedicated `/docker/` (and `/pt/docker/`) pages (`DockerPage.astro`) document the container target (`linux/amd64` only), volumes (`/data` local disk only, `/config`, `/media`), copyable `docker-compose.yml` + `docker run` commands (`CodeBlock.astro`), server environment variables and authentication (sign-in chosen on first access and reset by deleting `/config/auth.json`, the `/config/master_key` backup, read-only `bsk_…` dashboard keys), and the [Homepage](https://gethomepage.dev) `customapi` widget setup referencing [`docker.md`](./docker.md), [`server.md`](./server.md) and [`api.md`](./api.md).

Layout, style and copy follow the [UI and writing guidelines](./ui-guidelines.md). On the site that means:

- No letter-spaced uppercase label above a title; section headers and card text are left aligned. The hero (logo, headline, download buttons) stays centred on purpose.
- Glows only where they reinforce the hierarchy: the hero highlight and the download button. The logo halo is static. No glow on cards, step badges or the carousel.
- Decorative icons only on the three pipeline steps, always next to their text. Feature cards (their character comes from the sample) and privacy points have none.

Claims must match the README and the docs, never go further: the privacy copy follows [user guide › Privacy](./user-guide.md#privacy-what-leaves-your-computer) (it links there), the pipeline follows [jobs](./jobs.md). Change the docs first, then the site.

## Downloads

`src/lib/release.ts` calls `GET /repos/lsilvatti/bakasub/releases?per_page=20` once per build (memoized, 10 s timeout), drops drafts, prereleases and releases without a known asset, and keeps the 10 newest. `GITHUB_TOKEN` is sent when present (CI) to avoid the anonymous rate limit. `getReleases()` feeds the download page; `getLatestRelease()` derives the two hero buttons from the newest entry.

Assets are matched by suffix against the `artifactName` of `electron-builder.yml` and the release workflow: `*-setup.exe` (nsis), `*.AppImage`, `*-win-x64-unpacked.zip`, `*-linux-x64-unpacked.tar.gz`, plus `SHA256SUMS.txt`. The SHA-256 shown per file is GitHub's asset `digest`. The version shown is the tag without `v`. **If the artifact names or suffixes change, update `assetPatterns` in `release.ts`.**

Any failure (API down, rate limit, no release) logs a `[release]` warning and yields an empty list: the hero buttons fall back to `https://github.com/lsilvatti/bakasub/releases` with no version label, and the download page shows a notice with the same link. The build never fails because of the API.

### Download page

`/download/` and `/pt/download/` (`components/DownloadPage.astro`) list the files of the latest version (system, package, file name with SHA-256, size, direct download) and earlier versions with direct links per package. No link goes through the GitHub Releases page unless the lookup failed. The hero **Other versions** button, the footer **All versions** link, the "All desktop versions" link of the Docker section and the nav **Download** item (hidden below `sm`, where the app cannot be installed) point here. Strings: `downloadPage.*`, `nav.download`.

The version is baked in at build time, which is why a release triggers a deploy (below).

### One button per OS

The page is static, so the visitor's OS is detected in the browser by an inline script in `DownloadButtons.astro` (`navigator.userAgentData.platform`, falling back to `navigator.userAgent`). It runs while the body is parsed, before the buttons exist, and only sets `html[data-os]`; a global `<style>` in the same component does the hiding, so there is no flash or layout shift.

| `data-os` | Detected from                                   | Shown                                                     |
| --------- | ----------------------------------------------- | --------------------------------------------------------- |
| `windows` | Windows                                         | Windows button, **Other versions**                        |
| `linux`   | Linux (not Android, not ChromeOS)               | AppImage button, **Other versions**                       |
| `mobile`  | Android, iPhone/iPad, a Mac with a touch screen | **Other versions** and a desktop-only notice, no download |
| unset     | no JS, macOS, ChromeOS, BSD, anything else      | Both buttons, the server-rendered state                   |

**Other versions** points to the [download page](#download-page). `id="download"`, `data-platform` and the version line are unchanged. Strings: `download.others`, `download.mobile`.

## Deploy

`.github/workflows/site.yml` builds `site/` and publishes `site/dist` to GitHub Pages (`configure-pages`, `upload-pages-artifact`, `deploy-pages`).

| Trigger                | When                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `push` to `main`       | Paths: `site/**`, `docs/**` (pages and logos), `resources/icon.svg`, the brand sources (`src/shared/brand/**`, `logo.svg`) |
| `release: [published]` | Refreshes the version and links of the download buttons                                                                    |
| `workflow_dispatch`    | Manual redeploy                                                                                                            |

- Only `site/` is installed (`npm ci --ignore-scripts` with `working-directory: site`, cache keyed on `site/package-lock.json`): the root `postinstall` never runs. `site/.npmrc` sets `ignore-scripts=true` so local installs match: with scripts on, `sharp`'s install script can fail (it tries to build from source), npm then silently drops the optional dependency, and `astro build` fails with `Rollup failed to resolve import "sharp"`.
- Permissions: `contents: read` for the build; `pages: write` + `id-token: write` only on the deploy job. `concurrency: pages` without cancelling a deploy in flight.
- The release workflow creates a **draft** release; publishing it by hand in the GitHub UI fires `release: published`. A release published by a workflow using `GITHUB_TOKEN` does not trigger other workflows: in that case run **Site** manually (`workflow_dispatch`).
- **One-time setup (repository owner):** Settings › Pages › Build and deployment › Source: **GitHub Actions**. Until then the deploy job fails.
- **Rollback**: re-run an earlier successful run of the workflow, or revert the commit on `main`. The site is stateless; unpublishing is Settings › Pages.

## Social image

`public/og.png` (1200×630) is generated from the logo lockup by `scripts/og-image.mjs` (sharp, already a dependency of Astro) and committed: `npm run og` in `site/` after a brand change. `Base.astro` emits `og:image` (absolute URL from `site` + `BASE_URL`), `og:image:width/height/alt`, `og:site_name` and the `twitter:card=summary_large_image` set. The tagline in the image is English only and rendered with a system font (DejaVu Sans on Linux); check the PNG after regenerating.

## Replacing the screenshots

1. Capture again with `scripts/screenshots/capture.mjs` (see [Capturing the screenshots](#capturing-the-screenshots)), or drop your own 1600×1000 PNGs into `site/public/screenshots/` with the same names as the ids in `src/data/screenshots.ts`.
2. For a new slide, add it to `src/data/screenshots.ts` plus its `screenshots.<id>.caption|alt` keys in `en.ts` and `pt.ts`.
3. `npm run build` in `site/`, commit the PNGs: they live in the repo, no step in CI produces them.
