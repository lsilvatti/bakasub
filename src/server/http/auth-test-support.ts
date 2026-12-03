import { randomBytes } from 'node:crypto'
import type { AuthSettings } from '../../shared/web-api'
import type { AuthAccess } from './auth'
import { AuthConfigError, type AuthUpdate } from './auth-config'

/** In-memory `AuthAccess` for tests: plain-text password, no file. Default: forms, `admin`/`password123`. */
export function memoryAccess(
  initial: (AuthSettings & { password?: string }) | null = {
    method: 'forms',
    required: 'enabled',
    username: 'admin',
    password: 'password123'
  }
): AuthAccess & { password: string | null; notBefore: number } {
  let settings: AuthSettings | null = initial
    ? { method: initial.method, required: initial.required, username: initial.username }
    : null
  const state = {
    password: initial?.password ?? null,
    sessionSecret: randomBytes(32).toString('base64url'),
    settings: () => settings,
    credentialStamp: () => `${settings?.method}|${settings?.username}|${state.password ?? ''}`,
    notBefore: 0,
    sessionsNotBefore: () => state.notBefore,
    signOutEverywhere: async (at: number): Promise<void> => {
      state.notBefore = Math.max(at, state.notBefore)
    },
    update: async (u: AuthUpdate): Promise<void> => {
      const username = u.username ?? settings?.username ?? null
      let password = username === settings?.username ? state.password : null
      if (u.password) password = u.password
      if (u.method === 'forms' && (!username || !password))
        throw new AuthConfigError('A user name and a password are required')
      state.password = password
      settings = { method: u.method, required: u.required, username }
    },
    verify: async (username: string, password: string): Promise<boolean> =>
      settings?.method === 'forms' && username === settings.username && password === state.password
  }
  return state
}
