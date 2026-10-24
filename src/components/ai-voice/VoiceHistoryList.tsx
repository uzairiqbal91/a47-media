'use client'

import { useEffect, useRef, useState } from 'react'
import { Download, Loader2, Trash2 } from 'lucide-react'
import { downloadFile } from '@/components/ai-videos/utils'
import type { AiVoiceGeneration, VoiceWithSample } from '@/lib/ai/ai-voice-models'
import { formatUsageDollars } from '@/lib/usage/prices'

interface VoiceHistoryListProps {
  active?: boolean
  generations: AiVoiceGeneration[]
  voices: VoiceWithSample[]
  onDelete?: (id: string) => void
  onOpen?: (generation: AiVoiceGeneration) => void
  showHeading?: boolean
}

export function VoiceHistoryList({ active = true, generations, voices, onDelete, onOpen, showHeading = true }: VoiceHistoryListProps) {
  // Declared above the empty-list early return — hooks cannot live after it.
  const [expired, setExpired] = useState<Record<string, boolean>>({})
  const historyRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!active) historyRef.current?.querySelectorAll('audio').forEach(audio => audio.pause())
  }, [active])

  if (generations.length === 0) {
    return (
      <section>
        {showHeading && <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Library</div>}
        <p className="text-sm text-muted-foreground">Your generated voiceovers appear here.</p>
      </section>
    )
  }

  const legacyVoiceLabel = (id: string) => voices.find((v) => v.id === id)?.label ?? id

  return (
    <section ref={historyRef}>
      {showHeading && <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">Library</div>}
      <ul className="space-y-3">
        {generations.map((g) => {
          const downloadFormat = g.audio_format === 'wav' ? 'WAV' : 'MP3'
          const downloadExtension = downloadFormat.toLowerCase()
          const characterCount = g.char_count ?? Array.from(g.input_text.trim()).length
          const isGenerating = g.status === 'pending' || g.status === 'processing'
          const refundSettled = g.credits_refunded || g.credits_charged === 0
          const deletable = g.status === 'completed' || (g.status === 'failed' && refundSettled && g.error_code !== 'validation')
          const refundLine = g.status !== 'failed' || g.credits_charged === 0 || g.error_code === 'validation'
            ? null
            : g.credits_refunded
              ? `${formatUsageDollars(g.credits_charged)} returned.`
              : 'Your refund is being checked.'
          return (
          <li
            key={g.id}
            role={isGenerating ? 'status' : undefined}
            aria-label={isGenerating ? 'Generating voiceover' : undefined}
            className="rounded-xl border border-border bg-card p-4 shadow-sm"
          >
            <div className="flex items-start justify-between gap-3">
              <button type="button" data-media-key={`voice:${g.id}`} onClick={() => onOpen?.(g)} className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open voiceover: ${g.input_text}`}>
                <p className="line-clamp-2 text-sm text-foreground" title={g.input_text}>{g.input_text}</p>
              </button>
              {onDelete && deletable && (
                <button
                  type="button"
                  aria-label="Delete generation"
                  onClick={() => onDelete(g.id)}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive lg:h-9 lg:w-9"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <button type="button" onClick={() => onOpen?.(g)} className="mt-1 block text-left text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {g.voice_label ?? legacyVoiceLabel(g.voice_id)} · {characterCount.toLocaleString()} characters · {formatUsageDollars(g.credits_charged)}
              {g.duration_sec ? ` · ~${Math.round(g.duration_sec)}s` : ''}
              {' · '}
              {new Date(g.created_at).toLocaleString()}
            </button>
            {g.sourceLabel && <p className="mt-1 text-xs text-muted-foreground">{g.sourceLabel}</p>}
            {g.status === 'completed' && g.audioUrl && (
              <div className="mt-3 flex min-w-0 items-center gap-2">
                {/*
                  Signed URLs expire after an hour. Without this the player just
                  goes dead on a tab left open, with no way for the user to tell
                  a stale link from a lost file.
                */}
                <audio
                  controls
                  preload="none"
                  src={g.audioUrl}
                  onError={() => setExpired((e) => ({ ...e, [g.id]: true }))}
                  className="h-9 min-w-0 flex-1"
                />
                <button
                  type="button"
                  onClick={() => void downloadFile(g.audioUrl!, `voiceover-${g.id.slice(0, 8)}.${downloadExtension}`)}
                  aria-label={`Download ${downloadFormat}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:h-9 lg:w-9"
                >
                  <Download className="h-4 w-4" />
                </button>
              </div>
            )}
            {expired[g.id] && (
              <p className="mt-2 text-xs text-muted-foreground">
                This playback link has expired. Refresh the page to get a fresh one.
              </p>
            )}
            {g.status === 'failed' && <p className="mt-1 text-xs text-destructive">{g.error_message ?? 'Voice generation failed. Please try again.'}{refundLine ? ` ${refundLine}` : ''}</p>}
            {g.status === 'cancelled' && <p className="mt-1 text-xs text-muted-foreground">Cancelled.{g.credits_refunded && g.credits_charged > 0 ? ` ${formatUsageDollars(g.credits_charged)} returned.` : ''}</p>}
            {isGenerating && (
              <div
                className="mt-3 flex h-10 items-center gap-3 rounded-full bg-muted px-4"
              >
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
                <span className="text-xs text-muted-foreground">Generating…</span>
                <span className="h-1.5 min-w-0 flex-1 rounded-full bg-muted-foreground/20" aria-hidden="true" />
              </div>
            )}
          </li>
          )
        })}
      </ul>
    </section>
  )
}
