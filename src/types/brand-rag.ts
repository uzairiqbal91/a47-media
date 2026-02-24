export type DocumentFileType = 'pdf' | 'docx' | 'url' | 'youtube'
export type DocumentStatus = 'pending' | 'processing' | 'completed' | 'failed'

export interface BrandDocument {
  id: string
  user_id: string
  file_name: string
  file_type: DocumentFileType
  file_size: number | null
  storage_path: string | null
  source_url: string | null
  status: DocumentStatus
  error_message: string | null
  chunk_count: number
  metadata: Record<string, any>
  created_at: string
  updated_at: string
}

export interface DocumentChunk {
  id: string
  document_id: string
  user_id: string
  content: string
  embedding: number[] | null
  chunk_index: number
  char_start: number | null
  char_end: number | null
  metadata: Record<string, any>
  created_at: string
}

export interface BrandMemory {
  id: string
  user_id: string
  key: string
  value: string
  source_document_id: string | null
  category: string
  created_at: string
  updated_at: string
}

export interface RAGQueryLog {
  id: string
  user_id: string
  query_text: string
  results_count: number
  top_similarity: number | null
  run_id: string | null
  metadata: Record<string, any>
  created_at: string
}

export interface RAGSearchResult {
  id: string
  document_id: string
  content: string
  similarity: number
  metadata: Record<string, any>
  chunk_index: number
  file_name: string
  file_type: DocumentFileType
}

export interface ChunkMetadata {
  page_number?: number
  section_title?: string
  source_file?: string
  char_start: number
  char_end: number
  chunk_index: number
}
