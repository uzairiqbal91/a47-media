'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { RecipeCard } from './right-panels/RecipeCard'
import type { WizardData, WizardFormatSpec, VideoType } from '@/types/wizard'

interface Step3Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  userId: string
  formats: WizardFormatSpec[]
  videoTypes: VideoType[]
  nextStep: () => void
  prevStep: () => void
  onRightPanelUpdate: (content: React.ReactNode, key: string) => void
}

/** Format seconds into a human-readable duration string (e.g. 60 → "1 min", 90 → "1.5 min") */
function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const mins = seconds / 60
  return Number.isInteger(mins) ? `${mins} min` : `${mins.toFixed(1)} min`
}

const FORMAT_ICONS: { [key: string]: React.ReactNode } = {
  'video': (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
    </svg>
  ),
  'audio': (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
    </svg>
  ),
  'text': (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  ),
  'graphics': (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
    </svg>
  ),
}

const VIDEO_TYPE_ICONS: { [key: string]: React.ReactNode } = {
  'presenter': (
    <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
    </svg>
  ),
  'film': (
    <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3.375 19.5h17.25m-17.25 0a1.125 1.125 0 01-1.125-1.125M3.375 19.5h1.5C5.496 19.5 6 18.996 6 18.375m-3.75 0V5.625m0 12.75v-1.5c0-.621.504-1.125 1.125-1.125m18.375 2.625V5.625m0 12.75c0 .621-.504 1.125-1.125 1.125m1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125m0 3.75h-1.5A1.125 1.125 0 0118 18.375M20.625 4.5H3.375m17.25 0c.621 0 1.125.504 1.125 1.125M20.625 4.5h-1.5C18.504 4.5 18 5.004 18 5.625m3.75 0v1.5c0 .621-.504 1.125-1.125 1.125M3.375 4.5c-.621 0-1.125.504-1.125 1.125M3.375 4.5h1.5C5.496 4.5 6 5.004 6 5.625m-3.75 0v1.5c0 .621.504 1.125 1.125 1.125m0 0h1.5m-1.5 0c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125m1.5-3.75C5.496 8.25 6 7.746 6 7.125v-1.5M4.875 8.25C5.496 8.25 6 8.754 6 9.375v1.5m0-5.25v5.25m0-5.25C6 5.004 6.504 4.5 7.125 4.5h9.75c.621 0 1.125.504 1.125 1.125m1.125 2.625h1.5m-1.5 0A1.125 1.125 0 0118 7.125v-1.5m1.125 2.625c-.621 0-1.125.504-1.125 1.125v1.5m2.625-2.625c.621 0 1.125.504 1.125 1.125v1.5c0 .621-.504 1.125-1.125 1.125M18 5.625v5.25M7.125 12h9.75m-9.75 0A1.125 1.125 0 016 10.875M7.125 12C6.504 12 6 12.504 6 13.125m0-2.25C6 11.496 5.496 12 4.875 12M18 10.875c0 .621-.504 1.125-1.125 1.125M18 10.875c0 .621.504 1.125 1.125 1.125m-2.25 0c.621 0 1.125.504 1.125 1.125m-12 5.25v-5.25m0 5.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125m-12 0v-1.5c0-.621-.504-1.125-1.125-1.125M18 18.375v-5.25m0 5.25v-1.5c0-.621.504-1.125 1.125-1.125M18 13.125v1.5c0 .621.504 1.125 1.125 1.125M18 13.125c0-.621.504-1.125 1.125-1.125M6 13.125v1.5c0 .621-.504 1.125-1.125 1.125M6 13.125C6 12.504 5.496 12 4.875 12m-1.5 0h1.5m-1.5 0c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125M19.125 12h1.5m0 0c.621 0 1.125.504 1.125 1.125v1.5c0 .621-.504 1.125-1.125 1.125m-17.25 0h1.5m14.25 0h1.5" />
    </svg>
  ),
  'type': (
    <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 01.865-.501 48.172 48.172 0 003.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z" />
    </svg>
  ),
}

export function Step3SelectFormat({
  wizardData,
  updateWizardData,
  userId,
  formats,
  videoTypes,
  nextStep,
  prevStep,
  onRightPanelUpdate
}: Step3Props) {
  const [selectedFormatId, setSelectedFormatId] = useState<string | null>(
    wizardData.format?.id || null
  )
  const [selectedVideoTypeId, setSelectedVideoTypeId] = useState<string | null>(
    wizardData.videoType?.id || null
  )
  const [isCreatingRun, setIsCreatingRun] = useState(false)

  // Check if the selected format is a video format
  const selectedFormat = formats.find(f => f.id === selectedFormatId)
  const isVideoFormat = selectedFormat?.format === 'video'

  // Determine if continue button should be enabled
  const canContinue = selectedFormatId && (!isVideoFormat || selectedVideoTypeId)

  // Push context accumulator to right panel when format selection changes
  useEffect(() => {
    const selectedFormat = formats.find(f => f.id === selectedFormatId) || null
    onRightPanelUpdate(
      <RecipeCard article={wizardData.article} lens={wizardData.lens} format={selectedFormat} />,
      `step3-format-${selectedFormatId || 'none'}`
    )
  }, [selectedFormatId, formats, wizardData.article, wizardData.lens, onRightPanelUpdate])

  const handleSelectFormat = (format: WizardFormatSpec) => {
    setSelectedFormatId(format.id)
    // Reset video type when switching away from video
    if (format.format !== 'video') {
      setSelectedVideoTypeId(null)
    }
  }

  const isCreatingRunRef = useRef(false)

  const handleContinue = async () => {
    const format = formats.find(f => f.id === selectedFormatId)
    if (!format) return
    if (isCreatingRunRef.current) return
    isCreatingRunRef.current = true
    setIsCreatingRun(true)

    try {
      const supabase = createClient()

      const { data: run, error: runError } = await supabase
        .from('runs')
        .insert({
          publisher_id: userId,
          lens_version_id: wizardData.lens?.lens_versions?.[0]?.id,
          format_spec_id: format.id,
          news_id: wizardData.article?.news_id,
          status: 'draft',
        })
        .select()
        .single()

      if (runError) throw runError

      const videoType = isVideoFormat
        ? videoTypes.find((vt) => vt.id === selectedVideoTypeId) ?? null
        : null

      updateWizardData({ format, videoType, runId: run.id })
      nextStep()
    } catch (error) {
      console.error('Error creating run:', error)
      alert('Failed to set up your content run. Please try again.')
    } finally {
      isCreatingRunRef.current = false
      setIsCreatingRun(false)
    }
  }

  // Group formats by category
  const groupedFormats = formats.reduce((acc, format) => {
    const category = format.format || 'other'
    if (!acc[category]) {
      acc[category] = []
    }
    acc[category].push(format)
    return acc
  }, {} as { [key: string]: WizardFormatSpec[] })

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground mb-2">
          Select Output Format
        </h3>
        <p className="text-muted-foreground">
          Choose the type of content you want to create
        </p>
      </div>

      {/* Context Preview */}
      {wizardData.article && wizardData.lens && (
        <div className="bg-muted/50 rounded-xl p-4 mb-6 border">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-1">Article:</p>
              <p className="font-bold text-foreground line-clamp-1">
                {wizardData.article.title}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-1">Lens:</p>
              <p className="font-bold text-foreground">
                {wizardData.lens.name}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Formats by Category */}
      <div className="space-y-6 mb-8 max-h-[500px] overflow-y-auto pr-2">
        {(Object.entries(groupedFormats) as [string, any[]][]).map(([category, categoryFormats]) => (
          <div key={category}>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                {FORMAT_ICONS[category] || FORMAT_ICONS['text']}
              </div>
              <h4 className="text-sm font-bold text-foreground uppercase tracking-wide">
                {category}
              </h4>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {categoryFormats.map((format) => {
                const isSelected = selectedFormatId === format.id
                const details = format.spec_details || {}

                return (
                  <button
                    key={format.id}
                    onClick={() => handleSelectFormat(format)}
                    className={`
                      text-left p-4 rounded-xl border-2 transition-all
                      ${isSelected
                        ? 'border-primary bg-primary/5 shadow-lg'
                        : 'border hover:border-muted-foreground/30 bg-muted/50'
                      }
                    `}
                  >
                    <div className="flex items-start justify-between mb-2">
                      <h5 className="font-semibold text-foreground text-sm">
                        {format.spec_name}
                      </h5>
                      {isSelected ? (
                        <svg className="w-5 h-5 text-primary flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                        </svg>
                      ) : (
                        <div className="w-5 h-5 rounded-full border-2 border flex-shrink-0" />
                      )}
                    </div>

                    {/* Spec Notes */}
                    {details.notes && (
                      <p className="text-xs text-muted-foreground mb-2">
                        {details.notes}
                      </p>
                    )}

                    {/* Metadata chips */}
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {details.duration_min != null && details.duration_max != null && (
                        <span className="inline-flex items-center gap-1 bg-muted rounded-full px-2 py-0.5">
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                          {formatDuration(details.duration_min)}–{formatDuration(details.duration_max)}
                        </span>
                      )}
                      {details.duration_range && (
                        <span className="inline-flex items-center gap-1 bg-muted rounded-full px-2 py-0.5">
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                          {details.duration_range}
                        </span>
                      )}
                      {details.word_count_min != null && details.word_count_max != null && (
                        <span className="inline-flex items-center gap-1 bg-muted rounded-full px-2 py-0.5">
                          {details.word_count_min}–{details.word_count_max} words
                        </span>
                      )}
                      {details.chars_max && (
                        <span className="inline-flex items-center gap-1 bg-muted rounded-full px-2 py-0.5">
                          max {details.chars_max} chars
                        </span>
                      )}
                      {details.slide_count && (
                        <span className="inline-flex items-center gap-1 bg-muted rounded-full px-2 py-0.5">
                          {details.slide_count} {details.slide_count === 1 ? 'slide' : 'slides'}
                        </span>
                      )}
                      {details.tweet_count && (
                        <span className="inline-flex items-center gap-1 bg-muted rounded-full px-2 py-0.5">
                          {details.tweet_count} tweets
                        </span>
                      )}
                      {details.aspect_ratio && (
                        <span className="inline-flex items-center gap-1 bg-muted rounded-full px-2 py-0.5">
                          {details.aspect_ratio}
                        </span>
                      )}
                      {details.speakers && (
                        <span className="inline-flex items-center gap-1 bg-muted rounded-full px-2 py-0.5">
                          {details.speakers} {details.speakers === 1 ? 'speaker' : 'speakers'}
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Video Style Selection — only shown when a video format is selected */}
      {isVideoFormat && videoTypes.length > 0 && (
        <div className="mb-8 p-5 bg-muted/50 rounded-2xl border">
          <h4 className="text-sm font-bold text-foreground mb-1">
            Choose Video Style
          </h4>
          <p className="text-xs text-muted-foreground mb-4">
            How should this video be produced?
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {videoTypes.map((vt) => {
              const isSelected = selectedVideoTypeId === vt.id
              const icon = (vt.icon && VIDEO_TYPE_ICONS[vt.icon]) || VIDEO_TYPE_ICONS['film']

              return (
                <button
                  key={vt.id}
                  onClick={() => setSelectedVideoTypeId(vt.id)}
                  className={`
                    text-left p-4 rounded-xl border-2 transition-all
                    ${isSelected
                      ? 'border-primary bg-primary/5 shadow-lg'
                      : 'border hover:border-muted-foreground/30 bg-background/80'
                    }
                  `}
                >
                  <div className="flex items-start gap-3">
                    <div className={`
                      w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0
                      ${isSelected ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}
                    `}>
                      {icon}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <h5 className="font-semibold text-foreground text-sm">
                          {vt.name}
                        </h5>
                        {isSelected ? (
                          <svg className="w-4 h-4 text-primary flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                          </svg>
                        ) : (
                          <div className="w-4 h-4 rounded-full border-2 border flex-shrink-0" />
                        )}
                      </div>
                      {vt.description && (
                        <p className="text-xs text-muted-foreground line-clamp-2">
                          {vt.description}
                        </p>
                      )}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-6 border-t">
        <Button variant="ghost" size="lg" onClick={prevStep}>
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </Button>
        <Button
          variant="default"
          size="lg"
          onClick={handleContinue}
          disabled={!canContinue || isCreatingRun}
        >
          {isCreatingRun ? 'Setting up...' : 'Continue'}
          {!isCreatingRun && (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          )}
        </Button>
      </div>
    </div>
  )
}
