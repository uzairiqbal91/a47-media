// @vitest-environment node
/**
 * ENG-535 — the bounded downloader's three guarantees: the allowlist GATES the request, the cap
 * binds on the stream rather than after it, and nothing throws.
 *
 * The redirect case is the one that reads as paranoia and is not. `safeFetch`'s `onFinalUrl` fires
 * only once the FINAL response is in hand, so a caller enforcing a host allowlist on the final URL
 * has already issued the off-allowlist request by the time it is told where it ended up.
 */
import { createServer, type Server } from 'node:http'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { downloadBoundedVideo } from '../download-bounded-video'

let server: Server
let port: number
let workDir: string

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'bounded-download-'))
  // One route, deliberately. The cap and redirect paths cannot be exercised over the wire here:
  // this server is on 127.0.0.1, which `safeFetch` refuses before the socket opens, so a "cap"
  // test against it would pass for the wrong reason. What IS testable over the wire is that the
  // refusal comes back as a value.
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': '11' })
    res.end('fake-video-')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as { port: number }).port
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
})

/** The local test server is on 127.0.0.1, which `safeFetch` blocks by design — so these tests
 *  exercise the checks that run BEFORE the fetch, plus the refusal wording. */
const local = (path: string) => `http://127.0.0.1:${port}${path}`

describe('downloadBoundedVideo — the allowlist gates', () => {
  it('refuses a host that is not on the list, without fetching', async () => {
    const result = await downloadBoundedVideo('https://evil.example.com/clip.mp4', {
      destPath: join(workDir, 'a.mp4'),
      maxBytes: 1024,
      allowHostSuffixes: ['cdninstagram.com'],
    })
    expect(result).toEqual({ ok: false, reason: 'That clip is not on an allowed host.' })
    await expect(stat(join(workDir, 'a.mp4'))).rejects.toThrow()
  })

  it('refuses http even for an allowed host', async () => {
    const result = await downloadBoundedVideo('http://scontent.cdninstagram.com/clip.mp4', {
      destPath: join(workDir, 'b.mp4'),
      maxBytes: 1024,
      allowHostSuffixes: ['cdninstagram.com'],
    })
    expect(result.ok).toBe(false)
  })

  it('refuses a suffix look-alike', async () => {
    const result = await downloadBoundedVideo('https://cdninstagram.com.evil.test/clip.mp4', {
      destPath: join(workDir, 'c.mp4'),
      maxBytes: 1024,
      allowHostSuffixes: ['cdninstagram.com'],
    })
    expect(result.ok).toBe(false)
  })

  it('allows nothing when the list is empty', async () => {
    const result = await downloadBoundedVideo('https://scontent.cdninstagram.com/clip.mp4', {
      destPath: join(workDir, 'd.mp4'),
      maxBytes: 1024,
      allowHostSuffixes: [],
    })
    expect(result.ok).toBe(false)
  })
})

describe('downloadBoundedVideo — it never throws', () => {
  it('returns a reason for a private address rather than raising', async () => {
    // SSRF: `safeFetch` blocks 127.0.0.1 before the socket opens.
    const result = await downloadBoundedVideo(local('/clip.mp4'), {
      destPath: join(workDir, 'e.mp4'),
      maxBytes: 1024,
      allowHostSuffixes: ['127.0.0.1'],
    })
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toBeTruthy()
  })

  it('returns a reason for an unparseable URL', async () => {
    const result = await downloadBoundedVideo('not a url', {
      destPath: join(workDir, 'f.mp4'),
      maxBytes: 1024,
      allowHostSuffixes: ['cdninstagram.com'],
    })
    expect(result.ok).toBe(false)
  })
})

describe('downloadBoundedVideo — redirects are refused, not followed', () => {
  it('passes maxRedirects: 0 so a hop cannot escape the allowlist', async () => {
    // Asserted on the source rather than over the wire: the local server the wire test would need
    // is on a private address `safeFetch` refuses first, so a network test here would pass for the
    // wrong reason. The needle is the option name and its value, both load-bearing.
    const source = await readFile(new URL('../download-bounded-video.ts', import.meta.url), 'utf8')
    expect(source).toMatch(/maxRedirects:\s*0/)
    // …and safeFetch actually honours it.
    const safeFetchSource = await readFile(new URL('../safe-fetch.ts', import.meta.url), 'utf8')
    expect(safeFetchSource).toMatch(/hopLimit\s*=\s*Math\.min\(options\?\.maxRedirects\s*\?\?\s*MAX_SAFE_REDIRECTS/)
    expect(safeFetchSource).toMatch(/for \(let hop = 0; hop <= hopLimit; hop\+\+\)/)
  })
})
