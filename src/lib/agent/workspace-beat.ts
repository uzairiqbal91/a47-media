/**
 * ENG-482 — the workspace's BEAT, as a short server-owned string.
 *
 * ── Why this exists ──
 * The House Lens already reaches the model, in full, through `buildAgentSystemPrompt`. That turned
 * out not to be enough. Asked "give me the top trending news today" on a workspace whose lens
 * declares `topics_covered: ["technology", "business"]`, the scan returned US-Iran strikes, Nepal
 * floods and German grid sabotage — generic world news. The beat was present and the model simply
 * did not apply it, because nothing obliged it to: `scan_trending`'s `subject` is model-written, and
 * the tool never read the lens.
 *
 * A beat the model MAY use is a beat that silently stops being used. So the beat is loaded here,
 * server-side, and travels with the scan as data — the same reasoning that makes the recency window
 * server-derived rather than a date the model types.
 *
 * ── The payload is client-authored text ──
 * `topics_covered` and `target_audience` are the client's own words, typed or pasted by staff. They
 * are wrapped by the caller with `wrapUserContent('topics_covered', …)`; that tag is registered in
 * `STRIPPED_TAG_NAMES`, which is the half that stops the client's answer closing its own wrapper.
 * Never interpolate this string into a prompt unwrapped.
 *
 * ⚠ ── THIS MODULE MUST STAY IMPORT-FREE. DO NOT MERGE THE LOADER BACK IN. ──
 * The DB read lives in `workspace-beat-loader.ts`, and the split is not tidiness — it is the only
 * thing keeping the build green.
 *
 * `scan-trending.ts` needs `BEAT_MAX_CHARS`, and it is reached from `tool-registrations.ts`, which
 * is the WORKFLOW-SAFE registry: the Workflow DevKit bundles it for a runtime with no Node.js
 * modules (`tool-costs.ts` says as much in its own docblock). When this file imported
 * `loadBrandIdentity`, that static edge pulled brand-identity → … → `net/safe-fetch` into that
 * bundle and three consecutive deployments failed with:
 *
 *   [workflow-node-module-error] You are attempting to use "undici" which depends on Node.js
 *   modules … also "node:dns", "node:crypto"
 *
 * Importing one CONSTANT was enough; the static graph does not care that only a number was wanted.
 * Nothing catches this locally — `tsc --noEmit` and the whole vitest suite pass, because the
 * constraint is the workflow bundler's, not TypeScript's. Same shape as the reason `content-class.ts`
 * cannot live inside the server-only verifier it shares a list with.
 */

/** Hard cap. A beat is a phrase, not a document; the scan prompt has to stay small. */
export const BEAT_MAX_CHARS = 400

/**
 * Budgets, allocated SEPARATELY, and that separation is the point.
 *
 * MEASURED on staging 2026-09-03: the tidy `["technology","business"]` array shape exists on exactly
 * one workspace — the synthetic preview seed. Every REAL one stores markdown prose:
 * Torchlight 10 topics=1996 audience=2172, AK47-powerhouse 2518/2305, happy bear 1026/969.
 *
 * Joining them and slicing the total to 400 therefore produced a fragment of TOPICS cut mid-word,
 * and the audience never appeared at all for any real workspace. Two budgets so both survive.
 *
 * ⚠ THEY MUST SUM, WITH THE JOINER, TO NO MORE THAN `BEAT_MAX_CHARS`. `condense` can return
 * `maxChars + 1` (the ellipsis is appended after the word-boundary cut) and the joiner is 12 chars,
 * so the first pair — 280 + 110 — totalled 404 and the final `slice(0, 400)` chopped four characters
 * back off: mid-word again, often removing the very '…' that signalled truncation. Both measured
 * payloads truncate to their caps, so that was the normal case, not an edge one.
 * 270 + 1 + 12 + 105 + 1 = 389 leaves headroom.
 */
const TOPICS_MAX_CHARS = 270
const AUDIENCE_MAX_CHARS = 105
const BEAT_JOINER = ' · Readers: '

/**
 * ENG-595 — the budget for what the CLIENT TYPED, carved out of {@link TOPICS_MAX_CHARS}.
 *
 * Chips are short by construction (`normalizePrimaryBeats` caps each one and the list), so 150 holds
 * a realistic set — Shahroz's whole list is the single word "consulting" — while leaving the lens
 * topics the larger share. It is taken FROM the topics budget rather than added to it, so the
 * arithmetic the two budgets above were measured into is unchanged: the merged topics half still
 * cannot exceed 270, and the audience still survives.
 */
const TYPED_MAX_CHARS = 150

/** Between the typed chips and the lens topics. Matches the separator `condense` itself emits. */
const TYPED_JOINER = '; '

/** A heading that describes what NOT to cover. Everything under it is the opposite of a beat. */
const NEGATIVE_HEADING = /avoid|exclude|never|do not|don't|off[- ]limits|uncertaint/i

/**
 * Reduce one lens field to a short phrase.
 *
 * The real payloads are analysis documents — headed sections of bullets carrying `[sample 1]`
 * provenance markers. Two things matter beyond shortening:
 *
 *   • STOP AT THE SECOND HEADING. A lens's later sections are `### Avoid` and `### Signals &
 *     Uncertainties`. Blind truncation at a bigger budget would eventually paste "no discussion of
 *     features, apps, or user interfaces" into a search subject — steering the scan toward exactly
 *     what the masthead refuses to run. Only the first content block is the beat.
 *   • NEVER CUT MID-WORD. This string is shown to the operator in the result and read by a model;
 *     a phrase ending "…regulatory gaps or inaction: draft rev" reads as corruption.
 */
function condense(value: unknown, maxChars: number): string {
  let raw: string
  if (typeof value === 'string') raw = value
  else if (Array.isArray(value)) {
    // The synthetic-seed shape: already a clean list, nothing to condense.
    raw = value.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean).join(', ')
  } else return ''

  const kept: string[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue

    if (trimmed.startsWith('#')) {
      // A negative section ends the beat outright; any later heading ends it once we have content.
      if (NEGATIVE_HEADING.test(trimmed) || kept.length > 0) break
      continue
    }

    kept.push(
      trimmed
        .replace(/^[-*+]\s+/, '')          // bullet markers
        .replace(/\[sample[^\]]*\]/gi, '') // provenance markers the model must not chase
        .replace(/\*\*/g, '')              // bold
        // Whitespace LAST, and the punctuation tidy after it: removing "[sample 1]" from
        // "cold chain [sample 1], power grid" otherwise leaves "cold chain , power grid".
        .replace(/\s+/g, ' ')
        .replace(/\s+([,;:.])/g, '$1')
        .trim(),
    )
  }

  const joined = kept.join('; ').replace(/\s*;\s*$/, '').trim()
  if (joined.length <= maxChars) return joined

  // Cut on a word boundary, then tidy trailing punctuation left dangling by the cut.
  const cut = joined.slice(0, maxChars)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:—-]+$/, '')}…`
}

/**
 * Flatten the lens payload's beat fields into one short line.
 *
 * `topics_covered` arrives as an ARRAY on the synthetic preview seed (`["technology","business"]`)
 * and as a long markdown STRING on every real workspace measured. Both shapes are live, so both are
 * read rather than one being assumed — building against the array shape alone is precisely how this
 * shipped working on the test workspace and producing a mid-word fragment on the real ones.
 *
 * Exported for tests: pure, so the shape handling can be proved without a database.
 */
export function beatFromLensPayload(payload: Record<string, unknown> | null | undefined): string | null {
  if (!payload) return null

  /**
   * `card_summary` FIRST — and it comes in TWO shapes, both live.
   *
   * On staging it is a plain string. On PRODUCTION it is an object carrying exactly the fields this
   * function is trying to reconstruct from prose:
   *
   *   { topics: ["Geopolitical Risk","Oil Markets","Inflation Transmission","GCC Macro Policy"],
   *     summary: "An economist walking through a model, in simple language…",
   *     audience: "UAE and GCC-based traders, brokers and economic advisors" }
   *
   * Preferring it is not just tidier. The prose fallback has to guess where a masthead's beat ends
   * and its REFUSALS begin — berita ks's `topics_covered` says "Three topic categories are
   * explicitly avoided: religion, racial issues, and royalty-related matters" in running text, with
   * no heading to stop at. The structured `topics` list cannot contain that hazard at all.
   *
   * Still only a preference: Torchlight 10 and AK47-powerhouse have no `card_summary` whatsoever.
   */
  const card = payload.card_summary
  if (card && typeof card === 'object' && !Array.isArray(card)) {
    const fields = card as Record<string, unknown>
    const cardTopics = condense(fields.topics, TOPICS_MAX_CHARS)
    const cardSummary = condense(fields.summary, TOPICS_MAX_CHARS)
    const cardAudience = condense(fields.audience, AUDIENCE_MAX_CHARS)
    // The topic list is the beat; the summary is the fallback when a card carries no topics.
    const head = cardTopics || cardSummary
    if (head) {
      return (cardAudience ? `${head}${BEAT_JOINER}${cardAudience}` : head).slice(0, BEAT_MAX_CHARS)
    }
  }

  const summary = typeof card === 'string' ? card.trim() : ''
  if (summary && summary.length <= TOPICS_MAX_CHARS) {
    const audienceForSummary = condense(payload.target_audience, AUDIENCE_MAX_CHARS)
    const withAudience = audienceForSummary ? `${summary}${BEAT_JOINER}${audienceForSummary}` : summary
    return withAudience.slice(0, BEAT_MAX_CHARS)
  }

  const topics = condense(payload.topics_covered, TOPICS_MAX_CHARS)
  const audience = condense(payload.target_audience, AUDIENCE_MAX_CHARS)

  // Topics are the beat. Audience only ever refines them — a workspace that declared an audience but
  // no topics has not said what it covers, and guessing from the audience alone produces exactly the
  // generic steer this module exists to remove.
  if (!topics) return null

  /**
   * `· Readers:` rather than `— for`. The `target_audience` field does NOT reliably hold a noun
   * phrase: on real workspaces it holds reading-level guidance ("Assumes reader familiarity with
   * infrastructure concepts without defining them"), and "covers X — for Assumes reader
   * familiarity…" is broken English in the middle of a prompt. A labelled join is correct whatever
   * the field turns out to contain.
   */
  const beat = audience ? `${topics}${BEAT_JOINER}${audience}` : topics
  return beat.slice(0, BEAT_MAX_CHARS)
}

/**
 * ENG-595 — merge the beat a client TYPED with the beat inferred from their lens.
 *
 * ── The bug this closes ──
 * `client_workspaces.primary_beats` is what a client types in step 1 of "Set up my newsroom". It was
 * read by the lens, guideline, interview and QA generators — and by NOTHING that searches. The
 * trending scan and the morning pack call {@link beatFromLensPayload}, which reads the master lens's
 * `card_summary.topics`. The two never met, so a client could name their beat and be silently
 * ignored. Measured on production 2026-09-10:
 *
 *   Shahroz Personal Branding  typed ["consulting"]  searched: Sales Execution · AI Workflows ·
 *                                                              Cross-Functional Operations · …
 *   A47 News (prod)            typed []              searched: null — no beat at all
 *
 * ── Why MERGE rather than "the typed chips win" ──
 * Andre's call, 2026-09-10, made against that table. Precedence looked right in the abstract and is
 * wrong in the data: Shahroz's chips are the single word "consulting", and letting them win would
 * REPLACE four specific inferred topics with one vague one — a worse search, delivered as a fix.
 * The lens topics are the richer description; the chips are the client's explicit statement. Both
 * are evidence, so both survive, with the client's own words leading.
 *
 * ── Invariants ──
 *   • No chips ⇒ returns `lensBeat` unchanged, byte for byte. Every workspace without typed chips
 *     searches exactly what it searched before this existed, which is what makes this safe to ship
 *     while two routines are live.
 *   • The chips join the TOPICS half, never the audience half. `· Readers:` describes who reads the
 *     publication; a topic pasted there would read as a person.
 *   • The merged result still obeys {@link BEAT_MAX_CHARS} through the same budget arithmetic, so
 *     the mid-word truncation the two budgets above were measured to prevent cannot reappear here.
 *
 * Pure, so the shapes can be proved without a database. The DB read lives in the loader.
 */
export function mergeTypedBeats(
  typed: readonly string[] | null | undefined,
  lensBeat: string | null,
): string | null {
  const chips = (typed ?? []).map((chip) => String(chip).trim()).filter(Boolean)
  if (chips.length === 0) return lensBeat
  if (!lensBeat) return condense(chips, TYPED_MAX_CHARS) || null

  // Split the rendered lens beat back into its halves so the chips land among the topics.
  const joinerAt = lensBeat.indexOf(BEAT_JOINER)
  const lensTopics = joinerAt === -1 ? lensBeat : lensBeat.slice(0, joinerAt)
  const audience = joinerAt === -1 ? '' : lensBeat.slice(joinerAt + BEAT_JOINER.length)

  /**
   * Drop a chip the lens already says. "consulting" beside a lens that opens "Consulting strategy…"
   * spends the budget twice on one idea and reads to the operator as a bug in our own output.
   *
   * Filtered on the CHIP ARRAY, before condensing — `condense` joins an array with ", " while the
   * separator between the two halves below is "; ", so splitting the condensed string back apart
   * would silently treat a multi-chip list as one unsplittable phrase and dedupe nothing.
   *
   * ⚠ MATCHED ON WHOLE WORDS, NOT SUBSTRINGS. A raw `includes` looks right and quietly eats short
   * chips: measured against MENA Fintech's real lens, the chip "AI" was dropped because the lens
   * says "…platform r-AI-ses total funding…". Two-letter chips are exactly the ones a client types.
   * Normalising punctuation to spaces and padding both sides means a chip matches only as a
   * complete token run — "AI" no longer hides inside "raises", while "Cricket" still matches
   * "Heavy cricket focus" and the multi-word "Football (Soccer)" still matches its own phrase.
   *
   * ⚠ AND UNICODE-AWARE, WHICH `[^a-z0-9]` WAS NOT. Stripping everything outside ASCII collapsed
   * every non-Latin chip to the empty string, so on a GCC masthead "اقتصاد" and "رياضة" were the
   * same token and neither could ever be recognised in an Arabic lens. `\p{L}\p{N}` keeps letters
   * and digits in any script, so the dedupe works for the beats this newsroom actually covers.
   */
  const tokens = (value: string) => ` ${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
  const haystack = tokens(lensTopics)
  const freshChips = chips.filter((chip) => !haystack.includes(tokens(chip)))
  if (freshChips.length === 0) return lensBeat

  const fresh = condense(freshChips, TYPED_MAX_CHARS)
  if (!fresh) return lensBeat

  /**
   * The lens topics take whatever the chips left, and there is ALWAYS enough left to be worth
   * printing: `condense` returns at most `TYPED_MAX_CHARS + 1` (the ellipsis lands after the
   * word-boundary cut), so `room` is never below 270 − 151 − 2 = 117. A guard for "too little room
   * to bother" was written here and deleted — it could not fire, and an unreachable branch that
   * looks like a safety net is worse than no net. If `TYPED_MAX_CHARS` is ever raised past 228 this
   * arithmetic stops holding and the guard has to come back.
   */
  const room = TOPICS_MAX_CHARS - fresh.length - TYPED_JOINER.length
  const keptLensTopics = condense(lensTopics, room)
  const topics = keptLensTopics ? `${fresh}${TYPED_JOINER}${keptLensTopics}` : fresh

  return audience ? `${topics}${BEAT_JOINER}${audience}` : topics
}
