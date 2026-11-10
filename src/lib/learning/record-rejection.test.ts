import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  distillRejectionToLessons: vi.fn(),
  loadOpenLessons: vi.fn(),
  saveLesson: vi.fn(),
  learnedFromRejection: vi.fn(),
  refreshLessonSheet: vi.fn(),
  recordPlatformLearningSignal: vi.fn(),
}))

vi.mock('./propose-rule', () => ({
  lessonKey: (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim(),
  distillRejectionToLessons: mocks.distillRejectionToLessons,
  loadOpenLessons: mocks.loadOpenLessons,
  saveLesson: mocks.saveLesson,
  learnedFromRejection: mocks.learnedFromRejection,
}))

vi.mock('./lessons', () => ({
  refreshLessonSheet: mocks.refreshLessonSheet,
}))

vi.mock('@/lib/platform-learning', () => ({
  recordPlatformLearningSignal: mocks.recordPlatformLearningSignal,
}))

import { recordRejectionLearning, rejectedPieceContext } from './record-rejection'

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111'
const CONTENT_OUTPUT_ID = '22222222-2222-4222-8222-222222222222'

const CAROUSEL_ROW = {
  content: 'CAROUSEL_FORMAT',
  carousel_copy: {
    caption: 'Rate limits bite. #AI #Gemini',
    slides: [
      { content: { headline: 'Rate limits bite', body: 'Teams hit the ceiling.' } },
      { content: { headline: 'What changed', body: 'Quotas were cut.' } },
    ],
  },
}

function clientReturning(row: unknown, error: unknown = null, isStaff = false) {
  const filters: Array<[string, unknown]> = []
  const client = {
    rpc: async () => ({ data: isStaff, error: null }),
    from: (table: string) => {
      expect(table).toBe('content_outputs')
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = (col: string, val: unknown) => { filters.push([col, val]); return chain }
      chain.maybeSingle = async () => ({ data: row, error })
      return chain
    },
  }
  return { client: client as never, filters }
}

const LESSONS = [
  { text: 'Never put hashtags in the caption.', targets: ['caption'], bans: [], failure_signature: 'hashtags_in_caption' },
  { text: 'Keep the headline font identical on every slide.', targets: ['visual'], bans: [], failure_signature: 'heading_font' },
]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.distillRejectionToLessons.mockResolvedValue(LESSONS)
  mocks.loadOpenLessons.mockResolvedValue({ rows: [], legacy: false, touched: new Set() })
  mocks.saveLesson.mockResolvedValue({ id: 'rule-1', merged: false })
  mocks.learnedFromRejection.mockResolvedValue({ complete: false, distilled: null, savedKeys: new Set(), rowIds: new Set() })
  mocks.recordPlatformLearningSignal.mockResolvedValue({ status: 'recorded', id: 'signal-1' })
})

const baseParams = (client: never) => ({
  client,
  workspaceId: WORKSPACE_ID,
  contentOutputId: CONTENT_OUTPUT_ID,
  createdBy: '33333333-3333-4333-8333-333333333333',
  rejectionReason: 'No hashtags in the caption, ever. Also the headline font changes between slides.',
})

describe('recordRejectionLearning (ENG-892)', () => {
  it('hands the distiller the full reason and every slide, and saves every lesson', async () => {
    const { client, filters } = clientReturning(CAROUSEL_ROW)

    await recordRejectionLearning(baseParams(client))

    expect(filters).toEqual([['id', CONTENT_OUTPUT_ID], ['client_workspace_id', WORKSPACE_ID]])
    expect(mocks.distillRejectionToLessons).toHaveBeenCalledWith({
      existing: [],
      reviewerIsStaff: false,
      deadlineAt: expect.any(Number),
      reason: 'No hashtags in the caption, ever. Also the headline font changes between slides.',
      piece: {
        caption: 'Rate limits bite. #AI #Gemini',
        slides: [
          { headline: 'Rate limits bite', body: 'Teams hit the ceiling.' },
          { headline: 'What changed', body: 'Quotas were cut.' },
        ],
        snippet: '',
      },
    })
    expect(mocks.saveLesson).toHaveBeenCalledTimes(2)
    // The answer is stored ONCE per rejection, with its first saved lesson (PR #1257 r3, #11).
    expect(mocks.saveLesson.mock.calls[0][1]).toMatchObject({ lesson: LESSONS[0], distilled: LESSONS })
    expect(mocks.saveLesson.mock.calls[1][1]).toMatchObject({ lesson: LESSONS[1], workspaceId: WORKSPACE_ID })
    expect(mocks.saveLesson.mock.calls[1][1]).not.toHaveProperty('distilled')
    expect(mocks.refreshLessonSheet).toHaveBeenCalledWith(client, WORKSPACE_ID, expect.any(Number))
  })

  it('records only the failure class across the platform boundary', async () => {
    const { client } = clientReturning(CAROUSEL_ROW)
    await recordRejectionLearning(baseParams(client))
    expect(mocks.recordPlatformLearningSignal).toHaveBeenCalledWith({
      signalType: 'content_rejection',
      failureSignature: 'hashtags_in_caption',
      sourceWorkspaceId: WORKSPACE_ID,
      contentOutputId: CONTENT_OUTPUT_ID,
    })
  })

  it('a re-run of the same rejection teaches once: keyed on the piece and the reason (round 2, #12)', async () => {
    const { client } = clientReturning(CAROUSEL_ROW)
    await recordRejectionLearning(baseParams(client))
    const key = mocks.saveLesson.mock.calls[0][1].rejectionKey as string
    expect(key).toMatch(new RegExp(`^${CONTENT_OUTPUT_ID}:[0-9a-f]{16}$`))
    expect(mocks.learnedFromRejection).toHaveBeenCalledWith(client, WORKSPACE_ID, key)

    mocks.saveLesson.mockClear()
    mocks.distillRejectionToLessons.mockClear()
    mocks.learnedFromRejection.mockResolvedValue({ complete: true, distilled: LESSONS, savedKeys: new Set(), rowIds: new Set(['rule-1']) })
    await recordRejectionLearning(baseParams(client))
    expect(mocks.distillRejectionToLessons).not.toHaveBeenCalled()
    expect(mocks.saveLesson).not.toHaveBeenCalled()
  })

  it('a re-run REPLAYS the first answer and saves only the lessons not yet saved, by content (PR #1257 r2, #1)', async () => {
    const { client } = clientReturning(CAROUSEL_ROW)
    mocks.learnedFromRejection.mockResolvedValue({
      complete: false,
      distilled: LESSONS,
      savedKeys: new Set(['never put hashtags in the caption']),
      rowIds: new Set(['rule-saved']),
    })
    // A fresh distill would word things differently; it must not be asked.
    mocks.distillRejectionToLessons.mockResolvedValue([{ text: 'Something else entirely.', targets: ['copy'], bans: [], failure_signature: 'x' }])

    await recordRejectionLearning(baseParams(client))

    expect(mocks.distillRejectionToLessons).not.toHaveBeenCalled()
    expect(mocks.saveLesson).toHaveBeenCalledOnce()
    expect(mocks.saveLesson.mock.calls[0][1]).toMatchObject({ lesson: LESSONS[1] })
    // Already stored with the first run's lesson: not stored again.
    expect(mocks.saveLesson.mock.calls[0][1]).not.toHaveProperty('distilled')
  })

  it("rows this rejection already saved to are never merge targets for its other lessons (PR #1257 r2, #2)", async () => {
    const { client } = clientReturning(CAROUSEL_ROW)
    mocks.learnedFromRejection.mockResolvedValue({
      complete: false, distilled: LESSONS, savedKeys: new Set(['never put hashtags in the caption']), rowIds: new Set(['rule-saved']),
    })
    await recordRejectionLearning(baseParams(client))
    const open = mocks.saveLesson.mock.calls[0][1].open as { touched: Set<string> }
    expect([...open.touched]).toContain('rule-saved')
  })

  it('the run that completes a partial capture sends its platform signal (PR #1257 r3, #3)', async () => {
    const { client } = clientReturning(CAROUSEL_ROW)
    mocks.learnedFromRejection.mockResolvedValue({
      complete: false, distilled: LESSONS, savedKeys: new Set(['never put hashtags in the caption']), rowIds: new Set(['rule-saved']),
    })
    await recordRejectionLearning(baseParams(client))
    expect(mocks.recordPlatformLearningSignal).toHaveBeenCalledOnce()
    expect(mocks.recordPlatformLearningSignal).toHaveBeenCalledWith(expect.objectContaining({ failureSignature: 'hashtags_in_caption' }))

    // A run that finds the capture already complete sends it again — the store keeps one row per
    // failure class (an upsert that ignores duplicates), so a signal lost to a killed step is not lost.
    mocks.recordPlatformLearningSignal.mockClear()
    mocks.learnedFromRejection.mockResolvedValue({
      complete: true, distilled: LESSONS, savedKeys: new Set(), rowIds: new Set(['rule-saved']),
    })
    await recordRejectionLearning(baseParams(client))
    expect(mocks.recordPlatformLearningSignal).toHaveBeenCalledWith(expect.objectContaining({ failureSignature: 'hashtags_in_caption' }))
    expect(mocks.saveLesson).toHaveBeenCalledOnce()
  })

  it('the sheet rebuild fits inside the capture deadline, or waits (PR #1257 r3, #10)', async () => {
    const { client } = clientReturning(CAROUSEL_ROW)
    // 8 s left when the saves finish: less than the 10 s the rebuild needs — skipped.
    await recordRejectionLearning({ ...baseParams(client), deadlineAt: Date.now() + 8_000 })
    expect(mocks.refreshLessonSheet).not.toHaveBeenCalled()

    // 20 s left: the rebuild runs with a timeout inside what is left.
    await recordRejectionLearning({ ...baseParams(client), deadlineAt: Date.now() + 20_000 })
    expect(mocks.refreshLessonSheet).toHaveBeenCalledOnce()
    expect(mocks.refreshLessonSheet.mock.calls[0][2]).toBeLessThanOrEqual(19_000)
  })

  it('gives the model calls one overall deadline, 25 s from the start (PR #1257, #9)', async () => {
    const { client } = clientReturning(CAROUSEL_ROW)
    const before = Date.now()
    await recordRejectionLearning(baseParams(client))
    const { deadlineAt } = mocks.distillRejectionToLessons.mock.calls[0][0] as { deadlineAt: number }
    expect(deadlineAt).toBeGreaterThanOrEqual(before + 25_000)
    expect(deadlineAt).toBeLessThanOrEqual(Date.now() + 25_000)
  })

  it('tells the distiller when the reviewer is staff, and treats an unanswered check as staff', async () => {
    const { client } = clientReturning(CAROUSEL_ROW, null, true)
    await recordRejectionLearning(baseParams(client))
    expect(mocks.distillRejectionToLessons.mock.calls[0][0]).toMatchObject({ reviewerIsStaff: true })

    mocks.distillRejectionToLessons.mockClear()
    const failing = clientReturning(CAROUSEL_ROW)
    ;(failing.client as unknown as { rpc: unknown }).rpc = async () => ({ data: null, error: { message: 'down' } })
    await recordRejectionLearning(baseParams(failing.client))
    expect(mocks.distillRejectionToLessons.mock.calls[0][0]).toMatchObject({ reviewerIsStaff: true })
  })

  it("teaches nothing from a piece that is not this workspace's", async () => {
    const { client } = clientReturning(null)
    await recordRejectionLearning(baseParams(client))
    expect(mocks.distillRejectionToLessons).not.toHaveBeenCalled()
    expect(mocks.saveLesson).not.toHaveBeenCalled()
  })

  it('still learns from the reason when the piece cannot be re-read', async () => {
    const { client } = clientReturning(null, { message: 'timeout' })
    await recordRejectionLearning({ ...baseParams(client), content: { content: 'Body text of an article.' } })
    expect(mocks.distillRejectionToLessons.mock.calls[0][0].piece.snippet).toBe('Body text of an article.')
    expect(mocks.saveLesson).toHaveBeenCalledTimes(2)
  })

  it('skips the sheet rebuild on the agent path, and never throws', async () => {
    const { client } = clientReturning(CAROUSEL_ROW)
    mocks.recordPlatformLearningSignal.mockRejectedValue(new Error('platform unavailable'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(recordRejectionLearning({ ...baseParams(client), refreshSheet: false })).resolves.toBeUndefined()

    expect(mocks.refreshLessonSheet).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalledWith('[platform-learning/capture-rejection] write failed:', 'platform unavailable')
  })

  it('does nothing without a reason or a piece', async () => {
    const { client } = clientReturning(CAROUSEL_ROW)
    await recordRejectionLearning({ ...baseParams(client), rejectionReason: '   ' })
    await recordRejectionLearning({ ...baseParams(client), contentOutputId: null })
    expect(mocks.distillRejectionToLessons).not.toHaveBeenCalled()
  })

  describe('a rejection with no content row (ENG-1891 ad test videos)', () => {
    const AD_PIECE = { caption: '', slides: [], snippet: 'A coffee test ad video. Template: Reveal. Hook: The bag opens' }
    const adParams = (client: never) => ({
      ...baseParams(client),
      contentOutputId: null,
      piece: AD_PIECE,
      rejectionKey: 'ad-review:review-1',
    })

    it('teaches from the given piece, keyed on the caller\'s key, without reading content_outputs', async () => {
      const client = { rpc: async () => ({ data: true, error: null }), from: () => { throw new Error('no table read expected') } } as never
      await recordRejectionLearning(adParams(client))
      expect(mocks.distillRejectionToLessons).toHaveBeenCalledWith(expect.objectContaining({ piece: AD_PIECE, reviewerIsStaff: true }))
      expect(mocks.learnedFromRejection).toHaveBeenCalledWith(client, WORKSPACE_ID, 'ad-review:review-1')
      expect(mocks.saveLesson).toHaveBeenCalledTimes(2)
      expect(mocks.saveLesson.mock.calls[0][1]).toMatchObject({ workspaceId: WORKSPACE_ID, contentOutputId: null, rejectionKey: 'ad-review:review-1' })
      expect(mocks.recordPlatformLearningSignal).toHaveBeenCalledWith(expect.objectContaining({ sourceWorkspaceId: WORKSPACE_ID, contentOutputId: null }))
    })

    it('does nothing with a piece but no key of its own', async () => {
      const { client } = clientReturning(CAROUSEL_ROW)
      await recordRejectionLearning({ ...adParams(client), rejectionKey: '  ' })
      await recordRejectionLearning({ ...adParams(client), rejectionKey: undefined })
      expect(mocks.distillRejectionToLessons).not.toHaveBeenCalled()
    })
  })
})

describe('rejectedPieceContext', () => {
  it('reads an article preview when there is no carousel copy', () => {
    expect(rejectedPieceContext({ content: { content: 'Hello world' }, carousel_copy: null })).toEqual({
      caption: '',
      slides: [],
      snippet: 'Hello world',
    })
  })
})
