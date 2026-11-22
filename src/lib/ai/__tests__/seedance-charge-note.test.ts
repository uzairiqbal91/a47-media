import { describe, expect, it } from 'vitest'
import { seedanceChargeLine, seedanceChargePending, seedanceEditNote, seedanceReadyToast, seedanceSoundNote } from '@/lib/ai/seedance-charge-note'

// ENG-1334: settlement rewrites credit_cost to the final charge; heldUsageCents keeps the hold.
const settled = {
  model: 'seedance-2-5',
  status: 'completed' as const,
  credit_cost: 336,
  usage_reconciliation_status: 'applied' as const,
  options: { heldUsageCents: 1197 } as Record<string, unknown>,
  duration_sec: 5,
}

describe('the Seedance 2.5 charge line', () => {
  it('shows the charge and what came back (staging job: held 1,197¢, settled 336¢)', () => {
    expect(seedanceChargeLine(settled)).toBe('Charged $3.36. $8.61 of your hold was returned.')
  })

  it('shows only the charge when nothing came back or the hold was not stored', () => {
    expect(seedanceChargeLine({ ...settled, usage_reconciliation_status: 'no-adjustment', options: { heldUsageCents: 336 } })).toBe('Charged $3.36.')
    expect(seedanceChargeLine({ ...settled, options: {} })).toBe('Charged $3.36.')
  })

  it('shows nothing before settlement, after a failed settlement, or for other models', () => {
    expect(seedanceChargeLine({ ...settled, usage_reconciliation_status: 'pending' })).toBeNull()
    expect(seedanceChargeLine({ ...settled, usage_reconciliation_status: 'missing-usage' })).toBeNull()
    expect(seedanceChargeLine({ ...settled, usage_reconciliation_status: 'retryable-error' })).toBeNull()
    expect(seedanceChargeLine({ ...settled, model: 'kling-3-0' })).toBeNull()
    expect(seedanceChargeLine({ ...settled, status: 'processing' as 'completed' })).toBeNull()
  })

  it('knows when a finished video is still waiting for its settlement', () => {
    expect(seedanceChargePending({ ...settled, usage_reconciliation_status: 'pending' })).toBe(true)
    expect(seedanceChargePending({ ...settled, usage_reconciliation_status: null })).toBe(true)
    expect(seedanceChargePending(settled)).toBe(false)
    expect(seedanceChargePending({ ...settled, model: 'kling-3-0', usage_reconciliation_status: null })).toBe(false)
  })
})

describe('the Seedance 2.5 ready toast', () => {
  it('a normal video: its length and the charge', () => {
    expect(seedanceReadyToast(settled)).toEqual({
      title: 'Your video is ready (5 s)',
      description: 'Charged $3.36. $8.61 of your hold was returned.',
    })
  })

  it('a video resent as an edit (ENG-1331): the clip-length note, then the charge', () => {
    expect(seedanceReadyToast({ ...settled, duration_sec: 12, options: { heldUsageCents: 1197, seedanceEditRetry: true } })).toEqual({
      title: 'Your video is ready (12 s, same as your clip)',
      description: 'Seedance treated your prompt as an edit, so the video keeps your clip\'s length. Charged $3.36. $8.61 of your hold was returned.',
    })
  })

  it('a resent edit that has not settled yet still gets its note', () => {
    expect(seedanceReadyToast({ ...settled, usage_reconciliation_status: 'pending', options: { seedanceEditRetry: true } })).toEqual({
      title: 'Your video is ready (5 s, same as your clip)',
      description: 'Seedance treated your prompt as an edit, so the video keeps your clip\'s length.',
    })
  })

  it('nothing for an unsettled normal video or another model', () => {
    expect(seedanceReadyToast({ ...settled, usage_reconciliation_status: 'pending' })).toBeNull()
    expect(seedanceReadyToast({ ...settled, model: 'kling-3-0' })).toBeNull()
  })
})

describe('the edit note in the video panel (ENG-1730)', () => {
  it('shows for a video resent as an edit, and only then', () => {
    expect(seedanceEditNote({ seedanceEditRetry: true })).toBe('Seedance treated your prompt as an edit, so the video keeps your clip\'s length.')
    expect(seedanceEditNote({ seedanceEditRetry: 'true' })).toBeNull()
    expect(seedanceEditNote({})).toBeNull()
    expect(seedanceEditNote(null)).toBeNull()
  })

  it('ENG-2247: says a video resent without music was made again without it, at no extra charge', () => {
    expect(seedanceSoundNote({ seedanceCopyrightRetry: true })).toMatch(/made again without music\. No extra charge\./)
    expect(seedanceSoundNote({})).toBeNull()
    const toast = seedanceReadyToast({ ...settled, duration_sec: 15, options: { heldUsageCents: 1197, seedanceCopyrightRetry: true } })
    expect(toast?.description).toContain('made again without music')
  })
})
