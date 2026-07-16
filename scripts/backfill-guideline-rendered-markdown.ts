/**
 * O2 backfill: populate `rendered_markdown` on current APPROVED editorial-guideline versions
 * that predate the render-on-save / render-on-insert change.
 *
 * `loadBrandIdentity` feeds the agent ONLY the current+approved version's `rendered_markdown`.
 * Rows approved before O2 shipped carry NULL there — the agent would consume nothing even though
 * the guideline is approved. This script renders each such row from its `json_payload` (a pure,
 * AI-free string build via the same renderer the approve path uses) and writes it back.
 *
 * Idempotent + safe: it only touches rows that are is_current AND is_approved AND
 * rendered_markdown IS NULL (or blank). It never edits an unapproved draft (those are handled
 * live by the saver) and never overwrites an existing render.
 *
 * Expected to find NOTHING, and that is not a coincidence to be "fixed": `approveCurrentVersion`
 * has always written `rendered_markdown` inside the same CAS UPDATE that sets `is_approved = true`,
 * so an approved row cannot carry a NULL render in the first place. (An earlier version of this
 * comment claimed prod had zero approved versions — it does not; it has three, all rendered. The
 * script is inert because of the invariant, not because the table is empty.) It stays as a
 * belt-and-braces sweep for a row approved through some path we have not anticipated.
 *
 * Do NOT "make it useful" by relaxing the is_approved / blank-render filters. Rendering an approved
 * row from its live `json_payload` would publish post-approval edits straight to the agent — the
 * exact hole the saver was fixed to close (see editorial-guideline-saver.ts: only approval may move
 * an approved row's snapshot).
 *
 * Usage: npx tsx scripts/backfill-guideline-rendered-markdown.ts
 * Requires NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (or .env.local).
 */

import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import { renderGuidelineMarkdown } from '../src/lib/clients/editorial-guideline-markdown-renderer'
import type { EditorialGuidelinePayload } from '../src/lib/clients/editorial-guideline-types'

config({ path: '.env.local' })

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error('Missing env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

async function main() {
  console.log('Fetching current + approved guideline versions missing rendered_markdown...')

  const { data: rows, error } = await supabase
    .from('editorial_guideline_versions')
    .select('id, json_payload, rendered_markdown')
    .eq('is_current', true)
    .eq('is_approved', true)
    .is('archived_at', null)

  if (error) {
    console.error('Fetch failed:', error.message)
    process.exit(1)
  }

  const toBackfill = (rows ?? []).filter(
    (r) => !((r.rendered_markdown as string | null) ?? '').trim(),
  )
  console.log(
    `Found ${toBackfill.length} approved version(s) needing a render (of ${rows?.length ?? 0} approved).`,
  )
  if (toBackfill.length === 0) {
    console.log('Nothing to do.')
    return
  }

  let ok = 0
  let failed = 0
  for (const row of toBackfill) {
    try {
      const rendered = renderGuidelineMarkdown(
        row.json_payload as unknown as EditorialGuidelinePayload,
      )
      const { data: updated, error: upErr } = await supabase
        .from('editorial_guideline_versions')
        .update({ rendered_markdown: rendered })
        .eq('id', row.id)
        // Belt: only fill a still-empty render — never clobber a concurrent write. Must match the
        // blank-OR-null filter that selected the row above; `.is(null)` alone silently skipped
        // every blank-string row while `.select()`-less PostgREST reported no error, so the script
        // printed OK over a row it never touched.
        .or('rendered_markdown.is.null,rendered_markdown.eq.')
        // Include the or()-filtered column in the select list — some PostgREST versions reject a
        // PATCH whose filter names a column the select omits. Harmless either way; the returned
        // rows are only counted.
        .select('id, rendered_markdown')
      if (upErr) {
        console.log(`  ${row.id}: UPDATE FAILED — ${upErr.message}`)
        failed++
      } else if (!updated?.length) {
        // 0 rows matched — someone rendered it between our read and this write. Not a failure.
        console.log(`  ${row.id}: SKIPPED (rendered concurrently)`)
      } else {
        console.log(`  ${row.id}: OK (${rendered.length} chars)`)
        ok++
      }
    } catch (err) {
      console.log(`  ${row.id}: render threw — ${(err as Error).message}`)
      failed++
    }
  }

  console.log(`\nDone. ${ok} updated, ${failed} failed.`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
