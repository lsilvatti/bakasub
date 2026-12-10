const BASE = 'https://raw.githubusercontent.com/lsilvatti/bakasub/main/manifests'

export const remote = {
  sidecarManifestUrl: `${BASE}/sidecar.json`,
  manifestTimeoutMs: 10_000,
  /** Aborts a download if no bytes arrive within this interval. */
  downloadIdleTimeoutMs: 30_000
} as const
