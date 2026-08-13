import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  AgentEffectExecutorError,
  createHandlerEffects,
  type AgentEffectHandlerEffects,
} from '../executor'
import type {
  AgentEffectLedger,
  ClaimedAgentEffect,
  ClaimedAgentEffectOperation,
} from '@/lib/agent/durable/effect-ledger'

const EFFECT_ID = '10000000-0000-4000-8000-000000000001'
const PARENT_TOKEN = '20000000-0000-4000-8000-000000000002'
const OPERATION_TOKEN = '30000000-0000-4000-8000-000000000003'

const MIGRATIONS_DIR = path.join(process.cwd(), 'supabase/migrations')
const POST_CONTACT_GUARD =
  /p_expected_state = 'claimed' AND p_new_state IN \(([^)]*)\)\s*\n\s*AND v_operation\.submission_started_at IS NOT NULL/

/**
 * The post-contact guard is READ OUT OF THE MIGRATIONS rather than restated here, so this file cannot
 * claim a rule the deployed function does not enforce. That drift is the whole failure mode: the
 * handler suites assert against a permissive mock, so `beginSubmission()` followed by
 * `markSucceeded()` passed every test while being rejected by Postgres on every production call.
 *
 * The LAST migration that defines the guard wins, because filename order is apply order — pinning a
 * filename would let a later `CREATE OR REPLACE` change the deployed rule without this noticing.
 */
function postContactForbiddenStates(): Set<string> {
  const definitions = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8').match(POST_CONTACT_GUARD))
    .filter((match): match is RegExpMatchArray => match !== null)
  const guard = definitions.at(-1)
  if (!guard) throw new Error('post-contact guard not found in supabase/migrations')
  return new Set(Array.from(guard[1].matchAll(/'([a-z_]+)'/g)).map((match) => match[1]))
}

const LEGAL_TRANSITIONS: Record<string, string[]> = {
  claimed: ['pending', 'submitted', 'succeeded', 'failed', 'indeterminate'],
  submitted: ['succeeded', 'failed', 'indeterminate', 'cancel_requested'],
  cancel_requested: ['cancelled', 'succeeded', 'failed', 'indeterminate'],
  indeterminate: ['succeeded', 'failed', 'cancel_requested'],
}

type OperationRow = {
  state: string
  submissionStartedAt: string | null
}

/** A ledger double that enforces `transition_agent_effect_operation`'s guards instead of accepting. */
function ledgerEnforcingSqlRules(row: OperationRow): AgentEffectLedger {
  const forbiddenPostContact = postContactForbiddenStates()
  return {
    async beginOperationSubmission() {
      if (row.state !== 'claimed' || row.submissionStartedAt !== null) {
        throw new Error('invalid effect operation submission')
      }
      row.submissionStartedAt = new Date().toISOString()
    },
    async completeOperation(input: {
      expectedState: string
      newState: string
      externalId?: string
      claimToken?: string
    }) {
      if (row.state !== input.expectedState) {
        throw new Error(
          `operation state mismatch: expected ${input.expectedState}, found ${row.state}`,
        )
      }
      if (input.expectedState === 'claimed' && input.claimToken !== OPERATION_TOKEN) {
        throw new Error('effect operation claim token mismatch')
      }
      if (
        input.expectedState === 'claimed'
        && input.newState === 'submitted'
        && (row.submissionStartedAt === null || !input.externalId?.trim())
      ) {
        throw new Error('submitted operation requires begun submission and external id')
      }
      if (
        input.expectedState === 'claimed'
        && forbiddenPostContact.has(input.newState)
        && row.submissionStartedAt !== null
      ) {
        throw new Error('post-contact operation outcome is indeterminate')
      }
      if (!LEGAL_TRANSITIONS[input.expectedState]?.includes(input.newState)) {
        throw new Error(`illegal operation transition ${input.expectedState} -> ${input.newState}`)
      }
      row.state = input.newState
    },
    finalizeEffectCommand: vi.fn(async () => undefined),
  } as unknown as AgentEffectLedger
}

function effectsForRow(
  row: OperationRow,
  options: { finalOperation?: boolean } = {},
): AgentEffectHandlerEffects {
  return createHandlerEffects({
    ledger: ledgerEnforcingSqlRules(row),
    effect: { id: EFFECT_ID, claimToken: PARENT_TOKEN } as unknown as ClaimedAgentEffect,
    operation: {
      operationKey: 'generate-angles',
      state: 'claimed',
      submissionStartedAt: null,
      claimToken: OPERATION_TOKEN,
    } as unknown as ClaimedAgentEffectOperation,
    finalOperation: options.finalOperation ?? false,
    projectCheckpoint: (value) => value as Record<string, unknown>,
    projectFinal: (value) => value as Record<string, unknown>,
    getPriorCheckpoint: async () => ({}),
  })
}

function settlement(options: { finalOperation?: boolean } = {}): {
  row: OperationRow
  effects: AgentEffectHandlerEffects
} {
  const row: OperationRow = { state: 'claimed', submissionStartedAt: null }
  const effects = effectsForRow(row, options)
  return { row, effects }
}

describe('effect operation settlement against the real transition rules', () => {
  it('forbids reopening or cleanly failing a post-contact operation, but not recording its success', () => {
    // Dropping 'succeeded' here is the ENG-193 fix; re-adding it re-breaks every fenced operation.
    expect(postContactForbiddenStates()).toEqual(new Set(['pending', 'failed']))
  })

  it('settles a fenced operation that observed success', async () => {
    const { row, effects } = settlement()
    await effects.beginSubmission()
    await effects.markSucceeded({ runId: 'run-1' })
    expect(row).toEqual({ state: 'succeeded', submissionStartedAt: expect.any(String) })
  })

  it('settles an unfenced operation that observed success', async () => {
    const { row, effects } = settlement()
    await effects.markSucceeded({ runId: 'run-1' })
    expect(row).toMatchObject({ state: 'succeeded', submissionStartedAt: null })
  })

  it('leaves a post-contact failure indeterminate rather than cleanly failed', async () => {
    const { row, effects } = settlement()
    await effects.beginSubmission()
    await effects.markFailed(new Error('provider timeout'))
    expect(row.state).toBe('indeterminate')
  })

  it('fails an operation that broke before provider contact', async () => {
    const { row, effects } = settlement()
    await effects.markFailed(new Error('bad arguments'))
    expect(row.state).toBe('failed')
  })

  it('releases a retryable pre-contact database failure so the same operation can be reclaimed', async () => {
    const { row, effects } = settlement()

    await effects.markFailed(new AgentEffectExecutorError('DATABASE_UNAVAILABLE', 503))
    expect(row.state).toBe('pending')

    // Models the claim RPC acquiring the same pending operation row on the next workflow attempt.
    row.state = 'claimed'
    const retryEffects = effectsForRow(row)
    await retryEffects.markSucceeded({ runId: 'run-after-retry' })
    expect(row.state).toBe('succeeded')
  })

  it('hands a fenced operation over to reconciliation once it has an external id', async () => {
    const { row, effects } = settlement()
    await effects.beginSubmission()
    await effects.markSubmitted('provider-job-1')
    expect(row.state).toBe('submitted')
  })

  it('refuses a submitted operation with no provider id', async () => {
    const { effects } = settlement()
    await effects.beginSubmission()
    await expect(effects.markSubmitted(' ')).rejects.toBeDefined()
  })
})
