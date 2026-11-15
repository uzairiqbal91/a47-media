/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest'
import { pictureRequestKey } from '@/lib/mcp/picture-request-key'
import {
  autoContinues,
  costLine,
  estimateArgs,
  generateArgs,
  quoteCents,
  readOpening,
  retryCents,
  PICK_CONTEXT,
} from '@/lib/mcp/gallery/upload/picker-plan'
import {
  referenceListText,
  referenceRowsFrom,
  referenceTitle,
  writeReferenceCursor,
  readReferenceCursor,
} from '@/lib/mcp/reference-images'

const NEWER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const OLDER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const FOREIGN = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const PUBLISHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

describe('reference list', () => {
  const rows = referenceRowsFrom(PUBLISHER, [
    {
      id: OLDER,
      publisher_id: PUBLISHER,
      prompt: `Older ${OLDER} boat`,
      created_at: '2026-08-01T00:00:00.000Z',
      status: 'completed',
      storage_path: `${PUBLISHER}/library/${OLDER}.png`,
      deleted_at: null,
    },
    {
      id: NEWER,
      publisher_id: PUBLISHER,
      prompt: 'Newer boat',
      created_at: '2026-08-02T00:00:00.000Z',
      status: 'completed',
      image_url: 'https://proj.supabase.co/newer.png',
      deleted_at: null,
    },
    {
      id: FOREIGN,
      publisher_id: '11111111-1111-4111-8111-111111111111',
      prompt: 'Not mine',
      created_at: '2026-08-04T00:00:00.000Z',
      status: 'completed',
      storage_path: '11111111-1111-4111-8111-111111111111/x.png',
      deleted_at: null,
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      publisher_id: PUBLISHER,
      prompt: 'Still working',
      created_at: '2026-08-03T00:00:00.000Z',
      status: 'processing',
      storage_path: `${PUBLISHER}/library/c.png`,
      deleted_at: null,
    },
  ])

  it('numbers completed pictures for this publisher, newest first, with no ids', () => {
    expect(rows.map((row) => row.id)).toEqual([NEWER, OLDER])
    expect(referenceTitle(`Older ${OLDER} boat`)).toBe('Older boat')
    const text = referenceListText(rows.map((row) => row.title), 'video', false)
    expect(text.indexOf('1. Newer boat')).toBeLessThan(text.indexOf('2. Older boat'))
    expect(text).toContain('referenceChoice')
    expect(text).not.toMatch(UUID)
    expect(text).not.toContain('Not mine')
    expect(text).not.toContain('Still working')
    expect(PICK_CONTEXT).not.toMatch(UUID)
  })

  it('round-trips a page cursor without putting it in the list text', () => {
    const cursor = writeReferenceCursor(rows[0]!.createdAt, rows[0]!.id)
    expect(readReferenceCursor(cursor)).toEqual({ createdAt: rows[0]!.createdAt, id: rows[0]!.id })
    expect(readReferenceCursor('nope')).toBe('bad')
    expect(referenceListText(['Boat'], 'image', true)).not.toContain(cursor)
  })
})

describe('picker plan', () => {
  it('keeps a dropped photo on the automatic path and a library pick on Generate', () => {
    expect(autoContinues('drop')).toBe(true)
    expect(autoContinues('pick')).toBe(false)
    expect(readOpening({ token: 'tok', prompt: 'float', kind: 'video' })?.mode).toBe('drop')
    expect(readOpening({ token: 'tok', prompt: 'float', kind: 'video', mode: 'pick' })?.mode).toBe('pick')
    expect(readOpening({ prompt: 'float', kind: 'image' })).toBeNull()
  })

  it('quotes the chosen picture and does not start before the price is known', () => {
    expect(quoteCents('This would use $0.62. confirmedUsageCents: 62.')).toBe(62)
    expect(quoteCents('confirmedUsageCents: 0')).toBeNull()
    expect(costLine('This would use $0.62. confirmedUsageCents: 62.')).toBe('This would use $0.62.')
    expect(retryCents('Need confirmedUsageCents: 62.', null)).toBe(62)
    expect(retryCents('Need confirmedUsageCents: 62.', 62)).toBeNull()
    expect(estimateArgs({
      prompt: 'float',
      imageId: OLDER,
      photoToken: 'tok',
      dropped: false,
    })).toEqual({ prompt: 'float', references: [{ id: OLDER, role: 'first_frame' }] })
    expect(generateArgs({
      kind: 'video',
      prompt: 'float',
      cents: null,
      imageId: OLDER,
      photoToken: '',
      dropped: false,
    })).toBeNull()
    expect(generateArgs({
      kind: 'video',
      prompt: 'float',
      cents: 62,
      imageId: OLDER,
      photoToken: 'tok',
      dropped: false,
    })).toEqual({
      prompt: 'float',
      confirmedUsageCents: 62,
      references: [{ id: OLDER, role: 'first_frame' }],
    })
    expect(generateArgs({
      kind: 'video',
      prompt: 'float',
      cents: 62,
      imageId: OLDER,
      photoToken: 'tok',
      dropped: true,
    })).toEqual({ prompt: 'float', confirmedUsageCents: 62, photoToken: 'tok' })
    expect(generateArgs({
      kind: 'image',
      prompt: 'float',
      cents: null,
      imageId: OLDER,
      photoToken: '',
      dropped: false,
    })).toEqual({ prompt: 'float', references: [{ id: OLDER }] })
  })
})

describe('ENG-1983 finding 2: the retry key for a video from one picture', () => {
  const PICTURE = '11111111-1111-4111-8111-111111111111'

  it('replays a true retry but starts a new video for a new request', () => {
    const first = pictureRequestKey(PICTURE, { prompt: 'float', model: 'kling-3', duration: 3 })
    expect(pictureRequestKey(PICTURE, { duration: 3, model: 'kling-3', prompt: 'float' })).toBe(first)
    expect(pictureRequestKey(PICTURE, { prompt: 'spin', model: 'kling-3', duration: 3 })).not.toBe(first)
    expect(pictureRequestKey(PICTURE, { prompt: 'float', model: 'kling-3', duration: 5 })).not.toBe(first)
    expect(pictureRequestKey('22222222-2222-4222-8222-222222222222', { prompt: 'float', model: 'kling-3', duration: 3 })).not.toBe(first)
    expect(pictureRequestKey(PICTURE, { prompt: 'float', extra: undefined })).toBe(pictureRequestKey(PICTURE, { prompt: 'float' }))
  })

  it('always fits the claim key rule', () => {
    const key = pictureRequestKey(PICTURE, { prompt: 'x'.repeat(5000), references: [{ id: PICTURE, role: 'first_frame' }] })
    expect(key).toMatch(/^[A-Za-z0-9_.:-]{8,200}$/)
    expect(key.startsWith(`${PICTURE}:`)).toBe(true)
  })

  it('the card sends no key of its own, so the server keys it like any other picture start', () => {
    const args = generateArgs({ kind: 'video', prompt: 'float', cents: 62, imageId: PICTURE, photoToken: '', dropped: false })
    expect(args).not.toHaveProperty('idempotencyKey')
  })
})
