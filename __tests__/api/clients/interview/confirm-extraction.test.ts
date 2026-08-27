/**
 * ENG-421 U2 (R11) — confirming a transcript extraction starts the rest of the chain.
 *
 * The property under test is that the confirmation is ONE act: the answers land AND the Q&A →
 * Master chain is enqueued server-side. Before this, confirming wrote the answers and the operator
 * then had to find a "Generate House Lens" button whose work lived in a React component wired to
 * an AbortController — so closing the tab silently discarded a generation the client had paid for.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/staff-workspace-client')>(
    '@/lib/workspace/staff-workspace-client',
  )
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/interview-persistence', () => ({
  getCurrentInterview: vi.fn(),
  updateInterview: vi.fn(),
}))
vi.mock('@/lib/clients/enqueue-onboarding-chain', () => ({
  enqueueOnboardingChain: vi.fn().mockResolvedValue({ started: true }),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { getCurrentInterview, updateInterview } from '@/lib/clients/interview-persistence'
import { enqueueOnboardingChain } from '@/lib/clients/enqueue-onboarding-chain'
import { POST } from '@/app/api/clients/[workspaceId]/interview/confirm-extraction/route'

const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WS = '11111111-1111-4111-8111-111111111111'
const INTERVIEW = '22222222-2222-4222-8222-222222222222'

const getUser = vi.fn()
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

function req(body: unknown) {
  return new NextRequest('http://localhost/api/clients/x/interview/confirm-extraction', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

const SIX_ANSWERS = {
  brand_voice: 'Warm and direct.',
  target_audience: 'Founders in the Gulf.',
  topics_covered: 'Fintech regulation.',
  tone_style: 'Plain, never breathless.',
  editorial_perspective: 'Sceptical of hype.',
  content_goals: 'Trust before reach.',
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    client: {} as never,
    workspace: { id: WS, name: 'Test Client' } as never,
  } as never)
  vi.mocked(getCurrentInterview).mockResolvedValue({ id: INTERVIEW } as never)
  vi.mocked(updateInterview).mockImplementation(async () => ({ id: INTERVIEW }) as never)
  vi.mocked(enqueueOnboardingChain).mockResolvedValue({ started: true })
})

describe('POST confirm-extraction', () => {
  it('writes the answers and enqueues the Master Lens chain in one act', async () => {
    const res = await POST(req({ interview_id: INTERVIEW, captured_answers: SIX_ANSWERS }), PARAMS)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ chain_started: true })
    expect(vi.mocked(updateInterview).mock.calls[0][1]).toMatchObject({
      interviewId: INTERVIEW,
      captured_answers: SIX_ANSWERS,
    })
    expect(enqueueOnboardingChain).toHaveBeenCalledWith({
      workspaceId: WS,
      actorUserId: STAFF,
      stage: 'master_lens',
    })
  })

  it('marks only the sections the operator left ALONE as the model\'s words', async () => {
    // The confirm screen renders every section in an editable box and asks the operator to correct
    // anything that sounds wrong. Recording a hand-typed answer as AI-authored is what makes the
    // provenance flag worthless — and this route bypasses the PATCH server-diff that would
    // otherwise notice the override.
    await POST(
      req({
        interview_id: INTERVIEW,
        captured_answers: SIX_ANSWERS,
        unedited_sections: ['brand_voice', 'target_audience'],
      }),
      PARAMS,
    )

    expect(vi.mocked(updateInterview).mock.calls[0][1].field_origin_flags).toEqual({
      brand_voice: true,
      target_audience: true,
      topics_covered: false,
      tone_style: false,
      editorial_perspective: false,
      content_goals: false,
    })
  })

  it('records EVERY section as the operator\'s when the caller vouches for none', async () => {
    // Fail-closed in the direction that matters: understating what the model wrote is recoverable,
    // overstating it puts a person's name on the model's words.
    await POST(req({ interview_id: INTERVIEW, captured_answers: SIX_ANSWERS }), PARAMS)

    const flags = vi.mocked(updateInterview).mock.calls[0][1].field_origin_flags ?? {}
    expect(Object.values(flags).every((v) => v === false)).toBe(true)
  })

  it('confirms and enqueues even when the extraction filled only five sections', async () => {
    // AE9's precondition. Completeness is decided ONCE, in the Q&A step, which parks the board row
    // as `needs_input` naming the gap. Refusing here as well would put the rule in two places.
    const { editorial_perspective: _omitted, ...five } = SIX_ANSWERS

    const res = await POST(req({ interview_id: INTERVIEW, captured_answers: five }), PARAMS)

    expect(res.status).toBe(200)
    expect(enqueueOnboardingChain).toHaveBeenCalledTimes(1)
  })

  it('with no answers supplied it writes nothing and only starts the chain', async () => {
    // The manual path: the operator saved section by section, so the newest answers are already on
    // the row. Echoing back a caller-held copy would overwrite them with whatever that tab last
    // read — which, right after a save, is the older values.
    const res = await POST(req({ interview_id: INTERVIEW }), PARAMS)

    expect(res.status).toBe(200)
    expect(updateInterview).not.toHaveBeenCalled()
    expect(enqueueOnboardingChain).toHaveBeenCalledWith({
      workspaceId: WS,
      actorUserId: STAFF,
      stage: 'master_lens',
    })
  })

  it('refuses an interview id that is not the current one', async () => {
    // Writing transcript answers onto a superseded interview puts them on the wrong conversation.
    const res = await POST(
      req({ interview_id: '99999999-9999-4999-8999-999999999999', captured_answers: SIX_ANSWERS }),
      PARAMS,
    )

    expect(res.status).toBe(400)
    expect(updateInterview).not.toHaveBeenCalled()
    expect(enqueueOnboardingChain).not.toHaveBeenCalled()
  })

  it('404s when no interview is in progress', async () => {
    vi.mocked(getCurrentInterview).mockResolvedValue(null as never)

    const res = await POST(req({ interview_id: INTERVIEW, captured_answers: SIX_ANSWERS }), PARAMS)

    expect(res.status).toBe(404)
    expect(enqueueOnboardingChain).not.toHaveBeenCalled()
  })

  it('rejects non-string answers before writing anything', async () => {
    const res = await POST(
      req({ interview_id: INTERVIEW, captured_answers: { brand_voice: 42 } }),
      PARAMS,
    )

    expect(res.status).toBe(400)
    expect(updateInterview).not.toHaveBeenCalled()
  })

  it('still reports success for the save when the workflow service refuses the job', async () => {
    // The answers are already the operator's; a workflow service that is down must not turn their
    // save into a failed request. The board shows the Master Lens row as not started instead.
    vi.mocked(enqueueOnboardingChain).mockResolvedValue({ started: false })

    const res = await POST(req({ interview_id: INTERVIEW, captured_answers: SIX_ANSWERS }), PARAMS)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ chain_started: false })
  })

  it('401s an anonymous caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await POST(req({ interview_id: INTERVIEW, captured_answers: SIX_ANSWERS }), PARAMS)

    expect(res.status).toBe(401)
    expect(createStaffWorkspaceSession).not.toHaveBeenCalled()
  })
})
