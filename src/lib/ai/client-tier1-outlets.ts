/**
 * ENG-339 — the outlets a client has CONFIRMED as tier-1 for their region, as host tokens the
 * ranker can match. Authority v2's second input, after ENG-335's structural signals.
 *
 * ─── WHAT THE TICKET GOT WRONG, CORRECTED HERE AGAINST PRODUCTION 2026-08-31 ───
 *
 * ENG-339 says to read "§9 sourcing standards, §17 competitors". Both are wrong:
 *
 *   - `section_9.min_independent_sources` is a COUNT. Filled on 18 of 18 live guidelines and it
 *     names zero outlets.
 *   - `section_17.competitors` is a list of RIVALS. Boosting a competitor's coverage is backwards —
 *     a competitor is the last outlet a publisher wants cited as authority.
 *
 * The field that actually carries declared outlets is `section_9.region_specific_tier1_sources`,
 * non-empty on 12 of 18 and naming real outlets on all 12. It reads as region-headed prose:
 *
 *   "GCC / UAE: Khaleej Times, Gulf News, The National, Arab News, WAM (Emirates News Agency)
 *    Global wire services (tier-1 globally): Reuters, Associated Press, Bloomberg"
 *
 * ─── THE MARKER GATE IS THE WHOLE POINT, AND IT IS WHY THIS SHIPS INERT ───
 *
 * The precedent is `guideline-source-minimum.ts` (ENG-371): a §9 value counts only when a PERSON
 * confirmed it, because the seeder pre-fills every workspace and a pre-fill is not an agreement.
 * ENG-339's own binding constraint says the same — "authority must be something the client agreed
 * to. Never a rule they never signed up for."
 *
 * Measured on prod 2026-08-31: **all 12 populated lists carry `INFERRED`. Not one is confirmed.**
 * So this returns an empty set for every workspace that exists today, and the ranking is unchanged
 * everywhere. That is the correct behaviour, not a bug to route around.
 *
 * It matters more here than it did for a source count, because of WHAT the seeder infers. Those
 * INFERRED lists are dense with Reuters, Bloomberg, AP, WSJ, the New York Times and the FT. Feeding
 * them into authority would implement **the global masthead tier list this ticket explicitly bans**
 * (R8/KD3) — just laundered through a per-client field so it looks local. The one thing that makes a
 * declared outlet legitimate is that the client actually declared it.
 *
 * Confirmation is a live workflow, not a theoretical one: 76 fields across the same guidelines
 * already carry `confirmed by AM` or `confirmed by interview`. The day an AM confirms one tier-1
 * list, this lights up for that client and nobody else.
 *
 * ─── WHY MATCHING IS TOKENS AND NOT A NAME→DOMAIN TABLE ───
 *
 * Guidelines declare DISPLAY NAMES ("Khaleej Times"); sources arrive as HOSTS
 * ("khaleejtimes.com"). The obvious bridge is a curated name→domain map, and it is the wrong one:
 * it is a standing editorial artefact that would need maintaining, it silently misses every outlet
 * nobody thought to add, and a miss is indistinguishable from a client not declaring the outlet.
 *
 * Instead both sides are reduced to a token — lowercase, alphanumerics only — and compared. No list
 * is curated and no outlet can ever match unless the client wrote its name down.
 *
 *   "Khaleej Times"        -> khaleejtimes    <- khaleejtimes.com
 *   "The Star"             -> thestar         <- thestar.com.my
 *   "Dawn"                 -> dawn            <- dawn.com
 *   "GCC / UAE:"           -> gccuae          <- matches no host, harmlessly
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isConfirmedMarker } from '@/lib/brand/guideline-source-minimum'

const SECTION_ID = 'section_9'
const FIELD_KEY = 'section_9.region_specific_tier1_sources'

/**
 * Below this length a token may only match a host EXACTLY, never as a prefix.
 *
 * Six characters is not a guess: it is the shortest declared token in production that still needs
 * prefix matching to work. "The National" tokenises to `thenational`, and its host is
 * `thenationalnews.com` -> `thenationalnews`, so exact matching alone loses a genuinely declared
 * outlet. Meanwhile the short tokens in the same corpus — `dawn`, `mint`, `wam`, `bbc` — are exactly
 * the ones where a prefix rule would start matching unrelated hosts (`dawn` would claim
 * `dawnfoods.com`). Short names must earn their match exactly; long ones may extend.
 */
const MIN_PREFIX_TOKEN_CHARS = 6

/**
 * A URL or a bare host inside declared prose.
 *
 * Requires at least one dot and a final label of 2 or more letters, which is what keeps it off
 * ordinary writing: `e.g` fails the length, and a sentence-final `Reuters.` has nothing after the
 * dot. An optional scheme and path are consumed so the whole link leaves the line in one go.
 *
 * The final label is NOT capped at six characters. A cap does not reject a longer TLD, it TRUNCATES
 * it: `example.finance` matched as `example.financ`, and `financ` is exactly long enough to turn
 * prefix-matching on, so it claimed `financialexpress.com`. The colon is excluded from the path so
 * a link written before a region header (`per https://x.com/: Gulf News`) cannot swallow the
 * separator and glue the header onto the first outlet.
 */
const URL_LIKE = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,24}(?:\/[^\s,;:|)]*)?/gi

/** Lowercase, alphanumerics only. The one normalisation both sides of the comparison go through. */
function tokenize(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * Public suffixes stripped before a host becomes a token, longest first so `.com.my` wins over
 * `.my`. Deliberately short: this is not a public-suffix-list dependency, it covers the country
 * shapes our clients' outlets actually use.
 *
 * A suffix missing from this list costs a missed match, never a wrong one — but only because
 * `hostToken` drops the final label when nothing here matches. Remove that fallback and an unlisted
 * TLD becomes the token itself, matching every host under it.
 */
const HOST_SUFFIXES = [
  '.com.my', '.com.pk', '.com.bd', '.com.au', '.co.uk', '.co.in', '.com.sa', '.com.lb',
  '.net.au', '.org.uk', '.gov.ae', '.ae', '.sa', '.qa', '.kw', '.bh', '.om', '.my', '.pk',
  '.in', '.bd', '.lk', '.sg', '.uk', '.com', '.net', '.org', '.news', '.co', '.io',
].sort((a, b) => b.length - a.length)

/**
 * Labels that are part of a public suffix rather than a name, whatever country code follows them.
 * Dropped after the suffix strip so `spa.gov.sa` is `spa`, not `gov`.
 */
const GENERIC_SECOND_LEVEL = new Set(['gov', 'com', 'net', 'org', 'edu', 'ac', 'co', 'mil', 'go'])

/**
 * `www.khaleejtimes.com/business` -> `khaleejtimes`. Returns '' when there is no usable host.
 *
 * Accepts a bare host as well as a full URL, because the declared side supplies both: an operator
 * types `dawn.com` as readily as `https://dawn.com/`. A scheme is prepended before parsing rather
 * than hand-rolling a host regex, so both sides of the comparison go through the same parser.
 */
export function hostToken(url: string): string {
  let host: string
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase()
  } catch {
    return ''
  }
  host = host.replace(/^www\./, '')
  const suffix = HOST_SUFFIXES.find((s) => host.endsWith(s))
  if (suffix) {
    host = host.slice(0, -suffix.length)
  } else {
    // NO LISTED SUFFIX MATCHED, so the final label is a TLD this module does not enumerate, and
    // DROPPING it is what leaves the registrable name behind.
    //
    // Keeping it was safe only while this function saw one side of the comparison. The declared
    // side now runs through it too (below), and `sec.gov` reduced to the token `gov` — which
    // exact-matches whitehouse.gov, irs.gov and every other host on an unlisted TLD. One pasted
    // link would declare an entire TLD: precisely the global tier list this module refuses to keep.
    // `example.finance` had the same shape.
    //
    // A single-label input (`Reuters`, `localhost`) has nothing left after the drop and returns '',
    // which is also what restores the fail-closed contract the scheme-prepend above removed.
    const labels = host.split('.').filter(Boolean)
    host = labels.slice(0, -1).join('.')
  }
  // A remaining dot means a subdomain survived (`sports.thestar` -> `thestar`): keep the last label,
  // which is the registrable name once the public suffix is gone.
  const parts = host.split('.').filter(Boolean)

  // …unless that label is the SECOND half of a two-part public suffix this list does not carry.
  // `spa.gov.sa` (Saudi Press Agency) strips `.sa`, leaves `spa.gov`, and the last label is `gov` —
  // so it declared every `.gov.sa` host, the same failure as an unlisted TLD reached by a different
  // route, and squarely aimed at the Gulf publishers this module serves. Listing `.gov.sa` and each
  // sibling would be whack-a-mole; these labels are never a registrable name.
  while (parts.length > 1 && GENERIC_SECOND_LEVEL.has(parts[parts.length - 1])) parts.pop()

  return tokenize(parts[parts.length - 1] ?? '')
}

/**
 * The confirmed declared-outlet tokens for a guideline payload, or an EMPTY SET.
 *
 * Empty is returned for every failure and every unconfirmed marker, and callers must treat empty as
 * "this client declared nothing" — which scores exactly as ENG-335 shipped it. There is no house
 * list to fall back to, deliberately.
 *
 * Split from the query so a future audit can run the same extraction over rows fetched in bulk —
 * one rule, so a report and the live ranker cannot disagree about whose outlets count.
 */
export function confirmedTier1TokensFromPayload(payload: unknown): ReadonlySet<string> {
  const empty: ReadonlySet<string> = new Set()
  if (!payload || typeof payload !== 'object') return empty
  const sections = (payload as { sections?: unknown }).sections
  if (!sections || typeof sections !== 'object') return empty
  const section = (sections as Record<string, unknown>)[SECTION_ID]
  if (!section || typeof section !== 'object') return empty
  const fields = (section as { fields?: unknown }).fields
  if (!fields || typeof fields !== 'object') return empty
  const field = (fields as Record<string, unknown>)[FIELD_KEY]
  if (!field || typeof field !== 'object') return empty
  const { value, marker } = field as { value?: unknown; marker?: unknown }
  if (!isConfirmedMarker(marker)) return empty
  if (typeof value !== 'string' || !value.trim()) return empty

  // Line by line, because the REGION HEADER has to go before anything is split.
  //
  // The format is `Region: outlet, outlet, outlet`, and the label before the colon is not an
  // outlet. Keeping it is not harmless the way an unmatched token is: a caught test showed Myco
  // Sports' "Pakistan:" header tokenising to `pakistan` and matching `pakistan.com`, boosting a
  // site the client never named. Place names are exactly the labels that are also real domains.
  //
  // Only the FIRST colon on a line is a header separator — "Global wire services (tier-1
  // globally): Reuters, AP" keeps its outlets. The trade is a line like "Reuters: the wire
  // service", which would lose Reuters; no production list is written that way, and losing a
  // declared outlet costs a missed boost while keeping a header costs a wrong one.
  //
  // HYPHENS ARE NOT SEPARATORS, though bullets look like they should be. Splitting on them broke
  // "Agence France-Presse" into `agencefrance` and `presse` on a live list, and `presse` is long
  // enough to prefix-match hosts nobody declared. Bullet lists still work without it: `tokenize`
  // drops every non-alphanumeric, so a leading "- " on "- The Star" disappears anyway.
  const tokens = new Set<string>()
  for (const rawLine of value.split('\n')) {
    // URLS COME OUT FIRST, and the order is the fix rather than an optimisation.
    //
    // MENA Fintech was the first list a human ever confirmed (2026-08-31) and it was a pasted URL:
    // `https://www.thenationalnews.com/`. Run through the name path it became
    // `wwwthenationalnewscom` — the scheme's colon read as a region-header separator, the slashes
    // split the rest, and `tokenize` glued `www` + domain + `com` into one string that matches no
    // host anywhere. The confirmation counted and did nothing.
    //
    // A field labelled "tier-1 sources" gets URLs pasted into it; that is not misuse. Extracting
    // them through `hostToken` — the SAME function the match side uses — is what makes a pasted
    // link and a typed name converge on one token.
    let line = rawLine
    for (const match of rawLine.match(URL_LIKE) ?? []) {
      const token = hostToken(match)
      // Two characters, not the three the prose path below demands. That guard exists to keep
      // fragments of ordinary writing out of the set; a token here already survived URL parsing and
      // suffix-stripping, so it is a registrable name. `ft.com` and `ap.org` — both named in this
      // file's own docblock — produced `ft`/`ap` and were silently dropped, leaving the confirmation
      // doing nothing, which is the exact bug this extraction was written to fix. Two-character
      // tokens are below MIN_PREFIX_TOKEN_CHARS, so they can only ever match exactly.
      if (token.length >= 2) tokens.add(token)
      line = line.replace(match, ' ')
    }

    const colon = line.indexOf(':')
    const body = colon >= 0 ? line.slice(colon + 1) : line
    for (const piece of body.split(/[,;/()•|]+/)) {
      const token = tokenize(piece)
      if (token.length >= 3) tokens.add(token)
    }
  }
  return tokens
}

/**
 * Did the client declare this source's outlet?
 *
 * Exact token match always. Prefix match only when the DECLARED token is long enough to be
 * distinctive ({@link MIN_PREFIX_TOKEN_CHARS}) — that is what carries "The National" onto
 * `thenationalnews.com` without letting "Dawn" claim `dawnfoods.com`.
 *
 * The direction is deliberate: the declared token may be a prefix of the host, never the reverse.
 * A host may elaborate on the name a client wrote; a client writing "Times" must not capture
 * `timesofindia.com`, `nytimes.com` and `thetimes.co.uk` at once.
 */
export function isClientDeclaredOutlet(url: string, declared: ReadonlySet<string>): boolean {
  if (declared.size === 0) return false
  const host = hostToken(url)
  if (!host) return false
  if (declared.has(host)) return true
  for (const token of declared) {
    if (token.length >= MIN_PREFIX_TOKEN_CHARS && host.startsWith(token)) return true
  }
  return false
}

/**
 * The workspace's confirmed tier-1 outlet tokens, or an empty set.
 *
 * Never throws and never alerts, for the same reason `readConfirmedSourceMinimum` does not: this is
 * a ranking nudge, and a guideline outage must cost the nudge, never the research run. Failing to
 * an empty set degrades to exactly the ENG-335 ordering that ENG-338 measured — the safest possible
 * fallback, and the one every workspace is on today.
 */
export async function readConfirmedTier1Outlets(
  workspaceId: string | null | undefined,
  client: SupabaseClient,
): Promise<ReadonlySet<string>> {
  const empty: ReadonlySet<string> = new Set()
  if (!workspaceId) return empty
  try {
    const guideline = await client
      .from('editorial_guidelines')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .is('archived_at', null)
      .maybeSingle()
    if (guideline.error) {
      console.warn('[eng339] editorial_guidelines read failed; no declared outlets', {
        workspaceId, error: guideline.error.message,
      })
      return empty
    }
    const guidelineId = (guideline.data as { id?: string } | null)?.id
    if (!guidelineId) return empty

    // ENG-404 KD7 — the CURRENT SAVED version, approved or not. An operator who confirms an outlet
    // list and does not re-approve must still get the effect; the marker is what gates this, not
    // the approval state.
    const version = await client
      .from('editorial_guideline_versions')
      .select('json_payload')
      .eq('editorial_guideline_id', guidelineId)
      .eq('is_current', true)
      .is('archived_at', null)
      .maybeSingle()
    if (version.error) {
      console.warn('[eng339] editorial_guideline_versions read failed; no declared outlets', {
        workspaceId, error: version.error.message,
      })
      return empty
    }
    return confirmedTier1TokensFromPayload(
      (version.data as { json_payload?: unknown } | null)?.json_payload,
    )
  } catch (error) {
    console.warn('[eng339] declared-outlet read threw; no declared outlets', {
      workspaceId, error: error instanceof Error ? error.message : String(error),
    })
    return empty
  }
}
