/** Maps provider errors to safe, actionable messages for image creators. */

export interface ImageError {
  label: string
  suggestion: string
}

const ERROR_PATTERNS: Array<{ patterns: string[]; label: string; suggestion: string }> = [
  {
    patterns: ['sensitive', 'content policy', 'moderation', 'safety', 'prohibited', 'ipinfringement', 'refus'],
    label: 'Prompt blocked by safety checks',
    suggestion: 'Try rephrasing it and remove restricted or sensitive details.',
  },
  {
    patterns: ['rate limit', '429', 'too many requests', 'throttl'],
    label: 'Image service is busy',
    suggestion: 'Wait a minute and try again, or choose a different model.',
  },
  {
    patterns: ['timed out', 'timeout', 'timed_out'],
    label: 'Image generation timed out',
    suggestion: 'Try again with a simpler prompt or fewer reference images.',
  },
  {
    patterns: ['file too large', 'payload too large', '413', 'download failed', 'reference image'],
    label: 'Reference image could not be used',
    suggestion: 'Re-upload a smaller reference image and try again.',
  },
  {
    patterns: ['model unavailable', 'model not found', 'unsupported model', 'no longer supported'],
    label: 'Image model is unavailable',
    suggestion: 'Choose a different image model and try again.',
  },
]

const DEFAULT_ERROR: ImageError = {
  label: 'Image generation could not be completed',
  suggestion: 'Please try again. If it keeps happening, choose a different model.',
}

export function categorizeImageError(errorMessage: string | null | undefined): ImageError {
  if (!errorMessage) return DEFAULT_ERROR

  const lower = errorMessage.toLowerCase()
  const match = ERROR_PATTERNS.find(({ patterns }) => patterns.some(pattern => lower.includes(pattern)))
  return match ? { label: match.label, suggestion: match.suggestion } : DEFAULT_ERROR
}
