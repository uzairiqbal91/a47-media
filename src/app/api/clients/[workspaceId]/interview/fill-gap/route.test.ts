/**
 * ENG-485 — POST /api/clients/[workspaceId]/interview/fill-gap.
 *
 * Two rules carry the risk:
 *
 *   1. It MERGES. Passing one section through the wholesale write would delete the other five and
 *      report success. The merge itself is proved in `interview-persistence-merge.test.ts`; what is
 *      proved here is that this route reaches for the merging parameter and never the replacing one.
 *   2. The chain starts ONLY when nothing is missing. The Q&A step refuses an interview with any
 *      empty section, so enqueueing after closing one of two gaps spends a run to reproduce the
 *      same park — a wait that ends exactly where it started, in front of the client.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createStaffWorkspaceSession: vi.fn(),
  getCurrentInterview: vi.fn(),
  updateInterview: vi.fn(),
  enqueueOnboardingChain: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mocks.getUser } }),
}))
vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  createStaffWorkspaceSession: mocks.createStaffWorkspaceSession,
  staffSessionErrorResponse: () =>
    new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
}))
vi.mock('@/lib/clients/interview-persistence', () => ({
  getCurrentInterview: mocks.getCurrentInterview,
  updateInterview: mocks.updateInterview,
}))
vi.mock('@/lib/clients/enqueue-onboarding-chain', () => ({
  enqueueOnboardingChain: mocks.enqueueOnboardingChain,
}))

import { POST } from './route'

const FIVE_OF_SIX = {
  brand_voice: 'Direct.',
  target_audience: 'Gulf finance.',
  topics_covered: 'Regulation.',
  tone_style: '',
  editorial_perspective: 'Neutral.',
  content_goals: 'Authority.',
}

function request(body: unknown) {
  return {
    json: async () => body,
  } as unknown as Parameters<typeof POST>[0]
}

const params = { params: Promise.resolve({ workspaceId: 'w1' }) }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
  mocks.createStaffWorkspaceSession.mockResolvedValue({ ok: true, client: {}, workspaceId: 'w1' })
  mocks.getCurrentInterview.mockResolvedValue({ id: 'i1', captured_answers: FIVE_OF_SIX })
  mocks.enqueueOnboardingChain.mockResolvedValue({ started: true })
})

describe('the merge', () => {
  it('writes through merge_captured_answers, never the wholesale field', async () => {
    mocks.updateInterview.mockResolvedValue({
      id: 'i1',
      captured_answers: { ...FIVE_OF_SIX, tone_style: 'Warm.' },
    })

    const res = await POST(
      request({ interview_id: 'i1', answers: { tone_style: 'Warm.' } }),
      params,
    )

    expect(res.status).toBe(200)
    const call = mocks.updateInterview.mock.calls[0][1]
    expect(call.merge_captured_answers).toEqual({ tone_style: 'Warm.' })
    expect(call.captured_answers).toBeUndefined()
  })

  it('records the section as the operator\'s, not the model\'s', async () => {
    mocks.updateInterview.mockResolvedValue({
      id: 'i1',
      captured_answers: { ...FIVE_OF_SIX, tone_style: 'Warm.' },
    })

    await POST(request({ interview_id: 'i1', answers: { tone_style: 'Warm.' } }), params)

    // `false` is human-authored, matching confirm-extraction's flag convention. The options were
    // model-written, but the operator was on the call and chose one; the flag rounds towards the
    // person, because claiming a person's words came from a model makes provenance worthless.
    expect(mocks.updateInterview.mock.calls[0][1].field_origin_flags).toEqual({ tone_style: false })
  })

  it('trims the answer before storing it', async () => {
    mocks.updateInterview.mockResolvedValue({
      id: 'i1',
      captured_answers: { ...FIVE_OF_SIX, tone_style: 'Warm.' },
    })

    await POST(request({ interview_id: 'i1', answers: { tone_style: '  Warm.  ' } }), params)

    expect(mocks.updateInterview.mock.calls[0][1].merge_captured_answers).toEqual({
      tone_style: 'Warm.',
    })
  })
})

describe('when the chain starts', () => {
  it('starts it once the last gap closes', async () => {
    mocks.updateInterview.mockResolvedValue({
      id: 'i1',
      captured_answers: { ...FIVE_OF_SIX, tone_style: 'Warm.' },
    })

    const res = await POST(
      request({ interview_id: 'i1', answers: { tone_style: 'Warm.' } }),
      params,
    )
    const body = await res.json()

    expect(mocks.enqueueOnboardingChain).toHaveBeenCalledWith({
      workspaceId: 'w1',
      actorUserId: 'u1',
      stage: 'master_lens',
    })
    expect(body.missing_sections).toEqual([])
    expect(body.chain_started).toBe(true)
  })

  it('does NOT start it while another section is still missing', async () => {
    mocks.updateInterview.mockResolvedValue({
      id: 'i1',
      captured_answers: { ...FIVE_OF_SIX, tone_style: 'Warm.', content_goals: '' },
    })

    const res = await POST(
      request({ interview_id: 'i1', answers: { tone_style: 'Warm.' } }),
      params,
    )
    const body = await res.json()

    expect(mocks.enqueueOnboardingChain).not.toHaveBeenCalled()
    expect(body.missing_sections).toEqual(['content_goals'])
    expect(body.chain_started).toBe(false)
  })

  it('reports the answers saved even when the chain could not be enqueued', async () => {
    mocks.updateInterview.mockResolvedValue({
      id: 'i1',
      captured_answers: { ...FIVE_OF_SIX, tone_style: 'Warm.' },
    })
    mocks.enqueueOnboardingChain.mockResolvedValue({ started: false })

    const res = await POST(
      request({ interview_id: 'i1', answers: { tone_style: 'Warm.' } }),
      params,
    )

    expect(res.status).toBe(200)
    expect((await res.json()).chain_started).toBe(false)
  })
})

describe('what it refuses', () => {
  it('rejects a section key outside the six', async () => {
    const res = await POST(
      request({ interview_id: 'i1', answers: { favourite_colour: 'blue' } }),
      params,
    )

    expect(res.status).toBe(400)
    expect(mocks.updateInterview).not.toHaveBeenCalled()
  })

  it('rejects an empty answer rather than recording a gap as closed', async () => {
    const res = await POST(request({ interview_id: 'i1', answers: { tone_style: '   ' } }), params)

    expect(res.status).toBe(400)
    expect(mocks.updateInterview).not.toHaveBeenCalled()
  })

  it('rejects an answers object with no sections in it', async () => {
    const res = await POST(request({ interview_id: 'i1', answers: {} }), params)
    expect(res.status).toBe(400)
  })

  it('rejects a write aimed at an interview that is no longer the current one', async () => {
    const res = await POST(
      request({ interview_id: 'stale-id', answers: { tone_style: 'Warm.' } }),
      params,
    )

    expect(res.status).toBe(400)
    expect(mocks.updateInterview).not.toHaveBeenCalled()
  })

  it('401s an anonymous caller', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    const res = await POST(
      request({ interview_id: 'i1', answers: { tone_style: 'Warm.' } }),
      params,
    )
    expect(res.status).toBe(401)
  })

  it('403s a non-staff caller', async () => {
    mocks.createStaffWorkspaceSession.mockResolvedValue({ ok: false, reason: 'not_staff' })
    const res = await POST(
      request({ interview_id: 'i1', answers: { tone_style: 'Warm.' } }),
      params,
    )
    expect(res.status).toBe(403)
  })

  it('404s when there is no interview at all', async () => {
    mocks.getCurrentInterview.mockResolvedValue(null)
    const res = await POST(
      request({ interview_id: 'i1', answers: { tone_style: 'Warm.' } }),
      params,
    )
    expect(res.status).toBe(404)
  })
})
