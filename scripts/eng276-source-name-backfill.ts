/**
 * ENG-276 U6 (R9) — repair legacy source rows whose stored outlet label names the SEARCH
 * INTERMEDIARY rather than the publisher.
 *
 * ── What is broken, and why it is worth a script ──
 * `news.sources[].source_name` renders VERBATIM in the reader-facing citation chip and is read as
 * outlet IDENTITY by the publish-time claim check. A row labelled `"google.com"` therefore tells a
 * client's reader that Google reported the story, and tells the judge to match attributions against
 * an outlet that wrote nothing. Both are wrong about the same fact.
 *
 * The live path stopped producing these: `persistedSources` derives the label from `finalUrl || url`
 * — the page actually fetched after redirects — and never from the search provider's own field. The
 * remaining rows are historical, measured at ~11 on 2026-08-09. That count is an ASSUMPTION until
 * this script's dry run confirms it, and the run reports the real number against it either way.
 *
 * ── What it does NOT do ──
 * No claim-check re-run, no re-fetch, no excerpt touched. The label is the only wrong field; a
 * correction that also disturbed `excerpt`/`excerpt_hash` would invalidate the evidence contract the
 * publish gate reads (`excerpt_v`), for a cosmetic gain.
 *
 * ── Usage ──
 *   npx tsx scripts/eng276-source-name-backfill.ts            # DRY by default: prints, writes nothing
 *   npx tsx scripts/eng276-source-name-backfill.ts --apply    # writes
 *
 * Dry by default because this is an UPDATE against production `news` rows and the safe direction for
 * a one-off data fix is the one where a mistyped invocation costs nothing.
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

// Env before any import that reads it, mirroring `eng276-angle-dilution.ts`.
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

/**
 * The measured count from ENG-274's historical machine preread (recoverable from git history).
 *
 * Recorded so the run can SAY when reality disagrees. A backfill that quietly fixes 400 rows where 11
 * were expected has found a different problem than the one it was written for, and the difference is
 * the interesting output — a script that only reports success cannot tell you that.
 */
const ASSUMED_ROW_COUNT = 11

/**
 * Labels that name a SEARCH INTERMEDIARY rather than a publisher.
 *
 * A closed list, not a heuristic. "Does this outlet name look like a publisher?" has no safe
 * automated answer, and the adverse action here is overwriting a correct label on a live client's
 * citation. Every entry is a host that never publishes the story it returns.
 */
const INTERMEDIARY_LABELS: readonly string[] = ['google.com', 'www.google.com', 'news.google.com']

/**
 * The parse-failure fallback in `sourceNameFromUrl`.
 *
 * MIRRORED, not imported: `research-topic.ts` reaches `node:dns` and undici through its verify
 * imports, and this script has no business loading the research pipeline to copy one line of URL
 * parsing. The mirror is three lines and its divergence would be visible immediately — but writing
 * `'Web'` over a real label would replace one wrong outlet with a blanker one, so any row that lands
 * here is NAMED and SKIPPED rather than written.
 */
const PARSE_FAILURE_LABEL = 'Web'

/** Mirror of the (unexported) `sourceNameFromUrl` in `src/lib/ai/research-topic.ts`. */
function sourceNameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return PARSE_FAILURE_LABEL
  }
}

type SourceRow = Record<string, unknown>

interface PlannedFix {
  newsId: string
  index: number
  url: string
  from: string
  to: string
}

interface SkippedRow {
  newsId: string
  index: number
  url: string
  from: string
  why: string
}

async function main() {
  const apply = process.argv.includes('--apply')

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })

  // Read the whole corpus of rows that HAVE sources rather than filtering in SQL: `sources` is jsonb
  // and the label sits inside an array element, so a server-side filter would need a jsonb path
  // expression whose behaviour on a malformed legacy row is exactly what this script cannot assume.
  //
  // PAGED, and this is not a detail. PostgREST caps an unranged select at 1,000 rows and returns
  // them WITHOUT an error, so the first version of this script reported "scanned 1000 rows, found 0"
  // against a corpus several times that size — a clean bill of health for the 1,000 newest rows,
  // which are precisely the ones the fixed code path already wrote correctly. The rows this script
  // exists for are the OLD ones, i.e. the ones a silent cap hides. Deterministic order, or two pages
  // can return the same row and skip another.
  const PAGE = 1_000
  const rows: Array<{ news_id: unknown; title: unknown; sources: unknown }> = []
  for (let from = 0; ; from += PAGE) {
    const { data: page, error } = await sb
      .from('news')
      .select('news_id, title, sources')
      .not('sources', 'is', null)
      .order('news_id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`news read failed at offset ${from}: ${error.message}`)
    if (!page?.length) break
    rows.push(...page)
    if (page.length < PAGE) break
  }

  const fixes: PlannedFix[] = []
  const skipped: SkippedRow[] = []
  /** news_id → the rewritten array, built once so `--apply` writes what `--dry` printed. */
  const rewritten = new Map<string, SourceRow[]>()

  for (const row of rows) {
    const sources = Array.isArray(row.sources) ? (row.sources as SourceRow[]) : []
    if (sources.length === 0) continue

    let touched = false
    const next = sources.map((source, index) => {
      const label = typeof source.source_name === 'string' ? source.source_name.trim() : ''
      if (!INTERMEDIARY_LABELS.includes(label.toLowerCase())) return source

      // `final_url` first — the same precedence `persistedSources` writes with. A row that redirected
      // through the intermediary is labelled by where its content really came from.
      const url = typeof source.final_url === 'string' && source.final_url
        ? source.final_url
        : typeof source.url === 'string' ? source.url : ''
      const derived = sourceNameFromUrl(url)

      if (!url || derived === PARSE_FAILURE_LABEL) {
        skipped.push({
          newsId: String(row.news_id),
          index,
          url: url || '(none)',
          from: label,
          why: url ? 'url does not parse' : 'no url on the row',
        })
        return source
      }
      if (INTERMEDIARY_LABELS.includes(derived.toLowerCase())) {
        // The URL itself is the intermediary's, so there is no publisher to recover. Naming it is the
        // honest outcome: an operator can decide, and a guessed label would be a new wrong answer.
        skipped.push({
          newsId: String(row.news_id),
          index,
          url,
          from: label,
          why: 'the url IS the intermediary — no publisher to derive',
        })
        return source
      }

      fixes.push({ newsId: String(row.news_id), index, url, from: label, to: derived })
      touched = true
      return { ...source, source_name: derived }
    })

    if (touched) rewritten.set(String(row.news_id), next)
  }

  console.log(`scanned ${rows.length} news rows with sources`)
  console.log(`intermediary-labelled entries found: ${fixes.length + skipped.length} `
    + `(assumed ~${ASSUMED_ROW_COUNT} on 2026-08-09)`)
  if (fixes.length + skipped.length !== ASSUMED_ROW_COUNT) {
    console.log(`  NOTE: the live count differs from the assumption. That is the finding, not a bug `
      + 'in the count — record it before applying.')
  }
  console.log(`rows to update: ${rewritten.size}   entries to rewrite: ${fixes.length}   `
    + `entries skipped: ${skipped.length}`)
  console.log('')

  for (const fix of fixes) {
    console.log(`  FIX  ${fix.newsId}[${fix.index}]  "${fix.from}" → "${fix.to}"   ${fix.url}`)
  }
  for (const s of skipped) {
    console.log(`  SKIP ${s.newsId}[${s.index}]  "${s.from}"   ${s.why}   ${s.url}`)
  }
  console.log('')

  if (!apply) {
    console.log('DRY RUN — nothing written. Re-run with --apply to write.')
    return
  }
  if (rewritten.size === 0) {
    console.log('nothing to apply.')
    return
  }

  // One row at a time, with the error NAMED rather than aggregated: a partial apply is fine (the
  // script is idempotent — a re-run finds only what is still mislabelled), but a partial apply whose
  // failures were counted rather than identified leaves nobody able to finish it.
  let written = 0
  const failures: Array<{ newsId: string; error: string }> = []
  for (const [newsId, sources] of rewritten) {
    const { error: writeError } = await sb.from('news').update({ sources }).eq('news_id', newsId)
    if (writeError) {
      failures.push({ newsId, error: writeError.message })
      continue
    }
    written += 1
  }

  console.log(`applied: ${written} row(s) updated`)
  for (const failure of failures) console.log(`  FAILED ${failure.newsId}: ${failure.error}`)

  // Read-back, from the database rather than from what we believe we wrote. The write path and the
  // verification path have to be different, or the check confirms the intent instead of the effect.
  const { data: after, error: afterError } = await sb
    .from('news')
    .select('news_id, sources')
    .in('news_id', [...rewritten.keys()])
  if (afterError) {
    console.log(`read-back failed: ${afterError.message} — verify by hand before calling this done.`)
    return
  }
  const remaining = (after ?? []).flatMap((row) => {
    const sources = Array.isArray(row.sources) ? (row.sources as SourceRow[]) : []
    return sources
      .map((source, index) => ({ index, label: String(source.source_name ?? '') }))
      .filter((entry) => INTERMEDIARY_LABELS.includes(entry.label.toLowerCase()))
      .map((entry) => `${row.news_id}[${entry.index}] "${entry.label}"`)
  })
  console.log(remaining.length === 0
    ? 'read-back clean: no intermediary labels remain on the updated rows.'
    : `read-back found ${remaining.length} still mislabelled:\n  ${remaining.join('\n  ')}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
