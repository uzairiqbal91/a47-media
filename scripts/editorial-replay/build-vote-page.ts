/**
 * ENG-1025 — the blind side-by-side page for the replay gate.
 *
 *   npx tsx scripts/editorial-replay/build-vote-page.ts <out.html>
 *
 * Reads scripts/test-output/editorial-replay/result.json and writes a page where each replayed
 * morning shows two cards, A and B, in an order shuffled per morning. Which one is the new
 * social-first card is written ONLY to scripts/test-output/editorial-replay/blind-key.json (gitignored,
 * never published), so nothing in the page — including its source — tells the voter which is which.
 *
 * Anything that would give the design away is left off both cards: sources (the new card always
 * carries two), the "Single card:" reason suffix, and the reason a morning came back empty.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const OUT_DIR = 'scripts/test-output/editorial-replay'
const target = process.argv[2]
const ROUND = process.argv[3] ?? 'r1'
if (!target) throw new Error('usage: build-vote-page.ts <out.html> [round]')

interface Item { headline: string; format?: string | null; slide_count?: number | null; angle?: string | null; reason?: string | null }
interface Morning {
  workspace: string
  workspaceId: string
  planDate: string
  newCard: { picks?: Item[] }
  actualCard: { status: string; items: (Item & { kind: string })[] }
}

const result = JSON.parse(readFileSync(`${OUT_DIR}/result.json`, 'utf8')) as { mornings: Morning[] }

const clean = (item: Item) => ({
  headline: item.headline,
  format: item.format === 'single_card' ? 'Single card' : item.format === 'carousel' ? `Carousel · ${item.slide_count ?? '?'} slides` : (item.format ?? ''),
  angle: '',
  reason: (item.reason ?? '').replace(/\s*Single card:[\s\S]*$/, ''),
})

const key: Record<string, { A: 'new' | 'actual'; B: 'new' | 'actual' }> = {}
const mornings = result.mornings.map((m) => {
  // The round is part of the id, so a new round never inherits the last round's votes, and part of the
  // shuffle seed, so A and B are re-drawn.
  const id = `${ROUND}-${m.workspaceId.slice(0, 8)}-${m.planDate}`
  const newFirst = createHash('sha256').update(`eng1025:${id}`).digest()[0] % 2 === 0
  key[id] = newFirst ? { A: 'new', B: 'actual' } : { A: 'actual', B: 'new' }
  const fresh = (m.newCard.picks ?? []).map(clean)
  const actual = m.actualCard.items.filter((i) => i.kind === 'pick').map(clean)
  return {
    id,
    workspace: m.workspace,
    date: m.planDate,
    A: newFirst ? fresh : actual,
    B: newFirst ? actual : fresh,
  }
})
writeFileSync(`${OUT_DIR}/blind-key.json`, JSON.stringify(key, null, 2))

const template = readFileSync('scripts/editorial-replay/vote-page.template.html', 'utf8')
const outletCounts = new Map<string, number>()
for (const m of result.mornings) {
  for (const pick of (m.newCard.picks ?? []) as { sources?: { url: string }[] }[]) {
    for (const source of pick.sources ?? []) {
      const host = new URL(source.url).hostname.replace(/^(www|m)\./, '')
      outletCounts.set(host, (outletCounts.get(host) ?? 0) + 1)
    }
  }
}
const outlets = [...outletCounts.entries()].sort((a, b) => b[1] - a[1])
writeFileSync(
  target,
  template
    .replace('/*__MORNINGS__*/[]', JSON.stringify(mornings).replace(/</g, '\\u003c'))
    .replace('/*__OUTLETS__*/[]', JSON.stringify(outlets).replace(/</g, '\\u003c'))
    .replace(
      '__ROUND_NOTE__',
      ROUND === 'r1'
        ? 'Votes save as you go.'
        : `Round ${ROUND.slice(1)}: the cards have changed since the last round, so please vote on every morning again, even if you voted before.`,
    ),
)
console.log(`wrote ${target} — ${mornings.length} mornings; key in ${OUT_DIR}/blind-key.json`)
