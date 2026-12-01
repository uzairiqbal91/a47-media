/**
 * ENG-2491 — a cookie route's refusal keeps its reason for a Bearer caller, never its override hash.
 */
import { describe, expect, it } from 'vitest'
import { v1ErrorFromCookie } from '@/lib/api/v1/v1-actor'

const cookie = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('v1ErrorFromCookie', () => {
  it('passes the code as error, the reason as message, and overridable — never body_hash', async () => {
    const res = await v1ErrorFromCookie(cookie(422, {
      error: 'The piece credits the claim to the wrong outlet.',
      code: 'claim_check_failed',
      overridable: true,
      body_hash: 'abc123',
      output_id: 'co-1',
    }))
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      error: 'claim_check_failed',
      message: 'The piece credits the claim to the wrong outlet.',
      overridable: true,
    })
  })

  it('keeps the old shape where there is nothing to add: a status fallback and no message', async () => {
    const res = await v1ErrorFromCookie(cookie(400, {}))
    expect(await res.json()).toEqual({ error: 'invalid_request' })
  })

  it('a refusal with no code keeps its reason as message beside the status fallback', async () => {
    const res = await v1ErrorFromCookie(cookie(400, { error: 'This content must be approved before it can be published.' }))
    expect(await res.json()).toEqual({ error: 'invalid_request', message: 'This content must be approved before it can be published.' })
  })
})
