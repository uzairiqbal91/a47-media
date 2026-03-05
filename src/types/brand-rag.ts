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

export interface YouTubeAnalysis {
  analyzed_at: string
  frame_count: number
  metadata: {
    title: string
    thumbnail?: string
    channel?: string
    duration: number
    view_count: number
  }
  transcript?: {
    text?: string
    segments: number
  }
  visual_analysis?: {
    visual_style?: string
    color_palette?: string[]
    composition?: string
    text_overlays?: { text: string; style: string; position: string }[]
    transitions?: string
    mood_and_energy?: string
    scene_types?: { type: string; percentage: number }[]
    production_quality?: { score: number; notes?: string }
    presenter_info?: string
    graphics_and_branding?: string
  }
  synthesis?: {
    summary?: string
    content_analysis?: {
      main_topics?: string[]
      key_points?: string[]
      content_type?: string
      tone?: string
      target_audience?: string
    }
    audio_style?: {
      music_type?: string
      voice_style?: string
      audio_quality?: string
      speaking_pace?: string
      energy_level?: string
      background_music_usage?: string
      sound_effects?: string[]
      audio_branding?: string
    }
    content_structure?: {
      intro_style?: string
      body_format?: string
      outro_style?: string
      call_to_action?: string
      estimated_sections?: string
    }
    production_style?: {
      overall_quality?: string
      format?: string
      pacing?: string
      editing_style?: string
    }
    brand_elements?: {
      visual_identity?: string
      verbal_identity?: string
      music_and_sound?: string
    }
    key_quotes?: string[]
    recommendations?: string[]
  }
}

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
