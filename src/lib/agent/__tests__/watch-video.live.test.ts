/**
 * watch_video — LIVE smoke (gated). Exercises the REAL vendor path: validateYouTubeUrl →
 * analyzeYouTubeVideo → callOpenRouterVideo (google-ai-studio pin) → splitAnalysis, against a
 * real public YouTube video. INERT in normal runs and CI (runs only when LIVE_SMOKE=1 AND an
 * OPENROUTER_API_KEY is present) so it never spends money or hits the network unbidden.
 *
 * Run:  LIVE_SMOKE=1 OPENROUTER_API_KEY=… npx vitest run src/lib/agent/__tests__/watch-video.live.test.ts
 */
import { describe, it, expect } from 'vitest'
import { analyzeYouTubeVideo, validateYouTubeUrl } from '@/lib/agent/watch-video'

const LIVE = process.env.LIVE_SMOKE === '1' && Boolean(process.env.OPENROUTER_API_KEY)

// "Me at the zoo" — the first YouTube video, ~19s, public, has speech. U1 proved it ingests
// through AI Studio; here we prove the PROMPT yields a transcript + a structured breakdown.
const YT_URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'

describe('watch_video LIVE smoke (LIVE_SMOKE=1)', () => {
  it.runIf(LIVE)(
    'watches a real YouTube video and returns a transcript + structural breakdown',
    async () => {
      const check = validateYouTubeUrl(YT_URL)
      expect(check.ok).toBe(true)
      if (!check.ok) return

      const analysis = await analyzeYouTubeVideo(check.url)

      // eslint-disable-next-line no-console
      console.log(
        `\n========== TRANSCRIPT ==========\n${analysis.transcript}\n` +
          `\n========== BREAKDOWN ==========\n${analysis.breakdown}\n` +
          `\n(raw length: ${analysis.raw.length} chars)\n`,
      )

      // The model returned the two-section contract, not an empty/refusal blob.
      expect(analysis.raw).toMatch(/BREAKDOWN/i)
      expect(analysis.breakdown).toMatch(/Hook/i)
      expect(analysis.breakdown.length).toBeGreaterThan(50)
      // A 19s clip with speech should yield some transcript text.
      expect(analysis.transcript.length).toBeGreaterThan(10)
    },
    240_000,
  )
})
