'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Check, Video, Mic, FileText, Image } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { RightPanelLayout } from './right-panels/RightPanelLayout'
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

/** Format seconds into a human-readable duration string (e.g. 60 -> "1 min") */
function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const mins = seconds / 60
  return Number.isInteger(mins) ? `${mins} min` : `${mins.toFixed(1)} min`
}

const CATEGORY_META: Record<string, { icon: React.ReactNode; description: string }> = {
  audio: {
    icon: <Mic className="w-5 h-5" />,
    description: 'Podcasts and audio segments',
  },
  text: {
    icon: <FileText className="w-5 h-5" />,
    description: 'Articles, threads, and posts',
  },
  graphics: {
    icon: <Image className="w-5 h-5" />,
    description: 'Carousels, infographics, and quote cards',
  },
  video: {
    icon: <Video className="w-5 h-5" />,
    description: 'Presenter, voiceover, and kinetic videos',
  },
}

const CATEGORY_ORDER = ['audio', 'text', 'graphics', 'video']

const VIDEO_TYPE_ICONS: Record<string, React.ReactNode> = {
  presenter: (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
    </svg>
  ),
  film: (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3.375 19.5h17.25m-17.25 0a1.125 1.125 0 01-1.125-1.125M3.375 19.5h1.5C5.496 19.5 6 18.996 6 18.375m-3.75 0V5.625m0 12.75v-1.5c0-.621.504-1.125 1.125-1.125m18.375 2.625V5.625m0 12.75c0 .621-.504 1.125-1.125 1.125m1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125m0 3.75h-1.5A1.125 1.125 0 0118 18.375M20.625 4.5H3.375m17.25 0c.621 0 1.125.504 1.125 1.125M20.625 4.5h-1.5C18.504 4.5 18 5.004 18 5.625m3.75 0v1.5c0 .621-.504 1.125-1.125 1.125M3.375 4.5c-.621 0-1.125.504-1.125 1.125M3.375 4.5h1.5C5.496 4.5 6 5.004 6 5.625m-3.75 0v1.5c0 .621.504 1.125 1.125 1.125m0 0h1.5m-1.5 0c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125m1.5-3.75C5.496 8.25 6 7.746 6 7.125v-1.5M4.875 8.25C5.496 8.25 6 8.754 6 9.375v1.5m0-5.25v5.25m0-5.25C6 5.004 6.504 4.5 7.125 4.5h9.75c.621 0 1.125.504 1.125 1.125m1.125 2.625h1.5m-1.5 0A1.125 1.125 0 0118 7.125v-1.5m1.125 2.625c-.621 0-1.125.504-1.125 1.125v1.5m2.625-2.625c.621 0 1.125.504 1.125 1.125v1.5c0 .621-.504 1.125-1.125 1.125M18 5.625v5.25M7.125 12h9.75m-9.75 0A1.125 1.125 0 016 10.875M7.125 12C6.504 12 6 12.504 6 13.125m0-2.25C6 11.496 5.496 12 4.875 12M18 10.875c0 .621-.504 1.125-1.125 1.125M18 10.875c0 .621.504 1.125 1.125 1.125m-2.25 0c.621 0 1.125.504 1.125 1.125m-12 5.25v-5.25m0 5.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125m-12 0v-1.5c0-.621-.504-1.125-1.125-1.125M18 18.375v-5.25m0 5.25v-1.5c0-.621.504-1.125 1.125-1.125M18 13.125v1.5c0 .621.504 1.125 1.125 1.125M18 13.125c0-.621.504-1.125 1.125-1.125M6 13.125v1.5c0 .621-.504 1.125-1.125 1.125M6 13.125C6 12.504 5.496 12 4.875 12m-1.5 0h1.5m-1.5 0c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125M19.125 12h1.5m0 0c.621 0 1.125.504 1.125 1.125v1.5c0 .621-.504 1.125-1.125 1.125m-17.25 0h1.5m14.25 0h1.5" />
    </svg>
  ),
  type: (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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
  onRightPanelUpdate,
}: Step3Props) {
  const [selectedFormatId, setSelectedFormatId] = useState<string | null>(
    wizardData.format?.id || null
  )
  const [selectedVideoTypeId, setSelectedVideoTypeId] = useState<string | null>(
    wizardData.videoType?.id || null
  )
  const [isCreatingRun, setIsCreatingRun] = useState(false)
  const isCreatingRunRef = useRef(false)

  const selectedFormat = formats.find((f) => f.id === selectedFormatId)
  const isVideoFormat = selectedFormat?.format === 'video'
  const canContinue = selectedFormatId && (!isVideoFormat || selectedVideoTypeId)

  // Group formats by category, ordered
  const groupedFormats = (() => {
    const grouped: Record<string, WizardFormatSpec[]> = {}
    for (const format of formats) {
      const cat = format.format || 'other'
      if (!grouped[cat]) grouped[cat] = []
      grouped[cat].push(format)
    }
    // Sort by CATEGORY_ORDER, put unknown categories at end
    const entries = Object.entries(grouped)
    entries.sort((a, b) => {
      const ai = CATEGORY_ORDER.indexOf(a[0])
      const bi = CATEGORY_ORDER.indexOf(b[0])
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
    })
    return entries
  })()

  // Auto-expand the category containing the selected format
  const defaultCategory = selectedFormat?.format || groupedFormats[0]?.[0] || ''

  // Push format description to right panel
  useEffect(() => {
    if (!selectedFormat) return
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- spec_details is unstructured JSONB
    const details = (selectedFormat.spec_details || {}) as Record<string, any>

    onRightPanelUpdate(
      <RightPanelLayout label={`Format: ${selectedFormat.spec_name}`}>
        <div className="space-y-4">
          <div>
            <h3 className="text-lg font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
              {selectedFormat.spec_name}
            </h3>
            <p className="text-xs text-muted-foreground capitalize mt-0.5">
              {selectedFormat.format}
            </p>
          </div>
          {details.notes && (
            <p className="text-sm text-foreground leading-relaxed">{details.notes}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {details.duration_min != null && details.duration_max != null && (
              <span className="inline-flex items-center gap-1 bg-muted rounded-full px-3 py-1 text-xs text-muted-foreground">
                {formatDuration(details.duration_min)}&ndash;{formatDuration(details.duration_max)}
              </span>
            )}
            {details.duration_range && (
              <span className="inline-flex items-center gap-1 bg-muted rounded-full px-3 py-1 text-xs text-muted-foreground">
                {details.duration_range}
              </span>
            )}
            {details.word_count_min != null && details.word_count_max != null && (
              <span className="bg-muted rounded-full px-3 py-1 text-xs text-muted-foreground">
                {details.word_count_min}&ndash;{details.word_count_max} words
              </span>
            )}
            {details.slide_count && (
              <span className="bg-muted rounded-full px-3 py-1 text-xs text-muted-foreground">
                {details.slide_count} {details.slide_count === 1 ? 'slide' : 'slides'}
              </span>
            )}
            {details.aspect_ratio && (
              <span className="bg-muted rounded-full px-3 py-1 text-xs text-muted-foreground">
                {details.aspect_ratio}
              </span>
            )}
            {details.speakers && (
              <span className="bg-muted rounded-full px-3 py-1 text-xs text-muted-foreground">
                {details.speakers} {details.speakers === 1 ? 'speaker' : 'speakers'}
              </span>
            )}
          </div>
        </div>
      </RightPanelLayout>,
      `step3-format-${selectedFormatId}`
    )
  }, [selectedFormatId, selectedFormat, onRightPanelUpdate])

  const handleSelectFormat = (format: WizardFormatSpec) => {
    setSelectedFormatId(format.id)
    if (format.format !== 'video') {
      setSelectedVideoTypeId(null)
    }
  }

  const handleContinue = async () => {
    const format = formats.find((f) => f.id === selectedFormatId)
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

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground mb-2 font-['Saira_Semi_Condensed',sans-serif]">
          Select Output Format
        </h3>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Choose the type of content you want to create
        </p>
      </div>

      {/* Collapsible Category Sections */}
      <Accordion type="single" collapsible defaultValue={defaultCategory} className="mb-8">
        {groupedFormats.map(([category, categoryFormats]) => {
          const meta = CATEGORY_META[category] || {
            icon: <FileText className="w-5 h-5" />,
            description: `${category} formats`,
          }

          return (
            <AccordionItem key={category} value={category} className="border-b-0 mb-2">
              <AccordionTrigger className="hover:no-underline rounded-xl px-4 py-3 bg-muted/50 border data-[state=open]:bg-muted/80 data-[state=open]:border-primary/20">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center flex-shrink-0">
                    {meta.icon}
                  </div>
                  <div className="text-left">
                    <p className="text-sm font-bold text-foreground capitalize font-['Saira_Semi_Condensed',sans-serif]">
                      {category}
                    </p>
                    <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                      {meta.description}
                    </p>
                  </div>
                </div>
              </AccordionTrigger>
              <AccordionContent className="pt-3 pb-1 px-1">
                <div className="space-y-2">
                  {categoryFormats.map((format) => {
                    const isSelected = selectedFormatId === format.id
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const details = (format.spec_details || {}) as Record<string, any>

                    return (
                      <button
                        key={format.id}
                        onClick={() => handleSelectFormat(format)}
                        className={`w-full text-left p-3 rounded-xl transition-all ${
                          isSelected
                            ? 'bg-primary/5 border-2 border-primary shadow-lg'
                            : 'bg-background/60 border border-border hover:bg-muted/50 hover:border-muted-foreground/20'
                        }`}
                      >
                        <div className="flex items-start justify-between mb-1">
                          <h5 className="font-semibold text-foreground text-sm font-['Saira_Semi_Condensed',sans-serif]">
                            {format.spec_name}
                          </h5>
                          {isSelected && (
                            <Check className="w-4 h-4 text-primary flex-shrink-0 mt-0.5" />
                          )}
                        </div>
                        {details.notes && (
                          <p className="text-xs text-muted-foreground mb-1.5">
                            {details.notes}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                          {details.duration_min != null && details.duration_max != null && (
                            <span className="bg-muted rounded-full px-2 py-0.5">
                              {formatDuration(details.duration_min)}&ndash;{formatDuration(details.duration_max)}
                            </span>
                          )}
                          {details.duration_range && (
                            <span className="bg-muted rounded-full px-2 py-0.5">
                              {details.duration_range}
                            </span>
                          )}
                          {details.word_count_min != null && details.word_count_max != null && (
                            <span className="bg-muted rounded-full px-2 py-0.5">
                              {details.word_count_min}&ndash;{details.word_count_max} words
                            </span>
                          )}
                          {details.slide_count && (
                            <span className="bg-muted rounded-full px-2 py-0.5">
                              {details.slide_count} {details.slide_count === 1 ? 'slide' : 'slides'}
                            </span>
                          )}
                          {details.aspect_ratio && (
                            <span className="bg-muted rounded-full px-2 py-0.5">
                              {details.aspect_ratio}
                            </span>
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>

                {/* Video Type Selector — only when video category */}
                {category === 'video' && isVideoFormat && videoTypes.length > 0 && (
                  <div className="mt-3 p-4 bg-muted/30 rounded-xl border">
                    <p className="text-xs font-bold text-foreground mb-2 font-['Saira_Semi_Condensed',sans-serif]">
                      Video Style
                    </p>
                    <div className="space-y-2">
                      {videoTypes.map((vt) => {
                        const isVtSelected = selectedVideoTypeId === vt.id
                        const icon =
                          (vt.icon && VIDEO_TYPE_ICONS[vt.icon]) || VIDEO_TYPE_ICONS['film']

                        return (
                          <button
                            key={vt.id}
                            onClick={() => setSelectedVideoTypeId(vt.id)}
                            className={`w-full flex items-center gap-3 p-3 rounded-xl text-left transition-all ${
                              isVtSelected
                                ? 'bg-primary/5 border-2 border-primary'
                                : 'bg-background/60 border border-border hover:bg-muted/50'
                            }`}
                          >
                            <div
                              className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${
                                isVtSelected
                                  ? 'bg-primary/10 text-primary'
                                  : 'bg-muted text-muted-foreground'
                              }`}
                            >
                              {icon}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
                                {vt.name}
                              </p>
                              {vt.description && (
                                <p className="text-xs text-muted-foreground line-clamp-1">
                                  {vt.description}
                                </p>
                              )}
                            </div>
                            {isVtSelected && (
                              <Check className="w-4 h-4 text-primary flex-shrink-0" />
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </AccordionContent>
            </AccordionItem>
          )
        })}
      </Accordion>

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
