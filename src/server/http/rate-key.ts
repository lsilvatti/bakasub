import { isIP } from 'node:net'

/**
 * Rate-limit bucket for a client address: a whole IPv4 address, or the /64 prefix of an IPv6
 * one (a single host usually owns the whole /64, so per-address buckets would let it rotate
 * through 2^64 fresh ones). An IPv4-mapped IPv6 address counts as its IPv4.
 */
export function rateLimitKey(ip: string | undefined): string {
  if (!ip) return 'unknown'
  const address = ip.split('%')[0]
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  if (mapped) return mapped[1]
  if (isIP(address) !== 6) return address
  const groups = expandIPv6(address)
  return groups ? `${groups.slice(0, 4).join(':')}::/64` : address
}

/** The eight 16-bit groups of a valid IPv6 address, lower-case and without leading zeros. */
function expandIPv6(address: string): string[] | null {
  let text = address.toLowerCase()
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (dotted) {
    const [a, b, c, d] = dotted[1].split('.').map(Number)
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, tail] = text.split('::')
  const left = head ? head.split(':') : []
  const right = tail === undefined ? [] : tail ? tail.split(':') : []
  const missing = 8 - left.length - right.length
  if (tail === undefined ? missing !== 0 : missing < 1) return null
  const groups = [...left, ...Array<string>(tail === undefined ? 0 : missing).fill('0'), ...right]
  return groups.map((g) => parseInt(g, 16).toString(16))
}
