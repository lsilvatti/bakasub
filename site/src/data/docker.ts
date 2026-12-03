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
      # '8080:8080' opens it to the whole network over plain HTTP (Docker bypasses ufw/firewalld).
      - '127.0.0.1:8080:8080'
    volumes:
      # Keep /data on local storage (never NFS/SMB: SQLite WAL requires POSIX file locking).
      - bakasub_data:/data
      # Vault master key, generated on first boot (/config/master_key). Back it up: without it
      # the saved API keys are lost. Keep it apart from /data.
      - bakasub_config:/config
      # Mount your media folders; add :ro to /media if you always write outputs to /output.
      - ./media:/media
      - ./output:/output
    # No environment is required. The access token for the web UI is printed once in
    # \`docker logs bakasub\` on first boot and shown afterwards in Settings → Keys.
    # environment:
    #   BAKASUB_ADMIN_TOKEN: \${BAKASUB_ADMIN_TOKEN}   # fixed access token, 64+ chars: openssl rand -hex 32
    #   BAKASUB_MEDIA_DIRS: /media,/output            # folders offered in the web UI
    #   BAKASUB_TRUST_PROXY: 172.18.0.0/16            # reverse proxy IPs/CIDRs (per-client rate limit)

volumes:
  bakasub_data:
  bakasub_config:`

export const KEY_BACKUP_CMD = `docker run --rm \\
  -v bakasub_config:/config:ro \\
  -v "$PWD":/backup \\
  alpine tar -czf /backup/bakasub-config.tar.gz -C /config .`

export const COMPOSE_UP_CMD = `docker compose up -d
docker logs bakasub | grep "initial web login token"`

export const DOCKER_RUN_CMD = `docker run -d \\
  --name bakasub \\
  --init \\
  --restart unless-stopped \\
  -p 127.0.0.1:8080:8080 \\
  --read-only --tmpfs /tmp \\
  --cap-drop ALL --security-opt no-new-privileges:true \\
  -v bakasub_data:/data \\
  -v bakasub_config:/config \\
  -v /path/to/media:/media \\
  -v /path/to/output:/output \\
  ghcr.io/lsilvatti/bakasub:latest`

export const TOKEN_GEN_CMD = `openssl rand -hex 32
echo "BAKASUB_ADMIN_TOKEN=$(openssl rand -hex 32)" >> .env && chmod 600 .env`

export const HOMEPAGE_YAML = `- BakaSub:
    icon: mdi-subtitles-outline
    href: http://bakasub:8080
    description: AI subtitle extraction, translation and muxing
    widget:
      type: customapi
      url: http://bakasub:8080/api/v1/stats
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
  { path: '/media', purpose: 'docker.volumes.media.purpose', notes: 'docker.volumes.media.notes' },
  {
    path: '/output',
    purpose: 'docker.volumes.output.purpose',
    notes: 'docker.volumes.output.notes'
  }
]

export interface DockerEnvRow {
  name: string
  defaultVal: string
  description: TranslationKey
}

export const dockerEnvs: readonly DockerEnvRow[] = [
  { name: 'BAKASUB_ADMIN_TOKEN', defaultVal: '—', description: 'docker.env.adminToken' },
  { name: 'BAKASUB_MASTER_KEY', defaultVal: '—', description: 'docker.env.masterKey' },
  { name: 'BAKASUB_MEDIA_DIRS', defaultVal: '/media,/output', description: 'docker.env.mediaDirs' },
  { name: 'BAKASUB_TRUST_PROXY', defaultVal: '—', description: 'docker.env.trustProxy' }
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
