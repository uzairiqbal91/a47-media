/**
 * ENG-980 PR 3 — Brand Kit "What we can say about ourselves": validated on write, read leniently,
 * told to every writer, and the only claims about the brand a scheduled run may make.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import {
  brandKitClaimsBlock,
  claimsCarriedExactly,
  labelledKitClaims,
  loadBrandClaimContext,
  loadBrandKitClaims,
  parseBrandKitClaims,
  readBrandKitClaims,
} from '@/lib/brand/brand-kit-claims'

const T10 = { brandNames: ['Torchlight 10'], regulated: false }

describe('the list, written and read', () => {
  it('a write is cleaned, de-duplicated, and refused (never coerced) when malformed', () => {
    expect(parseBrandKitClaims(['  We make the best coffee in Dubai. ', '', 'we make the best coffee in dubai.', 'Our app is free.']))
      .toEqual(['We make the best coffee in Dubai.', 'Our app is free.'])
    expect(() => parseBrandKitClaims('We are great')).toThrow(/list/)
    expect(() => parseBrandKitClaims([7])).toThrow(/list/)
    expect(() => parseBrandKitClaims(['x'.repeat(301)])).toThrow(/300/)
    expect(() => parseBrandKitClaims(Array.from({ length: 31 }, (_, i) => `We do thing ${i}.`))).toThrow(/30/)
  })

  it('a stored list is read leniently', () => {
    expect(readBrandKitClaims(['We roast daily.', 3, '  '])).toEqual(['We roast daily.'])
    expect(readBrandKitClaims(null)).toEqual([])
  })
})

describe('which kit claims may be labelled (and skipped by the claim check)', () => {
  it('the brand speaking about itself, minus the always-checked list; a regulated client none', () => {
    const kit = [
      'We make the best coffee in Dubai.',
      'Torchlight 10 turns a news story into a carousel in under ten minutes.',
      'We offer guaranteed returns.',
      'Our coffee is better than Starbucks.',
      'The best coffee in Dubai.',
    ]
    expect(labelledKitClaims(kit, T10)).toEqual([
      'We make the best coffee in Dubai.',
      'Torchlight 10 turns a news story into a carousel in under ten minutes.',
    ])
    expect(labelledKitClaims(kit, { ...T10, regulated: true })).toEqual([])
  })

  it('a copy carries a claim only word for word (punctuation and spacing aside)', () => {
    const claim = 'We make the best coffee in Dubai.'
    expect(claimsCarriedExactly('Fresh daily.\nWe make the best  coffee in Dubai', [claim])).toEqual([claim])
    expect(claimsCarriedExactly('We make the best coffee in all of Dubai.', [claim])).toEqual([])
  })
})

describe('every writer is told the list', () => {
  it('the block names each claim and forbids any other claim about the brand', () => {
    const block = brandKitClaimsBlock(['We make the best coffee in Dubai.'])
    expect(block).toContain('## WHAT WE CAN SAY ABOUT OURSELVES')
    expect(block).toContain('- We make the best coffee in Dubai.')
    // Never forbids the operator's own words (a chat request supersedes brand defaults).
    expect(block).toMatch(/Never invent any other claim about the brand.*not here or in the operator's own words/)
    expect(brandKitClaimsBlock([])).toBe('')
  })

  it('prepareRun puts it in the run\'s brand context (every path); the pipeline counts its words as given', () => {
    const orchestrator = readFileSync(join(process.cwd(), 'src/lib/automation/orchestrator.ts'), 'utf8')
    // Only the claims that may be labelled are offered, and only they count as given (PR 3 review).
    expect(orchestrator).toContain('brandKitClaimsBlock(kitContext ? labelledKitClaims(kitContext.kitClaims,')
    const pipeline = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
    const pool = pipeline.slice(pipeline.indexOf('await enforceSourceNumbers('), pipeline.indexOf('await enforceLessonsOnCarouselCopy('))
    expect(pool).toContain('.concat(kitBrandClaims.map((claim) => claim.text))')
  })
})

function client(tables: Record<string, { data: unknown; error: unknown } | 'throw'>) {
  return {
    from: vi.fn((table: string) => {
      const result = tables[table] ?? { data: null, error: null }
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => {
          if (result === 'throw') throw new Error('offline')
          return result
        },
      }
      return query
    }),
  } as never
}

describe('reading the kit and the brand context', () => {
  it('reads the workspace\'s kit; a failed read (or no column yet) is no list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const kit = { data: { name: 'Torchlight 10', brand_kits: { brand_claims: ['We roast daily.'] } }, error: null }
    expect(await loadBrandKitClaims(client({ client_workspaces: kit }), 'ws-1')).toEqual(['We roast daily.'])
    expect(await loadBrandKitClaims(client({ client_workspaces: { data: null, error: { message: 'column does not exist' } } }), 'ws-1')).toEqual([])
    expect(await loadBrandKitClaims(client({ client_workspaces: 'throw' }), 'ws-1')).toEqual([])
    expect(await loadBrandKitClaims(client({}), null)).toEqual([])
  })

  it('the brand context: names, regulated, kit claims; a failed workspace read is regulated (fail closed)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const kit = { data: { name: 'Torchlight 10 (mirror)', brand_kits: { brand_claims: ['We roast daily.'] } }, error: null }
    expect(await loadBrandClaimContext(client({ client_workspaces: kit }), 'ws-1'))
      .toEqual({ names: ['Torchlight 10'], regulated: false, kitClaims: ['We roast daily.'] })
    expect(await loadBrandClaimContext(client({ client_workspaces: kit, compliance_workspace_config: { data: { jurisdiction: 'AE-CMA' }, error: null } }), 'ws-1'))
      .toMatchObject({ regulated: true })
    expect(await loadBrandClaimContext(client({ client_workspaces: 'throw' }), 'ws-1')).toEqual({ names: [], regulated: true, kitClaims: [] })
  })
})
