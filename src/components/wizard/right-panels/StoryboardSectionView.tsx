'use client'

import React from 'react'
import { motion } from 'motion/react'
import { Button } from '@/components/ui/button'
import { sectionCardStagger, sectionCardItem } from '@/lib/animations'

// -- Editable Field Helper --
function EditableField({
  label,
  value,
  isEditing,
  onChange,
  multiline = false,
  rows = 2,
  placeholder,
  small = false,
}: {
  label: string
  value: string
  isEditing: boolean
  onChange: (value: string) => void
  multiline?: boolean
  rows?: number
  placeholder?: string
  small?: boolean
}) {
  const labelClass = small
    ? 'font-semibold text-muted-foreground text-xs'
    : 'font-semibold text-muted-foreground text-sm'
  const inputClass =
    'w-full mt-1 px-2 py-1 border border-primary/30 rounded focus:outline-none focus:ring-1 focus:ring-primary text-sm font-[\'Montserrat\',sans-serif]'

  return (
    <div>
      <span className={labelClass}>{label}: </span>
      {isEditing ? (
        multiline ? (
          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={inputClass}
            rows={rows}
            placeholder={placeholder}
          />
        ) : (
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={inputClass}
            placeholder={placeholder}
          />
        )
      ) : (
        <span className="text-foreground font-['Montserrat',sans-serif]">{value}</span>
      )}
    </div>
  )
}

// -- Section Data Types --
export type StoryboardSectionData =
  | { type: 'summary'; angleName: string; formatName: string; frameworkName: string; frameworkRationale?: string; formatType: string }
  | { type: 'list'; items: string[] }
  | { type: 'video-act'; act: any; actIndex: number }
  | { type: 'audio-segment'; segment: any; segmentIndex: number }
  | { type: 'text-intro'; intro: any }
  | { type: 'text-section'; section: any; sectionIndex: number }
  | { type: 'text-conclusion'; conclusion: any }
  | { type: 'graphic-slide'; slide: any; slideIndex: number }
  | { type: 'supplementary'; variant: 'retention-hooks' | 'b-roll' | 'sound-design' | 'segues' | 'seo-notes'; items: any[] }
  | { type: 'visual-hierarchy'; hierarchy: any }
  | { type: 'design-specs'; specs: any }

interface StoryboardSectionViewProps {
  section: StoryboardSectionData
  sectionTitle: string
  isEditing: boolean
  canEdit: boolean
  onStartEdit: () => void
  onCancelEdit: () => void
  onSaveEdit: () => void
  onUpdateField: (path: string, value: any) => void
  hasPrevious: boolean
  hasNext: boolean
  onPrevious: () => void
  onNext: () => void
}

export const StoryboardSectionView = React.memo(function StoryboardSectionView({
  section,
  sectionTitle,
  isEditing,
  canEdit,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onUpdateField,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
}: StoryboardSectionViewProps) {
  const renderContent = () => {
    switch (section.type) {
      case 'summary':
        return (
          <div className="space-y-4">
            <div className="bg-primary/5 rounded-xl p-5 border border-primary/20">
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-xs font-semibold text-primary mb-1 font-['Montserrat',sans-serif]">Angle</p>
                  <p className="font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">{section.angleName}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-primary mb-1 font-['Montserrat',sans-serif]">Framework</p>
                  <p className="font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">{section.frameworkName}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-primary mb-1 font-['Montserrat',sans-serif]">Format</p>
                  <p className="font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">{section.formatName}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-primary mb-1 font-['Montserrat',sans-serif]">Type</p>
                  <p className="font-bold text-foreground uppercase font-['Saira_Semi_Condensed',sans-serif]">{section.formatType}</p>
                </div>
              </div>
            </div>
            {section.frameworkRationale && (
              <div className="bg-indigo-50 rounded-xl p-4 border border-indigo-200">
                <p className="text-xs font-semibold text-indigo-600 mb-1 font-['Montserrat',sans-serif]">Why this framework:</p>
                <p className="text-sm text-indigo-900 leading-relaxed font-['Montserrat',sans-serif]">{section.frameworkRationale}</p>
              </div>
            )}
          </div>
        )

      case 'list':
        return (
          <ul className="space-y-2">
            {section.items.map((item, i) => (
              <li key={i} className="flex items-start gap-2 text-sm text-foreground font-['Montserrat',sans-serif]">
                <span className="text-primary mt-1">•</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        )

      case 'video-act':
        return renderVideoAct(section.act, section.actIndex)

      case 'audio-segment':
        return renderAudioSegment(section.segment, section.segmentIndex)

      case 'text-intro':
        return renderTextIntro(section.intro)

      case 'text-section':
        return renderTextSection(section.section, section.sectionIndex)

      case 'text-conclusion':
        return renderTextConclusion(section.conclusion)

      case 'graphic-slide':
        return renderGraphicSlide(section.slide, section.slideIndex)

      case 'supplementary':
        return renderSupplementary(section.variant, section.items)

      case 'visual-hierarchy':
        return (
          <div className="bg-purple-50 rounded-xl p-5 border border-purple-200">
            <div className="grid grid-cols-1 gap-3 text-sm">
              <div>
                <span className="font-semibold text-purple-700">Entry Point: </span>
                <span className="text-purple-900">{section.hierarchy.entry_point}</span>
              </div>
              <div>
                <span className="font-semibold text-purple-700">Focal Point: </span>
                <span className="text-purple-900">{section.hierarchy.primary_focal_point}</span>
              </div>
              <div>
                <span className="font-semibold text-purple-700">Flow: </span>
                <span className="text-purple-900">{section.hierarchy.flow_direction}</span>
              </div>
            </div>
          </div>
        )

      case 'design-specs':
        return (
          <div className="bg-teal-50 rounded-xl p-5 border border-teal-200 space-y-3 text-sm">
            <div>
              <span className="font-semibold text-teal-700">Colors: </span>
              <div className="flex items-center gap-2 mt-1">
                {section.specs.color_palette?.map((color: string, i: number) => (
                  <div key={i} className="flex items-center gap-1">
                    <div className="w-6 h-6 rounded border" style={{ backgroundColor: color }} />
                    <span className="text-xs text-teal-900">{color}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <span className="font-semibold text-teal-700">Typography: </span>
              <span className="text-teal-900">{section.specs.typography}</span>
            </div>
            <div>
              <span className="font-semibold text-teal-700">Icon Style: </span>
              <span className="text-teal-900">{section.specs.icon_style}</span>
            </div>
            {section.specs.consistency_notes && (
              <div>
                <span className="font-semibold text-teal-700">Consistency: </span>
                <span className="text-teal-900">{section.specs.consistency_notes}</span>
              </div>
            )}
          </div>
        )

      default:
        return null
    }
  }

  // -- Video Act Renderer --
  function renderVideoAct(act: any, actIndex: number) {
    return (
      <div className="space-y-5">
        <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
          {act.timing} · {act.beats?.length || 0} beats
        </p>
        {act.beats?.map((beat: any, beatIndex: number) => (
          <div key={beatIndex} className="border-l-4 border-primary pl-4 space-y-2 text-sm">
            <div className="flex items-start justify-between mb-1">
              <h5 className="font-bold text-primary font-['Saira_Semi_Condensed',sans-serif]">Beat {beat.beat_number}</h5>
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
              <div className="text-xs text-blue-600 mt-2 font-['Montserrat',sans-serif]">
                📎 {beat.article_anchor}
              </div>
            )}
          </div>
        ))}
      </div>
    )
  }

  // -- Audio Segment Renderer --
  function renderAudioSegment(segment: any, segmentIndex: number) {
    const scriptContent = Array.isArray(segment.script_or_points)
      ? segment.script_or_points.join('\n')
      : segment.script_or_points || ''

    return (
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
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
              className="w-full mt-1 px-2 py-1 border border-primary/30 rounded focus:outline-none focus:ring-1 focus:ring-primary text-sm font-['Montserrat',sans-serif]"
              rows={6}
              placeholder="Script or talking points"
            />
          ) : Array.isArray(segment.script_or_points) ? (
            <ul className="space-y-1 mt-1">
              {segment.script_or_points.map((point: string, i: number) => (
                <li key={i} className="flex items-start gap-2 text-sm text-foreground font-['Montserrat',sans-serif]">
                  <span className="text-primary mt-1">•</span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-foreground whitespace-pre-wrap italic font-['Montserrat',sans-serif]">{segment.script_or_points}</p>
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
          <div className="text-xs text-blue-600 font-['Montserrat',sans-serif]">📎 {segment.article_anchor}</div>
        )}
      </div>
    )
  }

  // -- Text Introduction Renderer --
  function renderTextIntro(intro: any) {
    return (
      <div className="space-y-3 text-sm">
        <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">~{intro.word_count_target} words</p>
        <EditableField label="Hook" value={intro.hook || ''} isEditing={isEditing} onChange={(v) => onUpdateField('hook', v)} multiline />
        <EditableField label="Stakes" value={intro.stakes || ''} isEditing={isEditing} onChange={(v) => onUpdateField('stakes', v)} multiline />
        <EditableField label="Preview" value={intro.preview || ''} isEditing={isEditing} onChange={(v) => onUpdateField('preview', v)} multiline />
      </div>
    )
  }

  // -- Text Body Section Renderer --
  function renderTextSection(sec: any, sectionIndex: number) {
    return (
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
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
                className="w-full mt-1 px-2 py-1 border border-primary/30 rounded focus:outline-none focus:ring-1 focus:ring-primary text-sm font-['Montserrat',sans-serif]"
                rows={4}
                placeholder="One point per line"
              />
            ) : (
              <ul className="space-y-1 mt-1">
                {sec.content_outline.map((point: string, i: number) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-foreground font-['Montserrat',sans-serif]">
                    <span className="text-primary mt-1">•</span>
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {sec.article_anchor && !isEditing && (
          <div className="text-xs text-blue-600 mt-2 font-['Montserrat',sans-serif]">📎 {sec.article_anchor}</div>
        )}
      </div>
    )
  }

  // -- Text Conclusion Renderer --
  function renderTextConclusion(conclusion: any) {
    return (
      <div className="space-y-3 text-sm">
        <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">~{conclusion.word_count_target} words</p>
        <EditableField label="Summary" value={conclusion.summary || ''} isEditing={isEditing} onChange={(v) => onUpdateField('summary', v)} multiline />
        <EditableField label="CTA" value={conclusion.cta || ''} isEditing={isEditing} onChange={(v) => onUpdateField('cta', v)} multiline />
      </div>
    )
  }

  // -- Graphic Slide Renderer --
  function renderGraphicSlide(slide: any, slideIndex: number) {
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
          <div className="text-xs text-blue-600 mt-2 font-['Montserrat',sans-serif]">📎 {slide.article_anchor}</div>
        )}
      </div>
    )
  }

  // -- Supplementary Renderer --
  function renderSupplementary(variant: string, items: any[]) {
    const config: Record<string, { bg: string; border: string; text: string; icon: string }> = {
      'retention-hooks': { bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-800', icon: '🎯' },
      'b-roll': { bg: 'bg-purple-50', border: 'border-purple-200', text: 'text-purple-800', icon: '🎬' },
      'sound-design': { bg: 'bg-purple-50', border: 'border-purple-200', text: 'text-purple-800', icon: '🔊' },
      'segues': { bg: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-800', icon: '🔄' },
      'seo-notes': { bg: 'bg-green-50', border: 'border-green-200', text: 'text-green-800', icon: '📈' },
    }
    const c = config[variant] || config['retention-hooks']

    if (variant === 'sound-design') {
      return (
        <div className={`${c.bg} rounded-xl p-5 border ${c.border}`}>
          <div className="space-y-2">
            {items.map((design: any, i: number) => (
              <div key={i} className="text-sm">
                <span className="font-mono text-xs text-purple-700">{design.timing}</span>
                <span className="mx-2 text-purple-600">→</span>
                <span className="text-purple-900">{design.element}</span>
              </div>
            ))}
          </div>
        </div>
      )
    }

    return (
      <div className={`${c.bg} rounded-xl p-5 border ${c.border}`}>
        <ul className="space-y-1.5 text-sm">
          {items.map((item: any, i: number) => (
            <li key={i} className={`${c.text} flex items-start gap-2`}>
              <span className="mt-0.5">{c.icon}</span>
              <span>{typeof item === 'string' ? item : item.element || JSON.stringify(item)}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  return (
    <div className="p-6" role="region" aria-label={`Storyboard section: ${sectionTitle}`}>
      <motion.div variants={sectionCardStagger} initial="hidden" animate="visible" className="space-y-5">
        {/* Header with Edit button */}
        <motion.div variants={sectionCardItem} className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
            {sectionTitle}
          </h3>
          {canEdit && !isEditing && (
            <Button variant="outline" size="sm" onClick={onStartEdit}>
              <svg className="w-3.5 h-3.5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
              </svg>
              Edit
            </Button>
          )}
        </motion.div>

        {/* Content */}
        <motion.div variants={sectionCardItem}>
          {renderContent()}
        </motion.div>

        {/* Save/Cancel for editing */}
        {isEditing && (
          <motion.div variants={sectionCardItem} className="flex items-center gap-3 pt-4 border-t">
            <Button variant="default" size="sm" onClick={onSaveEdit}>
              Save Changes
            </Button>
            <Button variant="ghost" size="sm" onClick={onCancelEdit}>
              Cancel
            </Button>
          </motion.div>
        )}

        {/* Section Navigation */}
        <motion.div variants={sectionCardItem} className="flex items-center justify-between pt-4 border-t border-muted">
          <button
            onClick={onPrevious}
            disabled={!hasPrevious}
            className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Previous
          </button>
          <button
            onClick={onNext}
            disabled={!hasNext}
            className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            Next
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </motion.div>
      </motion.div>
    </div>
  )
})
