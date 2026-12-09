import { describe, expect, it } from 'vitest'
import { Redactor } from './redact'

describe('Redactor', () => {
  const r = new Redactor()

  it('masks OpenRouter keys, bearer tokens, MediaBrowser tokens, JWTs and api_key query params', () => {
    expect(r.text('key sk-or-v1-0123456789abcdef0123 ok')).toBe('key sk-or-*** ok')
    expect(r.text('Authorization: Bearer abc.DEF-123_xyz')).toBe('Authorization: Bearer ***')
    expect(r.text('Authorization: MediaBrowser Token="jf_key_12345"')).toBe(
      'Authorization: MediaBrowser Token="***"'
    )
    expect(r.text('X-Api-Key: arr_secret_12345')).toBe('X-Api-Key: ***')
    expect(r.text('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl end')).toBe(
      'token eyJ*** end'
    )
    expect(r.text('GET /3/search?api_key=0123456789abcdef0123456789abcdef&q=x')).toBe(
      'GET /3/search?api_key=***&q=x'
    )
  })

  it('masks registered secrets verbatim, wherever they appear', () => {
    const s = new Redactor()
    s.add('0123456789abcdef0123456789abcdef')
    expect(s.text('tmdb said 0123456789abcdef0123456789abcdef is bad')).toBe('tmdb said *** is bad')
  })

  it('ignores secrets too short to be safe to match', () => {
    const s = new Redactor()
    s.add('abc')
    expect(s.text('abc def')).toBe('abc def')
  })

  it('walks errors and plain objects without mutating them', () => {
    const err = new Error('auth failed for sk-or-v1-aaaaaaaaaaaaaaaa')
    const out = r.value({ msg: 'x', nested: ['Bearer qqq'], err }) as {
      nested: string[]
      err: Error
    }
    expect(out.nested[0]).toBe('Bearer ***')
    expect(out.err.message).toBe('auth failed for sk-or-***')
    expect(out.err.stack).not.toContain('aaaaaaaaaaaaaaaa')
    expect(err.message).toContain('aaaaaaaaaaaaaaaa')
  })

  it('leaves numbers, booleans and null alone; survives cycles', () => {
    const cyc: Record<string, unknown> = { a: 1 }
    cyc.self = cyc
    expect(r.value(42)).toBe(42)
    expect(r.value(null)).toBeNull()
    expect(() => r.value(cyc)).not.toThrow()
  })

  it('masks HTTP session cookies', () => {
    const token = `v2.${Date.now().toString(36)}.${'n'.repeat(22)}.${'S_g-'.repeat(11)}`
    expect(r.text(`cookie: bakasub_session=${token}; Path=/`)).toBe(
      'cookie: bakasub_session=v2.***; Path=/'
    )
    expect(r.text('electron v2.1.0 ready')).toBe('electron v2.1.0 ready')
  })

  it('copies and redacts the cause chain of an error', () => {
    const tls = Object.assign(new Error('TLS failed for Bearer topsecret123'), {
      code: 'ERR_TLS_CERT_ALTNAME_INVALID'
    })
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), {
      code: 'ECONNREFUSED'
    })
    const agg = new AggregateError([refused, tls], 'all attempts failed')
    const err = new Error('fetch failed for https://x/?api_key=abcdefgh123', { cause: agg })
    const out = r.value(err) as Error
    const cause = out.cause as AggregateError
    expect(out.message).toBe('fetch failed for https://x/?api_key=***')
    expect(cause).toBeInstanceOf(Error)
    expect(cause).not.toBe(agg)
    expect(cause.message).toBe('all attempts failed')
    const [c0, c1] = cause.errors as (Error & { code: string })[]
    expect(c0.code).toBe('ECONNREFUSED')
    expect(c1.code).toBe('ERR_TLS_CERT_ALTNAME_INVALID')
    expect(c1.message).toBe('TLS failed for Bearer ***')
    expect(c1.stack).not.toContain('topsecret123')
    expect(tls.message).toContain('topsecret123')
  })

  it('cuts a cyclic cause chain', () => {
    const a = new Error('a')
    const b = new Error('b', { cause: a })
    a.cause = b
    const out = r.value(a) as Error
    expect((out.cause as Error).message).toBe('b')
    expect((out.cause as Error).cause).toBe('[Circular]')
  })
})
