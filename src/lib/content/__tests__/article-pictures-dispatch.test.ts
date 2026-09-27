/**
 * ENG-859 — starting the picture job: a start failure ends as a visible `failed` cover, never as a
 * thrown error at the article, and the workflow runs its steps in order and stops when it is not
 * the cover's owner.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  enqueueWorkflowRun: vi.fn(),
  markArticlePicturesNotStarted: vi.fn(),
  claim: vi.fn(),
  cover: vi.fn(),
  body: vi.fn(),
}))
vi.mock('@/lib/workflow/enqueue', () => ({ enqueueWorkflowRun: mocks.enqueueWorkflowRun }))
vi.mock('@/lib/content/article-pictures', () => ({ markArticlePicturesNotStarted: mocks.markArticlePicturesNotStarted }))
vi.mock('@/lib/content/article-pictures-workflow-steps', () => ({
  claimArticlePicturesStep: mocks.claim,
  paintArticleCoverStep: mocks.cover,
  paintArticleBodyImagesStep: mocks.body,
}))

import { startArticlePictures } from '../article-pictures-dispatch'
import { articlePicturesWorkflow } from '@/workflows/article-pictures'

const CO_ID = '11111111-1111-4111-8111-111111111111'
const client = { tag: 'service' } as never
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('startArticlePictures', () => {
  it('queues the job keyed on the content id with a fresh claim token, and returns', async () => {
    mocks.enqueueWorkflowRun.mockResolvedValue({ started: true, runId: 'wrun_1' })

    await expect(startArticlePictures(client, { contentOutputId: CO_ID, bodyImages: true })).resolves.toEqual({ started: true })

    const [, input, log] = mocks.enqueueWorkflowRun.mock.calls[0]
    expect(input).toEqual({ contentOutputId: CO_ID, claimToken: expect.stringMatching(UUID), bodyImages: true })
    expect(log).toMatchObject({ label: '[article-pictures]', context: { contentOutputId: CO_ID } })
    expect(mocks.markArticlePicturesNotStarted).not.toHaveBeenCalled()
  })

  it('marks the cover failed when the job cannot be queued', async () => {
    mocks.enqueueWorkflowRun.mockResolvedValue({ started: false })

    await expect(startArticlePictures(client, { contentOutputId: CO_ID, bodyImages: true })).resolves.toEqual({ started: false })

    expect(mocks.markArticlePicturesNotStarted).toHaveBeenCalledWith(client, CO_ID)
  })

  it('never throws at the article, even when queueing and marking both throw', async () => {
    mocks.enqueueWorkflowRun.mockRejectedValue(new Error('workflow world unavailable'))
    mocks.markArticlePicturesNotStarted.mockRejectedValue(new Error('db down'))

    await expect(startArticlePictures(client, { contentOutputId: CO_ID, bodyImages: false })).resolves.toEqual({ started: false })
  })
})

describe('articlePicturesWorkflow', () => {
  const input = { contentOutputId: CO_ID, claimToken: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', bodyImages: true }

  it('claims, paints the cover, then the in-body pictures', async () => {
    mocks.claim.mockResolvedValue({ owned: true })
    mocks.cover.mockResolvedValue({ status: 'completed', source: 'ai' })
    mocks.body.mockResolvedValue({ status: 'done', count: 3 })

    await expect(articlePicturesWorkflow(input)).resolves.toEqual({ contentOutputId: CO_ID, cover: 'completed', body: 'done' })
    expect(mocks.cover).toHaveBeenCalledWith(input)
    expect(mocks.body).toHaveBeenCalledWith(input)
  })

  it('still adds the in-body pictures after a failed cover, as the inline pipeline did', async () => {
    mocks.claim.mockResolvedValue({ owned: true })
    mocks.cover.mockResolvedValue({ status: 'failed', error: 'x' })
    mocks.body.mockResolvedValue({ status: 'done', count: 1 })

    await articlePicturesWorkflow(input)
    expect(mocks.body).toHaveBeenCalledTimes(1)
  })

  it('paints nothing when another job owns the cover', async () => {
    mocks.claim.mockResolvedValue({ owned: false, reason: 'taken' })

    await expect(articlePicturesWorkflow(input)).resolves.toMatchObject({ cover: 'not_owned', reason: 'taken' })
    expect(mocks.cover).not.toHaveBeenCalled()
    expect(mocks.body).not.toHaveBeenCalled()
  })

  it('skips the in-body pass for a non-article, and after a skipped cover', async () => {
    mocks.claim.mockResolvedValue({ owned: true })
    mocks.cover.mockResolvedValue({ status: 'completed', source: 'ai' })
    await articlePicturesWorkflow({ ...input, bodyImages: false })
    mocks.cover.mockResolvedValue({ status: 'skipped', reason: 'interrupted' })
    await articlePicturesWorkflow(input)
    expect(mocks.body).not.toHaveBeenCalled()
  })

  it('rejects an input that is not keyed on a real content id', async () => {
    await expect(articlePicturesWorkflow({ ...input, contentOutputId: 'nope' })).rejects.toThrow()
    expect(mocks.claim).not.toHaveBeenCalled()
  })
})
