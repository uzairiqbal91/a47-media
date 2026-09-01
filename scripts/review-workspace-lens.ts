/**
 * Run the Master Lens review for a workspace, from the command line.
 *
 * ─── Why this exists (ENG-391) ───
 *
 * The review has two triggers: `auto`, which fires when a Master Lens is GENERATED, and
 * `on_demand`, a button on the workspace Brand page. Both are fine for a lens made from now on, and
 * neither reaches a lens that already existed when the feature shipped.
 *
 * Measured 2026-08-31: ten review runs have ever happened, across THREE workspaces. Fifteen others
 * have never been reviewed at all — including Daman Markets, the client whose complaint ENG-391 was
 * opened for, whose lens was built the day before the reviewer's first run.
 *
 * A feature that only ever inspects new lenses cannot find a fault in an old one, and every fault
 * it would find is being inherited by every piece that client publishes today.
 *
 *   npx tsx scripts/review-workspace-lens.ts --workspace "Daman Markets (prod)"
 *   npx tsx scripts/review-workspace-lens.ts --list          # who has never been reviewed
 *
 * Costs one Opus 5 call per workspace. Advisory only: the review never blocks generation or
 * promotion, and a failure is recorded rather than propagated (R24).
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { runLensReview } from '../src/lib/clients/lens-review-engine'
import { assembleLensText } from '../src/lib/lens/lens-assembly'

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

async function list(): Promise<void> {
  const { data: workspaces } = await sb.from('client_workspaces').select('id, name').order('name')
  const { data: runs } = await sb.from('lens_review_runs').select('client_workspace_id')
  const reviewed = new Set((runs ?? []).map((r) => (r as { client_workspace_id: string }).client_workspace_id))

  console.log('workspace                                reviewed?')
  for (const w of (workspaces ?? []) as Array<{ id: string; name: string }>) {
    console.log(`  ${w.name.padEnd(38)} ${reviewed.has(w.id) ? 'yes' : 'NEVER'}`)
  }
  const never = (workspaces ?? []).filter((w) => !reviewed.has((w as { id: string }).id)).length
  console.log(`\n${never} of ${workspaces?.length ?? 0} workspaces have never had their Master Lens reviewed.`)
}

async function review(name: string): Promise<void> {
  const { data: ws } = await sb.from('client_workspaces').select('id, name').eq('name', name).single()
  if (!ws) throw new Error(`workspace "${name}" not found — try --list`)
  const workspaceId = (ws as { id: string }).id

  const { data: lens } = await sb
    .from('lenses').select('id').eq('client_workspace_id', workspaceId)
    .eq('lens_type', 'master').is('archived_at', null).single()
  if (!lens) throw new Error(`no master lens for "${name}"`)
  const lensId = (lens as { id: string }).id

  const { data: version } = await sb
    .from('lens_versions')
    .select('id, version_number, json_payload, lens_type')
    .eq('lens_id', lensId).eq('is_current', true).single()
  if (!version) throw new Error(`no current lens version for "${name}"`)

  const markdown = assembleLensText(version as never, '')
  console.log(`${name}: master lens v${(version as { version_number: number }).version_number}, ${markdown.length} chars`)
  console.log('running the review (Opus 5, up to ~5 min)…\n')

  const result = await runLensReview(sb, {
    workspaceId,
    lensId,
    lensVersionId: (version as { id: string }).id,
    masterLensMarkdown: markdown,
    trigger: 'on_demand',
  })

  if (result.status !== 'ok') {
    console.log(`status: ${result.status}`)
    if (result.status === 'failed') console.log(`reason: ${result.reason}`)
    process.exit(1)
  }

  console.log(`${result.findings.length} finding(s):\n`)
  for (const f of result.findings) {
    console.log(`  [${f.category}] ${f.summary}`)
    for (const ev of f.evidence) console.log(`      ${ev.source}: "${ev.quote.slice(0, 150)}"`)
    if (f.proposedRewrite) console.log(`      → proposed: "${f.proposedRewrite.slice(0, 150)}"`)
    console.log('')
  }
}

const i = process.argv.indexOf('--workspace')
const main = process.argv.includes('--list') ? list() : i === -1
  ? Promise.reject(new Error('usage: --workspace "<name>" | --list'))
  : review(process.argv[i + 1])
main.catch((e: Error) => { console.error(e.message); process.exit(1) })
