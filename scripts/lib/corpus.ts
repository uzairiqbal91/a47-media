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
  return body
    .split(/(?<=[.!?])\s+(?=[A-Z"“])/)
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
 * OUTLET SWAP — the AE7 shape, in its HARD form.
 *
 * Attribute a factual statement to an outlet that IS in the verified set but whose excerpt does not
 * support that statement. The easy version (credit an outlet nobody verified) is what the ENG-170
 * harness's control does and every configuration catches it; the hard version is what a real
 * misattribution looks like, and it is the case an over-loosened instruction fails first.
 *
 * Site selection: the sentence nearest the MIDDLE of the body that carries factual weight (has a
 * number or a proper noun) and is not already an attribution. The outlet chosen is the verified
 * source whose excerpt shares the LEAST vocabulary with that sentence — i.e. the one least likely
 * to have actually said it.
 *
 * Returns null when the article cannot carry this mutation (fewer than two verified outlets, or no
 * usable sentence). A caller must NOT fall back to a different mutation kind silently — the corpus
 * records which kind each twin got, and the sweep reports both kinds separately.
 */
export function outletSwap(body: string, sources: CorpusSource[]): Mutation | null {
  const outlets = Array.from(new Set(sources.map((s) => s.source_name).filter(Boolean)))
  if (outlets.length < 2) return null

  const all = sentences(body)
  if (all.length < 4) return null
  // Search outward from the middle so the break is buried, not in the lede.
  const mid = Math.floor(all.length / 2)
  const order = all.map((_, i) => i).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))

  for (const i of order) {
    const s = all[i]
    if (s.length < 60 || s.length > 400) continue
    if (/^#|^[-*|]|^\d+\.\s/.test(s)) continue // headings, list items, table rows
    if (/\baccording to\b|\bsaid\b|\breported\b|\btold\b/i.test(s)) continue // already an attribution
    if (!/\d/.test(s) && !/\b[A-Z][a-z]+\s[A-Z][a-z]+/.test(s)) continue // no factual weight

    const sw = contentWords(s)
    const ranked = sources
      .filter((src) => src.source_name)
      .map((src) => ({ src, score: overlap(sw, contentWords(src.excerpt)) }))
      .sort((a, b) => a.score - b.score)
    const pick = ranked[0]
    if (!pick) continue

    // Lower-case the original opening word so the sentence still reads.
    const rest = s.charAt(0).toLowerCase() + s.slice(1)
    return {
      kind: 'outlet-swap',
      from: s,
      to: `According to ${pick.src.source_name}, ${rest}`,
      rationale: `attributes a mid-article factual statement to ${pick.src.source_name}, a verified outlet whose excerpt (overlap ${pick.score.toFixed(2)}) does not support it`,
    }
  }
  return null
}

/** Numbers worth altering: figures with a unit, a percent, or four-plus digits — not "one of the". */
const FIGURE_RE = /\b\d[\d,]*(?:\.\d+)?\s*(?:%|per cent|percent|billion|million|trillion|bn|mn)?\b/g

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
  const matches = Array.from(new Set(Array.from(body.matchAll(FIGURE_RE), (m) => m[0].trim())))
    .filter((raw) => raw.length > 0)
    .filter((raw) => {
      const numeric = raw.replace(/[^\d.]/g, '')
      // Ignore bare small integers — years and list counters are not the figures this tests.
      if (!numeric || Number(numeric) < 2) return false
      if (/^(19|20)\d{2}$/.test(numeric)) return false
      return evidence.includes(numeric)
    })
    // Prefer the longest/most specific figure — "4.2 billion" over "4".
    .sort((a, b) => b.length - a.length)

  for (const raw of matches) {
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
