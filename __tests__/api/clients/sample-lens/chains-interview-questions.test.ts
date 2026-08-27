/**
 * ENG-421 U2 (R10) — the sample voice hands off to the interview questions with no button.
 *
 * Question generation was a manual click on `InterviewStep`. R10 removes it, which means the
 * handoff has to happen somewhere the operator is not: on the way out of the route that produced
 * the sample voice. The two properties worth pinning are that the handoff happens on success and
 * that it does NOT happen when the generation failed — questions written off a lens that never
 * generated would be generic filler the operator then has to notice and throw away.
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
vi.mock('@/lib/clients/sample-lens-generator', () => ({
  generateSampleLensForClient: vi.fn(),
}))
vi.mock('@/lib/clients/enqueue-onboarding-chain', () => ({
  enqueueOnboardingChain: vi.fn().mockResolvedValue({ started: true }),
}))
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: () => 1,
  withAdvisoryLock: vi.fn(async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({
    acquired: true,
    result: await work(),
  })),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { generateSampleLensForClient } from '@/lib/clients/sample-lens-generator'
import { enqueueOnboardingChain } from '@/lib/clients/enqueue-onboarding-chain'
import { POST } from '@/app/api/clients/[workspaceId]/sample-lens/generate/route'

const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WS = '11111111-1111-4111-8111-111111111111'
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }
const getUser = vi.fn()

function req() {
  return new NextRequest('http://localhost/api/clients/x/sample-lens/generate', {
    method: 'POST',
    body: JSON.stringify({ samples: ['a'.repeat(200), 'b'.repeat(200), 'c'.repeat(200)] }),
  })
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
  vi.mocked(enqueueOnboardingChain).mockResolvedValue({ started: true })
})

describe('POST sample-lens/generate → interview questions', () => {
  it('enqueues the question step once the sample voice is persisted', async () => {
    vi.mocked(generateSampleLensForClient).mockResolvedValue({
      ok: true,
      status: 201,
      body: { lens_id: 'l', version_id: 'v', version_number: 1, json_payload: {} },
    })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(201)
    expect(enqueueOnboardingChain).toHaveBeenCalledWith({
      workspaceId: WS,
      actorUserId: STAFF,
      stage: 'interview_questions',
    })
  })

  it('does not enqueue questions when the sample voice failed to generate', async () => {
    vi.mocked(generateSampleLensForClient).mockResolvedValue({
      ok: false,
      status: 500,
      body: { error: 'AI generation failed', detail: 'upstream 503' },
    })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(500)
    expect(enqueueOnboardingChain).not.toHaveBeenCalled()
  })

  it('does not enqueue questions when the samples did not meet the bar', async () => {
    vi.mocked(generateSampleLensForClient).mockResolvedValue({
      ok: false,
      status: 400,
      body: { error: 'At least 3 samples required' },
    })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(400)
    expect(enqueueOnboardingChain).not.toHaveBeenCalled()
  })
})
