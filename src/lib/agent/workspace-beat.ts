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
 */
const TOPICS_MAX_CHARS = 280
const AUDIENCE_MAX_CHARS = 110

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
   * `card_summary` FIRST when it exists: it is an authored one-line description of the masthead,
   * which is exactly the shape wanted here. It is absent on some real workspaces (Torchlight 10,
   * AK47-powerhouse both have none), so it is a preference, never the only path.
   */
  const summary = typeof payload.card_summary === 'string' ? payload.card_summary.trim() : ''
  if (summary && summary.length <= TOPICS_MAX_CHARS) {
    const audienceForSummary = condense(payload.target_audience, AUDIENCE_MAX_CHARS)
    const withAudience = audienceForSummary ? `${summary} · Readers: ${audienceForSummary}` : summary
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
  const beat = audience ? `${topics} · Readers: ${audience}` : topics
  return beat.slice(0, BEAT_MAX_CHARS)
}
