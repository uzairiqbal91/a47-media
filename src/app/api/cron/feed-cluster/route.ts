/**
 * Feed clustering cron — Phase C / U7 (R11, R12).
 *
 * Claims a bounded batch of embedded-but-unclustered feed_articles
 * (embed_status='embedded' AND cluster_status='pending'). For each, calls the
 * server-side nearest-centroid RPC (feed_nearest_centroid — modelled on
 * search_brand_knowledge) scoped to the article's jurisdiction and the active
 * time window (last CLUSTER_WINDOW_DAYS), so prior days' centroids never capture
 * today's articles (R11):
 *   - on a match above threshold → assign cluster_id, bump member_count, refresh
 *     the running-mean centroid + last_updated;
 *   - on no match → create a NEW centroid seeded from the article embedding
 *     (window_start = now(), label = title).
 * Either way the article is marked cluster_status='clustered'.
 *
 * Runs every 20 min (vercel.json). Status-column-driven claim, bounded.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

export const maxDuration = 120

const BATCH_LIMIT = 50
// Cosine-similarity threshold for "same story" — matches the RAG retrieval band
// (search_brand_knowledge defaults 0.3 for recall; clustering wants high
// precision so duplicates merge but distinct stories don't, KTD10/R12).
const MATCH_THRESHOLD = 0.78
// Time window so prior days don't absorb today's articles (R11).
const CLUSTER_WINDOW_DAYS = 2

/** Parse a pgvector value (array, JSON string, or '[..]' literal) into number[]. */
function parseEmbedding(raw: unknown): number[] | null {
  if (Array.isArray(raw)) return raw as number[]
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as number[]) : null
    } catch {
      return null
    }
  }
  return null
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
    .select('id, title, jurisdiction, embedding')
    .eq('embed_status', 'embedded')
    .eq('cluster_status', 'pending')
    .order('created_at', { ascending: true })
    .limit(BATCH_LIMIT)

  if (fetchError) {
    console.error('[feed-cluster] fetch error:', fetchError.message)
    return NextResponse.json({ error: fetchError.message }, { status: 500 })
  }

  if (!articles || articles.length === 0) {
    return NextResponse.json({ matched: 0, created: 0, skipped: 0, message: 'No clusterable articles' })
  }

  // Window start for this run. Stored on new centroids + the RPC filter floor.
  const windowStart = new Date(Date.now() - CLUSTER_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const nowIso = new Date().toISOString()

  let matched = 0
  let created = 0
  let skipped = 0

  for (const article of articles) {
    // Atomic claim: flip pending→clustered UP FRONT (CAS on cluster_status) so an overlapping run
    // (e.g. a slow run still draining when the next */20 tick fires) cannot double-process this
    // article — which would double-count member_count / seed a duplicate centroid. cluster_id is
    // filled in below; a crash after the claim leaves it clustered-without-cluster, the same benign
    // no-dedup state as an empty vector. (cluster_status has no transient enum value, so we claim
    // straight to the terminal 'clustered' rather than a 'clustering' state.)
    const { data: claimed } = await serviceClient
      .from('feed_articles')
      .update({ cluster_status: 'clustered' })
      .eq('id', article.id)
      .eq('cluster_status', 'pending')
      .select('id')
    if (!claimed || claimed.length === 0) {
      // Lost the claim race to a concurrent run — it owns this article.
      continue
    }

    const embedding = parseEmbedding(article.embedding)
    if (!embedding || embedding.length === 0) {
      // Can't cluster without a vector — already marked clustered by the claim above; it simply
      // won't seed a dedup group.
      skipped++
      continue
    }

    const vectorLiteral = JSON.stringify(embedding)

    // Nearest centroid within jurisdiction + active window (server-side <=>).
    const { data: nearest, error: rpcError } = await serviceClient.rpc('feed_nearest_centroid', {
      query_embedding: vectorLiteral,
      p_jurisdiction: article.jurisdiction,
      match_threshold: MATCH_THRESHOLD,
      p_window_start: windowStart,
    })

    if (rpcError) {
      console.error(`[feed-cluster] RPC error ${article.id}:`, rpcError.message)
      skipped++
      continue
    }

    const hit = Array.isArray(nearest) && nearest.length > 0 ? nearest[0] : null

    if (hit?.centroid_id) {
      // ── Match: assign + bump + recompute the running-mean centroid ──────────
      const { data: centroidRow, error: centroidErr } = await serviceClient
        .from('feed_cluster_centroids')
        .select('id, centroid, member_count')
        .eq('id', hit.centroid_id)
        .single()

      if (centroidErr || !centroidRow) {
        console.error(`[feed-cluster] centroid fetch ${hit.centroid_id}:`, centroidErr?.message)
        skipped++
        continue
      }

      const existing = parseEmbedding(centroidRow.centroid)
      const memberCount = centroidRow.member_count ?? 1

      // Incremental mean: new = (old*n + x) / (n+1). Guard a missing/short
      // existing vector by falling back to the article embedding.
      let newCentroid = embedding
      if (existing && existing.length === embedding.length) {
        newCentroid = existing.map(
          (v, i) => (v * memberCount + embedding[i]) / (memberCount + 1),
        )
      }

      const { error: updateCentroidErr } = await serviceClient
        .from('feed_cluster_centroids')
        .update({
          centroid: JSON.stringify(newCentroid),
          member_count: memberCount + 1,
          last_updated: nowIso,
        })
        .eq('id', hit.centroid_id)

      if (updateCentroidErr) {
        console.error(`[feed-cluster] centroid update ${hit.centroid_id}:`, updateCentroidErr.message)
        skipped++
        continue
      }

      const { error: assignErr } = await serviceClient
        .from('feed_articles')
        .update({ cluster_id: hit.centroid_id })
        .eq('id', article.id)

      if (assignErr) {
        console.error(`[feed-cluster] assign ${article.id}:`, assignErr.message)
        skipped++
        continue
      }
      matched++
    } else {
      // ── No match: create a new centroid seeded from this article ───────────
      const { data: newCentroidRow, error: insertErr } = await serviceClient
        .from('feed_cluster_centroids')
        .insert({
          jurisdiction: article.jurisdiction,
          centroid: vectorLiteral,
          member_count: 1,
          window_start: nowIso,
          last_updated: nowIso,
          label: article.title ?? null,
        })
        .select('id')
        .single()

      if (insertErr || !newCentroidRow) {
        console.error(`[feed-cluster] centroid insert ${article.id}:`, insertErr?.message)
        skipped++
        continue
      }

      const { error: assignErr } = await serviceClient
        .from('feed_articles')
        .update({ cluster_id: newCentroidRow.id })
        .eq('id', article.id)

      if (assignErr) {
        console.error(`[feed-cluster] assign-new ${article.id}:`, assignErr.message)
        skipped++
        continue
      }
      created++
    }
  }

  console.log(`[feed-cluster] matched=${matched} created=${created} skipped=${skipped}`)

  return NextResponse.json({ matched, created, skipped })
}
