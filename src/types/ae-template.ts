export type VideoOverlayTemplateCategory = 'overlay' | 'caption' | 'transition' | 'intro' | 'outro'
export type VideoOverlayTemplateStatus = 'active' | 'deprecated' | 'draft'

export interface VideoOverlayTemplateField {
  type: 'text' | 'footage'
  default: string
  max_chars?: number
  required?: boolean
}

export interface VideoOverlayTemplate {
  id: string
  name: string
  description: string | null
  category: VideoOverlayTemplateCategory
  tags: string[]
  preview_url: string | null
  preview_video_url: string | null
  thumbnail_url: string | null
  dimensions: { width: number; height: number }
  duration: number | null
  fps: number | null
  fields: Record<string, VideoOverlayTemplateField>
  fonts_required: string[]
  source: string
  aep_bucket_path: string
  file_size_bytes: number | null
  content_hash: string | null
  schema_version: number
  status: VideoOverlayTemplateStatus
  created_at: string
  updated_at: string
}

export interface VideoTemplateSelection {
  overlayTemplateId: string | null
  captionStyleId: string | null
  introTemplateId: string | null
  outroTemplateId: string | null
}
