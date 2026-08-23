/**
 * ENG-384 — correct the production rows whose §15 verdict cites text the article does not contain.
 *
 * ── What this repairs ──
 * The §15 judge is handed the client's red lines and the article in one prompt, and a red line
 * commonly quotes the very phrase it bans ("Never retire formulaic phrases like … 'the move is
 * being driven by'"). The banned phrase is therefore in the judge's input on every call, and on two
 * production rows it was reported back as found in the article. Anchored on the rules block — which
 * does not change between the pre-repair and post-repair judgements — the fabrication reproduced
 * character-for-character, which is why it read as a replayed record rather than a fresh
 * hallucination. PR #648 makes the judge cite its evidence and greps that citation against the
 * judged body; this script repairs the rows written before it.
 *
 * Full reading: `docs/analysis/2026-08-22-eng384-ghost-verdict-diagnosis.md` and
 * `docs/solutions/conventions/a-judged-violation-must-cite-evidence-the-body-actually-contains.md`.
 *
 * ── Already applied ──
 * Ran with --apply on 2026-08-22 against production; both rows corrected, post-write census 0
 * column/record disagreements across 34 verdict-bearing rows. It is committed as the reproducible
 * record of that write, and it is idempotent: a row already carrying an `eng384Correction` receipt
 * is skipped, so a re-run is a no-op that re-prints the census.
 *
 * ── Why the correction can be trusted ──
 * Four guards, each re-checked at write time rather than taken from the earlier audit. Any guard
 * failing SKIPS the row with the reason printed — skipping is a finding, not an error:
 *
 *   1. COLUMN: `guideline_verdict` must still read `violated`. A row someone has since cleared or
 *      voided is not this defect any more.
 *   2. RECORD: `final.outcome` must read `violated`. The column and the record must agree before
 *      this touches either (the disagreement class is ENG-385's, not this one).
 *   3. BODY: `guidelineBodyHash(id, stored body)` must equal the stamped
 *      `guideline_verdict_body_hash`. A match proves the stored prose IS the judged prose, so the
 *      absence checked below is an absence from the text the judge actually read. A mismatch means
 *      the body changed after the verdict — a different defect (ENG-392), not a fabrication.
 *   4. SIGNATURE: every double-quoted fragment of the violation's own `reason` is greped against
 *      that body, and at least one must be ABSENT. This is the fabrication signature, derived from
 *      the row rather than hardcoded — a row whose every quoted fragment is present is a real
 *      finding and is left alone.
 *
 * Then the patched record must satisfy `verdictImpliedByRecord(record) === 'compliant'` before
 * anything is written: a row the patch cannot make self-consistent is left visibly inexplicable.
 *
 * ── What it writes ──
 * `guideline_verdict` → `compliant`, and inside `guideline_check`: `final.outcome` → `compliant`,
 * `final.violations` → `[]`, `final.ungroundedViolations` → the original violations, plus an
 * `eng384Correction` receipt preserving the original column and violations verbatim. `preRepair` is
 * never touched (KTD10 — the pre-repair verdict is never overwritten), and neither is the body, the
 * body hash, or any other column. The UPDATE is conditioned on `guideline_verdict = 'violated'`, so
 * a row changed since the read is a no-op rather than a clobber.
 *
 * ── Usage ──
 *   npx tsx scripts/eng384-correct-fabricated-verdicts.ts            # dry run: print, write nothing
 *   npx tsx scripts/eng384-correct-fabricated-verdicts.ts --apply    # write the corrections
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { resolveArticleBody } from '@/lib/content/article-body'
import { guidelineBodyHash } from '@/lib/content/gate-body-hash'
import { verdictImpliedByRecord } from '@/lib/content/guideline-check-pass'
import type { GuidelineCheckRecord } from '@/lib/content/guideline-verdict'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const APPLY = process.argv.includes('--apply')

/** The rows this defect produced, from the audit of every final-`violated` row. */
const TARGET_IDS = [
  '67cd33a0-3bb5-4a47-805b-038f183842f3', // Daman Markets — "the move is being driven by"
  '293b58c7-c9b6-447e-8582-e97e3f23012f', // "Furthermore," welded onto a real cleaned sentence
]

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

/** Same shape the grounding check normalises to, minus the markdown/citation arms it does not need. */
const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ')

/** The judge's own quoted evidence, as it appears inside a `reason` string. */
function quotedFragments(reason: string): string[] {
  return [...reason.matchAll(/"([^"]{6,200})"/g)].map((m) => m[1]!)
}

async function main() {
  for (const id of TARGET_IDS) {
    const { data, error } = await supabase
      .from('content_outputs')
      .select('id, guideline_verdict, guideline_verdict_body_hash, guideline_check, content')
      .eq('id', id)
      .single()
    if (error) throw error

    const record = data.guideline_check as (GuidelineCheckRecord & Record<string, unknown>) | null
    const short = id.slice(0, 8)
    if (!record) { console.log(`${short}  SKIP — no guideline_check record`); continue }
    if (record.eng384Correction) { console.log(`${short}  SKIP — already corrected`); continue }

    // Guard 1 + 2 — the column and the record must both still say `violated`.
    if (data.guideline_verdict !== 'violated') {
      console.log(`${short}  SKIP — column reads ${data.guideline_verdict}, not violated`); continue
    }
    if (record.final?.outcome !== 'violated') {
      console.log(`${short}  SKIP — record.final.outcome reads ${record.final?.outcome}`); continue
    }

    // Guard 3 — the stored prose must be the judged prose.
    const body = resolveArticleBody(data.content)?.body ?? ''
    if (!body) { console.log(`${short}  SKIP — no article body resolves`); continue }
    if (guidelineBodyHash(id, body) !== data.guideline_verdict_body_hash) {
      console.log(`${short}  SKIP — body hash mismatch; the body changed after the verdict (ENG-392 class)`)
      continue
    }

    // Guard 4 — the fabrication signature, derived from the row's own violations.
    const violations = record.final.violations ?? []
    const haystack = norm(body)
    const absent = violations
      .flatMap((v) => quotedFragments(v.reason ?? ''))
      .filter((fragment) => !haystack.includes(norm(fragment)))
    if (absent.length === 0) {
      console.log(`${short}  SKIP — every quoted fragment is present in the body; a real finding`)
      continue
    }

    const corrected = {
      ...record,
      final: { ...record.final, outcome: 'compliant', violations: [], ungroundedViolations: violations },
      eng384Correction: {
        correctedAt: new Date().toISOString(),
        originalVerdict: data.guideline_verdict,
        originalFinalOutcome: record.final.outcome,
        originalFinalViolations: violations,
        absentFragments: absent,
        method:
          'hash-verified stored body contains none of the cited text; violations reclassified as '
          + 'ungrounded per ENG-384 (docs/solutions/conventions/'
          + 'a-judged-violation-must-cite-evidence-the-body-actually-contains.md)',
      },
    }

    // The patched record must reproduce the column it is about to be written beside.
    const implied = verdictImpliedByRecord(corrected as unknown as GuidelineCheckRecord)
    if (implied !== 'compliant') {
      console.log(`${short}  SKIP — corrected record implies ${implied}; refusing to write a new disagreement`)
      continue
    }

    console.log(`${short}  ${APPLY ? 'CORRECT' : 'would correct'} — absent: ${absent.map((f) => JSON.stringify(f)).join(', ')}`)
    if (!APPLY) continue

    const { error: upErr } = await supabase
      .from('content_outputs')
      .update({ guideline_verdict: 'compliant', guideline_check: corrected })
      .eq('id', id)
      .eq('guideline_verdict', 'violated') // no-op if anything changed the row since the read
    if (upErr) throw upErr
    console.log(`${short}  written`)
  }

  // The ENG-385 invariant, re-checked after any write: every column reproducible from its own record.
  const { data: rows } = await supabase
    .from('content_outputs')
    .select('id, guideline_verdict, guideline_check')
    .not('guideline_check', 'is', null)
  let disagreements = 0
  for (const row of rows ?? []) {
    const record = row.guideline_check as GuidelineCheckRecord | null
    if (!record?.final) continue
    // A verdict voided by a later edit describes text that is gone; it cannot be reproduced.
    if (row.guideline_verdict === 'stale_after_violation') continue
    const implied = verdictImpliedByRecord(record)
    if (implied !== row.guideline_verdict) {
      disagreements += 1
      console.log(`DISAGREEMENT ${row.id}  column ${row.guideline_verdict}  implied ${implied}`)
    }
  }
  console.log(`census: ${rows?.length ?? 0} verdict-bearing rows, ${disagreements} column/record disagreements`)
  if (!APPLY) console.log('\ndry run — nothing written. Re-run with --apply to write.')
}

main().catch((error) => { console.error(error); process.exit(1) })
