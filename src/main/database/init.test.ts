import { createClient } from '@libsql/client'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { initDatabase } from './init'
import { JobMemoryRepository } from './repositories/job-memory.repository'

const MIGRATIONS = resolve('drizzle')

describe('initDatabase', () => {
  it('applies migrations, sets INCREMENTAL auto_vacuum, and creates the job_memory unique key', async () => {
    const client = createClient({ url: 'file::memory:' })
    await initDatabase(client, MIGRATIONS)

    const av = await client.execute('PRAGMA auto_vacuum')
    expect(Number(av.rows[0].auto_vacuum)).toBe(2)

    const cols = (await client.execute('PRAGMA table_info(job_memory)')).rows.map((r) => r.name)
    expect(cols).toEqual(
      expect.arrayContaining(['prompt_hash', 'last_used_at', 'updated_at', 'model'])
    )

    const idx = await client.execute(
      "SELECT name FROM pragma_index_list('job_memory') WHERE \"unique\" = 1 AND origin = 'c'"
    )
    const [{ name }] = idx.rows
    const keyCols = (await client.execute(`PRAGMA index_info(${String(name)})`)).rows.map(
      (r) => r.name
    )
    expect(keyCols).toEqual(['context_hash', 'target_lang', 'model', 'prompt_hash', 'media_scope'])
    client.close()
  })

  it('is idempotent across repeated initializations', async () => {
    const client = createClient({ url: 'file::memory:' })
    await initDatabase(client, MIGRATIONS)
    await expect(initDatabase(client, MIGRATIONS)).resolves.toBeDefined()
    client.close()
  })

  it('creates settings, secrets, and custom presets tables', async () => {
    const client = createClient({ url: 'file::memory:' })
    await initDatabase(client, MIGRATIONS)
    const cols = async (t: string): Promise<unknown[]> =>
      (await client.execute(`PRAGMA table_info(${t})`)).rows.map((r) => r.name)
    expect(await cols('settings')).toEqual(['key', 'value', 'updated_at'])
    expect(await cols('secrets')).toEqual([
      'key',
      'ciphertext',
      'iv',
      'tag',
      'key_version',
      'updated_at'
    ])
    expect(await cols('presets')).toEqual(
      expect.arrayContaining(['media_type', 'temperature', 'prompt', 'glossary', 'copied_from'])
    )
    client.close()
  })

  it('a migration applied here but changed or gone locally is a clear DB_SCHEMA_MISMATCH', async () => {
    const client = createClient({ url: 'file::memory:' })
    await initDatabase(client, MIGRATIONS)
    // Simulates a dev database migrated by an older, since regenerated, 0000.
    await client.execute('UPDATE __drizzle_migrations SET created_at = created_at - 1000')
    await expect(initDatabase(client, MIGRATIONS)).rejects.toMatchObject({
      code: 'DB_SCHEMA_MISMATCH'
    })
    client.close()
  })

  it('same timestamp but a different hash is also a mismatch', async () => {
    const client = createClient({ url: 'file::memory:' })
    await initDatabase(client, MIGRATIONS)
    await client.execute("UPDATE __drizzle_migrations SET hash = 'edited'")
    await expect(initDatabase(client, MIGRATIONS)).rejects.toMatchObject({
      code: 'DB_SCHEMA_MISMATCH'
    })
    client.close()
  })

  it('re-opening an up-to-date database is a no-op', async () => {
    const client = createClient({ url: 'file::memory:' })
    await initDatabase(client, MIGRATIONS)
    await expect(initDatabase(client, MIGRATIONS)).resolves.toBeDefined()
    client.close()
  })

  it('applies 0001 to a populated database with empty media_scope on legacy rows so they still match', async () => {
    // Migrations folder with only 0000, simulating a DB before the column existed.
    const dir = mkdtempSync(join(tmpdir(), 'bakasub-mig-'))
    const old = join(dir, 'drizzle')
    cpSync(MIGRATIONS, old, { recursive: true })
    rmSync(join(old, '0001_job_memory_media_scope.sql'))
    const journalPath = join(old, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8'))
    journal.entries = journal.entries.slice(0, 1)
    writeFileSync(journalPath, JSON.stringify(journal))

    const client = createClient({ url: `file:${join(dir, 't.db')}` })
    await initDatabase(client, old)
    await client.execute(
      "INSERT INTO job_memory (context_hash, target_lang, model, prompt_hash, source_text, translated_text) VALUES ('h', 'pt-BR', 'm/a', 'p', 'src', 'tr')"
    )

    const db = await initDatabase(client, MIGRATIONS)
    const repo = new JobMemoryRepository(db)
    const key = { targetLang: 'pt-BR', model: 'm/a', promptHash: 'p' }
    expect((await repo.lookupMany({ ...key, mediaScope: '' }, ['h'])).get('h')).toMatchObject({
      translatedText: 'tr'
    })
    expect((await repo.lookupMany({ ...key, mediaScope: 'tmdb:series:1' }, ['h'])).size).toBe(0)
    // Legacy row shares the empty-scope key: upsert overwrites rather than duplicating.
    await repo.upsertMany({ ...key, mediaScope: '' }, [
      { contextHash: 'h', sourceText: 'src', translatedText: 'tr2' }
    ])
    expect((await repo.stats()).rows).toBe(1)
    client.close()
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    } catch {
      /* Windows: libsql may hold the file open; best-effort cleanup */
    }
  })

  it('applies 0002: creates (batch_id, status) index and strips repeat keys outside confirmation', async () => {
    // Migrations folder up to 0001, simulating a DB that still stores `preflight.repeats`.
    const dir = mkdtempSync(join(tmpdir(), 'bakasub-mig-'))
    const old = join(dir, 'drizzle')
    cpSync(MIGRATIONS, old, { recursive: true })
    rmSync(join(old, '0002_jobs_batch_status_idx.sql'))
    const journalPath = join(old, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8'))
    journal.entries = journal.entries.slice(0, 2)
    writeFileSync(journalPath, JSON.stringify(journal))

    const client = createClient({ url: `file:${join(dir, 't.db')}` })
    await initDatabase(client, old)
    const artifacts = JSON.stringify({
      preflight: { estimate: { decision: 'confirmed' }, repeats: { group: 'g', hashes: ['h'] } }
    })
    for (const [id, status] of [
      ['done', 'completed'],
      ['waiting', 'awaiting-confirmation']
    ])
      await client.execute({
        sql: "INSERT INTO jobs (id, kind, status, spec, progress, artifacts) VALUES (?, 'translate', ?, '{}', '{}', ?)",
        args: [id, status, artifacts]
      })

    await initDatabase(client, MIGRATIONS)
    const repeats = async (id: string): Promise<unknown> =>
      (
        await client.execute({
          sql: "SELECT json_extract(artifacts, '$.preflight.repeats') AS r, json_extract(artifacts, '$.preflight.estimate.decision') AS d FROM jobs WHERE id = ?",
          args: [id]
        })
      ).rows[0]
    expect(await repeats('done')).toMatchObject({ r: null, d: 'confirmed' })
    expect((await repeats('waiting')) as { r: unknown }).toMatchObject({ r: expect.any(String) })

    const idx = (await client.execute("SELECT name FROM pragma_index_list('jobs')")).rows.map(
      (r) => r.name
    )
    expect(idx).toContain('jobs_batch_status_idx')
    expect(idx).not.toContain('jobs_batch_idx')
    const cols = (await client.execute('PRAGMA index_info(jobs_batch_status_idx)')).rows.map(
      (r) => r.name
    )
    expect(cols).toEqual(['batch_id', 'status'])
    client.close()
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    } catch {
      /* Windows: libsql may hold the file open; best-effort cleanup */
    }
  })
})
