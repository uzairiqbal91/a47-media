/**
 * watch_video — LIVE smoke (gated). Exercises the REAL vendor path against Gemini through
 * OpenRouter. INERT in normal runs and CI (runs only when LIVE_SMOKE=1 AND an OPENROUTER_API_KEY
 * is present) so it never spends money or hits the network unbidden.
 *
 * Three legs (ENG-565):
 *   1. YouTube URL → analyzeYouTubeVideo (google-ai-studio pin) — "Me at the zoo", ~19 s.
 *   2. Video BYTES → analyzeVideoBytes (google-vertex pin) — a clip this test renders with
 *      ffmpeg-static, with burned-in text and a running clock, so a correct answer proves ingestion
 *      (a tiny test pattern is silently dropped by Gemini — the U1 lesson).
 *   3. prepareVideoForAnalysis on that clip — the shrink path end to end — then watched again.
 *
 * Set RECORD_FIXTURES=1 to write the raw 3.8-flash replies under __tests__/fixtures/ so the
 * sentinel-split unit test runs against real model output.
 *
 * Run:  LIVE_SMOKE=1 OPENROUTER_API_KEY=… npx vitest run src/lib/agent/__tests__/watch-video.live.test.ts
 */
import { describe, it, expect } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { analyzeVideoBytes, analyzeYouTubeVideo, validateYouTubeUrl } from '@/lib/agent/watch-video'
import { prepareVideoForAnalysis } from '@/lib/agent/prepare-video'
import { ffmpegBinaryPath } from '@/lib/clip-reel/compose-seventy-thirty'

const LIVE = process.env.LIVE_SMOKE === '1' && Boolean(process.env.OPENROUTER_API_KEY)
const RECORD = process.env.RECORD_FIXTURES === '1'
const FIXTURE_DIR = join(__dirname, 'fixtures')
const execFileAsync = promisify(execFile)

// "Me at the zoo" — the first YouTube video, ~19s, public, has speech.
const YT_URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'

async function renderProbeClip(dir: string, seconds: number, label: string): Promise<string> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg-static binary missing')
  const out = join(dir, `${label}.mp4`)
  await execFileAsync(binary, [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=24:duration=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-vf', `drawtext=text='A47 PROBE ${label}':fontsize=64:fontcolor=white:box=1:boxcolor=black@0.6:x=(w-text_w)/2:y=80,drawtext=text='%{pts\\:hms}':fontsize=56:fontcolor=yellow:box=1:boxcolor=black@0.6:x=(w-text_w)/2:y=h-160`,
    '-c:v', 'libx264', '-b:v', '4000k', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out,
  ], { timeout: 120_000 })
  return out
}

async function record(name: string, raw: string) {
  if (!RECORD) return
  await writeFile(join(FIXTURE_DIR, name), raw, 'utf8')
}

describe('watch_video LIVE smoke (LIVE_SMOKE=1)', () => {
  it.runIf(LIVE)(
    'leg 1 — watches a real YouTube video and returns a transcript + structural breakdown',
    async () => {
      const check = validateYouTubeUrl(YT_URL)
      expect(check.ok).toBe(true)
      if (!check.ok) return

      const analysis = await analyzeYouTubeVideo(check.url)
      await record('watch-video-3.8-flash-youtube-me-at-the-zoo.txt', analysis.raw)

      // eslint-disable-next-line no-console
      console.log(`\n[leg 1 · ${analysis.model}]\n${analysis.raw.slice(0, 600)}\n`)

      expect(analysis.raw).toMatch(/BREAKDOWN/i)
      expect(analysis.breakdown).toMatch(/Hook/i)
      expect(analysis.breakdown.length).toBeGreaterThan(50)
      expect(analysis.transcript.length).toBeGreaterThan(10)
    },
    240_000,
  )

  it.runIf(LIVE)(
    'legs 2 + 3 — watches video BYTES through the Vertex pin, then the shrunk copy',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'a47-watch-live-'))
      try {
        const clipPath = await renderProbeClip(dir, 8, 'S')
        const bytes = await readFile(clipPath)
        expect(bytes.length).toBeGreaterThan(100_000)

        const direct = await analyzeVideoBytes({ bytes })
        await record('watch-video-3.8-flash-bytes-probe-clip.txt', direct.raw)
        // eslint-disable-next-line no-console
        console.log(`\n[leg 2 · ${direct.model} · ${bytes.length} bytes]\n${direct.raw.slice(0, 600)}\n`)
        // The burned-in title is the ingestion proof: a dropped video cannot produce it.
        expect(direct.breakdown).toMatch(/A47 PROBE/i)
        expect(direct.raw).toMatch(/BREAKDOWN/i)

        const prepared = await prepareVideoForAnalysis(clipPath)
        expect(prepared.bytes.length).toBeGreaterThan(10_000)
        expect(prepared.bytes.length).toBeLessThan(bytes.length)
        expect(prepared.durationSeconds).toBeGreaterThan(6)

        const shrunk = await analyzeVideoBytes({ bytes: prepared.bytes })
        // eslint-disable-next-line no-console
        console.log(`\n[leg 3 · ${shrunk.model} · ${prepared.bytes.length} bytes after shrink]\n${shrunk.breakdown.slice(0, 400)}\n`)
        expect(shrunk.breakdown).toMatch(/A47 PROBE/i)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
    400_000,
  )
})
