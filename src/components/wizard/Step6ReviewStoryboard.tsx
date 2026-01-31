'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/Button'
import type { WizardData } from './ContentWizard'
import type { Storyboard, VideoStructure, AudioStructure, TextStructure, GraphicStructure } from '@/types/database'
import { triggerGraphicGenerationWebhook } from '@/lib/webhooks/n8n'

interface Step6Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  nextStep: () => void
  prevStep: () => void
}

// Collapsible Section Component with Edit Mode
function CollapsibleSection({
  title,
  children,
  defaultOpen = true,
  onEdit,
  isEditing = false
}: {
  title: string
  children: React.ReactNode
  defaultOpen?: boolean
  onEdit?: () => void
  isEditing?: boolean
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen)

  return (
    <div className={`border rounded-xl mb-4 overflow-hidden ${isEditing ? 'border-brand ring-2 ring-brand/20' : 'border-neutral-200'}`}>
      <div className="w-full flex items-center justify-between p-4 bg-neutral-50">
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="flex-1 flex items-center gap-2 hover:bg-neutral-100 -m-4 p-4 transition-colors"
        >
          <h4 className="text-sm font-bold text-neutral-900">{title}</h4>
          <svg
            className={`w-5 h-5 text-neutral-600 transition-transform ${isOpen ? 'rotate-180' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
        {onEdit && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              onEdit()
              if (!isOpen) setIsOpen(true)
            }}
            className={`ml-2 px-3 py-1.5 text-xs font-semibold rounded transition-colors ${
              isEditing
                ? 'bg-brand text-white'
                : 'bg-white border border-neutral-300 text-neutral-700 hover:bg-neutral-50'
            }`}
          >
            {isEditing ? (
              <span className="flex items-center gap-1">
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                </svg>
                Editing
              </span>
            ) : (
              'Edit'
            )}
          </button>
        )}
      </div>
      {isOpen && (
        <div className="p-6 bg-white">
          {children}
        </div>
      )}
    </div>
  )
}

// Video Storyboard Display
function VideoStoryboardDisplay({
  video,
  editingActIndex,
  onEditAct,
  onUpdateBeat,
  onSaveEdit,
  onCancelEdit
}: {
  video: VideoStructure
  editingActIndex: number | null
  onEditAct: (actIndex: number) => void
  onUpdateBeat: (actIndex: number, beatIndex: number, field: string, value: string) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
}) {
  return (
    <div className="space-y-4">
      {video.acts.map((act, actIndex) => (
        <CollapsibleSection
          key={actIndex}
          title={`${act.act_name} (${act.timing})`}
          defaultOpen={actIndex === 0}
          onEdit={() => onEditAct(actIndex)}
          isEditing={editingActIndex === actIndex}
        >
          <div className="space-y-6">
            {act.beats.map((beat, beatIndex) => (
              <div key={beatIndex} className="border-l-4 border-brand pl-4">
                <div className="flex items-start justify-between mb-2">
                  <h5 className="font-bold text-brand">Beat {beat.beat_number}</h5>
                  <span className="text-xs font-mono bg-brand/10 text-brand px-2 py-1 rounded">{beat.timing}</span>
                </div>

                <div className="space-y-2 text-sm">
                  <div>
                    <span className="font-semibold text-neutral-600">Shot: </span>
                    {editingActIndex === actIndex ? (
                      <select
                        value={beat.shot_type}
                        onChange={(e) => onUpdateBeat(actIndex, beatIndex, 'shot_type', e.target.value)}
                        className="ml-2 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                      >
                        <option value="extreme close-up">Extreme Close-up</option>
                        <option value="close-up">Close-up</option>
                        <option value="medium">Medium</option>
                        <option value="wide">Wide</option>
                        <option value="establishing">Establishing</option>
                      </select>
                    ) : (
                      <span className="text-neutral-800 capitalize">{beat.shot_type}</span>
                    )}
                  </div>

                  <div>
                    <span className="font-semibold text-neutral-600">Visual: </span>
                    {editingActIndex === actIndex ? (
                      <textarea
                        value={beat.visual_description}
                        onChange={(e) => onUpdateBeat(actIndex, beatIndex, 'visual_description', e.target.value)}
                        className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                        rows={2}
                      />
                    ) : (
                      <span className="text-neutral-800">{beat.visual_description}</span>
                    )}
                  </div>

                  <div>
                    <span className="font-semibold text-neutral-600">Narration: </span>
                    {editingActIndex === actIndex ? (
                      <textarea
                        value={beat.narration}
                        onChange={(e) => onUpdateBeat(actIndex, beatIndex, 'narration', e.target.value)}
                        className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                        rows={2}
                      />
                    ) : (
                      <span className="text-neutral-800 italic">"{beat.narration}"</span>
                    )}
                  </div>

                  {(beat.audio_notes || editingActIndex === actIndex) && (
                    <div>
                      <span className="font-semibold text-neutral-600">Audio: </span>
                      {editingActIndex === actIndex ? (
                        <input
                          type="text"
                          value={beat.audio_notes || ''}
                          onChange={(e) => onUpdateBeat(actIndex, beatIndex, 'audio_notes', e.target.value)}
                          className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                          placeholder="Music/SFX cues (optional)"
                        />
                      ) : (
                        <span className="text-neutral-800">{beat.audio_notes}</span>
                      )}
                    </div>
                  )}

                  {(beat.on_screen_text || editingActIndex === actIndex) && (
                    <div>
                      <span className="font-semibold text-neutral-600">On-Screen Text: </span>
                      {editingActIndex === actIndex ? (
                        <input
                          type="text"
                          value={beat.on_screen_text || ''}
                          onChange={(e) => onUpdateBeat(actIndex, beatIndex, 'on_screen_text', e.target.value)}
                          className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                          placeholder="Graphics, captions (optional)"
                        />
                      ) : (
                        <span className="text-neutral-800 font-bold">"{beat.on_screen_text}"</span>
                      )}
                    </div>
                  )}

                  {(beat.article_anchor || editingActIndex === actIndex) && (
                    <div>
                      <span className="font-semibold text-neutral-600 text-xs">Source: </span>
                      {editingActIndex === actIndex ? (
                        <input
                          type="text"
                          value={beat.article_anchor || ''}
                          onChange={(e) => onUpdateBeat(actIndex, beatIndex, 'article_anchor', e.target.value)}
                          className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-xs"
                          placeholder="Article quote/reference (optional)"
                        />
                      ) : (
                        <div className="text-xs text-blue-600 mt-2">
                          📎 {beat.article_anchor}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {/* Save/Cancel Buttons for Editing Act */}
            {editingActIndex === actIndex && (
              <div className="flex items-center gap-3 pt-4 border-t border-neutral-200">
                <Button variant="primary" size="sm" onClick={onSaveEdit}>
                  Save Changes
                </Button>
                <Button variant="ghost" size="sm" onClick={onCancelEdit}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </CollapsibleSection>
      ))}

      {video.retention_hooks && video.retention_hooks.length > 0 && (
        <div className="bg-green-50 rounded-lg p-4 border border-green-200">
          <h5 className="font-bold text-green-900 mb-2 text-sm">🎯 Retention Hooks</h5>
          <ul className="space-y-1 text-sm text-green-800">
            {video.retention_hooks.map((hook, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="text-green-600 mt-1">•</span>
                <span>{hook}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {video.b_roll_opportunities && video.b_roll_opportunities.length > 0 && (
        <div className="bg-purple-50 rounded-lg p-4 border border-purple-200">
          <h5 className="font-bold text-purple-900 mb-2 text-sm">🎬 B-Roll Opportunities</h5>
          <ul className="space-y-1 text-sm text-purple-800">
            {video.b_roll_opportunities.map((opportunity, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="text-purple-600 mt-1">•</span>
                <span>{opportunity}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// Audio Storyboard Display
function AudioStoryboardDisplay({
  audio,
  editingSegmentIndex,
  onEditSegment,
  onUpdateSegment,
  onSaveEdit,
  onCancelEdit
}: {
  audio: AudioStructure
  editingSegmentIndex: number | null
  onEditSegment: (segmentIndex: number) => void
  onUpdateSegment: (segmentIndex: number, field: string, value: any) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
}) {
  return (
    <div className="space-y-4">
      {audio.segments.map((segment, index) => (
        <CollapsibleSection
          key={index}
          title={`${segment.segment_name} (${segment.timing} / ~${segment.duration_minutes} min)`}
          defaultOpen={index === 0}
          onEdit={() => onEditSegment(index)}
          isEditing={editingSegmentIndex === index}
        >
          <div className="space-y-4">
            <div>
              <h5 className="font-semibold text-neutral-700 mb-2 text-sm">Segment Name:</h5>
              {editingSegmentIndex === index ? (
                <input
                  type="text"
                  value={segment.segment_name}
                  onChange={(e) => onUpdateSegment(index, 'segment_name', e.target.value)}
                  className="w-full px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                />
              ) : (
                <span className="text-neutral-800">{segment.segment_name}</span>
              )}
            </div>

            <div>
              <h5 className="font-semibold text-neutral-700 mb-2 text-sm">Timing & Duration:</h5>
              {editingSegmentIndex === index ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={segment.timing}
                    onChange={(e) => onUpdateSegment(index, 'timing', e.target.value)}
                    className="flex-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                    placeholder="0:00-2:00"
                  />
                  <input
                    type="number"
                    value={segment.duration_minutes}
                    onChange={(e) => onUpdateSegment(index, 'duration_minutes', parseFloat(e.target.value))}
                    className="w-24 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                    placeholder="Minutes"
                  />
                </div>
              ) : (
                <span className="text-neutral-800">{segment.timing} / ~{segment.duration_minutes} min</span>
              )}
            </div>

            <div>
              <h5 className="font-semibold text-neutral-700 mb-2 text-sm">Content:</h5>
              {editingSegmentIndex === index ? (
                <textarea
                  value={Array.isArray(segment.script_or_points) ? segment.script_or_points.join('\n') : segment.script_or_points}
                  onChange={(e) => onUpdateSegment(index, 'script_or_points', e.target.value)}
                  className="w-full px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                  rows={6}
                  placeholder="Script or talking points"
                />
              ) : (
                <>
                  {Array.isArray(segment.script_or_points) ? (
                    <ul className="space-y-1">
                      {segment.script_or_points.map((point, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm text-neutral-800">
                          <span className="text-brand mt-1">•</span>
                          <span>{point}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-neutral-800 whitespace-pre-wrap italic">{segment.script_or_points}</p>
                  )}
                </>
              )}
            </div>

            {(segment.pacing_cues || editingSegmentIndex === index) && segment.pacing_cues && segment.pacing_cues.length > 0 && (
              <div className="bg-yellow-50 rounded-lg p-3 border border-yellow-200">
                <h5 className="font-semibold text-yellow-900 mb-2 text-xs">🎵 Pacing Cues</h5>
                <ul className="space-y-1">
                  {segment.pacing_cues.map((cue, i) => (
                    <li key={i} className="text-xs text-yellow-800">{cue}</li>
                  ))}
                </ul>
              </div>
            )}

            {(segment.article_anchor || editingSegmentIndex === index) && (
              <div>
                <h5 className="font-semibold text-neutral-700 mb-2 text-xs">Source:</h5>
                {editingSegmentIndex === index ? (
                  <input
                    type="text"
                    value={segment.article_anchor || ''}
                    onChange={(e) => onUpdateSegment(index, 'article_anchor', e.target.value)}
                    className="w-full px-2 py-1 border border-brand/30 rounded focus:outline-brand text-xs"
                    placeholder="Article quote/reference (optional)"
                  />
                ) : (
                  <div className="text-xs text-blue-600">
                    📎 {segment.article_anchor}
                  </div>
                )}
              </div>
            )}

            {/* Save/Cancel Buttons */}
            {editingSegmentIndex === index && (
              <div className="flex items-center gap-3 pt-4 border-t border-neutral-200">
                <Button variant="primary" size="sm" onClick={onSaveEdit}>
                  Save Changes
                </Button>
                <Button variant="ghost" size="sm" onClick={onCancelEdit}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </CollapsibleSection>
      ))}

      {audio.sound_design && audio.sound_design.length > 0 && (
        <div className="bg-purple-50 rounded-lg p-4 border border-purple-200">
          <h5 className="font-bold text-purple-900 mb-2 text-sm">🔊 Sound Design</h5>
          <div className="space-y-2">
            {audio.sound_design.map((design, i) => (
              <div key={i} className="text-sm">
                <span className="font-mono text-xs text-purple-700">{design.timing}</span>
                <span className="mx-2 text-purple-600">→</span>
                <span className="text-purple-900">{design.element}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {audio.segue_suggestions && audio.segue_suggestions.length > 0 && (
        <div className="bg-blue-50 rounded-lg p-4 border border-blue-200">
          <h5 className="font-bold text-blue-900 mb-2 text-sm">🔄 Segue Suggestions</h5>
          <ul className="space-y-1 text-sm text-blue-800">
            {audio.segue_suggestions.map((segue, i) => (
              <li key={i}>{segue}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// Text Storyboard Display
function TextStoryboardDisplay({
  text,
  editingSectionIndex,
  onEditSection,
  onUpdateTextSection,
  onSaveEdit,
  onCancelEdit
}: {
  text: TextStructure
  editingSectionIndex: number | null
  onEditSection: (sectionIndex: number) => void
  onUpdateTextSection: (sectionIndex: number, field: string, value: any) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
}) {
  // Index mapping: -1 = intro, 0...N = sections, N+1 = conclusion
  const isEditingIntro = editingSectionIndex === -1
  const isEditingConclusion = editingSectionIndex === (text.sections.length)

  return (
    <div className="space-y-4">
      <div className="bg-brand/5 rounded-lg p-4 border border-brand/20">
        <div className="flex items-start justify-between">
          <div className="flex-1">
            <h4 className="text-xl font-bold text-neutral-900 mb-1">{text.title.text}</h4>
            <div className="flex items-center gap-3 text-xs text-neutral-600">
              <span>{text.title.character_count} characters</span>
              {text.title.seo_keyword && (
                <span className="bg-green-100 text-green-700 px-2 py-0.5 rounded">SEO: {text.title.seo_keyword}</span>
              )}
            </div>
          </div>
        </div>
      </div>

      <CollapsibleSection
        title={`Introduction (~${text.introduction.word_count_target} words)`}
        onEdit={() => onEditSection(-1)}
        isEditing={isEditingIntro}
      >
        <div className="space-y-3 text-sm">
          <div>
            <span className="font-semibold text-neutral-600">Hook: </span>
            {isEditingIntro ? (
              <textarea
                value={text.introduction.hook}
                onChange={(e) => onUpdateTextSection(-1, 'introduction.hook', e.target.value)}
                className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                rows={2}
              />
            ) : (
              <span className="text-neutral-800">{text.introduction.hook}</span>
            )}
          </div>
          <div>
            <span className="font-semibold text-neutral-600">Stakes: </span>
            {isEditingIntro ? (
              <textarea
                value={text.introduction.stakes}
                onChange={(e) => onUpdateTextSection(-1, 'introduction.stakes', e.target.value)}
                className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                rows={2}
              />
            ) : (
              <span className="text-neutral-800">{text.introduction.stakes}</span>
            )}
          </div>
          <div>
            <span className="font-semibold text-neutral-600">Preview: </span>
            {isEditingIntro ? (
              <textarea
                value={text.introduction.preview}
                onChange={(e) => onUpdateTextSection(-1, 'introduction.preview', e.target.value)}
                className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                rows={2}
              />
            ) : (
              <span className="text-neutral-800">{text.introduction.preview}</span>
            )}
          </div>

          {isEditingIntro && (
            <div className="flex items-center gap-3 pt-4 border-t border-neutral-200">
              <Button variant="primary" size="sm" onClick={onSaveEdit}>
                Save Changes
              </Button>
              <Button variant="ghost" size="sm" onClick={onCancelEdit}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      </CollapsibleSection>

      {text.sections.map((section, index) => (
        <CollapsibleSection
          key={index}
          title={`${section.heading_level}: ${section.title} (~${section.word_count_target} words)`}
          onEdit={() => onEditSection(index)}
          isEditing={editingSectionIndex === index}
        >
          <div className="space-y-4">
            <div>
              <span className="font-semibold text-neutral-600 text-sm">Section Title: </span>
              {editingSectionIndex === index ? (
                <input
                  type="text"
                  value={section.title}
                  onChange={(e) => onUpdateTextSection(index, 'title', e.target.value)}
                  className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                />
              ) : null}
            </div>

            {section.content_outline && (
              <div>
                <span className="font-semibold text-neutral-600 text-sm">Content Outline: </span>
                {editingSectionIndex === index ? (
                  <textarea
                    value={section.content_outline.join('\n')}
                    onChange={(e) => onUpdateTextSection(index, 'content_outline', e.target.value.split('\n'))}
                    className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                    rows={4}
                    placeholder="One point per line"
                  />
                ) : (
                  <ul className="space-y-1 mt-1">
                    {section.content_outline.map((point, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm text-neutral-700">
                        <span className="text-brand mt-1">•</span>
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {(section.article_anchor || editingSectionIndex === index) && (
              <div>
                <span className="font-semibold text-neutral-600 text-xs">Source: </span>
                {editingSectionIndex === index ? (
                  <input
                    type="text"
                    value={section.article_anchor || ''}
                    onChange={(e) => onUpdateTextSection(index, 'article_anchor', e.target.value)}
                    className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-xs"
                    placeholder="Article quote/reference (optional)"
                  />
                ) : (
                  <div className="text-xs text-blue-600 mt-2">
                    📎 {section.article_anchor}
                  </div>
                )}
              </div>
            )}

            {editingSectionIndex === index && (
              <div className="flex items-center gap-3 pt-4 border-t border-neutral-200">
                <Button variant="primary" size="sm" onClick={onSaveEdit}>
                  Save Changes
                </Button>
                <Button variant="ghost" size="sm" onClick={onCancelEdit}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </CollapsibleSection>
      ))}

      <CollapsibleSection
        title={`Conclusion (~${text.conclusion.word_count_target} words)`}
        onEdit={() => onEditSection(text.sections.length)}
        isEditing={isEditingConclusion}
      >
        <div className="space-y-3 text-sm">
          <div>
            <span className="font-semibold text-neutral-600">Summary: </span>
            {isEditingConclusion ? (
              <textarea
                value={text.conclusion.summary}
                onChange={(e) => onUpdateTextSection(text.sections.length, 'conclusion.summary', e.target.value)}
                className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                rows={2}
              />
            ) : (
              <span className="text-neutral-800">{text.conclusion.summary}</span>
            )}
          </div>
          <div>
            <span className="font-semibold text-neutral-600">CTA: </span>
            {isEditingConclusion ? (
              <textarea
                value={text.conclusion.cta}
                onChange={(e) => onUpdateTextSection(text.sections.length, 'conclusion.cta', e.target.value)}
                className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                rows={2}
              />
            ) : (
              <span className="text-neutral-800">{text.conclusion.cta}</span>
            )}
          </div>

          {isEditingConclusion && (
            <div className="flex items-center gap-3 pt-4 border-t border-neutral-200">
              <Button variant="primary" size="sm" onClick={onSaveEdit}>
                Save Changes
              </Button>
              <Button variant="ghost" size="sm" onClick={onCancelEdit}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      </CollapsibleSection>

      {text.seo_notes && text.seo_notes.length > 0 && (
        <div className="bg-green-50 rounded-lg p-4 border border-green-200">
          <h5 className="font-bold text-green-900 mb-2 text-sm">📈 SEO Notes</h5>
          <ul className="space-y-1 text-sm text-green-800">
            {text.seo_notes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// Graphic Storyboard Display
function GraphicStoryboardDisplay({
  graphic,
  editingSlideIndex,
  onEditSlide,
  onUpdateSlide,
  onSaveEdit,
  onCancelEdit
}: {
  graphic: GraphicStructure
  editingSlideIndex: number | null
  onEditSlide: (slideIndex: number) => void
  onUpdateSlide: (slideIndex: number, field: string, value: any) => void
  onSaveEdit: () => void
  onCancelEdit: () => void
}) {
  return (
    <div className="space-y-4">
      <div className="bg-purple-50 rounded-lg p-4 border border-purple-200 mb-4">
        <h5 className="font-bold text-purple-900 mb-3 text-sm">🎨 Visual Hierarchy</h5>
        <div className="grid grid-cols-3 gap-4 text-sm">
          <div>
            <span className="font-semibold text-purple-700">Entry Point: </span>
            <span className="text-purple-900">{graphic.visual_hierarchy.entry_point}</span>
          </div>
          <div>
            <span className="font-semibold text-purple-700">Focal Point: </span>
            <span className="text-purple-900">{graphic.visual_hierarchy.primary_focal_point}</span>
          </div>
          <div>
            <span className="font-semibold text-purple-700">Flow: </span>
            <span className="text-purple-900">{graphic.visual_hierarchy.flow_direction}</span>
          </div>
        </div>
      </div>

      {graphic.slides_or_sections.map((slide, index) => (
        <CollapsibleSection
          key={index}
          title={`Slide ${slide.slide_number}: ${slide.section_name}`}
          defaultOpen={index === 0}
          onEdit={() => onEditSlide(index)}
          isEditing={editingSlideIndex === index}
        >
          <div className="space-y-3">
            <div className="space-y-3 text-sm">
              <div>
                <span className="font-semibold text-neutral-600">Headline: </span>
                {editingSlideIndex === index ? (
                  <input
                    type="text"
                    value={slide.headline}
                    onChange={(e) => onUpdateSlide(index, 'headline', e.target.value)}
                    className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm font-bold"
                  />
                ) : (
                  <h5 className="text-lg font-bold text-neutral-900 mt-1">{slide.headline}</h5>
                )}
              </div>

              <div>
                <span className="font-semibold text-neutral-600">Body Text: </span>
                {editingSlideIndex === index ? (
                  <textarea
                    value={slide.body_text}
                    onChange={(e) => onUpdateSlide(index, 'body_text', e.target.value)}
                    className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                    rows={2}
                    placeholder="Max 20 words for slides"
                  />
                ) : (
                  <p className="text-sm text-neutral-700 mt-1">{slide.body_text}</p>
                )}
              </div>

              <div>
                <span className="font-semibold text-neutral-600">Visual: </span>
                {editingSlideIndex === index ? (
                  <textarea
                    value={slide.visual_description}
                    onChange={(e) => onUpdateSlide(index, 'visual_description', e.target.value)}
                    className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                    rows={2}
                  />
                ) : (
                  <span className="text-neutral-800">{slide.visual_description}</span>
                )}
              </div>

              {(slide.layout_notes || editingSlideIndex === index) && (
                <div>
                  <span className="font-semibold text-neutral-600">Layout: </span>
                  {editingSlideIndex === index ? (
                    <input
                      type="text"
                      value={slide.layout_notes || ''}
                      onChange={(e) => onUpdateSlide(index, 'layout_notes', e.target.value)}
                      className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-sm"
                      placeholder="Layout notes (optional)"
                    />
                  ) : (
                    <span className="text-neutral-800">{slide.layout_notes}</span>
                  )}
                </div>
              )}

              {(slide.article_anchor || editingSlideIndex === index) && (
                <div>
                  <span className="font-semibold text-neutral-600 text-xs">Source: </span>
                  {editingSlideIndex === index ? (
                    <input
                      type="text"
                      value={slide.article_anchor || ''}
                      onChange={(e) => onUpdateSlide(index, 'article_anchor', e.target.value)}
                      className="w-full mt-1 px-2 py-1 border border-brand/30 rounded focus:outline-brand text-xs"
                      placeholder="Article quote/reference (optional)"
                    />
                  ) : (
                    <div className="text-xs text-blue-600 mt-2">
                      📎 {slide.article_anchor}
                    </div>
                  )}
                </div>
              )}
            </div>

            {editingSlideIndex === index && (
              <div className="flex items-center gap-3 pt-4 border-t border-neutral-200">
                <Button variant="primary" size="sm" onClick={onSaveEdit}>
                  Save Changes
                </Button>
                <Button variant="ghost" size="sm" onClick={onCancelEdit}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </CollapsibleSection>
      ))}

      <div className="bg-teal-50 rounded-lg p-4 border border-teal-200">
        <h5 className="font-bold text-teal-900 mb-3 text-sm">🎨 Design Specs</h5>
        <div className="space-y-2 text-sm">
          <div>
            <span className="font-semibold text-teal-700">Colors: </span>
            <div className="flex items-center gap-2 mt-1">
              {graphic.design_specs.color_palette.map((color, i) => (
                <div key={i} className="flex items-center gap-1">
                  <div className="w-6 h-6 rounded border border-neutral-300" style={{ backgroundColor: color }} />
                  <span className="text-xs text-teal-900">{color}</span>
                </div>
              ))}
            </div>
          </div>
          <div>
            <span className="font-semibold text-teal-700">Typography: </span>
            <span className="text-teal-900">{graphic.design_specs.typography}</span>
          </div>
          <div>
            <span className="font-semibold text-teal-700">Icon Style: </span>
            <span className="text-teal-900">{graphic.design_specs.icon_style}</span>
          </div>
          {graphic.design_specs.consistency_notes && (
            <div>
              <span className="font-semibold text-teal-700">Consistency: </span>
              <span className="text-teal-900">{graphic.design_specs.consistency_notes}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function Step6ReviewStoryboard({
  wizardData,
  updateWizardData,
  nextStep,
  prevStep
}: Step6Props) {
  const [isGenerating, setIsGenerating] = useState(false)
  const [loadingStep, setLoadingStep] = useState(0)
  const [storyboard, setStoryboard] = useState<Storyboard | null>(wizardData.storyboard)
  const [error, setError] = useState<string | null>(null)

  // Edit mode state
  const [editingActIndex, setEditingActIndex] = useState<number | null>(null)
  const [editingSegmentIndex, setEditingSegmentIndex] = useState<number | null>(null)
  const [editingSectionIndex, setEditingSectionIndex] = useState<number | null>(null)
  const [editingSlideIndex, setEditingSlideIndex] = useState<number | null>(null)
  const [editedStoryboard, setEditedStoryboard] = useState<Storyboard | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  // Version navigation state
  const [currentVersionNumber, setCurrentVersionNumber] = useState(1)
  const [totalVersions, setTotalVersions] = useState(1)
  const [allVersions, setAllVersions] = useState<any[]>([])

  useEffect(() => {
    if (!storyboard && !isGenerating && wizardData.runId) {
      generateStoryboard()
    }
  }, [])

  // Fetch all versions when runId is available
  useEffect(() => {
    if (wizardData.runId && !isGenerating) {
      fetchAllVersions()
    }
  }, [wizardData.runId, isGenerating])

  const fetchAllVersions = async () => {
    if (!wizardData.runId) return

    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('artifacts')
        .select('id, version_number, content, is_active, created_at')
        .eq('run_id', wizardData.runId)
        .eq('artifact_type', 'storyboard')
        .order('version_number', { ascending: true })

      if (error) throw error

      if (data && data.length > 0) {
        setAllVersions(data)
        setTotalVersions(data.length)
        // Set current version to the active one
        const activeVersion = data.find(v => v.is_active)
        if (activeVersion) {
          setCurrentVersionNumber(activeVersion.version_number)
          setStoryboard(activeVersion.content)
          updateWizardData({ storyboard: activeVersion.content })
        }
      }
    } catch (error) {
      console.error('Error fetching versions:', error)
    }
  }

  const handlePreviousVersion = () => {
    if (currentVersionNumber > 1) {
      const prevVersion = allVersions.find(v => v.version_number === currentVersionNumber - 1)
      if (prevVersion) {
        setCurrentVersionNumber(currentVersionNumber - 1)
        setStoryboard(prevVersion.content)
        updateWizardData({ storyboard: prevVersion.content })
      }
    }
  }

  const handleNextVersion = () => {
    if (currentVersionNumber < totalVersions) {
      const nextVersion = allVersions.find(v => v.version_number === currentVersionNumber + 1)
      if (nextVersion) {
        setCurrentVersionNumber(currentVersionNumber + 1)
        setStoryboard(nextVersion.content)
        updateWizardData({ storyboard: nextVersion.content })
      }
    }
  }

  const generateStoryboard = async () => {
    setIsGenerating(true)
    setError(null)
    setLoadingStep(0)

    // Simulated progress steps
    const progressInterval = setInterval(() => {
      setLoadingStep(prev => {
        if (prev >= 4) {
          clearInterval(progressInterval)
          return 4
        }
        return prev + 1
      })
    }, 3000)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      const response = await fetch(`/api/runs/${runId}/storyboard`, {
        method: 'POST'
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate storyboard')
      }

      const result = await response.json()

      if (!result.success || !result.data) {
        throw new Error('No storyboard generated. Please try again.')
      }

      setStoryboard(result.data)
      updateWizardData({ storyboard: result.data })

      // Update version number if provided
      if (result.version) {
        setCurrentVersionNumber(result.version)
      }

      // Refresh all versions
      await fetchAllVersions()
    } catch (error: any) {
      console.error('Error generating storyboard:', error)
      setError(error.message || 'Failed to generate storyboard. Please try again.')
    } finally {
      clearInterval(progressInterval)
      setLoadingStep(0)
      setIsGenerating(false)
    }
  }

  const [isGeneratingImages, setIsGeneratingImages] = useState(false)

  const handleContinue = async () => {
    try {
      const supabase = createClient()
      await supabase
        .from('runs')
        .update({
          status: 'complete',
          completed_at: new Date().toISOString()
        })
        .eq('id', wizardData.runId)

      // Trigger webhook for graphic formats and wait for images
      if (formatType === 'graphic' && storyboard?.graphic_structure) {
        setIsGeneratingImages(true)

        const result = await triggerGraphicGenerationWebhook({
          runId: wizardData.runId!,
          newsId: wizardData.article?.news_id || '',
          newsTitle: wizardData.article?.title || '',
          formatSpecName: wizardData.format?.spec_name || '',
          storyboard: storyboard.graphic_structure,
          narrativeStrategy: storyboard.narrative_strategy || [],
          triggeredAt: new Date().toISOString()
        })

        setIsGeneratingImages(false)

        if (result.success && result.images.length > 0) {
          updateWizardData({ generatedImages: result.images })
        } else if (result.error) {
          console.error('[Image Generation] Error:', result.error)
          // Continue anyway - images are optional
        }
      }

      nextStep()
    } catch (error) {
      console.error('Error updating run:', error)
      setIsGeneratingImages(false)
      alert('Failed to approve storyboard. Please try again.')
    }
  }

  const handleRegenerate = () => {
    generateStoryboard()
  }

  // Edit handlers
  const handleEditAct = (actIndex: number) => {
    if (!storyboard) return
    setEditingActIndex(actIndex)
    setEditedStoryboard(JSON.parse(JSON.stringify(storyboard))) // Deep clone
  }

  const handleEditSegment = (segmentIndex: number) => {
    if (!storyboard) return
    setEditingSegmentIndex(segmentIndex)
    setEditedStoryboard(JSON.parse(JSON.stringify(storyboard)))
  }

  const handleEditSection = (sectionIndex: number) => {
    if (!storyboard) return
    setEditingSectionIndex(sectionIndex)
    setEditedStoryboard(JSON.parse(JSON.stringify(storyboard)))
  }

  const handleEditSlide = (slideIndex: number) => {
    if (!storyboard) return
    setEditingSlideIndex(slideIndex)
    setEditedStoryboard(JSON.parse(JSON.stringify(storyboard)))
  }

  const handleUpdateBeat = (actIndex: number, beatIndex: number, field: string, value: string) => {
    if (!editedStoryboard?.video_structure) return
    const updated = JSON.parse(JSON.stringify(editedStoryboard))
    updated.video_structure.acts[actIndex].beats[beatIndex][field] = value
    setEditedStoryboard(updated)
  }

  const handleUpdateSegment = (segmentIndex: number, field: string, value: any) => {
    if (!editedStoryboard?.audio_structure) return
    const updated = JSON.parse(JSON.stringify(editedStoryboard))
    updated.audio_structure.segments[segmentIndex][field] = value
    setEditedStoryboard(updated)
  }

  const handleUpdateTextSection = (sectionIndex: number, field: string, value: any) => {
    if (!editedStoryboard?.text_structure) return
    const updated = JSON.parse(JSON.stringify(editedStoryboard))

    // Special indexing: -1 = intro, 0...N = sections, N+1 = conclusion
    if (sectionIndex === -1) {
      // Editing introduction
      if (field.startsWith('introduction.')) {
        const introField = field.replace('introduction.', '')
        updated.text_structure.introduction[introField] = value
      }
    } else if (sectionIndex === updated.text_structure.sections.length) {
      // Editing conclusion
      if (field.startsWith('conclusion.')) {
        const conclusionField = field.replace('conclusion.', '')
        updated.text_structure.conclusion[conclusionField] = value
      }
    } else {
      // Editing a section
      updated.text_structure.sections[sectionIndex][field] = value
    }

    setEditedStoryboard(updated)
  }

  const handleUpdateSlide = (slideIndex: number, field: string, value: any) => {
    if (!editedStoryboard?.graphic_structure) return
    const updated = JSON.parse(JSON.stringify(editedStoryboard))

    if (field.startsWith('design_specs.')) {
      // Updating design specs (shared across all slides)
      const designField = field.replace('design_specs.', '')
      updated.graphic_structure.design_specs[designField] = value
    } else {
      // Updating individual slide
      updated.graphic_structure.slides_or_sections[slideIndex][field] = value
    }

    setEditedStoryboard(updated)
  }

  const handleSaveEdit = async () => {
    if (!editedStoryboard) return

    setIsSaving(true)
    try {
      const supabase = createClient()

      // Update the artifact in database
      const { error: updateError } = await supabase
        .from('artifacts')
        .update({
          content: editedStoryboard
        })
        .eq('run_id', wizardData.runId)
        .eq('artifact_type', 'storyboard')
        .eq('is_active', true)

      if (updateError) throw updateError

      // Update local state
      setStoryboard(editedStoryboard)
      updateWizardData({ storyboard: editedStoryboard })

      // Clear edit mode
      setEditingActIndex(null)
      setEditingSegmentIndex(null)
      setEditingSectionIndex(null)
      setEditingSlideIndex(null)
      setEditedStoryboard(null)
    } catch (error) {
      console.error('Error saving edits:', error)
      alert('Failed to save changes. Please try again.')
    } finally {
      setIsSaving(false)
    }
  }

  const handleCancelEdit = () => {
    setEditingActIndex(null)
    setEditingSegmentIndex(null)
    setEditingSectionIndex(null)
    setEditingSlideIndex(null)
    setEditedStoryboard(null)
  }

  // Detect format type
  const formatType = storyboard?.generation_meta?.format_type || wizardData.format?.format?.toLowerCase()

  // Use edited storyboard for display if in edit mode
  const displayStoryboard = editedStoryboard || storyboard

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-neutral-900 mb-2">
          Review Content Storyboard
        </h3>
        <p className="text-neutral-600">
          Preview the production blueprint before generating final content
        </p>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-6 mb-6">
          <div className="flex items-start gap-3">
            <svg className="w-6 h-6 text-red-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold text-red-900 mb-1">Generation Failed</p>
              <p className="text-sm text-red-700">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={handleRegenerate}
                className="mt-3"
              >
                Try Again
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Enhanced Loading State */}
      {isGenerating && (
        <div className="flex flex-col items-center justify-center py-20">
          <svg className="animate-spin h-12 w-12 text-brand mb-6" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>

          {/* Progress Steps */}
          <div className="space-y-3 mb-4">
            <div className={`flex items-center gap-3 ${loadingStep >= 1 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep > 1 ? 'bg-green-500 text-white' : 'bg-brand text-white'}`}>
                {loadingStep > 1 ? '✓' : '1'}
              </div>
              <p className="text-sm font-medium text-neutral-800">Analyzing angle & style combination</p>
            </div>
            <div className={`flex items-center gap-3 ${loadingStep >= 2 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep > 2 ? 'bg-green-500 text-white' : loadingStep === 2 ? 'bg-brand text-white' : 'bg-neutral-300 text-neutral-600'}`}>
                {loadingStep > 2 ? '✓' : '2'}
              </div>
              <p className="text-sm font-medium text-neutral-800">Structuring narrative beats</p>
            </div>
            <div className={`flex items-center gap-3 ${loadingStep >= 3 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep > 3 ? 'bg-green-500 text-white' : loadingStep === 3 ? 'bg-brand text-white' : 'bg-neutral-300 text-neutral-600'}`}>
                {loadingStep > 3 ? '✓' : '3'}
              </div>
              <p className="text-sm font-medium text-neutral-800">Anchoring to article facts</p>
            </div>
            <div className={`flex items-center gap-3 ${loadingStep >= 4 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep === 4 ? 'bg-brand text-white' : 'bg-neutral-300 text-neutral-600'}`}>
                4
              </div>
              <p className="text-sm font-medium text-neutral-800">Generating {formatType || 'format'}-specific blueprint</p>
            </div>
          </div>

          <p className="text-sm text-neutral-500 mt-4">
            This usually takes 30-45 seconds
          </p>
        </div>
      )}

      {/* Storyboard Display */}
      {!isGenerating && storyboard && !error && (
        <>
          {/* Summary Card */}
          <div className="bg-brand/5 rounded-xl p-6 border border-brand/20 mb-6">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6 text-sm">
              <div>
                <p className="text-xs font-semibold text-brand mb-2">Angle:</p>
                <p className="font-bold text-neutral-900">
                  {wizardData.angles?.[wizardData.selectedAngle!]?.angle_title || wizardData.angles?.[wizardData.selectedAngle!]?.title}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-brand mb-2">Style:</p>
                <p className="font-bold text-neutral-900">
                  {wizardData.styles?.[wizardData.selectedStyle!]?.story_style || wizardData.styles?.[wizardData.selectedStyle!]?.name}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-brand mb-2">Format:</p>
                <p className="font-bold text-neutral-900">
                  {wizardData.format?.spec_name}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-brand mb-2">Type:</p>
                <p className="font-bold text-neutral-900 uppercase">
                  {formatType}
                </p>
              </div>
            </div>
          </div>

          {/* Universal Sections */}
          <CollapsibleSection title="Narrative Strategy" defaultOpen={false}>
            <ul className="space-y-2">
              {displayStoryboard?.narrative_strategy?.map((strategy, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-neutral-800">
                  <span className="text-brand mt-1">•</span>
                  <span>{strategy}</span>
                </li>
              ))}
            </ul>
          </CollapsibleSection>

          <CollapsibleSection title="Audience Starting Point" defaultOpen={false}>
            <ul className="space-y-2">
              {displayStoryboard?.audience_starting_point?.map((point, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-neutral-800">
                  <span className="text-brand mt-1">•</span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </CollapsibleSection>

          {/* Format-Specific Display */}
          <div className="my-6">
            <h4 className="text-lg font-bold text-neutral-900 mb-4">Production Blueprint</h4>

            {formatType === 'video' && displayStoryboard?.video_structure && (
              <VideoStoryboardDisplay
                video={displayStoryboard.video_structure}
                editingActIndex={editingActIndex}
                onEditAct={handleEditAct}
                onUpdateBeat={handleUpdateBeat}
                onSaveEdit={handleSaveEdit}
                onCancelEdit={handleCancelEdit}
              />
            )}

            {formatType === 'audio' && displayStoryboard?.audio_structure && (
              <AudioStoryboardDisplay
                audio={displayStoryboard.audio_structure}
                editingSegmentIndex={editingSegmentIndex}
                onEditSegment={handleEditSegment}
                onUpdateSegment={handleUpdateSegment}
                onSaveEdit={handleSaveEdit}
                onCancelEdit={handleCancelEdit}
              />
            )}

            {formatType === 'text' && displayStoryboard?.text_structure && (
              <TextStoryboardDisplay
                text={displayStoryboard.text_structure}
                editingSectionIndex={editingSectionIndex}
                onEditSection={handleEditSection}
                onUpdateTextSection={handleUpdateTextSection}
                onSaveEdit={handleSaveEdit}
                onCancelEdit={handleCancelEdit}
              />
            )}

            {formatType === 'graphic' && displayStoryboard?.graphic_structure && (
              <GraphicStoryboardDisplay
                graphic={displayStoryboard.graphic_structure}
                editingSlideIndex={editingSlideIndex}
                onEditSlide={handleEditSlide}
                onUpdateSlide={handleUpdateSlide}
                onSaveEdit={handleSaveEdit}
                onCancelEdit={handleCancelEdit}
              />
            )}

            {/* Fallback for old generic storyboard format */}
            {displayStoryboard && !displayStoryboard.video_structure && !displayStoryboard.audio_structure && !displayStoryboard.text_structure && !displayStoryboard.graphic_structure && (displayStoryboard as any).storyboard_outline && (
              <div className="bg-white/60 rounded-xl p-8 border border-neutral-200">
                <div className="prose prose-neutral max-w-none">
                  <div className="whitespace-pre-wrap text-neutral-700 leading-relaxed">
                    {(displayStoryboard as any).storyboard_outline}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* HIDDEN: Key Facts, Pacing Notes, Quality Checks per user feedback Jan 29, 2025 */}
          {/* User feedback: "Storyboard page is extremely long. Show only narrative strategy, audience starting point, and format-specific structure." */}

          {/* Regenerate Button */}
          <div className="my-6 text-center">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleRegenerate}
              disabled={totalVersions >= 5}
              title={totalVersions >= 5 ? 'Maximum 5 versions reached' : undefined}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              {totalVersions >= 5 ? 'Max Versions Reached (5)' : 'Regenerate Storyboard'}
            </Button>
          </div>
        </>
      )}

      {/* Version Navigation - at bottom */}
      {!isGenerating && storyboard && totalVersions > 1 && (
        <div className="flex items-center justify-center gap-4 py-4 mb-4">
          <button
            onClick={handlePreviousVersion}
            disabled={currentVersionNumber === 1}
            className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-neutral-600 hover:bg-neutral-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Previous
          </button>
          <span className="text-sm font-semibold text-neutral-900">
            Version {currentVersionNumber} of {totalVersions}
          </span>
          <button
            onClick={handleNextVersion}
            disabled={currentVersionNumber === totalVersions}
            className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-neutral-600 hover:bg-neutral-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            Next
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-6 border-t border-neutral-200">
        <Button variant="ghost" size="lg" onClick={prevStep}>
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </Button>
        <Button
          variant="primary"
          size="lg"
          onClick={handleContinue}
          disabled={!storyboard || isGenerating || isGeneratingImages}
        >
          {isGeneratingImages ? (
            <>
              <svg className="animate-spin w-5 h-5" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
              Generating Images...
            </>
          ) : (
            <>
              Approve & Generate Content
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </>
          )}
        </Button>
      </div>
    </div>
  )
}
