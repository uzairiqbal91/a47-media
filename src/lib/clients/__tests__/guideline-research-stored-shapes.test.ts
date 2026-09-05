import { describe, expect, it } from 'vitest'

import { researchPromptBlock, type BrandResearch } from '../guideline-research'
import { parseStoredVisualIdentity } from '@/lib/ingest/visual-identity'

/**
 * ENG-477 — the crash that stranded a live client at the rules step.
 *
 * **What happened.** `brand_kits.visual_identity` is jsonb. `buildBrandResearchForWorkspace` CAST
 * the column to `VisualIdentity` instead of parsing it, so TypeScript believed
 * `palette: string[]` for a row that had no `palette` key at all. `researchPromptBlock` then read
 * `v.palette.length` and threw:
 *
 *     Cannot read properties of undefined (reading 'length')
 *
 * The guideline workflow catches everything and writes `err.message` to
 * `guideline_regen_runs.failure_reason`; the onboarding board renders that verbatim. So the
 * operator saw a raw JavaScript error, the editorial rules never generated, and onboarding could
 * not continue — with nothing on screen anyone could act on.
 *
 * **Measured on prod, 2026-09-01: 4 of 14 stored visual identities have neither `palette` nor
 * `subjects`.** One of them is Shahroz Personal Branding, a live client. This was not an edge case
 * waiting to happen; it was already happening to 29% of them.
 *
 * The fixtures below are the real shapes, taken from that census.
 */

/** The prod shape with exactly one key — three of the four bad rows look like this. */
const ONE_KEY_BLOB = { style_reference_asset_ids: [] }

/** The prod shape with six keys and still no palette/subjects — Shahroz Personal Branding. */
const SIX_KEY_BLOB = {
  typography: 'Clean sans-serif, tight tracking',
  composition: 'Centred subject, generous margins',
  mood: 'Confident, direct',
  photography_style: 'Natural light portraits',
  style_reference_asset_ids: [],
  style_reference_complete: true,
}

describe('the stored blob that used to crash the rules step', () => {
  it('does not throw on a visual identity with no palette and no subjects', () => {
    const parsed = parseStoredVisualIdentity(SIX_KEY_BLOB)
    expect(parsed).not.toBeNull()

    const research: BrandResearch = { visualIdentity: parsed }

    // The whole bug, in one assertion: this line used to throw.
    expect(() => researchPromptBlock(research)).not.toThrow()
  })

  it('does not throw on the one-key blob either', () => {
    const research: BrandResearch = { visualIdentity: parseStoredVisualIdentity(ONE_KEY_BLOB) }

    expect(() => researchPromptBlock(research)).not.toThrow()
  })

  it('still says everything the row DID have', () => {
    const research: BrandResearch = { visualIdentity: parseStoredVisualIdentity(SIX_KEY_BLOB) }
    const block = researchPromptBlock(research)

    // The fix must not quietly drop the fields that were present — the point is to render what the
    // brand actually gave us, not to render nothing safely.
    expect(block).toContain('Clean sans-serif')
    expect(block).toContain('Confident, direct')
    expect(block).toContain('Natural light portraits')
    // And it omits the absent ones rather than printing an empty label.
    expect(block).not.toContain('Palette:')
    expect(block).not.toContain('Recurring subjects:')
  })

  it('survives a blob whose arrays are the WRONG TYPE, not just missing', () => {
    // jsonb will happily hold a string where the type says string[]. `.length` on a string does not
    // throw — it silently yields a character count, which would render "Palette: T,o,r,c,h".
    const research = {
      visualIdentity: { palette: 'not-an-array', subjects: null },
    } as unknown as BrandResearch

    expect(() => researchPromptBlock(research)).not.toThrow()
    expect(researchPromptBlock(research)).not.toContain('Palette:')
  })

  it('survives a website signal with no colours or fonts', () => {
    const research = {
      website: { url: 'https://torchlight.ai', title: 'Torchlight AI' },
    } as unknown as BrandResearch

    expect(() => researchPromptBlock(research)).not.toThrow()
    expect(researchPromptBlock(research)).toContain('Torchlight AI')
  })

  it('renders arrays normally when they ARE there', () => {
    const research: BrandResearch = {
      visualIdentity: parseStoredVisualIdentity({
        palette: ['#B8451E', '#1A1A1A'],
        subjects: ['product', 'people'],
      }),
    }
    const block = researchPromptBlock(research)

    expect(block).toContain('Palette: #B8451E, #1A1A1A')
    expect(block).toContain('Recurring subjects: product, people')
  })
})

describe('parseStoredVisualIdentity', () => {
  it('fills the missing arrays from the schema defaults', () => {
    const parsed = parseStoredVisualIdentity(SIX_KEY_BLOB)

    expect(parsed?.palette).toEqual([])
    expect(parsed?.subjects).toEqual([])
  })

  it('returns null for a blob that is not an object at all', () => {
    // The caller then behaves exactly as for a workspace never scraped — a supported, tested path,
    // rather than a half-populated object that fails somewhere further downstream.
    expect(parseStoredVisualIdentity(null)).toBeNull()
    expect(parseStoredVisualIdentity('a string')).toBeNull()
    expect(parseStoredVisualIdentity(undefined)).toBeNull()
  })
})
