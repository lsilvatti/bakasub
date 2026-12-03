import { BlockList, isIP } from 'node:net'

/**
 * "Local addresses" for the sign-in exception: loopback, private ranges (RFC 1918, CGNAT is not one)
 * and link-local, in IPv4 and IPv6 (an IPv4-mapped IPv6 address counts as its IPv4).
 */
const LOCAL = new BlockList()
LOCAL.addSubnet('127.0.0.0', 8, 'ipv4')
LOCAL.addSubnet('10.0.0.0', 8, 'ipv4')
LOCAL.addSubnet('172.16.0.0', 12, 'ipv4')
LOCAL.addSubnet('192.168.0.0', 16, 'ipv4')
LOCAL.addSubnet('169.254.0.0', 16, 'ipv4')
LOCAL.addAddress('::1', 'ipv6')
LOCAL.addSubnet('fc00::', 7, 'ipv6')
LOCAL.addSubnet('fe80::', 10, 'ipv6')

function matches(list: BlockList, ip: string | undefined): boolean {
  if (!ip) return false
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  const address = mapped ? mapped[1] : ip
  const family = isIP(address)
  if (!family) return false
  return list.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

export function isLocalAddress(ip: string | undefined): boolean {
  return matches(LOCAL, ip)
}

/**
 * Matcher for `BAKASUB_TRUST_PROXY` entries (IPs or CIDRs, already validated by `config.ts`).
 * Empty list = trust nobody.
 */
export function createAddressMatcher(entries: readonly string[] = []): (ip?: string) => boolean {
  const list = new BlockList()
  for (const entry of entries) {
    const [ip, bits] = entry.split('/')
    const type = isIP(ip) === 6 ? 'ipv6' : 'ipv4'
    if (bits === undefined) list.addAddress(ip, type)
    else list.addSubnet(ip, Number(bits), type)
  }
  return (ip) => matches(list, ip)
}
