/**
 * ENG-548 — proof that what steers the writer actually reached the writer.
 *
 * ─── WHY THIS EXISTS ───
 *
 * A client-confirmed article length band reached the writer on **2 of 187** Daman runs. Nothing
 * broke, nothing errored, nothing warned: `buildPrompt` resolves the length line as
 * `operatorWords ? … : lensBand`, so an operator's per-run number short-circuited the band a client
 * had agreed to, silently, every day. It was found by accident while testing something unrelated.
 *
 * Auditing the same question one path over found a second instance immediately (ENG-549). The
 * pipeline has TWO text-writer branches and they do not send the same things:
 *
 *   `intent && isTextFormat`      lens ✓  red lines ✓ FRAMED   length ✓
 *   `textPrompt && isTextFormat`  lens ✓  red lines ✓ raw      length ✗   ← 17 live articles
 *
 * ⚠ An earlier version of this comment said that second branch "sends no red lines at all". It does
 * — it pastes the whole guideline, rules included. That claim was reasoned from reading the code
 * rather than tested, and building both prompts and running this receipt over them disproved it.
 * What the branch genuinely lacked was a LENGTH, which is now fixed by the shared `buildLengthLine`.
 * What it still lacks is the framing that marks the rules absolute.
 *
 * Both are the same class of defect: something is *supposed* to reach the writer, and whether it did
 * was never checked. This module makes arrival a recorded fact instead of an assumption.
 *
 * ─── WHAT IT CHECKS, AND WHAT IT DELIBERATELY DOES NOT ───
 *
 * It checks **arrival**, by literal containment in the assembled prompt. It does NOT check
 * obedience, and that distinction is the whole design: ENG-391 spent four measurement rounds
 * establishing that an instruction reaching the writer says nothing about whether the writer
 * follows it. Arrival is cheap, binary and provable. Obedience is neither, and conflating them
 * would make this record dishonest.
 *
 * ─── FAIL-SAFE DIRECTION: RECORD, NEVER BLOCK ───
 *
 * A missing constraint yields a receipt saying so. It never refuses a generation. ENG-326 is the
 * reason: confirming a client's writing constraints once made every generation DISCARD the article
 * and destroyed three of Daman's. A missing constraint is worse prose; a blocked pipeline is no
 * prose, for every client at once, and the check itself is the thing most likely to be wrong.
 */
import { extractRedLines } from '@/lib/content/writer-prompt-signals'
import {
  ARTICLE_LENGTH_LABELS,
  choiceReplacesClientBand,
  type AppliedArticleLength,
  type LengthChoice,
} from '@/lib/content/article-length'
import {
  buildLensPromptBlock,
  NO_LENS_SENTINEL,
  type ResolvedWriterConstraints,
} from '@/lib/lens/writer-constraints'

/**
 * `overridden` is a first-class outcome, not a flavour of absent.
 *
 * A length band replaced by an operator's deliberate request is a different event from a band that
 * silently failed to arrive, and collapsing the two would make the receipt useless for the exact
 * question it was built to answer. `not_applicable` is likewise distinct from `present`: a client
 * with no red lines is not a client whose red lines went missing.
 */
export type ArrivalStatus = 'present' | 'absent' | 'overridden' | 'not_applicable'

export interface ConstraintArrival {
  /** Stable identifier. These land in a stored record and are grouped by in queries — do not rename casually. */
  readonly what: string
  readonly status: ArrivalStatus
  /** Why, when the status alone would not tell a reader what happened. */
  readonly detail?: string
}

export interface ConstraintReceipt {
  readonly checkedAt: string
  readonly promptChars: number
  readonly arrivals: ConstraintArrival[]
  /** Only `absent` items. Something that SHOULD have reached the writer and did not. */
  readonly missing: string[]
  /** Deliberate replacements — currently only a length band an operator overrode. */
  readonly overridden: string[]
  /**
   * The override's NUMBERS, structurally.
   *
   * `arrivals[].detail` states the same thing in a sentence for a human reading the row. A consumer
   * that needs the values must not parse that sentence — the durable chat handler builds the
   * operator's notice from this receipt, and a notice derived by regexing prose would break the
   * first time the wording changed.
   */
  readonly lengthOverride?: { requested: number; confirmedMin: number | null; confirmedMax: number | null }
  /**
   * ENG-992 — the operator's short / standard / in-depth choice and the band it put on the piece
   * (the client's own band for standard), with the client's band beside it. Structured for the same
   * reason as `lengthOverride`: the chat's length notice is built from it, never from prose.
   */
  readonly lengthChoice?: LengthChoice
  /** True when nothing that should have arrived is missing. Overrides do not make it false. */
  readonly ok: boolean
}

/**
 * Whitespace-insensitive containment. A prompt assembled with different line wrapping still counts.
 *
 * ENG-548 review — an EMPTY needle is the only auto-pass. This used to return `true` for anything
 * under 8 normalised characters, so a client whose red lines read "No hype." was recorded `present`
 * with no check performed at all. A silent auto-pass is the one thing a module whose entire value is
 * "`present` means verified" must not contain.
 */
function contains(haystack: string, needle: string): boolean {
  const norm = (s: string): string => s.replace(/\s+/g, ' ').trim()
  const n = norm(needle)
  if (n.length === 0) return true
  return norm(haystack).includes(n)
}

export interface ReceiptInput {
  /** The fully assembled user prompt, exactly as it will be sent. */
  readonly prompt: string
  /** The lens markdown for this run, or the sentinel when the workspace has none. */
  readonly lensMarkdown: string
  readonly constraints: ResolvedWriterConstraints
  /** The rendered guideline the red lines are extracted from. */
  readonly brandContext: string | null | undefined
  /** An operator's per-run word target, when one was set. */
  readonly operatorWords: number | null
  /**
   * The length line the caller ACTUALLY put in the prompt. Three values, three meanings:
   *
   *   the line   → check the prompt carries it
   *   `''`       → the branch DECIDED to send none. `not_applicable`.
   *   `null`     → no branch stated an answer at all. `absent` — this is a finding.
   *
   * Passed in rather than re-derived here, and that is the whole point. This module used to rebuild
   * the expected line with `buildLengthLine` and check the prompt for it: a SECOND derivation of a
   * fact the caller already had, which disagreed with the first the moment the format-spec branch
   * started omitting the line on purpose. Every such run then recorded `article_length: absent` and
   * `ok: false` — filling the one index built to surface real misses with deliberate omissions.
   *
   * ⚠ `''` and `null` are NOT the same, and collapsing them is how this fix would have introduced
   * a worse bug than the one it removed. `generateContentForRun`'s fifth branch — "VIDEO / OTHER:
   * Generic content generation" — also runs for a TEXT format whose spec name has no prompt
   * (`Custom Text`, `Text Post`), and it sends no length line and no constraint block. Nobody
   * decided that; it is the drift this whole ticket is about. A single "empty means fine" rule
   * would have silently certified it. So the two text branches state `''` or the line, and a path
   * that states nothing keeps the finding it has always deserved.
   *
   * ⚠ AND THERE IS NO IN-RECEIPT CROSS-CHECK ON `''`, deliberately. Round 4 added a
   * `bandIsJudgedForFormat` flag so a caller could not certify its own omission; round 5 showed it
   * was a tautology — the caller derived BOTH it and `lengthLineSent` from the same
   * `isArticleTextFormat` in the same call, so the arm could never fire. A guard whose inputs share
   * a derivation checks nothing, and reads as protection.
   *
   * The real risk is the writer's gate and the §15 check's gate DIVERGING, and no fact available at
   * receipt time can see that. It is pinned where it can be: a source-parity guard in
   * `target-article-words.test.ts` asserts both use `isArticleTextFormat`. A divergence fails a
   * test rather than producing a receipt nobody reads.
   */
  readonly lengthLineSent: string | null
  /**
   * Does this writer branch send the confirmed constraint block and a length line at all?
   *
   * Only the two TEXT branches do. The two audio branches and the video/other branch call
   * `lensPromptWithoutConstraints` on purpose — `writer-constraints.ts` says why in its own header:
   * the block is "FOR PROSE-GENERATING SITES ONLY", because a 20-word sentence cap on a broadcast
   * script is a category error.
   *
   * Without this the receipt reported `constraint_block`, every per-key constraint AND the length
   * band as `absent` on every audio and video run — turning `ok: false` into the normal case and
   * filling `content_outputs_constraint_receipt_not_ok`, the one index built to surface real misses,
   * with false positives. That is the failure this ticket exists to end, reproduced by its own
   * instrument.
   */
  readonly prosePromptSite: boolean
  /** ENG-992 — the operator's applied length choice (`appliedArticleLength`), when one was made. */
  readonly lengthChoice?: AppliedArticleLength | null
}

/**
 * What reached the writer, as a record rather than an assumption.
 *
 * ─── WHY THE CONSTRAINT BLOCK IS CHECKED WHOLE ───
 *
 * `buildLensPromptBlock` is called again here and its output checked for containment, rather than
 * re-spelling its lines. `writer-constraints.ts` says why in its own comments: a heading spelled a
 * second time goes stale against the first. A re-spelled `- max_sentence_words: N` would keep
 * passing after someone changed the real one, and a receipt that lies is worse than no receipt.
 *
 * The per-key entries below are derived from that same call for reporting granularity — they never
 * assert a format this module invented.
 */
export function buildConstraintReceipt(input: ReceiptInput): ConstraintReceipt {
  const { prompt, lensMarkdown, constraints, brandContext, operatorWords, prosePromptSite, lengthLineSent, lengthChoice } = input
  const arrivals: ConstraintArrival[] = []
  let lengthOverride: ConstraintReceipt['lengthOverride']
  /** ENG-992 — false only when a short / in-depth line was chosen and did not reach the prompt. */
  let choiceArrived = true

  // ─── 1. The brand lens ───
  const hasLens = Boolean(lensMarkdown) && lensMarkdown !== NO_LENS_SENTINEL
  arrivals.push({
    what: 'lens',
    status: !hasLens ? 'not_applicable' : contains(prompt, lensMarkdown) ? 'present' : 'absent',
    ...(hasLens ? {} : { detail: 'workspace has no lens document' }),
  })

  // ─── 2. The publisher's red lines ───
  // Checks that the client's rules ARRIVE, in any form. The format-spec branch passes this by
  // pasting the whole guideline; what it lacks is the framing that marks them absolute, which is a
  // different and softer gap (ENG-549) and deliberately not something this asserts.
  const redLines = extractRedLines(brandContext)
  arrivals.push({
    what: 'red_lines',
    status: !redLines
      ? 'not_applicable'
      : contains(prompt, redLines) ? 'present' : 'absent',
    ...(redLines ? {} : { detail: 'client states no red lines' }),
  })

  // ─── 3. The confirmed writing-constraint block, whole ───
  const block = buildLensPromptBlock(lensMarkdown, constraints)
  const blockArrived = prosePromptSite && contains(prompt, block)
  arrivals.push({
    what: 'constraint_block',
    status: !prosePromptSite ? 'not_applicable' : blockArrived ? 'present' : 'absent',
    detail: prosePromptSite
      ? `provenance: ${constraints.provenance}`
      : 'not a prose site — audio and video writers are sent the lens without the constraint block',
  })

  // Per-key granularity, derived from the block that was just built — never from a format spelled
  // here. If the block arrived whole, each key in it arrived with it.
  if (prosePromptSite) {
    for (const key of ['max_sentence_words', 'max_paragraph_sentences', 'rhetorical_questions_in_body', 'exclamation_points_in_body']) {
      if (!block.includes(`${key}:`)) continue
      arrivals.push({ what: key, status: blockArrived && contains(prompt, key) ? 'present' : 'absent' })
    }
    // ENG-548 review — the heading is taken FROM the block just built, never re-spelled here. A
    // literal `'CONFIRMED ARTICLE REQUIREMENTS'` is exactly what this module's own header forbids:
    // rename it in `renderConstraintsBlock` and every confirmed workspace records `absent` forever
    // with nothing red in CI.
    const requirementsHeading = block.match(/^#{1,6} .*ARTICLE REQUIREMENTS.*$/m)?.[0]
    if (constraints.articleRequirements && requirementsHeading) {
      arrivals.push({
        what: 'article_requirements',
        status: blockArrived && contains(prompt, requirementsHeading) ? 'present' : 'absent',
      })
    }
  }

  // ─── 4. The article length band ───
  //
  // The one this ticket started from, and the only entry that can be `overridden`. When an operator
  // set a number the writer is told THAT number and not the band — deliberately, so the prompt does
  // not carry two contradicting lengths. The band is recorded here instead, which is what makes the
  // override a visible decision rather than the silent daily accident it has been.
  const band = constraints.articleLength ?? null
  const hasBand = band?.min != null || band?.max != null
  const bandText = hasBand ? `${band?.min ?? '?'}-${band?.max ?? '?'} words` : null

  if (!prosePromptSite) {
    // ENG-548 review — no length line is built off a prose site, so there is nothing to arrive and
    // nothing to override. Reporting an override here told an operator who asked for "a 400-word
    // podcast script" that their client's ARTICLE band had been replaced by a number that governed
    // nothing: neither value ever reached that writer.
    arrivals.push({
      what: 'article_length',
      status: 'not_applicable',
      detail: 'not a prose site — no length line is sent to audio or video writers',
    })
  } else if (choiceReplacesClientBand(lengthChoice) && operatorWords == null) {
    // ENG-992 — the operator chose short / in-depth, so the writer is told THAT band and not the
    // client's. Before `!hasBand`: a client with no band still had a length asked for, and a line
    // that failed to arrive is a miss whatever the client confirmed.
    const chosenText = `${ARTICLE_LENGTH_LABELS[lengthChoice.choice]} (${lengthChoice.min}-${lengthChoice.max} words)`
    const arrived = lengthLineSent !== null && lengthLineSent !== '' && contains(prompt, lengthLineSent)
    choiceArrived = arrived
    arrivals.push({
      what: 'article_length',
      status: !arrived ? 'absent' : hasBand ? 'overridden' : 'present',
      detail: hasBand
        ? `operator chose ${chosenText}; client confirmed ${bandText}`
        : `operator chose ${chosenText}`,
    })
  } else if (!hasBand) {
    // ⚠ ORDER MATTERS, and review round 3 caught it the wrong way round. This must resolve BEFORE
    // the "no line was built" arm below: with no confirmed band there is no client constraint that
    // could have gone missing, whatever the caller did or did not send. Testing the carrier first
    // turned every band-less `Custom Text` run into a recorded miss — contradicting this module's
    // own "absence of a rule is not a missing rule" invariant, in the index it exists to keep clean.
    arrivals.push({ what: 'article_length', status: 'not_applicable', detail: 'no confirmed band' })
  } else if (lengthLineSent === null) {
    // A band exists and no branch stated an answer about it. That is a finding, not a shrug: the
    // generic writer branch serves text formats with no registered prompt and sends neither the
    // band nor the constraint block.
    arrivals.push({
      what: 'article_length',
      status: 'absent',
      detail: `client confirmed ${bandText}, and this path built no length line at all`,
    })
  } else if (lengthLineSent === '' && operatorWords != null) {
    // ⚠ ORDER: before the plain deliberate-omission arm below. An operator set a per-run word target
    // and this branch sent no length line at all, so the operator's own number reached the writer no
    // more than the client's band did. Two numbers were stated and neither arrived; resolving that
    // as `not_applicable` would file it as a decision.
    //
    // This does NOT set `lengthOverride`, and that is correct rather than an omission: that field
    // means "the operator's number REPLACED the client's band", which `lengthOverrideFromReceipt`
    // turns into a notice naming both. Nothing replaced anything here. The run lands in the not-ok
    // index with the operator's number in the detail, which is the true account of it.
    arrivals.push({
      what: 'article_length',
      status: 'absent',
      detail: `operator asked for ${operatorWords} words and no length line was sent at all`,
    })
  } else if (lengthLineSent === '') {
    // ENG-549 review round 2 — the caller sent no length line ON PURPOSE, on a format nothing grades
    // against the band and with no operator target outstanding. Each such format states its own hard
    // limit in its own system prompt. A deliberate omission is `not_applicable`; recording it as
    // `absent` is how a failure index fills with things nobody got wrong.
    arrivals.push({
      what: 'article_length',
      status: 'not_applicable',
      detail: `client confirmed ${bandText}, but this format states its own length`,
    })
  } else if (operatorWords != null) {
    arrivals.push({
      what: 'article_length',
      status: 'overridden',
      detail: `operator asked for ${operatorWords} words; client confirmed ${bandText}`,
    })
    lengthOverride = {
      requested: operatorWords,
      confirmedMin: band?.min ?? null,
      confirmedMax: band?.max ?? null,
    }
  } else {
    // ENG-548 review — checked against the LINE the writer was actually sent, which the caller
    // hands over rather than this module rebuilding it.
    //
    // This was `[min, max].every(n => prompt.includes(String(n)))`, and that is the one check the
    // whole ticket was built around passing on a prompt that says nothing about length: the prompt
    // embeds the storyboard's per-section word budgets and the format spec as JSON, so a section
    // budget of 600 made the receipt certify a band nobody stated.
    arrivals.push({
      what: 'article_length',
      status: contains(prompt, lengthLineSent) ? 'present' : 'absent',
      detail: `client confirmed ${bandText}`,
    })
  }

  const missing = arrivals.filter((a) => a.status === 'absent').map((a) => a.what)
  const overridden = arrivals.filter((a) => a.status === 'overridden').map((a) => a.what)

  return {
    checkedAt: new Date().toISOString(),
    promptChars: prompt.length,
    arrivals,
    missing,
    overridden,
    ...(lengthOverride ? { lengthOverride } : {}),
    // Recorded only when it reached the writer — the chat says "written as you asked" from this.
    ...(prosePromptSite && lengthChoice && operatorWords == null && choiceArrived
      ? { lengthChoice: { ...lengthChoice, clientMin: band?.min ?? null, clientMax: band?.max ?? null } }
      : {}),
    // An override is a recorded decision, not a failure. Only a genuine absence makes this false.
    ok: missing.length === 0,
  }
}

/**
 * One line for the run log. A receipt nobody can see is the problem this ticket is about, one level up.
 */
export function describeReceipt(receipt: ConstraintReceipt): string {
  if (receipt.ok && receipt.overridden.length === 0) {
    return `[constraints] all ${receipt.arrivals.filter((a) => a.status === 'present').length} reached the writer`
  }
  const parts: string[] = []
  if (receipt.missing.length > 0) parts.push(`MISSING: ${receipt.missing.join(', ')}`)
  if (receipt.overridden.length > 0) {
    const detail = receipt.arrivals.find((a) => a.status === 'overridden')?.detail
    parts.push(`overridden: ${detail ?? receipt.overridden.join(', ')}`)
  }
  return `[constraints] ${parts.join(' · ')}`
}

/** The column this module writes. One name, so the predicate below cannot drift from the insert. */
export const CONSTRAINT_RECEIPT_COLUMN = 'constraint_receipt'

/**
 * Is this error "the `constraint_receipt` column does not exist yet"?
 *
 * R14 / KTD4, the rule `pipeline.ts` states at its insert: the migration is applied BY HAND, so both
 * orders happen — apply-then-merge (intended) and merge-then-apply (an accident this has to
 * survive). PostgREST refuses the WHOLE insert on an unknown key, so without this a purely
 * observational column would take down content generation for every client until someone ran psql.
 *
 * ENG-326 and ENG-371 each shipped one of these for the same reason. This is the third.
 */
export function isMissingConstraintReceiptColumn(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false
  const code = error.code ?? ''
  if (code !== '42703' && code !== 'PGRST204') return false
  const message = error.message ?? ''
  if (message === '') return true
  return message.includes(CONSTRAINT_RECEIPT_COLUMN)
}
