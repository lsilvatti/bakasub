import { randomUUID } from 'node:crypto'
import {
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
  stat,
  unlink,
  utimes,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import type {
  SubtitleDownload,
  SubtitleSearchRequest,
  SubtitleSearchResponse,
  SubtitleSearchResult
} from '../../shared/ipc-contract'
import { AppError } from '../errors'
import { readSubtitle } from '../jobs/steps/subtitle-io'
import { canonicalTag } from '../media/languages'
import { MAX_SUBTITLE_BYTES, MEDIA_EXTENSIONS, validateInputFile } from '../media/path-guard'
import { parseReleaseName } from '../../shared/release-name'
import { httpError, type OpenSubtitlesClient, type OpenSubtitlesFile } from './opensubtitles-client'
import type { OpenSubtitlesSession } from './opensubtitles-session'
import { SharedFlight } from './shared-flight'

const DOWNLOAD_TIMEOUT_MS = 30_000
const MAX_REDIRECTS = 3
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const MAX_RESULTS = 60
const LINK_HOST = /(^|\.)opensubtitles\.(com|org)$/
const DAY_MS = 24 * 60 * 60 * 1000

export interface SubtitleCacheLimits {
  readonly maxAgeMs: number
  readonly maxFiles: number
  readonly partialMaxAgeMs: number
}

/** Limites da poda de `cache/opensubtitles` (ver `pruneCache`). */
export const SUBTITLE_CACHE_LIMITS: SubtitleCacheLimits = {
  /** Legenda sem uso (download ou acerto de cache) há mais que isso é apagada. */
  maxAgeMs: 30 * DAY_MS,
  /** Acima disso, as menos usadas recentemente saem primeiro. */
  maxFiles: 200,
  /** `.partial` mais velho que isso é sobra de um processo que morreu no meio da escrita. */
  partialMaxAgeMs: 60 * 60 * 1000
}

const CACHED_NAME = /^(\d+)\.srt$/
const PARTIAL_NAME = /\.partial$/

export function isAllowedDownloadLink(raw: string): boolean {
  try {
    const url = new URL(raw)
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      LINK_HOST.test(url.hostname.toLowerCase())
    )
  } catch {
    return false
  }
}

function rank(a: SubtitleSearchResult, b: SubtitleSearchResult): number {
  return (
    Number(b.hashMatch) - Number(a.hashMatch) ||
    Number(a.machineTranslated) - Number(b.machineTranslated) ||
    Number(b.trusted) - Number(a.trusted) ||
    b.downloads - a.downloads ||
    a.fileId - b.fileId
  )
}

function toResult(f: OpenSubtitlesFile): SubtitleSearchResult {
  return {
    fileId: f.fileId,
    release: f.release,
    language: canonicalTag(f.language) ?? f.language,
    downloads: f.downloads,
    hashMatch: f.hashMatch,
    hearingImpaired: f.hearingImpaired,
    machineTranslated: f.machineTranslated,
    trusted: f.trusted,
    ...(f.fps ? { fps: f.fps } : {}),
    ...(f.uploader ? { uploader: f.uploader } : {})
  }
}

export class SubtitleSourceService {
  private readonly fetch: typeof fetch

  constructor(
    private readonly d: {
      client: Pick<OpenSubtitlesClient, 'search' | 'requestDownload'>
      session: Pick<OpenSubtitlesSession, 'run'>
      cacheDir: string
      hash: (path: string) => Promise<string | null>
      fetch?: typeof fetch
      now?: () => number
      log?: { warn(message: string, err?: unknown): void }
    }
  ) {
    this.fetch = d.fetch ?? globalThis.fetch
    this.now = d.now ?? Date.now
  }

  private readonly now: () => number
  /** Um único `POST /download` por arquivo, mesmo com cliques simultâneos. */
  private readonly downloads = new SharedFlight<number, SubtitleDownload>()

  async search(req: SubtitleSearchRequest, signal?: AbortSignal): Promise<SubtitleSearchResponse> {
    const video = await validateInputFile(req.videoPath, MEDIA_EXTENSIONS)
    const typed = req.query?.trim()
    const release = parseReleaseName(video.path)
    const query = typed || release.title
    const season = typed ? req.season : (req.season ?? release.season)
    const episode = typed ? req.episode : (req.episode ?? release.episode)
    const languages = [...new Set(req.languages.map((l) => l.toLowerCase()))]
    const moviehash = await this.d.hash(video.path).catch(() => null)

    let accountError: AppError | undefined
    const opts = {
      signal,
      optionalAuth: (err: AppError) => {
        accountError ??= err
      }
    }
    const [hashOut, queryOut] = await Promise.allSettled([
      moviehash
        ? this.d.session.run(
            (auth) => this.d.client.search({ moviehash, languages }, auth, signal),
            opts
          )
        : Promise.resolve([]),
      this.d.session.run(
        (auth) => this.d.client.search({ query, languages, season, episode }, auth, signal),
        opts
      )
    ])
    if (signal?.aborted) throw new AppError('CANCELLED', 'Subtitle search cancelled')
    // Uma falha transitória de uma das buscas não descarta a outra. A busca por título é a
    // principal: sem ela e sem nada pela hash, o erro dela é o que o usuário precisa ver.
    const byHash = hashOut.status === 'fulfilled' ? hashOut.value : []
    if (queryOut.status === 'rejected' && byHash.length === 0) throw queryOut.reason
    const byQuery = queryOut.status === 'fulfilled' ? queryOut.value : []
    if (hashOut.status === 'rejected')
      this.d.log?.warn('opensubtitles: hash search failed, keeping title results', hashOut.reason)
    if (queryOut.status === 'rejected')
      this.d.log?.warn('opensubtitles: title search failed, keeping hash results', queryOut.reason)
    if (accountError)
      this.d.log?.warn(
        'opensubtitles: saved account login failed, searched anonymously',
        accountError
      )

    const merged = new Map<number, SubtitleSearchResult>()
    // The hash search goes first: only its results carry `moviehash_match`.
    for (const f of [...byHash, ...byQuery])
      if (!merged.has(f.fileId)) merged.set(f.fileId, toResult(f))
    return {
      query,
      ...(season !== undefined ? { season } : {}),
      ...(episode !== undefined ? { episode } : {}),
      ...(accountError ? { accountError: accountError.code } : {}),
      results: [...merged.values()].sort(rank).slice(0, MAX_RESULTS)
    }
  }

  /**
   * Chamadas simultâneas para o mesmo `fileId` compartilham um único download (um único
   * `POST /download`, que é o que gasta cota). Cada uma desiste sozinha pelo seu `signal`; o
   * download só é abortado quando todas desistiram.
   */
  download(fileId: number, signal?: AbortSignal): Promise<SubtitleDownload> {
    return this.downloads.run(fileId, (own) => this.fetchToCache(fileId, own), signal)
  }

  /**
   * Poda `cache/opensubtitles`: apaga legendas sem uso há mais de `maxAgeMs`, depois as menos
   * usadas recentemente até sobrarem `maxFiles`, e `.partial` órfãos. Nunca apaga um arquivo de
   * `inUse` (caminhos reais referenciados por jobs que ainda podem rodar) nem um download em
   * andamento. O uso conta pelo `mtime`, renovado a cada acerto de cache. Devolve quantos saíram.
   */
  async pruneCache(
    inUse: ReadonlySet<string>,
    limits: SubtitleCacheLimits = SUBTITLE_CACHE_LIMITS
  ): Promise<number> {
    let root: string
    let names: string[]
    try {
      root = await realpath(this.d.cacheDir)
      names = await readdir(root)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0
      throw err
    }
    const now = this.now()
    const kept: { path: string; usedAt: number }[] = []
    const doomed: string[] = []
    let protectedCount = 0
    for (const name of names) {
      const path = join(root, name)
      const info = await lstat(path).catch(() => null)
      if (!info?.isFile()) continue
      const age = now - info.mtimeMs
      if (PARTIAL_NAME.test(name)) {
        if (age > limits.partialMaxAgeMs) doomed.push(path)
        continue
      }
      const id = CACHED_NAME.exec(name)
      if (!id) continue
      if (inUse.has(path) || this.downloads.has(Number(id[1]))) protectedCount++
      else if (age > limits.maxAgeMs) doomed.push(path)
      else kept.push({ path, usedAt: info.mtimeMs })
    }
    const excess = kept.length + protectedCount - limits.maxFiles
    if (excess > 0)
      doomed.push(
        ...kept
          .sort((a, b) => a.usedAt - b.usedAt)
          .slice(0, excess)
          .map((f) => f.path)
      )
    let removed = 0
    for (const path of doomed) {
      try {
        await unlink(path)
        removed++
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
          this.d.log?.warn('opensubtitles: could not prune a cached subtitle', err)
      }
    }
    return removed
  }

  private async fetchToCache(fileId: number, signal: AbortSignal): Promise<SubtitleDownload> {
    const name = `${fileId}.srt`
    const path = join(this.d.cacheDir, name)
    const base = { path, name, format: 'srt' as const }
    if (await this.isValid(path)) {
      // Renova o uso: a poda do cache conta a idade a partir do último uso, não do download.
      const at = new Date(this.now())
      await utimes(path, at, at).catch(() => undefined)
      return { ...base, cached: true }
    }

    const { link, remaining, resetAt } = await this.d.session.run(
      (auth) => this.d.client.requestDownload(fileId, auth, signal),
      { signal }
    )
    if (!isAllowedDownloadLink(link))
      throw new AppError('NETWORK', 'OpenSubtitles returned a download link outside its domain')
    const bytes = await this.fetchFile(link, signal)

    await mkdir(this.d.cacheDir, { recursive: true })
    // Nome único: um download antigo ainda escrevendo (abortado, ou de outro processo) nunca
    // divide o arquivo temporário com o atual.
    const partial = `${path}.${randomUUID()}.partial`
    try {
      await writeFile(partial, bytes)
      await readSubtitle(partial, 'srt')
      await rename(partial, path)
    } catch (err) {
      await unlink(partial).catch(() => undefined)
      throw err
    }
    return {
      ...base,
      cached: false,
      ...(remaining !== undefined ? { remaining } : {}),
      ...(resetAt ? { resetAt } : {})
    }
  }

  private async isValid(path: string): Promise<boolean> {
    try {
      if (!(await stat(path)).isFile()) return false
      await readSubtitle(path, 'srt')
      return true
    } catch {
      return false
    }
  }

  /**
   * Redirects are followed by hand so that every hop is checked against the
   * same domain rule before it is requested. Relies on Node's fetch, which
   * exposes the 3xx response and its `Location` with `redirect: 'manual'`
   * (Electron's `net.fetch` does not behave the same way).
   * One deadline covers the whole chain, body included.
   */
  private async fetchFile(link: string, signal?: AbortSignal): Promise<Buffer> {
    const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
    let url = link
    let res = await this.request(url, deadline, signal)
    for (let hops = 0; REDIRECT_STATUSES.has(res.status); hops++) {
      await res.body?.cancel().catch(() => undefined)
      if (hops >= MAX_REDIRECTS)
        throw new AppError('NETWORK', 'OpenSubtitles download redirected too many times')
      url = nextHop(url, res.headers.get('location'))
      res = await this.request(url, deadline, signal)
    }
    if (!res.ok || !res.body) throw httpError(res.status, `OpenSubtitles download ${res.status}`)
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength
        if (size > MAX_SUBTITLE_BYTES) {
          await res.body.cancel().catch(() => undefined)
          throw new AppError('INVALID_SUBTITLE', 'Downloaded subtitle is too large')
        }
        chunks.push(chunk)
      }
    } catch (err) {
      if (err instanceof AppError) throw err
      if (signal?.aborted) throw new AppError('CANCELLED', 'Subtitle download cancelled')
      throw new AppError('NETWORK', 'OpenSubtitles download interrupted', { cause: err })
    }
    if (size === 0) throw new AppError('INVALID_SUBTITLE', 'Downloaded subtitle is empty')
    return Buffer.concat(chunks)
  }

  private async request(
    url: string,
    deadline: AbortSignal,
    signal?: AbortSignal
  ): Promise<Response> {
    try {
      return await this.fetch(url, { signal: deadline, redirect: 'manual' })
    } catch (err) {
      if (signal?.aborted) throw new AppError('CANCELLED', 'Subtitle download cancelled')
      throw new AppError('NETWORK', 'OpenSubtitles download failed', { cause: err })
    }
  }
}

/** Resolves a `Location` (absolute or relative) and applies the download link rule to it. */
function nextHop(from: string, location: string | null): string {
  if (!location) throw new AppError('NETWORK', 'OpenSubtitles download redirect has no Location')
  let next: string
  try {
    next = new URL(location, from).href
  } catch {
    throw new AppError('NETWORK', 'OpenSubtitles download redirect is not a valid URL')
  }
  if (!isAllowedDownloadLink(next))
    throw new AppError('NETWORK', 'OpenSubtitles download redirected outside its domain')
  return next
}
