/**
 * ENG-126 — does running the two published editing skills over our output actually fix it?
 *
 * This is U3's core mechanic, tested before it is built. The rewriter here is not a prompt I wrote:
 * it is blader/humanizer/SKILL.md and petergyang/no-ai-slop (SKILL.md + eval.md) passed verbatim as
 * the system prompt, fetched from source, so the test is of the published skills and not of my
 * paraphrase of them.
 *
 * SAMPLE. 8 drafts from the A/B, deduped by story so one re-run story cannot dominate:
 *   5 the reader rejected (2 mechanical, 3 subtle — one of which scored ZERO on the rules scanner)
 *   3 the reader approved, as controls. A rewriter that degrades good writing fails even if it
 *     repairs bad writing, and nothing in the plan currently checks that.
 * Arms truncated in the reading sheet (2A, 7B, 9B) are excluded — a draft cut mid-sentence would be
 * edited as if the ending were the author's.
 *
 * THE CHECK THAT OUTRANKS THE READING. Our output passes a claim-check gate (ENG-171) over sources
 * verified at publish (ENG-90). A rewrite that drops "RM3.06 billion" or invents a figure breaks
 * both, and it would read as an improvement while doing it. So every number and named entity is
 * diffed before/after. INVENTED facts are the disqualifying category; dropped facts are a format
 * question. This runs whether or not the prose reads better.
 *
 * Length is measured too: Newsletter's spec targets 300-500 words, and an editor told to cut hard
 * can pass the reading and fail the format.
 *
 * BLIND. Per item a coin flip orders original/edited; the key is sealed to a separate file.
 *
 *   npx tsx scripts/slop-humanize-test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { callOpenRouter } from '../src/lib/ai'
import { factDiff } from '@/lib/content/fact-diff'

const envPath = ['.env.local', '../../../.env.local'].find((p) => { try { readFileSync(p); return true } catch { return false } })
if (!envPath) throw new Error('.env.local not found')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}

const HUMANIZER = readFileSync('/Users/andreteow/.claude/skills/humanizer/SKILL.md', 'utf8')
const NOSLOP = readFileSync('/tmp/eng126-skills/no-ai-slop.md', 'utf8')
const NOSLOP_EVAL = readFileSync('/tmp/eng126-skills/no-ai-slop-eval.md', 'utf8')

/** pair, arm, the reader's mark, and the story — chosen in the header comment, not derived here. */
const PICKS = [
  { pair: 1,  arm: 'B', mark: 'S', story: 'Jordan base attack' },
  { pair: 5,  arm: 'A', mark: 'S', story: 'Kerajaan Perpaduan' },
  { pair: 9,  arm: 'A', mark: 'S', story: 'RM10B cuts (scanner scored 0)' },
  { pair: 7,  arm: 'A', mark: 'M', story: 'RM10B cuts' },
  { pair: 8,  arm: 'A', mark: 'M', story: 'RM10B cuts' },
  { pair: 3,  arm: 'A', mark: 'F', story: 'Takaful UAE (CONTROL)' },
  { pair: 4,  arm: 'A', mark: 'F', story: 'Dubai pets (CONTROL)' },
  { pair: 2,  arm: 'B', mark: 'F', story: 'BN-PN coalition (CONTROL)' },
]

const sheet = readFileSync('eng126-ab-sheet.md', 'utf8')
function armText(pair: number, arm: string): string {
  const blk = sheet.split(`## Pair ${pair} —`)[1].split('\n---')[0]
  const t = arm === 'A' ? blk.split('### A\n')[1].split('### B\n')[0] : blk.split('### B\n')[1]
  if (t.includes('…(truncated)')) throw new Error(`pair ${pair}${arm} is truncated — excluded by design`)
  return t.trim()
}

const SYSTEM = [
  HUMANIZER, '\n\n---\n\n', NOSLOP, '\n\n---\n\n# eval.md (referenced by the workflow above)\n\n', NOSLOP_EVAL,
  '\n\n---\n\nApply the two skills above to the draft the user provides. Return ONLY minified JSON: ',
  '{"edited": "<the full edited draft>", "changed": "<the What changed section>"}. No prose outside the JSON.',
].join('')

// ── fidelity ──────────────────────────────────────────────────────────────────
// The diff now comes from `src/lib/content/fact-diff.ts` (ENG-227 U1/R14). The inline copy that
// used to live here is DELETED, not wrapped: it cost two false positives that took real time to
// disprove — a position-dependent entity matcher that reported `PRU15` as invented when it appeared
// once in each text, and `2025.` reading as a dropped `2025` — and both were still live here. The
// helper fixes both and, unlike `scripts/**`, sits inside the vitest include set.
//
// FIELD MAPPING — the direction of each diff, written out because a swapped mapping type-checks
// perfectly and would silently report inventions as drops:
//
//   report.droppedNumbers   → numsDropped    (in the ORIGINAL, gone from the edit)
//   report.inventedNumbers  → numsInvented   (in the EDIT, absent from the original — disqualifying)
//   report.droppedEntities  → entDropped     (in the ORIGINAL, gone from the edit)
//   report.addedEntities    → entInvented    (in the EDIT, absent from the original)
//   report.wordsBefore      → wordsOrig
//   report.wordsAfter       → wordsEdit
//   report.wordDeltaPct     → pct            (already rounded; the local expression is gone)
//
// `factDiff(original, edited)` — before is the original, after is the edit. Reversing the arguments
// swaps every row above at once.

async function main() {
  console.log(`system prompt: ${SYSTEM.length} chars (humanizer ${HUMANIZER.length} + no-ai-slop ${NOSLOP.length} + eval ${NOSLOP_EVAL.length})\n`)

  const out: any[] = []
  for (const [i, p] of PICKS.entries()) {
    const original = armText(p.pair, p.arm)
    const raw = await callOpenRouter(SYSTEM, original, {
      temperature: 0.7, maxTokens: 8192, timeout: 240_000,
      responseFormat: { type: 'json_object' },
    })
    // A fenced response with a trailing newline defeats a /```$/ strip, and the old catch-arm then
    // put the RAW JSON into the draft — visible in the blind sheet as the changelog it leaked.
    // Parse from the brace span, and refuse anything that still looks like the envelope.
    const body = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
    const span = body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1)
    let edited = '', changed = ''
    try {
      const j = JSON.parse(span)
      edited = String(j.edited ?? ''); changed = String(j.changed ?? '')
    } catch (e) {
      throw new Error(`item ${i + 1}: could not parse the edit envelope (${(e as Error).message}). ` +
        `Refusing to put a raw response into a blind reading sheet.`)
    }
    if (!edited.trim()) throw new Error(`item ${i + 1}: empty edit — refusing to score an empty rewrite`)
    if (/"changed"\s*:|^\s*\{/.test(edited)) throw new Error(`item ${i + 1}: envelope leaked into the draft`)

    const fidelity = factDiff(original, edited)
    const flip = Math.random() < 0.5

    out.push({
      n: i + 1, ...p, original, edited, changed,
      wordsOrig: fidelity.wordsBefore, wordsEdit: fidelity.wordsAfter, pct: fidelity.wordDeltaPct,
      numsDropped: fidelity.droppedNumbers, numsInvented: fidelity.inventedNumbers,
      entDropped: fidelity.droppedEntities, entInvented: fidelity.addedEntities,
      A: flip ? original : edited, B: flip ? edited : original,
      keyA: flip ? 'ORIGINAL' : 'EDITED', keyB: flip ? 'EDITED' : 'ORIGINAL',
    })
    console.log(`  ${i + 1}/${PICKS.length}  ${p.story}`)
  }

  // ── fidelity report: printed to the console, NOT to the blind sheet ──────────
  console.log('\n' + '═'.repeat(94))
  console.log('FIDELITY — invented facts disqualify; dropped facts are a format question')
  console.log('═'.repeat(94))
  console.log(' #  mark  words          numbers                    entities')
  for (const r of out) {
    const pct = r.pct
    console.log(
      `${String(r.n).padStart(2)}  ${r.mark}     ${String(r.wordsOrig).padStart(3)}→${String(r.wordsEdit).padEnd(3)} ${String(pct > 0 ? '+' + pct : pct).padStart(4)}%   ` +
      `-${r.numsDropped.length} +${r.numsInvented.length}`.padEnd(27) + `-${r.entDropped.length} +${r.entInvented.length}`,
    )
    if (r.numsInvented.length) console.log(`      !! INVENTED NUMBERS: ${r.numsInvented.join(' | ')}`)
    if (r.entInvented.length) console.log(`      !! INVENTED ENTITIES: ${r.entInvented.join(', ')}`)
    if (r.numsDropped.length) console.log(`      dropped numbers: ${r.numsDropped.join(' | ')}`)
  }
  const anyInvented = out.filter((r) => r.numsInvented.length || r.entInvented.length)
  console.log(`\nitems with invented facts: ${anyInvented.length}/${out.length}` +
    (anyInvented.length ? `  → pairs ${anyInvented.map((r) => r.n).join(', ')}` : ''))
  const spec = out.filter((r) => r.wordsEdit < 300 || r.wordsEdit > 500)
  console.log(`items outside the Newsletter 300-500 word spec after editing: ${spec.length}/${out.length}` +
    (spec.length ? `  → ${spec.map((r) => `#${r.n}=${r.wordsEdit}w`).join(', ')}` : ''))

  const sheetOut = `# ENG-126 — humanizer skills applied to our output, blind reading sheet

Eight of our newsletter drafts. Each shown twice: once as the pipeline produced it, once after
running it through the two published editing skills (blader/humanizer + petergyang/no-ai-slop,
verbatim). A coin flip decided the order per item. The key is sealed elsewhere.

Three of these eight are pieces you already marked **F** last round. They are controls: if the
editor damages writing that was already fine, that matters as much as whether it repairs the rest.
I have not told you which three.

For each item:

1. **Which is better?** A, B, or "same".
2. **Mark each** — **M** mechanical · **S** subtle · **V** voiceless · **F** fine.

---

${out.map((r) => `## Item ${r.n}

**Better: [ A / B / same ]**   ·   **A: [ M/S/V/F ]**   ·   **B: [ M/S/V/F ]**

### A

${r.A}

### B

${r.B}

---`).join('\n\n')}
`
  writeFileSync('eng126-humanize-sheet.md', sheetOut)
  writeFileSync('/tmp/eng126-humanize-key.json', JSON.stringify(
    out.map((r) => ({ n: r.n, A: r.keyA, B: r.keyB, priorMark: r.mark, story: r.story, changed: r.changed })), null, 2))
  console.log('\nsheet -> eng126-humanize-sheet.md   (blind)')
  console.log('key   -> /tmp/eng126-humanize-key.json   (sealed)')
}

main().catch((e) => { console.error(e); process.exit(1) })
