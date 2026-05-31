'use client'

/* eslint-disable @typescript-eslint/no-explicit-any */
import { EditableField } from './EditableField'

interface VideoActSectionProps {
  act: any
  actIndex: number
  isEditing: boolean
  onUpdateField: (path: string, value: any) => void
  images?: Record<string, string>
  polling?: boolean
}

/** Renders a video act: its beats with optional storyboard images + editable fields. */
export function VideoActSection({ act, actIndex, isEditing, onUpdateField, images, polling }: VideoActSectionProps) {
  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground font-sans">
        {act.timing} · {act.beats?.length || 0} beats
      </p>
      {act.beats?.map((beat: any, beatIndex: number) => {
        const imageKey = `act-${actIndex}-beat-${beatIndex}`
        const imageUrl = images?.[imageKey]

        return (
        <div key={beatIndex} className="border-l-4 border-primary pl-4 space-y-2 text-sm">
          {/* Storyboard image (video beats only) */}
          {imageUrl ? (
            <div className="rounded-lg overflow-hidden border border-border mb-2">
              <img
                src={imageUrl}
                alt={`Beat ${beat.beat_number} storyboard`}
                className="w-full aspect-[4/3] object-cover"
                loading="lazy"
              />
            </div>
          ) : images !== undefined ? (
            <div className={`w-full aspect-[4/3] rounded-lg border border-dashed border-border mb-2 flex items-center justify-center ${polling ? 'bg-muted/50 animate-pulse' : 'bg-muted/30'}`}>
              <span className="text-xs text-muted-foreground">
                {polling ? 'Generating...' : 'Image unavailable'}
              </span>
            </div>
          ) : null}

          <div className="flex items-start justify-between mb-1">
            <h5 className="font-bold text-primary font-display">Beat {beat.beat_number}</h5>
            <span className="text-xs font-mono bg-primary/10 text-primary px-2 py-1 rounded">{beat.timing}</span>
          </div>

          <div>
            <span className="font-semibold text-muted-foreground">Shot: </span>
            {isEditing ? (
              <select
                value={beat.shot_type}
                onChange={(e) => onUpdateField(`beats.${beatIndex}.shot_type`, e.target.value)}
                className="ml-2 px-2 py-1 border border-primary/30 rounded focus:outline-none focus:ring-1 focus:ring-primary text-sm"
              >
                <option value="extreme close-up">Extreme Close-up</option>
                <option value="close-up">Close-up</option>
                <option value="medium">Medium</option>
                <option value="wide">Wide</option>
                <option value="establishing">Establishing</option>
              </select>
            ) : (
              <span className="text-foreground capitalize">{beat.shot_type}</span>
            )}
          </div>

          <EditableField
            label="Visual"
            value={beat.visual_description || ''}
            isEditing={isEditing}
            onChange={(v) => onUpdateField(`beats.${beatIndex}.visual_description`, v)}
            multiline
          />

          <EditableField
            label="Narration"
            value={beat.narration || ''}
            isEditing={isEditing}
            onChange={(v) => onUpdateField(`beats.${beatIndex}.narration`, v)}
            multiline
          />

          {(beat.audio_notes || isEditing) && (
            <EditableField
              label="Audio"
              value={beat.audio_notes || ''}
              isEditing={isEditing}
              onChange={(v) => onUpdateField(`beats.${beatIndex}.audio_notes`, v)}
              placeholder="Music/SFX cues (optional)"
            />
          )}

          {(beat.on_screen_text || isEditing) && (
            <EditableField
              label="On-Screen Text"
              value={beat.on_screen_text || ''}
              isEditing={isEditing}
              onChange={(v) => onUpdateField(`beats.${beatIndex}.on_screen_text`, v)}
              placeholder="Graphics, captions (optional)"
            />
          )}

          {beat.article_anchor && !isEditing && (
            <div className="text-xs text-blue-600 mt-2 font-sans">
              📎 {beat.article_anchor}
            </div>
          )}
        </div>
        )
      })}
    </div>
  )
}
