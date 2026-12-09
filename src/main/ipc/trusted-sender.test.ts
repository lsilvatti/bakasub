import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isTrustedRendererUrl, isTrustedSender, type SenderEvent } from './trusted-sender'

const rendererDir = join('/opt', 'BakaSub', 'resources', 'app.asar', 'out', 'renderer')
const prod = { rendererDir }
const dev = { devUrl: 'http://localhost:5173', rendererDir }
const fileIn = (...parts: string[]): string => pathToFileURL(join(rendererDir, ...parts)).href

function eventFrom(
  url: string,
  opts: { subframe?: boolean; destroyed?: boolean } = {}
): SenderEvent {
  const mainFrame = { url }
  const senderFrame = opts.destroyed ? null : opts.subframe ? { url } : mainFrame
  return { senderFrame, sender: { mainFrame } }
}

describe('isTrustedSender', () => {
  it('accepts the main frame of the bundled renderer', () => {
    expect(isTrustedSender(eventFrom(fileIn('index.html')), prod)).toBe(true)
    expect(isTrustedSender(eventFrom(`${fileIn('index.html')}#/queue`), prod)).toBe(true)
  })

  it('rejects subframes, even with a trusted URL', () => {
    expect(isTrustedSender(eventFrom(fileIn('index.html'), { subframe: true }), prod)).toBe(false)
    expect(isTrustedSender(eventFrom('http://localhost:5173/', { subframe: true }), dev)).toBe(
      false
    )
  })

  it('rejects a destroyed sender frame', () => {
    expect(isTrustedSender(eventFrom(fileIn('index.html'), { destroyed: true }), prod)).toBe(false)
  })
})

describe('isTrustedRendererUrl in production', () => {
  it('rejects file:// pages outside the bundle directory', () => {
    expect(isTrustedRendererUrl(pathToFileURL('/tmp/evil.html').href, prod)).toBe(false)
    expect(isTrustedRendererUrl(pathToFileURL(`${rendererDir}-evil/index.html`).href, prod)).toBe(
      false
    )
    expect(isTrustedRendererUrl(pathToFileURL(rendererDir).href, prod)).toBe(false)
    // Percent-encoded traversal is decoded before the containment check.
    expect(isTrustedRendererUrl(`${fileIn()}/..%2F..%2Fevil.html`, prod)).toBe(false)
    expect(isTrustedRendererUrl(`${fileIn('index.html')}/../../../evil.html`, prod)).toBe(false)
  })

  it('accepts nested assets of the bundle', () => {
    expect(isTrustedRendererUrl(fileIn('assets', 'page.html'), prod)).toBe(true)
  })

  it('rejects non-file and malformed URLs', () => {
    expect(isTrustedRendererUrl('http://localhost:5173/', prod)).toBe(false)
    expect(isTrustedRendererUrl('about:blank', prod)).toBe(false)
    expect(isTrustedRendererUrl('', prod)).toBe(false)
    expect(isTrustedRendererUrl('not a url', prod)).toBe(false)
  })
})

describe('isTrustedRendererUrl in development', () => {
  it('accepts only the exact dev server origin', () => {
    expect(isTrustedRendererUrl('http://localhost:5173/', dev)).toBe(true)
    expect(isTrustedRendererUrl('http://localhost:5173/#/settings', dev)).toBe(true)
  })

  it('rejects look-alike hosts that share the dev URL as a prefix', () => {
    expect(isTrustedRendererUrl('http://localhost:5173.evil.test/', dev)).toBe(false)
    expect(isTrustedRendererUrl('http://localhost:51730/', dev)).toBe(false)
    expect(isTrustedRendererUrl('http://localhost:5173@evil.test/', dev)).toBe(false)
    expect(isTrustedRendererUrl('https://localhost:5173/', dev)).toBe(false)
  })

  it('rejects file:// pages while the dev server is in use', () => {
    expect(isTrustedRendererUrl(fileIn('index.html'), dev)).toBe(false)
  })
})
