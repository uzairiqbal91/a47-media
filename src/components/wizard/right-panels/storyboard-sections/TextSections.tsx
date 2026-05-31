'use client'

/* eslint-disable @typescript-eslint/no-explicit-any */
import { EditableField } from './EditableField'

interface EditingProps {
  isEditing: boolean
  onUpdateField: (path: string, value: any) => void
}

/** Text format — introduction (hook / stakes / preview). */
export function TextIntroSection({ intro, isEditing, onUpdateField }: { intro: any } & EditingProps) {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted-foreground font-sans">~{intro.word_count_target} words</p>
      <EditableField label="Hook" value={intro.hook || ''} isEditing={isEditing} onChange={(v) => onUpdateField('hook', v)} multiline />
      <EditableField label="Stakes" value={intro.stakes || ''} isEditing={isEditing} onChange={(v) => onUpdateField('stakes', v)} multiline />
      <EditableField label="Preview" value={intro.preview || ''} isEditing={isEditing} onChange={(v) => onUpdateField('preview', v)} multiline />
    </div>
  )
}

/** Text format — a body section (heading level, word target, content outline). */
export function TextBodySection({ section: sec, isEditing, onUpdateField }: { section: any } & EditingProps) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground font-sans">
        {sec.heading_level} · ~{sec.word_count_target} words
      </p>

      {isEditing && (
        <EditableField label="Title" value={sec.title || ''} isEditing onChange={(v) => onUpdateField('title', v)} />
      )}

      {sec.content_outline && (
        <div>
          <span className="font-semibold text-muted-foreground text-sm">Content Outline: </span>
          {isEditing ? (
            <textarea
              value={sec.content_outline.join('\n')}
              onChange={(e) => onUpdateField('content_outline', e.target.value.split('\n'))}
              className="w-full mt-1 px-2 py-1 border border-primary/30 rounded focus:outline-none focus:ring-1 focus:ring-primary text-sm font-sans"
              rows={4}
              placeholder="One point per line"
            />
          ) : (
            <ul className="space-y-1 mt-1">
              {sec.content_outline.map((point: string, i: number) => (
                <li key={i} className="flex items-start gap-2 text-sm text-foreground font-sans">
                  <span className="text-primary mt-1">•</span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {sec.article_anchor && !isEditing && (
        <div className="text-xs text-blue-600 mt-2 font-sans">📎 {sec.article_anchor}</div>
      )}
    </div>
  )
}

/** Text format — conclusion (summary / CTA). */
export function TextConclusionSection({ conclusion, isEditing, onUpdateField }: { conclusion: any } & EditingProps) {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted-foreground font-sans">~{conclusion.word_count_target} words</p>
      <EditableField label="Summary" value={conclusion.summary || ''} isEditing={isEditing} onChange={(v) => onUpdateField('summary', v)} multiline />
      <EditableField label="CTA" value={conclusion.cta || ''} isEditing={isEditing} onChange={(v) => onUpdateField('cta', v)} multiline />
    </div>
  )
}
