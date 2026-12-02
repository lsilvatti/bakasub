# Headless server

`src/server/` runs BakaSub without Electron: the same main modules as the desktop, exposed over HTTP + Server-Sent Events. It is the base of the Docker version (epic #49) and serves the same React UI in the browser (#45). There is no authentication or Dockerfile yet (#46, #48).

## Build and run

```sh
npx electron-vite build         # renderer build -> out/renderer (served at /)
npm run build:server            # typecheck + vite SSR build -> out/server/index.mjs
BAKASUB_DATA_DIR=./data BAKASUB_MEDIA_DIRS=./media,./output npm run start:server
```

`vite.server.config.mts` bundles `src/server/index.ts` as one ESM file; dependencies stay external, so the bundle runs next to `node_modules` (`npm ci --omit=dev`) and the `drizzle/` folder. The bundle has no `electron`, `electron-log` or `electron-updater` import.

## One core, two hosts

`src/main/bootstrap/create-app-core.ts` is the composition root both hosts call: database, Job Memory, vault, TMDB media context, subtitle sources, sidecars, the job layer (jobs, batches, presets, quality, preflight) and the operations registry, with their disposers registered on a `ShutdownCoordinator`. Each host only supplies what differs:

| Port             | Desktop (`src/main/index.ts`)            | Server (`src/server/boot.ts`)                       |
| ---------------- | ---------------------------------------- | --------------------------------------------------- |
| Paths            | `userData` (`config/paths.ts`)           | `BAKASUB_DATA_DIR` (`server/config.ts`)             |
| Log sink         | electron-log (`logging/electron-logger`) | JSON lines on stdout + log file (`NodeLogSink`)     |
| Vault master key | OS keyring (`safeStorage`)               | `BAKASUB_MASTER_KEY` (`MasterKeyStorage`)           |
| Sidecar consent  | native dialog                            | `BAKASUB_ALLOW_SIDECAR_DOWNLOAD` (`EnvConsentGate`) |
| Dialogs          | Electron `dialog`                        | volume browser selection (`selectionPicker`)        |
| OS shell         | Electron `shell`                         | `NOT_AVAILABLE_ON_SERVER` (`headless-ports.ts`)     |
| Auto-update      | electron-updater                         | always `unsupported` (`disabledReason`)             |
| Notifications    | native (`ActivityNotifier`)              | none; job events reach clients through SSE          |
| Transport        | IPC (`ipc/register.ts`)                  | Fastify (`server/http/create-http-server.ts`)       |

The artwork protocol (`bakasub-media:`) has an HTTP twin, `GET /artwork/tmdb/<size>/<file>` (see [Web UI](#web-ui)).

## Environment

| Variable                         | Default                           | Meaning                                                                                                               |
| -------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `BAKASUB_DATA_DIR`               | `/data`                           | Database (`bakasub.db`), `cache/`, `logs/`, `bin/`. Relative paths resolve from the cwd.                              |
| `BAKASUB_HOST` / `BAKASUB_PORT`  | `0.0.0.0` / `8080`                | Listen address.                                                                                                       |
| `BAKASUB_MASTER_KEY`             | –                                 | Vault master key, at least 16 characters.                                                                             |
| `BAKASUB_MASTER_KEY_FILE`        | `/run/secrets/bakasub_master_key` | File holding the key (Docker secret). Read when `BAKASUB_MASTER_KEY` is unset.                                        |
| `BAKASUB_ALLOW_SIDECAR_DOWNLOAD` | `false`                           | Allows downloading ffmpeg/mkvtoolnix from the manifest.                                                               |
| `BAKASUB_SIDECARS`               | `managed`                         | `system` = only tools on the `PATH`, never download ([sidecars.md](./sidecars.md)).                                   |
| `BAKASUB_LOG_LEVEL`              | `info`                            | `debug` keeps the server verbose whatever the `logs.level` setting says.                                              |
| `BAKASUB_MIGRATIONS_DIR`         | `<package>/drizzle`               | Migrations folder.                                                                                                    |
| `BAKASUB_MEDIA_DIRS`             | `/media,/output`                  | Comma-separated folders the web UI can browse and pick from. `/` is refused. Missing ones are skipped with a warning. |
| `BAKASUB_WEB_DIR`                | `<package>/out/renderer`          | Renderer build served at `/`. Missing: API only (warning).                                                            |

Boolean flags accept `true/false`, `1/0`, `yes/no`, `on/off`. Any other value stops the boot instead of being read as "no".

## Secrets

The vault is the desktop's (`settings/secret-vault.ts`): a random 32-byte key encrypts each secret with AES-256-GCM. On the desktop the OS keyring wraps that key; on the server `MasterKeyStorage` wraps it with AES-256-GCM under a key derived from `BAKASUB_MASTER_KEY` (scrypt). The database alone then reveals nothing. The vault reports protection `os` in this case (the key lives outside the database).

- **No master key** (fallback): protection `none`, the vault key is stored raw in the database, a warning is logged at every boot and the UI shows its usual "not protected" warning. Anyone who reads the volume reads the secrets.
- **Key set later**: the raw key is re-wrapped on the next boot (same promotion as the desktop).
- **Key changed or lost**: the stored key cannot be unwrapped, the vault starts over and the saved API keys must be entered again (`secret vault master key was unrecoverable`).

The master key is registered with the log redactor.

## HTTP API

All bodies are JSON. No authentication yet: #46 adds it in `onRequest`/`preHandler` hooks; the read-only dashboard API (#47) comes as a Fastify plugin.

- `GET /healthz` → `{ "status": "ok", "version": "1.1.0" }`.
- `POST /api/invoke/:channel` — any channel of `INVOKE_CHANNELS`, payload as the body (no body for `void` operations). The response is the same envelope as IPC, `{ ok: true, data } | { ok: false, error: { code, message } }`, validated by the same Zod schemas (`runOperation`). Status: `200` ok, `400` `INVALID_INPUT` (also malformed JSON), `404` unknown channel, `422` any domain error (`JOB_NOT_FOUND`, `NOT_AVAILABLE_ON_SERVER`…), `500` `INTERNAL`.
- `GET /api/events[?channels=jobs:progress,logs:entry]` — the event bus as SSE. Each frame is `event: <channel>` + `data: <JSON payload>`; a `: ping` comment every 15 s keeps proxies from closing the stream; `retry: 3000`. Without `channels`, every event is sent (`jobs:progress`, `sidecars:progress`, `sidecars:changed`, `app:update-state`, `logs:entry`). `logs:entry` only flows while a client has called `logs:watch` with `{ on: true }`.

```sh
curl -N localhost:8080/api/events?channels=jobs:progress &
curl -X POST localhost:8080/api/invoke/jobs:create \
  -H 'content-type: application/json' \
  -d '{"kind":"extract","source":"/media/ep01.mkv","trackIds":[2]}'
```

## Web UI

`registerWebRoutes` (`http/web-routes.ts`) adds what the browser needs to `/api/invoke` and `/api/events`:

- `GET /` and the build's files (`BAKASUB_WEB_DIR`). Paths are decoded, `..` refused and the real path must stay in the folder. HTML is sent `no-cache` with a CSP header (`WEB_CSP`: everything `'self'`, `data:` images and fonts, no framing, no `<base>`, no form actions) on top of the build's `<meta>` CSP; hashed `assets/` are immutable. Unknown `/api/*` paths keep the JSON 404.
- `GET /api/fs/list?path=&show=media|subtitle|any|none` → `IpcResult<VolumeListing>` (`shared/web-api.ts`). Without `path`: the roots. Otherwise one folder of a root: folders first, natural order, only files of the shown extensions, no dotfiles, at most 2,000 entries (`truncated`), `writable` for the output folder. `VolumeRoots` (`files/volume-roots.ts`) resolves every path with `realpath` first, so `..` and symlinks leaving the roots are refused (`INVALID_PATH` `outside-roots`, status 422) and such links are not listed.
- `GET /artwork/tmdb/<size>/<file>`: the artwork cache through `parseArtworkUrl`, as `bakasub-media:` does on the desktop (404 for anything else, 502 when TMDB fails).

**Dialogs.** The operations still ask the host's `FilePicker`. Per request, `context(body)` builds a `selectionPicker` from the body's `selection` field (what the person picked in the browser): `openFiles` keeps only the paths inside the roots, `openDirectory` requires a folder inside them, no selection means cancelled, `saveFile` is `NOT_AVAILABLE_ON_SERVER` (preset and log export). The operation then validates as on the desktop (`validateInputFile`, `validateOutputDir`). Only the dialog channels are confined to the roots: `media:probe`, `jobs:create` and `batches:plan` take any absolute path (the UI never sends another one); with no authentication yet (#46), the server must not be exposed beyond a trusted network.

## Logs

`NodeLogSink` writes every entry as one `LogEntry` JSON line (the desktop file format) to stdout, for `docker logs`, and to `<data>/logs/main.log`, rotated at 5 MB keeping 5 files, which the Logs screen (`logs:tail`) reads. Secrets go through the same `Redactor`, and the job id comes from the same `AsyncLocalStorage` context. See [logging.md](./logging.md).

## Shutdown

`SIGTERM` (`docker stop`) and `SIGINT` run the `ShutdownCoordinator` in LIFO order: HTTP closes first (open SSE streams are ended), then running jobs are aborted with their child processes, then sidecars, Job Memory and the database (`wal_checkpoint(TRUNCATE)`). A second signal forces the exit. A failed boot releases what it opened and exits with code 1.

## Tests

`src/server/server.integration.test.ts` boots the real server on a temporary data dir and port `0`, checks `/healthz` and the envelope, the web UI, the volume browser and the dialog selection (paths outside the roots dropped), creates an extract job over HTTP and follows it over SSE until it fails (no mkvtoolnix on the `PATH`, no network). Unit tests cover the config, the master key, the log sink, the consent gate, the SSE streams, the HTTP status mapping, `VolumeRoots` (traversal, symlinks out, sibling prefixes) and the web routes.
