import { Sparkles } from 'lucide-react'

/**
 * Small presentational chip rendered next to a captured-answer field label
 * when the value was populated by transcript extraction and has not yet been
 * mutated by the AM (see U6's `field_origin_flags`).
 *
 * The visibility logic — comparing the current field value to the originally
 * extracted value and to `field_origin_flags[key]` — lives in `InterviewStep`.
 * This component renders only the chip itself; it never decides whether to
 * show or hide.
 */
export function ExtractedFromTranscriptBadge() {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-amber-600 bg-amber-500/10 border border-amber-500/20 rounded-full px-2 py-0.5">
      <Sparkles className="w-3 h-3" />
      AI-extracted
    </span>
  )
}
