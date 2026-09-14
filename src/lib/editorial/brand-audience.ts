/**
 * ENG-641 (U2) — the brand says where it lives and who it writes for.
 *
 * ── Why this exists ──
 *
 * "UAE" is not a setting anywhere. It is written into the morning prompt's scoring ("for UAE
 * residents"), the buckets ("GCC hustle"), the weekend bar, the card's bucket labels, the feed
 * kind labels and the story-pool tag. A fintech title in London and a sports site for Pakistani
 * fans both get a Dubai morning. U3 (recommendations) and U4 (the prompt rewrite) both need ONE
 * answer to "who is this for, and where" — this module is that answer, so neither invents its own.
 *
 * ── Read from what already exists; overridable ──
 *
 * The inference reads, in order of weight: the lens's compact audience phrase and summary (what the
 * brand book says its readers are), the guideline's tier-1 sources (a book that names the FCA and
 * Companies House is a UK book; one that names WAM is a UAE book), and — only to break a tie or
 * when nothing else speaks — the routine's time zone. The result is shown on setup step 1 with an
 * edit, and the edit is saved on the routine, so a wrong inference is a one-click fix and not a
 * support ticket (ENG-595's lesson: an inferred value nobody can see is wrong for weeks).
 *
 * ── Deterministic, and honest about its source ──
 *
 * No model call. A phrase the brand book already holds is trimmed to a clause; a region is a word
 * count. `source` says which signal decided, so the screen can say "from your brand book" or
 * "guessed from your time zone — check it".
 *
 * PURE. `routine-setup.ts` (server) feeds it the payloads; the wizard reads the result.
 */

export const AUDIENCE_REGIONS = [
  'UAE', 'GCC', 'MENA', 'UK', 'US', 'AU', 'MY', 'SG', 'IN', 'PK', 'SOUTH_ASIA', 'HK', 'GLOBAL',
] as const
export type AudienceRegion = (typeof AUDIENCE_REGIONS)[number]

/** How the region reads on a screen. */
export const AUDIENCE_REGION_LABELS: Readonly<Record<AudienceRegion, string>> = Object.freeze({
  UAE: 'UAE',
  GCC: 'Gulf (GCC)',
  MENA: 'Middle East & North Africa',
  UK: 'United Kingdom',
  US: 'United States',
  AU: 'Australia',
  MY: 'Malaysia',
  SG: 'Singapore',
  IN: 'India',
  PK: 'Pakistan',
  SOUTH_ASIA: 'South Asia',
  HK: 'Hong Kong',
  GLOBAL: 'Global',
})

export const AUDIENCE_LABEL_MAX_CHARS = 80

export type AudienceSource = 'routine' | 'lens' | 'guideline' | 'timezone' | 'none'

export interface BrandAudience {
  region: AudienceRegion
  /** One clause a client would recognise: "Mid-career product and strategy professionals at banks and fintechs". */
  label: string
  /** Which signal decided the region. `routine` means the client set it. */
  source: AudienceSource
}

export interface BrandAudienceSignals {
  /** The lens version's `json_payload`. */
  lensPayload: Record<string, unknown> | null | undefined
  /** The guideline version's `json_payload`. */
  guidelinePayload: Record<string, unknown> | null | undefined
  /** The routine's IANA time zone, or the workspace's suggested one. */
  timezone: string | null | undefined
}

/**
 * Words that place a reader. `UK` and `US` are case-sensitive on purpose: "us" is a pronoun and
 * "uk" appears inside words.
 */
const REGION_WORDS: ReadonlyArray<readonly [AudienceRegion, RegExp]> = [
  ['UAE', /\b(?:UAE|U\.A\.E\.|Emirati?s?|Emirates|Dubai|Abu Dhabi|Sharjah)\b/gi],
  ['GCC', /\b(?:GCC|Gulf|Saudi|Qatar|Bahrain|Kuwait|Oman)\b/gi],
  ['MENA', /\b(?:MENA|Middle East)\b/gi],
  ['UK', /\b(?:UK|U\.K\.|United Kingdom|Britain|British|London|England)\b/g],
  ['US', /\b(?:US|U\.S\.|USA|United States|America|American|Hollywood|Wall Street)\b/g],
  ['AU', /\b(?:Australia|Australian|Sydney|Melbourne)\b/gi],
  ['MY', /\b(?:Malaysia|Malaysian|Kuala Lumpur|Bursa)\b/gi],
  ['SG', /\bSingapore\b/gi],
  ['IN', /\b(?:India|Indian)\b/gi],
  ['PK', /\b(?:Pakistan|Pakistani)\b/gi],
  ['SOUTH_ASIA', /\bSouth Asian?\b/gi],
  ['HK', /\bHong Kong\b/gi],
]

/**
 * A Dubai brand says "Gulf" and "Middle East" as naturally as it says "UAE"; a Saudi brand says
 * "Saudi". The wider-region words count once each wherever they appear, so they colour a result
 * but never outvote the country the brand actually names.
 */
const WIDER_REGIONS: ReadonlySet<AudienceRegion> = new Set(['GCC', 'MENA', 'SOUTH_ASIA'])

/** Regulators and registries a brand book names when it is about one market. */
const REGULATOR_WORDS: ReadonlyArray<readonly [AudienceRegion, RegExp]> = [
  ['UK', /\b(?:FCA|PRA|Companies House|Bank of England|Ofcom)\b/g],
  ['US', /\b(?:SEC|OCC|Federal Reserve|FDIC|CFPB|EDGAR)\b/g],
  ['SG', /\bMAS\b/g],
  ['AU', /\b(?:ASIC|APRA|ASX)\b/g],
  ['MY', /\b(?:Securities Commission Malaysia|Bank Negara)\b/g],
  ['UAE', /\b(?:WAM|Central Bank of the UAE|CBUAE|DFSA|ADGM|SCA)\b/g],
  ['IN', /\b(?:SEBI|RBI)\b/g],
  ['PK', /\b(?:SECP|PCB)\b/g],
  ['HK', /\b(?:HKMA|SFC)\b/g],
]

const TIMEZONE_REGION: ReadonlyArray<readonly [RegExp, AudienceRegion]> = [
  [/^Asia\/(?:Dubai|Muscat)$/, 'UAE'],
  [/^Asia\/(?:Riyadh|Qatar|Bahrain|Kuwait)$/, 'GCC'],
  [/^Europe\/(?:London|Belfast)$/, 'UK'],
  [/^America\//, 'US'],
  [/^Australia\//, 'AU'],
  [/^Asia\/(?:Kuala_Lumpur|Kuching)$/, 'MY'],
  [/^Asia\/Singapore$/, 'SG'],
  [/^Asia\/(?:Kolkata|Calcutta)$/, 'IN'],
  [/^Asia\/Karachi$/, 'PK'],
  [/^Asia\/Hong_Kong$/, 'HK'],
]

function text(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(text).join(' ')
  return ''
}

function countMatches(haystack: string, pattern: RegExp): number {
  pattern.lastIndex = 0
  let n = 0
  while (pattern.exec(haystack)) n += 1
  return n
}

/** The lens's compact audience phrase, or its longer prose when there is no compact one. */
function lensAudienceText(payload: Record<string, unknown> | null | undefined): string {
  if (!payload) return ''
  const card = payload.card_summary
  if (card && typeof card === 'object' && !Array.isArray(card)) {
    const audience = text((card as Record<string, unknown>).audience).trim()
    if (audience) return audience
  }
  return text(payload.target_audience).trim()
}

function lensSummaryText(payload: Record<string, unknown> | null | undefined): string {
  if (!payload) return ''
  const card = payload.card_summary
  if (card && typeof card === 'object' && !Array.isArray(card)) {
    const fields = card as Record<string, unknown>
    return [text(fields.summary), text(fields.topics)].join(' ').trim()
  }
  return [typeof card === 'string' ? card : '', text(payload.topics_covered)].join(' ').trim()
}

function guidelineTier1Text(payload: Record<string, unknown> | null | undefined): string {
  const sections = (payload as { sections?: Record<string, unknown> } | null | undefined)?.sections
  const section = sections?.section_9 as { fields?: Record<string, { value?: unknown }> } | undefined
  return text(section?.fields?.['section_9.region_specific_tier1_sources']?.value).trim()
}

/**
 * "Mid-career product and strategy professionals at banks and fintechs, consuming content on…"
 * → "Mid-career product and strategy professionals at banks and fintechs". The first clause is the
 * audience; what follows is how they read.
 */
export function audienceLabelFrom(phrase: string): string | null {
  const first = phrase
    .replace(/\s+/g, ' ')
    .trim()
    // The clause ends where the reader stops being described and starts being qualified: a
    // relative clause, a gerund, a dash, or a comma followed by an age, an adverb, a gerund or a
    // "not". A plain list comma ("Professionals, marketers, founders") is kept.
    .split(/ — | – | who | seeking | consuming | looking | that | which |\. |, (?=\d|not |plus |often |primarily |[a-z]+ly |[a-z]+ing )/)[0]
    .trim()
    .replace(/[.;:,]+$/, '')
  if (!first) return null
  return first.length > AUDIENCE_LABEL_MAX_CHARS
    ? `${first.slice(0, AUDIENCE_LABEL_MAX_CHARS - 1).replace(/\s+\S*$/, '')}…`
    : first
}

/** The region as it sits after "in": "in the UAE", "in Malaysia", "in the world". */
export const IN_REGION: Readonly<Record<AudienceRegion, string>> = Object.freeze({
  UAE: 'the UAE',
  GCC: 'the Gulf',
  MENA: 'the Middle East',
  UK: 'the UK',
  US: 'the US',
  AU: 'Australia',
  MY: 'Malaysia',
  SG: 'Singapore',
  IN: 'India',
  PK: 'Pakistan',
  SOUTH_ASIA: 'South Asia',
  HK: 'Hong Kong',
  GLOBAL: 'the world',
})

/** The fallback phrase when the brand book names no reader. */
export function defaultAudienceLabel(region: AudienceRegion): string {
  return region === 'GLOBAL' ? 'A general audience' : `Readers in ${IN_REGION[region]}`
}

/**
 * Infer the audience from the brand's own material. Never throws; with nothing to read it answers
 * GLOBAL and says so in `source`.
 */
export function inferBrandAudience(signals: BrandAudienceSignals): BrandAudience {
  const audienceText = lensAudienceText(signals.lensPayload)
  const summaryText = lensSummaryText(signals.lensPayload)
  const tier1Text = guidelineTier1Text(signals.guidelinePayload)

  /**
   * Three tiers, strictly ordered. The lens decides whenever it names a place at all; the brand
   * book's tier-1 list speaks only when the lens is silent (it lists outlets by country, and a
   * pan-regional desk names India's papers without being an Indian title); the time zone only
   * when both are.
   */
  const lensScores = new Map<AudienceRegion, number>()
  const guideScores = new Map<AudienceRegion, number>()
  const add = (into: Map<AudienceRegion, number>, region: AudienceRegion, points: number) => {
    if (points > 0) into.set(region, (into.get(region) ?? 0) + points)
  }
  for (const [region, pattern] of REGION_WORDS) {
    const wider = WIDER_REGIONS.has(region)
    add(lensScores, region, countMatches(audienceText, pattern) * (wider ? 1 : 5))
    add(lensScores, region, countMatches(summaryText, pattern) * (wider ? 1 : 2))
  }
  /**
   * The brand book's tier-1 field is a LIST — one publication or regulator per line or comma —
   * and each entry is one vote for its region, however many words it uses. Counting words made
   * "SEC EDGAR — US public company filings" worth three US votes against "Companies House (UK)"'s
   * two, and Fintech Futures opened on production reading "United States" (2026-09-14).
   */
  for (const entry of tier1Text.split(/[\n,;]+/)) {
    const seen = new Set<AudienceRegion>()
    for (const [region, pattern] of REGION_WORDS) if (countMatches(entry, pattern) > 0) seen.add(region)
    for (const [region, pattern] of REGULATOR_WORDS) if (countMatches(entry, pattern) > 0) seen.add(region)
    for (const region of seen) add(guideScores, region, 1)
  }

  // Highest score wins; a tie goes to the earlier region in AUDIENCE_REGIONS (UAE first — the
  // platform's home market, and the one the rest of the morning still assumes).
  const winner = (scores: Map<AudienceRegion, number>): AudienceRegion =>
    AUDIENCE_REGIONS.filter((r) => scores.has(r)).sort((a, b) => scores.get(b)! - scores.get(a)!)[0]

  let region: AudienceRegion = 'GLOBAL'
  let source: AudienceSource = 'none'
  if (lensScores.size > 0) {
    region = winner(lensScores)
    source = 'lens'
  } else if (guideScores.size > 0) {
    region = winner(guideScores)
    source = 'guideline'
  } else if (signals.timezone) {
    const hit = TIMEZONE_REGION.find(([pattern]) => pattern.test(signals.timezone ?? ''))
    if (hit) {
      region = hit[1]
      source = 'timezone'
    }
  }

  const label = audienceLabelFrom(audienceText) ?? defaultAudienceLabel(region)
  return { region, label, source }
}

/**
 * What the morning and the setup screen both read: the client's own answer when they gave one,
 * the inference otherwise.
 */
export function resolveBrandAudience(
  saved: { audience_region?: string | null; audience_label?: string | null } | null | undefined,
  inferred: BrandAudience,
): BrandAudience {
  const region = isAudienceRegion(saved?.audience_region) ? saved.audience_region : null
  const label = saved?.audience_label?.trim() || null
  if (!region && !label) return inferred
  return {
    region: region ?? inferred.region,
    label: label ?? inferred.label,
    source: 'routine',
  }
}

export function isAudienceRegion(value: unknown): value is AudienceRegion {
  return typeof value === 'string' && (AUDIENCE_REGIONS as readonly string[]).includes(value)
}
