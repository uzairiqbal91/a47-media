/**
 * ENG-1755 — the heading and body faces a style round plans with. A role the brand chose keeps its
 * font. A role with no choice gets a fixed, deliberate face: the brand's own description when it
 * names a family or a kind of type, else Bebas Neue for headlines (what every round used so far)
 * and a readable sans for body text, never a condensed display face. The same brand always gets
 * the same pair, whatever order the catalog rows come back in.
 *
 * Uploaded fonts are not used here yet: the set's plan stores catalog ids only (ENG-1552).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type CatalogFace = {
  id: string
  family_name: string
  category: string
  font_weight: number
  font_style: string
}

export type RoundFonts = { heading: CatalogFace; body: CatalogFace }

type Kind = 'serif' | 'condensed_sans' | 'sans'

const HEADING_DEFAULTS: Record<Kind, string[]> = {
  condensed_sans: ['Bebas Neue', 'Oswald', 'Anton', 'Barlow Condensed'],
  serif: ['Newsreader', 'Source Serif 4', 'Playfair Display', 'Libre Baskerville'],
  sans: ['Montserrat', 'Archivo', 'Inter', 'Roboto'],
}
const BODY_DEFAULTS: Record<Kind, string[]> = {
  condensed_sans: ['Inter', 'Roboto', 'Open Sans', 'Montserrat'],
  serif: ['Source Serif 4', 'Newsreader', 'Inter'],
  sans: ['Inter', 'Roboto', 'Open Sans', 'Montserrat'],
}
const BODY_KINDS = new Set(['sans', 'serif'])
const HEADING_WEIGHT = 700
const BODY_WEIGHT = 400

const KIND_WORDS: Array<[Kind, RegExp]> = [
  ['condensed_sans', /condensed|compressed|tall caps|bebas|oswald|anton/g],
  ['serif', /serif/g],
  ['sans', /\bsans\b|grotesk|geometric/g],
]
const HEADING_WORDS = /headline|heading|title|display|header/
const BODY_WORDS = /\bbody\b|\bcopy\b|\btext\b|paragraph/
const NEGATION = /\b(no|not|avoid|without|never)\b[^,;.]{0,20}$/

/** The kind of type a phrase names first, ignoring a negated one ("no condensed fonts"). */
function kindOf(phrase: string): Kind | null {
  // "sans-serif" says sans: only a serif that is not part of it counts.
  const text = phrase.replace(/sans[\s-]?serifs?/g, 'sans')
  let best: { kind: Kind; at: number } | null = null
  for (const [kind, pattern] of KIND_WORDS) {
    for (const match of text.matchAll(pattern)) {
      if (NEGATION.test(text.slice(0, match.index))) continue
      if (!best || match.index < best.at) best = { kind, at: match.index }
      break
    }
  }
  return best?.kind ?? null
}

/** The longest family name the phrase names as whole words ("Roboto Condensed" before "Roboto"). */
function familyIn(phrase: string, families: readonly string[]): string | null {
  return [...families].sort((a, b) => b.length - a.length).find((name) =>
    new RegExp(`(^|[^a-z0-9])${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(phrase)) ?? null
}

export type TypographyReading = { headingFamily: string | null; headingKind: Kind | null; bodyFamily: string | null; bodyKind: Kind | null }

/**
 * What the brand's description says, phrase by phrase: a phrase about headlines sets the heading,
 * one about body text sets the body, and a phrase about neither counts for the heading.
 */
export function readTypography(hint: string | null | undefined, families: readonly string[] = []): TypographyReading {
  const out: TypographyReading = { headingFamily: null, headingKind: null, bodyFamily: null, bodyKind: null }
  let general: { family: string | null; kind: Kind | null } = { family: null, kind: null }
  for (const phrase of (hint ?? '').toLowerCase().split(/[,;.\n]|\bwith\b|\bwhile\b|\bplus\b|\band\b/)) {
    const family = familyIn(phrase, families)
    const kind = kindOf(phrase)
    if (HEADING_WORDS.test(phrase)) {
      out.headingFamily ??= family
      out.headingKind ??= kind
    } else if (BODY_WORDS.test(phrase)) {
      out.bodyFamily ??= family
      out.bodyKind ??= kind
    } else {
      general = { family: general.family ?? family, kind: general.kind ?? kind }
    }
  }
  out.headingFamily ??= general.family
  out.headingKind ??= general.kind
  return out
}

/** What kind of type the brand's description asks for its headlines, if it says. */
export function typographyKind(hint: string | null | undefined): Kind | null {
  return readTypography(hint).headingKind
}

/** One face per family, the weight closest to the role's (normal style first), in a fixed order. */
function facesByFamily(catalog: readonly CatalogFace[], weight: number): Map<string, CatalogFace> {
  const sorted = [...catalog].sort((a, b) =>
    a.family_name.localeCompare(b.family_name)
    || Number(a.font_style !== 'normal') - Number(b.font_style !== 'normal')
    || Math.abs(a.font_weight - weight) - Math.abs(b.font_weight - weight)
    || a.font_weight - b.font_weight
    || a.id.localeCompare(b.id))
  const out = new Map<string, CatalogFace>()
  for (const face of sorted) if (!out.has(face.family_name.toLowerCase())) out.set(face.family_name.toLowerCase(), face)
  return out
}

function firstOf(families: Map<string, CatalogFace>, names: readonly string[], skip?: string): CatalogFace | null {
  for (const name of names) {
    const face = families.get(name.toLowerCase())
    if (face && face.family_name !== skip) return face
  }
  return null
}

/** The faces a round plans with. Null when the catalog has no active face at all. */
export function pickRoundFonts(input: {
  catalog: readonly CatalogFace[]
  selections: ReadonlyMap<string, string | null>
  typography?: string | null
}): RoundFonts | null {
  if (input.catalog.length === 0) return null
  const byId = new Map(input.catalog.map((face) => [face.id, face]))
  const headingFaces = facesByFamily(input.catalog, HEADING_WEIGHT)
  const bodyFaces = facesByFamily(input.catalog, BODY_WEIGHT)
  const said = readTypography(input.typography, [...headingFaces.values()].map((face) => face.family_name))

  const chosenHeading = byId.get(input.selections.get('heading') ?? '')
  const heading = chosenHeading
    ?? (said.headingFamily ? firstOf(headingFaces, [said.headingFamily]) : null)
    ?? firstOf(headingFaces, HEADING_DEFAULTS[said.headingKind ?? 'condensed_sans'])
    ?? [...headingFaces.values()][0]!

  const chosenBody = byId.get(input.selections.get('body') ?? '')
  const headingKind: Kind = heading.category === 'serif' ? 'serif' : heading.category === 'sans' ? 'sans' : 'condensed_sans'
  // A body kind the description asks for (never condensed), else one that suits the headline.
  const bodyKind: Kind = said.bodyKind === 'serif' || said.bodyKind === 'sans' ? said.bodyKind : headingKind
  const body = chosenBody
    ?? (said.bodyFamily ? firstOf(bodyFaces, [said.bodyFamily], heading.family_name) : null)
    ?? firstOf(bodyFaces, BODY_DEFAULTS[bodyKind], heading.family_name)
    ?? [...bodyFaces.values()].find((face) => BODY_KINDS.has(face.category) && face.family_name !== heading.family_name)
    ?? [...bodyFaces.values()].find((face) => face.family_name !== heading.family_name)
    ?? heading
  return { heading, body }
}

/** The brand's chosen fonts and every active catalog face, then {@link pickRoundFonts}. */
export async function loadRoundFonts(
  service: SupabaseClient,
  input: { brandKitId: string; workspaceId: string; typography: string | null },
): Promise<RoundFonts | null> {
  const { data: catalog, error } = await service
    .from('system_font_catalog')
    .select('id, family_name, category, font_weight, font_style')
    .eq('status', 'active')
    .order('family_name')
    .order('font_weight')
    .limit(1000)
  if (error) throw new Error(`style generations: could not read fonts: ${error.message}`)
  const { data: selections } = await service
    .from('brand_kit_font_selections')
    .select('role, system_font_id')
    .eq('brand_kit_id', input.brandKitId)
    .eq('client_workspace_id', input.workspaceId)
  return pickRoundFonts({
    catalog: (catalog ?? []) as CatalogFace[],
    selections: new Map(((selections ?? []) as Array<{ role: string; system_font_id: string | null }>).map((row) => [row.role, row.system_font_id])),
    typography: input.typography,
  })
}
