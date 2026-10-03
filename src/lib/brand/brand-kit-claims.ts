import type { SupabaseClient } from '@supabase/supabase-js'

import { brandNamesFor, brandSentences, readBrandClaimsIn } from '@/lib/content/brand-claims'
import { passageWords } from '@/lib/content/carousel-copy-meaning'

/**
 * ENG-980 (PR 3) — Brand Kit "What we can say about ourselves" (`brand_kits.brand_claims`).
 *
 * Andre's decision 5: a scheduled run may use only these claims about the brand, because a person
 * approved them when adding them; it follows the client's normal approval setting. Staff write the
 * list in Brand Setup; the server reads it:
 *  - the writer is told it (`brandKitClaimsBlock`, in the run's brand context) on every path;
 *  - ENG-987's invention check counts its words as given, so "best" from the list is no invention;
 *  - a sentence of the copy that IS one of its claims is labelled "Brand claim" for the team, and the
 *    publish-time claim check skips it. Every other sentence is judged as before.
 * A claim on the list about a competitor, health, money or the law, or any claim of a regulated
 * client, is never labelled: it stays checked (`labelledKitClaims`).
 */

export const BRAND_KIT_CLAIMS_MAX = 30
export const BRAND_KIT_CLAIM_MAX_CHARS = 300

const clean = (value: string): string => value.replace(/\s+/g, ' ').trim()

/** The list as a person submitted it, validated for the write: refused (never coerced) when malformed. */
export function parseBrandKitClaims(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new Error('brand_claims must be a list of sentences')
  const claims: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') throw new Error('brand_claims must be a list of sentences')
    const text = clean(entry)
    if (!text) continue
    if (text.length > BRAND_KIT_CLAIM_MAX_CHARS) {
      throw new Error(`Each claim must be at most ${BRAND_KIT_CLAIM_MAX_CHARS} characters`)
    }
    if (!claims.some((claim) => claim.toLocaleLowerCase() === text.toLocaleLowerCase())) claims.push(text)
  }
  if (claims.length > BRAND_KIT_CLAIMS_MAX) throw new Error(`At most ${BRAND_KIT_CLAIMS_MAX} claims`)
  return claims
}

/** The stored list, read leniently: strings only, cleaned, bounded. */
export function readBrandKitClaims(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map(clean)
    .filter(Boolean)
    .map((claim) => claim.slice(0, BRAND_KIT_CLAIM_MAX_CHARS))
    .slice(0, BRAND_KIT_CLAIMS_MAX)
}

/**
 * The kit's claims that may be labelled (and skipped by the claim check): each must be the brand
 * speaking about itself and not on the always-checked list. Regulated: none.
 */
export function labelledKitClaims(claims: readonly string[], context: { brandNames: readonly string[]; regulated: boolean }): string[] {
  if (claims.length === 0 || context.regulated) return []
  return readBrandClaimsIn(claims.join('\n'), { operatorWords: '', kitClaims: claims, brandNames: context.brandNames, regulated: false })
    .claims.map((claim) => claim.text)
}

/** The sentences of a text that ARE one of these claims (words exactly, punctuation and spacing aside). */
export function claimsCarriedExactly(text: string, claims: readonly string[]): string[] {
  const sentences = new Set(brandSentences(text).map((sentence) => passageWords(sentence).join(' ')))
  return claims.filter((claim) => sentences.has(passageWords(claim).join(' ')))
}

/** The block every writer reads (the run's brand context): what the brand may say about itself. */
export function brandKitClaimsBlock(claims: readonly string[]): string {
  if (claims.length === 0) return ''
  return [
    '## WHAT WE CAN SAY ABOUT OURSELVES',
    '',
    'The brand approved these claims about itself. When the piece speaks about the brand, you may use one of them, '
    + 'word for word. Never invent any other claim about the brand: no superlative, ranking, award or figure that is '
    + 'not here or in the operator\'s own words.',
    '',
    ...claims.map((claim) => `- ${claim}`),
  ].join('\n')
}

export interface BrandClaimContextLoaded {
  /** The names the brand goes by (`brandNamesFor` of the workspace's name). */
  names: string[]
  /**
   * Every claim stays checked: a regulated client (a compliance jurisdiction) OR a Brand Kit marked
   * "Always check brand claims" (`brand_kits.brand_claims_always_checked`). True when it could not be
   * read (fail closed).
   */
  regulated: boolean
  /** ENG-980 PR 3 — the Brand Kit's approved claims; empty when there are none or they could not be read. */
  kitClaims: string[]
}

/**
 * ENG-980 — what decides whether the operator's words about the brand may be labelled: its names, and
 * whether every claim stays checked. A failed read is "always checked" (nothing labelled, everything
 * checked as before), never an open door.
 *
 * Andre's decision 2 (2 Oct): everything is checked for regulated clients (Aurum, Daman). A compliance
 * jurisdiction also switches on the compliance-approval workflow, so a client that is regulated for
 * claims only (Aurum) carries the narrower Brand Kit switch instead. Only this decision reads it — the
 * compliance workflow (`isRegulatedWorkspace`) does not.
 */
export async function loadBrandClaimContext(client: SupabaseClient, workspaceId: string): Promise<BrandClaimContextLoaded> {
  try {
    const [workspace, compliance] = await Promise.all([
      client
        .from('client_workspaces')
        .select('name, brand_kits!client_workspaces_brand_kit_id_fkey ( brand_claims, brand_claims_always_checked )')
        .eq('id', workspaceId)
        .maybeSingle(),
      client.from('compliance_workspace_config').select('jurisdiction').eq('client_workspace_id', workspaceId).maybeSingle(),
    ])
    if (workspace.error || compliance.error) throw new Error((workspace.error ?? compliance.error)?.message)
    const row = workspace.data as { name?: string | null; brand_kits?: unknown } | null
    const kit = (Array.isArray(row?.brand_kits) ? row?.brand_kits[0] : row?.brand_kits) as
      | { brand_claims?: unknown; brand_claims_always_checked?: unknown }
      | null
      | undefined
    const jurisdiction = Boolean((compliance.data as { jurisdiction?: string | null } | null)?.jurisdiction)
    return {
      names: brandNamesFor(row?.name),
      regulated: jurisdiction || kit?.brand_claims_always_checked === true,
      kitClaims: readBrandKitClaims(kit?.brand_claims),
    }
  } catch (err) {
    console.error('[brand-claims] brand context could not be read; nothing is labelled', err instanceof Error ? err.message : err)
    return { names: [], regulated: true, kitClaims: [] }
  }
}
