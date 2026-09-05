import { beforeEach, describe, expect, it, vi } from 'vitest'

const callOpenRouter = vi.fn()
const validateMasterLensStructure = vi.fn()

vi.mock('@/lib/ai', () => ({
  callOpenRouter: (...args: unknown[]) => callOpenRouter(...args),
}))
vi.mock('../master-lens-validator', () => ({
  validateMasterLensStructure: (...args: unknown[]) => validateMasterLensStructure(...args),
}))

const { resolveMasterLensContradictions } = await import('../master-lens-coherence')

/**
 * ENG-477 — the voice guide checks itself before anyone reads it.
 *
 * Almost every case here is about the SAFETY property rather than the feature. This runs on a
 * document that has already cost a full generation, so the rule it must never break is: a completed
 * voice guide is never lost to a check that was only ever a nice-to-have. An operator can fix a
 * contradiction; they cannot recover a generation that was thrown away.
 */

const ORIGINAL = '# Master Lens\n\nNever open with a question.\n\nOpen with a question.'
const REPAIRED = '# Master Lens\n\nNever open with a question.\n\nOpen with a statement.'

beforeEach(() => {
  callOpenRouter.mockReset()
  validateMasterLensStructure.mockReset()
  validateMasterLensStructure.mockReturnValue({ valid: true, missing: [] })
})

describe('it repairs contradictions', () => {
  it('returns the repaired document when the pass succeeds', async () => {
    callOpenRouter.mockResolvedValue(REPAIRED)

    const result = await resolveMasterLensContradictions(ORIGINAL)

    expect(result.markdown).toBe(REPAIRED)
    expect(result.status).toBe('repaired')
  })

  it('reports `unchanged` when the document had no contradictions', async () => {
    callOpenRouter.mockResolvedValue(ORIGINAL)

    const result = await resolveMasterLensContradictions(ORIGINAL)

    expect(result.markdown).toBe(ORIGINAL)
    expect(result.status).toBe('unchanged')
  })

  it('runs exactly one call with no retries — it is a check, not a second draft', async () => {
    callOpenRouter.mockResolvedValue(REPAIRED)

    await resolveMasterLensContradictions(ORIGINAL)

    expect(callOpenRouter).toHaveBeenCalledTimes(1)
    const options = callOpenRouter.mock.calls[0][2] as { maxRetries?: number; timeout?: number }
    // ONE, not zero. This line asserted `0` and so pinned the defect in place: `maxRetries` counts
    // ATTEMPTS, and 0 attempts means the request is never sent. Written from the option's NAME
    // rather than from what the loop does with it, and a mocked `callOpenRouter` agrees with either
    // number, so the test read as a careful budget while describing a pass that could not run.
    expect(options.maxRetries).toBe(1)
    // Small and separate, so this can never be the reason a generation dies. Generation itself is
    // capped at 200s and the route allows 300s.
    expect(options.timeout).toBeLessThanOrEqual(60_000)
  })
})

describe('it never costs a completed generation — fail open', () => {
  it('returns the ORIGINAL when the provider throws', async () => {
    callOpenRouter.mockRejectedValue(new Error('upstream 503'))

    const result = await resolveMasterLensContradictions(ORIGINAL)

    expect(result.markdown).toBe(ORIGINAL)
    expect(result.status).toBe('skipped_failed')
  })

  it('returns the ORIGINAL when the pass times out', async () => {
    callOpenRouter.mockRejectedValue(new Error('The operation was aborted'))

    expect((await resolveMasterLensContradictions(ORIGINAL)).markdown).toBe(ORIGINAL)
  })

  it('returns the ORIGINAL on an empty response', async () => {
    // A reasoning model can emit only reasoning and no content. Shipping '' as a voice guide would
    // erase the client's voice outright.
    callOpenRouter.mockResolvedValue('')

    const result = await resolveMasterLensContradictions(ORIGINAL)

    expect(result.markdown).toBe(ORIGINAL)
    expect(result.status).toBe('skipped_failed')
  })

  it('returns the ORIGINAL on a whitespace-only response', async () => {
    callOpenRouter.mockResolvedValue('   \n  ')

    expect((await resolveMasterLensContradictions(ORIGINAL)).markdown).toBe(ORIGINAL)
  })

  it('DISCARDS a repair that broke the document structure', async () => {
    // The guard that makes this safe to run at all. A model asked to edit a structured document can
    // drop a required heading without noticing — and that would turn a successful generation into a
    // `validation_error` the operator reads as the generator having failed.
    callOpenRouter.mockResolvedValue('I removed some headings while I was in there')
    validateMasterLensStructure.mockReturnValue({ valid: false, missing: ['## Voice'] })

    const result = await resolveMasterLensContradictions(ORIGINAL)

    expect(result.markdown).toBe(ORIGINAL)
    expect(result.status).toBe('skipped_invalid')
  })

  it('never throws, whatever the provider does', async () => {
    callOpenRouter.mockImplementation(() => {
      throw new Error('synchronous explosion')
    })

    await expect(resolveMasterLensContradictions(ORIGINAL)).resolves.toBeTruthy()
  })
})

describe('it repairs rather than rewrites', () => {
  it('instructs the model not to improve the prose or move headings', async () => {
    callOpenRouter.mockResolvedValue(REPAIRED)

    await resolveMasterLensContradictions(ORIGINAL)

    // A pass with licence to improve would rewrite the client's voice on the way through, which is
    // the one thing this document exists to preserve.
    const prompt = callOpenRouter.mock.calls[0][0] as string
    expect(prompt).toMatch(/repair pass, not an edit pass/i)
    expect(prompt).toMatch(/do not.*improve the writing/i)
    expect(prompt).toMatch(/not remove, rename or reorder any heading/i)
  })
})

/**
 * The pass has to actually RUN.
 *
 * It shipped asking for `maxRetries: 0`, which `callOpenRouterBaseDetailed` reads as zero attempts:
 * the loop never entered, no request was sent, and it threw before the network. The catch above
 * turns any provider failure into `skipped_failed` on purpose, so a pass that could never succeed
 * looked exactly like a pass whose provider was down — and every generation silently skipped its
 * coherence check.
 *
 * Nothing else here could catch it: `callOpenRouter` is mocked in this file, and a mock is happy
 * with any budget. So assert the budget at the call site, and see
 * `src/lib/ai/__tests__/openrouter-attempt-budget.test.ts` for what the number means downstream.
 */
describe('the coherence call asks for at least one attempt', () => {
  it('passes a budget that actually sends a request', async () => {
    callOpenRouter.mockResolvedValue(REPAIRED)

    await resolveMasterLensContradictions(ORIGINAL)

    const options = callOpenRouter.mock.calls[0][2] as { maxRetries?: number }
    expect(options.maxRetries).toBeGreaterThanOrEqual(1)
  })
})
