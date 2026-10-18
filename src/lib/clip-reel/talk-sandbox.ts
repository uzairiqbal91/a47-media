/**
 * ENG-1333 R4 (Andre, 16 Oct: a long-YouTube carousel plan in under 5 minutes, "Vercel Sandbox") — every
 * part of a carousel shrunk at once, in one Vercel Sandbox of its own (8 vCPUs), not one after another on
 * the reel worker. Fluid compute packs concurrent requests onto one instance with no cap per route, so
 * the worker cannot be given more CPU for this (staging, 15 Oct: an instance running several reel jobs
 * was killed for memory, code 137).
 *
 * The Sandbox is opened and set up (the functions' own static ffmpeg, checked against its sha256) BEFORE
 * any part is paid for: one that cannot start costs no part (review of #1764). It then fetches each part
 * from the section downloader itself — only from api.apify.com, the token passed to that one command and
 * never to ffmpeg — shrinks them side by side, and each result is downloaded back. Never throws.
 */
import { join } from 'node:path'

/** The functions' own ffmpeg (ffmpeg-static b6.1.1: Linux build with dav1d for AV1), pinned by checksum. */
const FFMPEG_URL = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-linux-x64.gz'
const FFMPEG_GZ_SHA256 = 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa'
/** The parts share 8 vCPUs (the most on Pro): most of a part's time is decoding its best copy. */
export const TALK_SANDBOX_VCPUS = 8
/** A part's file larger than this is not fetched (a 60 s 4K part is well under it). */
const MAX_PART_BYTES = 400 * 1024 * 1024
/** Room after the work for the results to come back before the Sandbox's own timeout. */
const RETURN_MS = 90_000

export interface SandboxPart {
  key: string
  /** The section downloader's file (needs the Apify token): always https://api.apify.com/… */
  fileUrl: string
}

export type SandboxResult = { ok: true; path: string } | { ok: false; reason: string }

/** Only the section downloader's own files are fetched with its token (review of #1764). PURE. */
export function isApifyFileUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === 'api.apify.com'
  } catch {
    return false
  }
}

/**
 * ffmpeg's arguments in the Sandbox: ≤1080p H.264 at a size the store keeps whole (no second copy on the
 * worker), never upscaled. PURE.
 */
export function sandboxShrinkArgs(input: string, output: string): string[] {
  const fit = "scale=w='if(gte(iw,ih),min(1920,iw),min(1080,iw))':h='if(gte(iw,ih),min(1080,ih),min(1920,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2"
  // Two threads each: four parts at once share the 8 vCPUs (staging, 16 Oct: seven at once, each taking
  // every core, failed five of seven within seconds).
  return ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-i', input, '-vf', fit, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-threads', '2', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output]
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** Fetching ffmpeg and checking it: exit 0 when ready. PURE. */
export function setupScript(): string {
  return [
    'set -eu', 'mkdir -p /tmp/talk',
    `curl -fsSL --proto =https --max-time 60 -o /tmp/talk/ffmpeg.gz ${shq(FFMPEG_URL)}`,
    `echo ${shq(`${FFMPEG_GZ_SHA256}  /tmp/talk/ffmpeg.gz`)} | sha256sum -c -`,
    'gunzip -f /tmp/talk/ffmpeg.gz', 'chmod +x /tmp/talk/ffmpeg',
  ].join('\n')
}

/** Parts fetched and shrunk at the same time (each with two threads): four share the 8 vCPUs and 16 GB. */
export const SANDBOX_PARTS_AT_ONCE = 4

/**
 * ENG-1381 (production, 18 Oct) — what ffmpeg says when the downloader's own file is cut off: the
 * section downloader can end SUCCEEDED having stored an MP4 with no index ("moov atom not found"; its
 * download stopped at ~90 s and the part was stored anyway). Re-fetching that file gives the same bytes.
 */
const CUT_OFF_INPUT = 'moov atom not found|Invalid data found when processing input'

/**
 * Every part fetched and shrunk, four at a time. Each part writes `/tmp/talk/rc<i>`: "c<curl code>" when
 * its fetch failed, "b<ffmpeg code>" when the fetched file was cut off (ENG-1381), else "f<ffmpeg code>",
 * and ffmpeg's errors to `/tmp/talk/err<i>`. The token is only in curl's environment, never ffmpeg's. PURE.
 */
export function shrinkScript(parts: readonly SandboxPart[]): string {
  const lines = parts.map((part, i) => {
    const input = `/tmp/talk/in${i}.mp4`
    const output = `/tmp/talk/out${i}.mp4`
    const fetch = `curl -fsS --proto =https --max-time 150 --max-filesize ${MAX_PART_BYTES} -H "authorization: Bearer $APIFY_TOKEN" -o ${input} ${shq(part.fileUrl)}`
    const shrink = `env -u APIFY_TOKEN /tmp/talk/ffmpeg ${sandboxShrinkArgs(input, output).map(shq).join(' ')} 2> /tmp/talk/err${i}`
    // Wait for a free place among the four before starting this part.
    const code = `rc=$?; if [ $rc -ne 0 ] && grep -qE ${shq(CUT_OFF_INPUT)} /tmp/talk/err${i}; then echo "b$rc"; else echo "f$rc"; fi > /tmp/talk/rc${i}`
    return `while [ "$(jobs -rp | wc -l)" -ge ${SANDBOX_PARTS_AT_ONCE} ]; do wait -n; done\n( if ${fetch}; then ${shrink}; ${code}; else echo "c$?" > /tmp/talk/rc${i}; fi; rm -f ${input} ) &`
  })
  return ['set -u', ...lines, 'wait'].join('\n')
}

/** ENG-1381 — a part whose downloaded copy was cut off (no index, or no sound): asked for again by huntTalk. */
export const CUT_OFF_REASON = 'the downloader\'s copy came back cut off'

/** A part's code in plain words; retryable ones say "took too long" or "cut off" (huntTalk retries those). PURE. */
export function partReason(code: string | null | undefined): string | null {
  if (code === 'f0') return null
  if (!code) return 'converting its copy took too long'
  if (code === 'c28') return 'fetching its part took too long'
  if (code === 'c63') return 'its part was too large to fetch'
  if (code.startsWith('c')) return 'its part could not be fetched'
  // A new run of the downloader, not this file again: retryable (huntTalk's outOfTime).
  if (code.startsWith('b')) return CUT_OFF_REASON
  // Killed (out of memory, or the work's time ran out): tried again later, not failed for good.
  if (code === 'f137' || code === 'f143') return 'converting its copy took too long'
  return 'its copy could not be converted'
}

type SandboxLike = {
  runCommand(params: { cmd: string; args?: string[]; env?: Record<string, string>; signal?: AbortSignal }): Promise<{ exitCode: number }>
  readFileToBuffer(file: { path: string }, opts?: { signal?: AbortSignal }): Promise<Buffer | null>
  downloadFile(src: { path: string }, dst: { path: string }, opts?: { signal?: AbortSignal }): Promise<string | null>
  stop(): Promise<unknown>
}
type Create = (params: { resources: { vcpus: number }; timeout: number }) => Promise<SandboxLike>

export interface TalkSandbox {
  shrink(parts: readonly SandboxPart[], options: { destDir: string }): Promise<Map<string, SandboxResult>>
  stop(): Promise<void>
}

/**
 * A Sandbox with ffmpeg ready, alive until `deadline` plus the time to bring results back; null when it
 * could not start or be set up (it is stopped then). Never throws.
 */
export async function openTalkSandbox(options: { deadline: number; deps?: { create?: Create } }): Promise<TalkSandbox | null> {
  const left = () => options.deadline - Date.now()
  if (left() < 60_000) return null
  let sandbox: SandboxLike
  try {
    const create: Create = options.deps?.create ?? (async (params) => {
      const { Sandbox } = await import('@vercel/sandbox')
      return Sandbox.create(params) as unknown as SandboxLike
    })
    sandbox = await create({ resources: { vcpus: TALK_SANDBOX_VCPUS }, timeout: left() + RETURN_MS })
  } catch (error) {
    console.error('[talk-sandbox] the Sandbox did not start', { error: (error as Error).message })
    return null
  }
  const setup = await sandbox.runCommand({ cmd: 'bash', args: ['-c', setupScript()], signal: AbortSignal.timeout(75_000) }).catch(() => ({ exitCode: -1 }))
  if (setup.exitCode !== 0) {
    console.error('[talk-sandbox] the Sandbox could not be set up', { exitCode: setup.exitCode })
    await sandbox.stop().catch(() => undefined)
    return null
  }
  return {
    stop: async () => { await sandbox.stop().catch(() => undefined) },
    shrink: async (parts, { destDir }) => {
      const results = new Map<string, SandboxResult>()
      const token = process.env.APIFY_TOKEN?.trim() || process.env.APIFY_API_KEY?.trim()
      const safe = parts.filter((part) => isApifyFileUrl(part.fileUrl))
      for (const part of parts) if (!safe.includes(part)) results.set(part.key, { ok: false, reason: 'its part came from an unexpected address' })
      if (!safe.length) return results
      if (!token) { for (const part of safe) results.set(part.key, { ok: false, reason: 'video fetching is not configured' }); return results }
      // The work stops with room left for the results to come back.
      await sandbox.runCommand({ cmd: 'bash', args: ['-c', shrinkScript(safe)], env: { APIFY_TOKEN: token }, signal: AbortSignal.timeout(Math.max(10_000, left() - 15_000)) })
        .catch(() => ({ exitCode: -1 }))
      // Brought back two at a time (the worker's temp disk is small).
      const queue = safe.map((part, i) => ({ part, i }))
      const fetchBack = async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const { part, i } = next
          const signal = AbortSignal.timeout(45_000)
          const code = (await sandbox.readFileToBuffer({ path: `/tmp/talk/rc${i}` }, { signal }).catch(() => null))?.toString().trim()
          const why = partReason(code)
          if (why) {
            // What ffmpeg said (no secret reaches it): the cause of a failed part, in the logs.
            const said = code && /^[fb]/.test(code) ? (await sandbox.readFileToBuffer({ path: `/tmp/talk/err${i}` }, { signal }).catch(() => null))?.toString().slice(-400) : undefined
            console.warn('[talk-sandbox] part failed', { key: part.key, code: code ?? null, ffmpeg: said ?? null })
            results.set(part.key, { ok: false, reason: why })
            continue
          }
          const path = join(destDir, `${part.key}.mp4`)
          const got = await sandbox.downloadFile({ path: `/tmp/talk/out${i}.mp4` }, { path }, { signal }).catch(() => null)
          results.set(part.key, got ? { ok: true, path } : { ok: false, reason: 'its converted copy did not come back' })
        }
      }
      await Promise.all([fetchBack(), fetchBack()])
      return results
    },
  }
}
