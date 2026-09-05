/**
 * ENG-466 — the tier-1 outlet review sheet an AM can actually act on.
 *
 * ENG-339 makes a client's CONFIRMED tier-1 outlets raise a source's authority in research
 * ranking. Measured on production 2026-08-31: 12 of 13 populated lists still say `INFERRED`, so
 * the feature affects one client. The lists are already drafted by the seeder; they need reading
 * and deciding, not writing.
 *
 * ─── Why this is a sheet and not a "please confirm these" message ───
 *
 * **Every inferred list carries the same seeder template line**, some variant of:
 *
 *   "Global wire services (always tier-1): Reuters, Associated Press, Agence France-Presse, Bloomberg"
 *
 * An AM who clicks confirm without editing therefore rubber-stamps precisely the global masthead
 * tier list ENG-335 R8/KD3 bans — and it is WORSE than us imposing it directly, because the
 * confirmation model then records it as the client's own choice and the ranker honours it.
 *
 * So this sheet flags what needs a decision and refuses to recommend one. It never says a line is
 * wrong: a client may legitimately declare Reuters. It says a human has not yet chosen it.
 *
 * ─── Read-only ───
 *
 * Reads guidelines and workspaces. Writes nothing to any database. Output is a markdown file.
 *
 *   npx tsx scripts/eng466-tier1-review-sheet.ts [--out=path.md] [--include-test]
 */
import { readFileSync, writeFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { isConfirmedMarker } from '@/lib/brand/guideline-source-minimum'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const FIELD_KEY = 'section_9.region_specific_tier1_sources'

/**
 * Outlets whose presence in a DECLARED list means a human should look, because honouring them
 * would reproduce the global tier list ENG-335 bans.
 *
 * This is deliberately NOT a blocklist and must never become one. A Gulf publisher may genuinely
 * treat Reuters as tier-1 for wire copy, and that is their call to make. The flag says "a person
 * has not chosen this yet", never "this is wrong".
 */
const GLOBAL_MASTHEADS = [
  'Reuters', 'Associated Press', 'Agence France-Presse', 'AFP', 'Bloomberg',
  'Wall Street Journal', 'New York Times', 'Washington Post', 'Financial Times',
  'BBC', 'The Guardian', 'The Economist', 'CNN', 'NPR', 'Politico',
]

/** The seeder's own phrasing. Its presence is the strongest signal the list was never edited. */
const TEMPLATE_MARKERS = [/always tier-1/i, /wire services/i, /global tier-1/i]

function flagsFor(line: string): string[] {
  const flags: string[] = []
  if (TEMPLATE_MARKERS.some((re) => re.test(line))) flags.push('SEEDER TEMPLATE')
  const found = GLOBAL_MASTHEADS.filter((m) => line.includes(m))
  if (found.length > 0) flags.push(`global: ${found.join(', ')}`)
  return flags
}

async function main() {
  const args = process.argv.slice(2)
  const out = args.find((a) => a.startsWith('--out='))?.split('=')[1]
    ?? 'docs/analysis/2026-09-01-eng466-tier1-review-sheet.md'
  const includeTest = args.includes('--include-test')

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )

  const { data: guidelines } = await supabase
    .from('editorial_guideline_versions')
    .select('json_payload, editorial_guideline_id')
    .eq('is_current', true)
    .is('archived_at', null)

  const { data: links } = await supabase.from('editorial_guidelines').select('id, client_workspace_id')
  const { data: workspaces } = await supabase
    .from('client_workspaces')
    .select('id, name, is_test')

  const wsById = new Map((workspaces ?? []).map((w) => [(w as { id: string }).id, w as { id: string; name: string; is_test: boolean }]))
  const wsForGuideline = new Map(
    (links ?? []).map((l) => [(l as { id: string }).id, (l as { client_workspace_id: string }).client_workspace_id]),
  )

  // Output volume separates a live client from a workspace someone made once. A workspace with no
  // current output has no research runs for a confirmation to affect, so asking an AM to review it
  // spends their attention on nothing.
  const { data: outputs } = await supabase
    .from('content_outputs')
    .select('client_workspace_id')
    .eq('is_current', true)
  const outputCount = new Map<string, number>()
  for (const row of outputs ?? []) {
    const id = (row as { client_workspace_id: string | null }).client_workspace_id
    if (id) outputCount.set(id, (outputCount.get(id) ?? 0) + 1)
  }

  type Row = {
    workspace: string; isTest: boolean; outputs: number
    marker: string; value: string; confirmed: boolean
  }
  const rows: Row[] = []
  for (const g of guidelines ?? []) {
    const payload = (g as { json_payload: Record<string, unknown> }).json_payload
    const sections = (payload?.sections ?? {}) as Record<string, { fields?: Record<string, { value?: string; marker?: string }> }>
    const field = sections.section_9?.fields?.[FIELD_KEY]
    if (!field?.value) continue
    const wsId = wsForGuideline.get((g as { editorial_guideline_id: string }).editorial_guideline_id)
    const ws = wsId ? wsById.get(wsId) : undefined
    if (!ws) continue
    rows.push({
      workspace: ws.name,
      isTest: ws.is_test,
      outputs: outputCount.get(ws.id) ?? 0,
      marker: field.marker ?? 'INFERRED',
      value: field.value,
      confirmed: isConfirmedMarker(field.marker),
    })
  }

  // A workspace earns a place on an AM's desk by being a live client: not flagged test, not named
  // like a sandbox, and actually producing work.
  const looksLikeSandbox = (name: string) => /test|^xyz|^zz |^asad|^new york times$/i.test(name)
  const actionable = rows.filter((r) => !r.confirmed && !r.isTest && !looksLikeSandbox(r.workspace) && r.outputs > 0)
  const skipped = rows.filter((r) => !actionable.includes(r) && !r.confirmed)
  const done = rows.filter((r) => r.confirmed)
  const sheet = includeTest ? rows.filter((r) => !r.confirmed) : actionable

  const md: string[] = []
  md.push('# Tier-1 outlet review sheet — ENG-466')
  md.push('')
  md.push(`*Generated ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC from production by \`scripts/eng466-tier1-review-sheet.ts\`. Read-only.*`)
  md.push('')
  md.push('## What you are deciding')
  md.push('')
  md.push('Each client below has a **draft** list of the outlets we treat as most authoritative for')
  md.push('their beat. The draft was written by the seeder, **not by anyone who spoke to the client**.')
  md.push('')
  md.push('Confirming a list makes it real: those outlets get ranked higher when we research that')
  md.push("client's stories. An unconfirmed list is ignored entirely, which is why nothing has changed yet.")
  md.push('')
  md.push('**Please edit before confirming.** Every draft carries a line the seeder adds to all of them —')
  md.push('some version of *"Global wire services (always tier-1): Reuters, Associated Press, AFP,')
  md.push('Bloomberg"*. Confirming that unread tells the system this client chose the big global wires as')
  md.push('their top authorities. For a Gulf or South Asian publisher that quietly outranks the local')
  md.push('outlets who actually know the story. **If the client did choose them, keep the line — the flag')
  md.push('means "nobody has decided this yet", not "this is wrong".**')
  md.push('')
  // ENG-466 review round 1: the first sheet carried a checkbox on every row, including section
  // headings, and never said what ticking one meant. Reviewers read it both ways -- one ticked a
  // heading intending the whole section, and applied literally that declared NOTHING for the client
  // with the strongest list on the sheet. Stating the rule costs two lines and removes the guess.
  md.push('**What a tick means: keep THIS LINE.** A tick on a section heading keeps the heading and')
  md.push('nothing else, so tick each outlet line you want kept. Leave a line unticked to drop it.')
  md.push('')
  md.push(`## ${sheet.length} client${sheet.length === 1 ? '' : 's'} to review`)
  md.push('')

  for (const r of sheet) {
    md.push(`### ${r.workspace}`)
    md.push('')
    md.push(`*Marker: \`${r.marker}\` · ${r.outputs} pieces produced*`)
    md.push('')
    md.push('| Keep | Line as drafted | Needs a decision |')
    md.push('| -- | -- | -- |')
    for (const raw of r.value.split('\n')) {
      const line = raw.trim()
      if (!line) continue
      const flags = flagsFor(line)
      const cell = line.replace(/\|/g, '\\|').replace(/\*\*/g, '')
      md.push(`| ☐ | ${cell} | ${flags.length ? `**${flags.join(' · ')}**` : '' } |`)
    }
    md.push('')
  }

  if (done.length > 0) {
    md.push('## Already confirmed')
    md.push('')
    for (const r of done) md.push(`- **${r.workspace}** — \`${r.marker}\` — ${r.value.trim().slice(0, 120)}`)
    md.push('')
  }

  md.push('## Not on this sheet, and why')
  md.push('')
  md.push('Sandbox and empty workspaces are excluded — a workspace producing no work has no research')
  md.push('runs for a confirmation to affect, so reviewing it spends attention on nothing.')
  md.push('')
  for (const r of skipped) {
    const why = r.isTest ? 'flagged test' : r.outputs === 0 ? 'no output' : 'sandbox name'
    md.push(`- ${r.workspace} — ${why}`)
  }
  md.push('')

  // ─── Never overwrite a sheet a human has filled in ───
  //
  // This writes to a path that is COMMITTED and that AMs mark up by hand. A second run would
  // silently replace their decisions with a fresh blank sheet, and because the regenerated file
  // looks completely normal there is nothing to notice afterwards — the loss is only visible in
  // `git diff`, to someone who thought to look.
  //
  // A tick is the signal, because it is the one mark that cannot be produced by this script.
  let reviewed = false
  try {
    reviewed = readFileSync(out, 'utf8')
      .split('\n')
      .some((l) => /^\|\s*✔\s*\|/.test(l) && !/\|\s*Line as drafted\s*\|/.test(l))
  } catch {
    reviewed = false // no file yet — first run
  }
  if (reviewed && !args.includes('--force')) {
    console.error(`REFUSING TO OVERWRITE: ${out} already carries reviewer ticks.\n`
      + 'Regenerating would destroy them. Write elsewhere with --out=, or pass --force if you\n'
      + 'genuinely mean to discard the review.')
    process.exit(1)
  }

  writeFileSync(out, md.join('\n'))
  console.log(`[eng466] ${rows.length} populated lists · ${done.length} confirmed · `
    + `${sheet.length} on the sheet · ${skipped.length} excluded`)
  console.log(`sheet → ${out}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
