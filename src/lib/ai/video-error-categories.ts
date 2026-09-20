/** Maps raw error_message strings to user-friendly labels + actionable suggestions */

import { AI_VIDEO_MODELS, isValidModelId } from '@/lib/ai/ai-video-models'

export interface VideoError {
  label: string
  suggestion: string
}

const ERROR_PATTERNS: Array<{ patterns: string[]; label: string; suggestion: string }> = [
  {
    patterns: ['output audio may be related to copyright restrictions', 'audio copyright'],
    label: 'Generated audio was rejected',
    suggestion: 'The provider flagged the generated audio for possible copyright restrictions. Try again with audio disabled.',
  },
  // Face rejection — MUST be before content policy (face errors contain 'sensitive')
  {
    patterns: ['sensitivecontent', 'sensitive content detected', 'privacyinformation', 'real person face', 'face detected'],
    label: 'Real faces not supported',
    suggestion: 'This model does not allow real human faces in reference uploads. Use illustrated, cartoon, or non-photorealistic images instead.',
  },
  {
    patterns: ['copyright', 'copyrighted', 'brand', 'trademark', 'ip infringement'],
    label: 'Copyrighted character or brand detected',
    suggestion: 'Remove copyrighted character names, celebrity names, brand names, or logos, then describe the original look you want instead.',
  },
  {
    patterns: ['content policy', 'moderation', 'safety', 'prohibited', 'nsfw', 'violat', 'datainspectionfailed'],
    label: 'Content policy violation',
    suggestion: 'Your prompt or reference image was flagged. Remove any violence, nudity, or copyrighted characters and try again.',
  },
  {
    patterns: ['timed out', 'timeout', 'timed_out'],
    label: 'Generation timed out',
    suggestion: 'Generation took too long. Try a shorter duration (5s), simpler scene, or switch to a different model.',
  },
  {
    patterns: ['account balance not enough', 'code 1102', 'pack exhausted'],
    label: 'Model unavailable',
    suggestion: 'This Kling route is out of provider quota. Try again shortly, or switch to a different model.',
  },
  {
    patterns: ['rate limit', '429', 'too many', 'throttl'],
    label: 'Service busy',
    suggestion: 'Too many requests right now. Wait a minute and try again, or switch to a different model.',
  },
  {
    patterns: ['expired'],
    label: 'Job expired',
    suggestion: 'This job expired before completing. Try again — if it keeps happening, try a shorter duration.',
  },
  {
    patterns: ['model', 'unsupported', 'no longer supported'],
    label: 'Model unavailable',
    suggestion: 'This model is currently unavailable. Switch to Wan 2.7 T2V or another available model.',
  },
  {
    patterns: ['pixel count', 'resolution not supported'],
    label: 'Invalid resolution',
    suggestion: 'Reference video resolution must be 480p–720p. Resize your video and try again.',
  },
  {
    patterns: ['resource download failed', 'download failed', 'video url'],
    label: 'Reference file expired',
    suggestion: 'A reference file couldn\'t be downloaded (URL may have expired). Re-upload your reference and try again.',
  },
  {
    patterns: ['too large', '413', 'payload too large', 'file size'],
    label: 'File too large',
    suggestion: 'Your uploaded file exceeds the size limit. Compress or resize it and try again.',
  },
  {
    patterns: ['invalid', 'ssrf'],
    label: 'Invalid input',
    suggestion: 'One of your inputs was rejected. Check your reference files and prompt, then try again.',
  },
  {
    patterns: ['submit', 'failed to submit'],
    label: 'Submission failed',
    suggestion: 'Failed to submit to the AI provider. Check your prompt and try again.',
  },
]

const DEFAULT_ERROR: VideoError = {
  label: 'Generation failed',
  suggestion: 'Try again with a different prompt or model.',
}

export function categorizeVideoError(errorMessage: string | null | undefined, model?: string): VideoError {
  if (!errorMessage) return DEFAULT_ERROR

  const lower = errorMessage.toLowerCase()
  for (const { patterns, label, suggestion } of ERROR_PATTERNS) {
    if (patterns.some(p => lower.includes(p))) {
      if (label === 'Real faces not supported') {
        const modelLabel = model && isValidModelId(model) ? AI_VIDEO_MODELS[model].label : 'This model'
        return {
          label,
          suggestion: `${modelLabel} does not allow real human faces in reference uploads. Use illustrated, cartoon, or non-photorealistic images instead.`,
        }
      }
      return { label, suggestion }
    }
  }

  return DEFAULT_ERROR
}
