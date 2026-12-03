import { links } from '../i18n/links'

/**
 * Build-time lookup of the published releases, used by the hero download buttons and the download page.
 *
 * Asset names follow `artifactName` in `electron-builder.yml` and the release workflow:
 * - Windows installer (nsis): `${name}-${version}-setup.exe`
 * - Linux (AppImage):         `${name}-${version}.AppImage`
 * - Windows portable:         `${name}-${version}-win-x64-unpacked.zip`
 * - Linux portable:           `${name}-${version}-linux-x64-unpacked.tar.gz`
 * - Checksums:                `SHA256SUMS.txt`
 * They are matched by suffix, so a rename of the app or a version bump needs no change here; a change of
 * the artifact suffix does.
 *
 * Any failure (API down, rate limit, no release yet) resolves to an empty list, so the build never breaks:
 * the hero buttons then point to the GitHub Releases page and the download page says the list is missing.
 */

const API_URL = 'https://api.github.com/repos/lsilvatti/bakasub/releases?per_page=20'
const TIMEOUT_MS = 10_000
/** Versions listed on the download page, the latest included. */
const MAX_VERSIONS = 10

export type AssetKind = 'windowsSetup' | 'linuxAppImage' | 'windowsZip' | 'linuxTarGz'

/** Display order on the download page: installers first, then the portable packages. */
export const assetKinds: readonly AssetKind[] = [
  'windowsSetup',
  'linuxAppImage',
  'windowsZip',
  'linuxTarGz'
]

const assetPatterns: Record<AssetKind, RegExp> = {
  windowsSetup: /-setup\.exe$/i,
  linuxAppImage: /\.AppImage$/i,
  windowsZip: /-win-x64-unpacked\.zip$/i,
  linuxTarGz: /-linux-x64-unpacked\.tar\.gz$/i
}

export interface ReleaseAsset {
  kind: AssetKind
  name: string
  url: string
  /** Bytes. */
  size: number
  /** Hex SHA-256, when GitHub reports it. */
  sha256: string | null
}

export interface Release {
  /** Bare version, without the `v` prefix. */
  version: string
  /** ISO 8601. */
  publishedAt: string
  /** Assets in `assetKinds` order; a kind missing from the release is left out. */
  assets: ReleaseAsset[]
  /** `SHA256SUMS.txt`, when attached. */
  checksumsUrl: string | null
}

export interface ReleaseInfo {
  /** Bare version, without the `v` prefix. `null` when the lookup failed. */
  version: string | null
  /** Direct download URL, or the Releases page when the asset is unknown. */
  windows: string
  linux: string
  /** `true` when the buttons point to real assets of `version`. */
  resolved: boolean
}

interface GitHubAsset {
  name: string
  size: number
  digest?: string | null
  browser_download_url: string
}
interface GitHubRelease {
  tag_name: string
  draft: boolean
  prerelease: boolean
  published_at: string | null
  assets: GitHubAsset[]
}

function toRelease(raw: GitHubRelease): Release | null {
  if (raw.draft || raw.prerelease || !raw.published_at) return null
  const assets: ReleaseAsset[] = []
  for (const kind of assetKinds) {
    const asset = raw.assets.find((a) => assetPatterns[kind].test(a.name))
    if (!asset) continue
    const digest = asset.digest?.match(/^sha256:([0-9a-f]{64})$/i)
    assets.push({
      kind,
      name: asset.name,
      url: asset.browser_download_url,
      size: asset.size,
      sha256: digest ? digest[1].toLowerCase() : null
    })
  }
  if (assets.length === 0) return null
  const sums = raw.assets.find((a) => a.name === 'SHA256SUMS.txt')
  return {
    version: raw.tag_name.replace(/^v/, ''),
    publishedAt: raw.published_at,
    assets,
    checksumsUrl: sums?.browser_download_url ?? null
  }
}

async function fetchReleases(): Promise<Release[]> {
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'bakasub-site-build'
    }
    // Optional: raises the rate limit in CI. Never logged.
    const token = process.env.GITHUB_TOKEN
    if (token) headers.Authorization = `Bearer ${token}`

    const res = await fetch(API_URL, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const raw = (await res.json()) as GitHubRelease[]
    const releases = raw
      .map(toRelease)
      .filter((r): r is Release => r !== null)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .slice(0, MAX_VERSIONS)
    if (releases.length === 0) throw new Error('no published release with downloadable assets')
    return releases
  } catch (error) {
    console.warn(`[release] could not list the releases: ${String(error)}`)
    return []
  }
}

let cached: Promise<Release[]> | undefined

/** Published versions, newest first. One request per build, shared by every page and locale. */
export function getReleases(): Promise<Release[]> {
  cached ??= fetchReleases()
  return cached
}

/** The two hero buttons: the newest version that has both installers, or the Releases page. */
export async function getLatestRelease(): Promise<ReleaseInfo> {
  const latest = (await getReleases())[0]
  const windows = latest?.assets.find((a) => a.kind === 'windowsSetup')
  const linux = latest?.assets.find((a) => a.kind === 'linuxAppImage')
  if (!latest || !windows || !linux) {
    if (latest)
      console.warn(
        '[release] latest release has no Windows or Linux installer, linking to /releases'
      )
    return { version: null, windows: links.releases, linux: links.releases, resolved: false }
  }
  return { version: latest.version, windows: windows.url, linux: linux.url, resolved: true }
}
