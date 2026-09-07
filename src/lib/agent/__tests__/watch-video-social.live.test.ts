// @vitest-environment node
/**
 * ENG-83 — LIVE smoke (gated): a real TikTok and a real Instagram reel, acquired through Apify and
 * watched by Gemini through OpenRouter on the Vertex pin. INERT unless LIVE_SMOKE=1 AND both
 * OPENROUTER_API_KEY and an Apify token are present. Costs a few cents.
 *
 * Run:  LIVE_SMOKE=1 OPENROUTER_API_KEY=… APIFY_TOKEN=… npx vitest run src/lib/agent/__tests__/watch-video-social.live.test.ts
 */
import { describe, it, expect } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { acquireSocialVideo, classifyWatchUrl } from '@/lib/ingest/social-post-media'
import { analyzeVideoBytes, decideVideoTransport, MAX_SOURCE_VIDEO_BYTES } from '@/lib/agent/watch-video'
import { prepareVideoForAnalysis } from '@/lib/agent/prepare-video'

const LIVE =
  process.env.LIVE_SMOKE === '1' &&
  Boolean(process.env.OPENROUTER_API_KEY) &&
  Boolean(process.env.APIFY_TOKEN || process.env.APIFY_API_KEY)

// Public posts on platform-owned accounts, chosen so the smoke does not depend on a client's content.
const TIKTOK = process.env.SMOKE_TIKTOK_URL || 'https://www.tiktok.com/@tiktok/video/7680721699171601694'
const REEL = process.env.SMOKE_REEL_URL || 'https://www.instagram.com/p/DVBOpRPgc9Q/'

async function watch(url: string) {
  const target = classifyWatchUrl(url)
  expect(target.ok).toBe(true)
  if (!target.ok) throw new Error(target.message)
  const dir = await mkdtemp(join(tmpdir(), 'a47-watch-social-live-'))
  try {
    const acquired = await acquireSocialVideo(target, { destDir: dir, maxBytes: MAX_SOURCE_VIDEO_BYTES })
    // The reason first, so a failed live run says WHY rather than "expected false to be true".
    if (!acquired.ok) throw new Error(`acquisition failed (${acquired.code}): ${acquired.reason}`)
    const transport = decideVideoTransport(acquired.bytes, acquired.durationSeconds ?? null)
    expect(transport.kind).not.toBe('refuse')
    const bytes = transport.kind === 'shrink' ? (await prepareVideoForAnalysis(acquired.path)).bytes : await readFile(acquired.path)
    // SMOKE_NO_SEED=1 drops the platform captions, to tell a slow model call apart from a slow seed.
    const seedTranscript = process.env.SMOKE_NO_SEED === '1' ? undefined : acquired.seedTranscript
    const started = Date.now()
    const analysis = await analyzeVideoBytes({ bytes, seedTranscript })
    // eslint-disable-next-line no-console
    console.log(`[model call ${Date.now() - started} ms · seed ${seedTranscript ? seedTranscript.length : 0} chars]`)
    // eslint-disable-next-line no-console
    console.log(`\n[${acquired.platform} · ${acquired.authorHandle} · ${acquired.bytes} bytes · ${transport.kind} · ${analysis.model}]\n${analysis.raw.slice(0, 700)}\n`)
    return { acquired, analysis }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe('watch_video social LIVE smoke (LIVE_SMOKE=1)', () => {
  it.runIf(LIVE)('TikTok: acquired through Apify, captions seeded, watched on Vertex', async () => {
    const { acquired, analysis } = await watch(TIKTOK)
    expect(acquired.platform).toBe('tiktok')
    expect(acquired.authorHandle).toBe('@tiktok')
    expect(analysis.raw).toMatch(/BREAKDOWN/i)
    expect(analysis.breakdown).toMatch(/Hook/i)
    expect(analysis.transcript.length).toBeGreaterThan(20)
  }, 300_000)

  it.runIf(LIVE)('Instagram reel: acquired through the reel actor, watched on Vertex', async () => {
    const { acquired, analysis } = await watch(REEL)
    expect(acquired.platform).toBe('instagram')
    expect(acquired.authorHandle).toMatch(/^@/)
    expect(analysis.raw).toMatch(/BREAKDOWN/i)
    expect(analysis.breakdown.length).toBeGreaterThan(50)
  }, 300_000)
})
