// ============================================
// AUDIO CONTENT TYPE DEFINITIONS
// ============================================

export interface AudioScriptSegment {
  segment_name: string
  timing: string
  duration_minutes: number
  script: string           // TTS-ready text — pacing via punctuation (ellipses, dashes, short sentences)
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
