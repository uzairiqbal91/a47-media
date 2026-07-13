import { describe, expect, it } from 'vitest'
import { resolvePaperStatus, type PaperClipRow } from '@/lib/reel/paper-status'
import type { PaperCutSheet, PaperCut } from '@/lib/ai/reel/paper-cutsheet'

function cut(over: Partial<PaperCut> = {}): PaperCut {
  return {
    id: `cut-${Math.round(over.startS ?? 0)}`,
    startS: 0,
    endS: 3,
    voText: 'vo',
    tier: 'seedance',
    style: 'A',
    onScreenText: null,
    stillUrl: 'https://sb/still.png',
    ...over,
  } as PaperCut
}

function sheet(cuts: PaperCut[]): PaperCutSheet {
  return { cuts } as PaperCutSheet
}

function clipRow(id: string, over: Partial<PaperClipRow> = {}): PaperClipRow {
  return { id, status: 'completed', reupload_status: 'completed', video_url: `https://sb/${id}.mp4`, ...over }
}

describe('resolvePaperStatus', () => {
  it('pre-approve: a seedance cut with no clip is pending, never ready', () => {
    const r = resolvePaperStatus({
      cutSheet: sheet([cut({ id: 'c1', clipGenerationId: null })]),
      clipRows: [],
      reelStatus: 'awaiting_review',
    })
    expect(r.clips).toEqual([{ cutId: 'c1', state: 'pending', url: null }])
    expect(r.readyToResolve).toBe(false)
  })

  it('post-approve: all seedance clips ready → readyToResolve', () => {
    const r = resolvePaperStatus({
      cutSheet: sheet([cut({ id: 'c1', clipGenerationId: 'g1' }), cut({ id: 'c2', clipGenerationId: 'g2' })]),
      clipRows: [clipRow('g1'), clipRow('g2')],
      reelStatus: 'generating_assets',
    })
    expect(r.clips.map((c) => c.state)).toEqual(['ready', 'ready'])
    expect(r.readyToResolve).toBe(true)
  })

  it('post-approve: a clip still processing blocks ready', () => {
    const r = resolvePaperStatus({
      cutSheet: sheet([cut({ id: 'c1', clipGenerationId: 'g1' }), cut({ id: 'c2', clipGenerationId: 'g2' })]),
      clipRows: [clipRow('g1'), clipRow('g2', { status: 'processing', reupload_status: null, video_url: null })],
      reelStatus: 'generating_assets',
    })
    expect(r.clips.map((c) => c.state)).toEqual(['ready', 'pending'])
    expect(r.readyToResolve).toBe(false)
  })

  it('post-approve: a null clipGenerationId (still/submit failed) is TERMINAL, does not deadlock ready', () => {
    const r = resolvePaperStatus({
      cutSheet: sheet([cut({ id: 'c1', clipGenerationId: 'g1' }), cut({ id: 'c2', clipGenerationId: null })]),
      clipRows: [clipRow('g1')],
      reelStatus: 'generating_assets',
    })
    expect(r.clips.map((c) => c.state)).toEqual(['ready', 'failed'])
    expect(r.readyToResolve).toBe(true) // the failed cut falls back to its still — never blocks ready
  })

  it('post-approve: a failed clip row is terminal, still resolves ready (handover drops it)', () => {
    const r = resolvePaperStatus({
      cutSheet: sheet([cut({ id: 'c1', clipGenerationId: 'g1' })]),
      clipRows: [clipRow('g1', { status: 'failed', reupload_status: null, video_url: null })],
      reelStatus: 'generating_assets',
    })
    expect(r.clips).toEqual([{ cutId: 'c1', state: 'failed', url: null }])
    expect(r.readyToResolve).toBe(true)
  })

  it('post-approve with no seedance cuts (all text/static) resolves ready', () => {
    const r = resolvePaperStatus({
      cutSheet: sheet([cut({ id: 'c1', tier: 'text', clipGenerationId: null })]),
      clipRows: [],
      reelStatus: 'generating_assets',
    })
    expect(r.clips).toEqual([]) // no seedance cuts to track
    expect(r.readyToResolve).toBe(true)
  })
})
