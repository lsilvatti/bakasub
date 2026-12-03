import { describe, expect, it } from 'vitest'
import { detectMountedVolumes, mediaMountPoints } from './mounted-volumes'

/** A trimmed `/proc/self/mountinfo` of the container from `docker-compose.yml`. */
const MOUNTINFO = [
  '612 540 0:52 / / ro,relatime master:282 - overlay overlay rw',
  '613 612 0:55 / /proc rw,nosuid,nodev,noexec,relatime - proc proc rw',
  '614 612 0:56 / /dev rw,nosuid - tmpfs tmpfs rw,size=65536k',
  '620 614 0:51 / /dev/mqueue rw - mqueue mqueue rw',
  '621 612 0:58 / /sys ro - sysfs sysfs ro',
  '630 612 0:60 / /tmp rw,nosuid,nodev - tmpfs tmpfs rw',
  '631 612 259:2 /var/lib/docker/volumes/bakasub_data/_data /data rw,relatime - ext4 /dev/nvme0n1p2 rw',
  '632 612 259:2 /var/lib/docker/volumes/bakasub_config/_data /config rw,relatime - ext4 /dev/nvme0n1p2 rw',
  '633 612 0:70 /anime /media rw,relatime - nfs4 nas:/export rw',
  '634 633 0:70 /anime/movies /media/movies rw,relatime - nfs4 nas:/export rw',
  '635 612 259:2 /home/me/out /output rw,relatime - ext4 /dev/nvme0n1p2 rw',
  '636 612 259:2 /home/me/My\\040Shows /my\\040shows rw,relatime - ext4 /dev/nvme0n1p2 rw',
  '637 612 259:2 /var/lib/docker/containers/x/resolv.conf /etc/resolv.conf rw - ext4 /dev/nvme0n1p2 rw',
  '638 612 259:2 /var/lib/docker/containers/x/hosts /etc/hosts rw - ext4 /dev/nvme0n1p2 rw',
  '639 612 0:24 /docker.sock /run/docker.sock rw - tmpfs tmpfs rw'
].join('\n')

describe('mounted volumes', () => {
  it('keeps only the media volumes the person mounted', () => {
    expect(mediaMountPoints(MOUNTINFO)).toEqual(['/media', '/my shows', '/output'])
    expect(mediaMountPoints('')).toEqual([])
  })

  it('skips mount points that are files or gone', async () => {
    const info = ['/anime', '/docker.sock', '/missing']
      .map((point, i) => `${700 + i} 612 0:1 / ${point} rw - ext4 /dev/x rw`)
      .join('\n')
    const isDir = async (path: string): Promise<boolean> => path === '/anime'
    expect(await detectMountedVolumes(async () => info, isDir)).toEqual(['/anime'])
    expect(await detectMountedVolumes(() => Promise.reject(new Error('no /proc')), isDir)).toEqual(
      []
    )
  })
})
