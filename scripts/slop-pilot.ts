/**
 * ENG-126 PILOT — throwaway deterministic slop scan. NOT U7.
 *
 * Purpose: produce the one number that decides whether the ENG-126 epic is worth building,
 * before any of it is built. Two full review rounds concluded the plan specifies measurement
 * machinery for a problem nobody has measured; this is the measurement.
 *
 * DELIBERATELY THROWAWAY. It is not `src/lib/ai/slop/rules.ts` and it does not freeze anything.
 * If the number says stop, an hour was spent instead of a unit. If it says go, U7 builds properly
 * with whatever this teaches.
 *
 * NO MODEL CALLS. Pure regex over stored text — free, reproducible, re-runnable.
 * READ-ONLY. Never writes to the database.
 *
 * BLIND-READ PROTOCOL: the aggregate report and the human reading sheet are written to SEPARATE
 * files. The reading sheet carries no scores. Whoever does the hand-read must not open the report
 * first — a number seen beforehand turns the read into confirmation. That ordering is the whole
 * reason the sheet exists.
 *
 *   npx tsx scripts/slop-pilot.ts
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

// ── env ───────────────────────────────────────────────────────────────────────
// `.env.local` is untracked, so in a worktree it lives in the main checkout, not here.
const envPath = ['.env.local', '../../../.env.local'].find((p) => { try { readFileSync(p); return true } catch { return false } })
if (!envPath) throw new Error('.env.local not found in the worktree or the main checkout')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
)

// ── the draft rule set ────────────────────────────────────────────────────────
// Derived from ~/.claude/skills/humanizer/SKILL.md (24 patterns) and the ENG-126 checklist,
// restricted to what a regex can decide. Deliberately a DRAFT: the point is a magnitude, not a
// calibrated instrument.

const BANNED = [
  'delve', 'tapestry', 'pivotal', 'crucial', 'testament', 'underscore', 'underscores',
  'foster', 'garner', 'vibrant', 'nestled', 'groundbreaking', 'renowned', 'showcase',
  'showcases', 'interplay', 'intricate', 'leverage', 'utilize', 'facilitate', 'empower',
  'streamline', 'robust', 'cutting-edge', 'paradigm shift', 'game changer', 'transformative',
  'supercharge', 'harness', 'realm', 'landscape', 'myriad', 'plethora', 'navigate',
]

type Rule = { id: string; category: 'vocabulary' | 'structural' | 'formatting'; test: (t: string) => number }

export const rules: Rule[] = [
  {
    id: 'banned-vocabulary', category: 'vocabulary',
    test: (t) => BANNED.reduce((n, w) => n + (t.match(new RegExp(`\\b${w.replace(/[-]/g, '[- ]')}\\b`, 'gi'))?.length ?? 0), 0),
  },
  {
    // Rate-based: an em dash is fine, clusters are the tell.
    id: 'em-dash-overuse', category: 'structural',
    test: (t) => {
      const dashes = (t.match(/—/g) ?? []).length
      const words = t.split(/\s+/).length || 1
      return dashes / words > 0.004 && dashes >= 3 ? dashes : 0
    },
  },
  {
    id: 'negative-parallelism', category: 'structural',
    test: (t) => (t.match(/\bnot (just|only|merely|simply)\b[^.!?]{0,80}?\b(but|it'?s|they'?re)\b/gi) ?? []).length
      + (t.match(/\bit'?s not\b[^.!?]{0,60}?,\s*it'?s\b/gi) ?? []).length,
  },
  {
    id: 'superficial-ing', category: 'structural',
    test: (t) => (t.match(/,\s+(highlighting|underscoring|showcasing|reflecting|symbolizing|symbolising|emphasizing|emphasising|demonstrating|illustrating|signaling|signalling|marking|cementing|solidifying)\b/gi) ?? []).length,
  },
  {
    id: 'vague-attribution', category: 'structural',
    test: (t) => (t.match(/\b(experts?|analysts?|observers?|critics?|researchers?)\s+(say|believe|agree|note|argue|suggest|point out)\b/gi) ?? []).length
      + (t.match(/\b(studies|research|data)\s+(show|shows|suggest|suggests|indicate|indicates)\b/gi) ?? []).length
      + (t.match(/\b(many|some|industry insiders|industry observers)\s+(believe|argue|say)\b/gi) ?? []).length,
  },
  {
    id: 'copula-avoidance', category: 'structural',
    test: (t) => (t.match(/\b(serves as|stands as|boasts|represents a|emerges as|positions itself as)\b/gi) ?? []).length,
  },
  {
    id: 'filler-phrases', category: 'structural',
    test: (t) => (t.match(/\b(in order to|due to the fact that|it is important to note|it'?s worth noting|needless to say|at the end of the day|when it comes to)\b/gi) ?? []).length,
  },
  {
    id: 'generic-conclusion', category: 'structural',
    test: (t) => (t.match(/\b(the future looks bright|exciting times ahead|only time will tell|one thing is clear|remains to be seen|the road ahead|watch this space)\b/gi) ?? []).length,
  },
  { id: 'curly-quotes', category: 'formatting', test: (t) => (t.match(/[‘’“”]/g) ?? []).length },
  {
    id: 'emoji-in-heading', category: 'formatting',
    test: (t) => (t.split('\n').filter((l) => /^#{1,6}\s/.test(l) && /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(l)) ?? []).length,
  },
  {
    id: 'title-case-heading', category: 'formatting',
    test: (t) => t.split('\n').filter((l) => {
      const m = l.match(/^#{1,6}\s+(.+)$/); if (!m) return false
      const w = m[1].split(/\s+/).filter((x) => x.length > 3)
      return w.length >= 3 && w.every((x) => /^[A-Z]/.test(x))
    }).length,
  },
  { id: 'mid-sentence-bold', category: 'formatting', test: (t) => (t.match(/\w[^.!?\n]{3,}\*\*[^*\n]+\*\*/g) ?? []).length },
]

// ── text extraction ───────────────────────────────────────────────────────────
const SENTINELS = new Set(['CAROUSEL_FORMAT', 'INFOGRAPHIC_FORMAT'])

export function fromStructured(content: unknown): string {
  if (typeof content === 'string') return SENTINELS.has(content.trim()) ? '' : content
  if (!content || typeof content !== 'object') return ''
  const parts: string[] = []
  const walk = (v: unknown, depth = 0) => {
    if (depth > 6) return
    if (typeof v === 'string') { if (v.length > 40 && !SENTINELS.has(v.trim())) parts.push(v); return }
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return }
    if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (k === 'generation_meta' || k === 'quality_checks' || k.endsWith('_url')) continue
        walk(val, depth + 1)
      }
    }
  }
  walk(content)
  return parts.join('\n\n')
}

export function fromCarousel(cc: any): string {
  if (!cc || typeof cc !== 'object') return ''
  const parts: string[] = []
  if (typeof cc.caption === 'string') parts.push(cc.caption)
  for (const slide of Array.isArray(cc.slides) ? cc.slides : []) {
    const c = slide?.content
    if (c && typeof c === 'object') for (const v of Object.values(c)) if (typeof v === 'string') parts.push(v)
  }
  return parts.join('\n\n')
}

// ── prompt-path attribution ───────────────────────────────────────────────────
// Verified at 661633cd: WRITING_QUALITY_RULES is interpolated into GENERATE_BLOG_POST_LONG/SHORT,
// GENERATE_LINKEDIN_POST, GENERATE_NEWSLETTER and GENERATE_TWEET_THREAD only.
// GENERATE_FREEFORM_TEXT does not carry it. GENERATE_NATIVE_CAROUSEL_SYSTEM (pipeline.ts:67) is a
// single sentence with no slop guidance at all — and carousels are the largest cohort.
const RULED = new Set(['Blog Post Long', 'Blog Post Short', 'LinkedIn Post', 'Newsletter'])
function promptPath(specName: string | null, isCarousel: boolean): string {
  if (isCarousel) return 'carousel prompt — NO rules'
  if (!specName) return 'unknown'
  if (RULED.has(specName) || /^Tweet Thread/i.test(specName)) return 'text prompts — rules present'
  if (specName === 'Custom Text' || specName === 'Text Post') return 'freeform prompt — NO rules'
  return `${specName} — other`
}

// ── run ───────────────────────────────────────────────────────────────────────
type Row = { id: string; content: any; carousel_copy: any; created_at: string; runs: any }

async function main() {
  const { data, error } = await supabase
    .from('content_outputs')
    .select('id, content, carousel_copy, created_at, runs!inner(format_specs!runs_format_spec_id_fkey(spec_name, format))')
    .order('created_at', { ascending: false })
    .limit(2000)
  if (error) throw new Error(error.message)

  const scored: any[] = []
  for (const r of (data ?? []) as unknown as Row[]) {
    const run = Array.isArray(r.runs) ? r.runs[0] : r.runs
    const fs = run?.format_specs
    const spec = (Array.isArray(fs) ? fs[0] : fs) ?? null
    const isCarousel = r.carousel_copy != null || String(r.content).includes('CAROUSEL_FORMAT')
    const text = isCarousel ? fromCarousel(r.carousel_copy) : fromStructured(r.content)
    if (text.trim().length < 200) continue

    const hits: Record<string, number> = {}
    for (const rule of rules) { const n = rule.test(text); if (n > 0) hits[rule.id] = n }
    scored.push({
      id: r.id, created: r.created_at.slice(0, 10),
      format: spec?.format ?? 'unknown', spec: spec?.spec_name ?? 'unknown',
      path: promptPath(spec?.spec_name ?? null, isCarousel),
      words: text.split(/\s+/).length, text, hits,
      anyTell: Object.keys(hits).length > 0,
      vocab: rules.filter((x) => x.category === 'vocabulary').some((x) => hits[x.id]),
      structural: rules.filter((x) => x.category === 'structural').some((x) => hits[x.id]),
      formatting: rules.filter((x) => x.category === 'formatting').some((x) => hits[x.id]),
    })
  }

  const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—')
  const group = (key: string) => {
    const g: Record<string, any[]> = {}
    for (const s of scored) (g[s[key]] ??= []).push(s)
    return Object.entries(g).sort((a, b) => b[1].length - a[1].length)
  }
  const table = (rows: [string, any[]][], label: string) => [
    `| ${label} | pieces | any tell | vocabulary | structural | formatting |`,
    '|---|---:|---:|---:|---:|---:|',
    ...rows.map(([k, v]) => `| ${k} | ${v.length} | ${pct(v.filter((s) => s.anyTell).length, v.length)} | ${pct(v.filter((s) => s.vocab).length, v.length)} | ${pct(v.filter((s) => s.structural).length, v.length)} | ${pct(v.filter((s) => s.formatting).length, v.length)} |`),
  ].join('\n')

  const catCounts = rules.map((r) => [r.id, scored.filter((s) => s.hits[r.id]).length] as const)
    .sort((a, b) => b[1] - a[1])

  const report = `# ENG-126 pilot — deterministic slop scan

Run ${new Date().toISOString().slice(0, 10)} · base \`661633cd\` · **no model calls** · read-only.
Draft rule set, not a calibrated instrument — this measures a magnitude to decide whether to build.

**Known limitation:** audio and video rows store SSML markup and production direction rather than
reader-facing prose, and the scanner scores them anyway. Treat the \`audio\` and \`video\` rows in the
format table as unreliable; \`text\` and \`graphic\` are the reader-facing cohorts.

**Scored ${scored.length} pieces** (bodies under 200 chars skipped).

## Headline

**${pct(scored.filter((s) => s.anyTell).length, scored.length)} of pieces carry at least one mechanical tell.**
The plan's pre-registered stop line is 10%.

## By format

${table(group('format'), 'format')}

## By prompt path — does the prompt carry the anti-slop rules?

${table(group('path'), 'prompt path')}

## By spec

${table(group('spec'), 'spec')}

## Which tells fire

| rule | pieces |
|---|---:|
${catCounts.map(([id, n]) => `| ${id} | ${n} |`).join('\n')}

## Frozen sample

${scored.length} ids, newest first. Re-runnable against this list.

\`\`\`
${scored.map((s) => s.id).join('\n')}
\`\`\`
`

  const outReport = 'docs/solutions/code-quality/slop-pilot-2026-08.md'
  mkdirSync(dirname(outReport), { recursive: true })
  writeFileSync(outReport, report)

  // Reading sheet — 20 pieces, stratified across paths, NO scores shown.
  // The sheet is a HUMAN's 45 minutes: restrict it to reader-facing prose. Audio and video rows
  // store SSML markup and production direction ("Neutral news bed throughout"), which the scanner
  // scores as prose — a real defect in this instrument, recorded in the report rather than hidden.
  const prose = scored.filter((s) => s.format === 'text' || s.format === 'graphic')
  const proseGroups: Record<string, any[]> = {}
  for (const s2 of prose) (proseGroups[s2.path] ??= []).push(s2)
  const paths = Object.entries(proseGroups).sort((a, b) => b[1].length - a[1].length)
  const sheet: any[] = []
  let i = 0
  while (sheet.length < 20 && i < 50) {
    for (const [, items] of paths) { const pick = items[i]; if (pick && sheet.length < 20) sheet.push(pick) }
    i++
  }
  const sheetMd = `# ENG-126 pilot — blind reading sheet

**Do not open the report before finishing this.** The scan's number is deliberately withheld: a
number seen first turns a read into confirmation. Mark each piece, then we look at both together.

For each piece tick ONE:

- **M — mechanical**: clunky vocabulary, dash clusters, formatting oddities. The stuff a script catches.
- **S — subtle**: sounds AI-written. Hollow insight, flat rhythm, everything hedged, tidy and empty.
- **V — voiceless**: technically clean, no personality. Reads like nobody in particular wrote it.
- **F — fine**: you would publish this.
- **N — not prose**: this isn't reader-facing writing at all (audio markup, production notes). Marking
  these tells us the scanner is measuring the wrong thing, which is worth knowing.

---

${sheet.map((s, n) => `## ${n + 1}. \`${s.id.slice(0, 8)}\` · ${s.spec} · ${s.created} · ${s.words} words

Your mark: **[ M / S / V / F / N ]**

> ${s.text.slice(0, 1400).replace(/\n+/g, '\n> ')}${s.text.length > 1400 ? '\n>\n> …(truncated)' : ''}

---`).join('\n\n')}

## Tally

| mark | count |
|---|---|
| M — mechanical | |
| S — subtle | |
| V — voiceless | |
| F — fine | |
| N — not prose | |
`
  writeFileSync('/tmp/eng126-reading-sheet.md', sheetMd)

  // Deliberately print no rates.
  console.log(`scored ${scored.length} pieces`)
  console.log(`report      -> ${outReport}   (contains the numbers — do not open before the read)`)
  console.log(`reading sheet -> /tmp/eng126-reading-sheet.md   (${sheet.length} pieces, no scores)`)
}

// Only run the scan when invoked directly; the A/B cross-tab imports `rules` from here.
if (process.argv[1]?.endsWith('slop-pilot.ts')) main().catch((e) => { console.error(e); process.exit(1) })
