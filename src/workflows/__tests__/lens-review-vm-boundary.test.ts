/**
 * ENG-404 U12 — the review workflow runs in the workflow VM, not the request runtime.
 *
 * Importing `next/server` or `next/headers` from a workflow bundle fails at RUN time, in a durable
 * step, after the Lens has already been generated — the worst place to find out. The same guard
 * exists for the preference nap for the same reason.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => {
  throw new Error('Workflow bundle must not import next/server')
})
vi.mock('next/headers', () => {
  throw new Error('Workflow bundle must not import next/headers')
})

describe('lens review workflow VM boundary', () => {
  it('loads without importing Next.js request-runtime modules', async () => {
    await expect(import('../lens-review')).resolves.toMatchObject({
      lensReviewWorkflow: expect.any(Function),
    })
  })
})
