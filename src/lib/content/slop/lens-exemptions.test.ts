/**
 * ENG-126 U4 — the style declaration, its loader, and the kill switch (R10–R13, R27, KTD7).
 */
import { describe, expect, it, vi } from 'vitest'

import { CATALOGUE, patternIdsForSurface } from './catalogue'
import { FULL_AGGRESSION_CONFIG, LIVE_SLOP_CONFIG } from './config'
import {
  SLOP_FILTER_PAYLOAD_KEY,
  UnknownDeclaredPatternError,
  loadWorkspaceDeclaration,
  parseDeclaration,
  resolveRuleSet,
} from './lens-exemptions'

const full = (over: Parameters<typeof resolveRuleSet>[0]['declaration']) =>
  resolveRuleSet({ surface: 'written', declaration: over, config: FULL_AGGRESSION_CONFIG })

describe('a declaration exempts exactly what it names (R11, R12)', () => {
  it('exempts the declared rule and no other', () => {
    const resolved = full({ declared_patterns: ['em-dash'] })
    expect(resolved.declared).toEqual(['em-dash'])
    expect(resolved.patternIds).not.toContain('em-dash')
    expect(resolved.patternIds).toHaveLength(CATALOGUE.length - 1)
    expect(resolved.patternIds).toContain('banned-vocabulary')
  })

  it('gives a guideline declaring nothing the full rule set at full strength', () => {
    expect(full({}).patternIds).toHaveLength(CATALOGUE.length)
    expect(full(undefined).patternIds).toHaveLength(CATALOGUE.length)
    expect(full({ declared_patterns: [] }).patternIds).toHaveLength(CATALOGUE.length)
  })

  it('makes every pattern declarable (R13)', () => {
    for (const pattern of CATALOGUE) {
      const resolved = full({ declared_patterns: [pattern.id] })
      expect(resolved.declared, pattern.id).toEqual([pattern.id])
      expect(resolved.patternIds, pattern.id).not.toContain(pattern.id)
    }
  })

  it('two clients in one batch resolve to different sets, and neither leaks into the other', () => {
    const a = full({ declared_patterns: ['em-dash'] })
    const b = full({ declared_patterns: ['curly-quotes'] })
    expect(a.patternIds).toContain('curly-quotes')
    expect(a.patternIds).not.toContain('em-dash')
    expect(b.patternIds).toContain('em-dash')
    expect(b.patternIds).not.toContain('curly-quotes')
  })
})

describe('R10 over R13 — the unconditional carve-out', () => {
  it('keeps the disclaimer protection on the resolved set even when hedging is declared', () => {
    const declared = full({ declared_patterns: ['excessive-hedging'] })
    expect(declared.declared).toEqual(['excessive-hedging'])
    expect(declared.unconditionalProtections).toContain('compliance-disclaimer')
  })

  it('keeps it when the guideline declares nothing at all', () => {
    expect(full({}).unconditionalProtections).toContain('compliance-disclaimer')
  })
})

describe('the workspace kill switch (R27)', () => {
  it('disables every rule, with no approval transition involved', () => {
    const resolved = full({ disabled: true })
    expect(resolved.disabled).toBe(true)
    expect(resolved.patternIds).toEqual([])
  })

  it('wins over a declaration list — a disabled filter needs nobody to know which pattern complained', () => {
    const resolved = full({ disabled: true, declared_patterns: ['em-dash'] })
    expect(resolved.patternIds).toEqual([])
  })

  it('is off by default', () => {
    expect(full({}).disabled).toBe(false)
  })
})

describe('surface narrowing happens before the declaration (R15, R16)', () => {
  it('never puts a reader-only pattern in a spoken set, declared or not', () => {
    const spoken = resolveRuleSet({ surface: 'spoken', config: FULL_AGGRESSION_CONFIG })
    const readerOnly = CATALOGUE.filter((p) => p.audience === 'reader_only').map((p) => p.id)
    for (const id of readerOnly) expect(spoken.patternIds).not.toContain(id)
    expect([...spoken.patternIds].sort()).toEqual([...patternIdsForSurface('spoken')].sort())
  })

  it('does not report a reader-only pattern as "declared" on a spoken surface — it was never there', () => {
    const spoken = resolveRuleSet({
      surface: 'spoken',
      declaration: { declared_patterns: ['em-dash'] },
      config: FULL_AGGRESSION_CONFIG,
    })
    expect(spoken.declared).toEqual([])
  })
})

describe('parsing a declaration', () => {
  it('rejects an unknown pattern id loudly rather than dropping it', () => {
    expect(() => parseDeclaration({ [SLOP_FILTER_PAYLOAD_KEY]: { declared_patterns: ['em-dashes'] } })).toThrow(
      UnknownDeclaredPatternError,
    )
    expect(() => parseDeclaration({ [SLOP_FILTER_PAYLOAD_KEY]: { declared_patterns: ['em-dashes'] } })).toThrow(
      /em-dashes/,
    )
  })

  it('treats an absent key as "declares nothing"', () => {
    expect(parseDeclaration({})).toEqual({})
    expect(parseDeclaration(null)).toEqual({})
    expect(parseDeclaration({ [SLOP_FILTER_PAYLOAD_KEY]: null })).toEqual({})
  })

  it('rejects a malformed key rather than coercing it', () => {
    expect(() => parseDeclaration({ [SLOP_FILTER_PAYLOAD_KEY]: 'em-dash' })).toThrow()
    expect(() => parseDeclaration({ [SLOP_FILTER_PAYLOAD_KEY]: { declared_patterns: 'em-dash' } })).toThrow()
  })

  it('carries no rate — OQ3 resolved: the key names the pattern only', () => {
    const parsed = parseDeclaration({
      [SLOP_FILTER_PAYLOAD_KEY]: { declared_patterns: ['em-dash'], max_per_1000: 4 },
    })
    expect(parsed).not.toHaveProperty('max_per_1000')
    expect(parsed.declared_patterns).toEqual(['em-dash'])
  })
})

describe('the loader reads the approved version, from server-owned state (KTD7)', () => {
  /** Minimal stand-in for the two queries `getCurrentApprovedVersion` makes. */
  const clientFor = (rows: { guidelineId?: string; currentApproved?: unknown; fallback?: unknown }) => {
    const calls: Array<Record<string, unknown>> = []
    const client = {
      from(table: string) {
        const state: Record<string, unknown> = { table }
        calls.push(state)
        const builder = {
          select() {
            return builder
          },
          eq(column: string, value: unknown) {
            state[`eq:${column}`] = value
            return builder
          },
          is() {
            return builder
          },
          order() {
            return builder
          },
          limit() {
            return builder
          },
          maybeSingle() {
            if (table === 'editorial_guidelines') {
              return Promise.resolve({ data: rows.guidelineId ? { id: rows.guidelineId } : null, error: null })
            }
            if (state['eq:is_current'] === true) {
              return Promise.resolve({ data: rows.currentApproved ?? null, error: null })
            }
            return Promise.resolve({ data: rows.fallback ?? null, error: null })
          },
        }
        return builder
      },
    }
    return { client, calls }
  }

  it('reads the declaration off the current approved version', async () => {
    const { client } = clientFor({
      guidelineId: 'g1',
      currentApproved: {
        is_approved: true,
        json_payload: { [SLOP_FILTER_PAYLOAD_KEY]: { declared_patterns: ['em-dash'] } },
      },
    })
    const declaration = await loadWorkspaceDeclaration(client as never, 'ws-1')
    expect(declaration.declared_patterns).toEqual(['em-dash'])
  })

  it('ignores a DRAFT’s declaration — only an approved version counts', async () => {
    // `getCurrentApprovedVersion` filters on is_approved, so a draft row is never returned. With no
    // approved version the workspace gets the full ruleset, which is R12's default.
    const { client } = clientFor({ guidelineId: 'g1' })
    expect(await loadWorkspaceDeclaration(client as never, 'ws-1')).toEqual({})
    expect(full(await loadWorkspaceDeclaration(client as never, 'ws-1')).patternIds).toHaveLength(CATALOGUE.length)
  })

  it('returns "declares nothing" when the workspace has no guideline at all', async () => {
    const { client } = clientFor({})
    expect(await loadWorkspaceDeclaration(client as never, 'ws-1')).toEqual({})
  })

  it('queries by the workspace id it was given and by nothing else — no request field reaches it', async () => {
    const { client, calls } = clientFor({ guidelineId: 'g1' })
    await loadWorkspaceDeclaration(client as never, 'ws-server-owned')
    const guidelineLookup = calls.find((c) => c.table === 'editorial_guidelines')
    expect(guidelineLookup?.['eq:client_workspace_id']).toBe('ws-server-owned')
    // The signature accepts an id and a client. There is no options object through which a caller
    // could pass a workspace hint from a request body.
    expect(loadWorkspaceDeclaration.length).toBe(2)
  })

  it('propagates an unknown declared pattern as a throw, not as an empty exemption', async () => {
    const { client } = clientFor({
      guidelineId: 'g1',
      currentApproved: { json_payload: { [SLOP_FILTER_PAYLOAD_KEY]: { declared_patterns: ['nope'] } } },
    })
    await expect(loadWorkspaceDeclaration(client as never, 'ws-1')).rejects.toThrow(UnknownDeclaredPatternError)
  })
})

describe('no input can turn a rule set back on', () => {
  it('accepts no override-shaped option, behaviorally', () => {
    // Every combination of every option the signature accepts, against a disabled workspace.
    for (const surface of ['written', 'spoken'] as const) {
      for (const config of [undefined, FULL_AGGRESSION_CONFIG]) {
        for (const declared of [undefined, [], ['em-dash']]) {
          const resolved = resolveRuleSet({
            surface,
            config,
            declaration: { disabled: true, ...(declared ? { declared_patterns: declared } : {}) },
          })
          expect(resolved.patternIds).toEqual([])
          expect(resolved.disabled).toBe(true)
        }
      }
    }
  })
})

describe('mocks stay honest', () => {
  it('does not leave a spy installed', () => {
    vi.restoreAllMocks()
    expect(true).toBe(true)
  })
})

describe('ENG-447 (KTD7) — a declared emoji-in-heading declares emoji-anywhere too', () => {
  /**
   * ENG-447 split one emoji rule into two ids. A masthead that declared `emoji-in-heading` said
   * "we use emoji" at a time when that was the only emoji id there was; honouring the letter of
   * the old declaration after the split would silently WITHDRAW the half of their exemption that
   * covers body text — an edit to a client's prose that they had already told us not to make.
   *
   * The mirror runs at parse time rather than at resolve time so the record's `declaredPatterns`
   * lists both ids: the operator reading the record after a complaint needs to see what was
   * actually exempted, not what the payload happened to spell.
   */
  it('AE5: declaring the heading id exempts body emoji as well, and records both ids', () => {
    const declaration = parseDeclaration({
      [SLOP_FILTER_PAYLOAD_KEY]: { declared_patterns: ['emoji-in-heading'] },
    })
    expect([...(declaration.declared_patterns ?? [])].sort()).toEqual(['emoji-anywhere', 'emoji-in-heading'])

    const resolved = resolveRuleSet({ surface: 'written', declaration, config: LIVE_SLOP_CONFIG })
    expect(resolved.declared).toContain('emoji-anywhere')
    expect(resolved.declared).toContain('emoji-in-heading')
    expect(resolved.patternIds).not.toContain('emoji-anywhere')
  })

  it('declaring only emoji-anywhere exempts body and heading alike', () => {
    // The other direction needs no mirror in the payload — `emoji-anywhere` is the broader
    // statement — but the rule set must still drop both, or a workspace that declared the new id
    // would keep losing heading emoji for a reason nobody could explain from the payload.
    const declaration = parseDeclaration({
      [SLOP_FILTER_PAYLOAD_KEY]: { declared_patterns: ['emoji-anywhere'] },
    })
    const resolved = resolveRuleSet({ surface: 'written', declaration, config: LIVE_SLOP_CONFIG })
    expect(resolved.patternIds).not.toContain('emoji-anywhere')
    expect(resolved.patternIds).not.toContain('emoji-in-heading')
  })

  it('mirrors nothing when neither emoji id is declared', () => {
    const declaration = parseDeclaration({
      [SLOP_FILTER_PAYLOAD_KEY]: { declared_patterns: ['em-dash'] },
    })
    expect(declaration.declared_patterns).toEqual(['em-dash'])
  })
})
