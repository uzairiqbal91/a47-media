import { describe, expect, it } from 'vitest'

import {
  AgentEffectExecutorError,
  coerceHandlerSafeError,
} from '../executor'

describe('coerceHandlerSafeError', () => {
  it('keeps an already-shaped safe error', () => {
    expect(coerceHandlerSafeError({
      code: 'PROVIDER_TIMEOUT',
      message: 'timed out',
      retryable: true,
    })).toEqual({
      code: 'PROVIDER_TIMEOUT',
      message: 'timed out',
      retryable: true,
    })
  })

  it('projects a raw Error so markFailed can settle claimed ops', () => {
    expect(coerceHandlerSafeError(new Error('Live research could not be completed.')))
      .toEqual({
        code: 'EXECUTION_FAILED',
        message: 'Live research could not be completed.',
      })
  })

  it('projects AgentEffectExecutorError metadata', () => {
    const error = new AgentEffectExecutorError('EFFECT_BUSY', 409)
    expect(coerceHandlerSafeError(error)).toEqual({
      code: 'EFFECT_BUSY',
      message: error.message,
      retryable: true,
    })
  })

  it('falls back for unknown values', () => {
    expect(coerceHandlerSafeError('boom')).toEqual({
      code: 'EXECUTION_FAILED',
      message: 'The effect could not be executed.',
    })
  })

  /**
   * ENG-191 replaced a hard refusal with a coercion chain that ends in an unconditional fallback, so
   * a handler that BUILT a safe error and got it wrong — the provider-field case the executor exists
   * to refuse — was silently rewritten as a generic `EXECUTION_FAILED`. The provider payload never
   * reached the ledger (`projectSafeEffectResult` is a separate boundary), but the contract violation
   * became undiagnosable. A value carrying `code` is attempting the contract and must satisfy it.
   */
  it('refuses a safe-error-shaped object that carries provider fields', () => {
    let thrown: unknown
    try {
      coerceHandlerSafeError({
        code: 'PROVIDER_FAILED',
        message: 'The provider rejected the request.',
        provider: { id: 'provider-1', usage: { credits: 1 } },
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(AgentEffectExecutorError)
    expect((thrown as AgentEffectExecutorError).code).toBe('INVALID_HANDLER_RESULT')
  })

  it('still coerces an Error subclass that happens to carry a code', () => {
    expect(coerceHandlerSafeError(new AgentEffectExecutorError('EFFECT_BUSY', 409)).code)
      .toBe('EFFECT_BUSY')
  })
})
