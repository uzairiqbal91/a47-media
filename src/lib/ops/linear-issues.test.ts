/**
 * ENG-433 — Linear writes are refused outside production.
 *
 * WHAT THIS PROVES, and why each arm is here:
 *
 * The bug was not a malfunction. Every part behaved as designed: a preview deployment read the
 * preview database, correctly found zero editorial articles in it, correctly raised the alarm, and
 * then filed that alarm on the ONE production Linear board — because `LINEAR_API_KEY` is scoped to
 * Preview as well as Production. So the thing under test is a boundary, not a calculation.
 *
 * The load-bearing assertion in every refusal arm is `expect(fetch).not.toHaveBeenCalled()`. A guard
 * that returns an error but still issues the mutation has not stopped anything — it has only stopped
 * *reporting* it. Asserting the return value alone would pass against exactly that bug.
 *
 * The production arm is what makes the rest non-vacuous. Without it, a `linearWriteRefusal` that
 * returned a string unconditionally — disarming the alarm on production for good — passes every
 * other test in this file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { commentOnLinearIssue, fileLinearIssue, linearWriteRefusal, reopenLinearIssue } from './linear-issues'

const ORIGINAL_VERCEL_ENV = process.env.VERCEL_ENV
const ORIGINAL_API_KEY = process.env.LINEAR_API_KEY

/** A fetch that would succeed if it were ever reached — so a call that slips the guard is visible. */
function stubLinearFetch() {
  const mock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        teams: { nodes: [{ id: 'team-1' }] },
        issueCreate: { success: true, issue: { id: 'i1', identifier: 'ENG-1', url: 'https://linear.app/x' } },
        commentCreate: { success: true, comment: { id: 'c1' } },
        workflowStates: { nodes: [{ id: 's1', name: 'Todo', type: 'unstarted', position: 1 }] },
        issueUpdate: { success: true },
      },
    }),
  }))
  vi.stubGlobal('fetch', mock)
  return mock
}

beforeEach(() => {
  // The key is present in every arm on purpose: the guard must refuse because of the ENVIRONMENT,
  // never because the key happened to be missing. A missing key would refuse for the wrong reason
  // and the test would pass while proving nothing.
  process.env.LINEAR_API_KEY = 'lin_api_test'
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (ORIGINAL_VERCEL_ENV === undefined) delete process.env.VERCEL_ENV
  else process.env.VERCEL_ENV = ORIGINAL_VERCEL_ENV
  if (ORIGINAL_API_KEY === undefined) delete process.env.LINEAR_API_KEY
  else process.env.LINEAR_API_KEY = ORIGINAL_API_KEY
})

describe('linearWriteRefusal', () => {
  it('permits writes on production', () => {
    process.env.VERCEL_ENV = 'production'
    expect(linearWriteRefusal()).toBeNull()
  })

  it.each(['preview', 'development'])('refuses on %s and names the environment', (env) => {
    process.env.VERCEL_ENV = env
    expect(linearWriteRefusal()).toBe(`non-production environment (VERCEL_ENV=${env})`)
  })

  it('refuses when VERCEL_ENV is unset — fail closed, not fail open', () => {
    delete process.env.VERCEL_ENV
    expect(linearWriteRefusal()).toContain('unknown environment')
  })

  it('refuses an unrecognised VERCEL_ENV rather than trusting the string', () => {
    // `currentOriginEnv` validates against a known set. A typo'd or spoofed value must not read as
    // production just because it is non-empty.
    process.env.VERCEL_ENV = 'productionn'
    expect(linearWriteRefusal()).toContain('unknown environment')
  })
})

describe('fileLinearIssue', () => {
  it('makes NO network call when refused', async () => {
    process.env.VERCEL_ENV = 'preview'
    const fetchMock = stubLinearFetch()

    const result = await fileLinearIssue({ title: 'No editorial articles arrived', description: 'x' })

    expect(result.ok).toBe(false)
    expect(result.ok === false && result.error).toContain('refused: non-production')
    // The whole point: refusing loudly while still creating the ticket would be no fix at all.
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('makes no network call when VERCEL_ENV is unset', async () => {
    delete process.env.VERCEL_ENV
    const fetchMock = stubLinearFetch()

    const result = await fileLinearIssue({ title: 't', description: 'd' })

    expect(result.ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('DOES file on production — the arm that keeps the others honest', async () => {
    process.env.VERCEL_ENV = 'production'
    const fetchMock = stubLinearFetch()

    const result = await fileLinearIssue({ title: 't', description: 'd' })

    expect(result.ok).toBe(true)
    expect(result.ok === true && result.data.identifier).toBe('ENG-1')
    // Two round-trips: resolve the team, then create. Proves the guard did not short-circuit.
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('passes assignee and subscribers on the create mutation when given', async () => {
    process.env.VERCEL_ENV = 'production'
    const fetchMock = stubLinearFetch()

    await fileLinearIssue({
      title: 't',
      description: 'd',
      assigneeId: 'assignee-1',
      subscriberIds: ['a', 'b'],
    })

    const init = fetchMock.mock.calls[1]?.[1] as { body: string }
    const payload = JSON.parse(init.body) as {
      variables: { input: { assigneeId?: string; subscriberIds?: string[] } }
    }
    expect(payload.variables.input.assigneeId).toBe('assignee-1')
    expect(payload.variables.input.subscriberIds).toEqual(['a', 'b'])
  })
})

describe('commentOnLinearIssue', () => {
  it('makes NO network call when refused', async () => {
    process.env.VERCEL_ENV = 'preview'
    const fetchMock = stubLinearFetch()

    const result = await commentOnLinearIssue('issue-1', 'ping')

    expect(result.ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('DOES comment on production', async () => {
    process.env.VERCEL_ENV = 'production'
    const fetchMock = stubLinearFetch()

    const result = await commentOnLinearIssue('issue-1', 'ping')

    expect(result.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('reopenLinearIssue', () => {
  it('makes NO network call when refused — a preview alarm cannot reopen a closed ticket', async () => {
    process.env.VERCEL_ENV = 'preview'
    const fetchMock = stubLinearFetch()

    const result = await reopenLinearIssue('issue-1')

    expect(result.ok).toBe(false)
    expect(result.ok === false && result.error).toContain('refused: non-production')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('DOES reopen on production', async () => {
    process.env.VERCEL_ENV = 'production'
    const fetchMock = stubLinearFetch()

    const result = await reopenLinearIssue('issue-1')

    expect(result.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalled()
  })
})
