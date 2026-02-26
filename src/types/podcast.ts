import type { PodcastScriptOutput } from './audio-content'
import type { NewsArticle } from './database'

export interface PodcastEpisode {
  id: string
  publisher_id: string
  lens_version_id: string | null
  category: string
  status: 'pending' | 'generating_script' | 'synthesizing_audio' | 'completed' | 'failed'
  script_json: PodcastScriptOutput | null
  storage_path: string | null
  error_message: string | null
  host_voice: string
  guest_voice: string
  tts_provider: 'dashscope' | 'elevenlabs'
  word_count: number | null
  estimated_duration_seconds: number | null
  created_at: string
  completed_at: string | null
  // Joined
  podcast_episode_articles?: PodcastEpisodeArticle[]
  // Dynamic (not stored in DB — generated on demand)
  audio_url?: string
}

export interface PodcastEpisodeArticle {
  id: string
  episode_id: string
  news_id: string
  display_order: number
  // Joined
  news?: NewsArticle
}

export const PODCAST_CATEGORIES = [
  'Technology',
  'Politics',
  'Business',
  'Science',
  'Lifestyle',
  'Sports',
  'Entertainment',
] as const

export type PodcastCategory = typeof PODCAST_CATEGORIES[number]
