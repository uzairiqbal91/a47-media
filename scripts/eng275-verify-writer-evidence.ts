/**
 * ENG-275 — does giving the writer the evidence stop the fabrication?
 *
 *   npx tsx scripts/eng275-verify-writer-evidence.ts --ceiling 5
 *   npx tsx scripts/eng275-verify-writer-evidence.ts --dry     # clone + report, no generation
 *
 * THE MEASUREMENT. Four pieces were audited in ENG-274 and all four were correctly refused: two
 * carried invented figures or quotations, one conflated two indices. The cause (ENG-275) was that
 * the writer read a ~3.8k-char synthesis while the claim check judged against ~16-19k chars of
 * verified excerpts it had never seen. `7adf9f00` put those excerpts in the writer's prompt.
 *
 * This regenerates THE SAME FOUR ARTICLES — same news row, same lens, same format intent, same
 * workspace — through the production path, and claim-checks the result. Same inputs, one changed
 * variable: whether the writer could see its evidence.
 *
 * WHY IT CLONES RUNS RATHER THAN REBUILDING THE PROMPT. Rebuilding it here is exactly the divergence
 * ENG-275 documented: `enforcement-parity-recheck` and `voice-fidelity-baseline` assemble their own
 * user prompt and therefore now measure a writer production does not have. A verification that
 * repeated that mistake would prove nothing about production. So it calls `generateContentForRun`,
 * the real entry point, on real run rows.
 *
 * IT WRITES TO PROD. Four new `runs` rows and their `content_outputs` on `xyz-2` — the test
 * workspace, and the same thing the ENG-273 corpus harness does routinely. Nothing existing is
 * mutated; the audited runs are read-only inputs.
 *
 * WHAT A RESULT MEANS, decided before running: the four originals were refused 4/4.
 *
 *   0 refused   the fix works on this corpus
 *   1-2 refused mixed — read the refused bodies before concluding, the mechanism may differ
 *   3-4 refused the evidence block did not change the outcome; do not claim it did
 *
 * n = 4 either way. This detects a large effect and cannot size a small one.
 */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

import { createClient } from '@supabase/supabase-js'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

if (process.env.CLAIM_CHECK_ENABLED !== undefined && process.env.CLAIM_CHECK_ENABLED !== 'true') {
  throw new Error(`CLAIM_CHECK_ENABLED is "${process.env.CLAIM_CHECK_ENABLED}" — the judge would no-op; refusing to run`)
}

const DRY = process.argv.includes('--dry')
const CEILING = (() => {
  const i = process.argv.indexOf('--ceiling')
  return i < 0 ? 5 : Number(process.argv[i + 1])
})()

/** The four ENG-274 pieces, all refused by the judge on >= 2 of 3 trials. */
const ORIGINALS = [
  'da9762c8-88d5-412e-a26d-f63f3d61d492',
  '0ce8ad37-ffef-486e-8cc2-7cb2e8d86e86',
  '8d453988-5cdd-4b90-8f9e-a7d318c9e5e2',
  '6bfb1c4f-48ce-433c-8cb8-b53ccd6f271a',
]

async function usage(): Promise<number> {
  const r = await fetch('https://openrouter.ai/api/v1/credits', {
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
  })
  const j = (await r.json()) as { data?: { total_usage?: number } }
  const u = j.data?.total_usage
  if (typeof u !== 'number') throw new Error('could not read OpenRouter usage — refusing to run unbounded')
  return u
}

async function main() {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )
  const { generateContentForRun } = await import('../src/lib/automation/pipeline')
  const { checkClaims } = await import('../src/lib/content/claim-check')
  const { resolveArticleBody } = await import('../src/lib/content/article-body')

  const baseline = await usage()
  console.log(`baseline OpenRouter usage: $${baseline.toFixed(2)} · ceiling +$${CEILING}\n`)

  let refused = 0
  let completed = 0

  for (const originalId of ORIGINALS) {
    const { data: src } = await supabase
      .from('runs')
      .select('publisher_id, client_workspace_id, news_id, lens_version_id, format_spec_id, selected_angle_index, metadata')
      .eq('id', originalId)
      .single()
    if (!src) { console.log(`${originalId.slice(0, 8)}  SKIP — run not found`); continue }

    const newId = randomUUID()
    const { error: insErr } = await supabase.from('runs').insert({
      id: newId,
      publisher_id: src.publisher_id,
      client_workspace_id: src.client_workspace_id,
      news_id: src.news_id,
      lens_version_id: src.lens_version_id,
      format_spec_id: src.format_spec_id,
      selected_angle_index: src.selected_angle_index,
      status: 'pending',
      // Same intent, so the length target and modality are identical to the audited run.
      metadata: { ...(src.metadata as Record<string, unknown>), eng275_verification_of: originalId },
    })
    if (insErr) { console.log(`${originalId.slice(0, 8)}  SKIP — clone failed: ${insErr.message}`); continue }

    // `generateContentForRun` requires the run's storyboard artifact — the pipeline is
    // angles → storyboard → content, and a bare clone has no storyboard. Copying the ORIGINAL's is
    // what keeps this a paired comparison: same news, same lens, same intent, same outline, so the
    // only variable left is whether the writer can see its evidence. Regenerating a storyboard
    // instead would introduce a second changed input and make the result unattributable.
    const { data: sb } = await supabase
      .from('artifacts')
      .select('content, artifact_type, version_number, is_active')
      .eq('run_id', originalId)
      .eq('artifact_type', 'storyboard')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!sb) {
      console.log(`${originalId.slice(0, 8)}  SKIP — original has no storyboard to copy`)
      await supabase.from('runs').delete().eq('id', newId)
      continue
    }
    const { error: sbErr } = await supabase.from('artifacts').insert({
      run_id: newId,
      artifact_type: 'storyboard',
      content: sb.content,
      version_number: sb.version_number ?? 1,
      is_active: true,
    })
    if (sbErr) {
      console.log(`${originalId.slice(0, 8)}  SKIP — storyboard copy failed: ${sbErr.message}`)
      await supabase.from('runs').delete().eq('id', newId)
      continue
    }

    if (DRY) { console.log(`${originalId.slice(0, 8)} → ${newId.slice(0, 8)}  cloned + storyboard (dry)`); continue }

    const spent = (await usage()) - baseline
    if (spent > CEILING) { console.log(`ceiling reached ($${spent.toFixed(2)}) — stopping`); break }

    let body: string | null = null
    try {
      await generateContentForRun(newId, supabase as never)
      const { data: out } = await supabase
        .from('content_outputs')
        .select('content, sources, content_class')
        .eq('run_id', newId)
        .eq('is_current', true)
        .maybeSingle()
      body = out ? (resolveArticleBody(out.content)?.body ?? null) : null

      if (!body) { console.log(`${originalId.slice(0, 8)}  no article body produced`); continue }

      const claim = await checkClaims({
        body,
        sources: out!.sources,
        // The audited originals were `factual`; force it so a classification difference cannot
        // silently turn the check into a no-op and read as a pass.
        contentClass: 'factual',
      })
      completed += 1
      if (!claim.ok) refused += 1
      console.log(
        `${originalId.slice(0, 8)} → ${newId.slice(0, 8)}  ${claim.ok ? 'PASS' : 'REFUSED'}  ` +
          `${body.length} chars  overridable=${claim.overridable ?? 'n/a'}`,
      )
    } catch (e) {
      console.log(`${originalId.slice(0, 8)}  ERROR: ${e instanceof Error ? e.message : e}`)
    }
  }

  if (!DRY) {
    console.log(`\n── result ──`)
    console.log(`before (ENG-274 audit): 4 of 4 refused`)
    console.log(`after  (this run):      ${refused} of ${completed} refused`)
    console.log(`spend: $${((await usage()) - baseline).toFixed(2)} of $${CEILING}`)
    // A verdict on zero completed generations is not a result. The first run of this script
    // printed "The fix works on this corpus" after all four errored on a missing storyboard —
    // `refused === 0` is trivially true when nothing ran, and a success that cannot fail is the
    // exact failure mode this session has been finding in other people's guards.
    console.log(
      completed === 0
        ? 'NO RESULT — nothing was generated. Whatever the counts above say, they measure nothing.'
        : completed < ORIGINALS.length
          ? `PARTIAL — only ${completed} of ${ORIGINALS.length} generated; read the errors before quoting a rate.`
          : refused === 0
            ? 'The fix works on this corpus. n=4 — a large effect, not a rate.'
            : refused >= 3
              ? 'The evidence block did NOT change the outcome. Do not claim it did.'
              : 'MIXED — read the refused bodies before concluding; the mechanism may differ.',
    )
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
