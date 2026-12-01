import { describe, expect, it } from 'vitest'
import { DatabaseSchemaMismatchError } from '../database/init'
import { bootFailureMessage } from './boot-failure'

const db = '/home/ana/.config/bakasub/bakasub.db'

describe('bootFailureMessage', () => {
  it('development + migration mismatch: tells exactly which files to delete', () => {
    const m = bootFailureMessage(
      new DatabaseSchemaMismatchError('migration 1 is not in this build'),
      {
        packaged: false,
        lang: 'en',
        dbPath: db,
        logPath: '/logs/main.log'
      }
    )
    expect(m.title).toBe('BakaSub could not start')
    expect(m.body).toContain(`${db}*`)
    expect(m.body).toContain('migration 0000 was regenerated')
  })

  it('packaged + mismatch: no dev advice; points to the logs', () => {
    const m = bootFailureMessage(new DatabaseSchemaMismatchError('x'), {
      packaged: true,
      lang: 'en',
      dbPath: db,
      logPath: '/logs/main.log'
    })
    expect(m.body).not.toContain('0000')
    expect(m.body).toContain('newer version of BakaSub')
    expect(m.body).toContain('/logs/main.log')
  })

  it('anything else: the error message and the log path', () => {
    const m = bootFailureMessage(new Error('EACCES: permission denied'), {
      packaged: true,
      lang: 'en',
      dbPath: db,
      logPath: '/logs/main.log'
    })
    expect(m.body).toContain('EACCES: permission denied')
    expect(m.body).toContain('/logs/main.log')
  })

  it('speaks the app language and says what to do', () => {
    const o = { packaged: true, lang: 'pt-BR', dbPath: db, logPath: '/logs/main.log' } as const
    const mismatch = bootFailureMessage(new DatabaseSchemaMismatchError('x'), o)
    expect(mismatch.title).toBe('O BakaSub não conseguiu abrir')
    expect(mismatch.body).toContain('versão mais nova do BakaSub')
    expect(mismatch.body).toContain('Instale a versão mais recente')

    const other = bootFailureMessage(new Error('EACCES: permission denied'), o)
    expect(other.body).toContain('EACCES: permission denied')
    expect(other.body).toContain('Tente abrir o BakaSub de novo')
    expect(other.body).toContain('/logs/main.log')

    const dev = bootFailureMessage(new DatabaseSchemaMismatchError('x'), { ...o, packaged: false })
    expect(dev.body).toContain(`Apague ${db}*`)
  })

  it('in English, an unknown failure also says what to do', () => {
    const m = bootFailureMessage(new Error('boom'), {
      packaged: true,
      lang: 'en',
      dbPath: db,
      logPath: '/logs/main.log'
    })
    expect(m.body).toContain('Try opening BakaSub again')
  })
})
