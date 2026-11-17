import { describe, expect, it } from 'vitest'
import { ALL_EDITORS_REFUSED_PREFIX } from './slide-edit-card'

import { slideEditCardFor, type SlideEditRow, type SlideEditVariantRow } from './load-piece-slide-edits'

const now = Date.parse('2026-11-10T08:00:00.000Z')
const edit = (over: Partial<SlideEditRow>): SlideEditRow => ({
  id: 'e1', status: 'ready', source_variant_id: 's', source_slide_number: 2, result_variant_id: 'r',
  created_at: '2026-11-10T07:50:00.000Z', completed_at: '2026-11-10T07:52:00.000Z', ...over,
})
const variants = (metadata: unknown) => new Map<string, SlideEditVariantRow>([['r', { id: 'r', content_output_id: 'p', render_metadata: metadata }]])

describe('slideEditCardFor (ENG-2010)', () => {
  it('is working while any edit on the piece runs, naming every slide', () => {
    const card = slideEditCardFor([
      edit({ id: 'e2', status: 'processing', source_slide_number: 3 }),
      edit({ id: 'e1', status: 'queued', source_slide_number: 1 }),
      edit({ id: 'e0', status: 'ready' }),
    ], variants({}), now)
    expect(card).toMatchObject({ state: 'working', slides: [1, 3] })
  })

  it('reads the last finished edit’s recorded outcome', () => {
    expect(slideEditCardFor([edit({})], variants({ edit_apply: { status: 'applied', variant_id: 'r', at: '', edit_id: 'e1' } }), now)).toMatchObject({ state: 'applied', slides: [2] })
    expect(slideEditCardFor([edit({})], variants({ edit_apply: { status: 'kept', reason: 'busy', at: '', edit_id: 'e1' } }), now)).toMatchObject({ state: 'kept', reason: 'busy' })
  })

  it('names every slide switched in during the same round', () => {
    const rows = new Map<string, SlideEditVariantRow>([
      ['r3', { id: 'r3', content_output_id: 'p', render_metadata: { edit_apply: { status: 'applied', variant_id: 'stack', at: '', edit_id: 'e3' } } }],
      ['r2', { id: 'r2', content_output_id: 'p', render_metadata: { edit_apply: { status: 'applied', variant_id: 'r2', at: '', edit_id: 'e2' } } }],
      ['r1', { id: 'r1', content_output_id: 'p', render_metadata: { edit_apply: { status: 'applied', variant_id: 'r1', at: '', edit_id: 'e1' } } }],
    ])
    const card = slideEditCardFor([
      edit({ id: 'e3', result_variant_id: 'r3', source_slide_number: 3, completed_at: '2026-11-10T07:52:00.000Z' }),
      edit({ id: 'e2', result_variant_id: 'r2', source_slide_number: 2, completed_at: '2026-11-10T07:51:00.000Z' }),
      edit({ id: 'e1', result_variant_id: 'r1', source_slide_number: 1, completed_at: '2026-11-10T06:00:00.000Z' }),
    ], rows, now)
    expect(card).toMatchObject({ state: 'applied', slides: [2, 3] })
  })

  it('treats a ready edit with no outcome as still switching in, then says nothing (an edit from before ENG-2010)', () => {
    expect(slideEditCardFor([edit({ completed_at: '2026-11-10T07:59:30.000Z' })], variants({}), now)).toMatchObject({ state: 'working' })
    expect(slideEditCardFor([edit({})], variants({}), now)).toBeNull()
  })

  it('ignores an outcome copied from the version the edit started from (review r1)', () => {
    expect(slideEditCardFor([edit({})], variants({ edit_apply: { status: 'applied', variant_id: 'older', at: '', edit_id: 'e0' } }), now)).toBeNull()
  })

  it('does not say "showing" once another version was chosen (review r1)', () => {
    const rows = new Map<string, SlideEditVariantRow>([
      ['r', { id: 'r', content_output_id: 'p', is_selected: false, render_metadata: { edit_apply: { status: 'applied', variant_id: 'r', at: '', edit_id: 'e1' } } }],
    ])
    expect(slideEditCardFor([edit({})], rows, now)).toBeNull()
  })

  it('says failed and stuck', () => {
    expect(slideEditCardFor([edit({ status: 'failed', result_variant_id: null })], variants({}), now)).toMatchObject({ state: 'failed' })
    expect(slideEditCardFor([edit({ status: 'provider_unknown', result_variant_id: null })], variants({}), now)).toMatchObject({ state: 'stuck' })
  })

  it('ENG-2027 — a failed edit every editor declined reads as refused; any other failure does not', () => {
    expect(slideEditCardFor([edit({ status: 'failed', result_variant_id: null, error_message: `${ALL_EDITORS_REFUSED_PREFIX}. Seedream: copyright` })], variants({}), now))
      .toMatchObject({ state: 'failed', reason: 'refused' })
    expect(slideEditCardFor([edit({ status: 'failed', result_variant_id: null, error_message: 'Seedream targeted edit error 400: bad size' })], variants({}), now))
      .toEqual(expect.not.objectContaining({ reason: 'refused' }))
  })

  it('has nothing to say with no edits', () => {
    expect(slideEditCardFor([], variants({}), now)).toBeNull()
  })

  it('ENG-2133 — the last edit came back looking the same: the card says so, for its slide alone', () => {
    const rows = new Map<string, SlideEditVariantRow>([
      ['r2', { id: 'r2', content_output_id: 'p', render_metadata: { edit_apply: { status: 'applied', variant_id: 'r2', at: '', edit_id: 'e2', no_visible_change: true } } }],
      ['r1', { id: 'r1', content_output_id: 'p', render_metadata: { edit_apply: { status: 'applied', variant_id: 'r1', at: '', edit_id: 'e1' } } }],
    ])
    const card = slideEditCardFor([
      edit({ id: 'e2', result_variant_id: 'r2', source_slide_number: 3 }),
      edit({ id: 'e1', result_variant_id: 'r1', source_slide_number: 1, completed_at: '2026-11-10T07:51:00.000Z' }),
    ], rows, now)
    expect(card).toMatchObject({ state: 'applied', slides: [3], reason: 'no_visible_change' })
  })

  it('ENG-2133 — an edit that looked the same is never named among a round\'s changed slides', () => {
    const rows = new Map<string, SlideEditVariantRow>([
      ['r3', { id: 'r3', content_output_id: 'p', render_metadata: { edit_apply: { status: 'applied', variant_id: 'r3', at: '', edit_id: 'e3' } } }],
      ['r2', { id: 'r2', content_output_id: 'p', render_metadata: { edit_apply: { status: 'applied', variant_id: 'r2', at: '', edit_id: 'e2', no_visible_change: true } } }],
    ])
    const card = slideEditCardFor([
      edit({ id: 'e3', result_variant_id: 'r3', source_slide_number: 3 }),
      edit({ id: 'e2', result_variant_id: 'r2', source_slide_number: 2, completed_at: '2026-11-10T07:51:00.000Z' }),
    ], rows, now)
    expect(card).toMatchObject({ state: 'applied', slides: [3] })
  })
})
