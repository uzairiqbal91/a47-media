/**
 * ENG-2138 — a brand's empty Instagram scan names the words searched and the window. Both contract
 * layers must carry those fields, or the model never sees them (review of ENG-2138).
 */
import { describe, expect, it } from 'vitest'

import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { projectSafeEffectResult } from '@/lib/agent/durable/safe-effect-result'
import { readScanLines } from '@/components/workspace/today/today-copy'

const empty = {
  status: 'nothing_found',
  platform: 'instagram',
  platform_label: 'Instagram',
  window_hours: 2160,
  window_enforced: true,
  topics: [],
  keywords_searched: ['sourdough loaf', 'sourdough bread'],
  nothing_found_reason: 'No Instagram posts from the last 90 days for "sourdough loaf" or "sourdough bread".',
  subject_scanned: 'Sourdough bakery',
  subject_source: 'workspace_beat',
  beat: 'Sourdough bakery',
  off_beat: false,
  note: 'These are LEADS, not sources.',
}

describe('scan_trending result contract (ENG-2138)', () => {
  it('keeps keywords_searched and nothing_found_reason for the model, across the durable ledger', () => {
    const tool = getAgentToolRegistration('scan_trending')!
    const safe = tool.renderSafeResult({ success: true, data: empty }) as { success: boolean; data: Record<string, unknown> }
    expect(safe.success).toBe(true)
    expect(safe.data.keywords_searched).toEqual(['sourdough loaf', 'sourdough bread'])
    expect(safe.data.nothing_found_reason).toBe(empty.nothing_found_reason)
    expect(safe.data.window_hours).toBe(2160)
    expect(projectSafeEffectResult(safe)).toEqual(safe)
  })
})

describe('the Today card shows the plain reasons (ENG-2138)', () => {
  it('an empty brand scan names the words and the window; a failed scan says why', () => {
    const lines = readScanLines({
      scan_summaries: [
        { platform: 'instagram', platform_label: 'Instagram', status: 'nothing_found', topics_found: 0, note: empty.nothing_found_reason },
        { platform: 'tiktok', platform_label: 'TikTok', status: 'error:scan_failed', note: 'TikTok did not answer the search' },
        { platform: 'x', platform_label: 'X', status: 'error:scan_failed' },
      ],
    })
    expect(lines).toContain('Instagram: read, nothing trending. No Instagram posts from the last 90 days for "sourdough loaf" or "sourdough bread".')
    expect(lines).toContain('TikTok: could not be read (TikTok did not answer the search).')
    expect(lines).toContain('X: could not be read (scan_failed).')
  })
})
