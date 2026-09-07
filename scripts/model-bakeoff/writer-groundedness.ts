/**
 * ENG-571 — does a candidate writer invent facts? Ask the platform's own gate.
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/writer-groundedness.ts \
 *     [--ceiling=12] [--models=a,b,c]
 *
 * ── Why not leave this to the pairwise judge ──
 * The quality judge is shown the brief and the opening of the source article, so it can tell
 * whether a draft READS as grounded. It cannot verify that a figure appears in the sources, because
 * it never sees all of them. For a regulated GCC finance client that is the difference between a
 * style opinion and the thing that actually matters.
 *
 * The platform already owns the right instrument: `checkClaims` is the publish-time gate that
 * compares a finished article against its verified source excerpts, and it is calibrated (ENG-171).
 * So each candidate's draft is put through the SAME gate production would put it through, with that
 * run's own real sources. A model whose drafts the gate refuses is a model whose articles a human
 * would have to fix before publishing, whatever the prose is like.
 *
 * ── Reading the result ──
 * `groundednessOk` is the gate's verdict on the candidate's own words. Compare candidates against
 * the BASELINE's rate on the same items, never against 100%: the gate refuses some of production's
 * own output too, and the question is whether a swap makes that worse.
 *
 * Verdicts are merged into the existing records in `writer-article.json` under `scores`, so the
 * report picks them up with no further wiring.
 *
 * ── ⚠ Why this runs SEQUENTIALLY, and what it cost to learn ──
 * `captureUsage` filters the global meter tap by REQUESTED MODEL, and every draft here is judged by
 * the same `GATE_MODEL`. Run four at once and each capture collects all four drafts' events, so the
 * same cost is added to the spend up to four times. The run then hits its ceiling at roughly a
 * quarter of the real spend and returns early — silently, because an unjudged draft simply has no
 * `groundednessOk` and `report.ts` skips undefined.
 *
 * That is not hypothetical: it left 54 of 115 eligible drafts unjudged, INCLUDING all 20 of the
 * recommended arm, and the truncated sample was published as "13 of 13 against 2 of 5" before
 * anyone noticed the denominator was the ceiling rather than the corpus. Sequential is slower and
 * correct. If this ever needs concurrency again, `captureUsage` has to correlate events per call
 * rather than per model first.
 */
import { parseAIResponse } from '../../src/lib/ai/openrouter'
import { resolveArticleBody } from '../../src/lib/content/article-body'
import { checkClaims } from '../../src/lib/content/claim-check'
import { SHIPPED_CLAIM_CHECK_CONFIG } from '../../src/lib/content/claim-check-config'

import { arg, captureUsage, loadEnv, mapWithConcurrency, outPath, readJson, Spend, writeJson } from './lib'
import type { ResultsFile } from './registry'

/** The judge that gates publishing today. Kept fixed so the WRITER is the only variable. */
const GATE_MODEL = 'anthropic/claude-opus-5'

async function main(): Promise<void> {
  loadEnv()
  const path = outPath('writer-article.json')
  const results = readJson<ResultsFile>(path)
  const only = arg('models')?.split(',').map((s) => s.trim()).filter(Boolean) ?? null
  const spend = new Spend(Number(arg('ceiling') ?? 12))

  const itemsById = new Map(results.items.map((i) => [i.id, i]))
  const todo = results.records.filter((r) => {
    if (!r.ok || !r.output) return false
    if (only && !only.includes(r.variant)) return false
    return r.scores.groundednessOk === undefined
  })
  console.log(`[groundedness] ${todo.length} drafts to put through the publish gate (${GATE_MODEL})`)

  /** Drafts the ceiling refused to judge. A silent zero here is what made the sample dishonest. */
  let skippedForCeiling = 0
  let done = 0
  // Concurrency 1 — see the header. `captureUsage`'s own doc states the precondition: within one
  // model, items must run sequentially.
  await mapWithConcurrency(todo, 1, async (record) => {
    if (spend.total >= spend.ceilingUsd) {
      skippedForCeiling += 1
      return
    }
    const item = itemsById.get(record.itemId)
    if (!item) return
    // The item's REAL sources, the ones the writer was given and the ones production would judge
    // against. Rebuilt from the same field the writer prompt was built from.
    const sources = (item.meta as { sources?: unknown }).sources
    if (!sources) {
      record.scores.groundednessOk = null
      record.scores.groundednessSkipped = 'no stored sources'
      return
    }
    const parsed = parseAIResponse<unknown>(record.output!)
    const body = parsed ? resolveArticleBody(parsed)?.body ?? null : null
    if (!body) {
      record.scores.groundednessOk = null
      record.scores.groundednessSkipped = 'no resolvable body'
      return
    }
    try {
      const captured = await captureUsage(GATE_MODEL, () => checkClaims({
        body,
        sources,
        contentClass: 'factual',
        model: GATE_MODEL,
        outputId: `${record.itemId}:${record.variant}`,
        // Spread the SHIPPED config rather than retyping its levers. Hand-copied values match today
        // and would keep reporting "the platform's own publish gate" on the day production changes
        // `judgeTrials`, `unclear` or the immaterial policy and this file does not.
        config: { ...SHIPPED_CLAIM_CHECK_CONFIG, name: 'bakeoff-groundedness', model: GATE_MODEL, timeoutMs: 120_000 },
      }))
      for (const e of captured.events) spend.add(e.costUsd)
      const r = captured.result
      record.scores.groundednessOk = r.diagnostics?.judgeFailed ? null : r.ok
      record.scores.groundednessVerdict = (r.diagnostics?.verdict as string | undefined) ?? null
    } catch (error) {
      record.scores.groundednessOk = null
      record.scores.groundednessSkipped = error instanceof Error ? error.message.slice(0, 80) : 'error'
    }
    done += 1
    if (done % 10 === 0) {
      writeJson(path, results)
      console.log(`  ${done}/${todo.length} judged, spend $${spend.total.toFixed(2)}`)
    }
  })

  writeJson(path, results)
  const byVariant = new Map<string, { ok: number; n: number }>()
  for (const r of results.records) {
    if (typeof r.scores.groundednessOk !== 'boolean') continue
    const e = byVariant.get(r.variant) ?? { ok: 0, n: 0 }
    e.n += 1
    if (r.scores.groundednessOk) e.ok += 1
    byVariant.set(r.variant, e)
  }
  console.log(`[groundedness] spend $${spend.total.toFixed(2)}`)
  // The denominator has to be visible. A rate over a sample the ceiling truncated is not a rate
  // over the corpus, and reporting it without the eligible count is how "13 of 13" got published.
  const eligible = new Map<string, number>()
  for (const r of results.records) {
    if (!r.ok || !r.output) continue
    eligible.set(r.variant, (eligible.get(r.variant) ?? 0) + 1)
  }
  for (const [variant, e] of [...byVariant].sort()) {
    const of = eligible.get(variant) ?? e.n
    const gap = of > e.n ? `  ⚠ ${of - e.n} of ${of} eligible drafts NOT judged` : ''
    console.log(`  ${variant.padEnd(44)} ${e.ok}/${e.n} pass the publish gate${gap}`)
  }
  if (skippedForCeiling > 0) {
    console.log(`[groundedness] ⚠ TRUNCATED: the $${spend.ceilingUsd} ceiling refused ${skippedForCeiling} drafts. Raise --ceiling and re-run before quoting any rate above.`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
