// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import type { ReelTemplateRead } from '../reel-template-read-contract'
import { learnReelKitFromLink } from '../video-kit-learn-links'
import { staleLearningError } from '../video-kit-store'

const t = (role: string, box: { x: number; y: number; w: number; h: number }, extra: Record<string, unknown> = {}) => ({ role, box, align: 'left', case: 'as_written', weight: 'bold', font: 'serif', colour: '#ffffff', seen: '', measured: true, ...extra })

/** A47 News's two-part reel (production, 9 Nov): a photo with the logo and headline on top, the clip under it. */
const TWO_PART: ReelTemplateRead = {
  version: 1,
  durationSeconds: 30,
  shots: [{ start: 0, end: 30, screen: 's1' }],
  screens: [
    {
      id: 's1', kind: 'video', summary: 'Photo with headline on top, clip below', background: { kind: 'footage', colour: null },
      media: [
        { role: 'photo', box: { x: 0, y: 0, w: 1, h: 0.57 }, fit: 'fill', followsSubject: false, treatment: 'colour' },
        { role: 'video', box: { x: 0, y: 0.57, w: 1, h: 0.43 }, fit: 'fill', followsSubject: true, treatment: 'colour' },
      ],
      text: [t('logo', { x: 0.09, y: 0.15, w: 0.13, h: 0.05 }), t('headline', { x: 0.09, y: 0.46, w: 0.66, h: 0.1 }, { seen: 'Messi Goal Secures 2-1 Comeback' })],
      shots: [0],
    },
  ],
  order: 'One screen.',
  subtitles: null,
  pace: { averageShotSeconds: 3, titleSeconds: 0, endCardSeconds: 0, opening: [], cutsOn: 'sentence' },
  wideFit: { fit: 'crop_centre', note: null },
  leftOut: [],
} as unknown as ReelTemplateRead

type Row = Record<string, unknown>
/** A brand_reel_styles row behind the calls the learner makes: a guarded update, and a read or update-then-select. */
function fake(row: Row, ledger: Row[] = [], opts: { selectError?: boolean } = {}) {
  return {
    from: (table: string) => {
      if (table === 'workspace_cost_ledger') return { insert: async (r: Row) => { ledger.push(r); return { error: null } } }
      let patch: Row | null = null
      let updating = false
      let matches = true
      const apply = () => { if (updating && patch && matches) Object.assign(row, patch) }
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: (p: Row) => { patch = p; updating = true; return chain },
        eq: (c: string, v: unknown) => { if (row[c] !== v) matches = false; return chain },
        maybeSingle: async () => {
          if (!updating) return opts.selectError ? { data: null, error: { message: 'connection reset' } } : { data: matches ? row : null, error: null }
          const hit = matches
          apply()
          return { data: hit ? { id: row.id } : null, error: null }
        },
        then: (resolve: (v: unknown) => unknown) => { apply(); return resolve({ error: null }) },
      }
      return chain
    },
  }
}
const job = { styleId: 's1', workspaceId: 'ws', actorUserId: 'u1' }
const learning = (extra: Row = {}): Row => ({ id: 's1', client_workspace_id: 'ws', format: 'reel', status: 'learning', examples: [{ url: 'https://www.instagram.com/reel/A/' }], ...extra })

describe('ENG-2018 — a reel look copied from ONE example reel, read across the whole video', () => {
  it('copies a two-part reel: the clip where the example plays it, the story photo where its photo sits', async () => {
    const row = learning()
    const read = vi.fn(async (_url: string) => ({ ok: true as const, read: TWO_PART }))
    expect(await learnReelKitFromLink(fake(row) as never, job, { read: read as never })).toBe('ready')
    expect(read).toHaveBeenCalledTimes(1)
    expect(read.mock.calls[0][0]).toBe('https://www.instagram.com/reel/A/')
    const media = (row.kit as { pages: { reel: { media: { box: { y: number; height: number } } } } }).pages.reel.media.box
    expect(media.y).toBeCloseTo(0.57, 2)
    expect(media.y + media.height).toBeCloseTo(1, 2)
    // ...and the story photo goes where the example's photo sits, never a plain block (staging, 10 Nov).
    const still = (row.kit as { pages: { reel: { still?: { box: { y: number; height: number } } } } }).pages.reel.still
    expect(still?.box).toMatchObject({ y: 0, height: 0.57 })
    expect(row).toMatchObject({ status: 'ready', error: null, examples: [{ url: 'https://www.instagram.com/reel/A/' }] })
    expect(String(row.description)).toMatch(/Main video screen/)
  })

  it('records the reads in the cost ledger as learning, never as a charge', async () => {
    const ledger: Row[] = []
    const row = learning()
    await learnReelKitFromLink(fake(row, ledger) as never, job, {
      read: (async (_url: string, _sink: unknown, _deps: unknown, onCompletion?: (c: unknown) => Promise<void>) => {
        await onCompletion?.({ content: '{}', costUsd: 0.01, requestId: 'gen-1' })
        return { ok: true as const, read: TWO_PART }
      }) as never,
    })
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({ client_workspace_id: 'ws', operation: 'video_style_learn', cost_usd: 0.01 })
  })

  it('names why the reel could not be read', async () => {
    const row = learning()
    expect(await learnReelKitFromLink(fake(row) as never, job, { read: (async () => ({ ok: false, error: 'could not be downloaded (private or removed)' })) as never })).toBe('failed')
    expect(row.error).toBe('This reel could not be downloaded (private or removed). Try another one.')
    expect(row.examples).toEqual([{ url: 'https://www.instagram.com/reel/A/', error: 'This reel could not be downloaded (private or removed).' }])
  })

  it('says to try again when the reader is busy, never that the reel is bad', async () => {
    const row = learning()
    expect(await learnReelKitFromLink(fake(row) as never, job, { read: (async () => ({ ok: false, error: 'could not be read just now', busy: true })) as never })).toBe('failed')
    expect(row.error).toMatch(/Try again in a minute/)
  })

  it('fails plainly when the reader throws', async () => {
    const row = learning()
    expect(await learnReelKitFromLink(fake(row) as never, job, { read: (async () => { throw new Error('ffmpeg died') }) as never })).toBe('failed')
    expect(row.error).toBe('This reel could not be read. Try another one.')
  })

  it('leaves a row alone that is not a reel still learning', async () => {
    const read = vi.fn()
    const done = learning({ status: 'ready' })
    expect(await learnReelKitFromLink(fake(done) as never, job, { read: read as never })).toBe('failed')
    const carousel = learning({ format: 'carousel' })
    expect(await learnReelKitFromLink(fake(carousel) as never, job, { read: read as never })).toBe('failed')
    expect(read).not.toHaveBeenCalled()
    expect(done.status).toBe('ready')
    expect(carousel.status).toBe('learning')
  })

  it('is not ready when the style was removed or given up on while the reel was read', async () => {
    const row = learning()
    const read = async () => {
      row.status = 'failed'
      return { ok: true as const, read: TWO_PART }
    }
    expect(await learnReelKitFromLink(fake(row) as never, job, { read: read as never })).toBe('failed')
    expect(row.kit).toBeUndefined()
  })

  it('never reads a style of another brand', async () => {
    const read = vi.fn()
    const other = learning({ client_workspace_id: 'other' })
    expect(await learnReelKitFromLink(fake(other) as never, job, { read: read as never })).toBe('failed')
    expect(read).not.toHaveBeenCalled()
  })

  it('throws on a database blip so the job marks it failed, never blaming the reel', async () => {
    await expect(learnReelKitFromLink(fake(learning(), [], { selectError: true }) as never, job, { read: vi.fn() as never })).rejects.toThrow(/could not be loaded/)
  })
})

describe('ENG-2018 — how long a style may stay "Learning…"', () => {
  const now = Date.parse('2026-11-10T10:00:00Z')
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString()
  it('gives a reel read 20 minutes, never cutting a slow read off at 6', () => {
    expect(staleLearningError({ status: 'learning', format: 'reel', created_at: at(15) }, now)).toBeNull()
    expect(staleLearningError({ status: 'learning', format: 'reel', created_at: at(21) }, now)).toBe('Reading the reel took too long. Try again.')
  })
  it('keeps 6 minutes for carousel posts, and leaves finished styles alone', () => {
    expect(staleLearningError({ status: 'learning', format: 'carousel', created_at: at(7) }, now)).toMatch(/fewer examples/)
    expect(staleLearningError({ status: 'learning', format: 'carousel', created_at: at(30), updated_at: at(1) }, now)).toBeNull()
    expect(staleLearningError({ status: 'ready', format: 'reel', created_at: at(60) }, now)).toBeNull()
  })
})
