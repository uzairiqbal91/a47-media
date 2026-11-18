/**
 * Download a third-party video to disk with a byte cap that actually binds, and a host allowlist
 * that gates the request rather than describing it afterwards.
 *
 * ── Why streaming, not `arrayBuffer()` ──
 *
 * The obvious shape — `const bytes = Buffer.from(await res.arrayBuffer()); if (bytes.length > cap)` —
 * has already bought the whole body before it can refuse it. `content-length` is a CLAIM, and a
 * chunked response carries none at all, so a hostile or merely broken origin can stream gigabytes
 * into a Vercel function's heap and OOM it before the check runs. Here the body is consumed chunk by
 * chunk into a file with a running counter, and the cap ABORTS the request mid-stream: the peak
 * memory is one chunk regardless of what the other end intends to send.
 *
 * ── Why the allowlist must gate, not observe ──
 *
 * `safeFetch`'s `onFinalUrl` fires only once the final response is in hand, so a caller enforcing a
 * host allowlist on the final URL has already ISSUED the off-allowlist request by the time it is
 * told where it ended up. The URLs this serves (an Apify `videoUrl`, a client-supplied clip link)
 * are direct media URLs with no legitimate redirect, so this passes `maxRedirects: 0` and a redirect
 * is a refusal — which is the only ordering in which the allowlist gates anything.
 *
 * ── It never throws ──
 *
 * Every failure — DNS, TLS, a reset mid-body, a timeout after the headers arrived — comes back as
 * `{ ok: false, reason }` in words a client can read. A downloader that throws from inside the body
 * read escapes its caller's per-stage error handling and turns a recoverable "clip too big" into an
 * unhandled rejection three frames up.
 */
import { createWriteStream } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { Readable, Transform } from 'node:stream'
import { safeFetch } from '@/lib/net/safe-fetch'
import { hostMatchesSuffixes } from '@/lib/net/social-hosts'

export interface DownloadBoundedVideoOptions {
  /** Hard ceiling on the body, in bytes. Enforced on the header AND on the running byte count. */
  maxBytes: number
  /** Where to write the bytes. The file is removed if the download is refused part-way. */
  destPath: string
  /** Host suffixes the URL may resolve to. An empty list allows nothing — refuse by default. */
  allowHostSuffixes: readonly string[]
  /** Overall wall-clock budget for headers plus body. */
  timeoutMs?: number
  /** Guard the resolved IP at connect time. On for attacker-influenced URLs. */
  connectTimeIpCheck?: boolean
  /**
   * Request headers, for a media host that wants a bearer token (an Apify key-value store record)
   * or a browser `User-Agent`. Never a substitute for the allowlist above.
   */
  headers?: Record<string, string>
  /**
   * ENG-1212 — the content-type prefixes accepted (default `video/`). Instagram's separate sound
   * track of a video is served as `audio/…`.
   */
  acceptTypes?: readonly string[]
}

export type DownloadBoundedVideoResult =
  | { ok: true; path: string; bytes: number; contentType: string }
  | { ok: false; reason: string }

const DEFAULT_TIMEOUT_MS = 90_000

/** Round to whole MB for a message a human reads, without pretending to precision. */
function mb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024))
}

export async function downloadBoundedVideo(
  url: string,
  options: DownloadBoundedVideoOptions,
): Promise<DownloadBoundedVideoResult> {
  const { maxBytes, destPath, allowHostSuffixes } = options

  if (!hostMatchesSuffixes(url, allowHostSuffixes, { httpsOnly: true })) {
    return { ok: false, reason: 'That clip is not on an allowed host.' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)

  try {
    let response: Response
    try {
      response = await safeFetch(
        url,
        { signal: controller.signal, ...(options.headers ? { headers: options.headers } : {}) },
        {
          connectTimeIpCheck: options.connectTimeIpCheck ?? true,
          // A direct media URL does not redirect. See the module docblock: this is what makes the
          // allowlist above a gate rather than a post-hoc observation.
          maxRedirects: 0,
        },
      )
    } catch (error) {
      return { ok: false, reason: describeFetchFailure(error) }
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return { ok: false, reason: `Clip download failed (HTTP ${response.status}).` }
    }

    const contentType = response.headers.get('content-type') ?? ''
    if (!(options.acceptTypes ?? ['video/']).some((prefix) => contentType.startsWith(prefix))) {
      await response.body?.cancel().catch(() => undefined)
      return { ok: false, reason: 'That link did not return a video.' }
    }

    // The header is a claim, but a truthful one saves downloading the body to learn the same thing.
    const declared = Number(response.headers.get('content-length') ?? 0)
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined)
      return { ok: false, reason: `That clip is ${mb(declared)} MB — over the ${mb(maxBytes)} MB limit.` }
    }

    if (!response.body) return { ok: false, reason: 'The clip download returned no body.' }

    // Stop the transfer at the cap rather than reading to the end and judging afterwards.
    const written = await writeStreamCapped(response.body, destPath, maxBytes, () => controller.abort())
    if (written.ok) return { ok: true, path: destPath, bytes: written.bytes, contentType }
    if (written.reason === 'over_cap') return { ok: false, reason: `That clip is over the ${mb(maxBytes)} MB limit.` }
    if (written.reason === 'empty') return { ok: false, reason: 'The clip download was empty.' }
    return { ok: false, reason: describeFetchFailure(written.error) }
  } finally {
    clearTimeout(timer)
  }
}

export type WriteStreamCappedResult =
  | { ok: true; bytes: number }
  | { ok: false; reason: 'over_cap' | 'empty' | 'failed'; error?: unknown }

/**
 * ENG-2124: write a body to `destPath` one chunk at a time, refusing it the moment it passes
 * `maxBytes`. Peak memory is one chunk. The file is removed on any refusal. Never throws.
 */
export async function writeStreamCapped(
  body: ReadableStream<Uint8Array>,
  destPath: string,
  maxBytes: number,
  onOverCap?: () => void,
): Promise<WriteStreamCappedResult> {
  let received = 0
  let overCap = false
  const counter = new Transform({
    transform(chunk: Buffer, _enc, callback) {
      received += chunk.byteLength
      if (received > maxBytes) {
        overCap = true
        onOverCap?.()
        callback(new Error('over cap'))
        return
      }
      callback(null, chunk)
    },
  })

  try {
    await pipeline(Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]), counter, createWriteStream(destPath))
  } catch (error) {
    await unlink(destPath).catch(() => undefined)
    return overCap ? { ok: false, reason: 'over_cap' } : { ok: false, reason: 'failed', error }
  }

  if (received === 0) {
    await unlink(destPath).catch(() => undefined)
    return { ok: false, reason: 'empty' }
  }
  return { ok: true, bytes: received }
}

function describeFetchFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/abort/i.test(message)) return 'The clip download timed out.'
  if (/Redirect refused/i.test(message)) return 'That clip link redirects off its media host.'
  if (/private address|Internal or private/i.test(message)) return 'That clip link points somewhere internal.'
  return `Clip download failed: ${message}`
}
