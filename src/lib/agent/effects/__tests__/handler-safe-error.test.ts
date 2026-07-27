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
})
