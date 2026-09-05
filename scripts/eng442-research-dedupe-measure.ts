/**
 * ENG-442 — which equivalence key should a research cache use?
 *
 *   npx tsx --env-file=.env.local scripts/eng442-research-dedupe-measure.ts
 *   npx tsx --env-file=.env.local scripts/eng442-research-dedupe-measure.ts --stage corpus
 *   npx tsx --env-file=.env.local scripts/eng442-research-dedupe-measure.ts --judge-limit 0
 *
 * THE QUESTION. `research_topic` writes a new `news` row on every call with no equivalence check.
 * The ticket asks for the cheapest key that decides "we already researched this" and names a trio a
 * literal-string key cannot catch. This measures the candidate keys against production rather than
 * choosing one from the armchair.
 *
 * WHAT A PAIR IS, AND WHY IT IS NOT ALL PAIRS. The cache only ever looks BACKWARD from a new call,
 * inside its own freshness window, at rows the caller is allowed to see. So the population scored
 * here is exactly that: for each row B, every earlier row A by the same publisher within B's window
 * (6h for `current_news`, 30d for `evergreen`). Scoring all pairs would flatter every key by padding
 * the denominator with pairs the cache would never have considered.
 *
 * THE JUDGE'S QUESTION IS OPERATIONAL, NOT SEMANTIC. Not "are these the same subject" — that is a
 * question about strings, and it is not the one the cache asks. The judge is asked whether serving
 * A's saved article, unchanged, would be a CORRECT answer to B's request. Two questions about the
 * same person on the same day can still deserve different articles, and a generic sweep two hours
 * later is a different sweep; only the operational framing catches that.
 *
 * WHY GENERIC SWEEPS ARE REPORTED SEPARATELY. Roughly a quarter of production rows are "biggest news
 * today" shaped. Their topic strings are near-identical to each other by construction while their
 * articles are about entirely different events, so they are where a similarity key fires hardest and
 * is most often wrong. A single blended precision number would hide that; the report splits them out.
 *
 * COST. Embeddings are one batched call over the distinct topic strings. The judge runs once per
 * sampled pair, bounded by --judge-limit.
 */
import { createClient } from '@supabase/supabase-js'
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs'
import { callOpenRouter, parseAIResponse } from '../src/lib/ai/openrouter'
import { generateEmbeddings } from '../src/lib/ai/embeddings'

const OUT_DIR = 'scripts/out/eng442'
const CORPUS_PATH = `${OUT_DIR}/corpus.json`
const LABELS_PATH = `${OUT_DIR}/labels.json`
const REPORT_PATH = `${OUT_DIR}/report.md`

const JUDGE_MODEL = 'anthropic/claude-sonnet-4.5'
const LOOKBACK_DAYS = 90
/** The windows ENG-442 ships with. News is tight because a moving story ages inside hours. */
const WINDOW_HOURS: Record<'current_news' | 'evergreen', number> = { current_news: 6, evergreen: 30 * 24 }

const args = process.argv.slice(2)
const argOf = (name: string, fallback: string) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const STAGE = argOf('--stage', 'all')
const JUDGE_LIMIT = Number(argOf('--judge-limit', '300'))

interface Row {
  news_id: string
  publisher_id: string | null
  date: string
  title: string
  summary: string
  keyword: string
  source_type: string
  posture: 'current_news' | 'evergreen'
  urls: string[]
  /** True for "biggest news today" shaped asks — a sweep of the day, not a subject. */
  genericSweep: boolean
  /** True for a standing-beat ask — a sweep of one beat. See `isBeat`. */
  beat: boolean
}

/**
 * The sweep test. Deliberately a NARROW regex over the operator's own words: a sweep announces itself
 * ("biggest news today", "top stories this week") and anything that names a subject does not.
 * Widening it would start swallowing real subjects and silently shrink the population the precision
 * numbers are computed over — the opposite of what this split is for.
 */
const SWEEP_RE =
  /\b(biggest|top|latest|breaking|major|trending|round.?up)\b[\s\S]*\b(news|stories|headlines|developments|updates)\b|\bnews\s+(today|now|this\s+week)\b/i
const isSweep = (kw: string) => SWEEP_RE.test(kw)

/**
 * THE BEAT TEST — the finding the judged failures actually pointed at.
 *
 * Reading the pairs a similarity key gets WRONG, they are not near-misses on similarity: they score
 * cos 0.94–1.00, several are the identical string, and they are still not reusable. What they share
 * is that the ask names a STANDING BEAT rather than an event — "South Asia diplomatic relations
 * regional developments", "MENA fintech news funding regulatory developments", "US blue chip stock
 * market movements". Two runs of a beat legitimately return different stories, because the beat is
 * the question and the story is the answer. "Tesla vehicle recall in China" and "Morgan Rogers £117m
 * transfer" name an event, and two runs of those return the same story.
 *
 * So this is the same hazard as `SWEEP_RE` wearing a subject's clothes: a sweep of one beat instead
 * of a sweep of the day. It is a HEADLESS-PLURAL test — a bare beat noun with no event word anywhere
 * in the ask. `decision`, `recall`, `transfer`, `resignation`, `verdict` are event words and rescue
 * the ask, which is what keeps "Federal Reserve interest rate decision August 2026" cacheable.
 */
const BEAT_NOUN_RE =
  /\b(news|developments?|updates?|movements?|relations|performance|trends?|outlook|forecast|landscape|ecosystem|activity|headlines|stories|schedule|matches|highlights)\b/i
const EVENT_WORD_RE =
  /\b(decision|recall|transfer|resignation|resigns?|steps? down|verdict|ruling|launch(?:es|ed)?|acquisition|acquires?|merger|wins?|won|defeats?|appointed|announces?|announcement|deal|lawsuit|charged|arrested|dies|died|death|earthquake|collapse|crash|budget|election|results?)\b/i
const isBeat = (kw: string) => BEAT_NOUN_RE.test(kw) && !EVENT_WORD_RE.test(kw)

const STOP = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'for', 'and', 'or', 'to', 'as', 'at', 'by',
  'with', 'from', 'is', 'are', 'be', 'how', 'what', 'why', 'its', 'it',
])
/** Content words, lowercased, punctuation stripped, stopwords dropped. The cheap key's alphabet. */
function lexemes(text: string): string[] {
  return Array.from(new Set(
    text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
      .filter((w) => w.length > 1 && !STOP.has(w)),
  ))
}
function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0
  const B = new Set(b)
  const shared = a.filter((x) => B.has(x)).length
  return shared / (a.length + b.length - shared)
}
function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1)
}

async function loadCorpus(): Promise<Row[]> {
  if (existsSync(CORPUS_PATH)) {
    // The classifier flags are pure functions of `keyword`, so they are RECOMPUTED on load rather
    // than read back. A cache written before a classifier changed would otherwise score the new
    // classifier using the old one's answers, and the run would look like a measurement of a rule
    // nobody is proposing.
    const cached = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Row[]
    return cached.map((r) => ({ ...r, genericSweep: isSweep(r.keyword), beat: isBeat(r.keyword) }))
  }
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86400_000).toISOString()
  const rows: Row[] = []
  const PAGE = 500
  for (let page = 0; ; page++) {
    const { data, error } = await sb
      .from('news')
      .select('news_id, publisher_id, date, title, summary, search_keyword, source_type, research_posture, sources')
      .in('source_type', ['user_topic', 'user_url', 'library_url'])
      .gte('date', since)
      .order('date', { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) throw new Error(error.message)
    const batch = data ?? []
    for (const r of batch) {
      const urls = Array.isArray(r.sources)
        ? Array.from(new Set(
          (r.sources as Array<{ url?: unknown }>)
            .map((s) => s?.url)
            .filter((u): u is string => typeof u === 'string' && u.length > 0),
        ))
        : []
      const keyword = String(r.search_keyword ?? '')
      rows.push({
        news_id: r.news_id,
        publisher_id: r.publisher_id,
        date: r.date,
        title: String(r.title ?? ''),
        summary: String(r.summary ?? '').slice(0, 400),
        keyword,
        source_type: String(r.source_type),
        // A null posture is a pre-ENG-335 row. Treated as news: that is the TIGHTER window, so an
        // unknown posture never buys a longer reuse licence than it can justify.
        posture: r.research_posture === 'evergreen' ? 'evergreen' : 'current_news',
        urls,
        genericSweep: isSweep(keyword),
        beat: isBeat(keyword),
      })
    }
    if (batch.length < PAGE) break
  }
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(CORPUS_PATH, JSON.stringify(rows, null, 1))
  return rows
}

interface Pair {
  aId: string; bId: string
  aKw: string; bKw: string
  aTitle: string; bTitle: string
  aSummary: string; bSummary: string
  hours: number
  sweep: boolean
  beat: boolean
  sharedUrls: number
  jac: number
  cos: number
  sameExact: boolean
}

function buildPairs(rows: Row[], vecs: Map<string, number[]>): Pair[] {
  const lex = new Map(rows.map((r) => [r.news_id, lexemes(r.keyword)]))
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const pairs: Pair[] = []
  for (let i = 0; i < rows.length; i++) {
    const b = rows[i]
    const windowMs = WINDOW_HOURS[b.posture] * 3600_000
    for (let j = i - 1; j >= 0; j--) {
      const a = rows[j]
      const dt = new Date(b.date).getTime() - new Date(a.date).getTime()
      // Rows are date-ascending, so once one is out of window nothing earlier can be in it.
      if (dt > windowMs) break
      if (a.publisher_id !== b.publisher_id) continue
      const av = vecs.get(a.news_id), bv = vecs.get(b.news_id)
      pairs.push({
        aId: a.news_id, bId: b.news_id,
        aKw: a.keyword, bKw: b.keyword,
        aTitle: a.title, bTitle: b.title,
        aSummary: a.summary, bSummary: b.summary,
        hours: dt / 3600_000,
        // A pair is a sweep pair if EITHER side is a sweep: the risk being measured is a sweep's
        // article being served, and it does not matter which side of the pair introduced it.
        sweep: a.genericSweep || b.genericSweep,
        // Same rule as `sweep`: either side being a beat makes the pair a beat pair, because the
        // risk is a beat's article being served and it does not matter which side introduced it.
        beat: a.beat || b.beat,
        sharedUrls: a.urls.filter((u) => b.urls.includes(u)).length,
        jac: jaccard(lex.get(a.news_id)!, lex.get(b.news_id)!),
        cos: av && bv ? cosine(av, bv) : 0,
        sameExact: norm(a.keyword) === norm(b.keyword) && norm(a.keyword).length > 0,
      })
    }
  }
  return pairs
}

const JUDGE_SYSTEM = `You decide whether a saved research article can be REUSED to answer a later request.

You are given an EARLIER request (A) with the article it produced, and a LATER request (B) by the same
operator. Decide: if we served A's article, unchanged, as the answer to B, would that be correct?

Answer "yes" only when B is asking for the same thing A already answered, so that A's article fully
satisfies B. Answer "no" when B asks for something A's article does not cover, or covers wrongly.

Two traps to avoid:
- Two requests can name the same person, company or country and still want different stories. Same
  subject is NOT the same request.
- A broad request for the day's news ("biggest news today", "top stories") is a SWEEP. Two sweeps
  minutes apart are still two different sweeps unless the article genuinely answers both; a sweep is
  only reusable when nothing has moved and B is plainly asking for the same digest.

Reply with JSON only: {"verdict":"yes"|"no","reason":"<12 words or fewer>"}`

function judgePrompt(p: Pair): string {
  return `EARLIER REQUEST (A), ${p.hours.toFixed(1)} hours before B:
"${p.aKw}"

ARTICLE A PRODUCED:
Title: ${p.aTitle}
Summary: ${p.aSummary}

LATER REQUEST (B):
"${p.bKw}"

WHAT B ACTUALLY PRODUCED (for your reference only — the cache would not have this):
Title: ${p.bTitle}
Summary: ${p.bSummary}

Would serving A's article as the answer to B be correct?`
}

/**
 * The judged sample. STRATIFIED, not random: a uniform sample of tens of thousands of pairs would be
 * almost entirely pairs no key fires on, measuring the miss rate precisely while leaving precision —
 * the number that decides whether this ships — resting on a handful of pairs. So the sample
 * deliberately over-weights the pairs each key would fire on, and the report scores each key on the
 * pairs it fires on rather than on a corpus-wide rate.
 */
function sample(pairs: Pair[], limit: number): Pair[] {
  if (limit <= 0) return []
  const strata: Array<(p: Pair) => boolean> = [
    (p) => p.sharedUrls > 0,
    (p) => p.sameExact,
    (p) => p.jac >= 0.5,
    (p) => p.jac >= 0.3 && p.jac < 0.5,
    (p) => p.cos >= 0.85,
    (p) => p.cos >= 0.7 && p.cos < 0.85,
    () => true,
  ]
  const per = Math.max(1, Math.floor(limit / strata.length))
  const taken = new Set<string>()
  const out: Pair[] = []
  for (const test of strata) {
    const pool = pairs.filter((p) => test(p) && !taken.has(`${p.aId}|${p.bId}`))
    // Deterministic spread across the pool rather than a random draw, so a re-run judges the same
    // pairs and the cached labels stay valid.
    const step = Math.max(1, Math.floor(pool.length / per))
    let added = 0
    for (let i = 0; i < pool.length && out.length < limit && added < per; i += step) {
      const p = pool[i]
      taken.add(`${p.aId}|${p.bId}`)
      out.push(p)
      added++
    }
  }
  return out
}

interface KeyDef { name: string; fires: (p: Pair) => boolean }
const KEYS: KeyDef[] = [
  { name: 'exact topic string', fires: (p) => p.sameExact },
  { name: 'any shared source URL', fires: (p) => p.sharedUrls > 0 },
  ...[0.4, 0.5, 0.6, 0.7].map((t) => ({ name: `keyword overlap >= ${t}`, fires: (p: Pair) => p.jac >= t })),
  ...[0.80, 0.85, 0.90, 0.93].map((t) => ({ name: `meaning match >= ${t}`, fires: (p: Pair) => p.cos >= t })),
  // Everything below excludes sweeps. The sweep table shows why: a sweep pair is judged reusable 3
  // times in 110, so any key that fires on one is wrong by default.
  { name: 'exact string, no sweep', fires: (p) => p.sameExact && !p.sweep },
  { name: 'shared URL, no sweep', fires: (p) => p.sharedUrls > 0 && !p.sweep },
  ...[0.90, 0.93, 0.95, 0.97].map((t) => ({ name: `meaning >= ${t}, no sweep`, fires: (p: Pair) => p.cos >= t && !p.sweep })),
  { name: 'shared URL AND meaning >= 0.90, no sweep', fires: (p) => p.sharedUrls > 0 && p.cos >= 0.90 && !p.sweep },
  { name: 'shared URL OR meaning >= 0.93, no sweep', fires: (p) => (p.sharedUrls > 0 || p.cos >= 0.93) && !p.sweep },
  // The tightest thing worth pricing: near-identical ask, same sources, and inside an hour. If even
  // this is not clean, no rule-shaped key is.
  { name: 'meaning >= 0.95 AND shared URL AND < 1h, no sweep', fires: (p) => p.cos >= 0.95 && p.sharedUrls > 0 && p.hours < 1 && !p.sweep },
  { name: 'meaning >= 0.95 AND < 1h, no sweep', fires: (p) => p.cos >= 0.95 && p.hours < 1 && !p.sweep },
  // The beat test, applied to the LOOKUP-TIME signals only (topic text + clock). If this lands, the
  // cache needs no post-run signal and no judge call.
  ...[0.90, 0.93, 0.95].map((t) => ({ name: `meaning >= ${t}, no sweep, no beat`, fires: (p: Pair) => p.cos >= t && !p.sweep && !p.beat })),
  { name: 'exact string, no sweep, no beat', fires: (p) => p.sameExact && !p.sweep && !p.beat },
  { name: 'meaning >= 0.90, no sweep, no beat, evergreen-safe (< 1h OR cos = 1)', fires: (p) => p.cos >= 0.90 && !p.sweep && !p.beat && (p.hours < 1 || p.cos >= 0.999) },
]

function report(rows: Row[], pairCount: number, allPairs: Pair[], judged: Pair[], labels: Record<string, { verdict: string }>) {
  // Counted over EVERY in-window pair, not the judged sample: how often the rule fires is a property
  // of the corpus, and the sample was deliberately skewed toward firing pairs.
  const hitCount = new Set(
    allPairs.filter((p) => p.cos >= 0.95 && !p.sweep && !p.beat).map((p) => p.bId),
  ).size
  const labelled = judged.filter((p) => labels[`${p.aId}|${p.bId}`])
  const yes = (p: Pair) => labels[`${p.aId}|${p.bId}`].verdict === 'yes'
  const allYes = labelled.filter(yes).length
  const lines: string[] = []
  lines.push('# ENG-442 — which equivalence key?\n')
  lines.push(`Corpus: **${rows.length}** research rows over ${LOOKBACK_DAYS} days.`)
  lines.push(`In-window candidate pairs: **${pairCount}**. Judged sample: **${labelled.length}**.`)
  lines.push(`Judged reusable: **${allYes}** of ${labelled.length}.\n`)
  lines.push('| Key | fires (sample) | correct | WRONG reuse | catches of all reusable |')
  lines.push('| --- | --- | --- | --- | --- |')
  for (const k of KEYS) {
    const f = labelled.filter(k.fires)
    const ok = f.filter(yes).length
    const prec = f.length ? `${((ok / f.length) * 100).toFixed(0)}%` : '—'
    const rec = allYes ? `${((ok / allYes) * 100).toFixed(0)}%` : '—'
    lines.push(`| ${k.name} | ${f.length} | ${prec} | **${f.length - ok}** | ${rec} |`)
  }
  const sw = labelled.filter((p) => p.sweep)
  lines.push('\n## Generic sweeps, scored on their own\n')
  lines.push(`${sw.length} of ${labelled.length} judged pairs involve a sweep; ${sw.filter(yes).length} are reusable.\n`)
  lines.push('| Key | fires on sweeps | WRONG |')
  lines.push('| --- | --- | --- |')
  for (const k of KEYS) {
    const f = sw.filter(k.fires)
    lines.push(`| ${k.name} | ${f.length} | **${f.length - f.filter(yes).length}** |`)
  }
  /**
   * HOW OFTEN THE CACHE WOULD ACTUALLY FIRE — and the constraint that decides the design.
   *
   * Precision is scored above on signals available AFTER a run: `sharedUrls` compares the sources
   * two runs PRODUCED. At lookup time the second run has not happened, so for a plain topic ask the
   * only signals that exist are the topic string and the clock. The split below is therefore not a
   * presentation choice — it is what the runtime can and cannot know when it has to decide.
   *
   * A pasted-URL ask is the exception: its URLs are the operator's own input, known before any
   * search, so there the URL test IS available at lookup. `urls` here is the PERSISTED survivor set
   * rather than the pasted list (the pasted list is not stored on the row), so this over-counts
   * slightly — a pinned URL is always among the survivors, but so are searched ones.
   */
  const SHIPPED = (p: Pair) => p.cos >= 0.95 && !p.sweep && !p.beat
  lines.push('\n## What the runtime can know at lookup time\n')
  lines.push('`shared URL` compares what two runs PRODUCED, so it is unavailable when the cache must decide —')
  lines.push('except for a pasted-URL ask, whose URLs are the operator\'s own input. The proposed rule below')
  lines.push('uses only the topic text and the clock, both of which exist before any search runs.\n')
  const lt = labelled.filter(SHIPPED)
  lines.push(`**meaning >= 0.95, not a sweep, not a beat** — fires on **${lt.length}** judged pairs, `
    + `**${lt.length ? ((lt.filter(yes).length / lt.length) * 100).toFixed(0) : '—'}%** correct, `
    + `**${lt.length - lt.filter(yes).length}** wrong.\n`)

  lines.push('\n## How often it would fire, over the whole corpus\n')
  const sweeps = rows.filter((r) => r.genericSweep).length
  const beats = rows.filter((r) => !r.genericSweep && r.beat).length
  lines.push(`| Bucket | Rows | Share |`)
  lines.push(`| --- | --- | --- |`)
  const pct = (n: number) => `${((n / rows.length) * 100).toFixed(0)}%`
  lines.push(`| Generic sweep — never cached | ${sweeps} | ${pct(sweeps)} |`)
  lines.push(`| Standing beat — never cached | ${beats} | ${pct(beats)} |`)
  const eligible = rows.length - sweeps - beats
  lines.push(`| Eligible for the cache | ${eligible} | ${pct(eligible)} |`)
  lines.push(`\nOf the ${eligible} eligible rows, **${hitCount}** had an in-window predecessor that clears the rule`
    + ` — the share of research calls this would have answered without a search.`)

  /**
   * THE CLEANUP LIST (ENG-442's second half) — the rows already in the library that the rule would
   * have prevented, each named next to the row it duplicates.
   *
   * Deliberately the SAME predicate as the cache rather than a looser "find me duplicates" pass. A
   * looser one would delete rows the shipped rule would happily have created, which is a different
   * and unreviewed decision. Written to a file for approval; this script deletes nothing.
   */
  const dupes = allPairs.filter((p) => p.cos >= 0.95 && !p.sweep && !p.beat)
  const byLater = new Map<string, Pair>()
  for (const p of dupes) {
    // Keep the CLOSEST predecessor as the row it duplicates — that is the one the cache would have
    // served, so it is the one a reviewer should be reading against.
    const prev = byLater.get(p.bId)
    if (!prev || p.hours < prev.hours) byLater.set(p.bId, p)
  }
  const cleanup = Array.from(byLater.values()).sort((a, b) => b.cos - a.cos)
  const cl: string[] = ['# ENG-442 — duplicate rows proposed for cleanup\n']
  cl.push(`${cleanup.length} rows in \`news\` that the shipped rule (meaning >= 0.95, not a sweep, not a beat,`)
  cl.push(`inside the freshness window, same publisher) would have prevented. NOTHING IS DELETED BY THIS SCRIPT.\n`)
  cl.push('For each: KEEP is the earlier row that already answers it; DROP is the duplicate.\n')
  for (const p of cleanup) {
    cl.push(`\n### ${p.cos.toFixed(3)} similar, ${p.hours.toFixed(1)}h apart`)
    cl.push(`- KEEP \`${p.aId}\` — "${p.aKw}" → ${p.aTitle}`)
    cl.push(`- DROP \`${p.bId}\` — "${p.bKw}" → ${p.bTitle}`)
  }
  writeFileSync(`${OUT_DIR}/cleanup-candidates.md`, cl.join('\n'))
  console.log(`wrote ${OUT_DIR}/cleanup-candidates.md (${cleanup.length} rows)`)

  // A precision number is a claim about pairs, and a claim about pairs has to be checkable by
  // reading them. `--inspect "<key name>"` prints every judged pair the named key fires on, so a
  // "wrong reuse" can be confirmed as genuinely wrong rather than taken from the judge on trust.
  const inspect = argOf('--inspect', '')
  if (inspect) {
    const k = KEYS.find((x) => x.name === inspect)
    if (!k) {
      console.log(`no such key: ${inspect}\nknown: ${KEYS.map((x) => x.name).join(' | ')}`)
    } else {
      lines.push(`\n## Every judged pair \`${k.name}\` fires on\n`)
      for (const p of labelled.filter(k.fires)) {
        const l = labels[`${p.aId}|${p.bId}`] as { verdict: string; reason?: string }
        lines.push(`- **${l.verdict.toUpperCase()}** (${p.hours.toFixed(1)}h, cos ${p.cos.toFixed(3)}, ${p.sharedUrls} shared url)`)
        lines.push(`  - A: "${p.aKw}" → ${p.aTitle}`)
        lines.push(`  - B: "${p.bKw}" → ${p.bTitle}`)
        lines.push(`  - judge: ${l.reason ?? ''}`)
      }
    }
  }
  const md = lines.join('\n')
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(REPORT_PATH, md)
  console.log(`\n${md}\n\nwrote ${REPORT_PATH}`)
}

async function main() {
  const rows = await loadCorpus()
  const byType = rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.source_type]: (m[r.source_type] ?? 0) + 1 }), {})
  console.log(`corpus: ${rows.length} research rows over ${LOOKBACK_DAYS}d`)
  console.log(`  by type: ${JSON.stringify(byType)}`)
  console.log(`  generic sweeps: ${rows.filter((r) => r.genericSweep).length}`)
  if (STAGE === 'corpus') return

  // Embeddings over the DISTINCT topic strings — the rows carry far fewer unique asks, and the
  // repeated asks are the point of the exercise.
  const distinct = Array.from(new Set(rows.map((r) => r.keyword).filter((k) => k.length > 0)))
  console.log(`embedding ${distinct.length} distinct topic strings…`)
  const byText = new Map<string, number[]>()
  for (let i = 0; i < distinct.length; i += 200) {
    const chunk = distinct.slice(i, i + 200)
    const got = await generateEmbeddings(chunk)
    chunk.forEach((t, k) => byText.set(t, got[k]))
  }
  const vecs = new Map<string, number[]>()
  for (const r of rows) {
    const v = byText.get(r.keyword)
    if (v) vecs.set(r.news_id, v)
  }

  const pairs = buildPairs(rows, vecs)
  console.log(`in-window pairs: ${pairs.length} (sweep-involving: ${pairs.filter((p) => p.sweep).length})`)
  if (STAGE === 'pairs') return

  const chosen = sample(pairs, JUDGE_LIMIT)
  console.log(`judging ${chosen.length} pairs with ${JUDGE_MODEL}…`)
  const labels: Record<string, { verdict: 'yes' | 'no'; reason: string }> =
    existsSync(LABELS_PATH) ? JSON.parse(readFileSync(LABELS_PATH, 'utf8')) : {}
  let done = 0
  for (const p of chosen) {
    const key = `${p.aId}|${p.bId}`
    if (labels[key]) { done++; continue }
    let verdict: 'yes' | 'no' | null = null
    let reason = ''
    for (let attempt = 0; attempt < 3 && verdict === null; attempt++) {
      try {
        const raw = await callOpenRouter(JUDGE_SYSTEM, judgePrompt(p), {
          model: JUDGE_MODEL, temperature: 0, maxTokens: 400, timeout: 90_000,
          responseFormat: { type: 'json_object' }, maxRetries: 1,
        })
        const parsed = parseAIResponse(raw) as { verdict?: string; reason?: string } | null
        if (parsed?.verdict === 'yes' || parsed?.verdict === 'no') {
          verdict = parsed.verdict
          reason = parsed.reason ?? ''
        }
      } catch (err) {
        console.log(`  ${key}: ${(err as Error).message.slice(0, 100)}`)
      }
    }
    // Fail closed. An unjudged pair is dropped from the denominator, never guessed into it.
    if (verdict === null) { console.log(`  ${key}: NO VERDICT — dropped`); continue }
    labels[key] = { verdict, reason }
    done++
    if (done % 20 === 0) {
      writeFileSync(LABELS_PATH, JSON.stringify(labels, null, 1))
      console.log(`  ${done}/${chosen.length}`)
    }
  }
  writeFileSync(LABELS_PATH, JSON.stringify(labels, null, 1))

  report(rows, pairs.length, pairs, chosen, labels)
}

main().catch((e) => { console.error(e); process.exit(1) })
