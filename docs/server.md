# Headless server

`src/server/` runs BakaSub without Electron: the same main modules as the desktop, exposed over HTTP + Server-Sent Events. It is the base of the Docker version (packaged by [`Dockerfile`](../Dockerfile), see [Docker image](#docker-image) and [docker.md](./docker.md)) and serves the same React UI in the browser, protected by a sign-in session cookie, plus the read-only `/api/v1` endpoints for dashboards, reached with a dashboard API key ([api.md](./api.md)).

## Build and run

```sh
npm run build:web               # typecheck + renderer build -> out/renderer (served at /)
npm run build:server            # typecheck + vite SSR build -> out/server/index.mjs
npm run start:server -- --root ./local   # ./local/{data,config,media}
```

`vite.server.config.mts` bundles `src/server/index.ts` and every JS dependency as one ESM file. Only `SERVER_RUNTIME_PACKAGES` stay external, the ones that ship a binary (`@libsql/client`, `7zip-bin`): the bundle runs next to a `node_modules` holding just those (the Docker image copies them with `scripts/docker-runtime-modules.mjs`, ~13 MB) and the `drizzle/` folder. The bundle has no `electron`, `electron-log` or `electron-updater` import. `vite.web.config.mts` builds the same `out/renderer` as `electron-vite build` without the Electron main and preload.

### Run it locally

Without Docker, `npm run dev:web` runs the server version on this machine with everything under `.local-server/` (`--root`: `data/`, `config/` for `master_key` and `auth.json`, plus `media/` as the volume). The video tools come from the `PATH`:

It builds the server, then keeps `vite build --watch` and `node --watch` running so backend changes restart it, and serves the renderer with HMR on `http://localhost:5173` (`vite.web.config.mts`). The Vite dev server proxies `/api`, `/artwork` and `/healthz` to the backend on `:21111` (not the default `6565`, so it runs next to a local container) without rewriting the Host, so the server's same-origin check still passes.

The first visit shows the setup screen, which asks for the setup code printed in the terminal; delete `.local-server/config/auth.json` and restart to see it again. To check the production bundle (static files, CSP, `/config`), build and run the Docker image ([docker.md](./docker.md)).

`BAKASUB_PORT` (backend, default `21111`), `BAKASUB_WEB_PORT` (default `5173`) and any `BAKASUB_*` variable override the defaults.

## One core, two hosts

`src/main/bootstrap/create-app-core.ts` is the composition root both hosts call: database, Job Memory, vault, TMDB media context, subtitle sources, sidecars, the job layer (jobs, batches, presets, quality, preflight) and the operations registry, with their disposers registered on a `ShutdownCoordinator`. Each host only supplies what differs:

| Port             | Desktop (`src/main/index.ts`)            | Server (`src/server/boot.ts`)                            |
| ---------------- | ---------------------------------------- | -------------------------------------------------------- |
| Paths            | `userData` (`config/paths.ts`)           | `/data`, `/config`, mounted volumes (`server/config.ts`) |
| Log sink         | electron-log (`logging/electron-logger`) | JSON lines on stdout + log file (`NodeLogSink`)          |
| Vault master key | OS keyring (`safeStorage`)               | `/config/master_key` (`MasterKeyStorage`)                |
| Video tools      | managed: system, else download           | `system` only, never downloads (`refuseDownloads`)       |
| Dialogs          | Electron `dialog`                        | volume browser selection (`selectionPicker`)             |
| OS shell         | Electron `shell`                         | `NOT_AVAILABLE_ON_SERVER` (`headless-ports.ts`)          |
| Auto-update      | electron-updater                         | always `unsupported` (`disabledReason`)                  |
| Notifications    | native (`ActivityNotifier`)              | none; job events reach clients through SSE               |
| Transport        | IPC (`ipc/register.ts`)                  | Fastify (`server/http/create-http-server.ts`)            |

The artwork protocol (`bakasub-media:`) has an HTTP twin, `GET /artwork/tmdb/<size>/<file>` and `GET /artwork/(sonarr|radarr)/<id>/(poster|fanart)` (see [Web UI](#web-ui)).

## Environment

| Variable                        | Default                  | Meaning                                                                                                                                                                                                                                                   |
| ------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BAKASUB_HOST` / `BAKASUB_PORT` | `127.0.0.1` / `6565`     | Listen address (`0.0.0.0` must be opted into explicitly; the container image sets it).                                                                                                                                                                    |
| `BAKASUB_TRUST_PROXY`           | –                        | Comma-separated IPs/CIDRs of reverse proxies (`172.18.0.0/16`). Only their `X-Forwarded-For` sets `req.ip`, so rate limiting and the local network check see each client instead of the proxy. Invalid entries stop the boot.                             |
| `BAKASUB_ALLOWED_HOSTS`         | –                        | Comma-separated host names (`bakasub.example.com`, no scheme or port) accepted in `Host` besides IPs, `localhost`, dotless names and `.local`/`.lan`/`.home.arpa`/`.internal`. Needed for a reverse proxy's public domain. Invalid entries stop the boot. |
| `BAKASUB_LOG_LEVEL`             | `info`                   | `debug` keeps the server verbose whatever the `logs.level` setting says.                                                                                                                                                                                  |
| `BAKASUB_MIGRATIONS_DIR`        | `<package>/drizzle`      | Migrations folder.                                                                                                                                                                                                                                        |
| `BAKASUB_WEB_DIR`               | `<package>/out/renderer` | Renderer build served at `/`. Missing: API only (warning).                                                                                                                                                                                                |

Boolean flags accept `true/false`, `1/0`, `yes/no`, `on/off`. Any other value stops the boot instead of being read as "no".

## Secrets

The vault is the desktop's (`settings/secret-vault.ts`): a random 32-byte key encrypts each secret with AES-256-GCM. On the desktop the OS keyring wraps that key; on the server `MasterKeyStorage` wraps it with AES-256-GCM under a key derived from the master key (scrypt). The database alone then reveals nothing. The vault reports protection `os` in this case (the key lives outside the database).

`ensureMasterKey` (`platform/master-key.ts`) reads the master key from `/config/master_key` (at least 16 characters). When the file does not exist and the `/config` folder does, it writes a random 32-byte key there (mode `600`, never overwritten) and logs a warning to back it up. To use a key of your own, write it to that file before the first boot. So the container needs no configuration to encrypt its secrets. `/config` is a volume of its own on purpose: a key stored in `/data` would sit next to the database it protects. An unwritable `/config` stops the boot.

- **No `/config` folder** (fallback: the server run outside the container without `--root`): protection `none`, the vault key is stored raw in the database, a warning is logged at every boot and the UI shows its usual "not protected" warning. Anyone who reads the volume reads the secrets.
- **Key set later**: the raw key is re-wrapped on the next boot (same promotion as the desktop).
- **Key changed or lost**: the stored key cannot be unwrapped, the vault starts over and the saved API keys must be entered again (`secret vault master key was unrecoverable`).

The master key, the session secret of `auth.json` and the read-only API key are registered with the log redactor. The read-only API key (`bsk_…`) is generated and rotated in **Settings → Keys**, stored in the vault, shown once in the UI, and never written to logs.

## Security & threat model

BakaSub is **single-tenant**: there are no per-user accounts or fine-grained roles. Two credential classes protect the server:

1. **Web UI access (admin)** (`http/auth.ts`, `http/auth-config.ts`):
   - **Settings file:** `<config dir>/auth.json` (mode `600`, written via temp file + rename): `method` (`none` | `forms` | `null` until setup), `required` (`enabled` | `disabledForLocalAddresses`), `username`, `passwordHash` (`scrypt$N$r$p$salt$hash`, N = 2^15), `sessionSecret` (32 random bytes) and `sessionsNotBefore` (epoch ms of the last "sign out other browsers", `0` by default; files without it read as `0`). It is created on first boot with the secret only. A file that does not parse stops the boot instead of opening access. Deleting it brings the setup screen back and signs everyone out; `"method": "none"` in it opens the UI.
   - **Setup:** while `method` is `null`, every `ui` route answers `401` and `GET /api/auth/session` reports `setupRequired`. `POST /api/auth/setup` (public, once: `409 SETUP_DONE` afterwards) saves the method; with `forms` it also signs the caller in.
   - **Setup code:** while access is not set up, the boot generates a one-time code (8 base32 characters from `crypto.randomInt`, shown as `ABCD-EFGH`; `http/setup-code.ts`) kept only in memory and logged at `warn` (`web access not set up: open the web UI and enter the setup code …`), so it shows in `docker logs` whatever the log level. Setup without it, or with a wrong one, answers `401 INVALID_SETUP_CODE` and counts in the sign-in limit (same per-IP bucket as `/api/auth/login`); the comparison ignores case, spaces and dashes and runs in constant time (HMAC digests). The code dies with a successful setup; a restart before setup prints a new one. It closes the window between starting the container and the owner opening the page, when anyone reaching the port could otherwise pick `none` or register their own password.
   - **Sign-in:** `POST /api/auth/login` (`{ username, password }`) sets an `HttpOnly`, `SameSite=Lax` cookie (`bakasub_session` over HTTP, `__Host-bakasub_session` over HTTPS, 7 days). Over plain HTTP both names are read; over HTTPS only `__Host-bakasub_session` is, so a plain `bakasub_session` planted by a sibling subdomain or an HTTP response (cookie tossing) never opens a session there. Sign-out revokes and clears both names. The cookie is stateless, `v2.<issued at>.<nonce>.<HMAC>`, signed with `sessionSecret` and a stamp of the method, user and password hash (`http/session-token.ts`): a restart keeps everyone signed in, and a new method, user or password signs everyone out. Sliding: a cookie used past half of its life (3.5 days) gets a new one with the same nonce on that response, so an active browser stays signed in and signing out still refuses every copy. Signing out one browser (`POST /api/auth/logout`) refuses that session's nonce for a full lifetime from then, in memory and in `<config dir>/revoked-sessions.json` (mode `600`, temp file + rename, written before the response), so it stays refused after a restart (`http/revoked-sessions.ts`). Expired nonces are dropped on load and on every sign-out, and at most 4096 are kept (the ones expiring first go). A file that exists but cannot be read moves `sessionsNotBefore` to the boot time (every browser signs in again, fail closed) and is rewritten empty.
   - **Sign out other browsers:** `POST /api/auth/logout-all` (UI session only, `409` when the method is not `forms`) saves `sessionsNotBefore = now` in `auth.json` and gives the caller a new session. Every cookie issued before it is refused, also after a restart. The value never moves back. A wrong user name costs the same scrypt time as a wrong password.
   - **Local addresses:** with `disabledForLocalAddresses`, requests from loopback, RFC 1918 and link-local addresses (IPv4 and IPv6, `::ffff:` mapped included; `http/local-address.ts`) skip the sign-in. Fail-closed behind a proxy: when a request carries `X-Forwarded-For`, `Forwarded` or `X-Real-IP` and the TCP peer (`req.socket.remoteAddress`) is not in `BAKASUB_TRUST_PROXY`, the exception is skipped and the session is required; the first such request logs a warning naming `BAKASUB_TRUST_PROXY`. A trusted peer must send `X-Forwarded-For` (the only header that sets `req.ip`), and the decision uses the forwarded address. Setups that hide the client without a header (rootless Docker/Podman, IPv6 through `docker-proxy`) are documented in [docker.md](./docker.md#reverse-proxy--tls).
   - **Changing it:** `GET` / `PUT /api/auth/config` (UI session only, `Cache-Control: no-store`; the read-only key gets `403`) back **Settings → Keys → Access**. While the method is `forms`, every `PUT` must carry `currentPassword`: missing or wrong → `401 INVALID_CREDENTIALS`, and the check counts in the sign-in limit (same per-IP bucket as `/api/auth/login`), so a stolen cookie or the local-network exception cannot change the password or turn sign-in off. Going from `none` to `forms` needs no current password. A new user name needs a new password; the caller gets a fresh session.
   - **Fail-closed scope:** the scope comes only from the matched route's `config.auth`, never from `req.url`. The router matches the percent-decoded path (`/%61pi/invoke/...` hits `/api/invoke/:channel`), so a prefix check on the raw URL could be bypassed. A route without `auth`, and the not-found handler, need a session (an anonymous request that matches no route gets `401` instead of `404`; `GET` still falls through the public frontend route first). A new public route must declare `config: { auth: 'public' }`.
   - Required for `/api/invoke/*`, `/api/events`, `/api/fs/list`, `/api/presets/export`, `/api/presets/import`, `/api/logs/export`, `/api/auth/config`, and `/artwork/*`.
   - `GET /healthz`, `/api/auth/session`, `/api/auth/setup`, `/api/auth/login`, `/api/auth/logout`, and the static frontend bundle (`/`, `/assets/*`) are public so health checks, setup and the sign-in screen work.
2. **Read-only dashboard API key:** generated/rotated in **Settings → Keys** (`server.apiKey` in the vault). Accepted in `x-api-key` or `Authorization: Bearer <key>`.
   - Authorizes only routes explicitly tagged as `readonly` (`/api/v1/*`, see [api.md](./api.md)).
   - Rejected with `403 FORBIDDEN` on UI/control routes (`/api/invoke/*`, `/api/events`, `/api/fs/list`, `/api/presets/*`, `/api/logs/export`, `/artwork/*`).

### Protections & boundaries

- **Bind address:** defaults to `127.0.0.1` so accidental local runs are not exposed on the LAN. The container image sets `BAKASUB_HOST=0.0.0.0`; the published port decides the exposure.
- **Constant-time verification:** user names, session signatures and API keys are compared via HMAC-SHA256 + `crypto.timingSafeEqual` so neither content nor length leaks through timing; passwords via scrypt.
- **Password strength:** at least 8 characters (`AUTH_PASSWORD_MIN_LENGTH`), checked by the server and the form.
- **Brute-force rate limiting:** login attempts (`10` / `5 min`) and API key attempts (`30` / `1 min`) per client return `429 Too Many Requests` with `Retry-After`. Each attempt is counted *before* the password or key is checked, so parallel requests cannot slip past the limit; a correct password or key clears the client's count. A client is an IPv4 address or an IPv6 `/64` prefix. At most `4` password checks (scrypt, 32 MiB each) run at once across all clients; the excess gets `429` with `Retry-After: 1`. Behind a reverse proxy, set `BAKASUB_TRUST_PROXY`: otherwise every client has the proxy's IP and shares one bucket.
- **Host allowlist (DNS rebinding):** before any route, public ones and the static frontend included, the `Host` header must be an IP literal (v4, or v6 in brackets), `localhost`, a name without a dot (`nas`), a name ending in `.local`, `.lan`, `.home.arpa` or `.internal`, or one of `BAKASUB_ALLOWED_HOSTS` (exact match, case and trailing dot ignored, port ignored). Anything else, or no `Host`, gets `403 FORBIDDEN` (`http/allowed-host.ts`). Without it a site that re-points its own name at this server would pass the same-origin check below (its `Origin` matches its `Host`) and, from a browser on the LAN, skip the sign-in with method `none` or **Except on the local network**.
- **Same-origin only:** the UI is served by the server itself, so there is no CORS. Requests carrying an `Origin` header must match the request's own origin (`Host`, and the scheme of the connection or of a proxy listed in `BAKASUB_TRUST_PROXY`); other origins, preflights included, and `Origin: null` fail with `403 FORBIDDEN` and get no `Access-Control-*` header. Clients without `Origin` (`curl`, Homepage's server-side fetch) are allowed.
- **Filesystem confinement (mounted volumes):** the media roots are the mount points of `/proc/self/mountinfo` other than `/`, `/data`, `/config`, `/tmp`, `/app` and system trees (`files/mounted-volumes.ts`), so the folders declared as volumes are the ones offered, under the same path; with `--root`, its `media/`. all paths sent to `dialog:*`, `media:probe`, `files:inspect`, `subtitles:search`, `jobs:create`, `jobs:start-preview`, `batches:plan`, and `batches:create` are resolved via `VolumeRoots.resolve` (`realpath`, no `..`, no symlinks escaping the roots) before execution; paths outside the configured roots return `422 INVALID_PATH` (`outside-roots`). One exception, for subtitle *inputs* only (`jobs:create` / `jobs:start-preview` `subtitle.path` and `subtitles[].path`, and `files:inspect`): a file saved by `subtitles:download` in `<cache>/opensubtitles` is accepted (`files/subtitle-cache-root.ts`: `realpath`, a regular file directly in that folder, a subtitle extension). It is never accepted as a video source, a `translate` source (the output is written next to the source) or in a batch (a `pipeline` batch item takes only a subtitle inside the roots, `batches:create` `items[].subtitle.path`), and the rest of `/data` stays refused.

### Reverse proxy & TLS recommendation

BakaSub serves plain HTTP and does **not** terminate TLS itself. When exposing the server outside `localhost` (on a LAN or over the internet):

- **Always place a TLS-terminating reverse proxy in front of BakaSub** (e.g. Caddy, Nginx, or Traefik) so passwords, session cookies, and API keys are never sent in cleartext.
- Forward `Host` and `X-Forwarded-Proto: https` (Caddy sets both automatically; in Nginx set `proxy_set_header Host $http_host;` and `proxy_set_header X-Forwarded-Proto $scheme;`) and list the proxy in `BAKASUB_TRUST_PROXY`: the server reads `X-Forwarded-Proto` only from a listed proxy, so the `Secure` attribute on session cookies and the same-origin `Origin` check follow the real scheme. Without the listing, the header is ignored.
- Keep SSE buffering disabled on `/api/events` (`proxy_buffering off;` in Nginx).
- Set `BAKASUB_TRUST_PROXY` to the proxy's address or network so login rate limiting sees each client.
- If the proxy serves a public domain (`bakasub.example.com`), list it in `BAKASUB_ALLOWED_HOSTS`, or every request gets `403 Host not allowed`. Home names (`bakasub.lan`, `nas.local`) and IPs need nothing. Give BakaSub a name of its own rather than the server's: browsers share cookies across every port of a host name ([docker.md](./docker.md#host-name--the-session-cookie)).
- Mount `/config` as a named volume so secrets in `bakasub.db` remain encrypted at rest, and back up `/config/master_key`.

## HTTP API

All bodies are JSON. Authentication (`auth.ts`) runs in an `onRequest` hook; unauthenticated requests receive `401 UNAUTHORIZED`, invalid keys receive `401`, and read-only keys on UI routes receive `403 FORBIDDEN`.

- `GET /healthz` → `{ "status": "ok" }` (public).
- `GET /api/v1/{health,stats,jobs}` — read-only dashboard API authenticated by `x-api-key` or `Authorization: Bearer` (see [api.md](./api.md)).
- `GET /api/auth/session` → `{ ok: true, data: { authenticated, setupRequired, method } }` (public).
- `POST /api/auth/setup` — `{ setupCode, method, required?, username?, password? }`, first access only (public; `401 INVALID_SETUP_CODE` for a missing or wrong code, `409 SETUP_DONE` afterwards).
- `POST /api/auth/login` — `{ username, password }` → sets the session cookie (`bakasub_session`, or `__Host-bakasub_session` over HTTPS; `HttpOnly; SameSite=Lax; Path=/`) (public, rate-limited, `401 INVALID_CREDENTIALS`).
- `GET /api/auth/config` → `{ method, required, username }`; `PUT /api/auth/config` — `{ method, required, username?, password?, currentPassword? }` (UI session only; `currentPassword` required while the method is `forms`).
- `POST /api/auth/logout` — clears the session cookie (public).
- `POST /api/auth/logout-all` — signs every other browser out and sets a new cookie for the caller (UI session only).
- `POST /api/invoke/:channel` — any channel of `INVOKE_CHANNELS`, payload as the body (no body for `void` operations). The response is the same envelope as IPC, `{ ok: true, data } | { ok: false, error: { code, message } }`, validated by the same Zod schemas (`runOperation`) and path-checked against the mounted media volumes. Status: `200` ok, `400` `INVALID_INPUT` (also malformed JSON), `401` `UNAUTHORIZED`, `403` `FORBIDDEN`, `404` unknown channel, `422` any domain error (`INVALID_PATH`, `JOB_NOT_FOUND`, `NOT_AVAILABLE_ON_SERVER`…), `429` `RATE_LIMITED`, `500` `INTERNAL`.
- `GET /api/events[?channels=jobs:progress,logs:entry]` — the event bus as SSE. Each frame is `event: <channel>` + `data: <JSON payload>`; a `: ping` comment every 15 s keeps proxies from closing the stream; `retry: 3000`. Without `channels`, every event is sent (`jobs:progress`, `sidecars:progress`, `sidecars:changed`, `app:update-state`, `logs:entry`). `logs:entry` only flows while a client has called `logs:watch` with `{ on: true }`.
  - Limits: at most 64 open streams overall (`503`) and 8 per client address, IPv6 counted per /64 (`429`), both with `Retry-After: 30`. A client that stops reading is dropped once 1 MiB is waiting in its socket buffer, so a stalled browser cannot make the server hold every event for it.
  - A stream lives as long as the sign-in that opened it: signing out, **Sign out everywhere** and a new user or password end the affected streams at once, and an expired session loses its stream at the next heartbeat. The renewed session cookie (sliding expiry) is sent on the stream's response like on any other route.

```sh
# Sign in and keep the session cookie
curl -c cookies.txt -X POST http://127.0.0.1:6565/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"admin","password":"<password>"}'
curl -b cookies.txt -N http://127.0.0.1:6565/api/events?channels=jobs:progress &
curl -b cookies.txt -X POST http://127.0.0.1:6565/api/invoke/jobs:create \
  -H 'content-type: application/json' \
  -d '{"kind":"extract","source":"/media/ep01.mkv","trackIds":[2]}'
```

### Adding a read-only route

Read-only routes are registered via `ReadRouteRegistry` (`src/server/http/read-route-registry.ts`) and defined in `src/server/http/api-v1.ts`:

- `defineReadRoute({ path, query?, handle })` enforces `GET`-only paths and Zod query validation.
- `ReadRouteRegistry.mount(app, '/api/v1')` attaches every registered route with `config: { auth: 'readonly' }`.
- Adding a new `/api/v1/*` endpoint only requires appending a `defineReadRoute(...)` entry in `src/server/http/api-v1.ts` (no changes to `create-http-server.ts`, `auth.ts`, or `boot.ts`).

## Web UI

`registerWebRoutes` (`http/web-routes.ts`) adds what the browser needs to `/api/invoke` and `/api/events`:

- `GET /` and the build's files (`BAKASUB_WEB_DIR`). Paths are decoded, `..` refused and the real path must stay in the folder. HTML is sent `no-cache` with a CSP header (`WEB_CSP`: everything `'self'`, `data:` images and fonts, no framing, no `<base>`, no form actions) on top of the build's `<meta>` CSP; hashed `assets/` are immutable. Unknown `/api/*` paths keep the JSON 404.
- `GET /api/fs/list?path=&show=media|subtitle|any|none&query=` → `IpcResult<VolumeListing>` (`shared/web-api.ts`). Without `path`: the roots. Otherwise one folder of a root: folders first, natural order, only files of the shown extensions, no dotfiles, at most 2,000 entries (`truncated`); `query` (≤ 256 chars) keeps only names containing it, case and accents ignored, applied before that cap so a larger folder can still be searched; `writable` (the volume browser warns on a read-only folder: outputs are saved next to the source). `VolumeRoots` (`files/volume-roots.ts`) resolves every path with `realpath` first, so `..` and symlinks leaving the roots are refused (`INVALID_PATH` `outside-roots`, status 422) and such links are not listed.
- `POST /api/presets/export` — `{ ids }` → `application/json` attachment (`Content-Disposition` with RFC 5987 UTF-8 `filename*`, `X-Preset-Count`, `Cache-Control: no-store`). Nothing is written on the server.
- `POST /api/presets/import` — `{ text, onConflict?, fileName? }` → `IpcResult<PresetImportResult>`. Validates the `MAX_PRESET_FILE_BYTES` (1 MiB) byte limit and delegates to `PresetService.importPresets` (Zod + `rename`/`skip` conflict handling), the same validation used by the desktop.
- `GET /api/logs/export` — `text/plain` attachment (`bakasub-logs-YYYY-MM-DD.log`, `Cache-Control: no-store`) with the redacted log files, streamed (`streamLogsForExport`), without writing on the server. `?jobId=` keeps only that job's lines (`bakasub-logs-<id8>-YYYY-MM-DD.log`).
- `GET /artwork/tmdb/<size>/<file>` and `GET /artwork/(sonarr|radarr)/<id>/(poster|fanart)`: the artwork cache through `parseArtworkUrl` / `parseArrArtworkUrl`, as `bakasub-media:` does on the desktop (`404` for anything else or unknown Sonarr/Radarr IDs, `502` when upstream fails).

**Dialogs & path confinement.** The operations still ask the host's `FilePicker`. Per request, `context(body)` builds a `selectionPicker` from the body's `selection` field (what the person picked in the browser) and attaches `checkPaths` (`files/path-policy.ts`) so every path passed to `media:probe`, `files:inspect`, `subtitles:search`, `jobs:create`, `jobs:start-preview`, `batches:plan`, and `batches:create` is resolved via `VolumeRoots.resolve` (`422 INVALID_PATH` outside the roots; subtitle inputs may also be OpenSubtitles downloads, see *Filesystem confinement*). No selection means cancelled, and `saveFile` via `/api/invoke/*` remains `NOT_AVAILABLE_ON_SERVER` (the web UI downloads exports through `/api/presets/export` and `/api/logs/export`, and uploads preset JSON through `/api/presets/import`).

## Docker image

- **Two-stage [`Dockerfile`](../Dockerfile)**, base images pinned by digest:
  1. `build` (`node:26-trixie-slim`): `npm ci --ignore-scripts`, then `npm run build:web` (renderer only, no Electron main/preload) and `npm run build:server`, which bundles every JS dependency into `out/server/index.mjs`. `scripts/docker-runtime-modules.mjs` copies the only packages left external, the ones that ship a binary (`@libsql/client` with its `linux-x64-gnu` build, `7zip-bin` for `x64`), to `/runtime/node_modules`.
  2. `runtime` (`debian:forky-slim`): copies the Node 26 binary (`libatomic1`, `ca-certificates`), installs `ffmpeg` and `mkvtoolnix` via `apt`, creates user `bakasub` (`1000:1000`), and copies `/runtime/node_modules` (~13 MB), `out/server/`, `out/renderer/`, `drizzle/`, and `package.json`.
- **Keeping it patched:** Dependabot ([`.github/dependabot.yml`](../.github/dependabot.yml)) proposes new base image digests, and [`docker-rebuild.yml`](../.github/workflows/docker-rebuild.yml) rebuilds the latest stable release every Monday without cache, so the Debian packages pick up security fixes (`debian:forky` is Testing, without Debian security team support).

## Logs

`NodeLogSink` writes every entry as one `LogEntry` JSON line (the desktop file format) to stdout, for `docker logs`, and to `<data>/logs/main.log`, rotated at 5 MB keeping 5 files, which the Logs screen (`logs:tail`) reads. Secrets go through the same `Redactor`, and the job id comes from the same `AsyncLocalStorage` context. See [logging.md](./logging.md).

## Shutdown

`SIGTERM` (`docker stop`) and `SIGINT` run the `ShutdownCoordinator` in LIFO order: HTTP closes first (open SSE streams are ended), then running jobs are aborted with their child processes, then sidecars, Job Memory and the database (`wal_checkpoint(TRUNCATE)`). A second signal forces the exit. A failed boot releases what it opened and exits with code 1.

## Tests

`src/server/server.integration.test.ts` boots the real server on a temporary data dir and port `0`, checks `/healthz` and the envelope, the web UI, the volume browser and the dialog selection (paths outside the roots dropped), creates an extract job over HTTP and follows it over SSE until it fails (no mkvtoolnix on the `PATH`, no network). Unit tests cover the config, the master key, the log sink, the consent gate, the SSE streams, the HTTP status mapping, `VolumeRoots` (traversal, symlinks out, sibling prefixes) and the web routes.
