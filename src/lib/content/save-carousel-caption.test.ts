/**
 * @vitest-environment node
 *
 * ENG-2325 — the one save of a carousel's caption: what the database is asked for, a regulated client,
 * the disclaimer, and who is logged.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildDisclaimerBlock, COMPLIANCE_DISCLAIMER_KEY } from '@/lib/compliance/disclaimers'

const mocks = vi.hoisted(() => ({
  edited: vi.fn(), voided: vi.fn(), regulated: vi.fn(), append: vi.fn(), snapshot: vi.fn(), creator: vi.fn(),
}))
vi.mock('@/lib/compliance/gate', () => ({ onContentEdited: mocks.edited, voidApprovalForEdit: mocks.voided }))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: mocks.regulated }))
vi.mock('@/lib/content/content-log', () => ({ appendPieceVersion: mocks.append, readPieceLogSnapshot: mocks.snapshot, resolveCreator: mocks.creator }))

import { saveCarouselCaption } from './save-carousel-caption'

const DISCLAIMER = 'Capital at risk.'
type Row = Record<string, unknown>

function service(options: { copy?: Row | null; outcome?: Row; rpcError?: { code?: string; message: string } } = {}) {
  const rpc = vi.fn(async (_name: string, args: Row) => options.rpcError
    ? { data: null, error: options.rpcError }
    : { data: options.outcome ?? { outcome: 'saved', caption: args.p_caption, review_status: 'approved' }, error: null })
  const client = {
    rpc,
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => table === 'compliance_pieces'
          ? { data: { id: 'piece-1', version: 7 }, error: null }
          : table === 'content_render_variants'
          ? { data: { id: 'variant-1' }, error: null }
          : { data: options.copy === null ? null : { carousel_copy: options.copy ?? { caption: 'Old.', slides: [] } }, error: null },
      }
      return query
    },
  }
  return { client: client as unknown as SupabaseClient, rpc }
}

const INPUT = { workspaceId: 'ws-1', contentOutputId: 'co-1', caption: '  New words. ', expected: 'Old.', actorUserId: 'staff-1' }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.regulated.mockResolvedValue(false)
  mocks.edited.mockResolvedValue({ voided: false })
  mocks.snapshot.mockResolvedValue({ id: 'co-1' })
  mocks.creator.mockResolvedValue({ createdBy: 'Amna', createdByKind: 'staff' })
})

describe('saveCarouselCaption', () => {
  it('saves over the caption the person saw; an approved piece stays approved; the edit is logged', async () => {
    const { client, rpc } = service()
    expect(await saveCarouselCaption(client, INPUT)).toEqual({ status: 'saved', caption: 'New words.', reviewStatus: 'approved', disclaimerKept: false, unbackedNumbers: [] })
    expect(rpc).toHaveBeenCalledWith('save_carousel_caption', {
      p_output_id: 'co-1', p_workspace_id: 'ws-1', p_expected: 'Old.', p_caption: 'New words.', p_back_to_review: false, p_caption_check: null,
    })
    expect(mocks.edited).toHaveBeenCalledWith(client, 'co-1', 'staff-1')
    expect(mocks.creator).toHaveBeenCalledWith(client, 'staff-1')
    expect(mocks.append).toHaveBeenCalledWith(client, { id: 'co-1' }, expect.objectContaining({
      createdBy: 'Amna', createdByKind: 'staff', changed: 'Edited the caption.', previousVariantId: 'variant-1', generatedAt: expect.any(String),
    }))
  })

  it('re-runs the number check with the save, and never lets it block the save or the approval', async () => {
    const copy = { caption: 'Old.', number_check: { version: 1, pool: [{ m: 55, b: 55, s: 1, u: '', p: true, w: ['tool'] }], allowedYears: [2026] } }
    const { client, rpc } = service({ copy })
    expect(await saveCarouselCaption(client, { ...INPUT, caption: 'A striking 91% of firms.' })).toMatchObject({ status: 'saved', reviewStatus: 'approved', unbackedNumbers: ['91%'] })
    expect(rpc.mock.calls[0]![1]).toMatchObject({ p_back_to_review: false, p_caption_check: { invented: ['91%'], unapproved: ['91%'] } })
    expect(await saveCarouselCaption(client, { ...INPUT, caption: 'The tool: 55% of users.' })).toMatchObject({ status: 'saved', unbackedNumbers: [] })
    expect(rpc.mock.calls[1]![1]).toMatchObject({ p_caption_check: { invented: [], unapproved: [] } })
  })

  it('a regulated client goes back to review', async () => {
    mocks.regulated.mockResolvedValue(true)
    const { client, rpc } = service({ outcome: { outcome: 'saved', review_status: 'draft' } })
    expect(await saveCarouselCaption(client, INPUT)).toMatchObject({ status: 'saved', reviewStatus: 'draft' })
    expect(rpc.mock.calls[0]![1]).toMatchObject({ p_back_to_review: true })
    expect(mocks.edited).toHaveBeenCalledTimes(1)
  })

  it('a required disclaimer the edit dropped is put back, and kept whole', async () => {
    const block = buildDisclaimerBlock([{ id: 'd', kind: 'disclaimer', disclaimerText: DISCLAIMER }] as never, 'snap-1')
    const copy = { caption: `Old.\n${DISCLAIMER}`, [COMPLIANCE_DISCLAIMER_KEY]: block }
    const { client, rpc } = service({ copy })
    expect(await saveCarouselCaption(client, { ...INPUT, expected: `Old.\n${DISCLAIMER}` })).toMatchObject({ caption: `New words.\n${DISCLAIMER}`, disclaimerKept: true })
    expect(rpc.mock.calls[0]![1]).toMatchObject({ p_caption: `New words.\n${DISCLAIMER}` })
    // Kept in the words: nothing is added twice.
    expect(await saveCarouselCaption(client, { ...INPUT, caption: `New. ${DISCLAIMER}` })).toMatchObject({ caption: `New. ${DISCLAIMER}`, disclaimerKept: false })
    // No room for it: refused, never cut.
    const refused = await saveCarouselCaption(client, { ...INPUT, caption: 'x'.repeat(2195) })
    expect(refused).toMatchObject({ status: 'refused', message: expect.stringContaining('With the required disclaimer added') })
  })

  it('refuses an empty caption and what Instagram refuses, before the database', async () => {
    const { client, rpc } = service()
    expect(await saveCarouselCaption(client, { ...INPUT, caption: ' \n' })).toEqual({ status: 'refused', message: 'Write a caption first.' })
    expect(await saveCarouselCaption(client, { ...INPUT, caption: 'x'.repeat(2201) })).toMatchObject({ status: 'refused', message: expect.stringContaining("1 characters over Instagram's 2,200") })
    expect(await saveCarouselCaption(client, { ...INPUT, caption: Array.from({ length: 31 }, (_, i) => `#tag${i}x`).join(' ') })).toMatchObject({ status: 'refused', message: expect.stringContaining('31 hashtags') })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('locked says whether the piece is rejected or posted; nothing is voided or logged', async () => {
    expect(await saveCarouselCaption(service({ outcome: { outcome: 'locked', review_status: 'rejected' } }).client, INPUT)).toEqual({ status: 'locked', reason: 'rejected' })
    expect(await saveCarouselCaption(service({ outcome: { outcome: 'locked', review_status: 'approved' } }).client, INPUT)).toEqual({ status: 'locked', reason: 'posted' })
    expect(mocks.edited).not.toHaveBeenCalled()
    expect(mocks.append).not.toHaveBeenCalled()
  })

  describe('a regulated piece', () => {
    beforeEach(() => { mocks.regulated.mockResolvedValue(true) })
    const answers = (...outcomes: Row[]) => {
      const { client, rpc } = service()
      for (const outcome of outcomes) rpc.mockResolvedValueOnce({ data: outcome, error: null } as never)
      return { client, rpc }
    }

    it('that went to publishing is locked: nothing is voided, so nothing can be stranded', async () => {
      const { client } = answers({ outcome: 'locked', review_status: 'pending_review', compliance_status: 'publish_failed' })
      expect(await saveCarouselCaption(client, INPUT)).toEqual({ status: 'locked', reason: 'regulated_publish' })
      expect(mocks.voided).not.toHaveBeenCalled()
      expect(mocks.edited).not.toHaveBeenCalled()
    })

    it('with an open approval: the approval is voided (compare-and-set) BEFORE the caption is written', async () => {
      const { client, rpc } = answers({ outcome: 'approval_open' }, { outcome: 'saved', review_status: 'draft' })
      mocks.voided.mockImplementation(async () => { expect(rpc).toHaveBeenCalledTimes(1) })
      expect(await saveCarouselCaption(client, INPUT)).toMatchObject({ status: 'saved', reviewStatus: 'draft' })
      expect(mocks.voided).toHaveBeenCalledWith(client, { pieceId: 'piece-1', userId: 'staff-1', reason: 'content edited', expectedVersion: 7 })
      expect(rpc).toHaveBeenCalledTimes(2)
    })

    it('a publish that started first wins: the void is refused and the caption is locked', async () => {
      const { client } = answers({ outcome: 'approval_open' }, { outcome: 'locked', compliance_status: 'publishing' })
      mocks.voided.mockRejectedValue(new Error('stale compliance piece'))
      expect(await saveCarouselCaption(client, INPUT)).toEqual({ status: 'locked', reason: 'regulated_publish' })
      expect(mocks.edited).not.toHaveBeenCalled()
    })

    it('an approval that could not be voided saves nothing', async () => {
      const { client } = answers({ outcome: 'approval_open' }, { outcome: 'approval_open' })
      mocks.voided.mockRejectedValue(new Error('audit down'))
      await expect(saveCarouselCaption(client, INPUT)).rejects.toThrow('approval_open')
    })
  })

  it.each(['not_current', 'unsupported', 'not_found'] as const)('%s: nothing is voided or logged', async (outcome) => {
    const { client } = service({ outcome: { outcome } })
    expect(await saveCarouselCaption(client, INPUT)).toEqual({ status: outcome })
    expect(mocks.edited).not.toHaveBeenCalled()
    expect(mocks.append).not.toHaveBeenCalled()
  })

  it('stale: gives back the caption saved now, and changes nothing', async () => {
    const { client } = service({ outcome: { outcome: 'stale', caption: 'Theirs.' } })
    expect(await saveCarouselCaption(client, INPUT)).toEqual({ status: 'stale', caption: 'Theirs.' })
    expect(mocks.edited).not.toHaveBeenCalled()
  })

  it('the same words: no void, no log entry', async () => {
    const { client } = service({ outcome: { outcome: 'unchanged', review_status: 'approved' } })
    expect(await saveCarouselCaption(client, INPUT)).toMatchObject({ status: 'unchanged' })
    expect(mocks.edited).not.toHaveBeenCalled()
    expect(mocks.append).not.toHaveBeenCalled()
  })

  it('the migration is missing → unavailable; any other failure throws; a piece of another brand is not found', async () => {
    expect(await saveCarouselCaption(service({ rpcError: { code: 'PGRST202', message: 'x' } }).client, INPUT)).toEqual({ status: 'unavailable' })
    await expect(saveCarouselCaption(service({ rpcError: { message: 'down' } }).client, INPUT)).rejects.toThrow('down')
    expect(await saveCarouselCaption(service({ copy: null }).client, INPUT)).toEqual({ status: 'not_found' })
  })

  it('a failed compliance hook or log never undoes a saved caption', async () => {
    mocks.edited.mockRejectedValue(new Error('down'))
    mocks.snapshot.mockRejectedValue(new Error('down'))
    expect(await saveCarouselCaption(service().client, INPUT)).toMatchObject({ status: 'saved' })
  })
})
