/**
 * ENG-274 / ENG-275 — the mechanical half of a refusal: is the number or the quote actually absent?
 *
 *   npx tsx scripts/eng275-mechanical-check.ts <path-to-eng275-live-refusal-rate.json>
 *
 * Given the refused bodies from `eng275-live-refusal-rate.ts`, check every figure and every quoted
 * passage against that body's OWN persisted source record — the same material the judge read. This
 * separates a refusal the gate got right (the claim is not in the material) from one no string check
 * can explain (which is where a human read decides something).
 *
 * ── THREE DEFECTS THIS SCRIPT EXISTS TO NOT REPEAT ─────────────────────────────────────────────
 * All three are the same shape: a string comparison across two texts that were not prepared the same
 * way. Such a comparison can only produce FALSE POSITIVES, and it produces them in the direction the
 * author already expects — which is why they read as confirmation rather than as a bug.
 *
 *   1. WHITESPACE (withdrawn 2026-08-09, `scripts/evidence/2026-08-09-eng274-correction-quote-finding-withdrawn.md`).
 *      The article side was collapsed to single spaces, the source side kept its newlines. Every quote
 *      spanning a line break "vanished". 13 findings withdrawn; 6 of 7 phrases were present.
 *   2. WRONG FIELD (caught on this script's own first run). Comparing against `excerpt` ALONE flagged
 *      six "fabricated quotations" that were the HEADLINES of the cited articles, which live in
 *      `sources[].title`. A writer quoting a source's own title is quoting the material.
 *   3. THOUSANDS SEPARATORS (same run). An article writing `14370` was compared as a STRING against a
 *      source writing `14,370` and reported as invented. Figures must be compared as numbers.
 *
 * Three structural defences, not a promise to be careful:
 *   - ONE normaliser, `flatten()`, applied to both sides at a single comparison site.
 *   - Figures compared NUMERICALLY against every number in the material, so no separator, currency
 *     symbol or spacing can decide a match.
 *   - `selfTest()` runs BEFORE any body is read and asserts all three defects are absent, plus that
 *     the matcher can still say NO. If any assertion fails the script refuses to report anything.
 *
 * Two exclusions, both to stop the check manufacturing findings out of non-claims:
 *   - Numbers inside URLs and markdown link targets (a story id in a slug is not an asserted figure).
 *   - Bare 4-digit years (`2025` carries no claim a source must corroborate).
 */
import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

/**
 * The ONLY normaliser. Both the article side and the source side pass through this, at one call site.
 * Collapses every run of whitespace (newlines included — defect 1), unifies the quote and dash
 * characters a model swaps freely, and lowercases.
 */
function flatten(s: string): string {
  return s
    .replace(/[‘’ʼ′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

const numeric = (s: string): number | null => {
  const n = Number(s.replace(/,/g, '').replace(/^\$/, ''))
  return Number.isFinite(n) ? n : null
}

/** Every number in a text, as numbers — so a separator can never decide a match (defect 3). */
function numbersIn(flat: string): number[] {
  return [...flat.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)]
    .map((m) => numeric(m[0]!))
    .filter((n): n is number => n !== null)
}

interface SourceLike {
  excerpt?: string
  title?: string
  source_name?: string
  published_date?: string
}

/**
 * Everything in a source row a claim could legitimately have come from. **`title` belongs here** —
 * see defect 2.
 */
function sourceHaystack(sources: SourceLike[]): string {
  return flatten(
    sources
      .flatMap((s) => [s.excerpt ?? '', s.title ?? '', s.source_name ?? '', s.published_date ?? ''])
      .filter(Boolean)
      .join('\n\n'),
  )
}

/**
 * Rounding is not fabrication. "$64,000" against a source's "$64,103" is a fair characterisation, and
 * counting it as invented was already discarded once in the ENG-274 pre-read. A figure matches if some
 * number in the material equals it, or rounds to it at the figure's own precision.
 */
function figureMatched(fig: string, sourceNumbers: number[]): boolean {
  const n = numeric(fig)
  if (n === null) return false
  if (sourceNumbers.some((s) => s === n)) return true
  if (n === 0) return false
  const intPart = fig.replace(/[,$]/g, '').replace(/\..*$/, '')
  const trailingZeros = /0+$/.exec(intPart)?.[0].length ?? 0
  if (trailingZeros === 0) return false
  const scale = 10 ** trailingZeros
  return sourceNumbers.some((s) => Math.round(s / scale) * scale === n)
}

/**
 * Prose only. Numbers inside a URL, a markdown link target, or an image are not claims — counting them
 * produced a bogus `20260715` on this script's first run.
 */
function proseOnly(body: string): string {
  return body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
}

/**
 * Figures worth checking: currency, thousands-grouped and decimal numbers, and long bare integers.
 * Bare 4-digit years are EXCLUDED.
 */
function figuresIn(body: string): string[] {
  const out = new Set<string>()
  for (const m of proseOnly(body).matchAll(/\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?|\$?\d+\.\d+|\b\d{4,}\b/g)) {
    const raw = m[0]!.replace(/^\$/, '')
    const n = numeric(raw)
    if (n !== null && Number.isInteger(n) && n >= 1900 && n <= 2100 && !/[,.]/.test(raw)) continue // a year
    out.add(raw)
  }
  return [...out]
}

/** Quoted passages of at least four words — shorter ones are idiom, not attributable speech. */
function quotesIn(body: string): string[] {
  const out = new Set<string>()
  for (const m of proseOnly(body).matchAll(/[“"]([^“”"]{12,400})[”"]/g)) {
    const q = m[1]!.trim()
    if (q.split(/\s+/).length >= 4) out.add(q)
  }
  return [...out]
}

/** Refuses to let a matcher with any of the three known defects produce findings. */
function selfTest(): void {
  // Defect 1 — a quote spanning a newline in the source must MATCH.
  const src = 'He said the country is\nnot subject to the United States, and we are\nan independent and sovereign nation.'
  const quoted = 'not subject to the United States, and we are an independent and sovereign nation'
  if (!flatten(src).includes(flatten(quoted))) {
    throw new Error(
      'SELF-TEST FAILED (defect 1): a quote spanning a newline in the source did not match. This is the ' +
        'exact defect that produced 13 withdrawn findings on 2026-08-09. Refusing to report anything.',
    )
  }
  // The converse: the matcher must still be able to say NO.
  if (flatten(src).includes(flatten('a phrase that is simply not there'))) {
    throw new Error('SELF-TEST FAILED: the matcher matches absent text — it would report nothing as everything.')
  }
  // Defect 2 — a cited source's own headline, quoted in the body, must MATCH.
  const hay = sourceHaystack([{ excerpt: 'Body text.', title: 'Middle East War Triggers New Global Refining Boom' }])
  if (!hay.includes(flatten('Middle East War Triggers New Global Refining Boom'))) {
    throw new Error("SELF-TEST FAILED (defect 2): a cited source's title did not match — titles are part of the material.")
  }
  // Defect 3 — a separator must not decide a figure.
  const flat = flatten('the index closed at 14,370 points')
  if (!figureMatched('14370', numbersIn(flat))) {
    throw new Error(
      'SELF-TEST FAILED (defect 3): "14370" did not match a source writing "14,370". A separator-sensitive ' +
        'figure check reports correct numbers as invented.',
    )
  }
  // And a genuinely absent figure must still be reported absent.
  if (figureMatched('99999.5', numbersIn(flat))) {
    throw new Error('SELF-TEST FAILED: an absent figure matched — the figure check would clear everything.')
  }
}

async function main() {
  selfTest()

  const jsonPath = process.argv[2]
  if (!jsonPath) throw new Error('usage: eng275-mechanical-check.ts <eng275-live-refusal-rate.json>')
  const run = JSON.parse(readFileSync(jsonPath, 'utf8')) as {
    results: Array<{ outputId: string; workspace: string; first: { ok: boolean; completed: boolean; reason: string | null } }>
  }
  const refused = run.results.filter((r) => r.first.completed && !r.first.ok)
  if (refused.length === 0) throw new Error('no refused bodies in that run — nothing to check')

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  const { resolveArticleBody } = await import('../src/lib/content/article-body')
  const { normalizeSources } = await import('../src/lib/content/sources')

  console.log(`self-test passed (all 3 known defects absent). checking ${refused.length} refused bodies.\n`)

  const rows: Array<{
    outputId: string
    workspace: string
    figures: number
    figuresUnmatched: string[]
    quotes: number
    quotesUnmatched: string[]
    haystackChars: number
  }> = []

  for (const r of refused) {
    const { data: co, error } = await sb.from('content_outputs').select('content, sources').eq('id', r.outputId).single()
    if (error || !co) {
      console.log(`SKIP ${r.outputId.slice(0, 8)}: ${error?.message ?? 'row vanished'}`)
      continue
    }
    const body = resolveArticleBody(co.content)?.body
    if (!body) {
      console.log(`SKIP ${r.outputId.slice(0, 8)}: no resolvable body`)
      continue
    }

    // THE single comparison site. Both sides pass through flatten() here, together.
    //
    // DEFECT 4 (caught on the second run): the haystack was built from `normalizeSources`, which
    // dedupes by URL and caps at MAX_SOURCES. A figure living in a dropped source read as absent —
    // `52,348` was reported invented and is in the row. The question "was this in the material the
    // writer had" is asked of the RAW persisted array, so the raw array is the haystack.
    const raw = Array.isArray(co.sources) ? (co.sources as SourceLike[]) : []
    const hay = sourceHaystack(raw.length > 0 ? raw : (normalizeSources(co.sources) as SourceLike[]))
    const hayNumbers = numbersIn(hay)

    const figures = figuresIn(body)
    const quotes = quotesIn(body)
    const figuresUnmatched = figures.filter((f) => !figureMatched(f, hayNumbers))
    const quotesUnmatched = quotes.filter((q) => !hay.includes(flatten(q)))

    rows.push({
      outputId: r.outputId,
      workspace: r.workspace,
      figures: figures.length,
      figuresUnmatched,
      quotes: quotes.length,
      quotesUnmatched,
      haystackChars: hay.length,
    })

    // NOT a verdict. Four false-positive mechanisms have now been found in this one check (whitespace,
    // wrong field, separators, source-set scope), each of which made correct material read as invented.
    // Every line below is a CANDIDATE to be confirmed by the independent method — a `regexp_replace`
    // + `ilike` query against the row's own sources in the database — before it is called a finding.
    const verdict = figuresUnmatched.length > 0 || quotesUnmatched.length > 0 ? 'CANDIDATE (verify in DB)' : 'nothing flagged'
    console.log(
      `${r.outputId.slice(0, 8)} ${r.workspace.padEnd(18)} figures ${String(figuresUnmatched.length).padStart(2)}/${String(figures.length).padEnd(3)} ` +
        `quotes ${String(quotesUnmatched.length).padStart(2)}/${String(quotes.length).padEnd(3)} ${verdict}`,
    )
    for (const f of figuresUnmatched.slice(0, 8)) console.log(`      figure absent: ${f}`)
    for (const q of quotesUnmatched.slice(0, 5)) console.log(`      quote absent : "${q.slice(0, 100)}"`)
  }

  const flagged = rows.filter((r) => r.figuresUnmatched.length > 0 || r.quotesUnmatched.length > 0)
  console.log(`\n${'='.repeat(78)}`)
  console.log(`refused bodies checked            ${rows.length}`)
  console.log(`bodies with a CANDIDATE           ${flagged.length}  <- verify each in the DB before believing it`)
  console.log(`nothing flagged                   ${rows.length - flagged.length}`)
  console.log(`${'='.repeat(78)}`)
  console.log(
    `\nThis output is a shortlist, NOT a rate of fabrication. On its first two runs this check\n` +
      `produced 5 false positives out of 8 spot-verified flags, by four separate mechanisms. Treat an\n` +
      `unverified flag as "worth reading", never as "the writer invented this".`,
  )
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
