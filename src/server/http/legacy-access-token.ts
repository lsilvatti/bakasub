import type { LegacyAccessToken } from './auth'

export interface LegacyTokenVault {
  get(name: 'server.adminToken'): Promise<string | null>
  delete(name: 'server.adminToken'): Promise<void>
}

/**
 * The access token of versions before user/password sign-in: `BAKASUB_ADMIN_TOKEN`, else the one
 * the server generated into the vault. It only guards setup after an upgrade, and the vault copy is
 * deleted once setup is done. `null` on a fresh install.
 */
export async function openLegacyAccessToken(o: {
  configured: string | null
  vault: LegacyTokenVault
}): Promise<LegacyAccessToken> {
  let token = o.configured ?? (await o.vault.get('server.adminToken'))
  return {
    current: () => token,
    consume: async () => {
      token = null
      await o.vault.delete('server.adminToken')
    }
  }
}
