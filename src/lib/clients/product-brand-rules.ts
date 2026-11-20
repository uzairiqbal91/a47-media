/**
 * ENG-2209 — the Rules of a PRODUCT brand (a brand made in chat with `add_brand`).
 *
 * A brand made in chat sells something: candles, coffee, pet food. Its rules were built from the
 * newsroom template, so Fish's five production brands (Kettle & Co, Proof & Crumb, Everflask, Hush
 * Patch, Lick & Purr) were told "Minimum independent sources per story: 2" and "Political alignment:
 * None". Andre's decision (19 Nov): a brand made in chat gets product rules; a newsroom client set up
 * in Mission Control keeps today's rules, unchanged.
 *
 * ─── The signal ───
 *
 * `client_workspaces.origin = 'chat'` (ENG-2109). Only `create_brand_workspace` writes it and a
 * trigger refuses any other write, so it cannot change after the brand is made. A real A47 client a
 * staff member adds in chat is 'mission_control' and keeps the newsroom rules.
 *
 * ─── How a payload says which rules it is ───
 *
 * A product rulebook carries `rules_template: 'product'` at the top of its `json_payload`. Every
 * renderer, the approval, the editor and the saver pick their section list from that tag through
 * `rulesSpecForPayload`, so a product rulebook renders, approves and saves as one wherever it is
 * touched. A payload without the tag (every newsroom rulebook, and every chat rulebook built before
 * this change) is newsroom rules, and gets exactly the list it always had.
 *
 * ─── What replaces what ───
 *
 * Dropped: minimum independent sources, anonymous sources and corrections (§9), sponsor topics,
 * political alignment and conflicts of interest (§10), ignore regions (§4), and every master-lens or
 * newsroom wording. Added: claims about the product, prices and offers, how to mention competitors,
 * and words to avoid. Kept, under plain titles: topics to stay away from (§3's field), when a person
 * must check (§14), standing guidance (§15), competitor names (§17) and company facts (§20). Voice,
 * tone and audience stay in the voice guide, as they do for every brand.
 */
import {
  EDITORIAL_GUIDELINE_SECTION_SPEC,
  type SectionDescriptor,
} from './editorial-guideline-schema'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  isConfirmedMarker,
  type EditorialGuidelineFieldValueWithMarker,
  type EditorialGuidelinePayload,
  type StatusMarker,
} from './editorial-guideline-types'

export const PRODUCT_RULES_TEMPLATE = 'product' as const

/** The tag a product rulebook carries on its `json_payload`. */
export const RULES_TEMPLATE_KEY = 'rules_template' as const

export const PRODUCT_CLAIMS_RULE =
  'Only make claims about the product that the brand\'s own information supports. Never invent '
  + 'results, ingredients, materials, certifications, awards, reviews, health or safety benefits, '
  + 'or comparisons.'

export const PRODUCT_OFFERS_RULE =
  'Mention a price, offer, discount, free gift or deadline only when the brand gave it. Never '
  + 'invent one, and never change its amount or its end date.'

export const PRODUCT_COMPETITOR_RULE =
  'Never put down a competitor. Name one only when there is a fair, true reason the brand\'s own '
  + 'information supports; otherwise talk about the brand\'s own product, not theirs.'

const PRODUCT_CLAIMS: SectionDescriptor = {
  id: 'product_claims',
  number: '1',
  title: 'Claims about the product',
  kind: 'editable',
  fields: [
    {
      key: 'product_claims.rule',
      label: 'The rule',
      control: 'free_text',
      helperText: 'What the writer may say about the product, and what it must never make up.',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'product_claims.supported_claims',
      label: 'Claims the brand\'s own information supports',
      control: 'multi_string_list',
      helperText: 'One per line, each taken from what the brand said about itself.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
  ],
}

const PRODUCT_OFFERS: SectionDescriptor = {
  id: 'product_offers',
  number: '2',
  title: 'Prices, offers and discounts',
  kind: 'editable',
  fields: [
    {
      key: 'product_offers.rule',
      label: 'The rule',
      control: 'free_text',
      defaultMarker: 'DEFAULT_APPLIED',
    },
    {
      key: 'product_offers.known_offers',
      label: 'Prices and offers the brand gave',
      control: 'multi_string_list',
      helperText: 'Only what the brand stated. Leave empty when it stated none.',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
  ],
}

const PRODUCT_COMPETITORS: SectionDescriptor = {
  id: 'product_competitors',
  number: '3',
  title: 'Mentioning competitors',
  kind: 'editable',
  fields: [
    {
      key: 'product_competitors.rule',
      label: 'The rule',
      control: 'free_text',
      defaultMarker: 'DEFAULT_APPLIED',
    },
  ],
}

const PRODUCT_COMPETITOR_NAMES: SectionDescriptor = {
  // The same payload key as the newsroom §17, so the competitor research carry and normalisation
  // (`guideline-research.ts`) keep working. `competitor_patterns` is left out: claims about how
  // other companies publish are newsroom research.
  id: 'section_17',
  number: '4',
  title: 'Competitors',
  kind: 'editable',
  fields: [
    {
      key: 'section_17.competitors',
      label: 'Competitors',
      control: 'multi_string_list',
      helperText: 'Only brands the brand\'s own information names.',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
  ],
}

const PRODUCT_WORDS: SectionDescriptor = {
  id: 'product_words',
  number: '5',
  title: 'Words to avoid',
  kind: 'editable',
  fields: [
    {
      key: 'product_words.words_to_avoid',
      label: 'Words and phrases to avoid',
      control: 'multi_string_list',
      helperText: 'From the voice\'s "never say" list, word for word.',
      defaultMarker: 'INFERRED',
    },
  ],
}

const PRODUCT_TOPICS: SectionDescriptor = {
  id: 'section_3',
  number: '6',
  title: 'Topics to stay away from',
  kind: 'editable',
  fields: [
    {
      key: 'section_3.banned_beats',
      label: 'Topics the brand never talks about',
      control: 'multi_string_list',
      helperText: 'One per line: topic + reason.',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
  ],
}

const PRODUCT_REVIEW: SectionDescriptor = {
  id: 'section_14',
  number: '7',
  title: 'When a person must check first',
  kind: 'editable',
  fields: [
    {
      key: 'section_14.review_named_entities',
      label: 'Always check — names',
      control: 'multi_string_list',
      helperText: 'People, products or partners a person must check before anything mentioning them goes out.',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_14.review_keywords',
      label: 'Always check — words',
      control: 'multi_string_list',
      helperText: 'Words that mean a person must check the piece (e.g. "recall", "allergy", "lawsuit").',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
  ],
}

const PRODUCT_STANDING: SectionDescriptor = {
  id: 'section_15',
  number: '8',
  title: 'Standing guidance',
  kind: 'editable',
  fields: [
    {
      key: 'section_15.things_we_always_do',
      label: 'Things we always do',
      control: 'free_text',
      helperText: 'One per line or paragraph',
      defaultMarker: 'INFERRED_NEEDS_VALIDATION',
    },
    {
      key: 'section_15.things_we_never_do',
      label: 'Things we never do',
      control: 'free_text',
      helperText: 'One per line or paragraph',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_15.recurring_operational_rules',
      label: 'Recurring rules',
      control: 'free_text',
      helperText: 'If-then rules (e.g. "if a post mentions the candle, say it is hand-poured")',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
    {
      key: 'section_15.red_lines',
      label: 'Red lines (never, whatever it would sell)',
      control: 'free_text',
      defaultMarker: 'NEEDS_INTERVIEW',
    },
  ],
}

/** The newsroom §20 company facts, shared as-is (a test that injects its own spec may lack it). */
const COMPANY_FACTS = EDITORIAL_GUIDELINE_SECTION_SPEC.find((s) => s.id === 'section_20')

/** The product rules, in render order. */
export const PRODUCT_RULES_SECTION_SPEC: ReadonlyArray<SectionDescriptor> = [
  PRODUCT_CLAIMS,
  PRODUCT_OFFERS,
  PRODUCT_COMPETITORS,
  PRODUCT_COMPETITOR_NAMES,
  PRODUCT_WORDS,
  PRODUCT_TOPICS,
  PRODUCT_REVIEW,
  PRODUCT_STANDING,
  ...(COMPANY_FACTS ? [{ ...COMPANY_FACTS, number: '9' }] : []),
]

/**
 * The product fields the writer is given (the generation view). Every product field except the
 * company facts, which reach prompts only once a person confirms each one (`resolveConfirmedFacts`),
 * for the reason the newsroom list gives. Two of these are also held back until confirmed: see
 * `PRODUCT_CONFIRMED_ONLY_FIELD_KEYS`.
 */
export const PRODUCT_RULES_GENERATION_VIEW_FIELD_KEYS: ReadonlyArray<string> = PRODUCT_RULES_SECTION_SPEC
  .filter((section) => section.id !== 'section_20')
  .flatMap((section) => section.fields.map((field) => field.key))

/**
 * The newsroom sections a product rulebook never keeps. A rebuild into product rules removes them,
 * so a stored newsroom minimum-sources or tier-1 list cannot reach a reader of `json_payload`.
 */
export const NEWSROOM_ONLY_SECTION_IDS: ReadonlyArray<string> = ['section_4', 'section_9', 'section_10']

/**
 * Claims and offers the model read off the brand's own information. Like a company fact, a wrong one
 * puts a false statement about a real product into an ad, so the writer gets them only once a person
 * has confirmed the list: an edit in the Rules editor (`confirmed by AM`), or — Andre, 20 Nov — the
 * owner or staff checking that rules version in chat (`confirmed by chat check`, written by the
 * approval itself, see `confirmShownProductLists`). The list carries one marker, so it is confirmed
 * as a whole. A chat-check marker survives a later Rules-editor save only while that list's content
 * is unchanged; a save that changes it takes the editor's normal marker, and a rebuild resets it.
 * Until then the writer still gets the three fixed rules: never invent a claim or an offer.
 */
export const PRODUCT_CONFIRMED_ONLY_FIELD_KEYS: ReadonlyArray<string> = [
  'product_claims.supported_claims',
  'product_offers.known_offers',
]

/** Newsroom fields inside a section product rules share, which a product rulebook never keeps. */
export const PRODUCT_DROPPED_FIELD_KEYS: ReadonlyArray<string> = ['section_17.competitor_patterns']

export const CHAT_CHECK_MARKER: StatusMarker = 'confirmed by chat check'

/**
 * Apply `fn` to each claims/offers field present in the payload: return the new field, or `null` to
 * remove it. Returns a new payload; the input is never mutated.
 */
function mapConfirmedOnlyFields(
  payload: EditorialGuidelinePayload,
  fn: (key: string, field: EditorialGuidelineFieldValueWithMarker) => EditorialGuidelineFieldValueWithMarker | null,
): EditorialGuidelinePayload {
  const sections = { ...(payload.sections ?? {}) }
  for (const key of PRODUCT_CONFIRMED_ONLY_FIELD_KEYS) {
    const sectionId = key.slice(0, key.indexOf('.'))
    const section = sections[sectionId]
    const current = section?.fields?.[key]
    if (!current) continue
    const next = fn(key, current)
    if (next === current) continue
    const fields = { ...section.fields }
    if (next === null) delete fields[key]
    else fields[key] = next
    sections[sectionId] = { ...section, fields }
  }
  return { ...payload, sections }
}

/** Is this key one the product rules drop, as a section or as a single field? */
export function isDroppedFromProductRules(key: string): boolean {
  return NEWSROOM_ONLY_SECTION_IDS.some((id) => key.startsWith(`${id}.`)) || PRODUCT_DROPPED_FIELD_KEYS.includes(key)
}

/**
 * The payload as the writer may see it. Product rules lose any claims or offers list nobody has
 * confirmed; every other payload is returned as it is.
 */
export function productRulesForWriter(payload: EditorialGuidelinePayload): EditorialGuidelinePayload {
  if (!isProductRulesPayload(payload)) return payload
  return mapConfirmedOnlyFields(payload, (_key, field) => (isConfirmedMarker(field.marker) ? field : null))
}

export function isProductRulesPayload(payload: unknown): boolean {
  return Boolean(
    payload
      && typeof payload === 'object'
      && (payload as Record<string, unknown>)[RULES_TEMPLATE_KEY] === PRODUCT_RULES_TEMPLATE,
  )
}

/**
 * The section list for this payload: the product rules when it is tagged as one, otherwise the list
 * the caller would have used (the newsroom spec by default). Untagged payloads are unchanged.
 */
export function rulesSpecForPayload(
  payload: unknown,
  newsroomSpec: ReadonlyArray<SectionDescriptor> = EDITORIAL_GUIDELINE_SECTION_SPEC,
): ReadonlyArray<SectionDescriptor> {
  return isProductRulesPayload(payload) ? PRODUCT_RULES_SECTION_SPEC : newsroomSpec
}

/** A brand made in chat is a product brand. Anything else (or unknown) keeps the newsroom rules. */
export function isProductBrandOrigin(origin: unknown): boolean {
  return origin === 'chat'
}

/**
 * Tag a rebuilt payload as product rules and remove the newsroom-only sections and fields. Used on
 * the payload that is about to be stored, after the merge onto the previous version, so neither the
 * fresh draft, the research carry nor the stored newsroom rules bring §4, §9, §10 or §17's
 * competitor patterns back.
 */
export function asProductRulesPayload(payload: EditorialGuidelinePayload): EditorialGuidelinePayload {
  const sections = { ...(payload.sections ?? {}) }
  for (const id of NEWSROOM_ONLY_SECTION_IDS) delete sections[id]
  for (const key of PRODUCT_DROPPED_FIELD_KEYS) {
    const sectionId = key.slice(0, key.indexOf('.'))
    const section = sections[sectionId]
    if (!section?.fields || !(key in section.fields)) continue
    const fields = { ...section.fields }
    delete fields[key]
    sections[sectionId] = { ...section, fields }
  }
  // A chat check confirmed the lists of the version it checked, not of this new one. A list the
  // draft left empty survives the merge with that marker, so it is set back to needing a check.
  const tagged = { ...payload, [RULES_TEMPLATE_KEY]: PRODUCT_RULES_TEMPLATE, sections }
  return mapConfirmedOnlyFields(tagged, (_key, field) =>
    field.marker === CHAT_CHECK_MARKER ? { value: field.value, marker: 'INFERRED_NEEDS_VALIDATION' } : field,
  )
}

/** The three product rules that are the same for every product brand, by field key. */
const PRODUCT_DEFAULT_RULES: ReadonlyArray<{ sectionId: string; key: string; text: string }> = [
  { sectionId: 'product_claims', key: 'product_claims.rule', text: PRODUCT_CLAIMS_RULE },
  { sectionId: 'product_offers', key: 'product_offers.rule', text: PRODUCT_OFFERS_RULE },
  { sectionId: 'product_competitors', key: 'product_competitors.rule', text: PRODUCT_COMPETITOR_RULE },
]

/**
 * Write the three default rules into a freshly drafted product payload, whatever the model returned
 * for them. "Never invent a claim or a price" must not depend on the model copying a sentence.
 */
export function applyProductRuleDefaults(payload: EditorialGuidelinePayload): EditorialGuidelinePayload {
  const sections = { ...(payload.sections ?? {}) }
  for (const rule of PRODUCT_DEFAULT_RULES) {
    const section = sections[rule.sectionId]
    sections[rule.sectionId] = {
      ...section,
      fields: { ...(section?.fields ?? {}), [rule.key]: { value: rule.text, marker: 'DEFAULT_APPLIED' } },
    }
  }
  return { ...payload, sections }
}

/**
 * What a product rebuild merges onto. Rules that are already product rules: the stored payload, as
 * for every rebuild (ENG-471). Rules still on the newsroom template (a chat brand built before
 * ENG-2209): only what is not a rule section — its top-level keys and its company facts (§20) — so
 * the old newsroom values, "master lens" wording included, cannot survive under the merge's
 * "an empty draft value never overwrites a full stored one" rule. Confirmed research fields are
 * carried separately, before the merge, by `carryConfirmedResearchFields`.
 */
export function storedForProductRebuild(
  stored: EditorialGuidelinePayload | null,
): EditorialGuidelinePayload | null {
  if (!stored || isProductRulesPayload(stored)) return stored
  const facts = stored.sections?.section_20
  return { ...stored, sections: facts ? { section_20: facts } : {} }
}

/** Sections both lists share whose human-confirmed values a switch to product rules keeps. */
const SHARED_CONFIRMED_SECTION_IDS: ReadonlyArray<string> = ['section_3', 'section_15']

/**
 * The switch from newsroom-template rules to product rules keeps what a person confirmed in the
 * sections both lists share (§3 topics to avoid, §15 standing guidance), over the fresh draft. The
 * confirmed research fields (§14, §17 competitors, §20) are carried by `carryConfirmedResearchFields`.
 * Rules already on the product template are left to the ordinary rebuild, which rewrites them from
 * the voice as the newsroom rebuild does.
 */
export function carryConfirmedSharedFields(
  stored: EditorialGuidelinePayload | null,
  fresh: EditorialGuidelinePayload,
): { payload: EditorialGuidelinePayload; carriedFields: string[] } {
  if (!stored || isProductRulesPayload(stored)) return { payload: fresh, carriedFields: [] }
  const productKeys = new Set(PRODUCT_RULES_SECTION_SPEC.flatMap((s) => s.fields.map((f) => f.key)))
  const sections = { ...(fresh.sections ?? {}) }
  const carriedFields: string[] = []
  for (const sectionId of SHARED_CONFIRMED_SECTION_IDS) {
    for (const [key, value] of Object.entries(stored.sections?.[sectionId]?.fields ?? {})) {
      if (!productKeys.has(key) || !isConfirmedMarker(value?.marker)) continue
      const section = sections[sectionId]
      sections[sectionId] = {
        ...section,
        fields: { ...(section?.fields ?? {}), [key]: { value: value.value, marker: value.marker } },
      }
      carriedFields.push(key)
    }
  }
  return { payload: { ...fresh, sections }, carriedFields }
}

/**
 * Whether a workspace is a product brand, from `client_workspaces.origin`. `null` when the read
 * failed: a caller must not guess, because a wrong guess gives a chat brand newsroom rules (or the
 * reverse). A missing row is not a chat brand.
 */
export async function readIsProductBrand(client: SupabaseClient, workspaceId: string): Promise<boolean | null> {
  try {
    const { data, error } = await client
      .from('client_workspaces')
      .select('origin')
      .eq('id', workspaceId)
      .maybeSingle()
    if (error) return null
    return isProductBrandOrigin((data as { origin?: unknown } | null)?.origin)
  } catch {
    return null
  }
}

/** Why a claims or offers list was not confirmed by a chat check. */
export type ProductListNotConfirmedReason =
  /** The stored rules text is missing, or does not show every item of the list. */
  | 'not_shown'
  /** The stored value is not a list of text. */
  | 'invalid_value'

export interface ProductListsConfirmation {
  payload: EditorialGuidelinePayload
  /** Lists newly confirmed, by field key. Empty when nothing changed. */
  confirmed: string[]
  notConfirmed: Array<{ key: string; reason: ProductListNotConfirmedReason }>
}

/**
 * ENG-2209 (Andre, 20 Nov) — a chat check of a product brand's rules confirms the claims and offers
 * lists of the version checked, so the writer may use them. Pure: the approval applies the result
 * inside its own single compare-and-set update (`approveCurrentVersion` with
 * `confirmProductLists`), so the lists are confirmed and the rules approved together, or neither.
 *
 * Confirms only what the person could have been shown: a list is confirmed only when the version's
 * own stored rules text (`rendered_markdown`) exists and contains every one of its items. A value
 * that is not a list of text is reported as invalid, not treated as empty. Empty lists, lists
 * already confirmed, and newsroom rules are left alone. Each confirmed list records when, in its
 * `marker_history`; the approval's audit row records who.
 */
export function confirmShownProductLists(
  payload: EditorialGuidelinePayload,
  shownMarkdown: string | null | undefined,
  at: string,
): ProductListsConfirmation {
  const confirmed: string[] = []
  const notConfirmed: ProductListsConfirmation['notConfirmed'] = []
  if (!isProductRulesPayload(payload)) return { payload, confirmed, notConfirmed }

  const next = mapConfirmedOnlyFields(payload, (key, field) => {
    if (isConfirmedMarker(field.marker)) return field
    const value = field.value
    if (value === null || value === undefined) return field
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      notConfirmed.push({ key, reason: 'invalid_value' })
      return field
    }
    const items = (value as string[]).filter((item) => item.trim() !== '')
    if (items.length === 0) return field
    if (!shownMarkdown || !items.every((item) => shownMarkdown.includes(item))) {
      notConfirmed.push({ key, reason: 'not_shown' })
      return field
    }
    confirmed.push(key)
    return {
      value,
      marker: CHAT_CHECK_MARKER,
      marker_history: [...(field.marker_history ?? []), { marker: CHAT_CHECK_MARKER, at }],
    }
  })
  return { payload: confirmed.length > 0 ? next : payload, confirmed, notConfirmed }
}
