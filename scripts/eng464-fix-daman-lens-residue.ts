/**
 * ENG-464 / ENG-469 — finish the job the Apply button half-did on Daman's Master Lens. Throwaway.
 *
 * ─── Why this script exists ───
 *
 * An operator accepted all six lens-review findings on Daman Markets (prod) on 2026-08-31,
 * producing v4. The apply path substitutes `proposedRewrite` for `evidence[0]` ONLY, so on four of
 * the six findings the SECOND passage the finding cited — usually the other half of the
 * contradiction — survived untouched (ENG-469). The card vanished marked `accepted`; the conflict
 * did not.
 *
 * One of the survivors is the reason this is not cosmetic: line 90 still instructs the writer to
 * end articles with a numbered source list, and a piece carrying its own list is DISCARDED by
 * `hasUntrustedSourcesMarker` — no content saved, operator gets nothing. That instruction cost
 * Daman six destroyed runs in August.
 *
 * ─── What it does NOT touch, and why that is the important part ───
 *
 * The fourth survivor is line 54:
 *
 *   > "The clinical tone is deliberate and considered a feature for the primary trader/advisor
 *   >  audience, making analysis usable rather than performative."
 *   > — unknown, onboarding interview
 *
 * That is an ATTRIBUTED CLIENT QUOTE, not our synthesis. Rewriting it would put words in the
 * client's mouth and corrupt the interview record — the one thing in this document that is
 * evidence rather than inference. The tension it creates with their guideline's "engaging,
 * storytelling rather than dry and technical" is a REAL disagreement inside what the client told
 * us, and only they can settle it. That is exactly the case the reviewer prompt reserves a null
 * rewrite for. Left in place deliberately; flagged to the account manager instead.
 *
 * The other three are our own extractor's prose and are ours to correct.
 *
 * ─── Safety ───
 *
 * Goes through `saveMasterLens`, the same helper the Apply button uses, so it inherits: the CAS on
 * version_number, `is_definitive` inheritance, the structural-skeleton validation that refuses a
 * lens missing a heading the writer pipeline reads, and — the one that matters most — the
 * carry-forward of ALL FIFTEEN writer-constraint columns inside `save_master_lens_version`.
 * Dropping one silently reverts the client to HOUSE_DEFAULT_CONSTRAINTS (ENG-404 / KD19).
 *
 * Every replacement must match EXACTLY ONCE or the script writes nothing.
 *
 *   npx tsx scripts/eng464-fix-daman-lens-residue.ts --dry
 *   npx tsx scripts/eng464-fix-daman-lens-residue.ts --apply
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { getCurrentLensVersion, getMasterLensMarkdown } from '../src/lib/clients/lens-persistence'
import { saveMasterLens } from '../src/lib/clients/master-lens-saver'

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

const WORKSPACE_NAME = 'Daman Markets (prod)'

/**
 * The three survivors that are OURS to fix, with replacements that agree with the client's own
 * editorial guideline rather than inventing a new position.
 *
 * Each `find` must appear exactly once. A zero match means the lens moved under us; a second match
 * means the string is not specific enough to edit safely. Both abort.
 */
const FIXES: ReadonlyArray<{ id: string; why: string; find: string; replace: string }> = [
  {
    id: 'source-list-second-passage',
    why: 'ENG-464 — the run-destroying one. Guideline: "Do not write a source list at the end — '
       + 'the verified source list is appended automatically."',
    find: 'Articles end with numbered source lists, not engagement prompts.',
    replace: 'Articles end with the verified source list, which is appended automatically, rather than with engagement prompts.',
  },
  {
    id: 'audience-no-basics',
    why: 'Contradicts the card summary (already corrected to include newer traders) and the '
       + 'guideline\'s "makes sense to a beginner-level reader".',
    // ASCII apostrophe — verified against the stored document. A typographic ’ here matched zero
    // times and the exact-once guard aborted the whole run, which is the guard working: an edit to
    // a client's brand document must not proceed on a partial match.
    find: "who already work with markets and don't need basics explained",
    replace: 'who already work with markets, alongside newer traders building fluency',
  },
  {
    id: 'terminology-undefined-bullet',
    why: 'Guideline: "Where jargon is necessary, use one additional line to explain what it means." '
       + 'The client\'s own samples do gloss terms.',
    find: '- **Credit spread, basis points, fiscal breakevens, currency pegs, OPEC+ quotas** — financial and economic terminology used without definition',
    replace: '- **Credit spread, basis points, fiscal breakevens, currency pegs, OPEC+ quotas** — financial and economic terminology, each explained in one additional line on first use',
  },
]

/** The passage deliberately NOT touched — asserted so a future edit cannot quietly remove it. */
const CLIENT_QUOTE_LEFT_ALONE = 'The clinical tone is deliberate and considered a feature'

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply')
  if (!apply && !process.argv.includes('--dry')) {
    console.log('usage: --dry | --apply'); process.exit(1)
  }

  const { data: ws } = await sb
    .from('client_workspaces').select('id').eq('name', WORKSPACE_NAME).single()
  if (!ws) throw new Error(`workspace "${WORKSPACE_NAME}" not found`)
  const workspaceId = (ws as { id: string }).id

  const current = await getCurrentLensVersion(sb, { workspaceId, lensType: 'master' })
  if (!current) throw new Error('no current master lens version')

  const markdown = getMasterLensMarkdown({ lens_type: 'master', json_payload: current.jsonPayload })
  if (!markdown) throw new Error('current master lens carries no document')

  console.log(`${WORKSPACE_NAME}: master lens v${current.versionNumber}, ${markdown.length} chars\n`)

  let out = markdown
  for (const fix of FIXES) {
    const hits = out.split(fix.find).length - 1
    if (hits !== 1) {
      console.error(`ABORT — "${fix.id}" matched ${hits} times, expected exactly 1.`)
      console.error('The lens changed, or the string is not specific enough. Nothing written.')
      process.exit(1)
    }
    out = out.replace(fix.find, fix.replace)
    console.log(`  ok  ${fix.id}`)
    console.log(`      why:  ${fix.why}`)
    console.log(`      was:  ${fix.find.slice(0, 110)}`)
    console.log(`      now:  ${fix.replace.slice(0, 110)}\n`)
  }

  if (!out.includes(CLIENT_QUOTE_LEFT_ALONE)) {
    console.error('ABORT — the attributed client quote is gone. It must survive this edit.')
    process.exit(1)
  }
  console.log(`  kept  the attributed onboarding quote (client's own words — not ours to rewrite)\n`)
  console.log(`chars ${markdown.length} -> ${out.length}\n`)

  if (!apply) { console.log('DRY RUN — nothing written. Re-run with --apply.'); return }

  const saved = await saveMasterLens(sb, {
    workspaceId,
    lensId: current.lensId,
    expectedVersion: current.versionNumber,
    masterLensMd: out,
    changedByUserId: null,
  })

  if (saved.status !== 'ok') {
    console.error(`SAVE FAILED: ${saved.status}`, JSON.stringify(saved))
    process.exit(1)
  }
  console.log(`saved: v${saved.versionNumber} (${saved.versionId})`)
}

main().catch((e: Error) => { console.error(e.message); process.exit(1) })
