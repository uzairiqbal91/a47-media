import { describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => {
  throw new Error('Workflow bundle must not import next/server')
})
vi.mock('next/headers', () => {
  throw new Error('Workflow bundle must not import next/headers')
})

describe('preference dream workflow VM boundary', () => {
  it('loads without importing Next.js request-runtime modules', async () => {
    await expect(import('../preference-dream')).resolves.toMatchObject({
      preferenceDreamWorkflow: expect.any(Function),
    })
  })
})
