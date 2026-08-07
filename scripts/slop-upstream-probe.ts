/**
 * ENG-126 — is the flatness inherited from the storyboard, or added by the writer?
 *
 * The A/B's two arms share a storyboard and a lens and differ only in the writer's system prompt.
 * Both arms landed on the same verdict in 8 of 10 pairs (chance says ~6). That points upstream but
 * does not name the cause. This reads the actual inputs.
 *
 * THE PREDICTION. If the writer is starving, the storyboards behind the both-fine pairs carry
 * specific material (named people, numbers, quotes) and the both-bad ones carry abstractions. If
 * the writer is the problem, the two groups' storyboards look alike.
 *
 * Specificity is counted, not judged: proper nouns, numerals, quoted spans, and named entities per
 * 100 words. Crude, but it is the same count on both groups and it cannot be talked into a result.
 * The storyboard text is also printed so the counts can be checked against a read.
 *
 * The run set is re-derived by the SAME query the A/B used, then verified against the sheet's
 * titles — if a new Newsletter run has landed since, the titles will not match and this stops
 * rather than silently probing different runs.
 *
 * Read-only. No model calls.
 *
 *   npx tsx scripts/slop-upstream-probe.ts
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'

const envPath = ['.env.local', '../../../.env.local'].find((p) => { try { readFileSync(p); return true } catch { return false } })
if (!envPath) throw new Error('.env.local not found')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

const MARK: Record<number, [string, string]> = {
  1: ['F', 'S'], 2: ['S', 'F'], 3: ['F', 'F'], 4: ['F', 'F'], 5: ['S', 'S'],
  6: ['S', 'S'], 7: ['M', 'S'], 8: ['M', 'M'], 9: ['S', 'V'], 10: ['S', 'S'],
}
const verdict = (n: number) => {
  const [a, b] = MARK[n]
  return a === 'F' && b === 'F' ? 'FINE' : a !== 'F' && b !== 'F' ? 'BAD ' : 'MIXED'
}

/** Flatten a storyboard blob to the prose the writer actually sees. */
function textOf(v: unknown, depth = 0): string {
  if (depth > 6) return ''
  if (typeof v === 'string') return v + ' '
  if (Array.isArray(v)) return v.map((x) => textOf(x, depth + 1)).join('')
  if (v && typeof v === 'object') return Object.values(v).map((x) => textOf(x, depth + 1)).join('')
  return ''
}

const STOP = new Set(['The', 'A', 'An', 'This', 'That', 'These', 'Those', 'It', 'In', 'On', 'At',
  'For', 'And', 'But', 'Or', 'If', 'When', 'While', 'With', 'From', 'By', 'To', 'As', 'We', 'You',
  'They', 'He', 'She', 'His', 'Her', 'Their', 'Our', 'Its', 'What', 'Why', 'How', 'Not', 'No', 'So'])

function specificity(t: string) {
  const words = t.split(/\s+/).filter(Boolean)
  // A capitalised word that is not sentence-initial and not a common function word.
  const proper = (t.match(/(?<=[a-z,;:]\s)[A-Z][a-zA-Z]{2,}/g) ?? []).filter((w) => !STOP.has(w))
  // Sign-aware (ENG-250/KTD16): `\b\d…` folded `-5%` onto `5%`; the lookbehind keeps a range's
  // second half unsigned. This metric only counts figures, but a probe that cannot see the sign
  // undercounts nothing and MIScounts a signed figure as its own opposite.
  const numbers = t.match(/(?<![A-Za-z0-9])[-−]?\d[\d,.]*%?\b/g) ?? []
  const quotes = t.match(/"[^"]{15,}"|"[^"]{15,}"/g) ?? []
  const per100 = (n: number) => words.length ? +(n / words.length * 100).toFixed(1) : 0
  return {
    words: words.length,
    proper: proper.length, numbers: numbers.length, quotes: quotes.length,
    density: per100(proper.length + numbers.length + quotes.length),
    sample: Array.from(new Set(proper)).slice(0, 8),
  }
}

async function main() {
  const specId = (await sb.from('format_specs').select('id').eq('spec_name', 'Newsletter').single()).data!.id
  const { data: runs } = await sb.from('runs')
    .select('id, lens_version_id, lens_versions(json_payload), news(title)')
    .eq('format_spec_id', specId).not('lens_version_id', 'is', null)
    .order('created_at', { ascending: false }).limit(40)

  const sheet = readFileSync('eng126-ab-sheet.md', 'utf8')
  const sheetTitles = Array.from(sheet.matchAll(/^## Pair (\d+) — (.*)$/gm)).map((m) => m[2].trim())

  const picked: any[] = []
  for (const run of (runs ?? []) as any[]) {
    if (picked.length >= 10) break
    const { data: art } = await sb.from('artifacts').select('content').eq('run_id', run.id)
      .eq('artifact_type', 'storyboard').order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (!art?.content) continue
    const lv = Array.isArray(run.lens_versions) ? run.lens_versions[0] : run.lens_versions
    if (!lv?.json_payload) continue
    picked.push({ run, storyboard: art.content, lens: lv.json_payload })
  }

  // Provenance check: same runs the A/B used, or stop.
  const gotTitles = picked.map((p) => (Array.isArray(p.run.news) ? p.run.news[0] : p.run.news)?.title ?? '(untitled)')
  const mismatch = gotTitles.map((t, i) => (t === sheetTitles[i] ? null : `${i + 1}: sheet="${sheetTitles[i]}" now="${t}"`)).filter(Boolean)
  if (mismatch.length) {
    console.error('run set has drifted since the A/B; not probing different runs:\n  ' + mismatch.join('\n  '))
    process.exit(1)
  }
  console.log(`provenance ok — same 10 runs as the A/B sheet\n`)

  // How many distinct lenses? If one, the lens cannot explain within-set variation.
  const lensIds = new Set(picked.map((p) => p.run.lens_version_id))
  console.log(`distinct lens versions across the 10 pairs: ${lensIds.size}\n`)

  console.log('pair  verdict  sb words  proper  nums  quotes  spec/100w   entities seen')
  console.log('─'.repeat(100))
  const groups: Record<string, number[]> = { FINE: [], 'BAD ': [], MIXED: [] }
  for (const [i, p] of picked.entries()) {
    const n = i + 1
    const s = specificity(textOf(p.storyboard))
    groups[verdict(n)].push(s.density)
    console.log(
      `${String(n).padStart(4)}  ${verdict(n)}     ${String(s.words).padStart(5)}   ${String(s.proper).padStart(5)} ` +
      `${String(s.numbers).padStart(5)} ${String(s.quotes).padStart(6)}  ${String(s.density).padStart(8)}   ${s.sample.join(', ')}`,
    )
  }

  console.log('\nstoryboard specificity by the pair\'s human verdict (items per 100 words)')
  for (const g of ['FINE', 'BAD ', 'MIXED']) {
    const v = groups[g]
    if (!v.length) { console.log(`  ${g}: (none)`); continue }
    console.log(`  ${g} (n=${v.length}): mean ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1)}   values ${v.join(', ')}`)
  }

  // Print the storyboards so the counts can be checked against a read.
  console.log('\n' + '═'.repeat(100))
  for (const n of [3, 4, 5, 9]) {
    const p = picked[n - 1]
    console.log(`\n── pair ${n} (${verdict(n)}) — ${gotTitles[n - 1]}\n`)
    console.log(textOf(p.storyboard).replace(/\s+/g, ' ').slice(0, 1600))
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
