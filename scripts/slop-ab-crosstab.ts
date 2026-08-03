/**
 * ENG-126 — does the rules scanner agree with the human?
 *
 * The A/B gave us 20 pieces with a hand mark each (M/S/V/F). That is the first dataset in this
 * whole exercise where the same text has both a machine score and a human verdict. U7 and KTD1
 * propose a rules scanner as the epic's baseline instrument, which only works if the scanner's
 * flags track what the reader actually rejects. That has never been checked. It is checkable now
 * for free: the scanner makes no model calls.
 *
 * Reads the sheet, re-derives the arms from the key, scores each with the pilot's own rules, and
 * cross-tabs flag-count against the human mark. No new judgement is invented here.
 *
 * CAVEAT recorded in the output: the sheet truncates arms at 2600 chars and 3 of 20 hit that cap,
 * so those three are scored on a prefix. Rates are per-1000-words, which absorbs most of it.
 *
 *   npx tsx scripts/slop-ab-crosstab.ts
 */
import { readFileSync } from 'node:fs'
import { rules } from './slop-pilot'

const MARKS: Record<number, { A: string; B: string; better: string }> = {
  1: { better: 'A', A: 'F', B: 'S' }, 2: { better: 'B', A: 'S', B: 'F' },
  3: { better: 'B', A: 'F', B: 'F' }, 4: { better: 'B', A: 'F', B: 'F' },
  5: { better: 'A', A: 'S', B: 'S' }, 6: { better: 'A', A: 'S', B: 'S' },
  7: { better: 'B', A: 'M', B: 'S' }, 8: { better: 'A', A: 'M', B: 'M' },
  9: { better: 'A', A: 'S', B: 'V' }, 10: { better: 'A', A: 'S', B: 'S' },
}

const key: Array<{ n: number; A: string; B: string }> = JSON.parse(readFileSync('/tmp/eng126-ab-key.json', 'utf8'))
const sheet = readFileSync('eng126-ab-sheet.md', 'utf8')

/** Pull each arm's body out of the sheet by its own headings, not by offset. */
function arms(n: number): { A: string; B: string } {
  const block = sheet.split(`## Pair ${n} —`)[1]?.split('\n---')[0] ?? ''
  const a = block.split('### A\n')[1]?.split('### B\n')[0] ?? ''
  const b = block.split('### B\n')[1] ?? ''
  return { A: a.trim(), B: b.trim() }
}

type Row = { n: number; arm: string; label: string; mark: string; words: number; flags: number; per1k: number; hits: string[] }
const rowsOut: Row[] = []

for (const k of key) {
  const body = arms(k.n)
  for (const arm of ['A', 'B'] as const) {
    const text = body[arm]
    const words = text.split(/\s+/).filter(Boolean).length
    const hits: string[] = []
    let flags = 0
    for (const r of rules) {
      const c = r.test(text)
      if (c > 0) { flags += c; hits.push(`${r.id}×${c}`) }
    }
    rowsOut.push({
      n: k.n, arm, label: (k as any)[arm], mark: (MARKS[k.n] as any)[arm],
      words, flags, per1k: words ? +(flags / words * 1000).toFixed(1) : 0, hits,
    })
  }
}

console.log('n  arm  prompt  human  words  flags  /1k   rules fired')
console.log('─'.repeat(96))
for (const r of rowsOut.sort((a, b) => a.n - b.n || a.arm.localeCompare(b.arm))) {
  console.log(
    `${String(r.n).padStart(2)}  ${r.arm}    ${r.label.padEnd(6)}  ${r.mark}      ` +
    `${String(r.words).padStart(4)}   ${String(r.flags).padStart(4)}  ${String(r.per1k).padStart(5)}  ${r.hits.join(' ') || '(none)'}`,
  )
}

// The question: does a higher machine score mean a worse human mark?
const byMark: Record<string, number[]> = { F: [], M: [], S: [], V: [] }
for (const r of rowsOut) byMark[r.mark].push(r.per1k)
console.log('\nmachine score by human mark (flags per 1000 words)')
for (const m of ['F', 'M', 'S', 'V']) {
  const v = byMark[m]
  if (!v.length) { console.log(`  ${m}: (none)`); continue }
  const mean = v.reduce((a, b) => a + b, 0) / v.length
  console.log(`  ${m} (n=${v.length}): mean ${mean.toFixed(1)}   range ${Math.min(...v)}–${Math.max(...v)}`)
}

// The decision-relevant framing: publishable (F) vs not (M/S/V).
const fine = rowsOut.filter((r) => r.mark === 'F').map((r) => r.per1k)
const bad = rowsOut.filter((r) => r.mark !== 'F').map((r) => r.per1k)
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
console.log(`\nPUBLISHABLE (F, n=${fine.length}): mean ${mean(fine).toFixed(1)}/1k`)
console.log(`NOT        (n=${bad.length}): mean ${mean(bad).toFixed(1)}/1k`)

// Could a threshold separate them at all? Try every cut point and report the best achievable.
const all = Array.from(new Set(rowsOut.map((r) => r.per1k))).sort((a, b) => a - b)
let best = { cut: 0, correct: 0 }
for (const cut of all) {
  const correct = rowsOut.filter((r) => (r.per1k >= cut) === (r.mark !== 'F')).length
  if (correct > best.correct) best = { cut, correct }
}
console.log(`\nBEST POSSIBLE threshold on this data: flag at >=${best.cut}/1k -> ${best.correct}/20 correct ` +
  `(chance = ${Math.max(fine.length, bad.length)}/20 by always guessing the majority)`)

const trunc = rowsOut.filter((r) => sheet.includes('…(truncated)') && r.words > 400).length
console.log(`\ncaveat: 3 of 20 arms were truncated at 2600 chars in the sheet; rates are per-1000-words to absorb it.`)
