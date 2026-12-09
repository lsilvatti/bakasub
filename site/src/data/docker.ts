import type { TranslationKey } from '../i18n'

export const DOCKER_IMAGE = 'ghcr.io/lsilvatti/bakasub:latest'

export const COMPOSE_YAML = `services:
  bakasub:
    image: ghcr.io/lsilvatti/bakasub:latest
    container_name: bakasub
    restart: unless-stopped
    init: true
    # Hardening: the app writes only to the volumes below; ffmpeg reads untrusted media.
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    ports:
      # This machine only: put a reverse proxy with HTTPS in front to reach it from elsewhere.
      # '6565:6565' opens it to the whole network over plain HTTP (Docker bypasses ufw/firewalld).
      - '127.0.0.1:6565:6565'
    volumes:
      # Keep /data on local storage (never NFS/SMB: SQLite WAL requires POSIX file locking).
      - bakasub_data:/data
      # Vault master key (/config/master_key) and web access settings (/config/auth.json), both
      # generated on first boot. Back it up: without master_key the saved API keys are lost.
      # Keep it apart from /data.
      - bakasub_config:/config
      # Your media folders: every folder mounted here appears in the web UI under the same path.
      # Keep them writable (no :ro): subtitles are saved next to each video and muxing replaces
      # the video itself.
      - ./media:/media
    # No environment is required. On first access the web UI asks for the setup code
    # (docker logs bakasub) and how to sign in; change it later in Settings → Keys.
    # environment:
    #   BAKASUB_TRUST_PROXY: 172.18.0.0/16            # reverse proxy IPs/CIDRs (per-client rate limit)

volumes:
  bakasub_data:
  bakasub_config:`

export const KEY_BACKUP_CMD = `docker run --rm \\
  -v bakasub_config:/config:ro \\
  -v "$PWD":/backup \\
  alpine tar -czf /backup/bakasub-config.tar.gz -C /config .`

export const COMPOSE_UP_CMD = `docker compose up -d`

export const DOCKER_RUN_CMD = `docker run -d \\
  --name bakasub \\
  --init \\
  --restart unless-stopped \\
  -p 127.0.0.1:6565:6565 \\
  --read-only --tmpfs /tmp \\
  --cap-drop ALL --security-opt no-new-privileges:true \\
  -v bakasub_data:/data \\
  -v bakasub_config:/config \\
  -v /path/to/media:/media \\
  ghcr.io/lsilvatti/bakasub:latest`

export const SIGNIN_RESET_CMD = `docker exec bakasub rm /config/auth.json
docker restart bakasub`

export const HOMEPAGE_YAML = `- BakaSub:
    icon: mdi-subtitles-outline
    href: http://bakasub:6565
    description: AI subtitle extraction, translation and muxing
    widget:
      type: customapi
      url: http://bakasub:6565/api/v1/stats
      method: GET
      refreshInterval: 10000
      headers:
        x-api-key: bsk_your_readonly_dashboard_key
      mappings:
        - field: queuedJobs
          label: Queue
          format: number
        - field: activeJobs
          label: Active
          format: number
        - field: failedJobs
          label: Failed
          format: number
        - field: cacheHitRate
          label: Cache Hit
          format: percent
        - field: totalCostUsd
          label: Cost
          format: float
          prefix: '$'`

export interface DockerSpecRow {
  label: TranslationKey
  value: TranslationKey
}

export const dockerSpecs: readonly DockerSpecRow[] = [
  { label: 'docker.specs.arch.label', value: 'docker.specs.arch.value' },
  { label: 'docker.specs.tools.label', value: 'docker.specs.tools.value' },
  { label: 'docker.specs.port.label', value: 'docker.specs.port.value' },
  { label: 'docker.specs.user.label', value: 'docker.specs.user.value' }
]

export interface DockerVolumeRow {
  path: string
  purpose: TranslationKey
  notes: TranslationKey
}

export const dockerVolumes: readonly DockerVolumeRow[] = [
  { path: '/data', purpose: 'docker.volumes.data.purpose', notes: 'docker.volumes.data.notes' },
  {
    path: '/config',
    purpose: 'docker.volumes.config.purpose',
    notes: 'docker.volumes.config.notes'
  },
  { path: '/media', purpose: 'docker.volumes.media.purpose', notes: 'docker.volumes.media.notes' }
]

export interface DockerEnvRow {
  name: string
  defaultVal: string
  description: TranslationKey
}

export const dockerEnvs: readonly DockerEnvRow[] = [
  { name: 'BAKASUB_TRUST_PROXY', defaultVal: '—', description: 'docker.env.trustProxy' },
  { name: 'BAKASUB_ALLOWED_HOSTS', defaultVal: '—', description: 'docker.env.allowedHosts' }
]

export interface ApiEndpointRow {
  path: string
  description: TranslationKey
}

export const apiEndpoints: readonly ApiEndpointRow[] = [
  { path: 'GET /api/v1/health', description: 'docker.api.endpoints.health' },
  { path: 'GET /api/v1/stats', description: 'docker.api.endpoints.stats' },
  { path: 'GET /api/v1/jobs', description: 'docker.api.endpoints.jobs' }
]
