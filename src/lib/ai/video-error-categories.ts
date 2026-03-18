/** Maps raw error_message strings to user-friendly labels + actionable suggestions */

export interface VideoError {
  label: string
  suggestion: string
}

const ERROR_PATTERNS: Array<{ patterns: string[]; label: string; suggestion: string }> = [
  {
    patterns: ['content policy', 'moderation', 'safety', 'prohibited', 'sensitive', 'nsfw', 'violat'],
    label: 'Content policy violation',
    suggestion: 'Try rephrasing — avoid restricted subjects.',
  },
  {
    patterns: ['timed out', 'timeout', 'timed_out'],
    label: 'Generation timed out',
    suggestion: 'Try a simpler prompt or shorter duration.',
  },
  {
    patterns: ['rate limit', '429', 'too many', 'throttl'],
    label: 'Service busy',
    suggestion: 'Please try again in a few minutes.',
  },
  {
    patterns: ['expired'],
    label: 'Job expired',
    suggestion: 'Please try again.',
  },
  {
    patterns: ['model', 'unsupported', 'no longer supported'],
    label: 'Model unavailable',
    suggestion: 'Try a different model.',
  },
  {
    patterns: ['invalid', 'ssrf', 'video url', 'download failed'],
    label: 'Download error',
    suggestion: 'Please try again.',
  },
  {
    patterns: ['submit', 'failed to submit'],
    label: 'Submission failed',
    suggestion: 'Check your prompt and try again.',
  },
]

const DEFAULT_ERROR: VideoError = {
  label: 'Generation failed',
  suggestion: 'Try again or simplify your prompt.',
}

export function categorizeVideoError(errorMessage: string | null | undefined): VideoError {
  if (!errorMessage) return DEFAULT_ERROR

  const lower = errorMessage.toLowerCase()
  for (const { patterns, label, suggestion } of ERROR_PATTERNS) {
    if (patterns.some(p => lower.includes(p))) {
      return { label, suggestion }
    }
  }

  return DEFAULT_ERROR
}
