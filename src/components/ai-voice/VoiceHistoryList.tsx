'use client'

import { useState } from 'react'
import { Download, Loader2, Trash2 } from 'lucide-react'
import type { AiVoiceGeneration, VoiceWithSample } from '@/lib/ai/ai-voice-models'

interface VoiceHistoryListProps {
  generations: AiVoiceGeneration[]
  voices: VoiceWithSample[]
  onDelete?: (id: string) => void
  showHeading?: boolean
}

export function VoiceHistoryList({ generations, voices, onDelete, showHeading = true }: VoiceHistoryListProps) {
  // Declared above the empty-list early return — hooks cannot live after it.
  const [expired, setExpired] = useState<Record<string, boolean>>({})

  if (generations.length === 0) {
    return (
      <section className="border-t border-editorial-rule pt-6">
        {showHeading && <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Library</div>}
        <p className="text-sm text-muted-foreground">Your generated voiceovers appear here.</p>
      </section>
    )
  }

  const legacyVoiceLabel = (id: string) => voices.find((v) => v.id === id)?.label ?? id

  return (
    <section className="border-t border-editorial-rule pt-6">
      {showHeading && <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">Library</div>}
      <ul className="space-y-4">
        {generations.map((g) => {
          const downloadFormat = g.audio_format === 'wav' ? 'WAV' : 'MP3'
          const downloadExtension = downloadFormat.toLowerCase()
          const characterCount = g.char_count ?? Array.from(g.input_text.trim()).length
          const isGenerating = g.status === 'pending' || g.status === 'processing'
          return (
          <li
            key={g.id}
            role={isGenerating ? 'status' : undefined}
            aria-label={isGenerating ? 'Generating voiceover' : undefined}
            className="border border-editorial-rule rounded-md p-3 lg:p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 text-sm text-foreground line-clamp-2" title={g.input_text}>
                {g.input_text}
              </p>
              {onDelete && !isGenerating && (
                <button
                  type="button"
                  aria-label="Delete generation"
                  onClick={() => onDelete(g.id)}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded p-1.5 text-muted-foreground hover:text-destructive lg:h-auto lg:w-auto"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {g.voice_label ?? legacyVoiceLabel(g.voice_id)} · {characterCount.toLocaleString()} characters · {g.credits_charged} credit{g.credits_charged === 1 ? '' : 's'}
              {g.duration_sec ? ` · ~${Math.round(g.duration_sec)}s` : ''}
              {' · '}
              {new Date(g.created_at).toLocaleString()}
            </div>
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
                <a
                  href={g.audioUrl}
                  download={`voiceover-${g.id.slice(0, 8)}.${downloadExtension}`}
                  aria-label={`Download ${downloadFormat}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded p-1.5 text-muted-foreground hover:text-foreground lg:h-auto lg:w-auto"
                >
                  <Download className="h-4 w-4" />
                </a>
              </div>
            )}
            {expired[g.id] && (
              <p className="mt-2 text-xs text-muted-foreground">
                This playback link has expired. Refresh the page to get a fresh one.
              </p>
            )}
            {/*
              The refund line is driven by the COLUMN, never asserted.
              This used to read "Credits were refunded." unconditionally, which is
              wrong in exactly the case the user most needs to know about — the
              refund itself failing.
            */}
            {g.status === 'failed' && (
              <p className="mt-2 text-xs text-destructive">
                Failed — {g.error_message ?? 'unknown error'}
                {/*
                  `validation` rows are skipped entirely: the deduct errored and may
                  or may not have committed, so both "refunded" and "could not be
                  returned" would assert a charge we cannot confirm. An ops alert
                  already carries those for a human to reconcile.
                */}
                {g.credits_charged > 0 && g.error_code !== 'validation' && (
                  g.credits_refunded ? (
                    <> Your {g.credits_charged} credit{g.credits_charged === 1 ? '' : 's'} {g.credits_charged === 1 ? 'was' : 'were'} refunded.</>
                  ) : (
                    <>
                      {' '}
                      <span className="font-medium">
                        Your {g.credits_charged} credit{g.credits_charged === 1 ? '' : 's'} could not be
                        returned automatically — our team has been notified.
                      </span>
                    </>
                  )
                )}
              </p>
            )}
            {isGenerating && (
              <div className="mt-3 flex h-10 items-center gap-3 rounded-full bg-muted px-4 animate-pulse">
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
