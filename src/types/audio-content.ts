// ============================================
// AUDIO CONTENT TYPE DEFINITIONS
// ============================================

export interface AudioScriptSegment {
  segment_name: string
  timing: string
  duration_minutes: number
  script: string           // TTS-ready text — pacing via punctuation (ellipses, dashes, short sentences)
  tts_instructions?: string // Per-segment TTS delivery instructions (pitch, speed, emotion, characteristics)
  pacing_cues?: string[]   // Legacy — kept for backward compat with older scripts
  article_anchor?: string
}

export interface AudioSoundDesignElement {
  timing: string
  element: string
}

export interface AudioScriptOutput {
  generation_meta: {
    format: string
    total_duration: string
    word_count: number
    segment_count: number
  }
  script: {
    segments: AudioScriptSegment[]
    sound_design: AudioSoundDesignElement[]
    segue_suggestions?: string[]  // Legacy — removed from new prompt
  }
  quality_checks: {
    angle_fidelity: string
    lens_alignment: string
    pacing_naturalness: string
    word_count_check: string
  }
}

// ============================================
// PODCAST (2-PERSON CONVERSATIONAL) TYPE DEFINITIONS
// ============================================

export interface PodcastDialogueTurn {
  speaker: 'HOST' | 'GUEST'
  text: string                    // TTS-ready dialogue line
  tts_instructions?: string       // Per-turn TTS delivery instructions (pitch, speed, emotion, characteristics)
  article_anchor?: string
}

export interface PodcastSegment {
  segment_name: string            // e.g. "Opening", "Deep Dive", "Wrap-up"
  timing: string
  duration_minutes: number
  dialogue: PodcastDialogueTurn[] // Ordered list of speaker turns
}

export interface PodcastScriptOutput {
  generation_meta: {
    format: string
    total_duration: string
    word_count: number
    segment_count: number
    speakers: { role: 'HOST' | 'GUEST'; name: string; personality: string }[]
  }
  script: {
    segments: PodcastSegment[]
    sound_design: AudioSoundDesignElement[]
  }
  quality_checks: {
    angle_fidelity: string
    lens_alignment: string
    pacing_naturalness: string
    word_count_check: string
  }
}

export function isPodcastScriptOutput(data: unknown): data is PodcastScriptOutput {
  const d = data as Record<string, unknown> | null | undefined
  if (!d || typeof d !== 'object') return false
  const script = d.script as Record<string, unknown> | undefined
  if (!script || typeof script !== 'object') return false
  const segments = script.segments
  if (!Array.isArray(segments) || segments.length === 0) return false
  const first = segments[0] as Record<string, unknown> | undefined
  return Array.isArray(first?.dialogue) && (first.dialogue as unknown[]).length > 0
}

export function isAudioScriptOutput(data: unknown): data is AudioScriptOutput {
  const d = data as Record<string, unknown> | null | undefined
  if (!d || typeof d !== 'object') return false
  const script = d.script as Record<string, unknown> | undefined
  if (!script || typeof script !== 'object') return false
  const segments = script.segments
  if (!Array.isArray(segments) || segments.length === 0) return false
  const first = segments[0] as Record<string, unknown> | undefined
  return typeof first?.script === 'string' && typeof first?.segment_name === 'string'
}
