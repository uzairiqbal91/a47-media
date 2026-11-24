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
