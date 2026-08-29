/**
 * ENG-421 U2 — the onboarding chain runs in the workflow VM, not the request runtime.
 *
 * Importing `next/server` or `next/headers` from a workflow bundle fails at RUN time, in a durable
 * step — here that would be after the operator has already confirmed the extraction and walked
 * away, which is the worst possible place to find out. Same guard as the lens review and the nap.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => {
  throw new Error('Workflow bundle must not import next/server')
})
vi.mock('next/headers', () => {
  throw new Error('Workflow bundle must not import next/headers')
})

describe('onboarding lens chain workflow VM boundary', () => {
  it('loads without importing Next.js request-runtime modules', async () => {
    await expect(import('../onboarding-lens-chain')).resolves.toMatchObject({
      onboardingLensChainWorkflow: expect.any(Function),
    })
  })
})
