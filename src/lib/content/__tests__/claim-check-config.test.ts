/**
 * ENG-171 U1 — the judge-configuration plumbing.
 *
 * The point of these tests is that a configuration ACTUALLY REACHES THE JUDGE. A sweep whose
 * variants silently failed to apply would print "the lever did nothing" for every row, and the
 * measurement would look like a finding rather than a bug. So the prompt is captured off the
 * mocked `judgeGrounded` call and compared against the pure builder — never "the flag was passed,
 * therefore it was read".
 *
 * Plan: docs/plans/2026-07-25-005-fix-eng171-claim-check-calibration-plan.md (U1, U5).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Source } from '@/lib/content/sources'

const judgeMock = vi.fn()
vi.mock('@/lib/ai/grounded-judge', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/grounded-judge')>()
  return { ...actual, judgeGrounded: (...a: unknown[]) => judgeMock(...a) }
})

import { checkClaims } from '@/lib/content/claim-check'
import {
  buildInstruction,
  claimVerdictSchema,
  CLAIM_CHECK_CONFIGS,
  INSTRUCTION_VARIANT_NAMES,
  SHIPPED_CLAIM_CHECK_CONFIG,
  assertConfigSane,
  majorityVerdict,
  resolveClaimCheckConfig,
} from '@/lib/content/claim-check-config'

const SUPPORTED = { verdict: 'supported', score: 9, failed: false }
const UNSUPPORTED = { verdict: 'unsupported', score: 1, failed: false }
const UNCLEAR = { verdict: 'unclear', score: 5, failed: false }
const CLOSED = { verdict: 'unsupported', score: 0, failed: true }
/** ENG-278 — an unsupported claim the judge judged IMMATERIAL. Only the `materiality` variant offers it. */
const MINOR = { verdict: 'unsupported_minor', score: 4, failed: false }

/** `excerpt_v: 2` is the ENG-135 marker — without it every call takes the pre-fix skip. */
const SOURCES: Source[] = [
  {
    url: 'https://nypost.com/2026/07/01/story',
    source_name: 'New York Post',
    excerpt: 'The hospital confirmed the incident occurred on Tuesday.',
    excerpt_hash: 'abc',
    excerpt_v: 2,
  },
]

const ARGS = { body: 'the shipping body', sources: SOURCES, contentClass: 'factual' as const }

/** The `question` handed to the judge on call `i` — the prompt as the model actually received it. */
function capturedQuestion(i = 0): string {
  return String((judgeMock.mock.calls[i][0] as { question: string }).question)
}

let warnSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  judgeMock.mockReset()
  delete process.env.CLAIM_CHECK_ENABLED
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => warnSpy.mockRestore())

describe('claim-check configuration registry', () => {
  it('resolves every registered config by name, and each is internally sane', () => {
    for (const [key, config] of Object.entries(CLAIM_CHECK_CONFIGS)) {
      expect(config.name).toBe(key) // a row is reproducible from its recorded name alone (U5)
      expect(resolveClaimCheckConfig(key)).toBe(config)
      expect(() => assertConfigSane(config)).not.toThrow()
    }
  })

  it('THROWS on an unknown config name rather than falling back to the shipped one', () => {
    // A typo'd sweep row that quietly measured the baseline again would read as "the lever did
    // nothing" — the single most expensive way to misread this measurement.
    expect(() => resolveClaimCheckConfig('narrow-checkabel')).toThrow(/unknown claim-check config/)
  })

  it('defaults to the shipped config, which IS ENG-171 U5’s measured winner', () => {
    // Pinned deliberately. The pair behind this object — 4% false flags, 155/155 detection — cost
    // three people half a day each to establish, and every field here was chosen by measurement:
    // `balanced` was the only instruction that did not trade one rate for the other, and Opus 5 was
    // the ONLY thing that recovered the two breaks Sonnet 4.5 published consistently. A change that
    // reaches this object without a re-measurement should fail here first.
    expect(resolveClaimCheckConfig(undefined)).toBe(SHIPPED_CLAIM_CHECK_CONFIG)
    expect(SHIPPED_CLAIM_CHECK_CONFIG).toMatchObject({
      instruction: 'balanced',
      judgeTrials: 1,
      unclear: 'block',
      model: 'anthropic/claude-opus-5',
    })
  })

  it('keeps the PRE-ENG-171 gate reproducible, so the 31%/90% baseline can be re-measured', () => {
    // A baseline you can no longer re-run is a memory, not a measurement.
    expect(CLAIM_CHECK_CONFIGS['pre-eng171']).toMatchObject({
      instruction: 'shipped',
      judgeTrials: 1,
      unclear: 'block',
      model: 'anthropic/claude-sonnet-4.5',
    })
  })

  it('refuses an EVEN judgeTrials — an even vote ties on every disagreement', () => {
    expect(() =>
      assertConfigSane({ ...SHIPPED_CLAIM_CHECK_CONFIG, name: 'even', judgeTrials: 2 }),
    ).toThrow(/ODD/)
    expect(() =>
      assertConfigSane({ ...SHIPPED_CLAIM_CHECK_CONFIG, name: 'zero', judgeTrials: 0 }),
    ).toThrow(/positive integer/)
  })

  it('every instruction variant builds a non-empty, distinct prompt', () => {
    const built = INSTRUCTION_VARIANT_NAMES.map((v) => buildInstruction(v))
    for (const text of built) expect(text.length).toBeGreaterThan(200)
    expect(new Set(built).size).toBe(built.length)
  })

  it('every variant keeps the outlet-attribution rule and the three-value verdict contract', () => {
    // KTD1 is a constraint: a variant may widen what counts as SUPPORTED, never weaken the
    // wrong-outlet rule (AE7) or introduce a verdict outside the enum the schema validates (KTD14).
    for (const variant of INSTRUCTION_VARIANT_NAMES) {
      const text = buildInstruction(variant)
      expect(text).toContain('outlet not in the verified set')
      expect(text).toContain('"supported"')
      expect(text).toContain('"unsupported"')
      expect(text).toContain('"unclear"')
    }
  })

  // ── ENG-278: the fourth verdict must appear in EXACTLY the variant whose schema accepts it ──
  //
  // The two halves are coupled and fail in opposite directions. A variant that OFFERS
  // `unsupported_minor` without the schema accepting it makes `judgeGrounded` reject a well-formed
  // answer, which fails CLOSED — a silent block on a piece nobody objected to. A variant whose schema
  // accepts it without the prompt offering it is merely dead. Both are caught here.
  it('only the materiality variant offers the fourth verdict, and only its schema accepts it', () => {
    for (const variant of INSTRUCTION_VARIANT_NAMES) {
      const offered = buildInstruction(variant).includes('"unsupported_minor"')
      expect(offered, `variant ${variant}`).toBe(variant === 'materiality')

      const accepted = claimVerdictSchema({
        name: `probe-${variant}`,
        instruction: variant,
        judgeTrials: 1,
        unclear: 'block',
        model: 'test/model',
      }).verdicts.includes('unsupported_minor')
      expect(accepted, `schema for ${variant}`).toBe(offered)
    }
  })

  it('the closed sentinel BLOCKS under every variant — an outage can never take the immaterial exception', () => {
    // The whole safety argument for adding a permissive verdict rests on this: a judge failure
    // resolves to `closedVerdict`, and if that were ever `unsupported_minor` an outage would publish.
    for (const variant of INSTRUCTION_VARIANT_NAMES) {
      const schema = claimVerdictSchema({
        name: `probe-${variant}`,
        instruction: variant,
        judgeTrials: 1,
        unclear: 'block',
        model: 'test/model',
      })
      expect(schema.closedVerdict, `variant ${variant}`).toBe('unsupported')
      expect(schema.closedScore).toBe(0)
    }
  })

  it("rejects immaterial:'pass' on a variant that cannot produce the verdict — a silently inert lever", () => {
    expect(() =>
      assertConfigSane({
        name: 'inert',
        instruction: 'balanced',
        judgeTrials: 1,
        unclear: 'block',
        immaterial: 'pass',
        model: 'test/model',
      }),
    ).toThrow(/requires instruction:'materiality'/)

    // …and accepts the pairing that CAN work.
    expect(() =>
      assertConfigSane({
        name: 'ok',
        instruction: 'materiality',
        judgeTrials: 1,
        unclear: 'block',
        immaterial: 'pass',
        model: 'test/model',
      }),
    ).not.toThrow()
  })

  it('the SHIPPED config is untouched by ENG-278 — no immaterial policy, three-value vocabulary', () => {
    // SHIPPED_CLAIM_CHECK_CONFIG's own docstring warns that editing it invalidates a calibration pair
    // that cost three people half a day each. This is that warning as a test.
    expect(SHIPPED_CLAIM_CHECK_CONFIG.immaterial).toBeUndefined()
    expect(SHIPPED_CLAIM_CHECK_CONFIG.instruction).toBe('balanced')
    expect(claimVerdictSchema(SHIPPED_CLAIM_CHECK_CONFIG).verdicts).toEqual([
      'supported',
      'unsupported',
      'unclear',
    ])
  })
})

describe('majorityVerdict', () => {
  it('returns null for no completed votes — an absence, not a verdict', () => {
    expect(majorityVerdict([])).toBeNull()
  })

  it('takes the majority', () => {
    expect(majorityVerdict(['supported', 'supported', 'unsupported'])).toBe('supported')
    expect(majorityVerdict(['unsupported', 'unclear', 'unsupported'])).toBe('unsupported')
  })

  it('breaks a tie toward the MORE CONSERVATIVE verdict', () => {
    // Ties only arise when trials failed unevenly. Resolving one toward "supported" would be a
    // sensitivity cut arriving through an outage — KTD1 forbids that.
    expect(majorityVerdict(['supported', 'unsupported'])).toBe('unsupported')
    expect(majorityVerdict(['supported', 'unclear'])).toBe('unclear')
    expect(majorityVerdict(['unclear', 'unsupported'])).toBe('unsupported')
  })
})

describe('the config actually reaches the judge', () => {
  it('sends the SHIPPED instruction when no config is given — byte-identical to the pure builder', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims(ARGS)
    expect(capturedQuestion()).toBe(buildInstruction(SHIPPED_CLAIM_CHECK_CONFIG.instruction))
    // …and that is the `balanced` variant post-U6, not the pre-ENG-171 wording.
    expect(capturedQuestion()).toBe(buildInstruction('balanced'))
    expect(capturedQuestion()).not.toBe(buildInstruction('shipped'))
  })

  it('sends the shipped TIMEOUT, so a reasoning judge is not cut off mid-answer', async () => {
    // U2's Haiku path keeps judgeGrounded's 15s default; the U8 path needs more and says so.
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims(ARGS)
    expect((judgeMock.mock.calls[0][0] as { timeoutMs?: number }).timeoutMs).toBe(60_000)
  })

  it('a config that changes ONLY the instruction produces a DIFFERENT captured prompt', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims(ARGS)
    const shipped = capturedQuestion(0)

    judgeMock.mockReset()
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims({ ...ARGS, config: 'narrow-checkable' })
    const variant = capturedQuestion(0)

    expect(variant).not.toBe(shipped)
    expect(variant).toBe(buildInstruction('narrow-checkable'))
    // The rest of the judge call is unchanged — one variable moved, which is the whole method.
    const [shippedArg] = judgeMock.mock.calls[0] as [Record<string, unknown>]
    expect(shippedArg.considerSourceLabels).toBe(true)
    expect(shippedArg.checkedText).toBe(ARGS.body)
  })

  it('the config supplies the model, and an explicit `model` arg still wins', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims({ ...ARGS, config: 'haiku-judge' })
    expect((judgeMock.mock.calls[0][0] as { model: string }).model).toBe('anthropic/claude-haiku-4.5')

    judgeMock.mockReset()
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims({ ...ARGS, config: 'haiku-judge', model: 'anthropic/claude-sonnet-4.5' })
    expect((judgeMock.mock.calls[0][0] as { model: string }).model).toBe('anthropic/claude-sonnet-4.5')
  })

  // ── ENG-278: the gate acts on materiality, and only where it is configured to ──
  it("materiality + immaterial:'pass' PUBLISHES an immaterial unsupported claim", async () => {
    judgeMock.mockResolvedValue(MINOR)
    const r = await checkClaims({ ...ARGS, config: 'materiality' })
    expect(r.ok).toBe(true)
    // The verdict is still RECORDED — the piece published, and the run is still measurable as one
    // where the judge found an unsupported claim. A pass that erased that would be unauditable.
    expect(r.diagnostics?.verdict).toBe('unsupported_minor')
  })

  it("the same verdict BLOCKS under immaterial:'block' — so the judge SEEING it and the gate ACTING on it are separable", async () => {
    judgeMock.mockResolvedValue(MINOR)
    const r = await checkClaims({ ...ARGS, config: 'materiality-detect-only' })
    expect(r.ok).toBe(false)
    // A completed adverse verdict, so an operator may still acknowledge it (KTD8).
    expect(r.overridable).toBe(true)
    expect(r.diagnostics?.verdict).toBe('unsupported_minor')
  })

  it('a MATERIAL unsupported claim still blocks under the materiality config', async () => {
    judgeMock.mockResolvedValue(UNSUPPORTED)
    const r = await checkClaims({ ...ARGS, config: 'materiality' })
    expect(r.ok).toBe(false)
    expect(r.overridable).toBe(true)
  })

  it('a judge OUTAGE still blocks non-overridably under the materiality config — the exception is unreachable on failure', async () => {
    // The safety argument in one test: `closedVerdict` is `unsupported`, never the permissive value,
    // so no outage can take the immaterial exception however the policy is set.
    judgeMock.mockResolvedValue(CLOSED)
    const r = await checkClaims({ ...ARGS, config: 'materiality' })
    expect(r.ok).toBe(false)
    expect(r.overridable).toBe(false)
    expect(r.diagnostics?.judgeFailed).toBe(true)
    expect(r.diagnostics?.verdict).toBe('unsupported')
  })

  it('the SHIPPED path is unmoved: the fourth verdict is not offered and would block if it arrived', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims(ARGS)
    expect(capturedQuestion(0)).not.toContain('unsupported_minor')
    expect((judgeMock.mock.calls[0][0] as { verdictSchema: { verdicts: string[] } }).verdictSchema.verdicts).toEqual([
      'supported',
      'unsupported',
      'unclear',
    ])

    // And if the value somehow arrived anyway, the gate's "anything not supported is adverse" default
    // blocks it — the fail-OPEN direction stays closed without an allow-list.
    judgeMock.mockReset()
    judgeMock.mockResolvedValue(MINOR)
    const r = await checkClaims(ARGS)
    expect(r.ok).toBe(false)
  })

  it('throws on an unknown config name even on a path that never reaches the judge', async () => {
    // Resolution happens before the `creative` no-op, so a typo cannot hide behind a skip branch.
    await expect(
      checkClaims({ ...ARGS, contentClass: 'creative', config: 'nope' }),
    ).rejects.toThrow(/unknown claim-check config/)
    expect(judgeMock).not.toHaveBeenCalled()
  })
})

describe('lever 2 — `unclear` handling', () => {
  it('blocks on `unclear` under the shipped config (today’s behavior, unchanged)', async () => {
    judgeMock.mockResolvedValue(UNCLEAR)
    const r = await checkClaims(ARGS)
    expect(r.ok).toBe(false)
    expect(r.diagnostics).toMatchObject({ verdict: 'unclear', judgeFailed: false, configName: 'shipped' })
  })

  it('publishes on `unclear` under a config that sets `unclear: pass`', async () => {
    judgeMock.mockResolvedValue(UNCLEAR)
    const r = await checkClaims({ ...ARGS, config: 'unclear-passes' })
    expect(r.ok).toBe(true)
    expect(r.diagnostics?.verdict).toBe('unclear')
  })

  it('still blocks `unsupported` under `unclear: pass` — the lever does not touch detection', async () => {
    judgeMock.mockResolvedValue(UNSUPPORTED)
    expect((await checkClaims({ ...ARGS, config: 'unclear-passes' })).ok).toBe(false)
  })

  it('a judge FAILURE is never rescued by `unclear: pass`', async () => {
    // The closed sentinel is `unsupported`/failed, and fail-closed must survive every lever (R8).
    judgeMock.mockResolvedValue(CLOSED)
    const r = await checkClaims({ ...ARGS, config: 'unclear-passes' })
    expect(r.ok).toBe(false)
    expect(r.diagnostics?.judgeFailed).toBe(true)
  })
})

describe('lever 3 — repeat and vote', () => {
  it('runs N judge calls and takes the majority', async () => {
    judgeMock
      .mockResolvedValueOnce(SUPPORTED)
      .mockResolvedValueOnce(UNSUPPORTED)
      .mockResolvedValueOnce(SUPPORTED)
    const r = await checkClaims({ ...ARGS, config: 'vote3' })
    expect(judgeMock).toHaveBeenCalledTimes(3)
    expect(r.ok).toBe(true)
    // Per-trial verdicts are surfaced, not smoothed away — non-determinism is the thing being measured.
    expect(r.diagnostics?.trialVerdicts).toEqual(['supported', 'unsupported', 'supported'])
  })

  it('a 2-1 adverse majority blocks', async () => {
    judgeMock
      .mockResolvedValueOnce(UNSUPPORTED)
      .mockResolvedValueOnce(SUPPORTED)
      .mockResolvedValueOnce(UNSUPPORTED)
    const r = await checkClaims({ ...ARGS, config: 'vote3' })
    expect(r.ok).toBe(false)
    expect(r.diagnostics?.verdict).toBe('unsupported')
  })

  it('a failed trial is an ABSENCE of a vote, not a vote — the survivors decide', async () => {
    judgeMock
      .mockResolvedValueOnce(CLOSED)
      .mockResolvedValueOnce(SUPPORTED)
      .mockResolvedValueOnce(SUPPORTED)
    const r = await checkClaims({ ...ARGS, config: 'vote3' })
    expect(r.ok).toBe(true)
    expect(r.diagnostics?.trialVerdicts).toEqual(['supported', 'supported'])
    expect(r.diagnostics?.judgeFailed).toBe(false)
  })

  it('ALL trials failing fails CLOSED and reports judgeFailed', async () => {
    judgeMock.mockResolvedValue(CLOSED)
    const r = await checkClaims({ ...ARGS, config: 'vote3' })
    expect(r.ok).toBe(false)
    expect(r.diagnostics?.judgeFailed).toBe(true)
    expect(r.diagnostics?.trialVerdicts).toEqual([])
  })

  it('reports the winning verdict’s LOWEST observed score, never a more confident one', async () => {
    judgeMock
      .mockResolvedValueOnce({ verdict: 'supported', score: 9, failed: false })
      .mockResolvedValueOnce({ verdict: 'supported', score: 6, failed: false })
      .mockResolvedValueOnce({ verdict: 'unsupported', score: 2, failed: false })
    const r = await checkClaims({ ...ARGS, config: 'vote3' })
    expect(r.diagnostics?.score).toBe(6)
  })
})

describe('diagnostics carriage', () => {
  it('carries the resolved verdict and config name on a pass and on a block', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    expect((await checkClaims(ARGS)).diagnostics).toMatchObject({
      configName: 'shipped',
      verdict: 'supported',
      judgeFailed: false,
      trialVerdicts: ['supported'],
    })

    judgeMock.mockReset()
    judgeMock.mockResolvedValue(UNSUPPORTED)
    expect((await checkClaims(ARGS)).diagnostics).toMatchObject({
      verdict: 'unsupported',
      judgeFailed: false,
    })
  })

  it('is ABSENT on every no-op skip path — no judgement means no diagnostics to report', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    expect((await checkClaims({ ...ARGS, contentClass: 'creative' })).diagnostics).toBeUndefined()
    expect((await checkClaims({ ...ARGS, body: '  ' })).diagnostics).toBeUndefined()

    process.env.CLAIM_CHECK_ENABLED = 'false'
    expect((await checkClaims(ARGS)).diagnostics).toBeUndefined()
    delete process.env.CLAIM_CHECK_ENABLED

    const legacy: Source[] = [{ ...SOURCES[0], excerpt_v: 1 }]
    expect((await checkClaims({ ...ARGS, sources: legacy })).diagnostics).toBeUndefined()
  })

  it('carries no page-derived text — metadata only, same discipline as the blocked log line', async () => {
    judgeMock.mockResolvedValue(UNSUPPORTED)
    const r = await checkClaims(ARGS)
    const serialized = JSON.stringify(r.diagnostics)
    expect(serialized).not.toContain('hospital')
    expect(serialized).not.toContain('New York Post')
    expect(serialized).not.toContain(ARGS.body)
  })

  it('marks the judge as failed when judgeGrounded THROWS a contract error', async () => {
    judgeMock.mockRejectedValue(new Error('contract violation'))
    const r = await checkClaims(ARGS)
    expect(r.ok).toBe(false)
    expect(r.diagnostics).toMatchObject({ judgeFailed: true, trialVerdicts: [] })
  })
})
