-- U8 · Drop document_chunks — the last of the Brand RAG teardown.
--
-- RUN THIS LAST. `grep -r "@/lib/rag" src/` must return nothing first (it does), or the
-- app is still reaching for a table that is gone.
--
-- ─── What this is, and what it is not ───
--
-- The Brand RAG leak was NOT this table. Retrieval had already moved to Supabase Vector
-- Buckets (`searchBrandKnowledge` → `index.queryVectors`), and the leak was its filter:
-- `{ uid: userId }`. Keyed to the PUBLISHER, so every document a staff member had ever
-- uploaded — for ANY client — was pooled into one index and dropped into whichever client's
-- prompt was being built. Cross-staff workspace access turned that from survivable into a
-- live cross-client brand leak. The leak died with the CODE, in this same change.
--
-- `document_chunks` is what is left over: the older pgvector-in-Postgres implementation
-- the Vector Buckets replaced. Verified against prod 2026-07-14:
--
--     SELECT count(*) FROM document_chunks;  -> 0
--
-- Zero rows. It has been dead weight, holding a vector(1536) column and an ivfflat index
-- for nothing.
--
-- ─── pgvector STAYS ───
--
-- Do NOT drop the extension. Two live tables still use it and neither has anything to do
-- with Brand RAG:
--
--     feed_articles.embedding          vector(1536)
--     feed_cluster_centroids.centroid  vector(1536)
--
-- The feed-embed cron writes both, every run. `generateEmbeddings` was relocated to
-- `src/lib/ai/embeddings.ts` rather than deleted for exactly this reason — deleting the RAG
-- directory wholesale would have taken the feed's embedder with it.
--
-- `brand_documents` also stays (74 rows). The uploads and their extracted signals are still
-- read by /api/brand-kit/auto-populate; only the vector retrieval over them is gone.

BEGIN;

DROP TABLE IF EXISTS public.document_chunks;

COMMIT;

-- Verify:
--   SELECT to_regclass('public.document_chunks');                            -> NULL
--   SELECT count(*) FROM pg_extension WHERE extname = 'vector';              -> 1  (STILL THERE)
--   SELECT count(*) FROM feed_articles WHERE embedding IS NOT NULL;          -> unchanged
