'use client'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Check } from 'lucide-react'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import type { AudioFileMetadata } from '@/types/database'

interface AudioGenerationPanelProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  content: any
  isGeneratingAudio: boolean
  audioProgress: string | null
  audioError: string | null
  audioFile: AudioFileMetadata | null
  isScriptApproved: boolean
  onApproveScript: () => void
  onGenerateAudio: () => void
  onResetAudio: () => void
}

/**
 * Audio format control panel: voice info (hardcoded Ali/Aisha), a script-review
 * approval gate, the Generate Audio button, and a re-generate link once audio
 * exists. Renders nothing unless the content is an audio or podcast script.
 */
export function AudioGenerationPanel({
  content,
  isGeneratingAudio,
  audioProgress,
  audioError,
  audioFile,
  isScriptApproved,
  onApproveScript,
  onGenerateAudio,
  onResetAudio,
}: AudioGenerationPanelProps) {
  if (!content || (!isAudioScriptOutput(content) && !isPodcastScriptOutput(content))) {
    return null
  }

  const isPodcast = isPodcastScriptOutput(content)
  const totalTurns = isPodcast
    ? content.script.segments.reduce((acc: number, seg: { dialogue?: unknown[] }) => acc + (seg.dialogue?.length || 0), 0)
    : content.script.segments.length

  return (
    <div className="mb-6 p-4 bg-muted/50 rounded-xl border">
      <h4 className="font-bold text-foreground mb-3 text-sm flex items-center gap-2 font-display">
        <svg className="w-4 h-4 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
        </svg>
        Audio Generation
        {isPodcast && (
          <span className="text-xs bg-editorial-callout text-editorial-teal px-2 py-0.5 rounded-full font-semibold">
            2-person
          </span>
        )}
      </h4>

      {/* Voice info (hardcoded Ali + Aisha) */}
      <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground font-sans">
        <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded font-medium">Ali (Host)</span>
        {isPodcast && <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded font-medium">Aisha (Guest)</span>}
      </div>

      {/* Script review gate */}
      {!isScriptApproved && !audioFile && (
        <div className="mb-3">
          <p className="text-xs text-muted-foreground mb-2 font-sans">
            Review the script in the right panel. When satisfied, approve to generate audio.
          </p>
          <Button
            variant="default"
            size="default"
            onClick={onApproveScript}
            className="w-full"
          >
            <Check className="w-4 h-4" />
            Approve Script
          </Button>
        </div>
      )}

      {/* Audio error */}
      {audioError && (
        <div className="mb-3 px-3 py-2 bg-destructive/5 border border-destructive/20 rounded-lg text-xs text-destructive">
          {audioError}
        </div>
      )}

      {/* Generate button (shown after script approval) */}
      {isScriptApproved && !audioFile && (
        <Button
          variant="default"
          size="default"
          onClick={onGenerateAudio}
          disabled={isGeneratingAudio}
          className="w-full"
        >
          {isGeneratingAudio ? (
            <>
              <Spinner className="w-4 h-4" />
              {audioProgress || `Synthesising ${totalTurns} ${isPodcast ? 'dialogue turns' : 'segments'}...`}
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
              </svg>
              Generate Audio
            </>
          )}
        </Button>
      )}

      {/* Re-generate link (when audio already generated) */}
      {audioFile && (
        <button
          onClick={onResetAudio}
          className="text-xs text-primary hover:text-primary/80 font-semibold"
        >
          Re-generate audio
        </button>
      )}
    </div>
  )
}
