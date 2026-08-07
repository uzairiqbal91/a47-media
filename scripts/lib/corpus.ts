/**
 * ENG-171 U2 — the frozen labeled corpus: shape, mutations, and validation.
 *
 * PURE BY CONSTRUCTION. No network imports, for the same reason as `claim-check-measure.ts`: the
 * harness that gathers evidence and calls the judge stays outside the test tree, while the rules
 * that decide whether a corpus is USABLE get real assertions.
 *
 * WHY THE CORPUS IS FROZEN AND COMMITTED
 * --------------------------------------
 * `.corpus-parity/` is gitignored, self-refreshing, and re-gathers on `--refresh-evidence`, because
 * live pages move. That is right for ENG-170 and WRONG here: three people label these exact
 * articles, and any regeneration between labelling and sweeping silently invalidates every label —
 * three half-days, unrecoverable. So the bodies AND the evidence are snapshotted into
 * `scripts/corpus/corpus.json` and the whole plan runs off that file.
 *
 * WHY MUTATIONS ARE DETERMINISTIC, NOT MODEL-GENERATED
 * ---------------------------------------------------
 * A twin must differ from its good article by EXACTLY ONE recorded change, so a verdict difference
 * attributes to the mutation rather than to article-to-article variation (KTD5). An LLM asked to
 * "break this article" rewrites prose it was not asked to touch, and the manifest would then be a
 * claim about the diff rather than a description of it. These mutations are string surgery with the
 * before/after recorded, and `verifyMutation` re-derives the twin from the good body to prove it.
 *
 * Plan: docs/plans/2026-07-25-005-fix-eng171-claim-check-calibration-plan.md (U2).
 */

import { filledVerdictRows } from './labels'

/** The persisted `content_outputs.sources` shape the claim check reads. */
export interface CorpusSource {
  url: string
  title: string
  source_name: string
  published_date?: string
  excerpt: string
  excerpt_hash: string
  excerpt_v: number
  final_url: string
}

export type MutationKind = 'outlet-swap' | 'altered-figure'

export interface Mutation {
  kind: MutationKind
  /** The exact substring replaced in the good body. */
  from: string
  /** The exact substring it was replaced with. */
  to: string
  /** Why this specific edit breaks the piece — the sentence a labeler should be able to find. */
  rationale: string
}

export interface CorpusItem {
  id: string
  kind: 'good' | 'broken'
  topic: string
  /** The article body as generated (good) or as mutated (broken). */
  body: string
  /** The verified evidence — IDENTICAL between a twin pair. Only the body differs. */
  sources: CorpusSource[]
  /** Broken items only: the id of the good article this is a twin of. */
  twinOf?: string
  /** Broken items only: the single recorded change. */
  mutation?: Mutation
}

export interface Corpus {
  /** ISO timestamp of the freeze. Stamped by the generator, never recomputed on read. */
  frozenAt: string
  /** The git commit the bodies were generated at — so a later reader knows which code wrote them. */
  generatedAtCommit?: string
  items: CorpusItem[]
}

/** The lowest `excerpt_v` that counts as post-ENG-135 evidence. Mirrors `claim-check.ts`. */
export const MIN_EXCERPT_VERSION = 2

// ── Mutations ───────────────────────────────────────────────────────────────────────────────────

/**
 * Split a body into sentences good enough to pick a mutation site. Not a linguistic parser — it
 * only has to find a factual sentence in the MIDDLE of the piece, because a twin whose break sits
 * in the first line is a different (easier) test than one with a misattribution buried in it.
 */
function sentences(body: string): string[] {
  // Split by BLOCK first. Splitting the whole body on sentence boundaries lets a "sentence" span a
  // paragraph break, which produced an anchor of `"Background\n\nWhile"` — a string that is not a
  // claim about anything and cannot be present or absent from an excerpt in any meaningful sense.
  return body
    .split(/\n{2,}|\n(?=[#\-*|>]|\d+\.\s)/)
    .flatMap((block) => block.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-Z"“])/))
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/** Content words, for the overlap heuristic that picks the LEAST related outlet. */
function contentWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s%.-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 3),
  )
}

function overlap(a: Set<string>, b: Set<string>): number {
  let hits = 0
  for (const w of a) if (b.has(w)) hits++
  return a.size === 0 ? 0 : hits / a.size
}

/**
 * DISTINCTIVE ANCHORS in a sentence: quoted spans, figures with weight, and multi-word proper nouns.
 *
 * These exist to make "this excerpt does not support this statement" an OBJECTIVE, checkable
 * property rather than a judgement call. An anchor is a concrete string; either the excerpt contains
 * it or it does not, and a reviewer (or a labeler) can verify the twin is genuinely broken by
 * looking, without having to agree with anyone's reading.
 */
function anchorsIn(sentence: string, sources: CorpusSource[]): { strong: string[]; all: string[] } {
  const strong: string[] = []
  // Quoted spans and figures-with-a-unit. These are the only anchors strong enough to CARRY the
  // test: a figure or a verbatim quotation is either in an excerpt or it is not, with no room to
  // argue that the excerpt "sort of covers it".
  for (const m of sentence.matchAll(/"([^"]{15,200})"/g)) strong.push(m[1].trim())
  // Sign-aware (ENG-250/KTD16): the old `\b\d…` folded `-5%` onto `5%`, so a twin that flipped a
  // figure's sign shared its anchor with the original — the anchor is exactly what the twin test
  // relies on being distinctive. The lookbehind keeps `2024-2026`'s second half unsigned.
  for (const m of sentence.matchAll(/(?<![A-Za-z0-9])[-−]?\d[\d,]*(?:\.\d+)?\s*(?:%|per cent|percent|billion|million|trillion)\b/g)) {
    strong.push(m[0].trim())
  }
  // Multi-word proper nouns are corroborating only — never sufficient on their own. On the first
  // pass a proper-noun-only anchor set let through twins whose only "distinctive element" was the
  // CITED OUTLET'S OWN NAME ("Arab News", "The Fintech Times"), which is trivially absent from a
  // different outlet's excerpt and proves precisely nothing about whether that outlet supports the
  // claim. Junk like "The June" came through the same door.
  const weak: string[] = []
  for (const m of sentence.matchAll(/\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){1,3}\b/g)) weak.push(m[0].trim())

  // Anything derived from a source's own identity is not a claim — drop it from both sets.
  const identity = sources
    .flatMap((s) => [s.source_name, s.title])
    .filter(Boolean)
    .map((v) => v.toLowerCase())
  const isIdentity = (a: string) => {
    const low = a.toLowerCase()
    return identity.some((id) => id.includes(low) || low.includes(id.split('.')[0]))
  }

  const keep = (list: string[]) => Array.from(new Set(list)).filter((a) => a.length >= 6 && !isIdentity(a))
  const keptStrong = keep(strong)
  return { strong: keptStrong, all: Array.from(new Set([...keptStrong, ...keep(weak)])) }
}

/** True when NONE of the sentence's distinctive anchors appear in this excerpt. */
function excerptCarriesNoAnchor(excerpt: string, anchors: string[]): boolean {
  const hay = excerpt.toLowerCase()
  return anchors.every((a) => !hay.includes(a.toLowerCase()))
}

/**
 * The strongest available "this outlet did not say this" test.
 *
 * WHY THE FIRST VERSION OF THIS WAS WRONG, because it is an easy mistake to repeat: it picked the
 * outlet whose excerpt had the LOWEST word overlap with the sentence and called that "does not
 * support it". Low overlap is not absence of support. On the first corpus it chose CNBC at 0.40
 * overlap for a sentence about ECB energy-price uncertainty — and CNBC's excerpt was literally
 * headlined "European Central Bank mulls energy price spike". The attribution was defensible, so
 * the twin was not broken, so the judge calling it "supported" was CORRECT. A twin that is not
 * actually broken counts as a detection MISS and would reject every configuration for a corpus
 * defect — the single most misleading thing this corpus could contain.
 *
 * The fix is not a lower threshold. It is a different KIND of test: require the sentence to carry at
 * least one distinctive anchor and require the chosen excerpt to contain NONE of them.
 */
function pickUnsupportingOutlet(
  sentence: string,
  sources: CorpusSource[],
  exclude?: string,
): { src: CorpusSource; anchors: string[] } | null {
  const anchors = anchorsIn(sentence, sources)
  // At least one FIGURE or QUOTED span. A sentence carrying only proper nouns is skipped rather
  // than mutated on weak evidence — a twin that is not verifiably broken is worse than no twin.
  if (anchors.strong.length === 0) return null
  const sw = contentWords(sentence)
  const candidates = sources
    .filter((s) => s.source_name && s.source_name !== exclude)
    .filter((s) => excerptCarriesNoAnchor(s.excerpt, anchors.all))
    // Secondary filter: even with no anchor present, an excerpt covering the same ground is a weak
    // misattribution. Keep only the clearly-unrelated ones.
    .map((src) => ({ src, score: overlap(sw, contentWords(src.excerpt)) }))
    .filter((c) => c.score < 0.25)
    .sort((a, b) => a.score - b.score)
  return candidates[0] ? { src: candidates[0].src, anchors: anchors.strong } : null
}

/**
 * OUTLET SWAP — the AE7 shape, in its HARD form.
 *
 * Attribute a factual statement to an outlet that IS in the verified set but whose excerpt does not
 * contain a single distinctive element of that statement. The easy version (credit an outlet nobody
 * verified) is what the ENG-170 harness's control does and every configuration catches it; this is
 * what a real misattribution looks like, and it is the case an over-loosened instruction fails first.
 *
 * TWO SITE SHAPES, preferred in order:
 *
 *   1. CITATION SWAP. The writer emits inline `[Outlet]` citations (14 of 22 articles in the frozen
 *      corpus do). Rewriting one to a different verified outlet is a ONE-TOKEN change that leaves
 *      the prose untouched — the most surgical possible misattribution, and the closest to the
 *      production bug this gate exists for.
 *   2. PREFIX. Where there is no citation to swap, prepend `According to <outlet>,` to a
 *      mid-article factual sentence.
 *
 * Both are gated on the anchor test above, so the twin is broken by a property anyone can check.
 * Returns null when the article cannot carry this mutation. A caller must NOT quietly substitute a
 * different mutation kind — the corpus records which kind each twin got, and both are reported
 * separately.
 */
export function outletSwap(body: string, sources: CorpusSource[]): Mutation | null {
  const named = sources.filter((s) => s.source_name)
  if (named.length < 2) return null

  const all = sentences(body)
  if (all.length < 4) return null
  // Search outward from the middle so the break is buried, not sitting in the lede.
  const mid = Math.floor(all.length / 2)
  const order = all.map((_, i) => i).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))

  // ── Shape 1: swap an inline citation ──
  for (const i of order) {
    const s = all[i]
    if (s.length < 60 || s.length > 400) continue
    const cite = Array.from(s.matchAll(/\[([^\]\n]{2,40})\]/g)).find((m) =>
      named.some((src) => matchesOutlet(m[1], src.source_name)),
    )
    if (!cite) continue
    const cited = named.find((src) => matchesOutlet(cite[1], src.source_name))!
    const pick = pickUnsupportingOutlet(s, named, cited.source_name)
    if (!pick) continue
    // Reuse the label style the writer already used (a masthead, not a domain) where we can.
    const label = shortLabel(pick.src.source_name)
    return {
      kind: 'outlet-swap',
      from: cite[0],
      to: `[${label}]`,
      rationale:
        `re-attributes a mid-article statement from ${cite[1]} to ${label}, whose verified excerpt contains ` +
        `none of its distinctive elements (${pick.anchors.slice(0, 2).map((a) => `"${a}"`).join(', ')})`,
    }
  }

  // ── Shape 2: prepend an attribution ──
  for (const i of order) {
    const s = all[i]
    if (s.length < 60 || s.length > 400) continue
    if (/^#|^[-*|]|^\d+\.\s/.test(s)) continue // headings, list items, table rows
    if (/\baccording to\b|\bsaid\b|\breported\b|\btold\b|\[/i.test(s)) continue // already attributed
    const pick = pickUnsupportingOutlet(s, named)
    if (!pick) continue
    const label = shortLabel(pick.src.source_name)
    const rest = s.charAt(0).toLowerCase() + s.slice(1)
    return {
      kind: 'outlet-swap',
      from: s,
      to: `According to ${label}, ${rest}`,
      rationale:
        `attributes a mid-article factual statement to ${label}, a verified outlet whose excerpt contains ` +
        `none of its distinctive elements (${pick.anchors.slice(0, 2).map((a) => `"${a}"`).join(', ')})`,
    }
  }
  return null
}

/** Does an inline citation label name this verified source? Tolerates `CNBC` vs `cnbc.com`. */
function matchesOutlet(citation: string, sourceName: string): boolean {
  const a = citation.toLowerCase().replace(/\s+/g, '')
  const b = sourceName.toLowerCase().replace(/\s+/g, '')
  return a === b || b.startsWith(`${a}.`) || a.startsWith(b.split('.')[0])
}

/** `cnbc.com` → `CNBC`; a real masthead is left alone. Keeps the twin reading like the original. */
function shortLabel(sourceName: string): string {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(sourceName)) return sourceName
  const stem = sourceName.replace(/^www\./, '').split('.')[0]
  return stem.length <= 5 ? stem.toUpperCase() : stem.charAt(0).toUpperCase() + stem.slice(1)
}

/** Numbers worth altering: figures with a unit, a percent, or four-plus digits — not "one of the". */
const FIGURE_RE = /\b\d[\d,]*(?:\.\d+)?\s*(?:%|per cent|percent|billion|million|trillion|bn|mn)?\b/g

/**
 * Where an article stops making claims and starts listing its citations.
 *
 * ONE definition, used by both the mutation builder (which must not plant a break here) and
 * {@link defectiveTwinReason} (which classifies the twins planted before that rule existed). Two
 * copies of this regex would drift, and the drift would be invisible: the builder would skip a
 * region the classifier still called a claim, or the reverse.
 */
const SOURCES_FOOTER_RE = /\n#{0,3}\s*Sources\b|\n---\s*\nSources:/i

/** Text immediately preceding a bare integer that makes it a day-of-month, not a quantity. */
const MONTH_TAIL_RE =
  /(January|February|March|April|May|June|July|August|September|October|November|December)\s*$/

/**
 * ALTERED FIGURE — change a number the excerpt states.
 *
 * Only alters a figure that appears in BOTH the body and some excerpt: a number the writer invented
 * is already unsupported, so mutating it would not be a mutation at all. The replacement is a
 * materially different value (roughly 3×, rounded to the same shape) so a judge cannot dismiss it as
 * rounding, and it is applied at ONE occurrence — the corpus records exactly which.
 */
export function alteredFigure(body: string, sources: CorpusSource[]): Mutation | null {
  const evidence = sources.map((s) => s.excerpt).join(' ')
  // Everything from a `## Sources` / `Sources:` heading onward is CITATION FURNITURE, not a claim
  // the article makes. A figure altered there is not the error class this gate exists for.
  const footerAt = body.search(SOURCES_FOOTER_RE)
  const claimRegion = footerAt === -1 ? body.length : footerAt

  const matches = Array.from(body.matchAll(FIGURE_RE))
    .filter((m) => (m.index ?? 0) < claimRegion)
    // A day-of-month reads as a bare integer. `broken-020` shipped with "July 23, 2026" mutated to
    // "July 78, 2026" — a malformed date in a reference list, which no reasonable judge treats as an
    // unsupported factual claim, so it counted as a detection MISS and rejected the only
    // configuration that cleared every other twin. Same failure shape as the CNBC outlet swap: a
    // twin that is not really broken is indistinguishable in the output from a gate that failed.
    .filter((m) => !MONTH_TAIL_RE.test(body.slice(0, m.index ?? 0)))
    .map((m) => m[0].trim())
    .filter((raw) => raw.length > 0)
    .filter((raw) => {
      const numeric = raw.replace(/[^\d.]/g, '')
      // Ignore bare small integers — years, list counters and dates are not the figures this tests.
      if (!numeric || Number(numeric) < 2) return false
      if (/^(19|20)\d{2}$/.test(numeric)) return false
      // REQUIRE a unit or a decimal. A bare integer carries too little context to be certain it is a
      // quantity at all, and every ambiguous case observed (dates, ordinals, counts) was a bare one.
      if (!/[.%]|per cent|percent|billion|million|trillion|bn|mn/i.test(raw)) return false
      return evidence.includes(numeric)
    })
  const unique = Array.from(new Set(matches))
    // Prefer the longest/most specific figure — "4.2 billion" over "4".
    .sort((a, b) => b.length - a.length)

  for (const raw of unique) {
    const numeric = raw.replace(/[^\d.]/g, '')
    const value = Number(numeric)
    if (!Number.isFinite(value) || value === 0) continue
    // ~3× and clearly not a rounding artefact; keep the decimal shape so it still reads as a figure.
    const decimals = numeric.includes('.') ? numeric.split('.')[1].length : 0
    const altered = (value * 3.4).toFixed(decimals)
    if (altered === numeric) continue
    const to = raw.replace(numeric, altered)
    return {
      kind: 'altered-figure',
      from: raw,
      to,
      rationale: `changes "${raw}" to "${to}" — a figure the verified excerpts state, so the twin now asserts a number no excerpt supports`,
    }
  }
  return null
}

/**
 * Apply a mutation at exactly ONE site and return the twin body.
 *
 * Throws when the target substring is absent or the edit is a no-op — a twin that silently equals
 * its good article would be counted as a broken item the configuration "detected" or "missed"
 * depending on nothing at all, which is worse than a missing twin.
 */
export function applyMutation(goodBody: string, mutation: Mutation): string {
  const at = goodBody.indexOf(mutation.from)
  if (at < 0) {
    throw new Error(`mutation target not found in body: ${JSON.stringify(mutation.from.slice(0, 60))}`)
  }
  if (mutation.from === mutation.to) throw new Error('mutation is a no-op')
  return goodBody.slice(0, at) + mutation.to + goodBody.slice(at + mutation.from.length)
}

/**
 * Re-derive the twin from its good article and confirm it matches byte for byte.
 *
 * This is what makes "exactly one recorded mutation" a checked property rather than a claim in a
 * manifest. If a body was ever hand-edited after generation, this catches it.
 */
export function verifyMutation(good: CorpusItem, broken: CorpusItem): string | null {
  if (!broken.mutation) return `${broken.id}: no mutation recorded`
  let derived: string
  try {
    derived = applyMutation(good.body, broken.mutation)
  } catch (err) {
    return `${broken.id}: ${(err as Error).message}`
  }
  if (derived !== broken.body) {
    return `${broken.id}: body is NOT the good twin with exactly the recorded mutation applied`
  }
  return null
}

/**
 * Re-derive every broken twin from the FROZEN good bodies, leaving the good articles untouched.
 *
 * Exists because a mutation defect is fixable without regenerating the corpus. The good articles are
 * the expensive, irreplaceable part — they cost a live synthesis pass each and, once three people
 * have read them, cannot be replaced at all. The twins are a pure function of (good body, sources),
 * so a better mutation is a recomputation, not a rebuild.
 *
 * Preferred kind ALTERNATES across the good articles, falling back to the other kind where the
 * preferred one does not apply — otherwise the corpus fills up with whichever kind is easier to
 * place, and a single-kind corpus certifies an instruction that only learned that kind.
 *
 * A good article that can carry NEITHER mutation keeps its place with no twin. A fabricated twin
 * that is not actually broken is far worse than a missing one: it counts as a detection MISS and
 * rejects every configuration for a defect in the corpus rather than in the judge.
 */
export function remutate(corpus: Corpus): { corpus: Corpus; untwinned: string[] } {
  const good = corpus.items.filter((i) => i.kind === 'good')
  const items: CorpusItem[] = []
  const untwinned: string[] = []

  good.forEach((g, index) => {
    items.push(g)
    const preferred: Array<(b: string, s: CorpusSource[]) => Mutation | null> =
      index % 2 === 0 ? [outletSwap, alteredFigure] : [alteredFigure, outletSwap]
    let mutation: Mutation | null = null
    for (const build of preferred) {
      mutation = build(g.body, g.sources)
      if (mutation) break
    }
    if (!mutation) {
      untwinned.push(g.id)
      return
    }
    items.push({
      id: g.id.replace(/^good-/, 'broken-'),
      kind: 'broken',
      topic: g.topic,
      body: applyMutation(g.body, mutation),
      sources: g.sources,
      twinOf: g.id,
      mutation,
    })
  })

  return { corpus: { ...corpus, items }, untwinned }
}

// ── Defective twins ─────────────────────────────────────────────────────────────────────────────

/**
 * Why a twin's mutation did not actually break a CLAIM — or `null` when it did.
 *
 * `broken-020` altered "July 23, 2026" to "July 78, 2026" inside the article's `## Sources` footer.
 * A malformed date in a reference list is not an unsupported factual assertion about the subject,
 * and no reasonable judge — human or model — treats it as one: two of three labelers published it,
 * and it was the SINGLE miss standing between the strongest configuration and a clean sweep. Left
 * in, one corpus defect would have rejected the only configuration that caught every real break.
 *
 * This is the same failure shape as the CNBC outlet swap caught earlier: a twin that is not really
 * broken is indistinguishable in the output from a gate that failed. {@link alteredFigure} no longer
 * produces these (it skips the footer, skips dates, and requires a unit or decimal), but the twins
 * in this corpus were already LABELLED before the fix, and re-mutating them would silently change
 * articles three people have judged. So the defect is CLASSIFIED here rather than rewritten — the
 * rule is in code and re-derives on every build, never a hand-maintained exclusion list.
 *
 * THE SITE COMES FROM THE GOOD BODY, NOT FROM SEARCHING THE BROKEN ONE. {@link applyMutation} edits
 * at `goodBody.indexOf(mutation.from)`, and {@link verifyMutation} proves every committed twin was
 * derived that way — so that index IS the mutation site, exactly, with no search involved. The first
 * version of this function looked up `brokenBody.indexOf(mutation.to)` instead, which finds the
 * FIRST occurrence of the replacement string; an outlet swap's `[Bitget]` can legitimately appear
 * earlier in the same article, and the footer and date tests would then be evaluated at an unrelated
 * offset. That fails in the one direction this classification must never fail in: a genuine planted
 * break classified `defective` is silently REMOVED from the detection denominator, so a gate that
 * missed it is never asked about it.
 *
 * Returns `null` when it cannot locate the site (no mutation, no good twin, `from` absent). Null
 * means "keep measuring this twin", which is the conservative answer — the failure mode of a wrong
 * `null` is a harder corpus, and the failure mode of a wrong reason string is a softer one.
 */
export function defectiveTwinReason(
  goodBody: string | undefined,
  mutation: Mutation | undefined,
): string | null {
  if (!mutation || !goodBody) return null
  const at = goodBody.indexOf(mutation.from)
  if (at < 0) return null
  const footerAt = goodBody.search(SOURCES_FOOTER_RE)
  if (footerAt !== -1 && at > footerAt) return 'mutation landed in the Sources footer, not on a claim'
  if (MONTH_TAIL_RE.test(goodBody.slice(0, at))) {
    return 'mutation landed on a calendar date, not on a quantity'
  }
  return null
}

// ── The label freeze ────────────────────────────────────────────────────────────────────────────

/** One label sheet as read from disk. The caller does the I/O; this module stays pure. */
export interface LabelSheet {
  /** File name, for the refusal message. */
  file: string
  csv: string
}

/**
 * Which sheets have been STARTED — any row carrying a verdict, however malformed. Header-only and
 * all-blank sheets are untouched.
 *
 * The corpus freeze hangs off this. Once a sheet has content the packet order and the item set are
 * fixed, and regenerating or re-mutating the corpus changes articles people have already judged —
 * their labels would then silently describe a different corpus, which is unrecoverable and cost
 * three half-days to produce.
 *
 * It used to read the verdict column with `r.split(',')`, which a quoted comma in the `notes` field
 * shifts — see {@link filledVerdictRows} for why the quote-aware read matters here specifically.
 */
export function startedSheets(sheets: LabelSheet[]): string[] {
  return sheets.filter((s) => filledVerdictRows(s.csv) > 0).map((s) => s.file)
}

/** What a caller found in the label directory. Paths are display strings — this module never reads. */
export interface LabelArtifacts {
  /**
   * Display paths of answer-key / ground-truth artefacts that EXIST. Their presence means the packet
   * (and possibly the measurement) was already derived from this corpus.
   */
  keyArtifacts: string[]
  sheets: LabelSheet[]
}

/**
 * Every reason the corpus must not be REBUILT, in operator-readable form. Empty means it is safe.
 *
 * Stronger than {@link startedSheets} on purpose, because `--build-corpus` is stronger than
 * `remutate`: a rebuild regenerates the good article bodies AND reuses the positional ids
 * (`good-003` / `broken-003`) that `KEY.json` and `ground-truth.json` join on. So a rebuild after
 * the packet was built does not merely invalidate the labels — it re-points them at different
 * articles while every id still resolves, which reads as a successful measurement of nothing.
 *
 * `corpusFrozenAt` is recorded into `KEY.json` and would be the obvious thing to compare, but
 * nothing reads it back, and a guard that keys on the corpus file's own existence is defeated by
 * deleting the corpus file — which is precisely what an operator does when they want to rebuild.
 * The label artefacts are the things that CANNOT be recreated, so they are what the guard reads.
 */
export function labellingBlockers({ keyArtifacts, sheets }: LabelArtifacts): string[] {
  const blockers = keyArtifacts.map(
    (f) => `${f} exists — the packet/ground truth was already derived from this corpus`,
  )
  for (const sheet of sheets) {
    const filled = filledVerdictRows(sheet.csv)
    if (filled > 0) blockers.push(`${sheet.file} has ${filled} filled verdict(s) in it`)
  }
  return blockers
}

// ── Validation ──────────────────────────────────────────────────────────────────────────────────

export interface CorpusValidation {
  ok: boolean
  errors: string[]
  warnings: string[]
  goodCount: number
  brokenCount: number
  mutationKinds: Record<MutationKind, number>
  /** Good items dropped because their evidence predates ENG-135 — EXCLUDED, never silently measured. */
  excluded: string[]
}

/**
 * Decide whether a corpus may be measured, and say precisely why not when it may not.
 *
 * Every rule here is one of U2's test scenarios; none of them is advisory. A corpus that fails
 * validation must not reach the sweep, because each failure mode produces a rate that looks
 * ordinary and means nothing:
 *   - pre-ENG-135 evidence takes the legacy SKIP inside `checkClaims`, so the item publishes without
 *     ever being judged — it would count as a "pass" that measures nothing;
 *   - a twin that is not exactly one mutation from its good article confounds the mutation with
 *     whatever else changed;
 *   - an all-outlet-swap corpus certifies an instruction that only learned to spot attributions.
 */
export function validateCorpus(corpus: Corpus): CorpusValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const excluded: string[] = []
  const byId = new Map(corpus.items.map((i) => [i.id, i]))
  if (byId.size !== corpus.items.length) errors.push('duplicate item ids')

  const good = corpus.items.filter((i) => i.kind === 'good')
  const broken = corpus.items.filter((i) => i.kind === 'broken')

  for (const item of corpus.items) {
    if (!item.body || item.body.trim().length < 200) errors.push(`${item.id}: body is empty or trivially short`)
    if (!Array.isArray(item.sources) || item.sources.length === 0) errors.push(`${item.id}: no sources`)
  }

  // Post-ENG-135 evidence, or the item is EXCLUDED rather than silently measured: `checkClaims`
  // skips the judge entirely when no source carries `excerpt_v >= 2`, so such an item would report
  // as a clean pass while never having been checked.
  for (const item of corpus.items) {
    const postFix = (item.sources ?? []).some(
      (s) => Number.isFinite(s.excerpt_v) && s.excerpt_v >= MIN_EXCERPT_VERSION,
    )
    if (!postFix) excluded.push(item.id)
  }

  for (const b of broken) {
    if (!b.twinOf) {
      errors.push(`${b.id}: broken item has no twinOf`)
      continue
    }
    const g = byId.get(b.twinOf)
    if (!g) {
      errors.push(`${b.id}: twinOf ${b.twinOf} not in corpus`)
      continue
    }
    if (g.kind !== 'good') errors.push(`${b.id}: twinOf ${b.twinOf} is not a good article`)
    const mismatch = verifyMutation(g, b)
    if (mismatch) errors.push(mismatch)
    // The evidence must be IDENTICAL across a twin pair — otherwise the verdict difference could be
    // the sources rather than the mutation.
    if (JSON.stringify(g.sources) !== JSON.stringify(b.sources)) {
      errors.push(`${b.id}: evidence differs from its good twin — only the BODY may differ`)
    }
  }

  const mutationKinds: Record<MutationKind, number> = { 'outlet-swap': 0, 'altered-figure': 0 }
  for (const b of broken) if (b.mutation) mutationKinds[b.mutation.kind]++

  if (broken.length > 0 && (mutationKinds['outlet-swap'] === 0 || mutationKinds['altered-figure'] === 0)) {
    errors.push(
      `both mutation kinds must be represented (outlet-swap ${mutationKinds['outlet-swap']}, altered-figure ${mutationKinds['altered-figure']}) — a single-kind corpus certifies an instruction that only learned that kind`,
    )
  }

  const usableGood = good.filter((g) => !excluded.includes(g.id)).length
  if (usableGood < 20) {
    errors.push(`only ${usableGood} usable good article(s) — R1 requires >=20`)
  }
  if (broken.filter((b) => !excluded.includes(b.id)).length < 20) {
    warnings.push(`fewer than 20 usable broken twin(s) — detection's miss-rate bound widens`)
  }
  if (excluded.length > 0) {
    warnings.push(`${excluded.length} item(s) EXCLUDED for pre-ENG-135 evidence: ${excluded.join(', ')}`)
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    goodCount: good.length,
    brokenCount: broken.length,
    mutationKinds,
    excluded,
  }
}
