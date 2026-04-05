/**
 * Shared types for the content creation wizard.
 * Used by ContentWizard and all Step components.
 */

import type { ReactNode } from 'react'
import type { Storyboard, VideoType, Presenter, PresenterBackground, PresenterComposite, TtsVoice } from './database'

export type WizardStoryboard = Storyboard
export type { VideoType, Presenter, PresenterBackground, PresenterComposite, TtsVoice }

export interface PresenterConfig {
  presenterId: string
  backgroundId: string
  voiceName: string
}

/** Format category union */
export type FormatCategory = 'video' | 'audio' | 'text' | 'graphic'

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
  topic_tags?: string[] | null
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
  is_recommended?: boolean
  [key: string]: unknown
}

/** Artifact version returned from the DB (angles, storyboards, content_outputs) */
export interface ArtifactVersion {
  id: string
  version_number: number
  content: Record<string, unknown>
  is_active: boolean
  created_at: string
}

export interface WizardContent {
  [key: string]: unknown
}

/** Step 1 right-panel view state (discriminated union — impossible states unrepresentable) */
export type Step1State =
  | { view: 'empty' }
  | { view: 'browse-list' }
  | { view: 'browse-detail'; detailArticle: WizardArticle }
  | { view: 'research-input' }
  | { view: 'research-processing'; query: string }
  | { view: 'research-brief'; researchBrief: WizardArticle }

export type Step1ActiveTile = 'browse' | 'research'

/** Core wizard state */
export interface WizardData {
  article: WizardArticle | null
  additionalArticles: WizardArticle[] | null
  lens: WizardLens | null
  format: WizardFormatSpec | null
  angles: WizardAngle[] | null
  selectedAngle: number | null
  storyboard: WizardStoryboard | null
  content: WizardContent | null
  runId: string | null
  generatedImages: string[] | null
  videoType: VideoType | null
  presenterConfig: PresenterConfig | null
  /** Status of article discovery for News Roundup format */
  articleDiscoveryStatus: 'idle' | 'discovering' | 'complete' | 'failed' | null
  /** Per-slide Figma template assignments for carousel creation */
  slideTemplateAssignments: { slideIndex: number; templateId: string }[] | null
}

/** Shared props for all step components */
export interface WizardStepProps {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  onRightPanelUpdate: (content: ReactNode, key: string) => void
  nextStep: () => void
}

/** Downstream fields to clear when a step changes (back-navigation) */
export const STEP_DOWNSTREAM_FIELDS: Record<string, (keyof WizardData)[]> = {
  article: ['lens', 'format', 'angles', 'storyboard', 'content', 'runId', 'generatedImages', 'videoType'],
  lens: ['format', 'angles', 'storyboard', 'content', 'runId', 'generatedImages', 'videoType'],
  format: ['angles', 'storyboard', 'content', 'runId', 'generatedImages', 'videoType', 'presenterConfig', 'additionalArticles', 'articleDiscoveryStatus', 'slideTemplateAssignments'],
  angles: ['selectedAngle', 'storyboard', 'content', 'generatedImages'],
  storyboard: ['content', 'generatedImages'],
}
