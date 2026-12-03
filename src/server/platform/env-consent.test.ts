import { describe, expect, it, vi } from 'vitest'
import { EnvConsentGate } from './env-consent'

const request = {
  installDir: '/data/bin',
  items: [{ tools: [{ name: 'mkvmerge', version: '97.0' }], host: 'example.org' }]
}

describe('EnvConsentGate', () => {
  it('approves and logs what is fetched when the flag is on', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    await expect(new EnvConsentGate(true, log).confirmDownload(request)).resolves.toBe(true)
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining('mkvmerge 97.0 <- example.org'))
  })

  it('refuses and says how to allow it when the flag is off', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    await expect(new EnvConsentGate(false, log).confirmDownload(request)).resolves.toBe(false)
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('BAKASUB_ALLOW_SIDECAR_DOWNLOAD=true')
    )
  })
})
