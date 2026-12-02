# Docker (Server Mode)

BakaSub ships an official **`linux/amd64`** container image at [`ghcr.io/lsilvatti/bakasub`](https://github.com/lsilvatti/bakasub/pkgs/container/bakasub). It runs the same Node backend and React web UI as the desktop app ([server.md](./server.md)), plus the read-only `/api/v1` dashboard endpoints ([api.md](./api.md)), without Electron.

- **Supported architecture:** `linux/amd64` only (`arm64` is out of scope).
- **Container defaults:** binds `0.0.0.0:8080`, stores state in `/data`, sets `BAKASUB_SIDECARS=system`, and runs as non-root user `bakasub` (`1000:1000`).
- **Sidecar exception:** unlike desktop builds (which never bundle third-party binaries), the Docker image installs `ffmpeg` (≥ 9.0.2) and `mkvtoolnix` (≥ 103.0) via Debian `apt` (`debian:forky-slim`) so `SystemSidecarManager` finds them on `PATH` without downloading anything at runtime ([sidecars.md](./sidecars.md)).

---

## Installation

### Docker Compose (recommended)

Use the example [`docker-compose.yml`](../docker-compose.yml) at the repository root:

1. Create the vault master key secret (minimum 16 characters — keep a backup of this file):

   ```sh
   mkdir -p secrets
   openssl rand -base64 32 > ./secrets/bakasub_master_key
   chmod 600 ./secrets/bakasub_master_key
   ```

2. Edit the volume paths in `docker-compose.yml` to point at your media and output folders, and optionally set `BAKASUB_ADMIN_TOKEN` (for example in a `.env` file).

3. Start the container:

   ```sh
   docker compose up -d
   ```

4. If you did not set `BAKASUB_ADMIN_TOKEN`, read the generated login token from the first-boot logs:

   ```sh
   docker logs bakasub | grep "initial web login token"
   ```

5. Open `http://<server-ip>:8080` and sign in with the admin token.

### `docker run`

```sh
docker run -d \
  --name bakasub \
  --init \
  --restart unless-stopped \
  -p 8080:8080 \
  -e BAKASUB_ADMIN_TOKEN="change-me-to-a-strong-token" \
  -e BAKASUB_MASTER_KEY="change-me-at-least-16-chars" \
  -v bakasub_data:/data \
  -v /path/to/media:/media \
  -v /path/to/output:/output \
  ghcr.io/lsilvatti/bakasub:latest
```

> **Reverse proxy & TLS:** BakaSub serves plain HTTP. When exposing the server outside `localhost` or over the internet, place a TLS-terminating reverse proxy (Caddy, Nginx, Traefik) in front of it, forward `Host` and `X-Forwarded-Proto: https`, and disable buffering on `/api/events` (SSE). See [server.md](./server.md#reverse-proxy--tls-recommendation).

---

## Volumes & Storage Rules

| Container path | Purpose                                         | Notes                                                                          |
| -------------- | ----------------------------------------------- | ------------------------------------------------------------------------------ |
| `/data`        | SQLite database (`bakasub.db`), logs, job cache | Declared as `VOLUME /data`. Owned by UID/GID `1000:1000`. **Local disk only.** |
| `/media`       | Source videos and subtitles                     | Included in default `BAKASUB_MEDIA_DIRS`. Mount `:ro` if writing to `/output`. |
| `/output`      | Translated subtitle / muxed MKV output folder   | Included in default `BAKASUB_MEDIA_DIRS`. Must be writable by UID `1000`.      |

### Keep `/data` on local disk (never NFS/SMB)

SQLite runs in **WAL mode** (`journal_mode = WAL` with `-wal` and `-shm` files). WAL relies on POSIX `fcntl` byte-range locking and shared memory mapping (`mmap` on `-shm`) that network filesystems (**NFS**, **SMB/CIFS**, **SSHFS**) either do not implement reliably or disable across hosts.

- **Always mount `/data` on a local filesystem** (ext4, xfs, btrfs, or local ZFS dataset on the Docker host). Putting `bakasub.db` on NFS can cause `SQLITE_BUSY`, `SQLITE_IOERR`, or database corruption.
- **`/media` and `/output` can live on NFS/SMB** (for example a NAS share mounted on the Docker host and bind-mounted into the container): only media reads and finished output writes happen there.

### Permissions

The container runs as `bakasub` (`UID 1000`, `GID 1000`). If you bind-mount host directories instead of a named Docker volume, ensure UID/GID `1000` can write to `/data` (and `/output`, plus `/media` if writing outputs next to source videos):

```sh
chown -R 1000:1000 /path/to/bakasub-data /path/to/output
```

---

## Environment Variables & Secrets

The image bakes in the server defaults (`BAKASUB_HOST=0.0.0.0`, `BAKASUB_PORT=8080`, `BAKASUB_DATA_DIR=/data`, `BAKASUB_SIDECARS=system`). Override or configure behavior with:

| Variable                  | Container default                 | Description                                                                                               |
| ------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `BAKASUB_ADMIN_TOKEN`     | –                                 | Password/token for web UI login. If unset, a random token is generated on first boot and logged once.     |
| `BAKASUB_MASTER_KEY`      | –                                 | Vault master key (min. 16 chars) encrypting stored API keys inside `bakasub.db`.                          |
| `BAKASUB_MASTER_KEY_FILE` | `/run/secrets/bakasub_master_key` | File containing the master key (used automatically by Docker secrets when `BAKASUB_MASTER_KEY` is unset). |
| `BAKASUB_MEDIA_DIRS`      | `/media,/output`                  | Comma-separated folders exposed in the web UI file browser. `/` is rejected; missing folders are skipped. |
| `BAKASUB_CORS_ORIGINS`    | –                                 | Comma-separated allowed origins (e.g. `https://bakasub.example.com`) when accessed across origins.        |
| `BAKASUB_LOG_LEVEL`       | `info`                            | `info` or `debug`. `debug` stays verbose regardless of the in-app log level setting.                      |
| `BAKASUB_HOST`            | `0.0.0.0`                         | Listen address inside the container.                                                                      |
| `BAKASUB_PORT`            | `8080`                            | HTTP port inside the container (`HEALTHCHECK` reads this variable too).                                   |
| `BAKASUB_DATA_DIR`        | `/data`                           | Data directory path inside the container.                                                                 |
| `BAKASUB_SIDECARS`        | `system`                          | Uses `ffmpeg`/`mkvtoolnix` installed in the image; never downloads external sidecar archives.             |

---

## Healthcheck & Dashboard API

- **Container healthcheck (`HEALTHCHECK`):** polls `GET /healthz` on `127.0.0.1:${BAKASUB_PORT:-8080}` every `30s` (`start-period=15s`, `timeout=5s`, `retries=3`). `/healthz` is public and returns `{ "status": "ok", "version": "<version>" }`.
- **Dashboard API (`/api/v1/*`):** generate a read-only API key (`bsk_…`) in **Settings → Keys** to query `/api/v1/health`, `/api/v1/stats`, and `/api/v1/jobs` (for example from a Homepage `customapi` widget). See [api.md](./api.md).

---

## Updating

In-container auto-update is disabled (`AppUpdater` reports `unsupported`). Updates are performed by pulling a new image tag:

```sh
docker compose pull
docker compose up -d
```

- Release tags `vX.Y.Z` publish `ghcr.io/lsilvatti/bakasub:X.Y.Z` and move `ghcr.io/lsilvatti/bakasub:latest`.
- Pre-release tags (such as `v1.2.0-rc.1`) publish only `ghcr.io/lsilvatti/bakasub:1.2.0-rc.1` and do **not** update `:latest`.
- Drizzle migrations in `drizzle/` run automatically on container startup.

---

## Backup & Restore

Stop the container before backing up `/data` so `ShutdownCoordinator` checkpoints and truncates the SQLite WAL cleanly (`PRAGMA wal_checkpoint(TRUNCATE)`):

```sh
docker compose stop bakasub

# Archive /data (named volume example)
docker run --rm \
  -v bakasub_data:/data:ro \
  -v "$PWD":/backup \
  alpine tar -czf /backup/bakasub-data-$(date +%F).tar.gz -C /data .

docker compose start bakasub
```

> **Back up your master key too:** if you use `BAKASUB_MASTER_KEY` or `./secrets/bakasub_master_key`, store it alongside your backup (in a password manager or encrypted backup). Without the matching master key, the encrypted vault (`openrouter.apiKey`, `tmdb.credential`, `opensubtitles.apiKey`, `server.apiKey`, `server.adminToken`) resets on boot and keys must be re-entered.

To restore, stop the container, extract the archive into `/data` (preserving `1000:1000` ownership), ensure the same `bakasub_master_key` secret is mounted, and start the container again.

---

## Image Build & Size

- **Multi-stage [`Dockerfile`](../Dockerfile):**
  1. `deps` (`node:26-trixie-slim`): installs production dependencies (`npm ci --omit=dev --ignore-scripts`) with Linux `x64` `@libsql/client` prebuilt native binaries, stripping unused Windows/macOS/non-amd64 artifacts.
  2. `build` (`node:26-trixie-slim`): runs `npm run build` (typecheck + Vite renderer SPA) and `npm run build:server` (`out/server/index.mjs`).
  3. `runtime` (`debian:forky-slim`): copies the Node 26 binary (`libatomic1`, `ca-certificates`), installs `ffmpeg` and `mkvtoolnix` via `apt`, creates user `bakasub` (`1000:1000`), and copies only `node_modules/`, `out/server/`, `out/renderer/`, `drizzle/`, and `package.json`.
- **Measured image size (`linux/amd64`, v1.1.0):**
  - **Compressed OCI content size:** `262 MB` (`docker images`)
  - **Uncompressed disk usage:** `1.06 GB` (`1,061,843,549` bytes via `docker image inspect`)
  - **Layer breakdown (`docker history`):**
    - `debian:forky-slim` base: `90.4 MB`
    - Node.js 26 binary (`/usr/local/bin/node`): `153 MB`
    - `apt` tools (`ffmpeg` 9.0.2, `mkvtoolnix` 104.0, `ca-certificates`, `libatomic1`): `337 MB`
    - Production `node_modules`: `215 MB`
    - Application bundle (`out/server`, `out/renderer`, `drizzle`, `package.json`): `~3.6 MB`
