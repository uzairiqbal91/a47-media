/**
 * ENG-404 U9 step 1 — the PRE-FLIP CENSUS, and the re-render diff that makes it decidable.
 *
 * READ-ONLY BY DEFAULT. Pass `--apply` to perform the one-time re-render (U9 step 2).
 *
 * ─── Why this has to run before the reader switch ───
 *
 * U9 makes the writer read the LATEST SAVED guideline version instead of the last approved one.
 * That is the fix for "I edited the guideline and nothing happened". It is also, on the day it
 * deploys, a bulk publish: every forgotten draft in the estate becomes live at once, without anyone
 * choosing that. So the estate gets counted and worked to zero — or explicitly accepted, workspace
 * by workspace — before the switch, not after.
 *
 * ─── The second problem this finds, which the count alone would miss ───
 *
 * `rendered_markdown` and `rendered_generation_markdown` are written AT APPROVAL. A row edited after
 * approval still carries its approval-time render. Switch the readers to latest-saved without
 * re-rendering and the writer serves approval-time text under a live stamp — which recreates the
 * exact invisible-dead-edit bug U9 exists to kill, one layer down. So this script re-renders each
 * current payload IN MEMORY and diffs it against what is stored: a workspace whose stored render
 * already matches its payload needs nothing, and one that differs is named with the size of the gap.
 *
 * Usage:
 *   npx tsx scripts/eng404-guideline-liveness-census.ts            # report only
 *   npx tsx scripts/eng404-guideline-liveness-census.ts --apply    # re-render the drifted rows
 */
import { createClient } from '@supabase/supabase-js'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import { renderGuidelineMarkdown } from '@/lib/clients/editorial-guideline-markdown-renderer'
import { renderGuidelineGenerationMarkdown } from '@/lib/clients/editorial-guideline-generation-view'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

const APPLY = process.argv.includes('--apply')

type Row = {
  id: string
  version: number
  version_number: number
  version_at_approval: number | null
  is_approved: boolean
  json_payload: EditorialGuidelinePayload
  rendered_markdown: string | null
  rendered_generation_markdown: string | null
  editorial_guideline_id: string
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY required')
  const client = createClient(url, key)

  const { data: versions, error } = await client
    .from('editorial_guideline_versions')
    .select(
      'id, version, version_number, version_at_approval, is_approved, json_payload, rendered_markdown, rendered_generation_markdown, editorial_guideline_id',
    )
    .eq('is_current', true)
    .is('archived_at', null)
  if (error) throw new Error(`version read failed: ${error.message}`)

  // Workspace identity + whether it is even reachable. An ARCHIVED workspace cannot generate, so its
  // draft can never reach a writer — counting it as a risk would inflate the census with rows nobody
  // needs to decide about.
  const { data: guidelines, error: gErr } = await client
    .from('editorial_guidelines')
    .select('id, client_workspace_id, client_workspaces(name, archived_at)')
  if (gErr) throw new Error(`guideline read failed: ${gErr.message}`)

  const workspaceOf = new Map<string, { name: string; archived: boolean }>()
  for (const g of (guidelines ?? []) as Array<Record<string, unknown>>) {
    const ws = Array.isArray(g.client_workspaces) ? g.client_workspaces[0] : g.client_workspaces
    workspaceOf.set(String(g.id), {
      name: String((ws as { name?: string })?.name ?? '(unknown)'),
      archived: Boolean((ws as { archived_at?: string | null })?.archived_at),
    })
  }

  const rows = (versions ?? []) as Row[]
  const live: string[] = []
  const drifted: Array<{ id: string; name: string; from: number; to: number }> = []
  let archivedSkipped = 0

  for (const v of rows) {
    const ws = workspaceOf.get(v.editorial_guideline_id)
    const name = ws?.name ?? '(unknown)'
    if (ws?.archived) {
      archivedSkipped += 1
      continue
    }

    const editedSinceApproval =
      v.version_at_approval !== null && v.version > v.version_at_approval
    const unapproved = !v.is_approved

    // What the writer WOULD read after the switch, computed from the payload the same way approval
    // computes it — same spec, same renderer, so a difference here is a real content difference and
    // not two spec revisions disagreeing.
    let freshFull = ''
    let freshGeneration = ''
    let renderFailed: string | null = null
    try {
      freshFull = renderGuidelineMarkdown(v.json_payload, EDITORIAL_GUIDELINE_SECTION_SPEC)
      freshGeneration = renderGuidelineGenerationMarkdown(
        v.json_payload,
        EDITORIAL_GUIDELINE_SECTION_SPEC,
      )
    } catch (err) {
      renderFailed = err instanceof Error ? err.message : String(err)
    }

    const storedGeneration = v.rendered_generation_markdown ?? ''
    const renderDrift = renderFailed === null && freshGeneration !== storedGeneration

    /**
     * What actually puts a client at risk when the reader switches to latest-saved:
     *
     *   - an UNAPPROVED draft that carries content — it goes live having never been signed off;
     *   - RENDER DRIFT — the stored render disagrees with the payload, so the writer would serve
     *     approval-time text under a live stamp (the invisible-dead-edit bug, one layer down);
     *   - a RENDER FAILURE — nobody can say what this row would serve.
     *
     * `editedSinceApproval` is deliberately NOT a risk on its own. Once a row has been re-rendered,
     * its stored render matches its payload, so latest-saved and last-approved serve identical text
     * — the edit-after-approval is then a historical fact about the row, not a pending change. A
     * census that kept flagging it could never reach CLEAR, and a gate that can never be satisfied
     * gets ignored rather than worked.
     */
    const hasContent = freshGeneration.trim().length > 0
    const atRisk = (unapproved && hasContent) || renderDrift || Boolean(renderFailed)

    if (atRisk) {
      live.push(
        [
          `  ${name}`,
          `    version ${v.version_number} (row v${v.version}, approved at v${v.version_at_approval ?? '—'})`,
          `    approved: ${v.is_approved}`,
          `    edited since approval: ${editedSinceApproval}`,
          renderFailed
            ? `    ⚠ RENDER FAILS: ${renderFailed}`
            : `    stored generation render: ${storedGeneration.length} chars · fresh: ${freshGeneration.length} chars · ${renderDrift ? 'DIFFERENT' : 'identical'}`,
        ].join('\n'),
      )
      if (renderDrift) {
        drifted.push({
          id: v.id,
          name,
          from: storedGeneration.length,
          to: freshGeneration.length,
        })
      }
    }
  }

  console.log('═══ ENG-404 U9 — guideline liveness census ═══\n')
  console.log(`current, unarchived guideline versions examined: ${rows.length}`)
  console.log(`skipped (workspace archived — cannot generate): ${archivedSkipped}\n`)

  if (live.length === 0) {
    console.log('CENSUS CLEAR: no live workspace changes what its writer reads when liveness flips.')
    console.log('(An approved row edited after approval is not a risk once its render matches its')
    console.log(' payload — latest-saved and last-approved then serve identical text.)')
  } else {
    console.log(`⚠ ${live.length} LIVE workspace(s) need a decision before the switch:\n`)
    console.log(live.join('\n\n'))
  }

  console.log(`\n─── re-render needed: ${drifted.length} row(s) ───`)
  for (const d of drifted) {
    console.log(`  ${d.name}: ${d.from} → ${d.to} chars`)
  }

  if (!APPLY) {
    console.log(
      drifted.length > 0
        ? '\nRe-run with --apply to write the fresh renders. Nothing was written.'
        : '\nNothing to re-render. Nothing was written.',
    )
    return
  }

  // ─── U9 step 2: the one-time re-render ───
  //
  // Writes ONLY the two rendered columns, and does not touch `version`, `is_approved`, or any
  // approval field. Re-rendering is not an approval and must not look like one in the row's history.
  for (const d of drifted) {
    const v = rows.find((r) => r.id === d.id)!
    const full = renderGuidelineMarkdown(v.json_payload, EDITORIAL_GUIDELINE_SECTION_SPEC)
    const generation = renderGuidelineGenerationMarkdown(
      v.json_payload,
      EDITORIAL_GUIDELINE_SECTION_SPEC,
    )
    const { error: upErr } = await client
      .from('editorial_guideline_versions')
      .update({ rendered_markdown: full, rendered_generation_markdown: generation })
      .eq('id', d.id)
    if (upErr) throw new Error(`re-render failed for ${d.name} (${d.id}): ${upErr.message}`)
    console.log(`  re-rendered ${d.name}`)
  }
  console.log(`\nDone. ${drifted.length} row(s) re-rendered.`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
