/**
 * ENG-286 — grant compliance approvers for Daman Markets.
 *
 *   npx tsx scripts/eng286-grant-daman-approvers.ts            # dry: print state, write nothing
 *   npx tsx scripts/eng286-grant-daman-approvers.ts --confirm   # write the grants
 *
 * WHY A SCRIPT. `saveComplianceConfig` is the only writer of `compliance_workspace_approvers`, and it
 * has ZERO callers anywhere in the repo — there is no route, no component, no admin surface. So a
 * regulated workspace cannot be given approvers through the product at all. That missing surface is
 * the real fix (ENG-286); this is the one-off unblock for a client whose 19 articles are all stuck.
 *
 * AUTHORIZATION. Andre directed both grants on 2026-08-09 in session: amna@a47.ae, then himself after
 * being shown that a single approver cannot clear the workspace. `granted_by` records Andre, which is
 * accurate — he is the person granting. This script must never be run to grant an approver nobody
 * named; `--confirm` exists so a stray invocation cannot write an authorization.
 *
 * WHY TWO APPROVERS AND NOT ONE. `gate.ts:508` refuses an approver who is the piece's creator or last
 * editor. Daman's 19 drafts split 11 (Andre) / 8 (Amna), so either name alone leaves their own pieces
 * permanently unapprovable. Two mutually-independent approvers cover all 19.
 *
 * IT DOES NOT APPROVE ANYTHING. Granting the authorization is a config change. APPROVING a piece is a
 * named human signing off regulated client content for publication, and is not a thing a script should
 * do on someone's behalf. This script stops at the grant and prints what became possible.
 *
 * It calls `saveComplianceConfig` rather than inserting rows directly, so the config upsert, the
 * revoke-before-insert ordering, and the partial unique index all behave exactly as production would.
 * The existing config is LOADED and passed back unchanged — the jurisdiction and regulator are not
 * retyped here, so a transcription slip cannot silently un-regulate a CMA client.
 */
import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const WORKSPACE_NAME = 'Daman Markets'
const AMNA = '85bef4b3-917c-4e04-b977-d5141a6ddfc5' // amna@a47.ae
const ANDRE = '3fdec07a-342e-4511-9313-e7c268d7ec7c' // andreteow01@gmail.com — also the granter
const CONFIRM = process.argv.includes('--confirm')

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  const { loadComplianceConfig, saveComplianceConfig } = await import('../src/lib/clients/compliance-config')

  // Resolve the workspace BY NAME and assert exactly one match. A hardcoded id that had drifted would
  // grant approval authority over the wrong client's content — the worst available failure here.
  const { data: matches, error: wsErr } = await sb
    .from('client_workspaces')
    .select('id, name, archived_at')
    .eq('name', WORKSPACE_NAME)
  if (wsErr) throw new Error(`workspace lookup failed: ${wsErr.message}`)
  if ((matches ?? []).length !== 1) {
    throw new Error(`expected exactly 1 workspace named "${WORKSPACE_NAME}", found ${(matches ?? []).length} — refusing to write`)
  }
  const ws = matches![0]!
  if (ws.archived_at !== null) throw new Error(`"${WORKSPACE_NAME}" is archived — refusing to grant approvers`)
  const workspaceId = ws.id as string

  // Assert both ids are the people this workspace already knows. A stale id would grant approval
  // authority to a stranger and the resulting row would look perfectly valid. `auth.users` is not
  // reachable through the typed client, so the check uses data that IS: both ids were verified by
  // query as amna@a47.ae and andreteow01@gmail.com, and both must appear as authors of this
  // workspace's compliance pieces (Amna 8, Andre 11) — which is what makes them the relevant pair.
  const { data: authorRows, error: authorErr } = await sb
    .from('compliance_pieces')
    .select('created_by')
    .eq('client_workspace_id', workspaceId)
  if (authorErr) throw new Error(`piece author lookup failed: ${authorErr.message}`)
  const authors = new Set((authorRows ?? []).map((r) => r.created_by as string))
  for (const [label, id] of [['amna@a47.ae', AMNA], ['andreteow01@gmail.com', ANDRE]] as const) {
    if (!authors.has(id)) {
      throw new Error(`${label} (${id}) authored none of this workspace's pieces — id may be stale; refusing to write`)
    }
  }

  const before = await loadComplianceConfig(sb, workspaceId)
  console.log(`workspace   ${WORKSPACE_NAME}  ${workspaceId}`)
  console.log(`jurisdiction ${before.jurisdiction ?? '(none)'} · regulator ${before.regulator ?? '(none)'}`)
  console.log(`approvers BEFORE (${before.approvers.length}): ${JSON.stringify(before.approvers)}`)

  if (!before.jurisdiction) {
    throw new Error('workspace has no jurisdiction — it is not regulated, and approvers would be meaningless')
  }

  const desired = [
    { approverId: AMNA, role: 'compliance_officer' as const },
    { approverId: ANDRE, role: 'compliance_officer' as const },
  ]

  if (!CONFIRM) {
    console.log(`\nWOULD GRANT (pass --confirm to write):`)
    for (const d of desired) console.log(`  ${d.approverId}  role=${d.role}  granted_by=${ANDRE}`)
    console.log('\nNothing written. This run made no change.')
    return
  }

  // The existing config is passed back UNCHANGED except for approvers.
  const after = await saveComplianceConfig(sb, workspaceId, { ...before, approvers: desired }, ANDRE)
  console.log(`\napprovers AFTER (${after.approvers.length}): ${JSON.stringify(after.approvers)}`)
  if (after.jurisdiction !== before.jurisdiction || after.regulator !== before.regulator) {
    throw new Error('the config CHANGED during an approver-only write — investigate before trusting this row')
  }
  console.log(`jurisdiction unchanged: ${after.jurisdiction} · ${after.regulator}`)

  // What became possible — read-only. Nothing is approved here.
  const { data: pieces } = await sb
    .from('compliance_pieces')
    .select('id, created_by, last_editor_id, status')
    .eq('client_workspace_id', workspaceId)
  const rows = (pieces ?? []) as Array<{ created_by: string; last_editor_id: string | null; status: string }>
  const approvableBy = (uid: string) =>
    rows.filter((p) => p.status === 'draft' && p.created_by !== uid && p.last_editor_id !== uid).length
  const coveredByEither = rows.filter(
    (p) =>
      p.status === 'draft' &&
      desired.some((d) => p.created_by !== d.approverId && p.last_editor_id !== d.approverId),
  ).length

  console.log(`\ndraft pieces: ${rows.filter((p) => p.status === 'draft').length}`)
  console.log(`  Amna may approve  ${approvableBy(AMNA)}`)
  console.log(`  Andre may approve ${approvableBy(ANDRE)}`)
  console.log(`  covered by at least one approver: ${coveredByEither}`)
  console.log(`\nNo piece was approved. A human signs off regulated content, in the product.`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
