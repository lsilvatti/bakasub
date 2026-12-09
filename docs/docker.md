# Docker (Server Mode)

BakaSub ships an official **`linux/amd64`** container image at [`ghcr.io/lsilvatti/bakasub`](https://github.com/lsilvatti/bakasub/pkgs/container/bakasub). It runs the same app as the desktop version, in the browser ([server.md](./server.md)), plus the read-only `/api/v1` dashboard endpoints ([api.md](./api.md)).

- **Supported architecture:** `linux/amd64` only (`arm64` is out of scope).
- **Container defaults:** binds `0.0.0.0:6565` inside the container (the example compose publishes it on `127.0.0.1` only), stores state in `/data` and `/config`, and runs as non-root user `bakasub` (`1000:1000`).
- **Video tools:** `ffmpeg` (≥ 9.0.2) and `mkvtoolnix` (≥ 103.0) come installed in the image; the server never downloads anything ([sidecars.md](./sidecars.md)).

---

## Installation

### Docker Compose (recommended)

Use the example [`docker-compose.yml`](../docker-compose.yml) at the repository root:

1. Edit the volume paths in `docker-compose.yml` to point at your media folders (writable: outputs are saved next to each video, and muxing replaces the video). Every folder you mount appears in the web UI under the same path (`./anime:/anime` shows `/anime`). No environment variable is required.

2. Start the container:

   ```sh
   docker compose up -d
   ```

   On first boot the server generates the vault master key in `/config/master_key` and the web access settings in `/config/auth.json`.

3. Open `http://localhost:6565`. The first screen asks for the **setup code** and how browsers sign in. The code is printed in the log while access is not set up:

   ```sh
   docker logs bakasub 2>&1 | grep "setup code"
   ```

   It works once and only until access is set up, so whoever reaches the port before you cannot choose the sign-in for you. A restart before setup prints a new code; wrong codes count toward the sign-in attempt limit.

   Then choose:
   - **User name and password** (recommended): a sign-in page. **Ask to sign in** can be **Always** or **Except on the local network** (loopback, `10/8`, `172.16/12`, `192.168/16`, link-local and their IPv6 twins skip the sign-in).
   - **No sign-in**: anyone who reaches the address can use BakaSub. Only for a server reachable from this machine alone.

   Change it later in **Settings → Keys → Access**. A new user name or password signs out every other browser.

   The example compose publishes the port on `127.0.0.1` only. To reach it from another machine, put a reverse proxy with HTTPS in front ([below](#reverse-proxy--tls)); changing the line to `'6565:6565'` opens it to the whole network over plain HTTP, and Docker's port rules bypass ufw/firewalld.

4. Back up `/config/master_key` (see [Backup & Restore](#backup--restore)).

> **Forgot the password?** Delete `/config/auth.json` and restart the container: the setup screen comes back with a new setup code in the log, and every browser is signed out. Setting `"method": "none"` in the file instead opens the UI without a sign-in. Example: `docker exec bakasub rm /config/auth.json && docker restart bakasub`.

### `docker run`

```sh
docker run -d \
  --name bakasub \
  --init \
  --restart unless-stopped \
  -p 127.0.0.1:6565:6565 \
  --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -v bakasub_data:/data \
  -v bakasub_config:/config \
  -v /path/to/media:/media \
  ghcr.io/lsilvatti/bakasub:latest
```

### Host name & the session cookie

Browsers send a cookie to every port of the host it was set on. On a home server with other containers, a `bakasub_session` cookie set at `http://nas:6565` is also sent to `http://nas:9696`, and any of those services can reuse it. Give BakaSub a host name of its own, such as `http://bakasub.lan:6565`, and point that name at the server in your router's DNS or on each device. Names ending in `.lan`, `.local`, `.home.arpa` or `.internal`, and names without a dot, are accepted without `BAKASUB_ALLOWED_HOSTS`.

Over HTTPS the cookie is named `__Host-bakasub_session`. Browsers accept it only with `Secure`, `Path=/` and no `Domain`, so no other cookie can overwrite it. Over plain HTTP it keeps the name `bakasub_session`; over HTTPS that plain name is ignored, so after switching to HTTPS each browser signs in once more.

### Reverse proxy & TLS

BakaSub serves plain HTTP. When exposing the server outside `localhost` or over the internet, place a TLS-terminating reverse proxy (Caddy, Nginx, Traefik) in front of it, forward `Host` and `X-Forwarded-Proto: https`, and disable buffering on `/api/events` (SSE). If the proxy serves a public domain, add it to `BAKASUB_ALLOWED_HOSTS` (for example `bakasub.example.com`): the server only answers to IPs, `localhost` and home names, which blocks DNS rebinding. Set `BAKASUB_TRUST_PROXY` to the proxy's IP or Docker network (for example `172.18.0.0/16`): BakaSub reads `X-Forwarded-Proto` only from that proxy, so without it the session cookie is not `Secure` and an `https` page's `Origin` fails the same-origin check (403; the log warns about it at most once every 10 minutes). Otherwise every visitor shares the proxy's address, a few wrong logins lock everyone out for 5 minutes, and **Except on the local network** is ignored for proxied requests (everyone is asked to sign in, and the log explains why).

**Except on the local network** trusts the address the connection comes from, so it is only as reliable as that address. BakaSub turns it off for a request that carries `X-Forwarded-For`, `Forwarded` or `X-Real-IP` from a peer that `BAKASUB_TRUST_PROXY` does not list, but some setups hide the real client without any such header, and then every visitor looks local:

- **Rootless Docker and Podman** (rootlesskit/slirp4netns port forwarding) do not keep the client's IP: connections arrive from the network gateway or `10.0.2.2`.
- **IPv6 to a published port** goes through `docker-proxy`, which connects from the bridge gateway (for example `172.17.0.1`).
- **A proxy that sends no forwarding header** (a plain TCP or TLS passthrough) looks like the proxy itself.

In those setups choose **Always**. See [server.md](./server.md#reverse-proxy--tls-recommendation).

### Hardening

The example compose runs the container with a read-only root filesystem (`read_only: true`, `/tmp` as `tmpfs`), no Linux capabilities (`cap_drop: [ALL]`) and `no-new-privileges`. The app writes only to `/data`, `/config` and the media folders, and `ffmpeg` decodes media you did not make, so keep these options.

---

## Volumes & Storage Rules

| Container path | Purpose                                                                                                                                       | Notes                                                                                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/data`        | SQLite database (`bakasub.db`), logs, job cache                                                                                               | Declared as `VOLUME /data`. Owned by UID/GID `1000:1000`. **Local disk only.**                                                                                                                        |
| `/config`      | Vault master key (`master_key`) and web access settings (`auth.json`), generated on first boot; signed-out sessions (`revoked-sessions.json`) | Declared as `VOLUME /config`. Mount a **named** volume or folder: an anonymous one is lost when the container is recreated, and the saved API keys with it. Keep it apart from `/data`.               |
| `/media`       | Source videos and subtitles; outputs are written next to them                                                                                 | Example path: any folder you mount (other than `/data` and `/config`) is offered in the web UI. Must be writable by UID `1000`: subtitles are saved next to each video and muxing replaces the video. |

### Keep `/data` on local disk (never NFS/SMB)

SQLite runs in **WAL mode** (`journal_mode = WAL` with `-wal` and `-shm` files). WAL relies on POSIX `fcntl` byte-range locking and shared memory mapping (`mmap` on `-shm`) that network filesystems (**NFS**, **SMB/CIFS**, **SSHFS**) either do not implement reliably or disable across hosts.

- **Always mount `/data` on a local filesystem** (ext4, xfs, btrfs, or local ZFS dataset on the Docker host). Putting `bakasub.db` on NFS can cause `SQLITE_BUSY`, `SQLITE_IOERR`, or database corruption.
- **`/media` can live on NFS/SMB** (for example a NAS share mounted on the Docker host and bind-mounted into the container): only media reads and finished output writes happen there.

### Permissions

The container runs as `bakasub` (`UID 1000`, `GID 1000`). If you bind-mount host directories instead of a named Docker volume, ensure UID/GID `1000` can write to `/data`, `/config` and the media folders (subtitles are saved next to each video and muxing replaces it):

```sh
chown -R 1000:1000 /path/to/bakasub-data /path/to/media
```

---

## Master key

The saved API keys are encrypted with the key in `/config/master_key`. The server generates it on first boot (32 random bytes, mode `600`) and never overwrites it. To use a key of your own, write it to that file (at least 16 characters) before the first boot:

```sh
docker run --rm -v bakasub_config:/config alpine sh -c \
  'umask 077 && head -c 32 /dev/urandom | base64 > /config/master_key && chown -R 1000:1000 /config && chmod 700 /config'
```

Back it up apart from `/data` ([Backup & Restore](#backup--restore)). Without it the vault resets and the API keys must be entered again.

## Environment Variables

None is required. The image bakes in `BAKASUB_HOST=0.0.0.0` and `BAKASUB_PORT=6565`. Optionally:

| Variable                | Container default | Description                                                                                                                                                                                                                                  |
| ----------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BAKASUB_TRUST_PROXY`   | –                 | Comma-separated IPs/CIDRs of the reverse proxy. Only their `X-Forwarded-For` sets the client IP used by login rate limiting and the local network check.                                                                                     |
| `BAKASUB_ALLOWED_HOSTS` | –                 | Comma-separated host names (no scheme or port) of a reverse proxy's domain, e.g. `bakasub.example.com`. IPs, `localhost`, dotless names and `.local`/`.lan`/`.home.arpa`/`.internal` names are always accepted; any other `Host` gets `403`. |
| `BAKASUB_LOG_LEVEL`     | `info`            | `info` or `debug`. `debug` stays verbose regardless of the in-app log level setting.                                                                                                                                                         |
| `BAKASUB_PORT`          | `6565`            | HTTP port inside the container (`HEALTHCHECK` reads this variable too).                                                                                                                                                                      |

---

## Healthcheck & Dashboard API

- **Container healthcheck (`HEALTHCHECK`):** polls `GET /healthz` on `127.0.0.1:${BAKASUB_PORT:-6565}` every `30s` (`start-period=15s`, `timeout=5s`, `retries=3`). `/healthz` is public and returns only `{ "status": "ok" }`; the version is on `/api/v1/health` (read-only key below).
- **Dashboard API (`/api/v1/*`):** generate a read-only API key (`bsk_…`) in **Settings → Keys** to query `/api/v1/health`, `/api/v1/stats`, and `/api/v1/jobs` (for example from a Homepage `customapi` widget). See [api.md](./api.md).

---

## Jellyfin with different volume paths

When BakaSub and Jellyfin run in the same `docker compose` stack, they can share the same Docker network and reach each other by service name (`http://jellyfin:8096`). If both containers mount your media folders at different paths inside each container, configure **Path mapping** in BakaSub so Jellyfin receives paths it recognizes.

```yaml
services:
  bakasub:
    image: ghcr.io/lsilvatti/bakasub:latest
    container_name: bakasub
    restart: unless-stopped
    init: true
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    ports:
      - '127.0.0.1:6565:6565'
    volumes:
      - bakasub_data:/data
      - bakasub_config:/config
      # Writable: BakaSub writes subtitles next to each video and replaces the MKV when muxing
      - /srv/media/anime:/media/anime
      - /srv/media/movies:/media/movies

  jellyfin:
    image: jellyfin/jellyfin:latest
    container_name: jellyfin
    restart: unless-stopped
    ports:
      - '127.0.0.1:8096:8096'
    volumes:
      - jellyfin_config:/config
      - jellyfin_cache:/cache
      # Same host folders mounted under /data instead of /media
      - /srv/media/anime:/data/anime:ro
      - /srv/media/movies:/data/movies:ro

volumes:
  bakasub_data:
  bakasub_config:
  jellyfin_config:
  jellyfin_cache:
```

In BakaSub (**Settings → Integrations → Jellyfin**):

1. Turn on **Enable Jellyfin**.
2. Set **Server URL** to `http://jellyfin:8096`.
3. Paste the Jellyfin API key (**Dashboard → API Keys** in Jellyfin) into **API key**, click **Test**, and once it connects, click **Save**.
4. Under **Path mapping**, click **Add mapping**, map each mounted folder from BakaSub's path to Jellyfin's path, and click **Save**:

   | In BakaSub      | In Jellyfin    |
   | --------------- | -------------- |
   | `/media/anime`  | `/data/anime`  |
   | `/media/movies` | `/data/movies` |

If both containers mount the host directories under the exact same container paths (for example, both mounting `/srv/media:/media`), leave **Path mapping** empty. BakaSub sends requests to the configured Jellyfin URL only while **Enable Jellyfin** is turned on.

---

## Bazarr with different volume paths

When BakaSub and Bazarr run in the same `docker compose` stack, they share a Docker network and reach each other by service name (`http://bazarr:6767`). If the containers mount your media folders under different paths, configure **Path mapping** in BakaSub so it can match Bazarr's series and movie paths to the files BakaSub writes.

```yaml
services:
  bakasub:
    image: ghcr.io/lsilvatti/bakasub:latest
    container_name: bakasub
    restart: unless-stopped
    init: true
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    ports:
      - '127.0.0.1:6565:6565'
    volumes:
      - bakasub_data:/data
      - bakasub_config:/config
      # Writable: BakaSub writes subtitles next to each video and replaces the MKV when muxing
      - /srv/media/anime:/media/anime
      - /srv/media/movies:/media/movies

  bazarr:
    image: lscr.io/linuxserver/bazarr:latest
    container_name: bazarr
    restart: unless-stopped
    environment:
      - PUID=1000
      - PGID=1000
    ports:
      - '127.0.0.1:6767:6767'
    volumes:
      - bazarr_config:/config
      # Same host folders mounted under /data instead of /media
      - /srv/media/anime:/data/anime
      - /srv/media/movies:/data/movies

volumes:
  bakasub_data:
  bakasub_config:
  bazarr_config:
```

In BakaSub (**Settings → Integrations → Bazarr**):

1. Turn on **Enable Bazarr**.
2. Set **Server URL** to `http://bazarr:6767`.
3. Paste the Bazarr API key (**Settings → General → Security** in Bazarr) into **API key**, click **Test**, and once it connects, click **Save**.
4. Under **Path mapping**, click **Add mapping**, map each mounted folder from Bazarr's path to BakaSub's path, and click **Save**:

   | In Bazarr      | In BakaSub      |
   | -------------- | --------------- |
   | `/data/anime`  | `/media/anime`  |
   | `/data/movies` | `/media/movies` |

If both containers mount the host directories under the exact same paths (for example, both mounting `/srv/media:/media`), leave **Path mapping** empty.

BakaSub only asks Bazarr to scan the disk for the affected series or movie—it never asks Bazarr to search for or download subtitles. If **Use Embedded Subtitles** is turned off in Bazarr (**Settings → Subtitles**), Bazarr cannot see subtitles that BakaSub only embeds inside MKV files and may download another subtitle; either turn that option on in Bazarr or write a subtitle file next to the video as well.

---

## Sonarr, Radarr, and Jellyfin with different volume paths

When BakaSub, Sonarr, Radarr, and Jellyfin run in the same `docker compose` stack, they share a Docker network and reach each other by service name (`http://sonarr:8989`, `http://radarr:7878`, `http://jellyfin:8096`). If the containers mount your media folders at different paths, pay attention to each integration's mapping direction: **Sonarr and Radarr map `In Sonarr/Radarr → In BakaSub`**, while **Jellyfin maps `In BakaSub → In Jellyfin`**.

```yaml
services:
  bakasub:
    image: ghcr.io/lsilvatti/bakasub:latest
    container_name: bakasub
    restart: unless-stopped
    init: true
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    ports:
      - '127.0.0.1:6565:6565'
    volumes:
      - bakasub_data:/data
      - bakasub_config:/config
      # Writable: BakaSub writes subtitles next to each video and replaces the MKV when muxing
      - /srv/media/tv:/media/tv
      - /srv/media/movies:/media/movies

  sonarr:
    image: lscr.io/linuxserver/sonarr:latest
    container_name: sonarr
    restart: unless-stopped
    environment:
      - PUID=1000
      - PGID=1000
    ports:
      - '127.0.0.1:8989:8989'
    volumes:
      - sonarr_config:/config
      - /srv/media/tv:/data/tv

  radarr:
    image: lscr.io/linuxserver/radarr:latest
    container_name: radarr
    restart: unless-stopped
    environment:
      - PUID=1000
      - PGID=1000
    ports:
      - '127.0.0.1:7878:7878'
    volumes:
      - radarr_config:/config
      - /srv/media/movies:/data/movies

  jellyfin:
    image: jellyfin/jellyfin:latest
    container_name: jellyfin
    restart: unless-stopped
    ports:
      - '127.0.0.1:8096:8096'
    volumes:
      - jellyfin_config:/config
      - jellyfin_cache:/cache
      - /srv/media/tv:/data/tv:ro
      - /srv/media/movies:/data/movies:ro

volumes:
  bakasub_data:
  bakasub_config:
  sonarr_config:
  radarr_config:
  jellyfin_config:
  jellyfin_cache:
```

In BakaSub (**Settings → Integrations**):

1. **Sonarr** (**Settings → Integrations → Sonarr**): turn on **Enable Sonarr**, set **Server URL** to `http://sonarr:8989`, paste the API key from Sonarr (**Settings → General → Security**), click **Test**, add the mapping below under **Path mapping**, and click **Save**:

   | In Sonarr  | In BakaSub  |
   | ---------- | ----------- |
   | `/data/tv` | `/media/tv` |

2. **Radarr** (**Settings → Integrations → Radarr**): turn on **Enable Radarr**, set **Server URL** to `http://radarr:7878`, paste the API key from Radarr (**Settings → General → Security**), click **Test**, add the mapping below under **Path mapping**, and click **Save**:

   | In Radarr      | In BakaSub      |
   | -------------- | --------------- |
   | `/data/movies` | `/media/movies` |

3. **Jellyfin** (**Settings → Integrations → Jellyfin**): turn on **Enable Jellyfin**, set **Server URL** to `http://jellyfin:8096`, paste the Jellyfin API key (**Dashboard → API Keys**), click **Test**, add both mappings below under **Path mapping**, and click **Save**:

   | In BakaSub      | In Jellyfin    |
   | --------------- | -------------- |
   | `/media/tv`     | `/data/tv`     |
   | `/media/movies` | `/data/movies` |

If all containers mount the host folders under the exact same paths (for example, `/srv/media:/media`), leave **Path mapping** empty on every tab. Posters and backdrops displayed in **Library → Series** and **Movies** are fetched and cached by BakaSub's backend, so API keys and internal service URLs never reach the browser.

---

## Updating

The app does not update itself inside the container. Pull a new image instead:

```sh
docker compose pull
docker compose up -d
```

- Release tags `vX.Y.Z` publish `ghcr.io/lsilvatti/bakasub:X.Y.Z` and move `ghcr.io/lsilvatti/bakasub:latest`.
- Pre-release tags (such as `v1.2.0-rc.1`) publish only `ghcr.io/lsilvatti/bakasub:1.2.0-rc.1` and do **not** update `:latest`.
- The database is upgraded automatically when the container starts.

---

## Backup & Restore

Stop the container before backing up `/data`, so the database is fully written to disk:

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

> **Back up your master key too:** `/config/master_key`. Store it apart from the `/data` archive (in a password manager or encrypted backup). Without the matching master key, the encrypted vault (`openrouter.apiKey`, `tmdb.credential`, `opensubtitles.apiKey`, `server.apiKey`, `integrations.jellyfin.apiKey`, `integrations.bazarr.apiKey`, `integrations.sonarr.apiKey`, `integrations.radarr.apiKey`) resets on boot and keys must be re-entered. Back up `/config/auth.json` with it to keep the sign-in.

To restore, stop the container, extract the archive into `/data` (preserving `1000:1000` ownership), restore the same master key into `/config`, and start the container again.
