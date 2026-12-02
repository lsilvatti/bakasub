# Headless server

`src/server/` runs BakaSub without Electron: the same main modules as the desktop, exposed over HTTP + Server-Sent Events. It is the base of the Docker version (epic #49). There is no web UI, authentication or Dockerfile yet (#45, #46, #48).

## Build and run

```sh
npm run build:server            # typecheck + vite SSR build -> out/server/index.mjs
BAKASUB_DATA_DIR=./data npm run start:server
```

`vite.server.config.mts` bundles `src/server/index.ts` as one ESM file; dependencies stay external, so the bundle runs next to `node_modules` (`npm ci --omit=dev`) and the `drizzle/` folder. The bundle has no `electron`, `electron-log` or `electron-updater` import.

## One core, two hosts

`src/main/bootstrap/create-app-core.ts` is the composition root both hosts call: database, Job Memory, vault, TMDB media context, subtitle sources, sidecars, the job layer (jobs, batches, presets, quality, preflight) and the operations registry, with their disposers registered on a `ShutdownCoordinator`. Each host only supplies what differs:

| Port               | Desktop (`src/main/index.ts`)            | Server (`src/server/boot.ts`)                       |
| ------------------ | ---------------------------------------- | --------------------------------------------------- |
| Paths              | `userData` (`config/paths.ts`)           | `BAKASUB_DATA_DIR` (`server/config.ts`)             |
| Log sink           | electron-log (`logging/electron-logger`) | JSON lines on stdout + log file (`NodeLogSink`)     |
| Vault master key   | OS keyring (`safeStorage`)               | `BAKASUB_MASTER_KEY` (`MasterKeyStorage`)           |
| Sidecar consent    | native dialog                            | `BAKASUB_ALLOW_SIDECAR_DOWNLOAD` (`EnvConsentGate`) |
| Dialogs / OS shell | Electron `dialog` / `shell`              | `NOT_AVAILABLE_ON_SERVER` (`headless-ports.ts`)     |
| Auto-update        | electron-updater                         | always `unsupported` (`disabledReason`)             |
| Notifications      | native (`ActivityNotifier`)              | none; job events reach clients through SSE          |
| Transport          | IPC (`ipc/register.ts`)                  | Fastify (`server/http/create-http-server.ts`)       |

The artwork protocol (`bakasub-media:`) is desktop-only for now (#45).

## Environment

| Variable                         | Default                           | Meaning                                                                                  |
| -------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------- |
| `BAKASUB_DATA_DIR`               | `/data`                           | Database (`bakasub.db`), `cache/`, `logs/`, `bin/`. Relative paths resolve from the cwd. |
| `BAKASUB_HOST` / `BAKASUB_PORT`  | `0.0.0.0` / `8080`                | Listen address.                                                                          |
| `BAKASUB_MASTER_KEY`             | –                                 | Vault master key, at least 16 characters.                                                |
| `BAKASUB_MASTER_KEY_FILE`        | `/run/secrets/bakasub_master_key` | File holding the key (Docker secret). Read when `BAKASUB_MASTER_KEY` is unset.           |
| `BAKASUB_ALLOW_SIDECAR_DOWNLOAD` | `false`                           | Allows downloading ffmpeg/mkvtoolnix from the manifest.                                  |
| `BAKASUB_SIDECARS`               | `managed`                         | `system` = only tools on the `PATH`, never download ([sidecars.md](./sidecars.md)).      |
| `BAKASUB_LOG_LEVEL`              | `info`                            | `debug` keeps the server verbose whatever the `logs.level` setting says.                 |
| `BAKASUB_MIGRATIONS_DIR`         | `<package>/drizzle`               | Migrations folder.                                                                       |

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

## Logs

`NodeLogSink` writes every entry as one `LogEntry` JSON line (the desktop file format) to stdout, for `docker logs`, and to `<data>/logs/main.log`, rotated at 5 MB keeping 5 files, which the Logs screen (`logs:tail`) reads. Secrets go through the same `Redactor`, and the job id comes from the same `AsyncLocalStorage` context. See [logging.md](./logging.md).

## Shutdown

`SIGTERM` (`docker stop`) and `SIGINT` run the `ShutdownCoordinator` in LIFO order: HTTP closes first (open SSE streams are ended), then running jobs are aborted with their child processes, then sidecars, Job Memory and the database (`wal_checkpoint(TRUNCATE)`). A second signal forces the exit. A failed boot releases what it opened and exits with code 1.

## Tests

`src/server/server.integration.test.ts` boots the real server on a temporary data dir and port `0`, checks `/healthz` and the envelope, creates an extract job over HTTP and follows it over SSE until it fails (no mkvtoolnix on the `PATH`, no network). Unit tests cover the config, the master key, the log sink, the consent gate, the SSE streams and the HTTP status mapping.
