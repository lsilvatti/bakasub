# Architecture overview

Entry point for developers. Each area links to the document that holds the details.

## Stack

| Layer             | Technology                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| Wrapper / backend | Electron (Main Process) or headless Node server (`src/server/`, Fastify)                               |
| Frontend          | React 19 (Vite) + Tailwind CSS v4 + TanStack Query + TanStack Router                                   |
| Communication     | Strict native IPC: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, preload bridge |
| Database          | SQLite (WAL) via Drizzle ORM + LibSQL driver                                                           |
| Validation        | Zod (IPC payloads and remote manifests)                                                                |
| LLM               | OpenRouter over SSE (native `fetch`)                                                                   |
| Sidecars          | mkvtoolnix (`mkvextract`/`mkvmerge`) and ffmpeg via `child_process`                                    |
| Logging           | `electron-log` (desktop) or JSON on stdout (server), rotating file in `<data>/logs`                    |

Tooling runs on Node **26** (`.nvmrc`). The Main Process runs on Electron 44's embedded Node (24.x), so `@types/node` stays at `^24`.

Supported platforms: **Linux x64**, **Windows x64** (desktop), and **Docker `linux/amd64`** (`ghcr.io/lsilvatti/bakasub`, see [`docker.md`](./docker.md)). There is no macOS or `arm64` build.

## Layout

```
src/
  main/
    bootstrap/     createAppCore: composition root shared by the desktop and the server
    config/        paths (userData), remote URLs
    database/      client (WAL, migrate on boot), schema/, repositories/
    operations/    transport-free operations, one file per domain; registry, runner (Zod + envelope), ports
    ipc/           IPC adapter: create-handler (sender check), register, events (bus -> windows)
    events/        EventBus: push events emitted by the modules, consumed by each transport
    platform/      Electron implementations of the ports (FilePicker, ExternalOpener)
    logging/       host-agnostic scoped logger + sink; electron-log sink for the desktop
    services/      shutdown-coordinator, app-info, app-update, UI language, sidecar consent gate
    sidecars/      sidecar module (no `electron` dependency, testable in plain Node)
    parsers/       subtitle parsing: decoder, common AST, SRT, ASS/SSA, WebVTT, segmentation, coverage (pure, testable)
    llm/           OpenRouter client (SSE), model catalog, chunking, prompts, retries, translateDocument
    memory/        Job Memory: context hash and cache service
    media-context/ TMDB media context: client, cache, artwork protocol
    subtitle-sources/ OpenSubtitles: client, session, movie hash, search and cached download
    integrations/  media server integrations: config + vault, path mapping, Jellyfin, Bazarr, Sonarr and Radarr clients, post-job coalescer
    media/         mkvtoolnix and ffmpeg facades (probe/extract/mux), languages, output naming, path guard
    jobs/          job queue, runner, steps (probe/extract/translate/validate/write/mux), job specs
    batch/         batch planning (scan, probe, track selection) and batch service
    preflight/     token counting (js-tiktoken) and cost estimate
    presets/       built-in (immutable) and custom translation presets
    settings/      typed settings registry and the encrypted secret vault
    window/        BrowserWindow factory
  server/          headless host: Fastify (HTTP + SSE), env config, auth, volume confinement (see docs/server.md)
    index.ts       server entrypoint (boot + signal handlers)
    boot.ts        server composition root wrapping createAppCore
    config.ts      BAKASUB_* env parsing and validation
    http/          Fastify app, cookie/API-key auth, /api/invoke, /api/events SSE, /api/v1, web routes
    files/         VolumeRoots confinement, path policy, selection picker
    logging/       NodeLogSink (JSON lines to stdout and rotating log file)
    platform/      MasterKeyStorage, EnvConsentGate, headless OS/updater ports
  preload/         the only surface exposed to the renderer (window.api), allowlisted
  renderer/        React + Tailwind + TanStack Query + TanStack Router + i18next
    src/guides/    in-app user guides, one folder per language (en, pt-BR)
  shared/          typed IPC contract and pure utilities (no zod/electron)
drizzle/           versioned migrations
scripts/           cross-build (Docker/wine), icons and native binaries
docs/              detailed system flows
```

## Main flows

- **IPC**: `src/shared/ipc-contract.ts` is the single source of truth for channels, payloads and `window.api`. The preload only exposes channels listed in `INVOKE_CHANNELS`/`EVENT_CHANNELS` and never the raw `ipcRenderer`. The logic of each channel is an operation in `src/main/operations/` (`(payload, ctx) => result` with a Zod schema, no `electron` import); native dialogs and the OS shell come through injected ports (`FilePicker`, `ExternalOpener`). IPC is a thin adapter: `createHandler` rejects untrusted `senderFrame`s and hands the payload to `runOperation`, which validates it and returns a `{ ok, data } | { ok: false, error }` envelope. Push events go through an `EventBus` that the Electron adapter forwards to the windows. This split is what lets the headless server (`src/server/`) expose the same operations over HTTP + SSE. See [`ipc.md`](./ipc.md) and [`server.md`](./server.md).
- **Graceful shutdown**: `ShutdownCoordinator` runs disposers in LIFO order with a global timeout on `before-quit` and on `SIGINT`/`SIGTERM`. It aborts running jobs first (marking them `interrupted`), then releases sidecar child processes (SIGTERM → SIGKILL), the Job Memory writes and the database (`wal_checkpoint(TRUNCATE)`).
- **Subtitle parsing**: lossless AST per format; only text nodes go to the LLM. See [`parsing.md`](./parsing.md).
- **Translation**: chunking, structured JSON, validation, retries, termbase. See [`llm.md`](./llm.md), [`rate-limits.md`](./rate-limits.md) and [`presets.md`](./presets.md).
- **Cost and cache**: [`preflight.md`](./preflight.md) and [`job-memory.md`](./job-memory.md).
- **Jobs and batches**: queue, runner, steps, cancellation. See [`jobs.md`](./jobs.md).
- **Media context (TMDB)**: [`media-context.md`](./media-context.md).
- **External subtitles** (file from disk or OpenSubtitles, for videos with no usable track): [`subtitle-sources.md`](./subtitle-sources.md).
- **Media server integrations** (Jellyfin, Bazarr, Sonarr, and Radarr path-mapped post-job notifications, library refresh/rescans, and library views; active in server mode and behind `BAKASUB_ENABLE_INTEGRATIONS` on desktop): [`integrations.md`](./integrations.md).
- **Sidecars**: remote manifest, verified download, pruning (desktop); system-only `apt` tools in Docker. See [`sidecars.md`](./sidecars.md) and [`docker.md`](./docker.md).
- **Database**: SQLite in WAL mode (`synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`), Drizzle migrations applied on boot (`drizzle/` ships in `resources/`). See [`database.md`](./database.md).
- **Native notifications**: emitted by the Main, only in the background, per-category settings. See [`notifications.md`](./notifications.md).
- **Headless server & Docker**: `src/server/` boots `createAppCore` without Electron, with a fixed layout (`/data`, `/config`, and the media folders the person mounts as volumes) and a few optional `BAKASUB_*` variables (`BAKASUB_HOST`/`BAKASUB_PORT`, `BAKASUB_TRUST_PROXY`, `BAKASUB_LOG_LEVEL`). The vault master key and `auth.json` (web sign-in: user and password or none, chosen on first access) are generated in the `/config` volume on first boot. Requests are protected by dual auth: signed `bakasub_session` admin cookie for UI/SSE/invoke routes (`/api/invoke/*`, `/api/events`, `/api/fs/list`, `/artwork/*`) and a read-only `bsk_…` API key for `/api/v1/*`, with all file paths confined to the mounted media volumes. Packaged as a `linux/amd64` container (`ghcr.io/lsilvatti/bakasub`). See [`server.md`](./server.md), [`docker.md`](./docker.md), and [`api.md`](./api.md).
- **Renderer**: [`renderer.md`](./renderer.md). **Brand tokens** (shared with the site): [`brand-tokens.md`](./brand-tokens.md). **Website** (`site/`): [`site.md`](./site.md). **Logging**: [`logging.md`](./logging.md). **Build and release**: [`release.md`](./release.md).

## User data

Everything lives in `app.getPath('userData')`, never in the install directory:

```
bakasub.db            SQLite (WAL)
logs/main.log         JSON lines, rotates at 5 MB (5 files kept)
cache/manifests/      last valid remote manifest (offline fallback)
cache/artwork/        TMDB artwork (LRU, 200 MB)
cache/opensubtitles/  subtitles downloaded from OpenSubtitles (<fileId>.srt), pruned by the periodic maintenance
cache/jobs/<id>/      per-job work directory
bin/                  sidecars (+ installed.json)
```

The folder depends on how the app runs. `src/main/bootstrap/user-data.ts` is the **first import** of `src/main/index.ts` and calls `app.setPath('userData', …)` before the logger, the single-instance lock, the database or any `app.getPath('userData')`; the rule itself is the pure `resolveUserDataDir` (`src/main/config/user-data-dir.ts`, unit-tested):

1. `BAKASUB_USER_DATA` set (non-empty): that directory, packaged or not (relative paths resolve from the working directory).
2. Unpackaged (`!app.isPackaged`, i.e. `electron-vite dev` or `electron .`): `<appData>/bakasub-dev`.
3. Installed: Electron's default, `<appData>/bakasub`.

|                      | Installed app                                  | Development (`npm run dev`) |
| -------------------- | ---------------------------------------------- | --------------------------- |
| userData (Linux)     | `~/.config/bakasub`                            | `~/.config/bakasub-dev`     |
| userData (Windows)   | `%APPDATA%\bakasub`                            | `%APPDATA%\bakasub-dev`     |
| Database             | `<userData>/bakasub.db` (+ `-wal`, `-shm`)     | same, in the dev folder     |
| Logs                 | `<userData>/logs/main.log`                     | same, in the dev folder     |
| Sidecars             | `<userData>/bin/` (`installed.json`)           | same, in the dev folder     |
| Cache                | `<userData>/cache/` (manifests, artwork, jobs) | same, in the dev folder     |
| Single-instance lock | keyed on `bakasub`                             | keyed on `bakasub-dev`      |

So a dev build and the installed app can run at the same time without sharing the lock, the WAL database, logs, sidecars or cache, and a new migration applied in dev never touches the installed database. Settings → About shows the real `userDataPath`.

## Sidecars in short

ffmpeg and mkvtoolnix are **not bundled**. A recent enough copy installed on the system (`PATH`) is used first; ffmpeg is optional (only MP4 subtitle extraction uses it). For downloads the app reads [`manifests/sidecar.json`](../manifests/sidecar.json) from this repository (via `raw.githubusercontent.com`): URL, SHA-256, archive type and binary path per `tool × platform × arch`.

- Never downloads automatically: the app first shows what `sidecars:plan` would fetch (tools, versions, servers, folder) in an in-app confirmation, and only then calls `sidecars:install`.
- Streaming download with on-the-fly SHA-256, HTTP Range resume and exponential-backoff retry; a hash mismatch discards the file.
- Every binary is executed (`--version`) before being recorded in `bin/installed.json`; system binaries are probed at every launch.
- All external CLI execution goes through `ProcessRunner` (timeout, SIGTERM→SIGKILL, stderr captured to the log, tracked for shutdown).

```ts
const { path, env } = await sidecars.resolve('mkvmerge')
// `env` is required: on Linux it injects LD_LIBRARY_PATH for the extracted AppImage libs
```

`mkvextract` writes `.srt` files with a UTF-8 BOM; the lexer strips it before reading the first cue.

## Feature status

- [x] Strict IPC, logging, database with migrations, graceful shutdown
- [x] Sidecars: manifests, verifiable download, resume, pruning, consent
- [x] App version check and auto-update (GitHub Releases)
- [x] Build and release (Linux + Windows)
- [x] **SRT, ASS/SSA and WebVTT parsers**: lossless AST, tolerant scanner with diagnostics, safe repair mode, XLIFF-style segmentation, coverage report. Image-based subtitles (PGS/VobSub) are out of scope
- [x] **Job Manager**: persisted jobs (`extract`, `translate`, `mux`, `pipeline`), FIFO queue with bounded concurrency, per-job `AbortController`, retry from the failed step, atomic outputs, presets (4 built-ins + custom, JSON export/import)
- [x] **Batch mode** for Translate, Extract and Mux, with MKV ↔ subtitle pairing for mux
- [x] **LLM layer**: `<context>`/`<target>` chunks, parallel lanes, AIMD in-flight cap, structured JSON validated with Zod, per-line repair, termbase, SSE with cancellation and cost accounting, encrypted API key
- [x] **Term consistency pass** (local, no LLM)
- [x] **Job Memory**: validated cache keyed by context hash + language + model + glossary
- [x] **Preflight**: local token estimate × cache hit rate × live OpenRouter pricing, coverage report, confirmation before translating
- [x] **Media context** (TMDB): release-name parsing, conservative auto-match, local artwork cache
- [x] **External subtitles** for videos with no usable track: a file from disk or an OpenSubtitles search (movie hash + title), single-file wizard only
- [x] **Rate limits and retries**: per-lane limiter, 429 cooldown, free-model daily quota
- [x] **Frontend**: onboarding, Translate wizard, queue, Extract, Mux, Presets, Models, Logs, Settings; English and Brazilian Portuguese
- [x] **Parser diagnostics and encoding confidence** for subtitle files in the Translate wizard preflight
- [x] **Subtitle cleanup** before translation (SRT and WebVTT): optional steps, applied before the cost estimate; ASS/SSA stay untouched
- [x] **Per-line retry**: lines kept in the original can be sent again on their own, with the rest of the file as context, up to 7 days after the job ends
- [x] **Docker / headless server**: the same core behind an HTTP API and web UI (see [server.md](./server.md), [docker.md](./docker.md))
- [x] **Media-server integrations**: Jellyfin, Bazarr, Sonarr and Radarr (always on in Docker, off by default on Desktop; see [integrations.md](./integrations.md))

Known gaps: no batch view after leaving the page that created it and no "remove batch" (`batches:list` is unused); no encoding override in `jobs:create`; videos and the queue detail do not show parser diagnostics.
