export interface Publisher {
  id: string
  display_name: string
  created_at: string
  updated_at: string
}

export interface Lens {
  id: string
  publisher_id: string
  name: string
  created_at: string
}

export interface LensVersion {
  id: string
  lens_id: string
  version_number: number
  markdown_content: string
  json_payload: LensJson
  is_current: boolean
  created_at: string
}

export interface LensJson {
  identity: {
    name: string
    tagline: string
    mission: string
    coreTopics: string[]
  }
  audience: {
    primary: string
    psychographics: string
    painPoints: string[]
    contentNeeds: string[]
  }
  voice: {
    tone: string[]
    personality: string
    languageStyle: string
    signaturePhrases: string[]
  }
  editorial: {
    perspectives: string[]
    approachToNews: string
    uniqueAngles: string[]
    avoidTopics: string[]
  }
  values: {
    coreBelief: string
    principles: string[]
    controversialStances: string[]
  }
  differentiation: {
    competitorGaps: string
    uniqueValue: string
    recognizableElements: string[]
  }
}

export interface NewsArticle {
  id: number
  news_id: string
  title: string
  summary: string
  deep_research_article?: string
  category: string
  geo_region: string
  trending_velocity: 'high' | 'medium' | 'low'
  sources: any[]
  date: string
  editor_approved: boolean
}

export interface FormatSpec {
  id: string
  format: 'video' | 'audio' | 'text' | 'graphic'
  spec_name: string
  spec_details: any
  is_active: boolean
}

export interface Run {
  id: string
  publisher_id: string
  news_id: string
  lens_version_id: string
  format_spec_id: string
  status: 'pending' | 'generating' | 'completed' | 'failed'
  selected_angle_index?: number
  selected_style_index?: number
  created_at: string
  completed_at?: string
}

export interface Artifact {
  id: string
  run_id: string
  artifact_type: 'angles' | 'styles' | 'storyboard'
  content: any
  prompt_version_id?: string
  created_at: string
}

export interface ContentOutput {
  id: string
  run_id: string
  format: 'video' | 'audio' | 'text' | 'graphic'
  spec_name: string
  content: any
  regeneration_feedback?: string
  version_number: number
  is_current: boolean
  created_at: string
}