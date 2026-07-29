import { describe, expect, it } from 'vitest'

import {
  AGENT_EFFECT_STATES,
  isAllowedEffectTransition,
  isAllowedEffectOperationCasTransition,
  type AgentEffectState,
} from '../effect-ledger'
import {
  canonicalizeEffectArgs,
  hashEffectArgs,
  preparePrivateEffectArgs,
} from '../canonical-effect-args'

const ALLOWED_TRANSITIONS = new Set([
  'pending->claimed',
  'claimed->pending',
  'claimed->submitted',
  'claimed->failed',
  'claimed->indeterminate',
  'submitted->succeeded',
  'submitted->failed',
  'submitted->indeterminate',
  'submitted->cancel_requested',
  'cancel_requested->cancelled',
  'cancel_requested->succeeded',
  'cancel_requested->failed',
  'cancel_requested->indeterminate',
  'indeterminate->succeeded',
  'indeterminate->failed',
  'indeterminate->cancel_requested',
])

describe('agent effect state machine', () => {
  it.each(
    AGENT_EFFECT_STATES.flatMap((from) =>
      AGENT_EFFECT_STATES.map((to) => ({ from, to })),
    ),
  )('classifies $from -> $to from the complete transition table', ({ from, to }) => {
    expect(isAllowedEffectTransition(from, to)).toBe(
      ALLOWED_TRANSITIONS.has(`${from}->${to}`),
    )
  })

  it('keeps the state list exhaustive for the table-driven contract', () => {
    expect(AGENT_EFFECT_STATES).toEqual<readonly AgentEffectState[]>([
      'pending',
      'claimed',
      'submitted',
      'succeeded',
      'failed',
      'indeterminate',
      'cancel_requested',
      'cancelled',
    ])
  })

  it.each(
    AGENT_EFFECT_STATES.flatMap((from) =>
      AGENT_EFFECT_STATES.map((to) => ({ from, to })),
    ),
  )('keeps operation CAS $from -> $to behind claim RPC acquisition', ({ from, to }) => {
    expect(isAllowedEffectOperationCasTransition(from, to)).toBe(
      (
        ALLOWED_TRANSITIONS.has(`${from}->${to}`)
        && `${from}->${to}` !== 'pending->claimed'
      ) || `${from}->${to}` === 'claimed->succeeded',
    )
  })
})

describe('canonical effect arguments', () => {
  it('sorts nested object keys, omits object undefined, and preserves array order', () => {
    const left = {
      z: undefined,
      nested: { beta: 2, omitted: undefined, alpha: '✓' },
      ordered: [{ b: 2, a: 1 }, undefined, 'last'],
    }
    const right = {
      ordered: [{ a: 1, b: 2 }, null, 'last'],
      nested: { alpha: '✓', beta: 2 },
    }

    expect(canonicalizeEffectArgs(left, 7)).toBe(canonicalizeEffectArgs(right, 7))
    expect(canonicalizeEffectArgs(left, 7)).toBe(
      '{"args":{"nested":{"alpha":"✓","beta":2},"ordered":[{"a":1,"b":2},null,"last"]},"toolVersion":7}',
    )
  })

  it('retains Unicode data without changing its bytes', () => {
    expect(canonicalizeEffectArgs({ title: '中文 — café 👋' }, 1)).toContain(
      '中文 — café 👋',
    )
  })

  it('hashes semantically identical key order identically and binds toolVersion', () => {
    expect(hashEffectArgs({ b: 2, a: 1 }, 3)).toBe(hashEffectArgs({ a: 1, b: 2 }, 3))
    expect(hashEffectArgs({ a: 1, b: 2 }, 3)).not.toBe(hashEffectArgs({ a: 1, b: 2 }, 4))
    expect(hashEffectArgs({ a: 1 }, 1)).toMatch(/^[a-f0-9]{64}$/)
  })

  it('rejects non-positive or fractional tool versions', () => {
    expect(() => hashEffectArgs({}, 0)).toThrow(/toolVersion/)
    expect(() => hashEffectArgs({}, 1.5)).toThrow(/toolVersion/)
  })
})

describe('private effect arguments', () => {
  it('keeps only explicitly allowed flat scalar recovery fields', () => {
    expect(preparePrivateEffectArgs({
      requestId: 'req-1',
      payloadHash: 'sha256:safe',
      resourceId: 'run-1',
      attempt: 2,
      active: true,
      optional: null,
      tags: ['one', 2, true, null],
    }, [
      'requestId', 'payloadHash', 'resourceId', 'attempt', 'active', 'optional', 'tags',
    ])).toEqual({
      requestId: 'req-1',
      payloadHash: 'sha256:safe',
      resourceId: 'run-1',
      attempt: 2,
      active: true,
      optional: null,
      tags: ['one', 2, true, null],
    })
  })

  it('requires an explicit allowlist and rejects unknown recovery fields', () => {
    expect(() => preparePrivateEffectArgs({ requestId: 'req-1' }, [])).toThrow(/not allowlisted/)
    expect(() => preparePrivateEffectArgs(
      { requestId: 'req-1', extra: 'nope' },
      ['requestId'],
    )).toThrow(/extra.*not allowlisted/)
  })

  it.each([
    'api_token', 'oauthToken', 'xApiKey', 'authHeader', 'sessionCookieValue',
    'clientCredentialValue', 'privateKey', 'signingKey', 'serviceKey', 'bearer',
    'session', 'auth', 'jwt', 'providerRequest', 'providerBody', 'rawPayload', 'rawBody',
  ])('rejects sensitive recovery alias %s even when explicitly allowlisted', (key) => {
    expect(() => preparePrivateEffectArgs({ [key]: 'secret' }, [key])).toThrow(/sensitive/)
  })

  it('rejects nested objects and non-scalar array values before persistence', () => {
    expect(() => preparePrivateEffectArgs({ value: { nested: true } }, ['value']))
      .toThrow(/flat/)
    expect(() => preparePrivateEffectArgs({ value: [['nested']] }, ['value']))
      .toThrow(/scalar array/)
    expect(() => preparePrivateEffectArgs(new Date(), []))
      .toThrow(/plain flat JSON object/)
  })

  it('rejects private arguments larger than 64 KiB after allowlist validation', () => {
    expect(() => preparePrivateEffectArgs(
      { recoverableData: 'x'.repeat(65_536) },
      ['recoverableData'],
    )).toThrow(/64 KiB/)
  })
})
