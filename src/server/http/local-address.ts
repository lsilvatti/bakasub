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

export function isLocalAddress(ip: string | undefined): boolean {
  if (!ip) return false
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  const address = mapped ? mapped[1] : ip
  const family = isIP(address)
  if (!family) return false
  return LOCAL.check(address, family === 4 ? 'ipv4' : 'ipv6')
}
