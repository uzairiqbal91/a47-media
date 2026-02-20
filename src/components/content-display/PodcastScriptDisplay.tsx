'use client'

import { useState } from 'react'
import type { PodcastScriptOutput } from '@/types/audio-content'

interface PodcastScriptDisplayProps {
  data: PodcastScriptOutput
}

/**
 * Renders a two-person podcast script with dialogue turns visually differentiated
 * by speaker (HOST left-aligned blue, GUEST right-aligned green).
 */
export function PodcastScriptDisplay({ data }: PodcastScriptDisplayProps) {
  const [copied, setCopied] = useState(false)
  const [showSoundDesign, setShowSoundDesign] = useState(false)
  const { script, generation_meta, quality_checks } = data

  const handleCopyFullScript = async () => {
    const fullScript = script.segments
      .map(seg =>
        seg.dialogue
          .map(turn => `${turn.speaker}: ${turn.text}`)
          .join('\n')
      )
      .join('\n\n')
    await navigator.clipboard.writeText(fullScript)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="max-w-2xl mx-auto">
      {/* Metadata bar */}
      <div className="flex items-center justify-between mb-4 pb-3 border-b border-neutral-100">
        <div className="flex items-center gap-4 text-xs text-neutral-500">
          <span className="px-2 py-1 bg-purple-100 text-purple-700 rounded-full font-semibold">
            {generation_meta.format}
          </span>
          <span className="font-semibold text-neutral-600">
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

      {/* Speaker personas */}
      {generation_meta.speakers && generation_meta.speakers.length > 0 && (
        <div className="grid grid-cols-2 gap-3 mb-5">
          {generation_meta.speakers.map((speaker) => (
            <div
              key={speaker.role}
              className={`rounded-lg border px-4 py-3 ${
                speaker.role === 'HOST'
                  ? 'bg-blue-50 border-blue-200'
                  : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                  speaker.role === 'HOST'
                    ? 'bg-blue-200 text-blue-800'
                    : 'bg-emerald-200 text-emerald-800'
                }`}>
                  {speaker.role}
                </span>
                <span className="font-semibold text-neutral-900 text-sm">{speaker.name}</span>
              </div>
              <p className="text-xs text-neutral-600">{speaker.personality}</p>
            </div>
          ))}
        </div>
      )}

      {/* Segment cards with dialogue */}
      <div className="space-y-5 mb-6">
        {script.segments.map((segment, segIdx) => (
          <div
            key={segIdx}
            className="bg-white/60 rounded-xl border border-neutral-200 overflow-hidden"
          >
            {/* Segment header */}
            <div className="flex items-center gap-3 px-5 py-3 bg-neutral-50 border-b border-neutral-100">
              <span className="w-7 h-7 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center text-xs font-bold">
                {segIdx + 1}
              </span>
              <h4 className="font-bold text-neutral-900 text-sm">{segment.segment_name}</h4>
              <span className="px-2 py-0.5 bg-neutral-200 text-neutral-600 rounded text-xs font-semibold">
                {segment.timing}
              </span>
              <span className="text-xs text-neutral-500">
                ~{segment.duration_minutes} min
              </span>
              <span className="ml-auto text-xs font-semibold text-neutral-400">
                {segment.dialogue.length} turns
              </span>
            </div>

            {/* Dialogue turns */}
            <div className="px-5 py-4 space-y-3">
              {segment.dialogue.map((turn, turnIdx) => {
                const isHost = turn.speaker === 'HOST'
                return (
                  <div
                    key={turnIdx}
                    className={`flex gap-3 ${isHost ? '' : 'flex-row-reverse'}`}
                  >
                    {/* Speaker badge */}
                    <div className={`flex-shrink-0 mt-1 px-2 py-0.5 rounded text-[10px] font-bold ${
                      isHost
                        ? 'bg-blue-100 text-blue-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}>
                      {turn.speaker}
                    </div>
                    {/* Dialogue bubble */}
                    <div className={`flex-1 rounded-lg px-4 py-3 text-sm leading-relaxed ${
                      isHost
                        ? 'bg-blue-50 border border-blue-100 text-neutral-800'
                        : 'bg-emerald-50 border border-emerald-100 text-neutral-800'
                    }`}>
                      {turn.text}
                      {turn.article_anchor && (
                        <p className="text-[10px] text-neutral-400 italic mt-2">
                          Source: {turn.article_anchor}
                        </p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Sound design section */}
      {script.sound_design && script.sound_design.length > 0 && (
        <div className="mb-6">
          <button
            onClick={() => setShowSoundDesign(!showSoundDesign)}
            className="flex items-center gap-2 text-xs font-semibold text-neutral-500 hover:text-neutral-700 transition-colors"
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
                <div key={idx} className="flex items-center gap-3 px-3 py-2 bg-neutral-50 rounded-lg text-xs">
                  <span className="font-semibold text-neutral-500 min-w-[60px]">{sd.timing}</span>
                  <span className="text-neutral-700">{sd.element}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Quality checks */}
      {quality_checks && (
        <div className="text-xs text-neutral-400 flex items-center gap-4 pt-3 border-t border-neutral-100">
          <QualityBadge label="Angle" value={quality_checks.angle_fidelity} />
          <QualityBadge label="Lens" value={quality_checks.lens_alignment} />
          <QualityBadge label="Pacing" value={quality_checks.pacing_naturalness} />
          <QualityBadge label="Words" value={quality_checks.word_count_check} />
        </div>
      )}
    </div>
  )
}

function QualityBadge({ label, value }: { label: string; value: string }) {
  const isPassing = value?.toLowerCase().startsWith('pass')
  return (
    <span className={`flex items-center gap-1 ${isPassing ? 'text-green-600' : 'text-neutral-400'}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${isPassing ? 'bg-green-500' : 'bg-neutral-300'}`} />
      {label}
    </span>
  )
}
