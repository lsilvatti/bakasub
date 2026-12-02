import type { TranslationKey } from '../i18n'

export const DOCKER_IMAGE = 'ghcr.io/lsilvatti/bakasub:latest'

export const SECRET_SETUP_CMD = `mkdir -p secrets
openssl rand -base64 32 > ./secrets/bakasub_master_key
chmod 600 ./secrets/bakasub_master_key`

export const COMPOSE_YAML = `services:
  bakasub:
    image: ghcr.io/lsilvatti/bakasub:latest
    container_name: bakasub
    restart: unless-stopped
    init: true
    ports:
      - '8080:8080'
    volumes:
      # Keep /data on local storage (never NFS/SMB: SQLite WAL requires POSIX file locking).
      - bakasub_data:/data
      # Mount your media folders; add :ro to /media if you always write outputs to /output.
      - ./media:/media
      - ./output:/output
    environment:
      # Optional: fixed admin token for the web UI login. When unset, a random token is
      # generated on first boot and printed once in \`docker logs bakasub\`.
      BAKASUB_ADMIN_TOKEN: \${BAKASUB_ADMIN_TOKEN:-}
      # Optional: override media roots inside the container (default: /media,/output).
      # BAKASUB_MEDIA_DIRS: /media,/output
      # Optional: extra CORS origins when behind a reverse proxy on a different origin.
      # BAKASUB_CORS_ORIGINS: https://bakasub.example.com
    secrets:
      - bakasub_master_key

volumes:
  bakasub_data:

secrets:
  bakasub_master_key:
    # Create this file with at least 16 characters before starting:
    #   mkdir -p secrets && openssl rand -base64 32 > ./secrets/bakasub_master_key
    file: ./secrets/bakasub_master_key`

export const COMPOSE_UP_CMD = `docker compose up -d
docker logs bakasub | grep "initial web login token"`

export const DOCKER_RUN_CMD = `docker run -d \\
  --name bakasub \\
  --init \\
  --restart unless-stopped \\
  -p 8080:8080 \\
  -e BAKASUB_ADMIN_TOKEN="change-me-to-a-strong-token" \\
  -e BAKASUB_MASTER_KEY="change-me-at-least-16-chars" \\
  -v bakasub_data:/data \\
  -v /path/to/media:/media \\
  -v /path/to/output:/output \\
  ghcr.io/lsilvatti/bakasub:latest`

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
  {
    name: 'BAKASUB_MASTER_KEY_FILE',
    defaultVal: '/run/secrets/bakasub_master_key',
    description: 'docker.env.masterKeyFile'
  },
  { name: 'BAKASUB_MEDIA_DIRS', defaultVal: '/media,/output', description: 'docker.env.mediaDirs' },
  { name: 'BAKASUB_CORS_ORIGINS', defaultVal: '—', description: 'docker.env.corsOrigins' }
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
