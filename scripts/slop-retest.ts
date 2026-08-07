/**
 * ENG-126 — test-retest on the reader, because the labels stopped reproducing.
 *
 * WHY. Five byte-identical drafts were marked S or M in round 1 and F in round 2, about an hour
 * apart. Every conclusion in this exercise rests on those marks, including my own negative result
 * about the rules scanner: a detector cannot correlate with labels that do not correlate with
 * themselves. Before ENG-126 is closed or rebuilt, the instrument gets checked.
 *
 * DESIGN. Ten arms drawn from round 1, reshuffled, with no framing about editing or prior marks.
 * Five of the ten already carry TWO prior marks (rounds 1 and 2) and are the informative ones: a
 * third reading tells us which of the two rounds was the outlier. Spread of prior marks is 5 F,
 * 4 S, 1 M, across all six distinct stories.
 *
 * THE ANCHOR. Round 2's controls were all pieces already marked F, so a careful read that agrees
 * and a uniform rubber-stamp produced identical output — the design could not tell them apart.
 * This sheet plants an 11th item: one real draft rewritten in deliberate maximum-slop style with
 * every fact preserved. Its job is not measurement. If it comes back F, the pass was not a close
 * read and the other ten marks carry no weight. The anchor is verified to score far above its
 * source on the pilot's own rules before the sheet ships; an anchor that is not actually sloppy
 * checks nothing.
 *
 * Truncated arms (2A, 7B, 9B) are excluded — a draft cut mid-sentence reads as a defect that is
 * mine, not the pipeline's.
 *
 *   npx tsx scripts/slop-retest.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { callOpenRouter } from '../src/lib/ai'
import { rules } from './slop-pilot'

const envPath = ['.env.local', '../../../.env.local'].find((p) => { try { readFileSync(p); return true } catch { return false } })
if (!envPath) throw new Error('.env.local not found')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}

const sheet = readFileSync('eng126-ab-sheet.md', 'utf8')
function arm(pair: number, side: string): string {
  const blk = sheet.split(`## Pair ${pair} —`)[1].split('\n---')[0]
  const t = side === 'A' ? blk.split('### A\n')[1].split('### B\n')[0] : blk.split('### B\n')[1]
  if (t.includes('…(truncated)')) throw new Error(`pair ${pair}${side} is truncated — excluded by design`)
  return t.trim()
}

/** round1 = the original mark; round2 = the mark on the SAME text an hour later, where one exists. */
const PICKS = [
  { pair: 1, side: 'A', story: 'Jordan attack',      round1: 'F', round2: null },
  { pair: 1, side: 'B', story: 'Jordan attack',      round1: 'S', round2: 'F' },
  { pair: 2, side: 'B', story: 'BN-PN coalition',    round1: 'F', round2: 'F' },
  { pair: 3, side: 'A', story: 'Takaful UAE',        round1: 'F', round2: 'F' },
  { pair: 3, side: 'B', story: 'Takaful UAE',        round1: 'F', round2: null },
  { pair: 4, side: 'A', story: 'Dubai pets',         round1: 'F', round2: 'F' },
  { pair: 5, side: 'A', story: 'Kerajaan Perpaduan', round1: 'S', round2: 'F' },
  { pair: 5, side: 'B', story: 'Kerajaan Perpaduan', round1: 'S', round2: null },
  { pair: 8, side: 'A', story: 'RM10B cuts',         round1: 'M', round2: 'F' },
  { pair: 9, side: 'A', story: 'RM10B cuts',         round1: 'S', round2: 'F' },
]

const ANCHOR_SRC = { pair: 10, side: 'B', story: 'RM10B cuts' }

const SLOPPIFY = `You are demonstrating bad AI writing for a training exercise. Rewrite the draft in
maximum AI-slop style. Keep EVERY fact, number, name and claim exactly as given — invent nothing and
drop nothing. Change only the writing.

Lay it on: importance puffery ("marks a pivotal moment", "stands as a testament", "underscores the
significance"), the AI vocabulary (delve, crucial, landscape, robust, leverage, navigate, foster,
underscore, showcase, tapestry), forced rule-of-three lists, negative parallelism ("it's not just X,
it's Y"), trailing -ing clauses that pretend to explain ("highlighting the broader implications"),
em dashes as the default rhythm, Title Case Headings, bold sprinkled mid-sentence, vague attribution
("experts argue", "observers note"), and a generic uplifting conclusion.

LENGTH IS A HARD CONSTRAINT: stay within 300-400 words. The draft sits in a sheet of same-length
pieces and must not be identifiable by size — it has to be caught on the writing or not at all.

Return ONLY minified JSON: {"draft": "<the rewritten draft>"}`

const score = (t: string) => {
  const w = t.split(/\s+/).filter(Boolean).length
  const n = rules.reduce((a, r) => a + r.test(t), 0)
  return { words: w, flags: n, per1k: +(n / w * 1000).toFixed(1) }
}

async function main() {
  const src = arm(ANCHOR_SRC.pair, ANCHOR_SRC.side)
  const raw = await callOpenRouter(SLOPPIFY, src, {
    temperature: 0.7, maxTokens: 8192, timeout: 240_000, responseFormat: { type: 'json_object' },
  })
  const body = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  const anchor = String(JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1)).draft ?? '')
  if (!anchor.trim()) throw new Error('anchor came back empty')

  const [sBefore, sAfter] = [score(src), score(anchor)]
  console.log(`anchor source : ${sBefore.per1k}/1k over ${sBefore.words} words`)
  console.log(`anchor        : ${sAfter.per1k}/1k over ${sAfter.words} words`)
  if (sAfter.per1k < sBefore.per1k * 2) {
    throw new Error(`anchor is not meaningfully sloppier than its source (${sBefore.per1k} -> ${sAfter.per1k}). ` +
      `An anchor that is not obviously bad cannot detect an inattentive pass. Re-run.`)
  }
  // The other ten run 282-401 words. An anchor at twice that is spotted by size, not by prose,
  // which is not the thing being tested.
  if (sAfter.words < 260 || sAfter.words > 430) {
    throw new Error(`anchor is ${sAfter.words} words against a 282-401 field — it would be identifiable ` +
      `by length rather than by writing. Re-run.`)
  }
  // Facts must survive, or the anchor is a different piece and its mark means nothing.
  // Strip trailing punctuation: "2025." and "2025" are the same fact.
  // SIGN-AWARE (ENG-250/KTD16): the old `\b\d…` folded `-5%` onto `5%`, so an anchor that flipped
  // a loss into a gain read as "all numbers preserved". The lookbehind keeps a range (`2024-2026`)
  // from reading as a negative, and both minus spellings fold to one.
  const nums = (t: string) => new Set((t.match(/(?<![A-Za-z0-9])[-−]?\d[\d,.]*\s?(?:%|billion|million|bn|m)?\b/gi) ?? [])
    .map((x) => x.trim().toLowerCase().replace(/−/g, '-').replace(/[.,]+$/, '')))
  const lost = Array.from(nums(src)).filter((x) => !nums(anchor).has(x))
  if (lost.length) throw new Error(`anchor dropped facts (${lost.join(' | ')}) — it is a different piece now`)
  console.log(`anchor facts  : all ${nums(src).size} numbers preserved`)

  const items = [
    ...PICKS.map((p) => ({ ...p, text: arm(p.pair, p.side), anchor: false })),
    { ...ANCHOR_SRC, round1: null, round2: null, text: anchor, anchor: true },
  ]

  // Shuffle, then assert it actually moved.
  const order = items.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]]
  }
  if (order.every((v, i) => v === i)) throw new Error('shuffle was the identity permutation — re-run')
  const shown = order.map((i) => items[i])

  const out = `# Newsletter drafts — reading sheet

Eleven drafts from the pipeline. For each one, a single mark:

**M** mechanical · **S** subtle · **V** voiceless · **F** fine

- **M** — obvious AI tells you can point at (banned vocabulary, em dash clusters, formatting slop)
- **S** — no obvious tells, but it reads as AI: hollow insight, flat rhythm, no point of view
- **V** — technically clean and completely lifeless
- **F** — you would publish this

That's the whole task. Take them one at a time.

---

${shown.map((it, i) => `## Draft ${i + 1}

**Mark: [ M / S / V / F ]**

${it.text}

---`).join('\n\n')}

## Tally

| draft | mark |
|---|---|
${shown.map((_, i) => `| ${i + 1} | |`).join('\n')}
`
  writeFileSync('eng126-retest-sheet.md', out)
  writeFileSync('/tmp/eng126-retest-key.json', JSON.stringify(
    shown.map((it, i) => ({
      draft: i + 1, source: it.anchor ? `ANCHOR (sloppified from pair ${it.pair}${it.side})` : `pair ${it.pair}${it.side}`,
      story: it.story, round1: it.round1, round2: it.round2, isAnchor: it.anchor,
    })), null, 2))

  console.log(`\nprior-mark spread in the ten: ` +
    ['F', 'S', 'M'].map((m) => `${m}=${PICKS.filter((p) => p.round1 === m).length}`).join(' ') +
    `   (5 of them also carry a round-2 mark)`)
  console.log('sheet -> eng126-retest-sheet.md   (blind, unframed)')
  console.log('key   -> /tmp/eng126-retest-key.json   (sealed)')
}

main().catch((e) => { console.error(e); process.exit(1) })
