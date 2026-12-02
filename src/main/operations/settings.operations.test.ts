import { describe, expect, it, vi } from 'vitest'
import { redactor } from '../logging/secrets'
import type { PreferencesService } from '../settings/preferences.service'
import type { SecretVault } from '../settings/secret-vault'
import { settingsOperations } from './settings.operations'

describe('settingsOperations dashboard API key', () => {
  it('generates, rotates, registers with the redactor, and clears the read-only key', async () => {
    const store = new Map<string, string>()
    const vault = {
      protection: 'os' as const,
      has: vi.fn(async (k: string) => store.has(k)),
      get: vi.fn(async (k: string) => store.get(k) ?? null),
      set: vi.fn(async (k: string, v: string) => {
        store.set(k, v)
      }),
      delete: vi.fn(async (k: string) => {
        store.delete(k)
      })
    } as unknown as SecretVault
    const ops = settingsOperations({
      vault,
      preferences: {} as PreferencesService,
      freeQuota: { invalidate: vi.fn() },
      validateApiKey: vi.fn()
    })
    const byChannel = new Map(ops.map((op) => [op.channel, op]))
    const ctx = { files: {} as never }

    expect(
      await byChannel.get('settings:dashboard-key-status')!.handle(undefined as never, ctx)
    ).toEqual({
      present: false
    })

    const rotated = (await byChannel
      .get('settings:rotate-dashboard-key')!
      .handle(undefined as never, ctx)) as { present: true; key: string }
    expect(rotated.present).toBe(true)
    expect(rotated.key.startsWith('bsk_')).toBe(true)
    expect(store.get('server.apiKey')).toBe(rotated.key)
    expect(redactor.text(`Authorization: Bearer ${rotated.key} raw=${rotated.key}`)).not.toContain(
      rotated.key
    )

    expect(
      await byChannel.get('settings:dashboard-key-status')!.handle(undefined as never, ctx)
    ).toEqual({
      present: true
    })

    expect(
      await byChannel.get('settings:clear-dashboard-key')!.handle(undefined as never, ctx)
    ).toEqual({
      present: false
    })
    expect(store.has('server.apiKey')).toBe(false)
  })
})
