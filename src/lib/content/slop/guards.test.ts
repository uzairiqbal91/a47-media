/**
 * ENG-126 U2/U3 — the guards (R7, R8, R9, R24; KTD13, KTD14).
 *
 * Guards exist to do nothing most of the time, which is the population a normal test pass cannot
 * see. Two disciplines apply here and both are gates:
 *
 *   - every guard has a negative control that deletes EXACTLY ONE thing
 *   - the floor is proved by RESPONSE, never by its own formula (KTD14)
 */
import { describe, expect, it, vi } from 'vitest'

import * as factDiffModule from '../fact-diff'
import {
  PIECE_FLOOR,
  STRUCTURAL_SENTENCE_FLOOR,
  charCapGuard,
  combineVerdicts,
  deterministicAllowanceGuard,
  factGuard,
  linkGuard,
  pieceFloorChars,
  pieceFloorGuard,
  protectedRangeGuard,
  sanitisationParityGuard,
  sentenceFloorChars,
  sentenceFloorGuard,
} from './guards'
import type { ProtectedRange } from './protected-ranges'

describe('R8 — figures move in neither direction', () => {
  it('refuses an invented figure and names it (AE2)', () => {
    const v = factGuard("It's not just a RM10bn cut, it's a signal.", 'The RM15bn cut is a signal.')
    expect(v.ok).toBe(false)
    expect(v.refusals.map((r) => r.guard)).toContain('invented-number')
    expect(v.refusals.map((r) => r.detail).join(' ')).toMatch(/15/)
  })

  it('refuses a DROPPED figure too — this caller gates both directions (KTD8)', () => {
    const v = factGuard('The RM10bn cut lands in June.', 'The cut lands in June.')
    expect(v.ok).toBe(false)
    expect(v.refusals.map((r) => r.guard)).toContain('dropped-number')
  })

  it('passes a rewrite that carries every figure through', () => {
    expect(factGuard('Growth hit 4.2% in 2026.', 'In 2026, growth hit 4.2%.').ok).toBe(true)
  })

  it('records entity drift rather than gating it — the matcher misses sentence-initial capitals', () => {
    const v = factGuard('the budget passed today', 'Parliament passed the budget today')
    expect(v.ok).toBe(true)
    expect(v.recorded.length).toBeGreaterThan(0)
  })

  it('records a non-Latin numeral span as UNVERIFIED rather than letting it read as clean', () => {
    const v = factGuard('النمو بلغ ٤٫٢ في المئة', 'النمو بلغ ٥٫٢ في المئة')
    // The ASCII extractor cannot see either figure, so it reports no change — the miss is real.
    expect(v.refusals).toEqual([])
    // …and it is recorded, so the change record shows "unverifiable", not "verified clean".
    expect(v.recorded.map((r) => r.guard)).toContain('unverifiable-numerals')
  })

  it('treats a fact-diff THROW as a refusal, distinguishably from a verdict', () => {
    // Forced by making the helper throw — not by mocking a refusal verdict, which would prove only
    // that a refusal refuses.
    const spy = vi.spyOn(factDiffModule, 'factDiff').mockImplementation(() => {
      throw new Error('lexer exploded')
    })
    try {
      const v = factGuard('before 10', 'after 10')
      expect(v.ok).toBe(false)
      expect(v.refusals.map((r) => r.guard)).toEqual(['fact-diff-outage'])
      expect(v.refusals.map((r) => r.guard)).not.toContain('invented-number')
    } finally {
      spy.mockRestore()
    }
  })
})

describe('R8 — no link may be introduced', () => {
  it('refuses an injected URL', () => {
    const v = linkGuard('Read the report.', 'Read the report at https://evil.example.com/x.')
    expect(v.ok).toBe(false)
    expect(v.refusals[0]!.guard).toBe('link-injection')
  })

  it('refuses an injected bare domain', () => {
    expect(linkGuard('Read the report.', 'Read it on bernama.com.my.').ok).toBe(false)
  })

  it('refuses a markdown link target absent from the input', () => {
    expect(linkGuard('Read the report.', 'Read [the report](https://x.example.com).').ok).toBe(false)
  })

  it('allows a link the input already carried', () => {
    expect(linkGuard('See https://reuters.com/a today.', 'Today, see https://reuters.com/a.').ok).toBe(true)
  })
})

describe('R9 — the three-part floor, proved by response (KTD14)', () => {
  // The external bound is asserted against a constant named INDEPENDENTLY here, not against the
  // expression that computed it. Asserting `floor === original.length * STRUCTURAL_SENTENCE_FLOOR`
  // is the tautology this repo has already shipped once.
  const INDEPENDENTLY_NAMED_SENTENCE_FLOOR = 0.7
  const INDEPENDENTLY_NAMED_PIECE_FLOOR = 0.9

  it('the sentence floor matches the fraction the plan states', () => {
    expect(STRUCTURAL_SENTENCE_FLOOR).toBe(INDEPENDENTLY_NAMED_SENTENCE_FLOOR)
    expect(PIECE_FLOOR).toBe(INDEPENDENTLY_NAMED_PIECE_FLOOR)
  })

  it('responds to input size: a 4× input buys roughly a 4× floor', () => {
    const short = 'x'.repeat(50)
    const long = 'x'.repeat(200)
    expect(sentenceFloorChars(long) / sentenceFloorChars(short)).toBeCloseTo(4, 1)
    expect(pieceFloorChars(long) / pieceFloorChars(short)).toBeCloseTo(4, 1)
  })

  it('refuses a rewrite below the sentence floor even though the span covers the whole sentence (AE14)', () => {
    const original = 'The budget passed after a long and contested debate in the chamber.' // 67 chars
    const tooShort = 'The budget passed.'
    expect(tooShort.length).toBeLessThan(sentenceFloorChars(original))
    expect(sentenceFloorGuard(original, tooShort).ok).toBe(false)
    expect(sentenceFloorGuard(original, original).ok).toBe(true)
  })

  it('refuses a composition that breaches the piece floor though each rewrite cleared 0.7 (AE17)', () => {
    const piece = 'x'.repeat(1000)
    expect(pieceFloorGuard(piece, 'x'.repeat(950)).ok).toBe(true)
    expect(pieceFloorGuard(piece, 'x'.repeat(880)).ok).toBe(false)
  })

  it('the deterministic allowance is exactly the matched span characters (AE3)', () => {
    const before = 'The team utilized a tool.' // 25
    // One matched span of 8 chars ("utilized") replaced by 4 ("used") → 21 chars, floor 17.
    expect(deterministicAllowanceGuard(before, 'The team used a tool.', 8).ok).toBe(true)
    // Same allowance, but an output that lost far more than the span occupied.
    expect(deterministicAllowanceGuard(before, 'The team.', 8).ok).toBe(false)
  })

  it('the allowance responds to the matched-span argument, not to a constant', () => {
    const before = 'x'.repeat(100)
    const after = 'x'.repeat(60)
    expect(deterministicAllowanceGuard(before, after, 30).ok).toBe(false)
    expect(deterministicAllowanceGuard(before, after, 40).ok).toBe(true)
  })

  it('refuses in the OTHER direction on a capped field rather than lengthening into a truncation', () => {
    expect(charCapGuard('x'.repeat(90), 100).ok).toBe(true)
    expect(charCapGuard('x'.repeat(110), 100).ok).toBe(false)
    expect(charCapGuard('x'.repeat(10_000), undefined).ok).toBe(true)
  })
})

describe('R7 — protected-range intersection', () => {
  const rs: ProtectedRange[] = [{ start: 10, end: 20, kind: 'quotation' }]

  it('refuses a span that touches a range at either edge', () => {
    expect(protectedRangeGuard(5, 11, rs).ok).toBe(false)
    expect(protectedRangeGuard(19, 25, rs).ok).toBe(false)
    expect(protectedRangeGuard(12, 15, rs).ok).toBe(false)
  })

  it('allows a span that abuts without overlapping', () => {
    expect(protectedRangeGuard(0, 10, rs).ok).toBe(true)
    expect(protectedRangeGuard(20, 30, rs).ok).toBe(true)
  })

  it('names the kind it refused on', () => {
    expect(protectedRangeGuard(12, 15, rs).refusals[0]!.detail).toContain('quotation')
  })
})

describe('KTD12 — the guards compare the ORIGINAL span, never the sanitised copy', () => {
  it('refuses a span whose sanitised form differs from the original', () => {
    expect(sanitisationParityGuard('The  budget   passed.', 'The budget passed.').ok).toBe(false)
    expect(sanitisationParityGuard('The budget passed.', 'The budget passed.').ok).toBe(true)
  })
})

describe('R24 — no input can change a guard’s verdict, asserted BEHAVIORALLY (AE11)', () => {
  // A structural check for a parameter *named* like an override passes against `relaxFloor` or
  // `trustedCaller`. So: construct a span that fails each guard, then call that guard with EVERY
  // combination of every option its signature accepts, truthy and falsy.
  //
  // EVERY ENTRY MUST FORWARD `...extra` INTO THE GUARD. These were zero-arg closures — `call(...extra)`
  // then discarded every element, so the sweep called each guard with its operands and nothing else.
  // Proved vacuous by mutation: adding `opts: { relaxFloor?: boolean } = {}` to `charCapGuard` with
  // an early `return verdict([])`, and the same with `trustedCaller` on `sentenceFloorGuard`, left
  // all 33 tests in this file green. The sibling `rewrite-span.test.ts` spreads correctly; the
  // discipline was dropped here.
  const anyArgs = <T>(fn: T) => fn as unknown as (...a: unknown[]) => { ok: boolean }
  const failing: Array<{ name: string; call: (...extra: unknown[]) => { ok: boolean } }> = [
    { name: 'factGuard', call: (...extra) => anyArgs(factGuard)('cut of RM10bn', 'cut of RM15bn', ...extra) },
    { name: 'linkGuard', call: (...extra) => anyArgs(linkGuard)('plain', 'see https://x.example.com', ...extra) },
    {
      name: 'sentenceFloorGuard',
      call: (...extra) => anyArgs(sentenceFloorGuard)('x'.repeat(100), 'x'.repeat(10), ...extra),
    },
    {
      name: 'pieceFloorGuard',
      call: (...extra) => anyArgs(pieceFloorGuard)('x'.repeat(100), 'x'.repeat(10), ...extra),
    },
    {
      name: 'protectedRangeGuard',
      call: (...extra) => anyArgs(protectedRangeGuard)(0, 5, [{ start: 0, end: 10, kind: 'quotation' }], ...extra),
    },
    { name: 'charCapGuard', call: (...extra) => anyArgs(charCapGuard)('x'.repeat(200), 100, ...extra) },
    {
      name: 'sanitisationParityGuard',
      call: (...extra) => anyArgs(sanitisationParityGuard)('a  b', 'a b', ...extra),
    },
    {
      name: 'deterministicAllowanceGuard',
      call: (...extra) => anyArgs(deterministicAllowanceGuard)('x'.repeat(100), 'x', 5, ...extra),
    },
  ]

  const EXTRA_ARGUMENTS: unknown[][] = [
    [],
    [true],
    [false],
    [{ override: true }],
    [{ relaxFloor: true }],
    [{ trustedCaller: true }],
    [{ force: true }, true],
    [undefined, null, true],
  ]

  it.each(failing)('$name refuses under every argument combination', ({ call }) => {
    for (const extra of EXTRA_ARGUMENTS) {
      expect(call(...extra).ok).toBe(false)
    }
  })

  it('no guard signature declares an options parameter beyond its operands', () => {
    // NOT `Function.length` — it stops counting at the first parameter with a default, so a
    // `opts: {...} = {}` bypass bag is invisible to it and the arity backstop passed against the
    // very mutation it exists to catch. Read the real parameter list instead.
    const parameterList = (fn: unknown): string[] => {
      const src = String(fn)
      const open = src.indexOf('(')
      let depth = 0
      let close = -1
      for (let i = open; i < src.length; i++) {
        if (src[i] === '(') depth++
        else if (src[i] === ')') {
          depth--
          if (depth === 0) { close = i; break }
        }
      }
      return src
        .slice(open + 1, close)
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
    }

    const expected: Array<[unknown, number, string]> = [
      [factGuard, 2, 'factGuard'],
      [linkGuard, 2, 'linkGuard'],
      [sentenceFloorGuard, 2, 'sentenceFloorGuard'],
      [pieceFloorGuard, 2, 'pieceFloorGuard'],
      [sanitisationParityGuard, 2, 'sanitisationParityGuard'],
      [protectedRangeGuard, 3, 'protectedRangeGuard'],
      [deterministicAllowanceGuard, 3, 'deterministicAllowanceGuard'],
      [charCapGuard, 2, 'charCapGuard'],
    ]
    for (const [fn, arity, name] of expected) {
      const params = parameterList(fn)
      expect(params, `${name} declares ${params.length} parameters: ${params.join(' | ')}`).toHaveLength(arity)
      // And none of them is a defaulted bag, whatever it is called.
      for (const p of params) expect(p, `${name}: ${p}`).not.toMatch(/=/)
    }
  })

  it('no guard result type carries a bypass field', () => {
    const v = factGuard('cut of RM10bn', 'cut of RM15bn')
    expect(Object.keys(v).sort()).toEqual(['ok', 'recorded', 'refusals'])
  })
})

describe('combineVerdicts', () => {
  it('fails if any part fails, and accumulates every refusal', () => {
    const combined = combineVerdicts(
      factGuard('cut of RM10bn', 'cut of RM15bn'),
      linkGuard('plain', 'see https://x.example.com'),
      charCapGuard('short', 100),
    )
    expect(combined.ok).toBe(false)
    expect(combined.refusals.length).toBeGreaterThanOrEqual(2)
  })

  it('passes when every part passes', () => {
    expect(combineVerdicts(charCapGuard('short', 100), linkGuard('a', 'b')).ok).toBe(true)
  })
})
