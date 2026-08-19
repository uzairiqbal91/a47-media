#!/usr/bin/env node
/**
 * ENG-298 R6 — the two-week editorial-backed refusal report.
 *
 * Operator-run, service-role only: `publish_refusals` grants nothing to `anon` or `authenticated`,
 * so this script (and nothing in the app) is the table's only reader. Nothing on a gate path may
 * read it — see KTD5 and the structural test in __tests__/lib/content/publish-refusals.test.ts.
 *
 *   SUPABASE_SERVICE_ROLE_KEY=… node scripts/editorial-refusal-report.mjs [--days 14]
 *
 * ── The metric, defined here so the number cannot drift ──
 *
 *   numerator   = distinct EDITORIAL-BACKED content outputs with ≥1 refusal row in the window
 *   denominator = distinct EDITORIAL-BACKED content outputs with ≥1 PUBLISH ATTEMPT in the window
 *                 (refused outputs ∪ outputs with a `content_output_posts` record)
 *   each output counted ONCE, however many surfaces or retries it went through
 *
 * Counting ATTEMPTS, not refusals, is the whole point: a rate whose denominator is "all outputs"
 * counts pieces nobody ever tried to publish, which is how three previously published rates came
 * out wrong (see docs/solutions — measurement-denominator-counts-nonevents). "Editorial-backed"
 * means the output's run points at a `news` row whose `source_type` is `editorial`; a refusal row
 * carries that link directly as `news_id`.
 *
 * The decision this feeds: whether a warn-only gate mode is worth building. The plan's threshold is
 * 20%. Report the number; the decision is Andre's.
 */
import { createClient } from '@supabase/supabase-js'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (service role — the table denies every other role).')
  process.exit(1)
}

const daysArgIndex = process.argv.indexOf('--days')
const days = daysArgIndex > -1 ? Number(process.argv[daysArgIndex + 1]) : 14
if (!Number.isFinite(days) || days <= 0) {
  console.error('--days must be a positive number')
  process.exit(1)
}
const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

const db = createClient(url, key)

const fail = (label, error) => {
  // Loudly, never silently: an empty result and a failed query look identical in a printed rate,
  // and one of them means "the gate stopped refusing" while the other means "we did not measure".
  console.error(`[refusal-report] ${label} failed: ${error.message}`)
  process.exit(1)
}

// 1. Refusals in the window, editorial-backed only.
const { data: refusals, error: refusalError } = await db
  .from('publish_refusals')
  .select('content_output_id, news_id, surface, gate, created_at')
  .gte('created_at', since)
  .not('news_id', 'is', null)
if (refusalError) fail('refusal read', refusalError)

const newsIds = [...new Set(refusals.map((r) => r.news_id))]
const { data: editorialNews, error: newsError } = newsIds.length
  ? await db.from('news').select('news_id').in('news_id', newsIds).eq('source_type', 'editorial')
  : { data: [], error: null }
if (newsError) fail('news read', newsError)
const editorialSet = new Set(editorialNews.map((n) => n.news_id))

const refusedOutputs = new Set(
  refusals.filter((r) => editorialSet.has(r.news_id) && r.content_output_id).map((r) => r.content_output_id),
)

// 2. Publish ATTEMPTS in the window: every content_output_posts record, narrowed to the outputs
//    whose run points at an editorial article. `content_output_posts` is the social publish-state
//    record; the body surfaces (content-feed, WordPress) flip `review_status` instead, so an output
//    published only through those and never refused is not visible here — stated rather than
//    silently dropped, because a denominator that omits a surface understates nothing but flatters
//    the rate.
const { data: posts, error: postsError } = await db
  .from('content_output_posts')
  .select('content_output_id, created_at')
  .gte('created_at', since)
if (postsError) fail('publish-state read', postsError)

const postOutputIds = [...new Set(posts.map((p) => p.content_output_id).filter(Boolean))]
let attemptedEditorialOutputs = new Set()
for (let i = 0; i < postOutputIds.length; i += 200) {
  const chunk = postOutputIds.slice(i, i + 200)
  const { data: rows, error } = await db
    .from('content_outputs')
    .select('id, runs!inner(news_id, news!inner(source_type))')
    .in('id', chunk)
    .eq('runs.news.source_type', 'editorial')
  if (error) fail('editorial-backed publish read', error)
  for (const row of rows) attemptedEditorialOutputs.add(row.id)
}

const denominator = new Set([...refusedOutputs, ...attemptedEditorialOutputs])
const rate = denominator.size === 0 ? null : refusedOutputs.size / denominator.size

const byGate = {}
for (const r of refusals) {
  if (!editorialSet.has(r.news_id)) continue
  byGate[r.gate] = (byGate[r.gate] ?? 0) + 1
}
const bySurface = {}
for (const r of refusals) {
  if (!editorialSet.has(r.news_id)) continue
  bySurface[r.surface] = (bySurface[r.surface] ?? 0) + 1
}

console.log(`\nEditorial-backed publish refusals — last ${days} days (since ${since})\n`)
console.log(`  outputs refused at least once : ${refusedOutputs.size}`)
console.log(`  outputs with a publish attempt: ${denominator.size}`)
console.log(`  refusal rate                  : ${rate === null ? 'n/a (no editorial-backed publish attempts in the window)' : `${(rate * 100).toFixed(1)}%`}`)
console.log(`\n  refusal rows by gate   : ${JSON.stringify(byGate)}`)
console.log(`  refusal rows by surface: ${JSON.stringify(bySurface)}`)
console.log(
  rate !== null && rate > 0.2
    ? '\n  Above the 20% line the plan named as the trigger for considering a warn-only mode.\n'
    : '\n  At or below the 20% line — no warn-only mode indicated by this number alone.\n',
)
