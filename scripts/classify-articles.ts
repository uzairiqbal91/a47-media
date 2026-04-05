/**
 * One-time batch classification script for editorial articles.
 * Populates the `topic_tags` column on the `news` table using Claude Haiku.
 *
 * Usage: npx tsx scripts/classify-articles.ts
 *
 * Loads .env.local automatically via dotenv.
 *
 * Idempotent: only processes articles where topic_tags IS NULL.
 * Re-running safely skips already-classified articles.
 *
 * Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars
 * (or NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY).
 */

import { config } from 'dotenv'
import { resolve } from 'path'

// Load .env.local before any other imports that read process.env
config({ path: resolve(__dirname, '../.env.local') })

import { createClient } from '@supabase/supabase-js'
import { classifyArticleTopics } from '../src/lib/ai/article-classifier'

const CHUNK_SIZE = 50

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !supabaseKey) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY env vars')
    process.exit(1)
  }

  const supabase = createClient(supabaseUrl, supabaseKey)

  // Count total unclassified
  const { count } = await supabase
    .from('news')
    .select('*', { count: 'exact', head: true })
    .eq('source_type', 'editorial')
    .is('topic_tags', null)

  console.log(`[classify-articles] Found ${count ?? 0} unclassified editorial articles`)

  let processed = 0
  let errors = 0

  while (true) {
    // Fetch a chunk of unclassified articles.
    // Successfully classified articles get topic_tags set, so they
    // naturally disappear from the IS NULL query on the next iteration.
    const { data: articles, error: fetchError } = await supabase
      .from('news')
      .select('news_id, title, summary')
      .eq('source_type', 'editorial')
      .is('topic_tags', null)
      .order('date', { ascending: false })
      .limit(CHUNK_SIZE)

    if (fetchError) {
      console.error(`[classify-articles] Fetch error:`, fetchError.message)
      break
    }

    if (!articles || articles.length === 0) {
      console.log(`[classify-articles] No more unclassified articles`)
      break
    }

    let chunkErrors = 0

    // Process each article sequentially
    for (const article of articles) {
      try {
        const tags = await classifyArticleTopics(article.title, article.summary)

        if (tags.length === 0) {
          console.warn(`[classify-articles] Empty tags for ${article.news_id}: "${article.title?.slice(0, 60)}"`)
          chunkErrors++
          continue
        }

        const { error: updateError } = await supabase
          .from('news')
          .update({ topic_tags: tags })
          .eq('news_id', article.news_id)

        if (updateError) {
          console.error(`[classify-articles] Update error for ${article.news_id}:`, updateError.message)
          chunkErrors++
          continue
        }

        processed++
      } catch (err) {
        console.error(`[classify-articles] Error classifying ${article.news_id}:`, err instanceof Error ? err.message : 'Unknown error')
        chunkErrors++
      }
    }

    errors += chunkErrors
    console.log(`[classify-articles] Progress: ${processed} classified, ${errors} errors`)

    // If entire chunk failed, stop to avoid infinite loop on persistent errors
    if (chunkErrors === articles.length) {
      console.error(`[classify-articles] Entire chunk failed, stopping`)
      break
    }
  }

  console.log(`\n[classify-articles] Done! ${processed} classified, ${errors} errors`)
}

main().catch(console.error)
