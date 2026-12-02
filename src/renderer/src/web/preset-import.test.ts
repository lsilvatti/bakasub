import { describe, expect, it, vi } from 'vitest'
import { MAX_PRESET_FILE_BYTES } from '@shared/web-api'
import { uploadPresetFile } from './preset-import'

describe('uploadPresetFile', () => {
  it('rejects files larger than MAX_PRESET_FILE_BYTES before uploading', async () => {
    const fetch = vi.fn()
    const big = {
      name: 'huge.json',
      size: MAX_PRESET_FILE_BYTES + 1,
      text: vi.fn(async () => '{}')
    }
    const res = await uploadPresetFile(big, 'rename', { fetch: fetch as unknown as typeof fetch })
    expect(res).toEqual({
      ok: false,
      error: { code: 'INVALID_PRESET_FILE', message: 'too-large' }
    })
    expect(big.text).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('posts the file text and conflict policy to /api/presets/import', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: { path: 'my.json', imported: [], skipped: [] }
          })
        )
    )
    const file = {
      name: 'my.json',
      size: 16,
      text: async () => '{"presets":[]}'
    }
    const res = await uploadPresetFile(file, 'skip', {
      fetch: fetch as unknown as typeof fetch,
      onUnauthorized: vi.fn()
    })
    expect(res).toEqual({ ok: true, data: { path: 'my.json', imported: [], skipped: [] } })
    expect(fetch).toHaveBeenCalledWith('/api/presets/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '{"presets":[]}', onConflict: 'skip', fileName: 'my.json' })
    })
  })

  it('triggers onUnauthorized on 401 and SERVER_UNREACHABLE on network failure', async () => {
    const onUnauthorized = vi.fn()
    const file = { name: 'a.json', size: 2, text: async () => '{}' }
    const unauth = await uploadPresetFile(file, 'rename', {
      fetch: vi.fn(
        async () =>
          new Response(
            JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: 'nope' } }),
            { status: 401 }
          )
      ) as unknown as typeof fetch,
      onUnauthorized
    })
    expect(unauth).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)

    const down = await uploadPresetFile(file, 'rename', {
      fetch: vi.fn(async () => {
        throw new TypeError('network down')
      }) as unknown as typeof fetch,
      onUnauthorized
    })
    expect(down).toMatchObject({ ok: false, error: { code: 'SERVER_UNREACHABLE' } })
  })
})
