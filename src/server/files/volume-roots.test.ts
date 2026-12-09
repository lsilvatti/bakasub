import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { selectionOf, selectionPicker } from './selection-picker'
import { nameMatches } from '../../shared/name-match'
import { MAX_ENTRIES, VolumeRoots } from './volume-roots'

describe('VolumeRoots', () => {
  let base: string
  let media: string
  let secret: string
  let roots: VolumeRoots

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'bakasub-volumes-'))
    media = join(base, 'media')
    secret = join(base, 'secret')
    mkdirSync(join(media, 'Show', 'Season 1'), { recursive: true })
    mkdirSync(secret)
    writeFileSync(join(media, 'Show', 'Season 1', 'ep10.mkv'), 'x')
    writeFileSync(join(media, 'Show', 'Season 1', 'ep2.mkv'), 'xx')
    writeFileSync(join(media, 'Show', 'Season 1', 'ep2.en.srt'), 'sub')
    writeFileSync(join(media, 'Show', 'Season 1', 'notes.txt'), 'no')
    writeFileSync(join(media, 'Show', '.hidden.mkv'), 'no')
    writeFileSync(join(secret, 'leak.mkv'), 'no')
    symlinkSync(secret, join(media, 'escape'))
    symlinkSync(join(secret, 'leak.mkv'), join(media, 'leak.mkv'))
    symlinkSync(join(media, 'Show'), join(media, 'Shortcut'))
    const opened = await VolumeRoots.open([media, join(base, 'missing')])
    roots = opened.roots
    expect(opened.missing).toEqual([join(base, 'missing')])
  })
  afterAll(() => rmSync(base, { recursive: true, force: true }))

  it('lists the roots at the top', async () => {
    const l = await roots.list(null, 'any')
    expect(l).toMatchObject({
      path: null,
      parent: null,
      entries: [{ path: media, kind: 'folder' }]
    })
  })

  it('lists folders first, natural order, only the shown extensions, no hidden files', async () => {
    const l = await roots.list(join(media, 'Show', 'Season 1'), 'media')
    expect(l.entries.map((e) => e.name)).toEqual(['ep2.mkv', 'ep10.mkv'])
    expect(l.entries[0]).toMatchObject({ kind: 'file', size: 2 })
    expect(l.parent).toBe(join(media, 'Show'))
    expect(l.root).toBe(media)
    expect(l.writable).toBe(true)
    const any = await roots.list(join(media, 'Show', 'Season 1'), 'any')
    expect(any.entries.map((e) => e.name)).toEqual(['ep2.en.srt', 'ep2.mkv', 'ep10.mkv'])
    const show = await roots.list(join(media, 'Show'), 'media')
    expect(show.entries.map((e) => e.name)).toEqual(['Season 1'])
  })

  it('filters names by query, ignoring case and accents', async () => {
    const l = await roots.list(join(media, 'Show', 'Season 1'), 'any', '  EP2 ')
    expect(l.entries.map((e) => e.name)).toEqual(['ep2.en.srt', 'ep2.mkv'])
    expect((await roots.list(null, 'any', 'nothing-here')).entries).toEqual([])
    expect(nameMatches('Pokémon 01.mkv', 'pokemon')).toBe(true)
  })

  it('applies the query before the entry cap, so a huge folder can still be searched', async () => {
    const big = join(media, 'Big')
    mkdirSync(big)
    try {
      for (let i = 0; i < MAX_ENTRIES + 5; i++)
        writeFileSync(join(big, `ep${String(i).padStart(4, '0')}.mkv`), '')
      writeFileSync(join(big, 'zz-special.mkv'), '')
      const all = await roots.list(big, 'media')
      expect(all.truncated).toBe(true)
      expect(all.entries).toHaveLength(MAX_ENTRIES)
      const found = await roots.list(big, 'media', 'special')
      expect(found.truncated).toBe(false)
      expect(found.entries.map((e) => e.name)).toEqual(['zz-special.mkv'])
    } finally {
      rmSync(big, { recursive: true, force: true })
    }
  })

  it('hides links that leave the roots, keeps those that stay inside', async () => {
    const l = await roots.list(media, 'any')
    expect(l.entries.map((e) => e.name)).toEqual(['Shortcut', 'Show'])
    expect(l.parent).toBeNull()
  })

  it('refuses paths outside the roots: traversal, links, relative', async () => {
    await expect(roots.list(join(media, '..', 'secret'), 'any')).rejects.toMatchObject({
      code: 'INVALID_PATH',
      message: 'outside-roots'
    })
    await expect(roots.list(join(media, 'escape'), 'any')).rejects.toMatchObject({
      message: 'outside-roots'
    })
    await expect(roots.resolve(join(media, 'leak.mkv'))).rejects.toMatchObject({
      message: 'outside-roots'
    })
    await expect(roots.resolve('media/Show')).rejects.toMatchObject({ message: 'relative' })
    await expect(roots.resolve(join(media, 'nope'))).rejects.toMatchObject({ message: 'not-found' })
    // A sibling whose name starts like the root is not inside it.
    mkdirSync(`${media}-other`, { recursive: true })
    await expect(roots.resolve(`${media}-other`)).rejects.toMatchObject({
      message: 'outside-roots'
    })
  })

  describe('selectionPicker', () => {
    it('returns the selection inside the roots and drops the rest', async () => {
      const ep = join(media, 'Show', 'Season 1', 'ep2.mkv')
      const picker = selectionPicker(roots, [ep, join(secret, 'leak.mkv'), 42])
      expect(await picker.openFiles({ filters: [], multiple: true })).toEqual([ep])
      expect(await picker.openFiles({ filters: [], multiple: false })).toEqual([ep])
    })

    it('no selection means cancelled', async () => {
      const picker = selectionPicker(roots, undefined)
      expect(await picker.openFiles({ filters: [] })).toEqual([])
      expect(await picker.openDirectory()).toBeNull()
    })

    it('a folder must be a folder inside the roots', async () => {
      expect(await selectionPicker(roots, join(media, 'Show')).openDirectory()).toBe(
        join(media, 'Show')
      )
      await expect(selectionPicker(roots, secret).openDirectory()).rejects.toMatchObject({
        message: 'outside-roots'
      })
      await expect(
        selectionPicker(roots, join(media, 'Show', 'Season 1', 'ep2.mkv')).openDirectory()
      ).rejects.toMatchObject({ message: 'not-a-directory' })
    })

    it('has no save dialog', async () => {
      await expect(
        selectionPicker(roots, 'x').saveFile({ defaultPath: 'a', filters: [] })
      ).rejects.toMatchObject({ code: 'NOT_AVAILABLE_ON_SERVER' })
    })

    it('reads the selection field of a body', () => {
      expect(selectionOf({ kind: 'media', selection: ['/a'] })).toEqual(['/a'])
      expect(selectionOf(null)).toBeUndefined()
      expect(selectionOf('x')).toBeUndefined()
    })
  })
})
