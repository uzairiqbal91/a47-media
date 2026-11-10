import { describe, expect, it } from 'vitest'
import { AD_CHECK_IDS as REVIEW_CHECK_IDS } from '../ad-review'
import { AD_CHECK_IDS, fmtUsd, groupTestVideos, parseAiCheck, parseReviewForm, type AdTestVideo } from '../ad-review-view'

const VIDEO_ID = '0f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a'

const video = (over: Partial<AdTestVideo>): AdTestVideo => ({
  id: VIDEO_ID,
  workspaceId: 'ws-1',
  workspaceName: 'Test brand: coffee',
  category: 'coffee',
  template: 'Reveal',
  hook: 'The bag opens on a cold brew pour',
  sourceAdId: null,
  sourceAdvertiser: null,
  aiCheck: null,
  costUsd: null,
  createdAt: '2026-11-05T10:00:00Z',
  videoPath: null,
  durationSec: null,
  videoGenerationId: null,
  plan: null,
  ...over,
})

const form = (fields: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}

describe('ad review view (ENG-1891)', () => {
  it('keeps its six check ids equal to the ENG-1832 check', () => {
    expect([...AD_CHECK_IDS]).toEqual([...REVIEW_CHECK_IDS])
  })

  it('shows the 9 planned slots as "Not made yet" when no video exists', () => {
    const groups = groupTestVideos([], new Map())
    expect(groups.map((g) => g.label)).toEqual(['Skincare', 'Coffee', 'Sneakers'])
    expect(groups.flatMap((g) => g.slots)).toHaveLength(9)
    expect(groups.flatMap((g) => g.slots).every((s) => s.kind === 'empty')).toBe(true)
  })

  it('puts each video under its brand, oldest first, and pads the rest', () => {
    const later = video({ id: 'b', createdAt: '2026-11-05T12:00:00Z' })
    const earlier = video({ id: 'a', createdAt: '2026-11-05T09:00:00Z' })
    const review = { id: 'r', verdict: 'keep' as const, stopScrolling: true, comment: '', reviewerName: null, createdAt: '' }
    const coffee = groupTestVideos([later, earlier], new Map([['a', review]]))[1]
    expect(coffee.slots.map((s) => (s.kind === 'video' ? s.video.id : `empty-${s.n}`))).toEqual(['a', 'b', 'empty-3'])
    expect(coffee.slots[0]).toMatchObject({ latest: { verdict: 'keep' } })
    expect(coffee.slots[1]).toMatchObject({ latest: null })
  })

  it('reads the stored AI check, and counts a missing check as failed', () => {
    const pass = { pass: true, reason: 'ok' }
    const all = Object.fromEntries(AD_CHECK_IDS.map((id) => [id, pass]))
    expect(parseAiCheck({ checks: all, overall: 'pass', reason: 'All six checks passed.' })).toMatchObject({ overall: 'pass', passed: 6 })
    const missing = parseAiCheck({ checks: { ...all, captions: undefined }, overall: 'pass' })
    expect(missing).toMatchObject({ overall: 'fail', passed: 5 })
    expect(missing!.checks.find((c) => c.id === 'captions')).toMatchObject({ pass: false, reason: 'Not checked.' })
    expect(parseAiCheck(null)).toBeNull()
    expect(parseAiCheck({ overall: 'pass' })).toBeNull()
  })

  it('accepts only a valid verdict and a yes / no answer', () => {
    expect(parseReviewForm(form({ videoId: VIDEO_ID, verdict: 'fix', stopScrolling: 'no', comment: '  Slow start  ' }))).toEqual({
      ok: true,
      value: { videoId: VIDEO_ID, verdict: 'fix', stopScrolling: false, comment: 'Slow start' },
    })
    expect(parseReviewForm(form({ videoId: VIDEO_ID, verdict: 'maybe', stopScrolling: 'yes' }))).toEqual({ ok: false, error: 'Pick Keep, Fix or Drop.' })
    expect(parseReviewForm(form({ videoId: VIDEO_ID, verdict: 'keep' }))).toMatchObject({ ok: false })
    expect(parseReviewForm(form({ videoId: 'nope', verdict: 'keep', stopScrolling: 'yes' }))).toMatchObject({ ok: false })
    expect(parseReviewForm(form({ videoId: VIDEO_ID, verdict: 'keep', stopScrolling: 'yes', comment: 'x'.repeat(4001) }))).toMatchObject({ ok: false })
  })

  it('formats an unknown cost as Unknown, never $0', () => {
    expect(fmtUsd(null)).toBe('Unknown')
    expect(fmtUsd(0.4213)).toBe('$0.421')
    expect(fmtUsd(2.5)).toBe('$2.50')
  })
})
