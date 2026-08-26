/**
 * ENG-421 U3 — the lens-saved pipeline runs in the workflow VM, not the request runtime.
 *
 * Importing `next/server` or `next/headers` from a workflow bundle fails at RUN time, in a durable
 * step — here that would be after an operator saved a lens section and moved on, leaving their
 * rulebook silently un-regenerated. Same guard as the lens review and the onboarding chain.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => {
  throw new Error('Workflow bundle must not import next/server')
})
vi.mock('next/headers', () => {
  throw new Error('Workflow bundle must not import next/headers')
})

describe('guideline regen workflow VM boundary', () => {
  it('loads without importing Next.js request-runtime modules', async () => {
    await expect(import('../guideline-regen')).resolves.toMatchObject({
      guidelineRegenWorkflow: expect.any(Function),
    })
  })
})
