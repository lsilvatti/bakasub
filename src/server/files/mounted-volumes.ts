import { readFile, stat } from 'node:fs/promises'
import { sep } from 'node:path'

/** The server's own folders: never offered to pick media from. */
const OWN = ['/data', '/config', '/app', '/tmp']
/** System trees Docker or the image mount on their own (`/etc/hosts`, `/proc`, `/dev/shm`…). */
const SYSTEM = [
  '/proc',
  '/sys',
  '/dev',
  '/run',
  '/etc',
  '/usr',
  '/lib',
  '/lib64',
  '/bin',
  '/sbin',
  '/boot',
  '/var'
]

const inside = (path: string, dir: string): boolean =>
  path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep)

/** `\040` and the other octal escapes `mountinfo` uses for spaces, tabs and newlines. */
const unescape = (field: string): string =>
  field.replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)))

/**
 * Mount points from `/proc/self/mountinfo` (5th field) that the person mounted as media
 * volumes: anything but `/`, the server's own folders and system trees. A mount inside another
 * chosen one is left out (its parent already covers it). Sorted, so the web UI order is stable.
 */
export function mediaMountPoints(mountinfo: string): string[] {
  const points = new Set<string>()
  for (const line of mountinfo.split('\n')) {
    const field = line.split(' ')[4]
    if (!field) continue
    const point = unescape(field)
    if (point === '/' || [...OWN, ...SYSTEM].some((dir) => inside(point, dir))) continue
    points.add(point)
  }
  const sorted = [...points].sort()
  return sorted.filter((p) => !sorted.some((other) => other !== p && inside(p, other)))
}

/**
 * The folders the web UI can browse: the volumes mounted into the container, so the paths the
 * person declared in `docker-compose.yml` are the ones they pick from. Files mounted on their own
 * (a socket, a single config file) are skipped. Empty outside Linux or without volumes.
 */
export async function detectMountedVolumes(
  read: () => Promise<string> = () => readFile('/proc/self/mountinfo', 'utf8'),
  isDir: (path: string) => Promise<boolean> = (path) =>
    stat(path).then(
      (info) => info.isDirectory(),
      () => false
    )
): Promise<string[]> {
  const text = await read().catch(() => '')
  const dirs: string[] = []
  for (const point of mediaMountPoints(text)) if (await isDir(point)) dirs.push(point)
  return dirs
}
