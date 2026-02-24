-- Brand RAG Content Studio - Database Setup
-- Run this in Supabase SQL Editor

-- 1. Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Brand Documents table
CREATE TABLE IF NOT EXISTS brand_documents (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL CHECK (file_type IN ('pdf', 'docx', 'url', 'youtube')),
  file_size INTEGER, -- bytes, null for URL/YouTube
  storage_path TEXT, -- Supabase storage path for uploaded files
  source_url TEXT, -- Original URL for url/youtube types
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  error_message TEXT,
  chunk_count INTEGER DEFAULT 0,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Document Chunks table (with vector embeddings)
CREATE TABLE IF NOT EXISTS document_chunks (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES brand_documents(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  embedding vector(1536),
  chunk_index INTEGER NOT NULL,
  char_start INTEGER,
  char_end INTEGER,
  metadata JSONB DEFAULT '{}', -- page_number, section_title, etc.
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Brand Memory table (persistent extracted insights)
CREATE TABLE IF NOT EXISTS brand_memory (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  source_document_id UUID REFERENCES brand_documents(id) ON DELETE SET NULL,
  category TEXT DEFAULT 'general', -- brand_voice, values, guidelines, terminology, etc.
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. RAG Query Logs table (for debugging/analytics)
CREATE TABLE IF NOT EXISTS rag_query_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  query_text TEXT NOT NULL,
  results_count INTEGER DEFAULT 0,
  top_similarity FLOAT,
  run_id UUID, -- optional link to content wizard run
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Indexes
CREATE INDEX IF NOT EXISTS idx_brand_documents_user_id ON brand_documents(user_id);
CREATE INDEX IF NOT EXISTS idx_brand_documents_status ON brand_documents(status);
CREATE INDEX IF NOT EXISTS idx_document_chunks_document_id ON document_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_document_chunks_user_id ON document_chunks(user_id);
CREATE INDEX IF NOT EXISTS idx_brand_memory_user_id ON brand_memory(user_id);
CREATE INDEX IF NOT EXISTS idx_brand_memory_category ON brand_memory(category);
CREATE INDEX IF NOT EXISTS idx_rag_query_logs_user_id ON rag_query_logs(user_id);

-- Vector similarity search index (IVFFlat with cosine distance)
-- Note: IVFFlat requires data to be present before creating the index.
-- For initial setup, use HNSW which works on empty tables.
CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding ON document_chunks
  USING hnsw (embedding vector_cosine_ops);

-- 7. RLS Policies
ALTER TABLE brand_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE rag_query_logs ENABLE ROW LEVEL SECURITY;

-- brand_documents: users can only access their own documents
CREATE POLICY "Users can view own documents"
  ON brand_documents FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own documents"
  ON brand_documents FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own documents"
  ON brand_documents FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own documents"
  ON brand_documents FOR DELETE
  USING (auth.uid() = user_id);

-- document_chunks: users can only access chunks from their own documents
CREATE POLICY "Users can view own chunks"
  ON document_chunks FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own chunks"
  ON document_chunks FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own chunks"
  ON document_chunks FOR DELETE
  USING (auth.uid() = user_id);

-- brand_memory: users can only access their own memory
CREATE POLICY "Users can view own memory"
  ON brand_memory FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own memory"
  ON brand_memory FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own memory"
  ON brand_memory FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own memory"
  ON brand_memory FOR DELETE
  USING (auth.uid() = user_id);

-- rag_query_logs: users can only access their own logs
CREATE POLICY "Users can view own query logs"
  ON rag_query_logs FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own query logs"
  ON rag_query_logs FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- 8. Vector similarity search function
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

-- 9. Updated_at trigger function (reuse if exists)
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_brand_documents_updated_at
  BEFORE UPDATE ON brand_documents
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_brand_memory_updated_at
  BEFORE UPDATE ON brand_memory
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 10. Storage bucket for brand documents (run separately if needed)
-- INSERT INTO storage.buckets (id, name, public) VALUES ('brand-documents', 'brand-documents', false);
