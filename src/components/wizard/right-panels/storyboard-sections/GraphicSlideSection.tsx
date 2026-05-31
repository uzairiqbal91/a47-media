'use client'

/* eslint-disable @typescript-eslint/no-explicit-any */
import { EditableField } from './EditableField'

interface GraphicSlideSectionProps {
  slide: any
  isEditing: boolean
  onUpdateField: (path: string, value: any) => void
}

/** Renders a graphic slide: headline, body, visual, optional layout notes. */
export function GraphicSlideSection({ slide, isEditing, onUpdateField }: GraphicSlideSectionProps) {
  return (
    <div className="space-y-3 text-sm">
      <EditableField
        label="Headline"
        value={slide.headline || ''}
        isEditing={isEditing}
        onChange={(v) => onUpdateField('headline', v)}
      />
      <EditableField
        label="Body Text"
        value={slide.body_text || ''}
        isEditing={isEditing}
        onChange={(v) => onUpdateField('body_text', v)}
        multiline
        placeholder="Max 20 words for slides"
      />
      <EditableField
        label="Visual"
        value={slide.visual_description || ''}
        isEditing={isEditing}
        onChange={(v) => onUpdateField('visual_description', v)}
        multiline
      />
      {(slide.layout_notes || isEditing) && (
        <EditableField
          label="Layout"
          value={slide.layout_notes || ''}
          isEditing={isEditing}
          onChange={(v) => onUpdateField('layout_notes', v)}
          placeholder="Layout notes (optional)"
        />
      )}
      {slide.article_anchor && !isEditing && (
        <div className="text-xs text-blue-600 mt-2 font-sans">📎 {slide.article_anchor}</div>
      )}
    </div>
  )
}
