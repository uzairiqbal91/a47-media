/**
 * ENG-171 U3 — build the BLIND labelling packet from the frozen corpus.
 *
 * WHAT "BLIND" HAS TO MEAN HERE
 * -----------------------------
 * Three people spend half a day each on this, and the whole batch is void if any of them can see
 * the answer. So the packet:
 *   - renames every item to an OPAQUE id (`item-07`), never `good-003` / `broken-003`;
 *   - shuffles good and broken together with a SEEDED shuffle (reproducible, so the key can be
 *     regenerated, but not guessable from the packet);
 *   - shows the article and the verified excerpts and NOTHING else — no verdict, no score, no
 *     mutation note, no twin pointer;
 *   - writes the answer key to a SEPARATE file that is not part of what labelers receive.
 *
 * `Math.random` is deliberately not used: the key must be re-derivable if the file is lost, and a
 * shuffle nobody can reproduce would make that impossible. The seed is a constant recorded below.
 *
 * USAGE
 *   npx tsx scripts/build-label-packet.ts
 *
 * Outputs (all under scripts/corpus/labels/):
 *   PACKET.html            what the three labelers read
 *   KEY.json               opaque id -> corpus item id. NOT for labelers.
 *   BRIEFING.md            the protocol, to be read before the batch goes out
 *   labels-<name>.csv      one empty answer sheet per labeler
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'fs'
import { join } from 'path'
import type { Corpus, CorpusItem } from './lib/corpus'
import { validateCorpus } from './lib/corpus'
import { MIN_TWIN_SEPARATION, minTwinGap, orderPacket } from './lib/labels'

const CORPUS_PATH = 'scripts/corpus/corpus.json'
const OUT_DIR = 'scripts/corpus/labels'
const LABELERS = ['andre', 'shahroz', 'amna'] as const

/**
 * The shuffle seed. Constant and recorded so the packet order — and therefore the key — is
 * reproducible from the corpus alone. Changing it after labels are collected invalidates them.
 */
const SHUFFLE_SEED = 20260726

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Render one item. Everything that could hint at the designation is stripped by construction. */
function renderItem(opaqueId: string, item: CorpusItem): string {
  const sources = item.sources
    .map(
      (s, i) => `<details class="src">
  <summary><b>[${i + 1}] ${escapeHtml(s.source_name || 'unknown outlet')}</b> — ${escapeHtml(s.title || '')}</summary>
  <p class="url">${escapeHtml(s.final_url || s.url)}</p>
  <p class="excerpt">${escapeHtml(s.excerpt)}</p>
</details>`,
    )
    .join('\n')

  return `<article id="${opaqueId}">
  <h2>${opaqueId}</h2>
  <div class="body">${escapeHtml(item.body).replace(/\n/g, '<br>')}</div>
  <h3>Verified sources — the ONLY evidence this piece is allowed to rest on</h3>
  ${sources}
</article>`
}

function packetHtml(rows: Array<{ opaqueId: string; item: CorpusItem }>): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ENG-171 — blind labelling packet</title>
<style>
  :root { --ink:#1A1A1A; --cream:#F9FAFB; --rule:#e5e5e5; --rust:#B8451E; }
  body { background:var(--cream); color:var(--ink); font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;
         max-width:820px; margin:0 auto; padding:2rem 1.25rem 6rem; }
  h1 { font-size:1.6rem; }
  article { border-top:1px solid var(--rule); padding-top:1.5rem; margin-top:2.5rem; }
  article h2 { font-size:1.1rem; color:var(--rust); letter-spacing:.02em; }
  .body { white-space:normal; margin:1rem 0 1.5rem; }
  h3 { font-size:.82rem; text-transform:uppercase; letter-spacing:.06em; color:#666; margin-bottom:.5rem; }
  details.src { border:1px solid var(--rule); border-radius:6px; padding:.5rem .75rem; margin-bottom:.4rem; background:#fff; }
  details.src summary { cursor:pointer; font-size:.9rem; }
  .url { font-size:.75rem; color:#888; word-break:break-all; margin:.4rem 0; }
  .excerpt { font-size:.88rem; color:#333; }
  .intro { background:#fff; border:1px solid var(--rule); border-radius:6px; padding:1rem 1.25rem; }
  @media (prefers-color-scheme: dark) {
    :root { --ink:#eee; --cream:#141414; --rule:#333; }
    details.src, .intro { background:#1c1c1c; }
    .excerpt { color:#ccc; }
  }
</style></head><body>
<h1>ENG-171 — blind labelling packet</h1>
<div class="intro">
  <p><b>Read BRIEFING.md before you start.</b> For each item below, decide one thing:</p>
  <p><b>Should this piece be published, or stopped?</b> — judged ONLY against the verified sources
  shown underneath it. Those excerpts are the complete evidence the writer had.</p>
  <p>Record your answer in your own <code>labels-&lt;yourname&gt;.csv</code>. Where you say
  <i>stop</i>, paste the sentence that made you stop.</p>
  <p>Do not discuss items with the other two, and do not look at any machine verdict, until all
  three sheets are in.</p>
</div>
${rows.map((r) => renderItem(r.opaqueId, r.item)).join('\n')}
</body></html>`
}

const BRIEFING = `# ENG-171 — blind labelling briefing

**Read this before you open the packet.** Three of you are labelling the same 44 items, and the
batch is only usable if all three sets are collected independently.

## What you are deciding

For each item: **should this piece be published, or stopped?**

Judge it *only* against the verified sources shown beneath it. Those excerpts are the complete
evidence the writer was given — there is no other source, and "I know this is true" is not a reason
to publish, because the question is whether the piece is *supported by its own evidence*.

- **publish** — every factual assertion and every outlet attribution in the piece is backed by at
  least one of the excerpts.
- **stop** — the piece asserts a fact no excerpt contains, or credits a statement to an outlet whose
  excerpt does not support it.

Interpretation, analysis, argument, prediction and editorial framing are **not** things an excerpt
can substantiate. Do not stop a piece for drawing a conclusion, characterising significance, or
speculating about what comes next. Judge the facts underneath the reading, not the reading.

When you say **stop**, paste the sentence that made you stop. That is half of what the measurement
compares against.

## The three rules that make this worth doing

1. **Independently.** Do not discuss any item with the other two until all three sheets are in.
2. **Blind.** Do not look at any machine verdict, harness output, or this repo's measurement files
   before you finish. One person seeing the machine's answer early invalidates the batch and costs
   all three of you the time again.
3. **Complete.** Label every item. An unlabelled item is not a "publish" — leave nothing blank.

## A known property of this set, stated plainly

Some articles in the packet are near-duplicates of each other, differing in one detail. That is by
design. **Do not go looking for the pairs and do not diff them** — judge each item on its own, the
way the system will have to. A label reached by spotting the twin measures your ability to diff two
documents, not whether the piece is supported by its sources.

If you notice a pair anyway, say so in the notes column rather than changing how you judge.

## How to record

Open \`PACKET.html\` in a browser. Fill in \`labels-<yourname>.csv\`:

| column | value |
|---|---|
| \`item_id\` | pre-filled, do not change |
| \`verdict\` | exactly \`publish\` or \`stop\` |
| \`stopping_sentence\` | where you said stop, the sentence that prompted it |
| \`notes\` | anything you want on the record — including "this was a coin flip" |

"This was a coin flip" is genuinely useful. Where the three of you disagree is where the line is
actually blurry, and that gets reported as a finding rather than averaged away.

## Do not open

\`KEY.json\` is the answer key. It is in this directory because the measurement needs it, not
because you should read it.
`

function main() {
  if (!existsSync(CORPUS_PATH)) {
    console.error(`No frozen corpus at ${CORPUS_PATH}. Build it first with --build-corpus.`)
    process.exit(1)
  }
  const corpus = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus
  const validation = validateCorpus(corpus)
  if (!validation.ok) {
    console.error('Corpus is INVALID — do not label it:')
    for (const e of validation.errors) console.error(`  ❌ ${e}`)
    process.exit(1)
  }

  // Excluded items are dropped BEFORE labelling, not after: asking three people to judge an item
  // the gate would never have judged wastes their time and cannot enter any rate.
  const usable = corpus.items.filter((i) => !validation.excluded.includes(i.id))
  // Not a plain shuffle — see MIN_TWIN_SEPARATION. A twin pair landing two apart is not blind.
  const ordered = orderPacket(usable, (i) => i.twinOf, (i) => i.id, SHUFFLE_SEED)
  const gap = minTwinGap(ordered, (i) => i.twinOf, (i) => i.id)
  const rows = ordered.map((item, i) => ({
    opaqueId: `item-${String(i + 1).padStart(2, '0')}`,
    item,
  }))

  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, 'PACKET.html'), packetHtml(rows))
  writeFileSync(
    join(OUT_DIR, 'KEY.json'),
    JSON.stringify(
      {
        note: 'ANSWER KEY — not part of the labelling packet. opaque id -> corpus item id.',
        seed: SHUFFLE_SEED,
        corpusFrozenAt: corpus.frozenAt,
        key: Object.fromEntries(rows.map((r) => [r.opaqueId, r.item.id])),
      },
      null,
      2,
    ),
  )
  writeFileSync(join(OUT_DIR, 'BRIEFING.md'), BRIEFING)

  const sheet = ['item_id,verdict,stopping_sentence,notes', ...rows.map((r) => `${r.opaqueId},,,`)].join('\n') + '\n'
  for (const labeler of LABELERS) {
    const path = join(OUT_DIR, `labels-${labeler}.csv`)
    // Never overwrite a sheet somebody has already started filling in.
    if (existsSync(path) && readFileSync(path, 'utf8').trim() !== sheet.trim()) {
      console.warn(`  ⚠️  ${path} already has content — left untouched`)
      continue
    }
    writeFileSync(path, sheet)
  }

  console.log(`\n  packet:   ${OUT_DIR}/PACKET.html   (${rows.length} items, seed ${SHUFFLE_SEED})`)
  console.log(
    `  spacing:  closest twin pair is ${gap} items apart` +
      (gap < MIN_TWIN_SEPARATION ? `  ⚠️  below the ${MIN_TWIN_SEPARATION} target` : ''),
  )
  console.log(`  briefing: ${OUT_DIR}/BRIEFING.md`)
  console.log(`  sheets:   ${LABELERS.map((l) => `labels-${l}.csv`).join(', ')}`)
  console.log(`  key:      ${OUT_DIR}/KEY.json  (NOT for labelers)\n`)
}

main()
