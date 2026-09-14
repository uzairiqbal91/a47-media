import { describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => {
  throw new Error('Workflow bundle must not import next/server')
})
vi.mock('next/headers', () => {
  throw new Error('Workflow bundle must not import next/headers')
})

describe('Seedream layer workflow VM boundary', () => {
  it('loads without importing Next.js request-runtime modules', async () => {
    await expect(import('../seedream-layer-decomposition')).resolves.toMatchObject({
      seedreamLayerDecompositionWorkflow: expect.any(Function),
    })
  })
})
