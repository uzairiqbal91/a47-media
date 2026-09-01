/**
 * Resync Daman Markets' editorial guideline to the Master Lens as it stands today.
 *
 * ─── ALREADY RUN. 2026-08-31, produced guideline v3. ───
 *
 * Kept as the record of what was done to a live client's rulebook, not as a tool to reach for.
 * `--apply` is not idempotent: it drafts from the model afresh, so a second run writes a v4 that
 * differs from v3 in the same handful of inferred fields. Read the outcome below before re-running.
 *
 *   122 -> 127 fields   0 removed   7/7 confirmed byte-identical   competitors intact
 *
 * ─── Why it existed ───
 *
 * Daman's guideline was v2, generated 2026-08-04, and had never been regenerated. The lens had
 * moved to v5 (ENG-464 / #753). `enqueueGuidelineRegen` is the follow-on a save route runs to close
 * that gap, and neither the lens-review Apply path nor #753's script calls it — so the rulebook was
 * still built from a lens nobody had been writing to for four weeks.
 *
 * ─── Why it is a MERGE and not `regenerateEditorialGuideline` ───
 *
 * A regeneration inserts a freshly drafted payload as the WHOLE document, carrying forward only
 * `CARRIED_RESEARCH_FIELDS` — six research-owned keys in §17/§20, and only when confirmed. Two
 * things make that destructive here, and the second one is the surprise:
 *
 * 1. Seven fields carry a confirmed marker, and four are the §15 rules that enforce on published
 *    articles: "Never make price predictions…", "Never guarantee returns", "Do not write a source
 *    list at the end…", and the 20-word sentence / 48-word paragraph / 28-word bullet / 600-word
 *    limits. Those are a regulated broker's compliance rules, negotiated and typed by a human. A
 *    same-meaning paraphrase of a §15 rule was MEASURED to move enforcement behaviour by 28
 *    percentage points. `section_9.min_independent_sources` is confirmed too and is an enforced
 *    floor, not a preference.
 *
 * 2. The generator was slimmed at some point around 2026-08-09 — see `mergeDraftIntoExisting`.
 *    Daman's document has 122 fields; today's draft returns 23. A rebuild would have deleted about
 *    a hundred of them.
 *
 * So this overlays the draft onto the existing document instead: confirmed fields are never
 * touched, an empty draft value never erases a full one, and nothing is ever removed. The run
 * asserts all three before it writes and aborts if any fails.
 *
 * ─── One write, no window ───
 *
 * This composes the same building blocks `regenerateEditorialGuideline` uses rather than calling it
 * and patching afterwards. Calling it would make the model's §15 wording CURRENT for as long as the
 * follow-up UPDATE takes, and Daman generated 48 articles in the last 24 hours. The corrected
 * payload is assembled first and goes in through `insertGuidelineVersion`'s atomic
 * `replace_current_editorial_guideline_version`, so no reader ever sees the uncorrected draft.
 *
 *   npx tsx scripts/resync-daman-guideline.ts --dry
 *   npx tsx scripts/resync-daman-guideline.ts --apply
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync } from 'node:fs'

import { getCurrentLensVersion, getMasterLensMarkdown } from '../src/lib/clients/lens-persistence'
import { generateEditorialGuidelineDraft } from '../src/lib/clients/editorial-guideline-seeder'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '../src/lib/clients/editorial-guideline-schema'
import { buildBrandResearchForWorkspace } from '../src/lib/clients/build-brand-research'
import {
  getCurrentGuidelineVersion,
  insertGuidelineVersion,
  upsertEditorialGuideline,
} from '../src/lib/clients/editorial-guideline-persistence'
import { isConfirmedMarker } from '../src/lib/brand/guideline-source-minimum'
import type { EditorialGuidelinePayload } from '../src/lib/clients/editorial-guideline-types'

const WORKSPACE_NAME = 'Daman Markets (prod)'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const sb: SupabaseClient = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
)

type Field = { value?: unknown; marker?: unknown }
const fieldsOf = (p: EditorialGuidelinePayload | null | undefined): Map<string, Field> => {
  const out = new Map<string, Field>()
  for (const section of Object.values(p?.sections ?? {})) {
    for (const [key, field] of Object.entries(section?.fields ?? {})) out.set(key, field as Field)
  }
  return out
}
const sectionOf = (key: string) => key.split('.')[0]

/** Null, absent, an empty/whitespace string, an empty array, or an empty object. */
function isEmptyValue(v: unknown): boolean {
  if (v === null || v === undefined) return true
  if (typeof v === 'string') return v.trim() === ''
  if (Array.isArray(v)) return v.length === 0
  if (typeof v === 'object') return Object.keys(v as object).length === 0
  return false
}

/**
 * Overlay the fresh draft ONTO the existing guideline. Never replace it, never remove a field.
 *
 * ─── Why this is a merge and not a rebuild ───
 *
 * A rebuild inserts the draft as the whole payload, and that is destructive HERE for a reason
 * neither the code nor the ticket says out loud. Measured across every live workspace on
 * 2026-08-31: every guideline generated on or before 2026-08-09 carries 122 fields across 23
 * sections, and every one generated after carries 15-20 across 7-8. The generator was slimmed.
 * Daman's is a 122-field document from 08-04; today's draft returns 23 fields.
 *
 * So a plain regeneration — including the product's own Refresh button — would DELETE about 100
 * fields from a live client: §6's headline and sentence/paragraph limits, §7's publishing windows,
 * §11 image rules, §12 translation, §13 social, §14 escalation contacts, §16 visual identity and
 * the appendices' SLAs. 91 of the 122 hold real content.
 *
 * That reframes the gap this script was written to close. The lens-save regeneration never firing
 * for Daman is the only reason its guideline is still complete; running it would have been the
 * damaging act, not the omission.
 *
 * ─── The rule ───
 *
 *   - a field a human CONFIRMED is never touched (the §15 compliance rules, the source minimum)
 *   - a field the draft covers is refreshed from the draft
 *   - a field the draft does not cover is left exactly as it is
 *   - nothing is ever removed
 */
function mergeDraftIntoExisting(
  previous: EditorialGuidelinePayload,
  fresh: EditorialGuidelinePayload,
): { payload: EditorialGuidelinePayload; refreshed: string[]; preserved: string[]; added: string[] } {
  const sections: EditorialGuidelinePayload['sections'] = {}
  for (const [id, section] of Object.entries(previous.sections ?? {})) {
    sections[id] = { ...section, fields: { ...(section?.fields ?? {}) } } as (typeof sections)[string]
  }

  const priorFields = fieldsOf(previous)
  const refreshed: string[] = []
  const added: string[] = []
  const preserved = [...priorFields].filter(([, f]) => isConfirmedMarker(f.marker)).map(([k]) => k)

  for (const [key, draftField] of fieldsOf(fresh)) {
    const prior = priorFields.get(key)
    // The human's word wins. The marker travels with the value, or the operator is asked to
    // re-confirm work they already did.
    if (prior && isConfirmedMarker(prior.marker)) continue

    // AN EMPTY DRAFT VALUE NEVER ERASES A FULL ONE.
    //
    // `section_17.competitors` is why. It holds six names from a paid deep-research pass, it is
    // `INFERRED_NEEDS_VALIDATION` so `carryConfirmedResearchFields` does not carry it, and this
    // workspace has no stored brand research for the draft to rebuild it from — so the draft
    // returns `[]` and the merge would write the erasure. `guideline-research.ts` says it plainly:
    // findings live in exactly one place, the previous guideline version, and regenerating over
    // them destroys them with nothing to restore from. "The model had nothing to say" and "the
    // answer is nothing" are different, and only the second one may overwrite.
    if (isEmptyValue(draftField.value) && !isEmptyValue(prior?.value)) continue

    const section = sectionOf(key)
    sections[section] = {
      ...(sections[section] ?? {}),
      fields: {
        ...(sections[section]?.fields ?? {}),
        [key]: { value: draftField.value, marker: draftField.marker },
      },
    } as (typeof sections)[string]
    ;(prior ? refreshed : added).push(key)
  }

  return { payload: { ...previous, ...fresh, sections }, refreshed, preserved, added }
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply')
  if (!apply && !process.argv.includes('--dry')) {
    console.log('usage: --dry | --apply')
    process.exit(1)
  }

  const { data: ws } = await sb
    .from('client_workspaces')
    .select('id, name, am_user_id, editorial_owner_name, interview_date, primary_beats, sample_inputs, archived_at, is_test')
    .eq('name', WORKSPACE_NAME)
    .single()
  if (!ws) throw new Error(`workspace "${WORKSPACE_NAME}" not found`)
  const w = ws as Record<string, unknown>
  if (w.archived_at) throw new Error('workspace is archived — refusing to write')
  const workspaceId = w.id as string

  // ─── The lens this rebuilds from ───
  const lens = await getCurrentLensVersion(sb, { workspaceId, lensType: 'master' })
  if (!lens) throw new Error('no current master lens version')
  const masterLensMarkdown = getMasterLensMarkdown({
    lens_type: 'master',
    json_payload: lens.jsonPayload,
  })
  if (!masterLensMarkdown) throw new Error('current master lens carries no document')

  // ─── The context the draft is written from. Read exactly as `regenerateEditorialGuideline`
  //     reads it, and PRINTED, so an empty input is visible before the model call rather than
  //     inferred afterwards from a thinner guideline. ───
  const { data: interviewRow } = await sb
    .from('client_interviews')
    .select('transcript, captured_answers')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const interview = (interviewRow as { transcript: string | null; captured_answers: unknown } | null)
    ?? { transcript: null, captured_answers: null }
  const research = await buildBrandResearchForWorkspace(sb, workspaceId)

  const previousVersion = await getCurrentGuidelineVersion(sb, { workspaceId })
  if (!previousVersion) throw new Error('no current guideline version to resync')
  const previous = previousVersion.json_payload as unknown as EditorialGuidelinePayload

  const priorFields = fieldsOf(previous)
  const confirmedKeys = [...priorFields].filter(([, f]) => isConfirmedMarker(f.marker)).map(([k]) => k)

  console.log(`workspace        ${WORKSPACE_NAME} (${workspaceId})${w.is_test ? '  [IS_TEST]' : ''}`)
  console.log(`lens             v${lens.versionNumber}, ${masterLensMarkdown.length} chars`)
  console.log(`guideline now    v${previousVersion.version_number}, ${priorFields.size} fields`)
  console.log(`sample inputs    ${Array.isArray(w.sample_inputs) ? (w.sample_inputs as unknown[]).length : 0}`)
  console.log(`interview        transcript=${interview.transcript ? `${interview.transcript.length} chars` : 'none'}, answers=${interview.captured_answers ? 'present' : 'none'}`)
  console.log(`brand research   ${research ? 'present' : 'none'}`)
  console.log(`confirmed fields ${confirmedKeys.length} — these must survive verbatim:`)
  for (const k of confirmedKeys) console.log(`                   ${k}`)
  console.log()

  if (confirmedKeys.length === 0) {
    throw new Error('ABORT — no confirmed fields found. Expected 7; the payload shape moved.')
  }

  // ─── Draft ───
  console.log('drafting from the current lens (60-90s model call)…')
  const result = await generateEditorialGuidelineDraft(sb, {
    workspaceId,
    masterLensMarkdown,
    sampleInputs: w.sample_inputs ?? [],
    lensInterview: { transcript: interview.transcript, answers: interview.captured_answers },
    clientMetadata: {
      name: w.name,
      am_user_id: w.am_user_id ?? null,
      editorial_owner_name: w.editorial_owner_name ?? null,
      interview_date: w.interview_date ?? null,
      primary_beats: w.primary_beats ?? [],
    },
    // No session user: this is a maintenance run, and naming a person would put their id against a
    // change they did not make. `editorial_guideline_versions.created_by` is nullable and null is a
    // value it genuinely holds (same call as ENG-464 made for `lens_versions.created_by`).
    createdByUserId: null as unknown as string,
    research,
    sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
  })
  if (result.status !== 'ok') {
    console.error('DRAFT FAILED:', JSON.stringify(result))
    process.exit(1)
  }

  // ─── Merge onto the existing document ───
  //
  // No `carryConfirmedResearchFields` call here, deliberately. It exists to lift confirmed §17/§20
  // fields OUT of the previous version and INTO a fresh payload that is about to replace it. This
  // merge starts FROM the previous version and skips every confirmed key, so the carry would be a
  // no-op writing values that are already in place. Verified against the live run: it reported 0
  // carried fields while all 7 confirmed fields survived byte-identical.
  const { payload, refreshed, preserved, added: newKeys } = mergeDraftIntoExisting(previous, result.payload)

  // ─── Prove the restore actually held, before writing anything ───
  const finalFields = fieldsOf(payload)
  const broken: string[] = []
  for (const key of confirmedKeys) {
    const before = priorFields.get(key)
    const after = finalFields.get(key)
    if (
      JSON.stringify(after?.value ?? null) !== JSON.stringify(before?.value ?? null) ||
      after?.marker !== before?.marker
    ) {
      broken.push(key)
    }
  }
  if (broken.length > 0) {
    console.error(`ABORT — ${broken.length} confirmed field(s) did not survive the restore:`)
    for (const k of broken) console.error(`  ${k}`)
    process.exit(1)
  }

  // ─── What actually changed ───
  const changed: string[] = []
  const added: string[] = []
  for (const [key, after] of finalFields) {
    const before = priorFields.get(key)
    if (!before) { added.push(key); continue }
    if (JSON.stringify(after.value ?? null) !== JSON.stringify(before.value ?? null)) changed.push(key)
  }
  const removed = [...priorFields.keys()].filter((k) => !finalFields.has(k))

  // NOTHING may be removed. A merge that drops a field is a rebuild wearing a merge's name, and on
  // this document that is ~100 fields of a live client's rulebook.
  if (removed.length > 0) {
    console.error(`\nABORT — the merge would remove ${removed.length} field(s). It must only add or refresh.`)
    for (const k of removed) console.error(`  ${k}`)
    process.exit(1)
  }

  console.log(`\npreserved (confirmed) ${preserved.length} — verified byte-identical`)
  console.log(`refreshed from lens  ${refreshed.length}`)
  console.log(`fields changed       ${changed.length}`)
  console.log(`fields added         ${added.length}${added.length ? ': ' + added.join(', ') : ''}`)
  console.log(`fields removed       ${removed.length}`)
  console.log(`total fields         ${priorFields.size} -> ${finalFields.size}`)

  console.log('\n─── the values that actually change ───')
  for (const key of changed) {
    const before = JSON.stringify(priorFields.get(key)?.value ?? null)
    const after = JSON.stringify(finalFields.get(key)?.value ?? null)
    console.log(`\n  ${key}`)
    console.log(`    was: ${before.slice(0, 220)}`)
    console.log(`    now: ${after.slice(0, 220)}`)
  }

  writeFileSync(
    process.env.RESYNC_OUT ?? '/tmp/daman-guideline-proposed.json',
    JSON.stringify({ changed, added, removed, preserved, refreshed, newKeys, payload }, null, 2),
  )
  console.log(`\nproposed payload -> ${process.env.RESYNC_OUT ?? '/tmp/daman-guideline-proposed.json'}`)

  if (!apply) {
    console.log('\nDRY RUN — nothing written. Re-run with --apply.')
    return
  }

  const guideline = await upsertEditorialGuideline(sb, {
    workspaceId,
    createdByUserId: null as unknown as string,
  })
  const version = await insertGuidelineVersion(sb, {
    guidelineId: guideline.id,
    jsonPayload: payload as unknown as Record<string, unknown>,
    createdByUserId: null as unknown as string,
  })
  console.log(`\nsaved: guideline v${version.version_number} (${version.id}) — now current`)
}

main().catch((e: Error) => {
  console.error(e.message)
  process.exit(1)
})
