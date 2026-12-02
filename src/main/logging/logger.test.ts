import { afterEach, describe, expect, it } from 'vitest'
import { logger, setLogSink, type LogSink } from './logger'

describe('logger facade', () => {
  afterEach(() => setLogSink({ write: () => undefined }))

  it('routes every scoped call to the installed sink', () => {
    const calls: Parameters<LogSink['write']>[] = []
    setLogSink({ write: (...args) => void calls.push(args) })
    logger.db.info('ready', 1)
    logger.jobs.debug('tick')
    logger.http.error('boom')
    expect(calls).toEqual([
      ['info', 'db', ['ready', 1]],
      ['debug', 'jobs', ['tick']],
      ['error', 'http', ['boom']]
    ])
  })
})
