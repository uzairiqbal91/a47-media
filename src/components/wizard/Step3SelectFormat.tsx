'use client'

import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Check, Video, Mic, FileText, Image, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FormatPreviewCard } from './right-panels/FormatPreviewCard'
import { CardSlider } from './right-panels/CardSlider'
import { RightPanelLayout } from './right-panels/RightPanelLayout'
import { TemplateAssigner } from './TemplateAssigner'
import type { SlideTemplateAssignment } from './TemplateAssigner'
import type { WizardData, WizardArticle, WizardFormatSpec, VideoType, PresenterConfig } from '@/types/wizard'
import type { Presenter, PresenterBackground, PresenterComposite, TtsVoice } from '@/types/database'

const CAROUSEL_SLIDE_COUNTS: Record<string, number> = {
  'Carousel 5': 5,
  'Carousel 7': 7,
  'Carousel 10': 10,
  'Quote Card': 1,
  'Single-page carousel': 1,
}

const CAROUSEL_FORMAT_NAMES = Object.keys(CAROUSEL_SLIDE_COUNTS)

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
    key: 'graphic',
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
  const discoveryAbortRef = useRef<AbortController | null>(null)

  // Figma template assignment state (for carousel formats)
  const [slideTemplateAssignments, setSlideTemplateAssignments] = useState<SlideTemplateAssignment[]>(
    wizardData.slideTemplateAssignments || []
  )
  // Track if user has Figma templates (null = not yet checked)
  const [hasFigmaTemplates, setHasFigmaTemplates] = useState<boolean | null>(null)
  // Template mode: 'standard' uses A47 templates via n8n, 'custom' uses user's Figma templates
  const [templateMode, setTemplateMode] = useState<'standard' | 'custom'>(
    wizardData.slideTemplateAssignments?.length ? 'custom' : 'standard'
  )

  // Presenter customization state
  const [presenters, setPresenters] = useState<Presenter[]>([])
  const [backgrounds, setBackgrounds] = useState<PresenterBackground[]>([])
  const [composites, setComposites] = useState<PresenterComposite[]>([])
  const [voices, setVoices] = useState<TtsVoice[]>([])
  const [selectedPresenterId, setSelectedPresenterId] = useState<string | null>(
    wizardData.presenterConfig?.presenterId || null
  )
  const [selectedBackgroundId, setSelectedBackgroundId] = useState<string | null>(
    wizardData.presenterConfig?.backgroundId || null
  )
  const [selectedVoiceName, setSelectedVoiceName] = useState<string | null>(
    wizardData.presenterConfig?.voiceName || null
  )
  const [voiceDropdownOpen, setVoiceDropdownOpen] = useState(false)

  // Fetch presenter data when video category is selected
  useEffect(() => {
    if (selectedCategory !== 'video') return

    const supabase = createClient()

    async function fetchPresenterData() {
      const [presenterRes, bgRes, compRes, voiceRes] = await Promise.all([
        supabase.from('presenters').select('*').eq('is_active', true).order('sort_order'),
        supabase.from('presenter_backgrounds').select('*').eq('is_active', true).order('sort_order'),
        supabase.from('presenter_composites').select('*').eq('is_active', true),
        supabase.from('tts_voices').select('*').eq('is_active', true).order('name'),
      ])

      if (presenterRes.data) setPresenters(presenterRes.data)
      if (bgRes.data) setBackgrounds(bgRes.data)
      if (compRes.data) setComposites(compRes.data)
      if (voiceRes.data) setVoices(voiceRes.data)

      // Auto-select first presenter if none selected
      if (!selectedPresenterId && presenterRes.data?.length) {
        const first = presenterRes.data[0]
        setSelectedPresenterId(first.id)
        setSelectedVoiceName(first.default_voice)
        if (bgRes.data?.length) {
          setSelectedBackgroundId(bgRes.data[0].id)
        }
      }
    }

    fetchPresenterData()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCategory])

  // When presenter changes, update voice to the presenter's default
  const handleSelectPresenter = useCallback((presenter: Presenter) => {
    setSelectedPresenterId(presenter.id)
    setSelectedVoiceName(presenter.default_voice)
    // Keep current background if set, otherwise select first
    if (!selectedBackgroundId && backgrounds.length) {
      setSelectedBackgroundId(backgrounds[0].id)
    }
  }, [selectedBackgroundId, backgrounds])

  // Derived: current selected video type's worker mode
  const selectedVideoType = useMemo(() => {
    if (!selectedVideoTypeId) return null
    return videoTypes.find(vt => vt.id === selectedVideoTypeId) ?? null
  }, [selectedVideoTypeId, videoTypes])

  const workerMode = selectedVideoType?.worker_mode ?? null

  // Show presenter UI for presenter mode, voice-only for voiceover, nothing for kinetic
  const showPresenterUI = workerMode === 'presenter'
  const showVoiceOnly = workerMode === 'voiceover'
  const showCustomization = showPresenterUI || showVoiceOnly

  // Selected presenter object
  const selectedPresenter = useMemo(
    () => presenters.find(p => p.id === selectedPresenterId) ?? null,
    [presenters, selectedPresenterId]
  )

  // Filtered voices by selected presenter's gender
  const filteredVoices = useMemo(() => {
    if (!selectedPresenter) return voices
    return voices.filter(v => v.gender === selectedPresenter.gender)
  }, [voices, selectedPresenter])

  // For voiceover mode, show all voices (no gender filter since no avatar)
  // Sort: Voice Design voices (recommended) first, then stock voices
  const voiceList = useMemo(() => {
    const base = showVoiceOnly ? voices : filteredVoices
    const isCustomVoice = (n: string) => n.startsWith('qwen-tts-vd-') || n.startsWith('elevenlabs:')
    return [...base].sort((a, b) => {
      const aCustom = isCustomVoice(a.name) ? 0 : 1
      const bCustom = isCustomVoice(b.name) ? 0 : 1
      return aCustom - bCustom
    })
  }, [showVoiceOnly, voices, filteredVoices])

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

  // Carousel format detection for Figma template assignment
  const selectedFormat = selectedFormatId ? formats.find(f => f.id === selectedFormatId) : null
  const isCarouselFormat = selectedFormat ? CAROUSEL_FORMAT_NAMES.includes(selectedFormat.spec_name) : false
  const carouselSlideCount = selectedFormat ? (CAROUSEL_SLIDE_COUNTS[selectedFormat.spec_name] || 0) : 0
  const showTemplateAssigner = isCarouselFormat && hasFigmaTemplates === true && templateMode === 'custom' && carouselSlideCount > 0
  const figmaAssignmentsComplete = showTemplateAssigner ? slideTemplateAssignments.length === carouselSlideCount : true

  // Active card index in the carousel
  const activeCardIndex = useMemo(() => {
    if (isVideoCategory) {
      return Math.max(0, videoTypes.findIndex(vt => vt.id === selectedVideoTypeId))
    }
    return Math.max(0, categoryFormats.findIndex(f => f.id === selectedFormatId))
  }, [isVideoCategory, videoTypes, selectedVideoTypeId, categoryFormats, selectedFormatId])

  // Build presenter config for saving
  const presenterConfig: PresenterConfig | null = useMemo(() => {
    if (!showCustomization) return null
    if (showPresenterUI && selectedPresenterId && selectedVoiceName) {
      return { presenterId: selectedPresenterId, backgroundId: selectedBackgroundId || '', voiceName: selectedVoiceName }
    }
    if (showVoiceOnly && selectedVoiceName) {
      return { presenterId: '', backgroundId: '', voiceName: selectedVoiceName }
    }
    return null
  }, [showCustomization, showPresenterUI, showVoiceOnly, selectedPresenterId, selectedBackgroundId, selectedVoiceName])

  const canContinue = isVideoCategory
    ? (videoFormatSpec && selectedVideoTypeId && (!showCustomization || presenterConfig))
    : selectedFormatId && figmaAssignmentsComplete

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

        const badgeLabels: string[] = []
        if (details.duration_min != null && details.duration_max != null) {
          badgeLabels.push(`${formatDuration(details.duration_min)}–${formatDuration(details.duration_max)}`)
        }
        badgeLabels.push('9:16 video')

        return (
          <FormatPreviewCard
            key={vt.id}
            title={vt.name}
            description={vt.description || undefined}
            badges={badgeLabels}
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

        const badgeLabels: string[] = []
        if (details.duration_min != null && details.duration_max != null) {
          badgeLabels.push(`${formatDuration(details.duration_min)}–${formatDuration(details.duration_max)}`)
        }
        if (details.duration_range) {
          badgeLabels.push(details.duration_range)
        }
        if (details.word_count_min != null && details.word_count_max != null) {
          badgeLabels.push(`${details.word_count_min}–${details.word_count_max} words`)
        }
        if (details.slide_count) {
          badgeLabels.push(`${details.slide_count} slides`)
        }
        if (details.aspect_ratio) {
          badgeLabels.push(details.aspect_ratio)
        }
        if (details.multi_article) {
          badgeLabels.push('multi-article')
        }

        return (
          <FormatPreviewCard
            key={format.id}
            title={format.spec_name}
            description={details.notes || (details.multi_article ? 'AI discovers related stories from your seed article' : undefined)}
            badges={badgeLabels}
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

  // Check if user has Figma templates when graphic category is selected
  useEffect(() => {
    if (selectedCategory !== 'graphic') {
      setHasFigmaTemplates(null)
      return
    }
    let cancelled = false
    async function check() {
      try {
        const { getTemplates: fetchTemplates } = await import('@/lib/figma/api')
        const templates = await fetchTemplates()
        if (!cancelled) setHasFigmaTemplates(templates.length > 0)
      } catch {
        if (!cancelled) setHasFigmaTemplates(false)
      }
    }
    check()
    return () => { cancelled = true }
  }, [selectedCategory])

  // Reset template assignments and mode when format changes
  useEffect(() => {
    setSlideTemplateAssignments([])
    setTemplateMode('standard')
  }, [selectedFormatId])

  const handleSelectCategory = (key: string) => {
    if (key === selectedCategory) return
    setSelectedCategory(key)
    setSelectedFormatId(null)
    setSelectedVideoTypeId(null)
    setSlideTemplateAssignments([])
    setTemplateMode('standard')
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

      const videoType = isVideoCategory
        ? videoTypes.find((vt) => vt.id === selectedVideoTypeId) ?? null
        : null

      // Build metadata with Figma template assignments if present (only in custom template mode)
      const figmaAssignments = templateMode === 'custom' && slideTemplateAssignments.length > 0
        ? slideTemplateAssignments
        : null

      const { data: run, error: runError } = await supabase
        .from('runs')
        .insert({
          publisher_id: userId,
          lens_version_id: wizardData.lens?.lens_versions?.[0]?.id,
          format_spec_id: format.id,
          news_id: wizardData.article?.news_id,
          status: 'draft',
          ...(videoType ? { video_type_id: videoType.id } : {}),
          ...(presenterConfig?.presenterId ? { presenter_id: presenterConfig.presenterId } : {}),
          ...(presenterConfig?.backgroundId ? { background_id: presenterConfig.backgroundId } : {}),
          ...(presenterConfig?.voiceName ? { voice_name: presenterConfig.voiceName } : {}),
          ...(figmaAssignments ? { metadata: { slideTemplateAssignments: figmaAssignments } } : {}),
        })
        .select()
        .single()

      if (runError) throw runError

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const isMultiArticle = !!(format.spec_details as any)?.multi_article

      // Abort any previous discovery request
      if (discoveryAbortRef.current) {
        discoveryAbortRef.current.abort()
        discoveryAbortRef.current = null
      }

      updateWizardData({
        format,
        videoType,
        runId: run.id,
        presenterConfig,
        slideTemplateAssignments: figmaAssignments,
        ...(isMultiArticle ? { articleDiscoveryStatus: 'discovering' as const } : {}),
      })
      nextStep()

      // Fire-and-forget article discovery for multi-article formats
      if (isMultiArticle) {
        const abortController = new AbortController()
        discoveryAbortRef.current = abortController

        fetch(`/api/runs/${run.id}/discover-articles`, {
          method: 'POST',
          signal: abortController.signal,
        })
          .then(res => res.json())
          .then(data => {
            // Guard against stale response if format changed
            if (abortController.signal.aborted) return

            if (data.status === 'complete' || data.status === 'no_results') {
              const discovered: WizardArticle[] = (data.articles || []).map((a: { news_id: string; title: string; summary?: string }) => ({
                news_id: a.news_id,
                title: a.title,
                summary: a.summary || null,
              }))
              updateWizardData({
                additionalArticles: discovered,
                articleDiscoveryStatus: 'complete',
              })
            } else {
              updateWizardData({ articleDiscoveryStatus: 'failed' })
            }
          })
          .catch((err) => {
            if (err?.name === 'AbortError') return
            updateWizardData({ articleDiscoveryStatus: 'failed' })
          })
      }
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

      {/* Presenter Customization Panel — shown after video type is selected */}
      {isVideoCategory && selectedVideoTypeId && showCustomization && (
        <div className="mb-8 space-y-5">
          <div className="h-px bg-border" />

          {/* Avatar selection (presenter mode only) */}
          {showPresenterUI && presenters.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 font-['Montserrat',sans-serif]">
                Presenter
              </p>
              <div className="flex gap-3">
                {presenters.map(p => {
                  const isSelected = selectedPresenterId === p.id
                  return (
                    <button
                      key={p.id}
                      onClick={() => handleSelectPresenter(p)}
                      className={`flex flex-col items-center gap-2 p-3 rounded-xl transition-all ${
                        isSelected
                          ? 'bg-primary/5 border-2 border-primary'
                          : 'bg-background/60 border border-border hover:bg-muted/50'
                      }`}
                    >
                      <div className="w-14 h-14 rounded-full bg-muted overflow-hidden flex items-center justify-center">
                        {p.thumbnail_url ? (
                          <img src={p.thumbnail_url} alt={p.name} className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-lg font-bold text-muted-foreground">{p.name[0]}</span>
                        )}
                      </div>
                      <span className="text-xs font-medium text-foreground font-['Montserrat',sans-serif]">
                        {p.name}
                      </span>
                      {isSelected && <Check className="w-3 h-3 text-primary" />}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Background selection — hidden until composites are regenerated with v2 portraits */}

          {/* Voice selection (presenter + voiceover modes) */}
          {voiceList.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 font-['Montserrat',sans-serif]">
                Voice
              </p>
              <div className="relative">
                <button
                  onClick={() => setVoiceDropdownOpen(o => !o)}
                  className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl bg-background/60 border border-border hover:bg-muted/50 transition-all"
                >
                  <span className="text-sm text-foreground font-['Montserrat',sans-serif]">
                    {selectedVoiceName
                      ? (() => {
                          const sv = voiceList.find(v => v.name === selectedVoiceName)
                          const isCustom = selectedVoiceName.startsWith('qwen-tts-vd-') || selectedVoiceName.startsWith('elevenlabs:')
                          return isCustom && sv?.description ? sv.description : `${selectedVoiceName} — ${sv?.description || ''}`
                        })()
                      : 'Select a voice'}
                  </span>
                  <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${voiceDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {voiceDropdownOpen && (
                  <div className="absolute z-20 mt-1 w-full max-h-48 overflow-y-auto rounded-xl bg-background border border-border shadow-lg">
                    {voiceList.map(v => (
                      <button
                        key={v.id}
                        onClick={() => {
                          setSelectedVoiceName(v.name)
                          setVoiceDropdownOpen(false)
                        }}
                        className={`w-full flex items-center gap-3 px-4 py-2 text-left hover:bg-muted/50 transition-colors ${
                          selectedVoiceName === v.name ? 'bg-primary/5' : ''
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          {(v.name.startsWith('qwen-tts-vd-') || v.name.startsWith('elevenlabs:')) ? (
                            <span className="text-sm font-medium text-foreground font-['Montserrat',sans-serif]">
                              {v.description || v.name}
                            </span>
                          ) : (
                            <>
                              <span className="text-sm font-medium text-foreground font-['Montserrat',sans-serif]">
                                {v.name}
                              </span>
                              {v.description && (
                                <span className="text-xs text-muted-foreground ml-2">{v.description}</span>
                              )}
                            </>
                          )}
                        </div>
                        {selectedVoiceName === v.name && <Check className="w-3 h-3 text-primary flex-shrink-0" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Template Mode Toggle (for carousel formats when user has custom templates) */}
      {isCarouselFormat && hasFigmaTemplates === true && carouselSlideCount > 0 && (
        <div className="mb-6">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 font-['Montserrat',sans-serif]">
            Template Style
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => { setTemplateMode('standard'); setSlideTemplateAssignments([]) }}
              className={`px-4 py-3 rounded-xl text-left transition-all ${
                templateMode === 'standard'
                  ? 'bg-primary/5 border-2 border-primary'
                  : 'bg-background/60 border border-border hover:bg-muted/50'
              }`}
            >
              <p className={`text-sm font-bold font-['Saira_Semi_Condensed',sans-serif] ${
                templateMode === 'standard' ? 'text-primary' : 'text-foreground'
              }`}>
                A47 Standard
              </p>
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif] mt-0.5">
                Default templates with AI images
              </p>
            </button>
            <button
              onClick={() => setTemplateMode('custom')}
              className={`px-4 py-3 rounded-xl text-left transition-all ${
                templateMode === 'custom'
                  ? 'bg-primary/5 border-2 border-primary'
                  : 'bg-background/60 border border-border hover:bg-muted/50'
              }`}
            >
              <p className={`text-sm font-bold font-['Saira_Semi_Condensed',sans-serif] ${
                templateMode === 'custom' ? 'text-primary' : 'text-foreground'
              }`}>
                My Templates
              </p>
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif] mt-0.5">
                Your Figma designs with AI images
              </p>
            </button>
          </div>
        </div>
      )}

      {/* Figma Template Assignment (for carousel formats in custom mode) */}
      {showTemplateAssigner && (
        <TemplateAssigner
          slideCount={carouselSlideCount}
          assignments={slideTemplateAssignments}
          onChange={setSlideTemplateAssignments}
        />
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
