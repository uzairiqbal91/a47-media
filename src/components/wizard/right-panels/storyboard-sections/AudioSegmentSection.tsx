'use client'

/* eslint-disable @typescript-eslint/no-explicit-any */
import { EditableField } from './EditableField'

interface AudioSegmentSectionProps {
  segment: any
  isEditing: boolean
  onUpdateField: (path: string, value: any) => void
}

/** Renders an audio segment: name, timing, script/points, pacing cues. */
export function AudioSegmentSection({ segment, isEditing, onUpdateField }: AudioSegmentSectionProps) {
  const scriptContent = Array.isArray(segment.script_or_points)
    ? segment.script_or_points.join('\n')
    : segment.script_or_points || ''

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground font-sans">
        {segment.timing} · ~{segment.duration_minutes} min
      </p>

      <EditableField
        label="Segment Name"
        value={segment.segment_name || ''}
        isEditing={isEditing}
        onChange={(v) => onUpdateField('segment_name', v)}
      />

      {isEditing && (
        <div className="flex gap-2">
          <EditableField
            label="Timing"
            value={segment.timing || ''}
            isEditing={isEditing}
            onChange={(v) => onUpdateField('timing', v)}
          />
        </div>
      )}

      <div>
        <span className="font-semibold text-muted-foreground text-sm">Content: </span>
        {isEditing ? (
          <textarea
            value={scriptContent}
            onChange={(e) => onUpdateField('script_or_points', e.target.value)}
            className="w-full mt-1 px-2 py-1 border border-primary/30 rounded focus:outline-none focus:ring-1 focus:ring-primary text-sm font-sans"
            rows={6}
            placeholder="Script or talking points"
          />
        ) : Array.isArray(segment.script_or_points) ? (
          <ul className="space-y-1 mt-1">
            {segment.script_or_points.map((point: string, i: number) => (
              <li key={i} className="flex items-start gap-2 text-sm text-foreground font-sans">
                <span className="text-primary mt-1">•</span>
                <span>{point}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-foreground whitespace-pre-wrap italic font-sans">{segment.script_or_points}</p>
        )}
      </div>

      {segment.pacing_cues?.length > 0 && (
        <div className="bg-yellow-50 rounded-lg p-3 border border-yellow-200">
          <h5 className="font-semibold text-yellow-900 mb-2 text-xs">Pacing Cues</h5>
          <ul className="space-y-1">
            {segment.pacing_cues.map((cue: string, i: number) => (
              <li key={i} className="text-xs text-yellow-800">{cue}</li>
            ))}
          </ul>
        </div>
      )}

      {segment.article_anchor && !isEditing && (
        <div className="text-xs text-blue-600 font-sans">📎 {segment.article_anchor}</div>
      )}
    </div>
  )
}
