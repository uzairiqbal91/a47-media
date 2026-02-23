'use client'

import { useState, useEffect, useRef, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Check, Video, Mic, FileText, Image } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { WizardCard } from './right-panels/WizardCard'
import { CardSlider } from './right-panels/CardSlider'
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

/** Format seconds into a human-readable duration string */
function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const mins = seconds / 60
  return Number.isInteger(mins) ? `${mins} min` : `${mins.toFixed(1)} min`
}

interface CategoryMeta {
  icon: React.ReactNode
  label: string
  description: string
}

const CATEGORIES: { key: string; meta: CategoryMeta }[] = [
  {
    key: 'audio',
    meta: {
      icon: <Mic className="w-5 h-5" />,
      label: 'Audio',
      description: 'Podcasts and audio segments',
    },
  },
  {
    key: 'text',
    meta: {
      icon: <FileText className="w-5 h-5" />,
      label: 'Text',
      description: 'Articles, threads, and posts',
    },
  },
  {
    key: 'graphics',
    meta: {
      icon: <Image className="w-5 h-5" />,
      label: 'Graphics',
      description: 'Carousels, infographics, and quote cards',
    },
  },
  {
    key: 'video',
    meta: {
      icon: <Video className="w-5 h-5" />,
      label: 'Video',
      description: 'Presenter, voiceover, and kinetic videos',
    },
  },
]

/** Map video type names to format spec names for combined video sub-cards */
const VIDEO_TYPE_MAP: Record<string, string> = {
  presenter: 'presenter',
  voiceover: 'voiceover',
  kinetic: 'kinetic',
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
  const [selectedCategory, setSelectedCategory] = useState<string | null>(
    wizardData.format?.format || null
  )
  const [selectedFormatId, setSelectedFormatId] = useState<string | null>(
    wizardData.format?.id || null
  )
  const [selectedVideoTypeId, setSelectedVideoTypeId] = useState<string | null>(
    wizardData.videoType?.id || null
  )
  const [isCreatingRun, setIsCreatingRun] = useState(false)
  const isCreatingRunRef = useRef(false)

  // Group formats by category
  const formatsByCategory = useMemo(() => {
    const grouped: Record<string, WizardFormatSpec[]> = {}
    for (const format of formats) {
      const cat = format.format || 'other'
      if (!grouped[cat]) grouped[cat] = []
      grouped[cat].push(format)
    }
    return grouped
  }, [formats])

  // Get sub-formats for the selected category
  const categoryFormats = selectedCategory ? (formatsByCategory[selectedCategory] || []) : []

  // For video category, we build virtual cards from videoTypes instead
  const isVideoCategory = selectedCategory === 'video'
  const videoFormatSpec = isVideoCategory ? categoryFormats[0] : null // Video has one format spec

  // Active card index in the carousel
  const activeCardIndex = useMemo(() => {
    if (isVideoCategory) {
      return Math.max(0, videoTypes.findIndex(vt => vt.id === selectedVideoTypeId))
    }
    return Math.max(0, categoryFormats.findIndex(f => f.id === selectedFormatId))
  }, [isVideoCategory, videoTypes, selectedVideoTypeId, categoryFormats, selectedFormatId])

  const canContinue = isVideoCategory
    ? (videoFormatSpec && selectedVideoTypeId)
    : selectedFormatId

  // Push cards to right panel when category or selection changes
  useEffect(() => {
    if (!selectedCategory) {
      onRightPanelUpdate(
        <RightPanelLayout label="Format">
          <div className="flex items-center justify-center py-16">
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
              Select a category to browse formats
            </p>
          </div>
        </RightPanelLayout>,
        'step3-no-category'
      )
      return
    }

    let cards: React.ReactNode[]

    if (isVideoCategory) {
      // Video: show video type cards
      cards = videoTypes.map(vt => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const details = (videoFormatSpec?.spec_details || {}) as Record<string, any>

        const badges: Array<{ label: string; variant: 'primary' | 'secondary' | 'accent' | 'muted' }> = []
        if (details.duration_min != null && details.duration_max != null) {
          badges.push({ label: `${formatDuration(details.duration_min)}–${formatDuration(details.duration_max)}`, variant: 'muted' })
        }

        return (
          <WizardCard
            key={vt.id}
            icon={<Video className="w-5 h-5" />}
            title={vt.name}
            description={vt.description || undefined}
            badges={badges}
            selected={selectedVideoTypeId === vt.id}
            onClick={() => setSelectedVideoTypeId(vt.id)}
          />
        )
      })
    } else {
      // Non-video: show format spec cards
      cards = categoryFormats.map(format => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const details = (format.spec_details || {}) as Record<string, any>

        const badges: Array<{ label: string; variant: 'primary' | 'secondary' | 'accent' | 'muted' }> = []
        if (details.duration_min != null && details.duration_max != null) {
          badges.push({ label: `${formatDuration(details.duration_min)}–${formatDuration(details.duration_max)}`, variant: 'muted' })
        }
        if (details.duration_range) {
          badges.push({ label: details.duration_range, variant: 'muted' })
        }
        if (details.word_count_min != null && details.word_count_max != null) {
          badges.push({ label: `${details.word_count_min}–${details.word_count_max} words`, variant: 'muted' })
        }
        if (details.slide_count) {
          badges.push({ label: `${details.slide_count} slides`, variant: 'muted' })
        }
        if (details.aspect_ratio) {
          badges.push({ label: details.aspect_ratio, variant: 'secondary' })
        }

        return (
          <WizardCard
            key={format.id}
            icon={CATEGORIES.find(c => c.key === selectedCategory)?.meta.icon}
            title={format.spec_name}
            description={details.notes || undefined}
            badges={badges}
            selected={selectedFormatId === format.id}
            onClick={() => setSelectedFormatId(format.id)}
          />
        )
      })
    }

    const handleIndexChange = (i: number) => {
      if (isVideoCategory) {
        setSelectedVideoTypeId(videoTypes[i]?.id || null)
      } else {
        setSelectedFormatId(categoryFormats[i]?.id || null)
      }
    }

    onRightPanelUpdate(
      <RightPanelLayout label={`${selectedCategory} formats`}>
        <CardSlider
          activeIndex={activeCardIndex}
          onIndexChange={handleIndexChange}
        >
          {cards}
        </CardSlider>
      </RightPanelLayout>,
      `step3-carousel-${selectedCategory}-${selectedFormatId}-${selectedVideoTypeId}`
    )
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCategory, selectedFormatId, selectedVideoTypeId, activeCardIndex, onRightPanelUpdate])

  const handleSelectCategory = (key: string) => {
    if (key === selectedCategory) return
    setSelectedCategory(key)
    setSelectedFormatId(null)
    setSelectedVideoTypeId(null)
  }

  const handleContinue = async () => {
    if (isCreatingRunRef.current) return

    let format: WizardFormatSpec | undefined
    if (isVideoCategory) {
      format = videoFormatSpec || undefined
    } else {
      format = formats.find(f => f.id === selectedFormatId)
    }
    if (!format) return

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

      const videoType = isVideoCategory
        ? videoTypes.find(vt => vt.id === selectedVideoTypeId) ?? null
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

      {/* Category buttons */}
      <div className="space-y-2 mb-8">
        {CATEGORIES.map(({ key, meta }) => {
          const isSelected = selectedCategory === key
          const formatCount = (formatsByCategory[key] || []).length
          const count = key === 'video' ? videoTypes.length : formatCount

          return (
            <button
              key={key}
              onClick={() => handleSelectCategory(key)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left transition-all ${
                isSelected
                  ? 'bg-primary/5 border-2 border-primary'
                  : 'bg-background/60 border border-border hover:bg-muted/50 hover:border-muted-foreground/20'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                  isSelected ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
                }`}
              >
                {meta.icon}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
                  {meta.label}
                </p>
                <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                  {meta.description}
                </p>
              </div>
              <span className="text-xs text-muted-foreground">{count}</span>
              {isSelected && <Check className="w-4 h-4 text-primary flex-shrink-0" />}
            </button>
          )
        })}
      </div>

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
