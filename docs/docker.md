# Docker (Server Mode)

BakaSub ships an official **`linux/amd64`** container image at [`ghcr.io/lsilvatti/bakasub`](https://github.com/lsilvatti/bakasub/pkgs/container/bakasub). It runs the same Node backend and React web UI as the desktop app ([server.md](./server.md)), plus the read-only `/api/v1` dashboard endpoints ([api.md](./api.md)), without Electron.

- **Supported architecture:** `linux/amd64` only (`arm64` is out of scope).
- **Container defaults:** binds `0.0.0.0:8080` inside the container (the example compose publishes it on `127.0.0.1` only), stores state in `/data`, sets `BAKASUB_SIDECARS=system`, and runs as non-root user `bakasub` (`1000:1000`).
- **Sidecar exception:** unlike desktop builds (which never bundle third-party binaries), the Docker image installs `ffmpeg` (≥ 9.0.2) and `mkvtoolnix` (≥ 103.0) via Debian `apt` (`debian:forky-slim`) so `SystemSidecarManager` finds them on `PATH` without downloading anything at runtime ([sidecars.md](./sidecars.md)).

---

## Installation

### Docker Compose (recommended)

Use the example [`docker-compose.yml`](../docker-compose.yml) at the repository root:

1. Edit the volume paths in `docker-compose.yml` to point at your media and output folders. No environment variable is required.

2. Start the container:

   ```sh
   docker compose up -d
   ```

   On first boot the server generates the vault master key in `/config/master_key` and a random access token.

3. Read the access token from the first-boot logs:

   ```sh
   docker logs bakasub | grep "initial web login token"
   ```

4. Open `http://localhost:8080` and sign in with it. Afterwards the token is shown in **Settings → Keys**, where **New token** replaces it and signs out every other browser.

   The example compose publishes the port on `127.0.0.1` only. To reach it from another machine, put a reverse proxy with HTTPS in front ([below](#reverse-proxy--tls)); changing the line to `'8080:8080'` opens it to the whole network over plain HTTP, and Docker's port rules bypass ufw/firewalld.

5. Back up `/config/master_key` (see [Backup & Restore](#backup--restore)).

> **Upgrading from the Docker secret setup:** if your compose file mounts the `bakasub_master_key` secret, keep it. The secret is read before `/config/master_key`; dropping it makes the server generate a different key, and the saved API keys must be entered again.

### `docker run`

```sh
docker run -d \
  --name bakasub \
  --init \
  --restart unless-stopped \
  -p 127.0.0.1:8080:8080 \
  --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -v bakasub_data:/data \
  -v bakasub_config:/config \
  -v /path/to/media:/media \
  -v /path/to/output:/output \
  ghcr.io/lsilvatti/bakasub:latest
```

### Fixed access token (optional)

Without `BAKASUB_ADMIN_TOKEN` the server generates the token and the web UI can replace it. To set your own instead, it must have **at least 64 characters** (the server refuses to start otherwise). Generate one in the terminal:

```sh
# Linux / macOS (64 hex characters)
openssl rand -hex 32

# Without openssl, using the image itself
docker run --rm --entrypoint node ghcr.io/lsilvatti/bakasub:latest \
  -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Windows PowerShell
-join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
```

Put it in a `.env` file next to `docker-compose.yml` (keep the file out of git) and uncomment `BAKASUB_ADMIN_TOKEN` in the compose file:

```sh
echo "BAKASUB_ADMIN_TOKEN=$(openssl rand -hex 32)" >> .env
chmod 600 .env
docker compose up -d
```

A fixed token cannot be replaced from **Settings → Keys**: change `.env` and recreate the container instead.

### Reverse proxy & TLS

BakaSub serves plain HTTP. When exposing the server outside `localhost` or over the internet, place a TLS-terminating reverse proxy (Caddy, Nginx, Traefik) in front of it, forward `Host` and `X-Forwarded-Proto: https`, and disable buffering on `/api/events` (SSE). Set `BAKASUB_TRUST_PROXY` to the proxy's IP or Docker network (for example `172.18.0.0/16`): otherwise every visitor shares the proxy's address and a few wrong logins lock everyone out for 5 minutes. See [server.md](./server.md#reverse-proxy--tls-recommendation).

### Hardening

The example compose runs the container with a read-only root filesystem (`read_only: true`, `/tmp` as `tmpfs`), no Linux capabilities (`cap_drop: [ALL]`) and `no-new-privileges`. The app writes only to `/data`, `/config` and the media folders, and `ffmpeg` decodes media you did not make, so keep these options. The release workflow runs its smoke test with the same flags.

---

## Volumes & Storage Rules

| Container path | Purpose                                                  | Notes                                                                                                                                                                                   |
| -------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/data`        | SQLite database (`bakasub.db`), logs, job cache          | Declared as `VOLUME /data`. Owned by UID/GID `1000:1000`. **Local disk only.**                                                                                                          |
| `/config`      | Vault master key (`master_key`), generated on first boot | Declared as `VOLUME /config`. Mount a **named** volume or folder: an anonymous one is lost when the container is recreated, and the saved API keys with it. Keep it apart from `/data`. |
| `/media`       | Source videos and subtitles                              | Included in default `BAKASUB_MEDIA_DIRS`. Mount `:ro` if writing to `/output`.                                                                                                          |
| `/output`      | Translated subtitle / muxed MKV output folder            | Included in default `BAKASUB_MEDIA_DIRS`. Must be writable by UID `1000`.                                                                                                               |

### Keep `/data` on local disk (never NFS/SMB)

SQLite runs in **WAL mode** (`journal_mode = WAL` with `-wal` and `-shm` files). WAL relies on POSIX `fcntl` byte-range locking and shared memory mapping (`mmap` on `-shm`) that network filesystems (**NFS**, **SMB/CIFS**, **SSHFS**) either do not implement reliably or disable across hosts.

- **Always mount `/data` on a local filesystem** (ext4, xfs, btrfs, or local ZFS dataset on the Docker host). Putting `bakasub.db` on NFS can cause `SQLITE_BUSY`, `SQLITE_IOERR`, or database corruption.
- **`/media` and `/output` can live on NFS/SMB** (for example a NAS share mounted on the Docker host and bind-mounted into the container): only media reads and finished output writes happen there.

### Permissions

The container runs as `bakasub` (`UID 1000`, `GID 1000`). If you bind-mount host directories instead of a named Docker volume, ensure UID/GID `1000` can write to `/data` and `/config` (and `/output`, plus `/media` if writing outputs next to source videos):

```sh
chown -R 1000:1000 /path/to/bakasub-data /path/to/output
```

---

## Environment Variables & Secrets

None is required. The image bakes in the server defaults (`BAKASUB_HOST=0.0.0.0`, `BAKASUB_PORT=8080`, `BAKASUB_DATA_DIR=/data`, `BAKASUB_SIDECARS=system`). Override or configure behavior with:

| Variable                  | Container default                 | Description                                                                                                                                                                                       |
| ------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BAKASUB_ADMIN_TOKEN`     | –                                 | Optional fixed access token, **64+ characters** ([how to generate](#fixed-access-token-optional)). If unset, one is generated on first boot, printed once on stdout and shown in Settings → Keys. |
| `BAKASUB_TRUST_PROXY`     | –                                 | Comma-separated IPs/CIDRs of the reverse proxy. Only their `X-Forwarded-For` sets the client IP used by login rate limiting.                                                                      |
| `BAKASUB_MASTER_KEY`      | –                                 | Optional vault master key (min. 16 chars). Overrides `/config/master_key`.                                                                                                                        |
| `BAKASUB_MASTER_KEY_FILE` | `/run/secrets/bakasub_master_key` | Optional file with the master key (Docker secret). Read before `/config/master_key`.                                                                                                              |
| `BAKASUB_MEDIA_DIRS`      | `/media,/output`                  | Comma-separated folders exposed in the web UI file browser. `/` is rejected; missing folders are skipped.                                                                                         |
| `BAKASUB_LOG_LEVEL`       | `info`                            | `info` or `debug`. `debug` stays verbose regardless of the in-app log level setting.                                                                                                              |
| `BAKASUB_PORT`            | `8080`                            | HTTP port inside the container (`HEALTHCHECK` reads this variable too).                                                                                                                           |
| `BAKASUB_DATA_DIR`        | `/data`                           | Data directory path inside the container.                                                                                                                                                         |
| `BAKASUB_SIDECARS`        | `system`                          | Uses `ffmpeg`/`mkvtoolnix` installed in the image; never downloads external sidecar archives.                                                                                                     |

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

# The master key, kept in a separate archive
docker run --rm \
  -v bakasub_config:/config:ro \
  -v "$PWD":/backup \
  alpine tar -czf /backup/bakasub-config-$(date +%F).tar.gz -C /config .

docker compose start bakasub
```

> **Back up your master key too:** `/config/master_key` (or `BAKASUB_MASTER_KEY` / the `bakasub_master_key` secret if you use one). Store it apart from the `/data` archive (in a password manager or encrypted backup). Without the matching master key, the encrypted vault (`openrouter.apiKey`, `tmdb.credential`, `opensubtitles.apiKey`, `server.apiKey`, `server.adminToken`) resets on boot and keys must be re-entered.

To restore, stop the container, extract the archive into `/data` (preserving `1000:1000` ownership), restore the same master key into `/config`, and start the container again.

---

## Image Build & Size

- **Two-stage [`Dockerfile`](../Dockerfile)**, base images pinned by digest:
  1. `build` (`node:26-trixie-slim`): `npm ci --ignore-scripts`, then `npm run build:web` (renderer only, no Electron main/preload) and `npm run build:server`, which bundles every JS dependency into `out/server/index.mjs`. `scripts/docker-runtime-modules.mjs` copies the only packages left external, the ones that ship a binary (`@libsql/client` with its `linux-x64-gnu` build, `7zip-bin` for `x64`), to `/runtime/node_modules`.
  2. `runtime` (`debian:forky-slim`): copies the Node 26 binary (`libatomic1`, `ca-certificates`), installs `ffmpeg` and `mkvtoolnix` via `apt`, creates user `bakasub` (`1000:1000`), and copies `/runtime/node_modules` (~13 MB), `out/server/`, `out/renderer/`, `drizzle/`, and `package.json`.
- **Keeping it patched:** Dependabot ([`.github/dependabot.yml`](../.github/dependabot.yml)) proposes new base image digests, and [`docker-rebuild.yml`](../.github/workflows/docker-rebuild.yml) rebuilds the latest stable release every Monday without cache, so the Debian packages pick up security fixes (`debian:forky` is Testing, without Debian security team support).
- **Measured image size (`linux/amd64`, v1.1.0, before the server bundle; `node_modules` is now ~13 MB):**
  - **Compressed OCI content size:** `262 MB` (`docker images`)
  - **Uncompressed disk usage:** `1.06 GB` (`1,061,843,549` bytes via `docker image inspect`)
  - **Layer breakdown (`docker history`):**
    - `debian:forky-slim` base: `90.4 MB`
    - Node.js 26 binary (`/usr/local/bin/node`): `153 MB`
    - `apt` tools (`ffmpeg` 9.0.2, `mkvtoolnix` 104.0, `ca-certificates`, `libatomic1`): `337 MB`
    - Production `node_modules`: `215 MB`
    - Application bundle (`out/server`, `out/renderer`, `drizzle`, `package.json`): `~3.6 MB`
