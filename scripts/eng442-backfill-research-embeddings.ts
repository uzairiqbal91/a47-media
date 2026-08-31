/**
 * ENG-442 — populate `research_topic_embedding` / `research_cacheable` on existing research rows.
 *
 *   npx tsx --env-file=.env.local scripts/eng442-backfill-research-embeddings.ts          # dry run
 *   npx tsx --env-file=.env.local scripts/eng442-backfill-research-embeddings.ts --apply
 *
 * WHY THIS IS NOT OPTIONAL FOR EVERGREEN, and barely matters for news. New rows carry both columns
 * from the moment the code ships, and the news window is six hours — so news reuse is live within six
 * hours either way. The evergreen window is THIRTY DAYS, and without a backfill none of those thirty
 * days exists on day one: the feature would look broken for a month on exactly the postures where a
 * saved run stays valid longest.
 *
 * RUN IT AFTER THE MIGRATION. Both columns are added by `20260831_01_research_topic_reuse.sql`; this
 * script only fills them.
 *
 * SAFE TO RE-RUN AND SAFE TO INTERRUPT. It selects only rows whose embedding is still null, so a
 * second run picks up exactly where the first stopped. It never deletes, never edits article content,
 * and touches only the two columns the reuse path reads.
 */
import { createClient } from '@supabase/supabase-js'
import { isResearchCacheable } from '../src/lib/ai/research-cache'
import { generateEmbeddings } from '../src/lib/ai/embeddings'

const APPLY = process.argv.includes('--apply')
const LOOKBACK_DAYS = 45
const BATCH = 100

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86400_000).toISOString()

  const { data, error } = await sb
    .from('news')
    .select('news_id, search_keyword')
    .in('source_type', ['user_topic', 'user_url', 'library_url'])
    .gte('date', since)
    .is('research_topic_embedding', null)
    .order('date', { ascending: false })
    .limit(2000)
  if (error) throw new Error(error.message)

  const rows = (data ?? [])
    .map((r) => ({ newsId: r.news_id as string, keyword: String(r.search_keyword ?? '') }))
    // An uncacheable row needs no embedding: `find_reusable_research` requires BOTH the flag and a
    // non-null vector, so embedding a sweep would spend money to store a value nothing can read.
    .filter((r) => isResearchCacheable(r.keyword))

  console.log(`${(data ?? []).length} rows without an embedding; ${rows.length} are cacheable`)
  if (!APPLY) {
    console.log('DRY RUN — nothing written. Re-run with --apply.')
    return
  }

  let done = 0
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH)
    const vecs = await generateEmbeddings(batch.map((r) => r.keyword.trim()))
    for (let k = 0; k < batch.length; k++) {
      const { error: upErr } = await sb
        .from('news')
        .update({
          research_topic_embedding: JSON.stringify(vecs[k]),
          research_cacheable: true,
        })
        .eq('news_id', batch[k].newsId)
      // One row's failure is not the batch's: keep going and report, rather than abandoning the
      // remaining rows because one id was deleted between the select and the update.
      if (upErr) console.error(`  ! ${batch[k].newsId}: ${upErr.message}`)
      else done++
    }
    console.log(`  ${Math.min(i + BATCH, rows.length)}/${rows.length}`)
  }
  console.log(`backfilled ${done} rows`)
}

main().catch((e) => { console.error(e); process.exit(1) })
