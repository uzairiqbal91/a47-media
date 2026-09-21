/**
 * ENG-789 — a tool-result string over its budget reaches the model WITH THE CUT NAMED.
 *
 * Before this, every string was `slice`d to 8,000 characters in silence and the durable ledger
 * threw above the same ceiling; a `watch_video` transcript over ~10 minutes of speech was always
 * cut at word 1,300 and the model narrated the ending from memory. Properties pinned: the marker is
 * appended inside the budget (so the strict twin and the durable projection both accept the value);
 * a string inside the budget is untouched; a label-sized budget keeps the bare slice; and the whole
 * result still crosses `projectSafeEffectResult` without throwing.
 */
import { describe, expect, it } from 'vitest'

import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { clipMarker, clipString } from '@/lib/agent/tool-output-contracts'
import { projectSafeEffectResult } from '@/lib/agent/durable/safe-effect-result'

const LONG_TEXT = 'word '.repeat(1_800) // 9,000 characters

function readSocialPost(text: string) {
  return {
    success: true,
    data: {
      platform: 'x', url: 'https://x.com/NASA/status/1', text, author: 'NASA', author_handle: 'NASA',
      posted_at: '2026-09-20T12:00:00.000Z', outbound_links: [], note: 'n',
    },
  }
}

describe('ENG-789 — a clipped tool-result string names its cut', () => {
  it('a 9,000-character field reaches the model at 8,000 characters ending in the marker', () => {
    const tool = getAgentToolRegistration('read_social_post')!
    const safe = tool.renderSafeResult(readSocialPost(LONG_TEXT)) as { success: boolean; data: { text: string } }
    expect(safe.success).toBe(true)
    expect(safe.data.text.length).toBe(8_000)
    expect(safe.data.text.endsWith(clipMarker(8_000))).toBe(true)
    expect(safe.data.text).toContain('[cut at 8,000 characters]')
    // The durable ledger's own ceiling is the same 8,000 — the marked value crosses it unchanged.
    expect(projectSafeEffectResult(safe)).toEqual(safe)
  })

  it('a field inside its budget is untouched', () => {
    const tool = getAgentToolRegistration('read_social_post')!
    const text = 'x'.repeat(8_000)
    const safe = tool.renderSafeResult(readSocialPost(text)) as { data: { text: string } }
    expect(safe.data.text).toBe(text)
  })

  it('clipString: the marker fits inside the budget, and a label-sized budget keeps the bare slice', () => {
    const clipped = clipString('a'.repeat(9_000), 8_000)
    expect(clipped.length).toBe(8_000)
    expect(clipped.endsWith(clipMarker(8_000))).toBe(true)
    expect(clipString('a'.repeat(50), 40)).toBe('a'.repeat(40))
    expect(clipString('short', 8_000)).toBe('short')
  })
})
