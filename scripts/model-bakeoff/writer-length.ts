/**
 * ENG-571 — did the writer hit the length it was actually TOLD?
 *
 *   npx tsx scripts/model-bakeoff/writer-length.ts
 *
 * ⚠ WHY `inBand` IS THE WRONG QUESTION. The writer job scores each draft against the client's
 * confirmed word band (`lens_versions.writer_article_min/max_words`). But `buildLengthLine` sends
 * the OPERATOR's per-run target instead whenever there is one, and on this corpus there almost
 * always is: **19 of 20 items**. One item's band is 500-700 while the sentence the writer actually
 * received reads "Target length: about 2500 words." Scoring that draft against 500-700 measures the
 * model against an instruction nobody gave it.
 *
 * That override is ENG-548's finding — a per-run operator target silently defeating the client's
 * confirmed band — and it is a live production issue, not something to re-litigate here. For a
 * MODEL comparison the only fair question is whether the model followed the brief it was handed.
 *
 * So: hit = within ±20% of the operator target when one exists, else inside the client's band.
 * ±20% because the instruction itself says "about".
 */
import { outPath, readJson } from './lib'
import type { ResultsFile } from './registry'

const TOLERANCE = 0.2

interface Row { n: number; hit: number; short: number; long: number; words: number[] }

function main(): void {
  const results = readJson<ResultsFile>(outPath('writer-article.json'))
  const itemsById = new Map(results.items.map((i) => [i.id, i]))
  const byVariant = new Map<string, Row>()

  for (const r of results.records) {
    if (!r.ok) continue
    const words = r.scores.words
    if (typeof words !== 'number') continue
    const meta = itemsById.get(r.itemId)?.meta as { targetWords?: number | null; band?: { min: number | null; max: number | null } | null } | undefined
    if (!meta) continue
    let lo: number | null = null
    let hi: number | null = null
    if (typeof meta.targetWords === 'number' && meta.targetWords > 0) {
      lo = meta.targetWords * (1 - TOLERANCE)
      hi = meta.targetWords * (1 + TOLERANCE)
    } else if (meta.band) {
      lo = meta.band.min
      hi = meta.band.max
    }
    if (lo === null && hi === null) continue
    const row = byVariant.get(r.variant) ?? { n: 0, hit: 0, short: 0, long: 0, words: [] }
    row.n += 1
    row.words.push(words)
    if (lo !== null && words < lo) row.short += 1
    else if (hi !== null && words > hi) row.long += 1
    else row.hit += 1
    byVariant.set(r.variant, row)
  }

  const pct = (a: number, b: number) => (b === 0 ? '—' : `${Math.round((100 * a) / b)}%`)
  console.log('Did the draft hit the length the writer was actually told? (±20% of the operator target,')
  console.log('or inside the client band when there is no target.)\n')
  console.log(`${'variant'.padEnd(46)} ${'n'.padStart(3)} ${'on length'.padStart(10)} ${'too short'.padStart(10)} ${'too long'.padStart(9)}`)
  for (const [variant, row] of [...byVariant].sort((a, b) => b[1].hit / b[1].n - a[1].hit / a[1].n)) {
    console.log(
      `${variant.padEnd(46)} ${String(row.n).padStart(3)} ${pct(row.hit, row.n).padStart(10)} `
      + `${pct(row.short, row.n).padStart(10)} ${pct(row.long, row.n).padStart(9)}`,
    )
  }
}

main()
