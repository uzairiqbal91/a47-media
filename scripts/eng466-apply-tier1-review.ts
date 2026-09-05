/**
 * ENG-466 — apply the reviewed tier-1 outlet sheet to the six clients' guidelines.
 *
 * The AMs reviewed `docs/analysis/2026-09-01-eng466-tier1-review-sheet.md` and ticked the lines to
 * keep. This transcribes those ticks into `section_9.region_specific_tier1_sources`, which flips
 * the marker to `confirmed by AM` and switches ENG-339's authority boost on for that client.
 *
 * ─── This is a WRITE to live client guidelines. Read this before running it. ───
 *
 * **Dry run by default.** `--apply` is required to write anything, and `--actor-email` is required
 * with it: the actor is stamped into the record as the person vouching for the change, so it must
 * name whoever actually signed the review off. It is not defaulted, because a default would let
 * this script attribute a client-facing decision to someone who never made it.
 *
 * **It goes through `saveGuidelineInPlace`, not raw SQL.** That path holds the optimistic lock
 * (`version` + `is_current`), merges field-by-field instead of replacing the payload, re-renders
 * the markdown the writer actually reads, and runs the marker transition. Writing this field by
 * hand would skip all four — and #759 is the standing reminder of what replacing a guideline
 * payload wholesale costs.
 *
 * **`editSource: 'am_inline'` is a claim, and it is a true one here.** The saver deliberately
 * refuses to let a machine write a confirmation marker: a `system` write may only declare markers
 * that pass `isSystemDeclarableMarker`, and the code says plainly that a machine "may not claim
 * that a human vouched for anything". A human did vouch — the AMs on the sheet, and Andre on the
 * two ambiguous ticks — so this script is a transcription of a human decision, not a substitute
 * for one. That is the entire reason the sheet is committed alongside it: the evidence for the
 * claim is in the repository, next to the code that makes it.
 *
 * ─── What it will not do ───
 *
 *   - It never invents a line. The new value is exactly the ticked lines, in sheet order.
 *   - It skips a field already carrying a confirmation, rather than overwriting a real human's
 *     earlier decision with a sheet that may be older than it.
 *   - It refuses a sheet with no ticks at all, which is what a regenerated blank sheet looks like.
 *   - It touches one field. Every other field in the guideline is untouched by construction,
 *     because the saver merges field-by-field.
 *
 *   npx tsx scripts/eng466-apply-tier1-review.ts                        # dry run
 *   npx tsx scripts/eng466-apply-tier1-review.ts --sheet=other.md       # a different sheet
 *   npx tsx scripts/eng466-apply-tier1-review.ts --apply --actor-email=someone@example.com
 */
import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'
import { Client } from 'pg'

import { confirmedTier1TokensFromPayload, isClientDeclaredOutlet } from '@/lib/ai/client-tier1-outlets'
import { isConfirmedMarker } from '@/lib/brand/guideline-source-minimum'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const DEFAULT_SHEET = 'docs/analysis/2026-09-01-eng466-tier1-review-sheet.md'
const SECTION_ID = 'section_9'
const FIELD_KEY = 'section_9.region_specific_tier1_sources'

/** Probe hosts, only to SHOW the operator what a confirmation would start matching. */
const PROBES = [
  'https://www.bernama.com/x', 'https://www.thestar.com.my/x', 'https://www.malaysiakini.com/x',
  'https://www.freemalaysiatoday.com/x', 'https://www.nst.com.my/x', 'https://www.khaleejtimes.com/x',
  'https://gulfnews.com/x', 'https://www.thenationalnews.com/x', 'https://www.arabnews.com/x',
  'https://www.dawn.com/x', 'https://www.thehindu.com/x', 'https://www.hindustantimes.com/x',
  'https://www.thedailystar.net/x', 'https://indianexpress.com/x', 'https://www.reuters.com/x',
  'https://www.bloomberg.com/x', 'https://apnews.com/x', 'https://www.wam.ae/x',
  'https://www.imf.org/x', 'https://www.eia.gov/x',
]

/**
 * Ticked lines per client, straight out of the sheet.
 *
 * The table's own header row also begins `| ✔ |` — that collision is why it is excluded by its
 * second cell rather than by position. Reading it as a tick once polluted a verification run with
 * a phantom `lineasdrafted` outlet token.
 */
function parseSheet(md: string): Map<string, { ticked: string[]; total: number }> {
  const out = new Map<string, { ticked: string[]; total: number }>()
  for (const block of md.split(/^### /m).slice(1)) {
    const name = block.split('\n')[0]!.trim()
    const ticked: string[] = []
    let total = 0
    for (const line of block.split('\n')) {
      const m = /^\|\s*(✔|☐)\s*\|\s*(.*?)\s*\|/.exec(line)
      if (!m || m[2] === 'Line as drafted') continue
      total++
      if (m[1] === '✔') ticked.push(m[2]!.replace(/\\\|/g, '|'))
    }
    if (total > 0) out.set(name, { ticked, total })
  }
  return out
}

/**
 * Resolve the signing-off human to a user id.
 *
 * ─── Why this reads `auth.users` over Postgres instead of the admin API ───
 *
 * The first version called `supabase.auth.admin.listUsers()` and destructured only `data`,
 * discarding `error`. That API returns **HTTP 500 `unexpected_failure`** on this project, so the
 * script reported *"No user with email <a real address>. The actor must be a real account."* —
 * an infrastructure failure wearing the costume of a user mistake, and the more dangerous kind of
 * wrong because the message is confidently specific.
 *
 * Two lessons are baked in here. The lookup now goes over the same `SUPABASE_DB_URL` connection
 * the other scripts in this directory use, which works; and **"the lookup failed" and "the user
 * does not exist" are reported as different things**, because conflating them is what sent
 * somebody hunting for a typo in an address that was correct all along.
 */
async function resolveActor(email: string): Promise<{ userId: string; displayName: string | null }> {
  const dsn = process.env.SUPABASE_DB_URL
  if (!dsn) {
    console.error('SUPABASE_DB_URL is not set — cannot resolve the actor. This is a setup problem,\n'
      + 'not a problem with the email you passed.')
    process.exit(1)
  }
  const client = new Client({ connectionString: dsn })
  try {
    await client.connect()
    const res = await client.query<{ id: string; email: string; name: string | null }>(
      // Prefer the account's real name over the profile nickname: this string is the audit
      // record of who vouched for a client-facing decision, and 'pengu' identifies nobody.
      `select u.id, u.email,
              coalesce(u.raw_user_meta_data->>'full_name', p.display_name, p.name, u.email) as name
         from auth.users u left join public.publishers p on p.id = u.id
        where lower(u.email) = lower($1)`,
      [email],
    )
    if (res.rows.length === 0) {
      console.error(`The lookup succeeded and returned no account for ${email}.\n`
        + 'Check the address — several similar accounts exist on this project.')
      process.exit(1)
    }
    if (res.rows.length > 1) {
      console.error(`${res.rows.length} accounts share ${email}. Refusing to guess which one vouched.`)
      process.exit(1)
    }
    const row = res.rows[0]!
    return { userId: row.id, displayName: row.name }
  } catch (err) {
    // Distinct from "no such user", deliberately. See the docblock.
    console.error(`Could not reach the account directory to resolve ${email}: `
      + `${err instanceof Error ? err.message : String(err)}\n`
      + 'This is a lookup failure, NOT a statement that the account is missing. Nothing was written.')
    process.exit(1)
  } finally {
    await client.end().catch(() => {})
  }
}

async function main() {
  const args = process.argv.slice(2)
  const apply = args.includes('--apply')
  const actorEmail = args.find((a) => a.startsWith('--actor-email='))?.split('=')[1]
  // Overridable so the no-ticks guard can be exercised against a regenerated sheet
  // without touching the reviewed one.
  const sheetPath = args.find((a) => a.startsWith('--sheet='))?.split('=')[1] ?? DEFAULT_SHEET

  if (apply && !actorEmail) {
    console.error('--apply requires --actor-email=<the person who signed off the review>.\n'
      + 'The actor is stamped into the record as who vouched for this change; defaulting it would\n'
      + 'attribute a client-facing decision to someone who never made it.')
    process.exit(1)
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )

  const sheet = parseSheet(readFileSync(sheetPath, 'utf8'))
  const totalTicks = [...sheet.values()].reduce((n, s) => n + s.ticked.length, 0)
  if (totalTicks === 0) {
    console.error(`${sheetPath} carries no ticks. That is what a regenerated, unreviewed sheet looks\n`
      + 'like — refusing rather than blanking six clients\' lists.')
    process.exit(1)
  }

  let actor: { userId: string; displayName: string | null } | null = null
  if (apply) {
    actor = await resolveActor(actorEmail!)
    console.log(`[actor] ${actor.displayName} <${actorEmail}> ${actor.userId}\n`)
  }

  console.log(apply ? '=== APPLYING ===\n' : '=== DRY RUN — nothing will be written ===\n')

  let applied = 0, skipped = 0, failed = 0
  for (const [wsName, { ticked, total }] of sheet) {
    const { data: wsRows } = await supabase
      .from('client_workspaces').select('id, name').eq('name', wsName)
    const ws = (wsRows ?? [])[0] as { id: string; name: string } | undefined
    if (!ws) { console.log(`SKIP ${wsName} — no workspace with that exact name`); skipped++; continue }

    const { data: gRows } = await supabase
      .from('editorial_guidelines').select('id').eq('client_workspace_id', ws.id)
    const guidelineId = (gRows ?? [])[0] as { id: string } | undefined
    if (!guidelineId) { console.log(`SKIP ${wsName} — no editorial guideline`); skipped++; continue }

    const { data: vRows } = await supabase
      .from('editorial_guideline_versions')
      .select('id, version, json_payload')
      .eq('editorial_guideline_id', guidelineId.id).eq('is_current', true).limit(1)
    const version = (vRows ?? [])[0] as
      { id: string; version: number; json_payload: Record<string, unknown> } | undefined
    if (!version) { console.log(`SKIP ${wsName} — no current version`); skipped++; continue }

    const sections = (version.json_payload?.sections ?? {}) as
      Record<string, { fields?: Record<string, { value?: string; marker?: string }> }>
    const field = sections[SECTION_ID]?.fields?.[FIELD_KEY]
    if (!field) { console.log(`SKIP ${wsName} — field absent`); skipped++; continue }

    // Never overwrite a confirmation a human already made through the product. That decision may
    // be newer than this sheet, and this script has no way to tell.
    if (isConfirmedMarker(field.marker)) {
      console.log(`SKIP ${wsName} — already '${field.marker}', not overwriting a live confirmation`)
      skipped++; continue
    }

    const nextValue = ticked.join('\n')
    const preview = { sections: { [SECTION_ID]: { fields: {
      [FIELD_KEY]: { value: nextValue, marker: 'confirmed by AM' } } } } }
    const tokens = confirmedTier1TokensFromPayload(preview)
    const matches = PROBES.filter((p) => isClientDeclaredOutlet(p, tokens)).map((h) => new URL(h).hostname)

    console.log(`\n── ${wsName}`)
    console.log(`   marker      ${field.marker} → confirmed by AM`)
    console.log(`   lines       ${ticked.length} kept of ${total}`)
    console.log(`   outlets     ${tokens.size} tokens · would match: ${matches.join(', ') || '(none)'}`)
    if (tokens.size === 0 || matches.length === 0) {
      console.log('   ⚠ this confirmation would match NOTHING — check the ticks before applying')
    }

    if (!apply) continue

    const result = await saveGuidelineInPlace(supabase, {
      versionId: version.id,
      jsonPayloadPatch: { sections: { [SECTION_ID]: { fields: {
        [FIELD_KEY]: { value: nextValue } } } } } as never,
      expectedVersion: version.version,
      // A human reviewed the sheet; this transcribes their decision. The saver forbids a `system`
      // write from claiming confirmation, and that guard is correct — see the file docblock.
      editSource: 'am_inline',
      actor,
    })

    if (result.status === 'ok') {
      const dropped = result.droppedKeys.filter((d) => d.reason !== 'read_only')
      if (dropped.length > 0) {
        console.log(`   ✗ FAILED — patch keys dropped: ${JSON.stringify(dropped)}`); failed++
      } else {
        console.log(`   ✓ saved, version ${version.version} → ${result.newVersion}`); applied++
      }
    } else {
      console.log(`   ✗ FAILED — ${JSON.stringify(result)}`); failed++
    }
  }

  console.log(`\n${apply ? 'applied' : 'would apply'}: ${apply ? applied : sheet.size - skipped}`
    + ` · skipped: ${skipped} · failed: ${failed}`)
  if (!apply) console.log('\nRe-run with --apply --actor-email=<you> to write.')
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
