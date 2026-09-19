/**
 * Subject and event requirements for factual carousel imagery (ENG-409).
 *
 * A carousel slide about a named person or a specific occurrence may not be illustrated with a
 * DIFFERENT person or with generic topic art. The vision matcher already reports `entity_match` and
 * `same_event`, but they were weighted signals inside one blended score, so a strongly "on topic"
 * photo of the wrong person could out-score the requirement. This module turns them into GATES.
 *
 * Two deliberate properties:
 *
 * 1. Identity evidence comes only from VERIFIED research. A proper noun that appears in slide copy
 *    but nowhere in the article, its summary, or a verified source's title/excerpt is not protected
 *    — we will not gate on a name the writer may have introduced on its own.
 * 2. Classification is biased toward the STRICTER requirement when a phrase is genuinely ambiguous.
 *    Identity confirmation is the opposite bias: a place or honorific on a chyron must never count
 *    as proof of who is in the frame. Marker tokens (`sentral`, `lumpur`, `house`, `kong`) make a
 *    phrase a place; leftover honorific tokens (`tan`, `sri`) are stripped before names are aligned.
 *
 * Pure and dependency-free on purpose: the matcher, renderer, and export path all read it, and the
 * gate has to be testable without a model call.
 */

export type CarouselSubjectKind =
  | 'named_person'
  | 'named_organization_or_place'
  | 'specific_event'
  | 'generic'

export interface CarouselSubjectRequirement {
  position: number
  kind: CarouselSubjectKind
  /** Names this slide's copy puts on the photo. A depicted person must be one of these. */
  protectedEntities: string[]
  /**
   * Every corroborated name in the whole story. A person the photo depicts who matches none of
   * these is UNRELATED to the story; one who matches a story name but not this slide's named
   * subject is a different-person substitution. The two failures are distinguished in reason codes.
   */
  storyEntities: string[]
  /**
   * Orthogonal to `kind`: a slide can name both a person AND the occurrence they appeared at, and
   * both have to hold. `kind === 'specific_event'` always implies this.
   */
  requiresExactEvent: boolean
  /** Short label of the occurrence, when one was detected. */
  eventLabel?: string
  reasonCodes: string[]
}

export interface CarouselSubjectGateResult {
  slidePosition: number
  candidateId: string
  kind: CarouselSubjectKind
  passed: boolean
  reasonCodes: string[]
}

/**
 * A person's face is the claim least recoverable from a wrong answer, so identity needs the vision
 * model to be confident AND the name it read to align with a protected one. Neither alone assigns.
 */
export const MIN_PERSON_IDENTITY_ENTITY_MATCH = 0.75
/** An organization or place is identified by mark, signage, or skyline — visible, but less exacting. */
export const MIN_ORG_PLACE_ENTITY_MATCH = 0.6

const HONORIFICS = [
  'mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'professor', 'sir', 'dame', 'lord', 'lady',
  'president', 'vice president', 'prime minister', 'minister', 'deputy minister', 'senator',
  'governor', 'mayor', 'chancellor', 'secretary', 'ambassador', 'chairman', 'chairwoman',
  'ceo', 'cfo', 'cto', 'chief', 'judge', 'justice', 'king', 'queen', 'prince', 'princess',
  'pope', 'sheikh', 'sheikha', 'datuk', 'dato', 'datuk seri', 'dato seri', 'tan sri', 'tun',
  'general', 'colonel', 'captain',
]

/** Honorifics split into comparison tokens so "Tan Sri" cannot align as identity after the split. */
const HONORIFIC_TOKENS = new Set([
  ...HONORIFICS.flatMap((honorific) => honorific.split(/\s+/)),
  'seri',
])

/** Markers that make a capitalized phrase an institution or a place rather than a person. */
const ORGANIZATION_MARKERS = [
  'inc', 'ltd', 'llc', 'plc', 'corp', 'corporation', 'company', 'holdings', 'group', 'partners',
  'ministry', 'department', 'agency', 'authority', 'commission', 'committee', 'council', 'bureau',
  'board', 'court', 'parliament', 'congress', 'senate', 'party', 'union', 'federation',
  'association', 'institute', 'university', 'college', 'school', 'academy', 'hospital', 'clinic',
  'bank', 'airlines', 'airways', 'airport', 'station', 'stadium', 'arena', 'museum', 'hotel',
  'foundation', 'trust', 'fund', 'centre', 'center', 'office', 'service', 'services', 'systems',
  'technologies', 'motors', 'energy', 'media', 'news', 'times', 'post', 'journal', 'herald',
  'city', 'county', 'state', 'province', 'district', 'island', 'river', 'valley', 'beach',
  'republic', 'kingdom', 'emirates', 'federation', 'nations', 'organization', 'organisation',
  'terminal', 'sentral', 'hub', 'plaza', 'complex', 'headquarters', 'building', 'tower',
  'concourse', 'palace', 'mosque', 'temple', 'bridge', 'port', 'harbour', 'harbor',
  // Landmarks and unmarked place names that otherwise look like 2-word people ("White House",
  // "Hong Kong", "Kuala Lumpur"). A chyron of the place must not confirm the face in front of it.
  'house', 'kong', 'lumpur', 'york', 'angeles', 'francisco', 'diego',
  'pentagon', 'kremlin', 'esplanade', 'promenade', 'waterfront',
]

/** Nouns that name an occurrence rather than a topic. A photo of the topic is not a photo of these. */
const EVENT_NOUNS = [
  'summit', 'election', 'verdict', 'ruling', 'hearing', 'trial', 'sentencing', 'inauguration',
  'ceremony', 'launch', 'liftoff', 'landing', 'match', 'final', 'tournament', 'race', 'grand prix',
  'protest', 'rally', 'march', 'strike', 'riot', 'attack', 'bombing', 'shooting', 'crash',
  'earthquake', 'flood', 'wildfire', 'hurricane', 'eruption', 'outbreak', 'funeral', 'wedding',
  'conference', 'press conference', 'briefing', 'debate', 'vote', 'referendum', 'signing',
  'meeting', 'visit', 'tour', 'parade', 'festival', 'concert', 'award', 'awards', 'keynote',
  'earnings call', 'ipo', 'merger', 'acquisition', 'resignation', 'swearing-in', 'handover',
]

/** Sentence-initial and headline words that capitalize without naming anything. */
const STOP_CAPITALS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'this', 'that', 'these', 'those',
  'what', 'why', 'how', 'when', 'where', 'who', 'which', 'it', 'its', 'his', 'her', 'their',
  'we', 'you', 'they', 'he', 'she', 'i', 'in', 'on', 'at', 'to', 'for', 'of', 'from', 'by',
  'with', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'has', 'have', 'had', 'will', 'would',
  'can', 'could', 'should', 'may', 'might', 'must', 'not', 'no', 'yes', 'new', 'more', 'most',
  'after', 'before', 'during', 'over', 'under', 'into', 'out', 'up', 'down', 'now', 'here',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december',
])

function normalizeText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/**
 * Comparison tokens for name alignment: distinctive words only, so "the" cannot align two people.
 * Two-letter tokens are kept (Li, Na, Un, Il) so short given names still distinguish relatives.
 */
export function nameTokens(value: string): string[] {
  return normalizeText(value)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !STOP_CAPITALS.has(token) && !HONORIFIC_TOKENS.has(token))
}

/**
 * True when every non-stop content word is capitalised. Title-case headlines have no
 * sentence-case boundaries, so the proper-noun cutter invents people from film titles
 * (ENG-512). One lowercase content word ("opens", "launched") is enough to treat the
 * string as prose. Short fragments are not title-case — a two-word name is still a name.
 */
export function isTitleCaseCopy(value: string): boolean {
  const content: string[] = []
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    if (bare.length <= 1) continue
    if (STOP_CAPITALS.has(normalizeText(bare))) continue
    content.push(bare)
  }
  if (content.length < 3) return false
  return content.every((word) => /^\p{Lu}/u.test(word))
}

/**
 * Capitalized multi-word phrases, plus single capitalized words carrying an organization marker.
 * A single bare capitalized word is skipped: at the head of a headline it is far more often an
 * ordinary sentence start than a name, and a false protected entity gates a slide on nothing.
 */
function properNounPhrases(value: string): string[] {
  const phrases: string[] = []
  for (const sentence of value.split(/[.!?\n]+/)) {
    const words = sentence.split(/\s+/).filter(Boolean)
    let run: string[] = []
    const flush = () => {
      if (run.length >= 2) phrases.push(run.join(' '))
      else if (run.length === 1 && ORGANIZATION_MARKERS.includes(normalizeText(run[0]).replace(/[^a-z]/g, ''))) {
        phrases.push(run[0])
      }
      run = []
    }
    for (const word of words) {
      const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
      const isCapitalized = /^\p{Lu}/u.test(bare) && bare.length > 1
      if (isCapitalized && !STOP_CAPITALS.has(normalizeText(bare))) run.push(bare)
      else flush()
    }
    flush()
  }
  return phrases
}

/** Title-case copy contributes no entities; sentence-case copy uses the capital-run cutter. */
function subjectPhrases(value: string): string[] {
  if (!value || isTitleCaseCopy(value)) return []
  return properNounPhrases(value)
}

function looksLikePerson(phrase: string): boolean {
  const normalized = normalizeText(phrase)
  if (HONORIFICS.some((honorific) => normalized.startsWith(`${honorific} `))) return true
  const words = normalized.split(/\s+/).filter(Boolean)
  if (words.length < 2 || words.length > 4) return false
  return !words.some((word) => ORGANIZATION_MARKERS.includes(word.replace(/[^a-z]/g, '')))
}

/**
 * Names that may confirm a face. A place/org string is never identity evidence, and a reading that
 * is only honorific residue ("Tan Sri") has no person tokens left to align.
 */
export function personLikeNames(entities: string[]): string[] {
  return entities.filter((entity) => looksLikePerson(entity) && nameTokens(entity).length > 0)
}

/** True when "march" is the calendar month, not a protest march. */
function isCalendarMarch(normalized: string): boolean {
  return /(?:^|[^a-z])(?:in|on|since|until|by|before|after|during|this|next|last|early|late|mid)\s+march(?:[^a-z]|$)/.test(normalized)
    || /(?:^|[^a-z])march\s+(?:\d|20\d\d)/.test(normalized)
}

function detectEventLabel(text: string): string | undefined {
  const normalized = normalizeText(text)
  return EVENT_NOUNS.find((noun) => {
    if (noun === 'march' && isCalendarMarch(normalized)) return false
    return new RegExp(`(^|[^a-z])${noun}([^a-z]|$)`).test(normalized)
  })
}

/**
 * Derive one requirement per slide.
 *
 * `corroboration` is the verified-research corpus (article title, summary, and each verified
 * source's title and excerpt). A named entity is protected only if it survives that check.
 */
export function deriveCarouselSubjectRequirements(params: {
  articleTitle: string
  articleSummary?: string
  slides: Array<{ position: number; headline: string; body?: string }>
  verifiedSources?: Array<{ title?: string; excerpt?: string }>
}): CarouselSubjectRequirement[] {
  const researchTexts = [
    params.articleTitle,
    params.articleSummary ?? '',
    ...(params.verifiedSources ?? []).flatMap((source) => [source.title ?? '', source.excerpt ?? '']),
  ]
  const corroboration = normalizeText(researchTexts.join('\n'))
  const proseTexts = researchTexts.filter((value) => value && !isTitleCaseCopy(value))

  const storyEntities = Array.from(new Set(proseTexts.flatMap((value) => properNounPhrases(value))))
  const titlePhrases = subjectPhrases(params.articleTitle)
  // Cover used to take entities from the article title. When that title is title-case it
  // contributes nothing, so fall back to sentence-case summary / source excerpts.
  const coverSubjectPhrases = titlePhrases.length > 0
    ? titlePhrases
    : proseTexts
      .filter((value) => value !== params.articleTitle)
      .flatMap((value) => properNounPhrases(value))

  return params.slides.map((slide) => {
    const copy = [slide.headline, slide.body ?? ''].filter(Boolean).join('. ')
    const reasonCodes: string[] = []
    const candidates = Array.from(new Set([
      // Headline and body are classified separately so a sentence-case body cannot
      // "unlock" title-case headline fragments as names.
      ...subjectPhrases(slide.headline),
      ...subjectPhrases(slide.body ?? ''),
      // The cover carries the story's subject even when its own copy is a teaser.
      ...(slide.position === 1 ? coverSubjectPhrases : []),
    ]))
    const protectedEntities: string[] = []
    for (const phrase of candidates) {
      if (corroboration.includes(normalizeText(phrase))) protectedEntities.push(phrase)
      else reasonCodes.push('entity_not_corroborated_by_research')
    }

    // Event nouns are taken from THIS slide's copy only. Falling back to the article title stamped
    // "keynote" / "ceremony" / "march" onto every generic later slide and refused venue photos.
    const eventLabel = detectEventLabel(copy)
    const hasPerson = protectedEntities.some(looksLikePerson)
    const kind: CarouselSubjectKind = hasPerson
      ? 'named_person'
      : protectedEntities.length > 0
        ? 'named_organization_or_place'
        : eventLabel
          ? 'specific_event'
          : 'generic'
    const requiresExactEvent = Boolean(eventLabel)

    if (kind === 'named_person') reasonCodes.push('requires_named_person_photo')
    if (kind === 'named_organization_or_place') reasonCodes.push('requires_named_entity_photo')
    if (requiresExactEvent) reasonCodes.push('requires_exact_event_photo')
    if (kind === 'generic') reasonCodes.push('generic_imagery_permitted')

    return {
      position: slide.position,
      kind,
      protectedEntities,
      storyEntities,
      requiresExactEvent,
      eventLabel,
      reasonCodes,
    }
  })
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Strip protected person names from copy before it reaches an image model. Full phrases first,
 * then leftover tokens ("Loke" after "Anthony Loke"), so a surname-only remainder cannot name
 * the person the model was just told not to invent.
 */
export function redactProtectedPersonNames(text: string, names: string[]): string {
  const phrases = names.filter(Boolean).sort((a, b) => b.length - a.length)
  if (!phrases.length) return text
  const tokens = Array.from(new Set(phrases.flatMap(nameTokens)))
    .sort((a, b) => b.length - a.length)
  let out = text
  for (const phrase of phrases) {
    out = out.replace(new RegExp(escapeRegex(phrase), 'gi'), 'the subject')
  }
  for (const token of tokens) {
    out = out.replace(new RegExp(`\\b${escapeRegex(token)}\\b`, 'gi'), 'the subject')
  }
  return out
}

/**
 * True when a name the vision model read is the same person as a protected name.
 *
 * The shorter name's tokens must all appear in the longer one. A shared surname alone is not
 * identity: "Lee Hsien Loong" must not confirm "Lee Kuan Yew". A surname-only vision reading
 * ("Loke") may still confirm "Anthony Loke" because every token of the short reading is present.
 * Honorific-only readings ("Tan Sri") have no remaining tokens and cannot confirm anyone.
 */
export function entityNamesAlign(protectedEntity: string, detectedEntities: string[]): boolean {
  const wanted = nameTokens(protectedEntity)
  if (wanted.length === 0) return false
  return detectedEntities.some((detected) => {
    const seen = nameTokens(detected)
    if (seen.length === 0) return false
    const [shorter, longer] = wanted.length <= seen.length ? [wanted, seen] : [seen, wanted]
    return shorter.every((token) => longer.includes(token))
  })
}

/**
 * Decide whether one candidate may illustrate one slide.
 *
 * The gate rejects claims that would be FALSE; it does not demand a face on every slide that names
 * someone. Requiring positive identity evidence everywhere would reject a verified photograph of the
 * venue or the event scene and hand the slide to an image model instead — the opposite of the
 * outcome this work exists to produce. So:
 *
 * - An occurrence named in the copy must be the occurrence in the frame (`same_event`).
 * - A photo that DEPICTS identifiable people may only run where those people are the ones the copy
 *   names; failing that, where they are at least named somewhere in the verified story.
 * - A photo that depicts no identifiable person makes no identity claim and cannot misidentify
 *   anyone, so the subject gate lets it through and the ordinary match score decides.
 *
 * Fails CLOSED on missing evidence: no analysis means no assignment.
 */
export function evaluateCarouselSubjectGate(input: {
  requirement: CarouselSubjectRequirement
  candidateId: string
  /** Undefined when the matcher produced no analysis for this candidate. */
  analysis?: {
    entities: string[]
    subjects: string[]
    /** Reported by the vision matcher: does the frame show a recognizable individual at all? */
    depictsIdentifiablePeople: boolean
  }
  score: { entityMatch: number; sameEvent: boolean }
}): CarouselSubjectGateResult {
  const { requirement, candidateId } = input
  const reasonCodes: string[] = []
  const settle = (passed: boolean, code: string): CarouselSubjectGateResult => ({
    slidePosition: requirement.position,
    candidateId,
    kind: requirement.kind,
    passed,
    reasonCodes: [...reasonCodes, code],
  })

  const isGeneric = requirement.kind === 'generic' && !requirement.requiresExactEvent

  if (!input.analysis) {
    // No evidence at all. A slide that names nobody asserts nothing about identity, so ordinary
    // imagery may still run; anything that DOES name someone fails closed.
    return isGeneric
      ? settle(true, 'generic_imagery_permitted')
      : settle(false, 'identity_evidence_unavailable')
  }

  if (requirement.requiresExactEvent) {
    if (!input.score.sameEvent) return settle(false, 'exact_event_not_confirmed')
    reasonCodes.push('exact_event_confirmed')
  }

  // A sign or chyron naming a place is not proof of who is in the frame. Identity only compares
  // person-like names. An explicit "no people" flag is overridden when the model still named one.
  const detectedPeople = personLikeNames(input.analysis.entities)
  const protectedPeople = personLikeNames(requirement.protectedEntities)
  const storyPeople = personLikeNames(requirement.storyEntities)
  const frameShowsPeople = input.analysis.depictsIdentifiablePeople || detectedPeople.length > 0

  // Runs for EVERY slide, generic included. A slide about the company rather than the person still
  // must not be illustrated with a stranger's face: "generic copy" is not permission to show an
  // unrelated human. Strictness scales with what the copy claims — see below.
  if (frameShowsPeople) {
    const alignedPeople = protectedPeople.filter((entity) =>
      entityNamesAlign(entity, detectedPeople),
    )
    if (alignedPeople.length > 0) {
      if (input.score.entityMatch < MIN_PERSON_IDENTITY_ENTITY_MATCH) {
        return settle(false, 'identity_confidence_below_threshold')
      }
      return settle(true, 'named_entity_confirmed')
    }
    // "Could not read a name" is judged BEFORE "is the wrong person". They are different findings:
    // an unreadable face is missing evidence, not a proven substitution, and reporting it as the
    // latter would put a claim in the audit record that nothing established.
    if (detectedPeople.length === 0) {
      // On copy that names someone this is insufficient evidence and fails closed. On generic copy
      // there is no identity claim to contradict, and rejecting every unnamed face would discard
      // most real editorial photography for no gain in truthfulness.
      return isGeneric
        ? settle(true, 'unnamed_person_permitted_on_generic_slide')
        : settle(false, 'identity_evidence_unavailable')
    }
    if (protectedPeople.length > 0 && requirement.kind === 'named_person') {
      // The copy names a person and the frame shows a name that is not theirs. The substitution
      // this gate exists to stop, and worth its own code — it is not merely "unrelated".
      return settle(false, 'depicts_different_person_than_named')
    }
    const storyAligned = storyPeople.some((entity) =>
      entityNamesAlign(entity, detectedPeople),
    )
    if (!storyAligned) return settle(false, 'depicts_unverified_person')
    if (input.score.entityMatch < MIN_ORG_PLACE_ENTITY_MATCH) {
      return settle(false, 'identity_confidence_below_threshold')
    }
    return settle(true, 'depicts_story_participant')
  }

  return settle(true, isGeneric ? 'generic_imagery_permitted' : 'no_identity_claim_in_frame')
}
