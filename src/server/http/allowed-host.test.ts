import { describe, expect, it } from 'vitest'
import { createHostPolicy, hostOf } from './allowed-host'

describe('hostOf', () => {
  it('drops the port and lowercases names', () => {
    expect(hostOf('NAS:8080')).toBe('nas')
    expect(hostOf('192.168.1.10:8080')).toBe('192.168.1.10')
    expect(hostOf('[::1]:8080')).toBe('::1')
    expect(hostOf('[FE80::1]')).toBe('fe80::1')
    expect(hostOf('bakasub.lan.')).toBe('bakasub.lan')
  })

  it('rejects missing or malformed values', () => {
    for (const bad of [
      undefined,
      '',
      '::1',
      '[evil.example]',
      'a b',
      'host:port',
      'a:1:2',
      'é.lan'
    ])
      expect(hostOf(bad), String(bad)).toBeNull()
  })
})

describe('createHostPolicy', () => {
  const allowed = createHostPolicy(['bakasub.example.com'])

  it('accepts IPs, localhost, dotless names, home suffixes and the configured names', () => {
    for (const host of [
      '10.0.0.5',
      '[fd00::1]:8080',
      'localhost:8080',
      'nas',
      'bakasub.local',
      'bakasub.lan:8080',
      'nas.home.arpa',
      'svc.internal',
      'bakasub.example.com'
    ])
      expect(allowed(host), host).toBe(true)
  })

  it('rejects any other public name', () => {
    for (const host of [
      'evil.example',
      'evil.example:8080',
      'lan.evil.example',
      'evil-lan.com',
      'evil.lan.example',
      'sub.bakasub.example.com',
      '127.0.0.1.nip.io',
      undefined
    ])
      expect(allowed(host), String(host)).toBe(false)
    expect(createHostPolicy()('bakasub.example.com')).toBe(false)
  })
})
