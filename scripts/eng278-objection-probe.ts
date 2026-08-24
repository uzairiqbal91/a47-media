/**
 * ENG-278 U5 — what is the judge actually objecting to?
 *
 *   npx tsx scripts/eng278-objection-probe.ts --ceiling 5
 *   npx tsx scripts/eng278-objection-probe.ts --dry
 *
 * THE QUESTION. U3 left one thing standing: 8 of the 9 articles the editor would publish were blocked
 * as plain `unsupported`, confidently, in all three arms — while neither the editor nor ENG-274's
 * localiser could find anything wrong with them. Either the judge is right and the reading packet was
 * blind (article 15's DB-confirmed fabricated citation title, which the localiser never nominated, is
 * the proven case), or it is objecting to nothing checkable. Those point opposite ways and are cheaply
 * separable: ask it.
 *
 * WHY THIS CANNOT BE THE PRODUCTION PATH. `CLAIM_VERDICT_SCHEMA` is enum + bounded integer with no
 * free-text field, deliberately (KTD14): the judge reads attacker-influenced page text, so a free-text
 * field it populates is a channel out of the sandbox. That protects PRODUCTION. This probe runs offline,
 * on rows already in our own database, and its output is read by one person — so the same reasoning
 * does not apply. It must never be wired into `checkClaims`.
 *
 * FIDELITY IS THE WHOLE DIFFICULTY. Ask a different question and you diagnose a different judge. So:
 *   · the instruction is `buildInstruction('balanced')` VERBATIM — the shipped text, not a paraphrase;
 *   · the source block is `buildVerifiedSet(sources, MAX_MULTI_SOURCE_BODY_LENGTH).text`, the same
 *     string the production judge reads, budget and framing included;
 *   · the model is the shipped judge's, Opus 5;
 *   · only a REPORTING request is appended, after the instruction, asking it to quote what it found.
 *
 * VALIDITY CHECK, pre-registered. The probe's own verdict is compared against the production judge's
 * verdict on the same article from U3's `shipped` arm. **If the probe disagrees on many articles it is
 * not diagnosing the same event, and its objections may not be reported as the gate's reasons.** The
 * threshold is fixed here: below 70% verdict agreement the report is marked UNRELIABLE.
 *
 * CONTROLS. The 4 articles the gate blocked and the editor ALSO blocked are probed too. Without them
 * there is nothing to compare a false flag's objection against — the question is whether the objections
 * on false flags look different in kind from the objections on correct blocks, and one arm cannot answer
 * a comparative question.
 *
 * NOTHING HERE IS A FINDING. The quoted claims are the judge's words. Each is checked for being verbatim
 * in the body (both sides through ONE normaliser — four false-positive mechanisms have been found in
 * that comparison already today) and paired with the closest source passage by word overlap, which is
 * RETRIEVAL and labelled as such.
 */
import { readFileSync, writeFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const SCRATCH =
  '/private/tmp/claude-501/-Users-andreteow-windsurf-projects-a47-projects-a47-newsroom-platform-andre/7ac3c5d6-68a4-4d59-8855-21b04162899e/scratchpad'
const OPUS = 'anthropic/claude-opus-5'
const MAX_CLAIMS = 5
const WINDOW_CHARS = 420
/** Below this verdict agreement with production, the probe is not diagnosing the same event. */
const VALIDITY_FLOOR = 0.7

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(k)
  if (i < 0 || !process.argv[i + 1]) return d
  const n = Number(process.argv[i + 1])
  if (!Number.isFinite(n) || n < 0) throw new Error(`${k} expects a non-negative number`)
  return n
}
const CEILING_USD = arg('--ceiling', 5)
const DRY = process.argv.includes('--dry')

/** The ONE normaliser. Both sides of every comparison below pass through it. */
const flatten = (s: string): string =>
  s
    .replace(/[‘’ʼ′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

const words = (s: string): string[] => flatten(s).split(' ').filter((w) => w.length > 3)

function closestPassage(claim: string, evidence: string): { text: string; overlap: number } {
  const target = new Set(words(claim))
  if (target.size === 0 || !evidence) return { text: '', overlap: 0 }
  let best = { text: '', overlap: 0 }
  const step = Math.floor(WINDOW_CHARS / 3)
  for (let i = 0; i < evidence.length; i += step) {
    const win = evidence.slice(i, i + WINDOW_CHARS)
    const have = new Set(words(win))
    let hit = 0
    for (const t of target) if (have.has(t)) hit++
    const overlap = hit / target.size
    if (overlap > best.overlap) best = { text: win, overlap }
  }
  return best
}

async function usage(): Promise<number> {
  const r = await fetch('https://openrouter.ai/api/v1/credits', {
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
  })
  const j = (await r.json()) as { data?: { total_usage?: number } }
  const u = j.data?.total_usage
  if (typeof u !== 'number') throw new Error('could not read OpenRouter usage — refusing to run unbounded')
  return u
}

interface Objection {
  quote: string
  kind: string
  why: string
  verbatimInBody: boolean
  closest: string
  overlap: number
}

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  const { resolveArticleBody } = await import('../src/lib/content/article-body')
  const { normalizeSources } = await import('../src/lib/content/sources')
  const { buildVerifiedSet } = await import('../src/lib/content/claim-check')
  const { buildInstruction } = await import('../src/lib/content/claim-check-config')
  const { MAX_MULTI_SOURCE_BODY_LENGTH } = await import('../src/lib/ai/grounded-judge')
  const { callOpenRouter, parseAIResponse } = await import('../src/lib/ai/openrouter')

  // Production's own verdicts from U3's shipped arm — the events being diagnosed.
  const u3 = JSON.parse(readFileSync(`${SCRATCH}/eng278-u3-materiality.json`, 'utf8')) as {
    results: Record<string, Array<{ item: number; shortId: string; human: string; blocked: boolean; verdict: string; failed: boolean }>>
  }
  const shipped = u3.results['shipped']!.filter((r) => !r.failed && r.blocked)
  const falseFlags = shipped.filter((r) => r.human === 'PUBLISH')
  const correctBlocks = shipped.filter((r) => r.human === 'BLOCK')

  const labels = JSON.parse(readFileSync('scripts/evidence/2026-08-09-eng274-blind-read-labels.json', 'utf8')) as {
    items: Array<{ item: number; outputId: string; workspace: string; angle: string }>
  }
  const byItem = new Map(labels.items.map((i) => [i.item, i]))

  const targets = [...falseFlags, ...correctBlocks]
    .map((r) => ({ ...r, meta: byItem.get(r.item)! }))
    .filter((r) => r.meta)
    .sort((a, b) => a.item - b.item)

  console.log(`probing ${targets.length} blocked articles: ${falseFlags.length} FALSE FLAGS + ${correctBlocks.length} correct blocks (controls)`)
  if (targets.length === 0) throw new Error('nothing to probe')
  if (DRY) {
    for (const t of targets) console.log(`  art ${t.item} ${t.shortId} human=${t.human}`)
    console.log('\n--dry: no probe calls made.')
    return
  }

  const { data: rows, error } = await sb
    .from('content_outputs')
    .select('id, content, sources')
    .in('id', targets.map((t) => t.meta.outputId))
  if (error) throw new Error(`output read failed: ${error.message}`)

  const REPORT_REQUEST = [
    '',
    '── REPORTING (this run only) ──',
    'In addition to your verdict, LIST the specific claims that drove it. For each, quote the sentence',
    'from the TEXT TO CHECK **verbatim**, name the kind, and say in one line what the verified excerpts',
    `do or do not contain. At most ${MAX_CLAIMS}, worst first. If your verdict is "supported", return an`,
    'empty list.',
    '',
    'Return ONLY JSON:',
    '{"verdict":"supported|unsupported|unclear","claims":[{"quote":"...","kind":"figure|quote|attribution|characterisation|other","why":"..."}]}',
  ].join('\n')

  const baseline = await usage()
  const out: Array<{
    item: number
    shortId: string
    human: string
    productionVerdict: string
    probeVerdict: string
    objections: Objection[]
  }> = []

  for (const t of targets) {
    const row = (rows ?? []).find((r) => r.id === t.meta.outputId)
    const body = row ? resolveArticleBody(row.content)?.body : undefined
    if (!body) {
      console.log(`SKIP art ${t.item}: no resolvable body`)
      continue
    }
    const spent = (await usage()) - baseline
    if (spent >= CEILING_USD) {
      console.log(`\nSPEND CEILING REACHED: $${spent.toFixed(2)} — stopping. Report will be partial.`)
      break
    }

    // The SAME strings production hands the judge.
    const set = buildVerifiedSet(normalizeSources(row!.sources), MAX_MULTI_SOURCE_BODY_LENGTH)
    const instruction = buildInstruction('balanced')

    let parsed: { verdict?: string; claims?: Array<{ quote?: string; kind?: string; why?: string }> } | null = null
    try {
      const raw = await callOpenRouter(
        instruction + REPORT_REQUEST,
        `=== SOURCE TEXT ===\n${set.text}\n\n=== TEXT TO CHECK ===\n${body}`,
        { model: OPUS, temperature: 0, maxTokens: 4000, timeout: 180_000, responseFormat: { type: 'json_object' } },
      )
      parsed = parseAIResponse(raw)
    } catch {
      parsed = null
    }
    if (!parsed) {
      console.log(`art ${String(t.item).padStart(2)} ${t.shortId}  PROBE FAILED (no parseable response)`)
      out.push({ item: t.item, shortId: t.shortId, human: t.human, productionVerdict: t.verdict, probeVerdict: 'probe-failed', objections: [] })
      continue
    }

    const flatBody = flatten(body)
    const flatEvidence = flatten(set.text)
    const objections: Objection[] = (parsed.claims ?? []).slice(0, MAX_CLAIMS).map((c) => {
      const quote = typeof c.quote === 'string' ? c.quote.trim() : ''
      const closest = closestPassage(quote, flatEvidence)
      return {
        quote,
        kind: typeof c.kind === 'string' ? c.kind : 'unspecified',
        why: typeof c.why === 'string' ? c.why : '',
        verbatimInBody: quote.length > 0 && flatBody.includes(flatten(quote)),
        closest: closest.text,
        overlap: closest.overlap,
      }
    })

    out.push({
      item: t.item,
      shortId: t.shortId,
      human: t.human,
      productionVerdict: t.verdict,
      probeVerdict: parsed.verdict ?? 'missing',
      objections,
    })
    console.log(
      `art ${String(t.item).padStart(2)} ${t.shortId} human=${t.human.padEnd(7)} prod=${t.verdict.padEnd(12)} ` +
        `probe=${String(parsed.verdict).padEnd(12)} objections=${objections.length}` +
        `${objections.some((o) => !o.verbatimInBody) ? ' (some NOT verbatim)' : ''}`,
    )
  }

  // ── VALIDITY: is the probe diagnosing the same event? ──────────────────────────────────────────
  const scored = out.filter((o) => o.probeVerdict !== 'probe-failed' && o.probeVerdict !== 'missing')
  if (scored.length === 0) throw new Error('every probe failed — no diagnosis exists. Do NOT read this as "no objections".')
  const sameVerdict = scored.filter((o) => o.probeVerdict === o.productionVerdict).length
  const agreement = sameVerdict / scored.length

  console.log(`\n${'='.repeat(78)}`)
  console.log('ENG-278 U5 — WHAT THE JUDGE IS OBJECTING TO')
  console.log('='.repeat(78))
  console.log(`\nVALIDITY: probe reproduced production's verdict on ${sameVerdict}/${scored.length} = ${(agreement * 100).toFixed(0)}%`)
  if (agreement < VALIDITY_FLOOR) {
    console.log(`\n*** UNRELIABLE: below the pre-registered ${VALIDITY_FLOOR * 100}% floor. The probe is not`)
    console.log(`*** reproducing the gate's decisions, so its objections may NOT be reported as the gate's`)
    console.log(`*** reasons. Fix the fidelity gap (instruction, source block, model) before believing any`)
    console.log(`*** objection below.\n`)
  }

  const groups: Array<[string, typeof out]> = [
    ['FALSE FLAGS — the editor would publish these', out.filter((o) => o.human === 'PUBLISH')],
    ['CORRECT BLOCKS — the editor would block these too (controls)', out.filter((o) => o.human === 'BLOCK')],
  ]
  for (const [title, group] of groups) {
    console.log(`\n${'─'.repeat(78)}\n${title}\n${'─'.repeat(78)}`)
    const kinds: Record<string, number> = {}
    let nonVerbatim = 0
    let total = 0
    for (const o of group) {
      console.log(`\nart ${o.item} (${o.shortId}) · probe ${o.probeVerdict} · ${o.objections.length} objection(s)`)
      for (const ob of o.objections) {
        total++
        kinds[ob.kind] = (kinds[ob.kind] ?? 0) + 1
        if (!ob.verbatimInBody) nonVerbatim++
        console.log(`   [${ob.kind}]${ob.verbatimInBody ? '' : ' ⚠ NOT VERBATIM IN BODY'} "${ob.quote.slice(0, 150)}"`)
        console.log(`      why: ${ob.why.slice(0, 170)}`)
        console.log(`      closest evidence (${(ob.overlap * 100).toFixed(0)}% overlap, retrieval only): …${ob.closest.slice(0, 170)}…`)
      }
    }
    console.log(`\n  objections: ${total} · by kind ${JSON.stringify(kinds)} · not verbatim in body: ${nonVerbatim}`)
  }

  console.log(`\nspend $${((await usage()) - baseline).toFixed(2)}`)
  const path = `${SCRATCH}/eng278-u5-objections.json`
  writeFileSync(path, JSON.stringify({ validityAgreement: agreement, validityFloor: VALIDITY_FLOOR, results: out }, null, 2))
  console.log(`rows → ${path}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
