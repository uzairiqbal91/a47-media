'use client'

import { Download, Trash2 } from 'lucide-react'
import type { AiVoiceGeneration, VoiceWithSample } from '@/lib/ai/ai-voice-models'

interface VoiceHistoryListProps {
  generations: AiVoiceGeneration[]
  voices: VoiceWithSample[]
  onDelete: (id: string) => void
}

export function VoiceHistoryList({ generations, voices, onDelete }: VoiceHistoryListProps) {
  if (generations.length === 0) {
    return (
      <section className="border-t border-editorial-rule pt-6">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Library</div>
        <p className="text-sm text-muted-foreground">Your generated voiceovers appear here.</p>
      </section>
    )
  }

  const voiceLabel = (id: string) => voices.find((v) => v.id === id)?.label ?? id

  return (
    <section className="border-t border-editorial-rule pt-6">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">Library</div>
      <ul className="space-y-4">
        {generations.map((g) => (
          <li key={g.id} className="border border-editorial-rule rounded-md p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="text-sm text-foreground line-clamp-2" title={g.input_text}>
                {g.input_text}
              </p>
              <button
                type="button"
                aria-label="Delete generation"
                onClick={() => onDelete(g.id)}
                className="shrink-0 rounded p-1.5 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {voiceLabel(g.voice_id)} · {g.word_count.toLocaleString()} words · {g.credits_charged} credit{g.credits_charged === 1 ? '' : 's'}
              {g.duration_sec ? ` · ~${Math.round(g.duration_sec)}s` : ''}
              {' · '}
              {new Date(g.created_at).toLocaleString()}
            </div>
            {g.status === 'completed' && g.audioUrl && (
              <div className="mt-3 flex items-center gap-2">
                <audio controls preload="none" src={g.audioUrl} className="h-9 w-full" />
                <a
                  href={g.audioUrl}
                  download={`voiceover-${g.id.slice(0, 8)}.mp3`}
                  aria-label="Download MP3"
                  className="shrink-0 rounded p-1.5 text-muted-foreground hover:text-foreground"
                >
                  <Download className="h-4 w-4" />
                </a>
              </div>
            )}
            {g.status === 'failed' && (
              <p className="mt-2 text-xs text-destructive">
                Failed — {g.error_message ?? 'unknown error'}. Credits were refunded.
              </p>
            )}
            {(g.status === 'pending' || g.status === 'processing') && (
              <p className="mt-2 text-xs text-muted-foreground">Generating…</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
