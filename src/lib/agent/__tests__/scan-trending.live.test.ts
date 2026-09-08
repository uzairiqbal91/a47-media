/**
 * ENG-482 — LIVE end-to-end check of the shipped `scanTrending` path.
 *
 * Skipped unless RUN_LIVE_SCAN=1, because it spends real OpenRouter credit. It exists because the
 * unit suite proves the parsing rules and proves nothing about whether the provider still returns
 * X posts through this exact request shape — the thing most likely to rot silently.
 */
import { describe, expect, it } from 'vitest'

import { SCAN_PLATFORM_SPECS, scanTrending } from '../scan-trending'

const live = process.env.RUN_LIVE_SCAN === '1' ? describe : describe.skip

live('scanTrending (live)', () => {
  it('returns cited, on-platform topics for a real beat on X', async () => {
    const result = await scanTrending({
      platform: 'x',
      subject: 'UAE banking and fintech regulation',
    })

    console.log(JSON.stringify(result, null, 2))

    expect(result.platform).toBe('x')
    expect(result.window_enforced).toBe(true)
    expect(['found', 'nothing_found']).toContain(result.status)

    for (const topic of result.topics) {
      // The property that matters: nothing is shown without a corroborated post behind it.
      expect(topic.discussion_links.length).toBeGreaterThan(0)
      for (const url of topic.discussion_links) {
        expect(url).toMatch(/^https:\/\/([a-z0-9-]+\.)*(x|twitter)\.com\//)
      }
      expect(topic.topic.length).toBeGreaterThanOrEqual(3)
      expect(topic.topic.length).toBeLessThanOrEqual(200)
    }

    /**
     * NOT asserted here: "the topic contains no year". A live run returned "UAE Central Bank SME
     * banking rules Circular 2/2026", where 2026 is the NAME of the regulation, not a guessed time
     * bound — the thing ENG-335 R2's scar is actually about. The prompt-level prohibition is
     * asserted deterministically in the unit suite; pinning a model's word choice here would fail
     * on correct output.
     */
  }, 120_000)

  /**
   * Reddit is beat-dependent, which is why the subject here is one it is measurably strong on. The
   * same probe against GCC banking returned an honest refusal — that is the tool working, not
   * failing, so this asserts the mechanism rather than a minimum topic count.
   */
  it('reads Reddit threads on a beat Reddit is strong on', async () => {
    const result = await scanTrending({
      platform: 'reddit',
      subject: 'cryptocurrency regulation and stablecoins',
    })

    console.log('reddit →', result.status, JSON.stringify(result.topics.slice(0, 2), null, 2))

    expect(result.platform).toBe('reddit')
    // Reddit cannot bound the window server-side, and the result must admit that.
    expect(result.window_enforced).toBe(false)
    for (const topic of result.topics) {
      expect(topic.discussion_links.length).toBeGreaterThan(0)
      for (const url of topic.discussion_links) {
        expect(url).toMatch(/^https:\/\/([a-z0-9-]+\.)*reddit\.com\//)
      }
    }
  }, 120_000)

  it('refuses an unreadable platform without spending a search', async () => {
    const result = await scanTrending({ platform: 'tiktok', subject: 'UAE personal finance' })

    expect(result.status).toBe('platform_unreadable')
    expect(result.topics).toEqual([])
    expect(result.unreadable_reason).toBe(SCAN_PLATFORM_SPECS.tiktok.unreadable)
  })

  it('reports nothing found for a beat nobody is discussing', async () => {
    const result = await scanTrending({
      platform: 'x',
      subject: 'Liechtenstein municipal drainage tariff reform in Balzers',
    })

    console.log('obscure beat →', result.status, result.topics.length)
    expect(result.status).toBe('nothing_found')
    expect(result.topics).toEqual([])
  }, 120_000)
})
