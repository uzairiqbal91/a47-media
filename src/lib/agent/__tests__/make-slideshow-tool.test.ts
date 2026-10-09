// @vitest-environment node
/**
 * ENG-1184 — no usable video: the agent makes a photo slideshow of the story's carousel — one made in
 * THIS chat (still pending) or an approved one; never another chat's draft; one per carousel.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/usage/workspace-billing', () => ({ chargeAgentTool: vi.fn(), refundWorkspaceCharge: vi.fn() }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn() }))

import { executeMakeSlideshow } from '@/lib/agent/make-reel-tool'

const m = vi.hoisted(() => ({ carousel: null as Record<string, unknown> | null, existing: [] as unknown[] }))
const service = () => ({
  from: () => {
    const chain: Record<string, unknown> = {}
    const self = () => chain
    for (const name of ['select', 'eq', 'neq', 'limit']) chain[name] = self
    chain.maybeSingle = async () => ({ data: m.carousel, error: null })
    chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: m.existing, error: null })
    return chain
  },
}) as never

const SLIDES = { slides: [{ position: 1, content: { headline: 'H' }, kept_photo_url: 'https://img/a.jpg' }] }

beforeEach(() => {
  process.env.CHAT_REELS_ENABLED = 'true'
  m.carousel = { review_status: 'pending_review', carousel_copy: SLIDES, runs: { publisher_id: 'owner-1', conversation_id: 'conv-1' } }
  m.existing = []
})
afterEach(() => { delete process.env.CHAT_REELS_ENABLED })

describe('make_slideshow', () => {
  it('this chat\'s own carousel (pending): started, into this conversation, as the carousel\'s owner', async () => {
    const dispatch = vi.fn(async () => ({ started: ['c'], failed: [] }))
    const result = await executeMakeSlideshow({ content_output_id: 'car-1' }, { workspaceId: 'ws-1' }, service(), 'conv-1', { dispatch })
    expect(result).toMatchObject({ success: true, data: { status: 'started', note: expect.stringMatching(/only a person can approve it/) } })
    expect(dispatch).toHaveBeenCalledWith('car-1', 'ws-1', 'owner-1', 'conv-1')
  })

  it('another chat\'s draft is refused; an approved carousel is fine', async () => {
    const dispatch = vi.fn(async () => ({ started: ['c'], failed: [] }))
    expect((await executeMakeSlideshow({ content_output_id: 'car-1' }, { workspaceId: 'ws-1' }, service(), 'conv-2', { dispatch })).success).toBe(false)
    m.carousel = { ...m.carousel!, review_status: 'approved' }
    expect((await executeMakeSlideshow({ content_output_id: 'car-1' }, { workspaceId: 'ws-1' }, service(), 'conv-2', { dispatch })).success).toBe(true)
  })

  it('no photos, not in this workspace, already made, or switched off: nothing started', async () => {
    const dispatch = vi.fn()
    m.carousel = { ...m.carousel!, carousel_copy: { slides: [{ content: { headline: 'H' } }] } }
    expect((await executeMakeSlideshow({ content_output_id: 'car-1' }, { workspaceId: 'ws-1' }, service(), 'conv-1', { dispatch: dispatch as never })).error).toMatch(/no photos/)
    m.carousel = null
    expect((await executeMakeSlideshow({ content_output_id: 'car-1' }, { workspaceId: 'ws-1' }, service(), 'conv-1', { dispatch: dispatch as never })).error).toMatch(/not in this workspace/)
    m.carousel = { review_status: 'approved', carousel_copy: SLIDES, runs: { publisher_id: 'owner-1', conversation_id: null } }
    m.existing = [{ id: 's' }]
    expect(await executeMakeSlideshow({ content_output_id: 'car-1' }, { workspaceId: 'ws-1' }, service(), 'conv-1', { dispatch: dispatch as never })).toMatchObject({ success: true, data: { status: 'exists' } })
    delete process.env.CHAT_REELS_ENABLED
    expect((await executeMakeSlideshow({ content_output_id: 'car-1' }, { workspaceId: 'ws-1' }, service(), 'conv-1', { dispatch: dispatch as never })).success).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()
  })
})
