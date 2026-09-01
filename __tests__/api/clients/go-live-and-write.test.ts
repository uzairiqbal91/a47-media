/**
 * ENG-477 — the click that takes a client live and hands them to their own workspace.
 *
 * ─── The defect this pins ───
 *
 * Found by running the flow end to end on 2026-09-02. `go-live-and-write` answered HTTP 200,
 * Torchlight 9 stayed locked, and the hand-off to `/w/{id}` bounced straight back to onboarding
 * with `?locked=master_lens`. The operator was told it worked; nothing had happened.
 *
 * Two causes, and each alone reproduces it:
 *
 *   1. the route reached the receipt with an internal `fetch` and checked `response.ok` — but the
 *      receipt always answers 200 and reports the outcome in a `live` FIELD
 *   2. that fetch targets the deployment's own origin, so on a protected preview it can be answered
 *      by the protection layer rather than by the route
 *
 * So the assertions below are: it must not report success unless `live` is TRUE, and it must not
 * make an outbound HTTP call to reach the receipt at all.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/staff-workspace-client')>(
    '@/lib/workspace/staff-workspace-client',
  )
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/apply-onboarding-receipt', () => ({ applyOnboardingReceipt: vi.fn() }))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { applyOnboardingReceipt } from '@/lib/clients/apply-onboarding-receipt'
import { POST } from '@/app/api/clients/[workspaceId]/go-live-and-write/route'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = '55555555-5555-5555-5555-555555555555'
const TOPIC = 'Warehouse safety enforcement in Karnataka'

function call(topic: unknown = TOPIC) {
  return POST(
    new NextRequest('http://localhost/api/clients/x/go-live-and-write', {
      method: 'POST',
      body: JSON.stringify({ topic }),
      headers: { 'Content-Type': 'application/json' },
    }),
    { params: Promise.resolve({ workspaceId: WS }) },
  )
}

function part(state: 'done' | 'failed' | 'retryable', detail: string | null = null) {
  return { state, detail }
}

/** A workspace session whose workspace is not yet live. */
function session(onboarding_status = 'onboarding') {
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    client: {} as never,
    workspace: { name: 'Torchlight 9', onboarding_status },
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER } } })) },
  } as never)
  session()
  vi.mocked(applyOnboardingReceipt).mockResolvedValue({
    status: 'applied',
    ok: true,
    live: true,
    parts: {
      promote: part('done'),
      writing_limits: part('done'),
      rules_review: part('done'),
    },
  } as never)
})

describe('it reads the ANSWER, not the envelope', () => {
  it('REFUSES when the receipt ran but the client did not go live', async () => {
    // The exact production failure. Every part reported, the call itself fine, `live` false — and
    // the old code returned 200 and sent the operator to a workspace that bounced them back.
    vi.mocked(applyOnboardingReceipt).mockResolvedValue({
      status: 'applied',
      ok: false,
      live: false,
      parts: {
        promote: part('failed', 'Nobody is named as this client’s account manager.'),
        writing_limits: part('retryable'),
        rules_review: part('retryable'),
      },
    } as never)

    const res = await call()

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({
      error: 'Nobody is named as this client’s account manager.',
    })
  })

  it('surfaces the promotion’s own sentence, so the operator knows what to do', async () => {
    vi.mocked(applyOnboardingReceipt).mockResolvedValue({
      status: 'applied',
      ok: false,
      live: false,
      parts: {
        promote: part('retryable', 'The voice guide changed while you were reading. Refresh and apply again.'),
        writing_limits: part('retryable'),
        rules_review: part('retryable'),
      },
    } as never)

    await expect((await call()).json()).resolves.toMatchObject({
      error: 'The voice guide changed while you were reading. Refresh and apply again.',
    })
  })

  it('returns the instruction once the client IS live', async () => {
    const res = await call()

    expect(res.status).toBe(200)
    const body = (await res.json()) as { ok: boolean; instruction: string }
    expect(body.ok).toBe(true)
    expect(body.instruction).toContain(TOPIC)
  })

  it('refuses a workspace with no voice guide to promote', async () => {
    vi.mocked(applyOnboardingReceipt).mockResolvedValue({ status: 'nothing_to_apply' } as never)

    expect((await call()).status).toBe(409)
  })
})

describe('it does not reach the receipt over HTTP', () => {
  it('never makes an outbound fetch', async () => {
    // An internal fetch to the deployment's own origin can be answered by a preview's protection
    // layer instead of by the route, and a challenge page carries a 200 like anything else.
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    await call()

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(applyOnboardingReceipt).toHaveBeenCalledTimes(1)
  })

  it('does not run the receipt again for a workspace already live', async () => {
    // Idempotent from the operator's side, but there is nothing to apply twice — and re-running it
    // would rewrite the attribution on a client someone else took live.
    session('onboarded')

    const res = await call()

    expect(res.status).toBe(200)
    expect(applyOnboardingReceipt).not.toHaveBeenCalled()
  })
})

describe('the refusals', () => {
  it('400s without a topic', async () => {
    expect((await call('')).status).toBe(400)
    expect(applyOnboardingReceipt).not.toHaveBeenCalled()
  })

  it('401s an unauthenticated caller', async () => {
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
    } as never)

    expect((await call()).status).toBe(401)
  })
})
