/**
 * ENG-469 — does the model ACTUALLY use the new per-passage `rewrite` field? Throwaway probe.
 *
 * ─── Why a live call and not another unit test ───
 *
 * The unit tests prove the plumbing: the parser accepts `evidence[].rewrite`, `rewritesToApply`
 * emits it, `applyRewrites` substitutes it, the guard rejects it on a non-lens source. Every one of
 * those passes whether or not a real model ever emits the field.
 *
 * The thing they cannot prove is the only thing that decides whether this change does anything:
 * **given a real lens with a rule stated twice, does the model nominate BOTH passages?** If it does
 * not, the feature ships inert and the residue it was built to remove stays exactly where it was.
 * That is the ENG-469 failure repeating one level up.
 *
 * ─── What it does ───
 *
 * Loads a real workspace's five review sources, calls the reviewer with the NEW prompt, parses with
 * the NEW parser, and reports how many findings nominated more than one lens passage.
 *
 * **Writes NOTHING.** No run row, no findings, no lens version. It calls `loadLensReviewSources`
 * and `parseLensReviewFindings` directly rather than `runLensReview`, precisely so a probe cannot
 * leave a review on a live client's Brand page.
 *
 * Costs one Opus 5 call (~$0.30).
 *
 *   npx tsx scripts/eng469-probe-per-passage-rewrites.ts --workspace "Daman Markets (prod)"
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { callOpenRouter } from '../src/lib/ai'
import { LENS_REVIEW_PROMPT } from '../src/lib/ai/lens-prompts'
import {
  loadLensReviewSources,
  parseLensReviewFindings,
  validateLensReviewEvidence,
  LENS_REVIEW_SOURCES,
  LENS_REVIEW_MODEL,
  LENS_REVIEW_MAX_TOKENS,
} from '../src/lib/clients/lens-review-engine'
import { getCurrentLensVersion, getMasterLensMarkdown } from '../src/lib/clients/lens-persistence'

const envPath = ['.env.local', '../../../.env.local'].find((p) => {
  try { readFileSync(p); return true } catch { return false }
})
if (!envPath) throw new Error('.env.local not found')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
)

async function main(): Promise<void> {
  const i = process.argv.indexOf('--workspace')
  const name = i === -1 ? 'Daman Markets (prod)' : process.argv[i + 1]

  const { data: ws } = await sb
    .from('client_workspaces').select('id').eq('name', name).single()
  if (!ws) throw new Error(`workspace "${name}" not found`)
  const workspaceId = (ws as { id: string }).id

  // `--version N` reviews a HISTORICAL lens version instead of the current one.
  //
  // Needed because the current lens is a bad test case by construction: the passages ENG-469 was
  // built for were corrected out of it this morning. The document that actually exhibited the bug
  // is the earlier version, and reviewing it answers the only question that matters — on a lens
  // that states one wrong rule TWICE, does the model now nominate both? Read-only either way.
  const vi = process.argv.indexOf('--version')
  const wantVersion = vi === -1 ? null : Number(process.argv[vi + 1])

  let versionNumber: number
  let jsonPayload: Record<string, unknown> | null
  if (wantVersion === null) {
    const current = await getCurrentLensVersion(sb, { workspaceId, lensType: 'master' })
    if (!current) throw new Error('no current master lens')
    versionNumber = current.versionNumber
    jsonPayload = current.jsonPayload
  } else {
    const { data } = await sb
      .from('lens_versions')
      .select('version_number, json_payload, lenses!inner(client_workspace_id, lens_type)')
      .eq('lenses.client_workspace_id', workspaceId)
      .eq('lenses.lens_type', 'master')
      .eq('version_number', wantVersion)
      .maybeSingle()
    if (!data) throw new Error(`no master lens version ${wantVersion} for this workspace`)
    const row = data as { version_number: number; json_payload: Record<string, unknown> | null }
    versionNumber = row.version_number
    jsonPayload = row.json_payload
  }

  const current = { versionNumber, jsonPayload }
  const masterLensMarkdown = getMasterLensMarkdown({
    lens_type: 'master', json_payload: current.jsonPayload,
  })
  if (!masterLensMarkdown) throw new Error('lens carries no document')

  const sources = await loadLensReviewSources(sb, { workspaceId, masterLensMarkdown })
  console.log(`${name}: master lens v${current.versionNumber}`)
  for (const key of LENS_REVIEW_SOURCES) {
    console.log(`  ${key.padEnd(20)} ${String(sources[key].length).padStart(6)} chars`)
  }

  // The prompt must actually ASK for the field, or the whole probe is measuring the old behaviour.
  if (!LENS_REVIEW_PROMPT.includes('"rewrite"')) {
    throw new Error('the prompt does not mention `rewrite` — this branch is not the new one')
  }
  console.log('\nprompt asks for per-passage rewrites: yes')
  console.log(`calling ${LENS_REVIEW_MODEL} (up to ~5 min)…\n`)

  const raw = await callOpenRouter(
    LENS_REVIEW_PROMPT,
    LENS_REVIEW_SOURCES.map((k) => `<${k}>\n${sources[k] || '(none supplied)'}\n</${k}>`).join('\n\n'),
    {
      model: LENS_REVIEW_MODEL,
      maxTokens: LENS_REVIEW_MAX_TOKENS,
      temperature: 0,
      timeout: 280_000,
      responseFormat: { type: 'json_object' },
    },
  )

  const findings = parseLensReviewFindings(raw)
  // Same gate production applies. A probe that skipped it would report findings production would
  // have thrown away, which is a rosier answer than the truth.
  validateLensReviewEvidence(findings, sources)

  let multi = 0
  let secondary = 0
  let residue = 0
  console.log(`${findings.length} finding(s), all quotes verified:\n`)
  for (const f of findings) {
    const lensQuotes = f.evidence.filter((e) => e.source === 'master_lens')
    const withRewrite = f.evidence.slice(1).filter((e) => e.source === 'master_lens' && e.rewrite)
    const without = f.evidence.slice(1).filter((e) => e.source === 'master_lens' && !e.rewrite)
    if (lensQuotes.length > 1) multi++
    secondary += withRewrite.length
    if (f.proposedRewrite) residue += without.length

    console.log(`  [${f.category}] ${f.summary.slice(0, 96)}`)
    console.log(`      lens passages cited: ${lensQuotes.length}`
      + ` · secondary rewrites supplied: ${withRewrite.length}`
      + ` · left unrewritten: ${f.proposedRewrite ? without.length : 0}`)
    for (const e of withRewrite) {
      console.log(`      ALSO CHANGES: "${e.quote.slice(0, 80)}"`)
      console.log(`               ->  "${(e.rewrite ?? '').slice(0, 80)}"`)
    }
    for (const e of without) {
      if (f.proposedRewrite) console.log(`      stays as-is:  "${e.quote.slice(0, 80)}"`)
    }
    console.log('')
  }

  console.log('─'.repeat(70))
  console.log(`findings citing more than one lens passage: ${multi}`)
  console.log(`secondary rewrites the model supplied:      ${secondary}`)
  console.log(`lens passages still left unrewritten:       ${residue}`)
  console.log('')
  if (multi === 0) {
    console.log('INCONCLUSIVE — no finding cited two lens passages, so the new field was never')
    console.log('needed on this lens. Try a workspace whose lens states a rule twice.')
  } else if (secondary > 0) {
    console.log('PASS — the model used the new field on a real lens. Before this change every one')
    console.log('of those passages would have survived an accepted card.')
  } else {
    console.log('FAIL — findings cited multiple lens passages and the model supplied NO secondary')
    console.log('rewrites. The plumbing works but the prompt is not landing; the feature is inert.')
  }
  console.log('\nNothing was written to the database.')
}

main().catch((e: Error) => { console.error(e.message); process.exit(1) })
