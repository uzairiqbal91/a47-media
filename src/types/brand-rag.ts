export type DocumentFileType = 'pdf' | 'docx' | 'pptx' | 'url' | 'youtube' | 'image'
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
  metadata: Record<string, unknown>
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
  metadata: Record<string, unknown>
  created_at: string
}

export interface DocumentVisualAnalysis {
  description?: string
  content_summary?: string
  brand_colors?: string[]
  color_analysis?: string
  typography?: string
  logos_and_icons?: string
  layout_style?: string
  imagery_style?: string
  mood_and_tone?: string
  brand_personality?: string
  emotional_impact?: string
  key_text_detected?: string[]
  style_keywords?: string[]
  visual_hierarchy?: string
  suggested_use_cases?: string
  [key: string]: unknown
}

export interface DocumentSynthesis {
  summary?: string
  document_type?: string
  key_insights?: string[]
  key_topics?: string[]
  recommendations?: string[]
  actionable_takeaways?: string[]
  brand_personality_traits?: string[]
  style_direction?: string
  brand_elements?: {
    voice_and_tone?: string
    visual_identity?: string
    key_messaging?: string
    target_audience?: string
  }
  [key: string]: unknown
}

export interface DocumentAnalysis {
  file_name: string
  file_type: DocumentFileType
  text_content: string | null
  text_stats: { characters: number; words: number } | null
  visual_analysis: DocumentVisualAnalysis | null
  synthesis: DocumentSynthesis
  analyzed_at: string
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface YouTubeAnalysis {
  metadata: {
    title: string
    channel?: string
    duration: number
    view_count: number
    thumbnail?: string
    [key: string]: any
  }
  transcript?: {
    text?: string
    segments?: Array<{ start: number; end: number; text: string }>
    [key: string]: any
  }
  visual_analysis?: Record<string, any>
  synthesis: Record<string, any>
  analyzed_at?: string
  frame_count?: number
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface RAGSearchResult {
  id: string
  document_id: string
  content: string
  similarity: number
  metadata: Record<string, unknown>
  chunk_index: number
  file_name: string
  file_type: DocumentFileType
}
