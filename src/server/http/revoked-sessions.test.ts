import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_REVOKED, REVOKED_SESSIONS_FILE, RevokedSessions } from './revoked-sessions'
import { SignedSessions } from './session-token'

const TTL = 7 * 24 * 60 * 60 * 1000

describe('RevokedSessions', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bakasub-revoked-'))
    file = join(dir, REVOKED_SESSIONS_FILE)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const saved = (): Record<string, number> =>
    (JSON.parse(readFileSync(file, 'utf8')) as { revoked: Record<string, number> }).revoked

  it('starts empty without a file and saves each sign-out with mode 600', async () => {
    const { store, unreadable } = await RevokedSessions.open(file, 0)
    expect(unreadable).toBe(false)
    expect(store.size).toBe(0)
    await store.add('n1', 1_000, 0)
    expect(saved()).toEqual({ n1: 1_000 })
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(store.has('n1', 999)).toBe(true)
    expect(store.has('n1', 1_000)).toBe(false)
  })

  it('drops expired nonces on load and on every sign-out', async () => {
    const { store } = await RevokedSessions.open(file, 0)
    await store.add('old', 1_000, 0)
    await store.add('young', 1_000 + TTL, 0)

    const { store: reread } = await RevokedSessions.open(file, 1_000)
    expect(reread.size).toBe(1)
    expect(reread.has('young', 1_000)).toBe(true)

    await store.add('next', 2_000 + TTL, 1_000)
    expect(Object.keys(saved()).sort()).toEqual(['next', 'young'])
    await store.add('last', 3_000 + TTL, 1_000 + TTL)
    expect(Object.keys(saved()).sort()).toEqual(['last', 'next'])
  })

  it('keeps at most MAX_REVOKED, forgetting the ones expiring first', async () => {
    const entries = Object.fromEntries(
      Array.from({ length: MAX_REVOKED + 10 }, (_, i) => [`n${i}`, 10_000 + i])
    )
    writeFileSync(file, JSON.stringify({ version: 1, revoked: entries }))
    const { store } = await RevokedSessions.open(file, 0)
    expect(store.size).toBe(MAX_REVOKED)
    expect(store.has('n0', 0)).toBe(false)
    expect(store.has(`n${MAX_REVOKED + 9}`, 0)).toBe(true)

    await store.add('new', 50_000, 0)
    expect(store.size).toBe(MAX_REVOKED)
    expect(store.has('new', 0)).toBe(true)
    expect(store.has('n10', 0)).toBe(false)
  })

  it('reports an unreadable file so the caller can fail closed', async () => {
    writeFileSync(file, '{ not json')
    expect((await RevokedSessions.open(file, 0)).unreadable).toBe(true)
    writeFileSync(file, JSON.stringify({ version: 2, revoked: {} }))
    const { store, unreadable } = await RevokedSessions.open(file, 0)
    expect(unreadable).toBe(true)
    await store.flush()
    expect(saved()).toEqual({})
    expect((await RevokedSessions.open(file, 0)).unreadable).toBe(false)
  })

  it('saves concurrent sign-outs without losing one', async () => {
    const { store } = await RevokedSessions.open(file, 0)
    await Promise.all(['a', 'b', 'c', 'd'].map((n) => store.add(n, 5_000, 0)))
    expect(Object.keys(saved()).sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('makes SignedSessions refuse a revoked cookie after a restart', async () => {
    let time = 1_000
    const keys = { secret: () => 's'.repeat(32), stamp: () => 'a', notBefore: () => 0 }
    const { store } = await RevokedSessions.open(file, time)
    const sessions = new SignedSessions(keys, { ttlMs: TTL, now: () => time, revoked: store })
    const token = sessions.issue()
    time += TTL / 2
    const renewed = sessions.renewal(token) ?? ''
    await sessions.revoke(token)

    const { store: reread } = await RevokedSessions.open(file, time)
    const restarted = new SignedSessions(keys, { ttlMs: TTL, now: () => time, revoked: reread })
    expect(restarted.verify(token)).toBe(false)
    expect(restarted.verify(renewed)).toBe(false)
    expect(restarted.verify(restarted.issue())).toBe(true)
  })
})
