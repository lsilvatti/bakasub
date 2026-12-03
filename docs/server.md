# Headless server

`src/server/` runs BakaSub without Electron: the same main modules as the desktop, exposed over HTTP + Server-Sent Events. It is the base of the Docker version (epic #49, packaged by [`Dockerfile`](../Dockerfile) and documented in [docker.md](./docker.md)) and serves the same React UI in the browser (#45), protected by admin session cookies and a read-only dashboard API key (#46), plus the read-only `/api/v1` endpoints for dashboards ([api.md](./api.md)).

## Build and run

```sh
npm run build:web               # typecheck + renderer build -> out/renderer (served at /)
npm run build:server            # typecheck + vite SSR build -> out/server/index.mjs
BAKASUB_DATA_DIR=./data BAKASUB_MEDIA_DIRS=./media,./output npm run start:server
```

`vite.server.config.mts` bundles `src/server/index.ts` and every JS dependency as one ESM file. Only `SERVER_RUNTIME_PACKAGES` stay external, the ones that ship a binary (`@libsql/client`, `7zip-bin`): the bundle runs next to a `node_modules` holding just those (the Docker image copies them with `scripts/docker-runtime-modules.mjs`, ~13 MB) and the `drizzle/` folder. The bundle has no `electron`, `electron-log` or `electron-updater` import. `vite.web.config.mts` builds the same `out/renderer` as `electron-vite build` without the Electron main and preload.

### Run it locally

Without Docker, `npm run dev:web` runs the server version on this machine with throwaway credentials (token `bakasub-dev-token000…`, padded to the 64 characters the server requires, and a fixed master key) and everything under `.local-server/` (`data/`, plus `media/` and `output/` as the volumes):

It builds the server, then keeps `vite build --watch` and `node --watch` running so backend changes restart it, and serves the renderer with HMR on `http://localhost:5173` (`vite.web.config.mts`). The Vite dev server proxies `/api`, `/artwork` and `/healthz` to the backend on `:21111` (not 8080, often taken on desktops) without rewriting the Host, so the server's same-origin check still passes.

The token comes from `BAKASUB_ADMIN_TOKEN`, so the web UI cannot replace it; run `BAKASUB_ADMIN_TOKEN= npm run dev:web` to get a generated one and try **New token**. To check the production bundle (static files, CSP, `/config`), build and run the Docker image ([docker.md](./docker.md)).

`BAKASUB_PORT` (backend, default `21111`), `BAKASUB_WEB_PORT` (default `5173`) and any `BAKASUB_*` variable override the defaults.

## One core, two hosts

`src/main/bootstrap/create-app-core.ts` is the composition root both hosts call: database, Job Memory, vault, TMDB media context, subtitle sources, sidecars, the job layer (jobs, batches, presets, quality, preflight) and the operations registry, with their disposers registered on a `ShutdownCoordinator`. Each host only supplies what differs:

| Port             | Desktop (`src/main/index.ts`)            | Server (`src/server/boot.ts`)                       |
| ---------------- | ---------------------------------------- | --------------------------------------------------- |
| Paths            | `userData` (`config/paths.ts`)           | `BAKASUB_DATA_DIR` (`server/config.ts`)             |
| Log sink         | electron-log (`logging/electron-logger`) | JSON lines on stdout + log file (`NodeLogSink`)     |
| Vault master key | OS keyring (`safeStorage`)               | `/config/master_key` (`MasterKeyStorage`)           |
| Sidecar consent  | native dialog                            | `BAKASUB_ALLOW_SIDECAR_DOWNLOAD` (`EnvConsentGate`) |
| Dialogs          | Electron `dialog`                        | volume browser selection (`selectionPicker`)        |
| OS shell         | Electron `shell`                         | `NOT_AVAILABLE_ON_SERVER` (`headless-ports.ts`)     |
| Auto-update      | electron-updater                         | always `unsupported` (`disabledReason`)             |
| Notifications    | native (`ActivityNotifier`)              | none; job events reach clients through SSE          |
| Transport        | IPC (`ipc/register.ts`)                  | Fastify (`server/http/create-http-server.ts`)       |

The artwork protocol (`bakasub-media:`) has an HTTP twin, `GET /artwork/tmdb/<size>/<file>` (see [Web UI](#web-ui)).

## Environment

| Variable                         | Default                                                      | Meaning                                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BAKASUB_DATA_DIR`               | `/data`                                                      | Database (`bakasub.db`), `cache/`, `logs/`, `bin/`. Relative paths resolve from the cwd.                                                                                                                                                                                                                                   |
| `BAKASUB_HOST` / `BAKASUB_PORT`  | `127.0.0.1` / `8080`                                         | Listen address (`0.0.0.0` must be opted into explicitly; the container image sets it).                                                                                                                                                                                                                                     |
| `BAKASUB_ADMIN_TOKEN`            | –                                                            | Optional fixed access token for the web login, **at least 64 characters** (`openssl rand -hex 32`; shorter stops the boot). When unset, a random 64-character token is generated on first boot, saved in the vault, printed once on stdout (never in the log file) and shown in Settings → Keys, where it can be replaced. |
| `BAKASUB_TRUST_PROXY`            | –                                                            | Comma-separated IPs/CIDRs of reverse proxies (`172.18.0.0/16`). Only their `X-Forwarded-For` sets `req.ip`, so rate limiting counts each client instead of the proxy. Invalid entries stop the boot.                                                                                                                       |
| `BAKASUB_MASTER_KEY`             | –                                                            | Vault master key, at least 16 characters. Optional: overrides the files below.                                                                                                                                                                                                                                             |
| `BAKASUB_MASTER_KEY_FILE`        | `/run/secrets/bakasub_master_key`, then `/config/master_key` | File holding the key. When none exists and `/config` is mounted, `/config/master_key` is generated on first boot.                                                                                                                                                                                                          |
| `BAKASUB_ALLOW_SIDECAR_DOWNLOAD` | `false`                                                      | Allows downloading ffmpeg/mkvtoolnix from the manifest.                                                                                                                                                                                                                                                                    |
| `BAKASUB_SIDECARS`               | `managed`                                                    | `system` = only tools on the `PATH`, never download ([sidecars.md](./sidecars.md)).                                                                                                                                                                                                                                        |
| `BAKASUB_LOG_LEVEL`              | `info`                                                       | `debug` keeps the server verbose whatever the `logs.level` setting says.                                                                                                                                                                                                                                                   |
| `BAKASUB_MIGRATIONS_DIR`         | `<package>/drizzle`                                          | Migrations folder.                                                                                                                                                                                                                                                                                                         |
| `BAKASUB_MEDIA_DIRS`             | `/media,/output`                                             | Comma-separated folders the web UI can browse and pick from. `/` is refused. Missing ones are skipped with a warning.                                                                                                                                                                                                      |
| `BAKASUB_WEB_DIR`                | `<package>/out/renderer`                                     | Renderer build served at `/`. Missing: API only (warning).                                                                                                                                                                                                                                                                 |

Boolean flags accept `true/false`, `1/0`, `yes/no`, `on/off`. Any other value stops the boot instead of being read as "no".

## Secrets

The vault is the desktop's (`settings/secret-vault.ts`): a random 32-byte key encrypts each secret with AES-256-GCM. On the desktop the OS keyring wraps that key; on the server `MasterKeyStorage` wraps it with AES-256-GCM under a key derived from the master key (scrypt). The database alone then reveals nothing. The vault reports protection `os` in this case (the key lives outside the database).

`ensureMasterKey` (`platform/master-key.ts`) looks for the master key in this order: `BAKASUB_MASTER_KEY`, the file in `BAKASUB_MASTER_KEY_FILE`, the Docker secret `/run/secrets/bakasub_master_key`, then `/config/master_key`. When none exists and the `/config` folder does, it writes a random 32-byte key to `/config/master_key` (mode `600`, never overwritten) and logs a warning to back it up. So the container needs no configuration to encrypt its secrets. `/config` is a volume of its own on purpose: a key stored in `/data` would sit next to the database it protects. An unwritable `/config` stops the boot.

- **No master key and no `/config`** (fallback, e.g. `npm run start:server`): protection `none`, the vault key is stored raw in the database, a warning is logged at every boot and the UI shows its usual "not protected" warning. Anyone who reads the volume reads the secrets.
- **Key set later**: the raw key is re-wrapped on the next boot (same promotion as the desktop).
- **Key changed or lost**: the stored key cannot be unwrapped, the vault starts over and the saved API keys must be entered again (`secret vault master key was unrecoverable`).

The master key, admin token and read-only API key are registered with the log redactor. The first-boot token is the one exception the operator must read: `NodeLogSink.writeStdoutOnly` prints it on stdout only, so it never reaches `main.log`, the Logs screen or a log export. The read-only API key (`bsk_…`) is generated and rotated in **Settings → Keys**, stored in the vault, shown once in the UI, and never written to logs.

## Security & threat model

BakaSub is **single-tenant**: there are no per-user accounts or fine-grained roles. Two credential classes protect the server:

1. **Web UI session (admin):** `POST /api/auth/login` exchanges the access token (`BAKASUB_ADMIN_TOKEN`, or the random token generated on first boot and printed once on stdout) for an `HttpOnly`, `SameSite=Lax` session cookie (`bakasub_session`). Sessions live in memory: a restart signs everyone out.
   - **Viewing and replacing it** (`http/admin-token.ts`): `GET /api/auth/token` returns `{ token, fixed }` to a signed-in admin (`Cache-Control: no-store`; the read-only key gets `403`), which Settings → Keys shows masked until asked. `POST /api/auth/token/rotate` saves a new random token in the vault, ends every session and opens a fresh one for the caller. A token set by `BAKASUB_ADMIN_TOKEN` is `fixed` and cannot be rotated (`403`).
   - Required for `/api/invoke/*`, `/api/events`, `/api/fs/list`, `/api/presets/export`, `/api/presets/import`, `/api/logs/export`, `/api/auth/token*`, and `/artwork/*`.
   - `GET /healthz`, `/api/auth/session`, `/api/auth/login`, `/api/auth/logout`, and the static frontend bundle (`/`, `/assets/*`) are public so health checks and the login screen work.
2. **Read-only dashboard API key:** generated/rotated in **Settings → Keys** (`server.apiKey` in the vault). Accepted in `x-api-key` or `Authorization: Bearer <key>`.
   - Authorizes only routes explicitly tagged as `readonly` (`/api/v1/*`, see [api.md](./api.md)).
   - Rejected with `403 FORBIDDEN` on UI/control routes (`/api/invoke/*`, `/api/events`, `/api/fs/list`, `/api/presets/*`, `/api/logs/export`, `/artwork/*`).

### Protections & boundaries

- **Bind address:** defaults to `127.0.0.1` so accidental local runs are not exposed on the LAN. The container image sets `BAKASUB_HOST=0.0.0.0`; the published port decides the exposure.
- **Constant-time verification:** admin tokens and API keys are compared via HMAC-SHA256 + `crypto.timingSafeEqual` so neither content nor length leaks through timing.
- **Token strength:** the generated token has 64 base64url characters (384 bits); a fixed `BAKASUB_ADMIN_TOKEN` shorter than 64 characters stops the boot.
- **Brute-force rate limiting:** failed logins (`10` failures / `5 min` per IP) and failed API key attempts (`30` failures / `1 min` per IP) return `429 Too Many Requests` with `Retry-After`. Behind a reverse proxy, set `BAKASUB_TRUST_PROXY`: otherwise every client has the proxy's IP and shares one bucket.
- **Same-origin only:** the UI is served by the server itself, so there is no CORS. Requests carrying an `Origin` header must match the request's own origin (`Host` + `X-Forwarded-Proto`); other origins, preflights included, and `Origin: null` fail with `403 FORBIDDEN` and get no `Access-Control-*` header. Clients without `Origin` (`curl`, Homepage's server-side fetch) are allowed.
- **Filesystem confinement (`BAKASUB_MEDIA_DIRS`):** all paths sent to `dialog:*`, `media:probe`, `files:inspect`, `subtitles:search`, `jobs:create`, `jobs:start-preview`, `batches:plan`, and `batches:create` are resolved via `VolumeRoots.resolve` (`realpath`, no `..`, no symlinks escaping the roots) before execution; paths outside the configured roots return `422 INVALID_PATH` (`outside-roots`).

### Reverse proxy & TLS recommendation

BakaSub serves plain HTTP and does **not** terminate TLS itself. When exposing the server outside `localhost` (on a LAN or over the internet):

- **Always place a TLS-terminating reverse proxy in front of BakaSub** (e.g. Caddy, Nginx, or Traefik) so admin tokens, session cookies, and API keys are never sent in cleartext.
- Forward `Host` and `X-Forwarded-Proto: https` (Caddy sets both automatically; in Nginx set `proxy_set_header Host $http_host;` and `proxy_set_header X-Forwarded-Proto $scheme;`) so the server sets the `Secure` attribute on session cookies and validates same-origin `Origin` headers accurately.
- Keep SSE buffering disabled on `/api/events` (`proxy_buffering off;` in Nginx).
- Set `BAKASUB_TRUST_PROXY` to the proxy's address or network so login rate limiting sees each client.
- Mount `/config` as a volume (or provide `BAKASUB_MASTER_KEY` / the Docker secret `bakasub_master_key`) so secrets in `bakasub.db` remain encrypted at rest, and back up `/config/master_key`.

## HTTP API

All bodies are JSON. Authentication (`auth.ts`) runs in an `onRequest` hook; unauthenticated requests receive `401 UNAUTHORIZED`, invalid keys receive `401`, and read-only keys on UI routes receive `403 FORBIDDEN`.

- `GET /healthz` → `{ "status": "ok", "version": "1.1.0" }` (public).
- `GET /api/v1/{health,stats,jobs}` — read-only dashboard API authenticated by `x-api-key` or `Authorization: Bearer` (see [api.md](./api.md)).
- `GET /api/auth/session` → `{ ok: true, data: { authenticated: boolean } }` (public).
- `GET /api/auth/token` → `{ ok: true, data: { token, fixed } }`; `POST /api/auth/token/rotate` → the same with the new token (admin session only).
- `POST /api/auth/login` — `{ token }` → sets `bakasub_session` cookie (`HttpOnly; SameSite=Lax; Path=/`) (public, rate-limited).
- `POST /api/auth/logout` — clears the session cookie (public).
- `POST /api/invoke/:channel` — any channel of `INVOKE_CHANNELS`, payload as the body (no body for `void` operations). The response is the same envelope as IPC, `{ ok: true, data } | { ok: false, error: { code, message } }`, validated by the same Zod schemas (`runOperation`) and path-checked against `BAKASUB_MEDIA_DIRS`. Status: `200` ok, `400` `INVALID_INPUT` (also malformed JSON), `401` `UNAUTHORIZED`, `403` `FORBIDDEN`, `404` unknown channel, `422` any domain error (`INVALID_PATH`, `JOB_NOT_FOUND`, `NOT_AVAILABLE_ON_SERVER`…), `429` `RATE_LIMITED`, `500` `INTERNAL`.
- `GET /api/events[?channels=jobs:progress,logs:entry]` — the event bus as SSE. Each frame is `event: <channel>` + `data: <JSON payload>`; a `: ping` comment every 15 s keeps proxies from closing the stream; `retry: 3000`. Without `channels`, every event is sent (`jobs:progress`, `sidecars:progress`, `sidecars:changed`, `app:update-state`, `logs:entry`). `logs:entry` only flows while a client has called `logs:watch` with `{ on: true }`.

```sh
# Sign in and keep the session cookie
curl -c cookies.txt -X POST http://127.0.0.1:8080/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"token":"<admin-token>"}'
curl -b cookies.txt -N http://127.0.0.1:8080/api/events?channels=jobs:progress &
curl -b cookies.txt -X POST http://127.0.0.1:8080/api/invoke/jobs:create \
  -H 'content-type: application/json' \
  -d '{"kind":"extract","source":"/media/ep01.mkv","trackIds":[2]}'
```

## Web UI

`registerWebRoutes` (`http/web-routes.ts`) adds what the browser needs to `/api/invoke` and `/api/events`:

- `GET /` and the build's files (`BAKASUB_WEB_DIR`). Paths are decoded, `..` refused and the real path must stay in the folder. HTML is sent `no-cache` with a CSP header (`WEB_CSP`: everything `'self'`, `data:` images and fonts, no framing, no `<base>`, no form actions) on top of the build's `<meta>` CSP; hashed `assets/` are immutable. Unknown `/api/*` paths keep the JSON 404.
- `GET /api/fs/list?path=&show=media|subtitle|any|none` → `IpcResult<VolumeListing>` (`shared/web-api.ts`). Without `path`: the roots. Otherwise one folder of a root: folders first, natural order, only files of the shown extensions, no dotfiles, at most 2,000 entries (`truncated`), `writable` for the output folder. `VolumeRoots` (`files/volume-roots.ts`) resolves every path with `realpath` first, so `..` and symlinks leaving the roots are refused (`INVALID_PATH` `outside-roots`, status 422) and such links are not listed.
- `POST /api/presets/export` — `{ ids }` → `application/json` attachment (`Content-Disposition` with RFC 5987 UTF-8 `filename*`, `X-Preset-Count`, `Cache-Control: no-store`). Nothing is written on the server.
- `POST /api/presets/import` — `{ text, onConflict?, fileName? }` → `IpcResult<PresetImportResult>`. Validates the `MAX_PRESET_FILE_BYTES` (1 MiB) byte limit and delegates to `PresetService.importPresets` (Zod + `rename`/`skip` conflict handling), the same validation used by the desktop.
- `GET /api/logs/export` — `text/plain` attachment (`bakasub-logs-YYYY-MM-DD.log`, `Cache-Control: no-store`) with the redacted log files (`readLogsForExport`), without writing on the server.
- `GET /artwork/tmdb/<size>/<file>`: the artwork cache through `parseArtworkUrl`, as `bakasub-media:` does on the desktop (404 for anything else, 502 when TMDB fails).

**Dialogs & path confinement.** The operations still ask the host's `FilePicker`. Per request, `context(body)` builds a `selectionPicker` from the body's `selection` field (what the person picked in the browser) and attaches `checkPaths` (`files/path-policy.ts`) so every path passed to `media:probe`, `files:inspect`, `subtitles:search`, `jobs:create`, `jobs:start-preview`, `batches:plan`, and `batches:create` is resolved via `VolumeRoots.resolve` (`422 INVALID_PATH` outside the roots). No selection means cancelled, and `saveFile` via `/api/invoke/*` remains `NOT_AVAILABLE_ON_SERVER` (the web UI downloads exports through `/api/presets/export` and `/api/logs/export`, and uploads preset JSON through `/api/presets/import`).

## Logs

`NodeLogSink` writes every entry as one `LogEntry` JSON line (the desktop file format) to stdout, for `docker logs`, and to `<data>/logs/main.log`, rotated at 5 MB keeping 5 files, which the Logs screen (`logs:tail`) reads. Secrets go through the same `Redactor`, and the job id comes from the same `AsyncLocalStorage` context. See [logging.md](./logging.md).

## Shutdown

`SIGTERM` (`docker stop`) and `SIGINT` run the `ShutdownCoordinator` in LIFO order: HTTP closes first (open SSE streams are ended), then running jobs are aborted with their child processes, then sidecars, Job Memory and the database (`wal_checkpoint(TRUNCATE)`). A second signal forces the exit. A failed boot releases what it opened and exits with code 1.

## Tests

`src/server/server.integration.test.ts` boots the real server on a temporary data dir and port `0`, checks `/healthz` and the envelope, the web UI, the volume browser and the dialog selection (paths outside the roots dropped), creates an extract job over HTTP and follows it over SSE until it fails (no mkvtoolnix on the `PATH`, no network). Unit tests cover the config, the master key, the log sink, the consent gate, the SSE streams, the HTTP status mapping, `VolumeRoots` (traversal, symlinks out, sibling prefixes) and the web routes.
