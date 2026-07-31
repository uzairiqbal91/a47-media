import { describe, expect, it } from 'vitest'

import {
  compareSdkSpikeWithRuntime,
  probeAgentsSdkCompatibility,
} from '../agents-sdk-router'

describe('Agents SDK spike', () => {
  it('documents compatibility without requiring a live SDK install', async () => {
    const result = await probeAgentsSdkCompatibility()
    expect(result.version).toBe('eng-186-sdk-spike-v1')
    expect(result.notes.length).toBeGreaterThan(2)
    expect(['go', 'partial-go', 'no-go']).toContain(compareSdkSpikeWithRuntime(result))
  })
})
