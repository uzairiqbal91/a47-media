/**
 * Feed embedding cron — Phase C / U7 (R11).
 *
 * Claims a bounded batch of feed_articles where embed_status='pending', embeds
 * title+summary with the existing OpenRouter embedder (REUSED — same 1536-dim
 * model as the brand RAG), and writes embedding + embed_status='embedded'
 * (or 'failed' on error). Status-column-driven claim, mirroring classify-articles.
 *
 * Runs every 15 min (vercel.json) to drain the daily ingest backlog.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { generateEmbeddings } from '@/lib/ai/embeddings'

export const maxDuration = 120

// One batched embeddings call covers the batch; keep it modest for pooler + the
// embeddings API. Daily ingest volume is small relative to this.
const BATCH_LIMIT = 50

function embedInput(title: string | null, summary: string | null): string {
  return `${title ?? ''}\n${summary ?? ''}`.trim()
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()

  const { data: articles, error: fetchError } = await serviceClient
    .from('feed_articles')
    .select('id, title, summary')
    .eq('embed_status', 'pending')
    .order('created_at', { ascending: true })
    .limit(BATCH_LIMIT)

  if (fetchError) {
    console.error('[feed-embed] fetch error:', fetchError.message)
    return NextResponse.json({ error: fetchError.message }, { status: 500 })
  }

  if (!articles || articles.length === 0) {
    return NextResponse.json({ embedded: 0, failed: 0, message: 'No pending articles' })
  }

  // Rows with no usable text can never embed — mark failed up front so they
  // don't re-claim every run.
  const embeddable = articles.filter((a) => embedInput(a.title, a.summary).length > 0)
  const empties = articles.filter((a) => embedInput(a.title, a.summary).length === 0)

  let embedded = 0
  let failed = 0

  for (const a of empties) {
    await serviceClient
      .from('feed_articles')
      .update({ embed_status: 'failed' })
      .eq('id', a.id)
    failed++
  }

  if (embeddable.length > 0) {
    try {
      const inputs = embeddable.map((a) => embedInput(a.title, a.summary))
      const vectors = await generateEmbeddings(inputs, 'embed.feed-articles')

      for (let i = 0; i < embeddable.length; i++) {
        const vector = vectors[i]
        if (!vector || vector.length === 0) {
          await serviceClient
            .from('feed_articles')
            .update({ embed_status: 'failed' })
            .eq('id', embeddable[i].id)
          failed++
          continue
        }
        // pgvector accepts the array literal form '[1,2,...]' over PostgREST.
        const { error: updateError } = await serviceClient
          .from('feed_articles')
          .update({
            embedding: JSON.stringify(vector),
            embed_status: 'embedded',
          })
          .eq('id', embeddable[i].id)

        if (updateError) {
          console.error(`[feed-embed] update error ${embeddable[i].id}:`, updateError.message)
          failed++
          continue
        }
        embedded++
      }
    } catch (err) {
      // Whole-batch embedding failure (e.g. API outage / 429 / timeout) is almost always
      // TRANSIENT. Leave these rows 'pending' so the next */15 run retries them — marking them
      // 'failed' here would drop up to BATCH_LIMIT articles from the feed FOREVER (re-ingest is
      // ON CONFLICT DO NOTHING and there is no reset job). 'failed' is reserved for permanently
      // unembeddable rows (empty text / empty vector), handled per-row above.
      console.error(
        '[feed-embed] batch embedding error (left pending for retry):',
        err instanceof Error ? err.message : 'unknown',
      )
      return NextResponse.json(
        { embedded, failed, retryable: embeddable.length, error: 'batch embedding failed — left pending for retry' },
        { status: 503 },
      )
    }
  }

  console.log(`[feed-embed] embedded=${embedded} failed=${failed}`)

  return NextResponse.json({ embedded, failed })
}
