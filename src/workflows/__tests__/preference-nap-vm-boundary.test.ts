import { describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => {
  throw new Error('Workflow bundle must not import next/server')
})
vi.mock('next/headers', () => {
  throw new Error('Workflow bundle must not import next/headers')
})

describe('preference nap workflow VM boundary', () => {
  it('loads without importing Next.js request-runtime modules', async () => {
    await expect(import('../preference-nap')).resolves.toMatchObject({
      preferenceNapWorkflow: expect.any(Function),
    })
  })
})
