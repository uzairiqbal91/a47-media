'use client'

import { useState } from 'react'
import type { AudioScriptOutput } from '@/types/audio-content'

interface AudioScriptDisplayProps {
  data: AudioScriptOutput
}

/**
 * Renders structured audio script with segment cards, pacing cue highlighting,
 * and sound design metadata.
 */
export function AudioScriptDisplay({ data }: AudioScriptDisplayProps) {
  const [copied, setCopied] = useState(false)
  const [showSoundDesign, setShowSoundDesign] = useState(false)
  const { script, generation_meta, quality_checks } = data

  const handleCopyFullScript = async () => {
    const fullScript = script.segments
      .map(s => s.script)
      .join('\n\n')
    await navigator.clipboard.writeText(fullScript)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="max-w-2xl mx-auto">
      {/* Metadata bar */}
      <div className="flex items-center justify-between mb-4 pb-3 border-b border">
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span className="px-2 py-1 bg-green-100 text-green-700 rounded-full font-semibold">
            {generation_meta.format}
          </span>
          <span className="font-semibold text-muted-foreground">
            {generation_meta.word_count || '?'} words
          </span>
          <span>{generation_meta.total_duration}</span>
          <span>{generation_meta.segment_count} segments</span>
        </div>
        <button
          onClick={handleCopyFullScript}
          className="px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/5 rounded-lg transition-colors flex items-center gap-1.5"
        >
          {copied ? (
            <>
              <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
              </svg>
              Copied!
            </>
          ) : (
            <>
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
              </svg>
              Copy Full Script
            </>
          )}
        </button>
      </div>

      {/* Segment cards */}
      <div className="space-y-4 mb-6">
        {script.segments.map((segment, idx) => {
          const charCount = segment.script.length
          return (
            <div
              key={idx}
              className="bg-muted/50 rounded-xl border border overflow-hidden"
            >
              {/* Segment header */}
              <div className="flex items-center gap-3 px-5 py-3 bg-muted/50 border-b border">
                <span className="w-7 h-7 rounded-full bg-green-100 text-green-700 flex items-center justify-center text-xs font-bold">
                  {idx + 1}
                </span>
                <h4 className="font-bold text-foreground text-sm">{segment.segment_name}</h4>
                <span className="px-2 py-0.5 bg-muted text-muted-foreground rounded text-xs font-semibold">
                  {segment.timing}
                </span>
                <span className="text-xs text-muted-foreground">
                  ~{segment.duration_minutes} min
                </span>
                <span className="ml-auto text-xs font-semibold text-muted-foreground/60">
                  {charCount} chars
                </span>
              </div>

              {/* Script body with pacing cue highlighting */}
              <div className="px-5 py-4">
                <div className="text-foreground leading-relaxed text-sm whitespace-pre-wrap">
                  <HighlightedScript text={segment.script} />
                </div>
              </div>

              {/* Per-segment TTS instructions */}
              {segment.tts_instructions && (
                <div className="px-5 pb-4">
                  <div className="bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                    <p className="text-xs font-semibold text-blue-700 mb-1">TTS Instructions</p>
                    <p className="text-xs text-blue-900/90 leading-relaxed whitespace-pre-wrap">
                      {segment.tts_instructions}
                    </p>
                  </div>
                </div>
              )}

              {/* Pacing cues panel */}
              {segment.pacing_cues && segment.pacing_cues.length > 0 && (
                <div className="px-5 pb-4">
                  <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <p className="text-xs font-semibold text-amber-700 mb-1">Pacing Cues</p>
                    <div className="flex flex-wrap gap-1.5">
                      {segment.pacing_cues.map((cue, cueIdx) => (
                        <span
                          key={cueIdx}
                          className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded text-xs"
                        >
                          {cue}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Article anchor */}
              {segment.article_anchor && (
                <div className="px-5 pb-3">
                  <p className="text-xs text-muted-foreground/60 italic">
                    Source: {segment.article_anchor}
                  </p>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Sound design section (collapsed by default) */}
      {script.sound_design && script.sound_design.length > 0 && (
        <div className="mb-6">
          <button
            onClick={() => setShowSoundDesign(!showSoundDesign)}
            className="flex items-center gap-2 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
          >
            <svg
              className={`w-4 h-4 transition-transform ${showSoundDesign ? 'rotate-90' : ''}`}
              fill="none" viewBox="0 0 24 24" stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
            Sound Design Notes ({script.sound_design.length})
          </button>
          {showSoundDesign && (
            <div className="mt-2 space-y-1.5">
              {script.sound_design.map((sd, idx) => (
                <div key={idx} className="flex items-center gap-3 px-3 py-2 bg-muted/50 rounded-lg text-xs">
                  <span className="font-semibold text-muted-foreground min-w-[60px]">{sd.timing}</span>
                  <span className="text-foreground">{sd.element}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Quality checks */}
      {quality_checks && (
        <div className="text-xs text-muted-foreground/60 flex items-center gap-4 pt-3 border-t border">
          <QualityBadge label="Angle" value={quality_checks.angle_fidelity} />
          <QualityBadge label="Lens" value={quality_checks.lens_alignment} />
          <QualityBadge label="Pacing" value={quality_checks.pacing_naturalness} />
          <QualityBadge label="Words" value={quality_checks.word_count_check} />
        </div>
      )}
    </div>
  )
}

/** Highlights inline pacing cues like (PAUSE), (SLOWER), (EMPHASIZE: "...") in amber */
function HighlightedScript({ text }: { text: string }) {
  // Match parenthetical pacing cues
  const parts = text.split(/(\([A-Z][A-Z :"].*?\))/g)

  return (
    <>
      {parts.map((part, idx) => {
        if (/^\([A-Z]/.test(part)) {
          return (
            <span key={idx} className="bg-amber-100 text-amber-800 px-1 rounded text-xs font-semibold">
              {part}
            </span>
          )
        }
        return <span key={idx}>{part}</span>
      })}
    </>
  )
}

function QualityBadge({ label, value }: { label: string; value: string }) {
  const isPassing = value?.toLowerCase().startsWith('pass')
  return (
    <span className={`flex items-center gap-1 ${isPassing ? 'text-green-600' : 'text-muted-foreground/60'}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${isPassing ? 'bg-green-500' : 'bg-muted-foreground/60'}`} />
      {label}
    </span>
  )
}
