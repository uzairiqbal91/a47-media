/**
 * Shared types for the content creation wizard.
 * Used by ContentWizard, DynamicHub, and all Step components.
 */

export type { Storyboard as WizardStoryboard } from './database'

export interface WizardArticle {
  news_id: string
  title: string
  summary?: string | null
  blurb?: string | null
  category?: string | null
  date?: string | null
  created_at?: string | null
  trending_velocity?: string | null
  image_scrape_url?: string | null
  'Geo region'?: string | null
  sonar_vs_grok?: string | null
  news_origin?: string | null
  original_url?: string | null
  deep_research_article?: string | null
  source_type?: string | null
  publisher_id?: string | null
}

export interface WizardLensVersion {
  id: string
  version_number: number
  is_current: boolean
  is_definitive: boolean
  json_payload: Record<string, unknown>
}

export interface WizardLens {
  id: string
  name: string
  lens_versions: WizardLensVersion[]
}

export interface WizardFormatSpec {
  id: string
  format: string
  spec_name: string
  is_active?: boolean
  spec_details?: Record<string, unknown>
}

export interface WizardAngle {
  angle_title?: string
  title?: string
  one_sentence_thesis?: string
  description?: string
  tags?: string[]
  [key: string]: unknown
}

export interface WizardContent {
  [key: string]: unknown
}
