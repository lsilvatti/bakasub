import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SettingsRepository } from '../database/repositories/settings.repository'
import { SettingsService } from './settings.service'
import { openTestDatabase } from '../database/test-db'

let t: Awaited<ReturnType<typeof openTestDatabase>>
let svc: SettingsService
beforeEach(async () => {
  t = await openTestDatabase()
  svc = new SettingsService(new SettingsRepository(t.db))
})
afterEach(() => t.close())

describe('SettingsService', () => {
  it('returns registry default when key is absent', async () => {
    expect(await svc.get('models.cache')).toBeNull()
  })
  it('validates and round-trips typed set/get values', async () => {
    const v = { fetchedAt: 123, models: [{ id: 'a/b' }] as unknown[] }
    await svc.set('models.cache', v)
    expect(await svc.get('models.cache')).toEqual(v)
  })
  it('returns default without throwing when stored DB value is invalid', async () => {
    await t.client.execute(
      `INSERT INTO settings (key, value) VALUES ('models.cache', '{"fetchedAt":"x"}')`
    )
    expect(await svc.get('models.cache')).toBeNull()
  })
  it('throws on invalid set value', async () => {
    await expect(svc.set('models.cache', { fetchedAt: 'x' } as never)).rejects.toThrow()
  })
  it('resets to default on null (previously failed because the column is NOT NULL)', async () => {
    await svc.set('translation.defaultModel', 'a/b')
    await svc.set('translation.defaultModel', null)
    expect(await svc.get('translation.defaultModel')).toBeNull()
    await svc.set('ui.language', null)
    expect(await svc.get('ui.language')).toBeNull()
  })
})
