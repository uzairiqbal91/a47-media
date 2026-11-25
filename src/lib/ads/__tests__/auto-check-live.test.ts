/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest'

import { readAutoCheckClip } from '@/lib/ads/auto-check-live'

function client(row: Record<string, unknown> | null, error: { message: string } | null = null) {
  return {
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: row, error }),
      }
      return chain
    },
  } as never
}

const stored = { status: 'completed', reupload_status: 'completed', storage_path: 'p/clip.mp4' }

describe('readAutoCheckClip: the check runs only on the final clip (after captions)', () => {
  it('waits while the file is not stored yet', async () => {
    expect(await readAutoCheckClip(client({ ...stored, reupload_status: 'pending' }), 'id')).toEqual({ state: 'waiting' })
    expect(await readAutoCheckClip(client({ ...stored, storage_path: null }), 'id')).toEqual({ state: 'waiting' })
  })

  it('waits while captions are still being burned', async () => {
    const options = { adCaptions: { status: 'burning', beats: [{ role: 'hook', startSec: 0, endSec: 2, text: 'Hi' }] } }
    expect(await readAutoCheckClip(client({ ...stored, options }), 'id')).toEqual({ state: 'waiting' })
  })

  it('is ready once captions are burned, or failed and left off', async () => {
    const beats = [{ role: 'hook', startSec: 0, endSec: 2, text: 'Hi' }]
    expect(await readAutoCheckClip(client({ ...stored, options: { adCaptions: { status: 'ready', beats } } }), 'id')).toEqual({ state: 'ready' })
    // ENG-2267: still checked (the person gets the result), and the loop is told the burn failed.
    expect(await readAutoCheckClip(client({ ...stored, options: { adCaptions: { status: 'failed', beats } } }), 'id')).toEqual({ state: 'ready', captionsFailed: true })
    expect(await readAutoCheckClip(client({ ...stored, options: { adCaptions: { status: 'ready', beats, reburns: 1, reburnFailure: 'x' } } }), 'id'))
      .toEqual({ state: 'ready', captionsFailed: true, captionReburns: 1 })
    expect(await readAutoCheckClip(client({ ...stored, options: {} }), 'id')).toEqual({ state: 'ready' })
  })

  it('reports a failed video, and waits (never fails) when the row cannot be read', async () => {
    expect(await readAutoCheckClip(client({ ...stored, status: 'failed' }), 'id')).toEqual({ state: 'failed' })
    expect(await readAutoCheckClip(client(null, { message: 'network' }), 'id')).toEqual({ state: 'waiting' })
  })
})

describe('saveRemakeCaptions (ENG-2349): a remake of a plan ad burns the same plan again', () => {
  const OWNER = '22222222-2222-4222-8222-222222222222'
  const PLAN = '55555555-5555-4555-8555-555555555555'
  const planBody = {
    brief: { product: 'Lumen Dew', offer: '20% off this week' },
    plan: {
      medium: 'video',
      prompt: 'p',
      beats: [
        { startSec: 0, endSec: 3, job: 'hook', onScreen: 'Glow in 3 seconds', line: 'Glow in three seconds.' },
        { startSec: 12, endSec: 15, job: 'cta', onScreen: 'Shop now' },
      ],
      captionStyle: 'headline',
      hookCaptionStyle: 'headline',
      captionAnchor: 'lower',
    },
    prompts: { plan: 'p', enhanced: null },
  }

  function remakeClient(original: Record<string, unknown> | null) {
    const writes: Record<string, unknown>[] = []
    const rows: Record<string, Record<string, unknown> | null> = {
      'ai_video_generations:orig': original,
      'ai_video_generations:remake': { id: 'remake', publisher_id: OWNER, options: {} },
      [`ad_plans:${PLAN}`]: { id: PLAN, client_workspace_id: 'ws', plan: planBody },
    }
    const client = {
      from: (table: string) => {
        let id = ''
        const chain = {
          select: () => chain,
          eq: (column: string, value: string) => {
            if (column === 'id') id = value
            return chain
          },
          maybeSingle: async () => ({ data: rows[`${table}:${id}`] ?? null, error: null }),
          update: (patch: Record<string, unknown>) => {
            writes.push(patch)
            const done = { eq: () => done, then: (resolve: (value: { error: null }) => void) => resolve({ error: null }) }
            return done
          },
        }
        return chain
      },
    } as never
    return { client, writes }
  }

  it('reads the original ad\'s plan and saves its captions, end card, spoken lines and plan id', async () => {
    const { saveRemakeCaptions } = await import('@/lib/ads/auto-check-live')
    const { client, writes } = remakeClient({ id: 'orig', options: { adPlanId: PLAN } })
    await saveRemakeCaptions(client, OWNER, 'remake', [{ role: 'hook', startSec: 0, endSec: 2, text: 'stored' }], 'orig')
    expect(writes).toHaveLength(1)
    const options = writes[0].options as Record<string, unknown>
    expect(options.adPlanId).toBe(PLAN)
    const record = JSON.stringify(options)
    expect(record).toContain('Glow in 3 seconds')
    expect(record).toContain('Lumen Dew')
    expect(record).toContain('Glow in three seconds.')
    expect(record).not.toContain('stored')
  })

  it('an ad with no plan (make_ad) keeps the stored beats, as before', async () => {
    const { saveRemakeCaptions } = await import('@/lib/ads/auto-check-live')
    const { client, writes } = remakeClient({ id: 'orig', options: {} })
    await saveRemakeCaptions(client, OWNER, 'remake', [{ role: 'hook', startSec: 0, endSec: 2, text: 'stored' }], 'orig')
    expect(JSON.stringify(writes[0].options)).toContain('stored')
    expect((writes[0].options as Record<string, unknown>).adPlanId).toBeUndefined()
  })
})
