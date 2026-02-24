-- PATCH: Fix vector dimensions from 768 → 1536
-- text-embedding-3-small natively outputs 1536 dimensions.
-- OpenRouter does not support the 'dimensions' parameter, so we must use the native size.
--
-- Run this in Supabase SQL Editor AFTER the initial migration.

-- 1. Drop the old HNSW index (must drop before altering column type)
DROP INDEX IF EXISTS idx_document_chunks_embedding;

-- 2. Delete any existing chunks (they have wrong dimensions and would fail)
DELETE FROM document_chunks;

-- 3. Reset any completed documents back to pending so they get re-processed
UPDATE brand_documents SET status = 'pending', chunk_count = 0 WHERE status = 'completed';

-- 4. Alter the embedding column to 1536 dimensions
ALTER TABLE document_chunks
  ALTER COLUMN embedding TYPE vector(1536);

-- 5. Recreate the HNSW index with correct dimensions
CREATE INDEX idx_document_chunks_embedding ON document_chunks
  USING hnsw (embedding vector_cosine_ops);

-- 6. Replace the search function with correct dimensions
CREATE OR REPLACE FUNCTION search_brand_knowledge(
  query_embedding vector(1536),
  match_user_id UUID,
  match_count INTEGER DEFAULT 5,
  match_threshold FLOAT DEFAULT 0.3
)
RETURNS TABLE (
  id UUID,
  document_id UUID,
  content TEXT,
  similarity FLOAT,
  metadata JSONB,
  chunk_index INTEGER,
  file_name TEXT,
  file_type TEXT
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    dc.id,
    dc.document_id,
    dc.content,
    1 - (dc.embedding <=> query_embedding) AS similarity,
    dc.metadata,
    dc.chunk_index,
    bd.file_name,
    bd.file_type
  FROM document_chunks dc
  JOIN brand_documents bd ON bd.id = dc.document_id
  WHERE dc.user_id = match_user_id
    AND bd.status = 'completed'
    AND 1 - (dc.embedding <=> query_embedding) > match_threshold
  ORDER BY dc.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;
