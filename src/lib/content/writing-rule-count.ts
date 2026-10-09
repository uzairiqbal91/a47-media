/**
 * ENG-371 — the count itself: the two confirmed caps, and the independent-source minimum.
 *
 * Separate from `writing-rule-flag.ts` for the reason that file's header gives — the vocabulary has
 * to be importable from a client component and from a Next 16 `route.ts`, and this module imports
 * the slop instrument. Separate from the pipeline because it is the SAME arithmetic the ENG-371
 * breach report runs over existing rows: one module, so the live counter and the report can never
 * disagree about what a breach is (the ENG-317 two-formula lesson).
 *
 * ⚠ MEASUREMENT ONLY. Nothing here repairs, rejects or blocks. The one guarded fix attempt is the
 * existing `enforceConstraints` loop, which has already run by the time this counts (KTD4).
 */
import { measureLensViolations } from '@/lib/content/slop/lens-constraints-rules'
import { isVideoSourceClass } from '@/lib/content/sources'
import { isSocialHost } from '@/lib/net/social-hosts'
import type { DerivedConstraints } from '@/lib/lens/writer-constraints'
import type {
  WritingRuleBodyDescriptor,
  WritingRuleCheck,
  WritingRuleStatus,
  WritingRuleViolation,
} from '@/lib/content/writing-rule-flag'

/**
 * Count the two CAP rules on a body, using the same instrument the enforcement loop re-scans with.
 *
 * `measureLensViolations` also emits the two FORBID rules (`body_question`, `body_exclamation`)
 * whenever the client set those flags. They carry null `measured` and null `limit` — there is no
 * number to record — and the Problem Frame assigns them to the enforcement loop, not to this
 * counter. Filtering on the two counting kinds is therefore the whole KTD2 carve-out, and it is
 * done by KIND rather than by discarding null-measured entries so that a future counting rule with
 * a legitimately absent measurement cannot slip in unnoticed.
 */
export function countWritingRuleViolations(
  body: string,
  constraints: DerivedConstraints,
): WritingRuleViolation[] {
  return measureLensViolations(body, constraints)
    .filter((violation) => violation.kind === 'sentence_length' || violation.kind === 'paragraph_length')
    .map((violation) => ({
      rule: violation.kind as WritingRuleViolation['rule'],
      // `measured`/`limit` are `number | null` on the instrument's type because the forbid rules
      // share it. Both are always numbers on the two kinds kept above; the `?? 0` is a type
      // narrowing of last resort and never a real value.
      measured: violation.measured ?? 0,
      limit: violation.limit ?? 0,
      // The offending span itself, never an index — ENG-337's lesson (R3).
      text: violation.text,
    }))
}

/**
 * Multi-part public suffixes this collapses to three labels instead of two.
 *
 * NOT a public-suffix list, and deliberately not a new dependency for one advisory count. The
 * failure direction is what makes a short list acceptable: an unlisted multi-part suffix (say
 * `example.com.xx`) makes two genuinely different outlets read as ONE domain, which LOWERS the
 * independent-source count and therefore produces an extra advisory flag for a human to dismiss.
 * The opposite error — silently satisfying a client's minimum with one outlet cited twice — is the
 * one KTD5 exists to prevent, and it cannot happen from an omission here.
 */
const MULTI_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk',
  'com.au', 'net.au', 'org.au', 'gov.au', 'edu.au',
  'co.nz', 'co.za', 'co.in', 'co.jp', 'ne.jp', 'or.jp', 'co.kr', 'co.id', 'co.th', 'co.il',
  'com.sg', 'com.my', 'com.hk', 'com.cn', 'com.tw', 'com.ph', 'com.vn', 'com.pk', 'com.bd',
  'com.br', 'com.mx', 'com.ar', 'com.co', 'com.pe', 'com.tr', 'com.sa', 'com.eg', 'com.ng',
  'com.ua', 'com.pl', 'com.es', 'com.pt', 'com.gr', 'com.ru', 'com.qa', 'com.kw', 'com.bh',
  'com.om', 'com.jo', 'com.lb', 'net.in', 'org.in', 'gov.in', 'ac.in',
])

/**
 * The registrable domain behind a source URL — the independence key (KTD5).
 *
 * `www.` is stripped and every other subdomain collapses, so `uk.reuters.com`, `www.reuters.com`
 * and `reuters.com` are ONE outlet. That collapse is the point: "two independent sources" means two
 * outlets, and the same masthead cited twice has never satisfied it. Returns '' for anything that
 * is not an http(s) URL, which the caller drops rather than counting as an outlet.
 */
export function registrableDomainOf(url: string): string {
  let hostname: string
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    hostname = parsed.hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
  if (!hostname) return ''
  const labels = hostname.split('.').filter(Boolean)
  if (labels.length <= 2) return labels.join('.')
  const lastTwo = labels.slice(-2).join('.')
  return MULTI_PART_SUFFIXES.has(lastTwo)
    ? labels.slice(-3).join('.')
    : lastTwo
}

/**
 * How many DISTINCT outlets this piece cites (KTD5). Unparseable URLs are not outlets.
 *
 * ENG-1216 (ENG-575 item 12) — a watched video's transcript, a post's caption (`VIDEO_SOURCE_CLASSES`)
 * and a social post (`isSocialHost`) are first-hand material, not an independent outlet's report.
 * Keyed on domain alone, one article plus the video it was about counted as TWO independent sources
 * and met a client's minimum of two. They still count as the piece's ONE source when it cites nothing
 * else (an operator-pasted video IS a source), but never fill a second independent slot.
 */
export function countIndependentSources(
  sources: ReadonlyArray<{ url?: string | null; source_class?: unknown }>,
): number {
  const domains = new Set<string>()
  let firstHand = false
  for (const source of sources) {
    const url = typeof source?.url === 'string' ? source.url : ''
    const domain = registrableDomainOf(url)
    if (!domain) continue
    if (isVideoSourceClass(source?.source_class) || isSocialHost(url)) {
      firstHand = true
      continue
    }
    domains.add(domain)
  }
  return domains.size > 0 ? domains.size : firstHand ? 1 : 0
}

/**
 * Is a piece below its client's confirmed minimum? Only ever true when a human confirmed a number
 * (the `null` minimum is every unconfirmed workspace, per KTD5).
 */
export function breachesSourceMinimum(
  sourceCount: number | null,
  sourceMinimum: number | null,
): boolean {
  return sourceMinimum !== null && sourceCount !== null && sourceCount < sourceMinimum
}

/**
 * Assemble the stored record.
 *
 * `flagged` when ANY counted rule is breached; `passed` when the rules that were counted came back
 * clean. Note the asymmetry `capsCounted` exists to record: a `passed` record on a workspace with
 * no confirmed caps means only that its source minimum was met.
 */
export function buildWritingRuleCheck(input: {
  capsCounted: boolean
  violations: WritingRuleViolation[]
  sourceCount: number | null
  sourceMinimum: number | null
  describesBody: WritingRuleBodyDescriptor
  checkedAt?: string
}): WritingRuleCheck {
  const sourceBreach = breachesSourceMinimum(input.sourceCount, input.sourceMinimum)
  const status: WritingRuleStatus = input.violations.length > 0 || sourceBreach ? 'flagged' : 'passed'
  return {
    status,
    capsCounted: input.capsCounted,
    violations: input.violations,
    // Both numbers ride together or neither does: a count with no rule beside it invites a reader
    // to invent the rule, which is how "recommend 2" became an enforced number nobody agreed to.
    ...(input.sourceMinimum !== null && input.sourceCount !== null
      ? { sourceCount: input.sourceCount, sourceMinimum: input.sourceMinimum }
      : {}),
    describesBody: input.describesBody,
    checkedAt: input.checkedAt ?? new Date().toISOString(),
  }
}

/**
 * The record for a count that a gate armed but that could not complete.
 *
 * Written rather than dropped: an absent record cannot say which of three things it means — nobody
 * confirmed a rule, the code is not deployed, or the count threw. That ambiguity cost real time
 * twice on ENG-269 and is why the enforcement loop records its own declines.
 */
export function buildUncheckedWritingRuleCheck(input: {
  failureReason: string
  describesBody: WritingRuleBodyDescriptor
  checkedAt?: string
}): WritingRuleCheck {
  return {
    status: 'unchecked',
    capsCounted: false,
    violations: [],
    describesBody: input.describesBody,
    failureReason: input.failureReason,
    checkedAt: input.checkedAt ?? new Date().toISOString(),
  }
}
