/**
 * Shared types for the Video Studio page and HeyGen integration.
 * Used by VideoStudio, VideoWizardModal, and all wizard step components.
 */

// ============================================
// HeyGen API Types
// ============================================

export interface HeyGenAvatar {
  avatar_id: string
  avatar_name: string
  preview_image_url?: string
  preview_video_url?: string
}

export interface HeyGenLocale {
  locale: string
  locale_name: string
  language: string
  language_name: string
}

export interface HeyGenVoice {
  voice_id: string
  language: string
  gender: 'male' | 'female'
  name: string
  preview_audio: string
}

// ============================================
// Wizard State Types
// ============================================

export type WizardStep = 'language' | 'script' | 'avatar' | 'settings' | 'background' | 'voice' | 'generate'

export const WIZARD_STEPS: WizardStep[] = [
  'language', 'script', 'avatar', 'settings', 'background', 'voice', 'generate',
]

export const WIZARD_STEP_LABELS: Record<WizardStep, string> = {
  language: 'Language',
  script: 'Script',
  avatar: 'Avatar',
  settings: 'Settings',
  background: 'Background',
  voice: 'Voice',
  generate: 'Generate',
}

export interface AspectRatio {
  label: string
  width: number
  height: number
}

export const ASPECT_RATIOS: AspectRatio[] = [
  { label: '16:9', width: 1920, height: 1080 },
  { label: '9:16', width: 1080, height: 1920 },
  { label: '1:1', width: 1080, height: 1080 },
  { label: '4:3', width: 1440, height: 1080 },
  { label: '21:9', width: 2560, height: 1080 },
]

export type AvatarExpression = 'default' | 'happy'
export type TalkingStyle = 'stable' | 'expressive'

export interface VideoWizardData {
  // Article
  articleId: string | null
  // Language
  locale: string | null
  // Script
  script: string
  scriptLimit: boolean
  // Avatar
  avatarId: string | null
  // Settings
  expression: AvatarExpression
  talkingStyle: TalkingStyle
  aspectRatio: AspectRatio
  // Background
  backgroundUrl: string | null
  // Voice
  voiceId: string | null
  gender: 'male' | 'female'
  // Generation
  emotion: string
  pitch: number
  offsetX: number
  offsetY: number
}

export const DEFAULT_WIZARD_DATA: VideoWizardData = {
  articleId: null,
  locale: null,
  script: '',
  scriptLimit: false,
  avatarId: null,
  expression: 'default',
  talkingStyle: 'stable',
  aspectRatio: ASPECT_RATIOS[0],
  backgroundUrl: null,
  voiceId: null,
  gender: 'male',
  emotion: 'Excited',
  pitch: 5,
  offsetX: 0,
  offsetY: 0,
}

// ============================================
// Video Record (Database)
// ============================================

export type VideoStatus = 'processing' | 'completed' | 'failed'

export interface VideoRecord {
  id: string
  created_at: string
  title: string
  video_url: string
  thumbnail_url: string | null
  status: VideoStatus
  avatar: string
  platform: string
  news_id: string | null
  user_id: string
  heygen_video_id: string | null
  aspect_ratio: string | null
  language: string | null
  voice_id: string | null
  script_text: string | null
}

// ============================================
// Wizard Step Props (shared interface)
// ============================================

export interface WizardStepProps {
  wizardData: VideoWizardData
  updateWizardData: (updates: Partial<VideoWizardData>) => void
}

// ============================================
// Video Generation Types
// ============================================

export interface VideoGenerationPayload {
  avatar: string
  script: string
  voice_id: string
  emotion: string
  language: string
  talking_style: TalkingStyle
  expression: AvatarExpression
  background?: string
  background_type: 'color' | 'image' | 'video'
  width: string
  height: string
  pitch: string
  offset_x: string
  offset_y: string
}

export interface VideoGenerationResponse {
  data?: {
    video_id: string
    status: string
    video_url?: string
    thumbnail_url?: string
  }
  error?: string
}
