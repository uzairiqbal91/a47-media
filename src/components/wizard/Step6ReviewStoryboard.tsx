'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/Button'
import type { WizardData } from './ContentWizard'
import type { Storyboard, VideoStructure, AudioStructure, TextStructure, GraphicStructure } from '@/types/database'

interface Step6Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  nextStep: () => void
  prevStep: () => void
}

// Collapsible Section Component
function CollapsibleSection({ title, children, defaultOpen = true }: { title: string, children: React.ReactNode, defaultOpen?: boolean }) {
  const [isOpen, setIsOpen] = useState(defaultOpen)

  return (
    <div className="border border-neutral-200 rounded-xl mb-4 overflow-hidden">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between p-4 bg-neutral-50 hover:bg-neutral-100 transition-colors"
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
      {isOpen && (
        <div className="p-6 bg-white">
          {children}
        </div>
      )}
    </div>
  )
}

// Video Storyboard Display
function VideoStoryboardDisplay({ video }: { video: VideoStructure }) {
  return (
    <div className="space-y-4">
      {video.acts.map((act, actIndex) => (
        <CollapsibleSection key={actIndex} title={`${act.act_name} (${act.timing})`} defaultOpen={actIndex === 0}>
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
                    <span className="text-neutral-800 capitalize">{beat.shot_type}</span>
                  </div>

                  <div>
                    <span className="font-semibold text-neutral-600">Visual: </span>
                    <span className="text-neutral-800">{beat.visual_description}</span>
                  </div>

                  <div>
                    <span className="font-semibold text-neutral-600">Narration: </span>
                    <span className="text-neutral-800 italic">"{beat.narration}"</span>
                  </div>

                  {beat.audio_notes && (
                    <div>
                      <span className="font-semibold text-neutral-600">Audio: </span>
                      <span className="text-neutral-800">{beat.audio_notes}</span>
                    </div>
                  )}

                  {beat.on_screen_text && (
                    <div>
                      <span className="font-semibold text-neutral-600">On-Screen Text: </span>
                      <span className="text-neutral-800 font-bold">"{beat.on_screen_text}"</span>
                    </div>
                  )}

                  {beat.article_anchor && (
                    <div className="text-xs text-blue-600 mt-2">
                      📎 Source: {beat.article_anchor}
                    </div>
                  )}
                </div>
              </div>
            ))}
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
function AudioStoryboardDisplay({ audio }: { audio: AudioStructure }) {
  return (
    <div className="space-y-4">
      {audio.segments.map((segment, index) => (
        <CollapsibleSection key={index} title={`${segment.segment_name} (${segment.timing} / ~${segment.duration_minutes} min)`} defaultOpen={index === 0}>
          <div className="space-y-4">
            <div>
              <h5 className="font-semibold text-neutral-700 mb-2 text-sm">Content:</h5>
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
            </div>

            {segment.pacing_cues && segment.pacing_cues.length > 0 && (
              <div className="bg-yellow-50 rounded-lg p-3 border border-yellow-200">
                <h5 className="font-semibold text-yellow-900 mb-2 text-xs">🎵 Pacing Cues</h5>
                <ul className="space-y-1">
                  {segment.pacing_cues.map((cue, i) => (
                    <li key={i} className="text-xs text-yellow-800">{cue}</li>
                  ))}
                </ul>
              </div>
            )}

            {segment.article_anchor && (
              <div className="text-xs text-blue-600">
                📎 Source: {segment.article_anchor}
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
function TextStoryboardDisplay({ text }: { text: TextStructure }) {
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

      <CollapsibleSection title={`Introduction (~${text.introduction.word_count_target} words)`}>
        <div className="space-y-3 text-sm">
          <div>
            <span className="font-semibold text-neutral-600">Hook: </span>
            <span className="text-neutral-800">{text.introduction.hook}</span>
          </div>
          <div>
            <span className="font-semibold text-neutral-600">Stakes: </span>
            <span className="text-neutral-800">{text.introduction.stakes}</span>
          </div>
          <div>
            <span className="font-semibold text-neutral-600">Preview: </span>
            <span className="text-neutral-800">{text.introduction.preview}</span>
          </div>
        </div>
      </CollapsibleSection>

      {text.sections.map((section, index) => (
        <CollapsibleSection key={index} title={`${section.heading_level}: ${section.title} (~${section.word_count_target} words)`}>
          <div className="space-y-4">
            {section.subsections && section.subsections.map((sub, subIndex) => (
              <div key={subIndex} className="pl-4 border-l-2 border-neutral-200">
                <h5 className="font-semibold text-neutral-900 mb-2 text-sm">{sub.heading_level}: {sub.title}</h5>
                <ul className="space-y-1">
                  {sub.content_outline.map((point, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm text-neutral-700">
                      <span className="text-brand mt-1">•</span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
                {sub.word_count_target && (
                  <p className="text-xs text-neutral-500 mt-2">Target: ~{sub.word_count_target} words</p>
                )}
              </div>
            ))}

            {section.content_outline && (
              <ul className="space-y-1">
                {section.content_outline.map((point, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-neutral-700">
                    <span className="text-brand mt-1">•</span>
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            )}

            {section.article_anchor && (
              <div className="text-xs text-blue-600 mt-2">
                📎 Source: {section.article_anchor}
              </div>
            )}
          </div>
        </CollapsibleSection>
      ))}

      <CollapsibleSection title={`Conclusion (~${text.conclusion.word_count_target} words)`}>
        <div className="space-y-3 text-sm">
          <div>
            <span className="font-semibold text-neutral-600">Summary: </span>
            <span className="text-neutral-800">{text.conclusion.summary}</span>
          </div>
          <div>
            <span className="font-semibold text-neutral-600">CTA: </span>
            <span className="text-neutral-800">{text.conclusion.cta}</span>
          </div>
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
function GraphicStoryboardDisplay({ graphic }: { graphic: GraphicStructure }) {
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
        <CollapsibleSection key={index} title={`Slide ${slide.slide_number}: ${slide.section_name}`} defaultOpen={index === 0}>
          <div className="space-y-3">
            <div className="bg-neutral-50 rounded-lg p-4">
              <h5 className="text-lg font-bold text-neutral-900 mb-2">{slide.headline}</h5>
              <p className="text-sm text-neutral-700">{slide.body_text}</p>
            </div>

            <div className="space-y-2 text-sm">
              <div>
                <span className="font-semibold text-neutral-600">Visual: </span>
                <span className="text-neutral-800">{slide.visual_description}</span>
              </div>

              {slide.layout_notes && (
                <div>
                  <span className="font-semibold text-neutral-600">Layout: </span>
                  <span className="text-neutral-800">{slide.layout_notes}</span>
                </div>
              )}

              {slide.article_anchor && (
                <div className="text-xs text-blue-600">
                  📎 Source: {slide.article_anchor}
                </div>
              )}
            </div>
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

  useEffect(() => {
    if (!storyboard && !isGenerating && wizardData.runId) {
      generateStoryboard()
    }
  }, [])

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
    } catch (error: any) {
      console.error('Error generating storyboard:', error)
      setError(error.message || 'Failed to generate storyboard. Please try again.')
    } finally {
      clearInterval(progressInterval)
      setLoadingStep(0)
      setIsGenerating(false)
    }
  }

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

      nextStep()
    } catch (error) {
      console.error('Error updating run:', error)
      alert('Failed to approve storyboard. Please try again.')
    }
  }

  const handleRegenerate = () => {
    generateStoryboard()
  }

  // Detect format type
  const formatType = storyboard?.generation_meta?.format_type || wizardData.format?.format?.toLowerCase()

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
              {storyboard.narrative_strategy?.map((strategy, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-neutral-800">
                  <span className="text-brand mt-1">•</span>
                  <span>{strategy}</span>
                </li>
              ))}
            </ul>
          </CollapsibleSection>

          <CollapsibleSection title="Audience Starting Point" defaultOpen={false}>
            <ul className="space-y-2">
              {storyboard.audience_starting_point?.map((point, i) => (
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

            {formatType === 'video' && storyboard.video_structure && (
              <VideoStoryboardDisplay video={storyboard.video_structure} />
            )}

            {formatType === 'audio' && storyboard.audio_structure && (
              <AudioStoryboardDisplay audio={storyboard.audio_structure} />
            )}

            {formatType === 'text' && storyboard.text_structure && (
              <TextStoryboardDisplay text={storyboard.text_structure} />
            )}

            {formatType === 'graphic' && storyboard.graphic_structure && (
              <GraphicStoryboardDisplay graphic={storyboard.graphic_structure} />
            )}

            {/* Fallback for old generic storyboard format */}
            {!storyboard.video_structure && !storyboard.audio_structure && !storyboard.text_structure && !storyboard.graphic_structure && (storyboard as any).storyboard_outline && (
              <div className="bg-white/60 rounded-xl p-8 border border-neutral-200">
                <div className="prose prose-neutral max-w-none">
                  <div className="whitespace-pre-wrap text-neutral-700 leading-relaxed">
                    {(storyboard as any).storyboard_outline}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Key Facts */}
          {storyboard.key_facts && storyboard.key_facts.length > 0 && (
            <CollapsibleSection title={`Key Facts (${storyboard.key_facts.length})`} defaultOpen={false}>
              <div className="space-y-3">
                {storyboard.key_facts.map((fact, i) => (
                  <div key={i} className="bg-blue-50 rounded-lg p-3 border border-blue-200">
                    <p className="text-sm font-semibold text-blue-900 mb-1">{fact.fact}</p>
                    <p className="text-xs text-blue-700">📎 {fact.anchor}</p>
                    {fact.used_in && (
                      <p className="text-xs text-blue-600 mt-1">Used in: {fact.used_in}</p>
                    )}
                  </div>
                ))}
              </div>
            </CollapsibleSection>
          )}

          {/* Pacing Notes */}
          {storyboard.pacing_notes && storyboard.pacing_notes.length > 0 && (
            <CollapsibleSection title="Pacing & Emotional Cadence" defaultOpen={false}>
              <ul className="space-y-2">
                {storyboard.pacing_notes.map((note, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-neutral-800">
                    <span className="text-brand mt-1">•</span>
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            </CollapsibleSection>
          )}

          {/* Quality Checks */}
          {storyboard.quality_checks && (
            <CollapsibleSection title="Quality Checks" defaultOpen={false}>
              <div className="grid grid-cols-2 gap-4 text-sm">
                {Object.entries(storyboard.quality_checks).map(([key, value]) => (
                  <div key={key}>
                    <p className="font-semibold text-neutral-600 text-xs mb-1">
                      {key.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                    </p>
                    <p className="text-neutral-800">{value}</p>
                  </div>
                ))}
              </div>
            </CollapsibleSection>
          )}

          {/* Regenerate Button */}
          <div className="my-6 text-center">
            <Button variant="ghost" size="sm" onClick={handleRegenerate}>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Regenerate Storyboard
            </Button>
          </div>
        </>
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
          disabled={!storyboard || isGenerating}
        >
          Approve & Generate Content
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
