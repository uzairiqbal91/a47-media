export type DocumentFileType = 'pdf' | 'docx' | 'url' | 'youtube' | 'image' | 'pptx'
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
  chunk_index: number
  char_start: number | null
  char_end: number | null
  metadata: Record<string, unknown>
  created_at: string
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

export interface ChunkMetadata {
  page_number?: number
  section_title?: string
  source_file?: string
  char_start: number
  char_end: number
  chunk_index: number
}

export interface YouTubeVideoMetadata {
  title: string
  channel: string
  duration: number
  resolution: string
  thumbnail: string
  upload_date: string
  view_count: number
  description: string
}

export interface YouTubeVisualAnalysis {
  visual_style: string
  color_palette: string[]
  composition: string
  text_overlays: Array<{ text: string; style: string; position: string }>
  graphics_and_branding: string
  scene_types: Array<{ type: string; percentage: number }>
  transitions: string
  production_quality: { score: number; notes: string }
  mood_and_energy: string
  presenter_info: string
}

export interface YouTubeAudioStyle {
  music_type: string
  sound_effects: string[]
  audio_quality: string
  voice_style: string
  audio_branding: string
  background_music_usage: string
  speaking_pace: string
  energy_level: string
}

export interface YouTubeSynthesis {
  summary: string
  content_analysis: {
    main_topics: string[]
    key_points: string[]
    target_audience: string
    content_type: string
    tone: string
  }
  audio_style?: YouTubeAudioStyle
  production_style: {
    overall_quality: string
    format: string
    pacing: string
    editing_style: string
  }
  brand_elements: {
    visual_identity: string
    verbal_identity: string
    music_and_sound: string
  }
  key_quotes: string[]
  content_structure: {
    intro_style: string
    body_format: string
    outro_style: string
    call_to_action: string | null
    estimated_sections?: string
  }
  recommendations: string[]
}

export interface YouTubeAnalysis {
  url: string
  metadata: YouTubeVideoMetadata
  transcript: { text: string; segments: number } | null
  visual_analysis: YouTubeVisualAnalysis | null
  synthesis: YouTubeSynthesis | null
  frame_count: number
  analyzed_at: string
}

// --- Site Type for URL extraction metadata ---
export type SiteType = 'website' | 'ecommerce' | 'blog_or_article' | 'newsletter_or_content' | 'corporate_or_brand' | 'news_or_media' | 'social_media' | 'social_media_post'

// --- Document Analysis Types (for image, pptx, pdf, docx) ---

export interface DocumentVisualAnalysis {
  description?: string
  content_summary?: string
  brand_colors?: string[]
  color_analysis?: string
  typography?: string
  logos_and_icons?: string
  layout_style?: string
  imagery_style?: string
  key_text_detected?: string[]
  visual_hierarchy?: string
  mood_and_tone?: string
  brand_personality?: string
  emotional_impact?: string
  style_keywords?: string[]
  suggested_use_cases?: string
}

// --- Social Post Visual Analysis (Instagram/Facebook individual posts) ---

export interface SocialPostVisualAnalysis {
  post_type?: string
  products_detected?: Array<{
    product: string
    category?: string
    how_presented?: string
    presentation_style?: string
  }>
  visual_brand_signals?: {
    dominant_colors?: string[]
    color_mood?: string
    content_format?: string
    photography_style?: string
    lighting?: string
    composition?: string
    text_overlays?: string[]
    brand_marks?: string
  }
  visual_mood?: string
  target_audience_signal?: string
  content_strategy_signal?: string
  key_observations?: string[]
  actionable_insights?: string[]
}

export interface DocumentSynthesis {
  summary?: string
  document_type?: string
  key_topics?: string[]
  key_insights?: string[]
  brand_elements?: {
    voice_and_tone?: string
    visual_identity?: string
    key_messaging?: string
    target_audience?: string
    music_and_sound?: string
    verbal_identity?: string
  }
  content_structure?: string | Record<string, unknown>
  brand_personality_traits?: string[]
  style_direction?: string
  actionable_takeaways?: string[]
  recommendations?: string[]
}

export interface DocumentAnalysis {
  file_name: string
  file_type: DocumentFileType
  text_content: string | null
  text_stats: { characters: number; words: number } | null
  visual_analysis: DocumentVisualAnalysis | SocialPostVisualAnalysis | null
  synthesis: DocumentSynthesis | null
  recreation_prompts?: { image_prompt?: string; video_prompt?: string } | null
  analyzed_at: string
}
