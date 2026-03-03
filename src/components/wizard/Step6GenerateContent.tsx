'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { triggerGraphicGenerationWebhook } from '@/lib/webhooks/n8n'
import { renderTemplate, getTemplate as getFigmaTemplate } from '@/lib/figma/api'
import { mapSlideToTemplateInputs, mapContentToTemplateInputs } from '@/lib/figma/content-mapper'
import { Spinner } from '@/components/ui/spinner'
import { isStructuredTextContent } from '@/types/text-content'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import type { VoiceConfig } from '@/lib/ai/dashscope-tts'
import { downloadFile, downloadText, downloadAsZip } from '@/lib/downloads'
import type { AudioFileMetadata, ClonedVoice, StockVoice, HeroImageMetadata } from '@/types/database'
import { ContentOutputView } from './right-panels/ContentOutputView'
import { Play, Pause } from 'lucide-react'
import type { WizardData, WizardContent } from '@/types/wizard'
import { CAROUSEL_FORMATS, getRefinementPresets, type RefinementPreset } from '@/lib/wizard/format-config'
import { toast } from 'sonner'
import { useBackgroundJobs } from '@/stores/background-jobs'
import { useImagePolling } from './hooks/useImagePolling'
import { useVideoPolling } from './hooks/useVideoPolling'
import { useAudioGeneration } from './hooks/useAudioGeneration'
import { useHeroImagePolling } from './hooks/useHeroImagePolling'
import { useSilentStoryboard } from './hooks/useSilentStoryboard'
import { useYouTubeConnection } from './hooks/useYouTubeConnection'
import { useTikTokConnection } from './hooks/useTikTokConnection'
import { useFacebookConnection } from './hooks/useFacebookConnection'
import { YouTubePostModal } from './YouTubePostModal'
import { TikTokPostModal } from './TikTokPostModal'
import { FacebookPostModal } from './FacebookPostModal'
import { Youtube, Facebook } from 'lucide-react'

/** Lightweight shape of a content_outputs row used for version switching */
interface ContentOutputRow {
  id: string
  version_number: number
  is_current: boolean
  created_at: string
  content: Record<string, any> | null
  carousel_structure?: Record<string, any> | null
  carousel_copy?: Record<string, any> | null
  generated_image_urls?: string[] | null
  infographic_image?: { image_url: string; [key: string]: unknown } | null
  audio_file?: AudioFileMetadata | null
  hero_image?: HeroImageMetadata | null
  youtube_upload_status?: string | null
  tiktok_upload_status?: string | null
  facebook_upload_status?: string | null
}

interface Step6Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  onRightPanelUpdate: (content: React.ReactNode, key: string) => void
}


export function Step6GenerateContent({
  wizardData,
  updateWizardData,
  onRightPanelUpdate
}: Step6Props) {
  const router = useRouter()
  const [isGenerating, setIsGenerating] = useState(false)
  // Content shape varies by format (carousel, infographic, text, audio, video)
  // so we use Record<string, any> for the local working copy
  const [content, setContent] = useState<Record<string, any> | null>(wizardData.content as Record<string, any> | null)
  const [isRefining, setIsRefining] = useState(false)
  const [isDownloading, setIsDownloading] = useState(false)
  const [refiningPreset, setRefiningPreset] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [insufficientCredits, setInsufficientCredits] = useState(false)
  const [currentVersion, setCurrentVersion] = useState(1)
  const [allVersions, setAllVersions] = useState<ContentOutputRow[]>([])
  const [showVersionComparison, setShowVersionComparison] = useState(false)
  const [generatingStatus, setGeneratingStatus] = useState<string | null>(null)

  // Format detection
  const isTextFormat = (wizardData.format?.format || '').toLowerCase() === 'text'
  const isAudioFormat = (wizardData.format?.format || '').toLowerCase() === 'audio'
  const isVideoFormat = (wizardData.format?.format || '').toLowerCase() === 'video'
  const isCarouselFormat = CAROUSEL_FORMATS.includes(wizardData.format?.spec_name || '')
  const isInfographicFormat = wizardData.format?.spec_name === 'Infographic'
  const isGraphicsFormat = isCarouselFormat || isInfographicFormat
  const expectedSlideCount = content?.carousel_structure?.total_slides
    || content?.carousel_copy?.slides?.length
    || 0

  // Audio voice state (kept here since it's UI state, not hook logic)
  const [stockVoices, setStockVoices] = useState<StockVoice[]>([])
  const [selectedVoice, setSelectedVoice] = useState<string>('Aiden')
  const [selectedGuestVoice, setSelectedGuestVoice] = useState<string>('Jennifer')
  const [selectedProvider, setSelectedProvider] = useState<'dashscope' | 'elevenlabs'>('dashscope')
  const [clonedVoices, setClonedVoices] = useState<ClonedVoice[]>([])
  const [selectedClonedVoice, setSelectedClonedVoice] = useState<string | null>(null)
  const [selectedGuestClonedVoice, setSelectedGuestClonedVoice] = useState<string | null>(null)
  const [useClonedVoice, setUseClonedVoice] = useState(false)
  const [useClonedGuestVoice, setUseClonedGuestVoice] = useState(false)

  // Build VoiceConfig from UI state
  const buildVoiceConfig = useCallback((voiceId: string, isCloned: boolean, clonedId: string | null): VoiceConfig => {
    if (isCloned && clonedId) {
      // Find the cloned voice to get the DashScope voice ID
      const cv = clonedVoices.find(v => v.id === clonedId)
      if (cv?.dashscope_voice_id) {
        return { type: 'clone', dashscopeVoiceId: cv.dashscope_voice_id, model: cv.dashscope_model || undefined }
      }
    }
    if (selectedProvider === 'elevenlabs') {
      return { type: 'elevenlabs', voiceId }
    }
    return { type: 'stock', voiceId: voiceId as import('@/lib/ai/dashscope-tts').QwenTTSVoice }
  }, [clonedVoices, selectedProvider])

  const hostVoiceConfig = buildVoiceConfig(selectedVoice, useClonedVoice, selectedClonedVoice)
  const guestVoiceConfig = buildVoiceConfig(selectedGuestVoice, useClonedGuestVoice, selectedGuestClonedVoice)

  // Infographic aspect ratio state
  const [selectedAspectRatio, setSelectedAspectRatio] = useState('9:16')

  // YouTube posting state
  const youtubeConnection = useYouTubeConnection()
  const [showYouTubeModal, setShowYouTubeModal] = useState(false)
  const tiktokConnection = useTikTokConnection()
  const [showTikTokModal, setShowTikTokModal] = useState(false)
  const facebookConnection = useFacebookConnection()
  const [showFacebookModal, setShowFacebookModal] = useState(false)

  // Background generation tracking
  const addJob = useBackgroundJobs(state => state.addJob)
  const updateJob = useBackgroundJobs(state => state.updateJob)

  // AbortController for content generation
  const generationAbortRef = useRef<AbortController | null>(null)

  // ── Extracted hooks ──

  const fetchAllVersions = useCallback(async () => {
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('content_outputs')
        .select('*')
        .eq('run_id', wizardData.runId)
        .order('version_number', { ascending: true })

      if (error) throw error
      setAllVersions(data || [])
    } catch (error) {
      console.error('Error fetching versions:', error)
    }
  }, [wizardData.runId])

  const imagePolling = useImagePolling({
    runId: wizardData.runId,
    expectedSlideCount,
  })

  const videoPolling = useVideoPolling({
    runId: wizardData.runId,
  })

  const audioGen = useAudioGeneration({
    runId: wizardData.runId,
    content,
    voiceConfig: hostVoiceConfig,
    guestVoiceConfig: guestVoiceConfig,
    onVersionsRefresh: fetchAllVersions,
  })

  const heroImagePolling = useHeroImagePolling({
    runId: wizardData.runId,
  })

  const silentStoryboard = useSilentStoryboard({
    wizardData,
    updateWizardData,
    setGeneratingStatus,
  })

  // Abort all in-flight operations on unmount
  useEffect(() => {
    return () => {
      silentStoryboard.abortRef.current?.abort()
      generationAbortRef.current?.abort()
      audioGen.stopVoicePreview()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Abort all operations when runId is cleared (back-navigation)
  useEffect(() => {
    if (!wizardData.runId) {
      silentStoryboard.abortRef.current?.abort()
      generationAbortRef.current?.abort()
      imagePolling.setImagePollingState('idle')
      videoPolling.setVideoPollingState('idle')
      setIsGenerating(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wizardData.runId])

  // Fetch stock + cloned voices for audio format + auto-select brand kit voice
  useEffect(() => {
    if (!isAudioFormat) return

    const fetchVoices = async () => {
      try {
        // Fetch stock voices from DB and cloned voices in parallel
        const [stockRes, clonedRes] = await Promise.all([
          fetch('/api/voices/stock'),
          fetch('/api/voices'),
        ])

        // Stock voices
        const stockData = await stockRes.json()
        if (Array.isArray(stockData.voices)) {
          setStockVoices(stockData.voices)
        }

        // Cloned voices
        const clonedData = await clonedRes.json()
        const voicesArr = Array.isArray(clonedData) ? clonedData : (clonedData.voices || [])
        if (Array.isArray(voicesArr)) {
          const readyVoices = voicesArr.filter((v: ClonedVoice) => v.status === 'ready')
          console.log('[Step6] Voices fetched:', stockData.voices?.length || 0, 'stock,', readyVoices.length, 'cloned')
          setClonedVoices(readyVoices)

          // Auto-select brand kit linked voice
          const brandKitRes = await fetch('/api/brand-kit')
          const brandKitData = await brandKitRes.json()
          if (brandKitData.success && brandKitData.brandKit?.cloned_voice_id) {
            const linkedVoice = readyVoices.find(
              (v: ClonedVoice) => v.id === brandKitData.brandKit.cloned_voice_id
            )
            if (linkedVoice) {
              setSelectedClonedVoice(linkedVoice.id)
              setUseClonedVoice(true)
            }
          }
        }
      } catch (err) {
        console.error('[Step6] Failed to fetch voices:', err)
      }
    }

    fetchVoices()
  }, [isAudioFormat])

  // ── Carousel editing: template limits + slide update handler ──
  const [templateLimitsLookup, setTemplateLimitsLookup] = useState<
    Record<string, Record<string, { min_words: number; max_words: number; max_characters?: number }>> | null
  >(null)

  // Fetch template limits once when carousel images are ready
  useEffect(() => {
    if (!isCarouselFormat || imagePolling.imagePollingState !== 'ready' || !wizardData.runId) return
    if (templateLimitsLookup) return // already fetched

    fetch(`/api/carousel/${wizardData.runId}/template-limits`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.limits) setTemplateLimitsLookup(data.limits)
      })
      .catch(err => console.error('[Step6] Failed to fetch template limits:', err))
  }, [isCarouselFormat, imagePolling.imagePollingState, wizardData.runId, templateLimitsLookup])

  const handleSlideUpdated = useCallback((position: number, newImageUrl: string, newCopy: any) => {
    // Update local generatedImageUrls
    const currentUrls = imagePolling.generatedImageUrls
    if (currentUrls) {
      const updated = [...currentUrls]
      updated[position] = newImageUrl
      imagePolling.setGeneratedImageUrls(updated)
    }
    // Update local carousel_copy
    setContent(prev => {
      if (!prev?.carousel_copy?.slides) return prev
      const updatedSlides = [...prev.carousel_copy.slides]
      updatedSlides[position] = newCopy
      return {
        ...prev,
        carousel_copy: { ...prev.carousel_copy, slides: updatedSlides },
      }
    })
  }, [imagePolling.generatedImageUrls, imagePolling.setGeneratedImageUrls])

  // ── Right panel: push loading skeleton during generation ──
  useEffect(() => {
    if (isGenerating) {
      onRightPanelUpdate(
        <div className="p-6 flex flex-col items-center justify-center py-20">
          <Spinner className="h-16 w-16 text-primary mb-6" />
          <p className="text-xl font-bold text-foreground mb-3 font-['Saira_Semi_Condensed',sans-serif]">
            {generatingStatus || (isInfographicFormat ? 'Generating Your Infographic...' : 'Generating Your Content...')}
          </p>
          <p className="text-muted-foreground text-center max-w-md font-['Montserrat',sans-serif]">
            {isInfographicFormat
              ? 'AI is creating your infographic image based on the approved storyboard. This may take 30-90 seconds.'
              : 'AI is crafting your content using your House Lens, selected angle, and narrative style. This may take 30-60 seconds.'}
          </p>
        </div>,
        'step6-generating'
      )
    }
  }, [isGenerating, isInfographicFormat, generatingStatus, onRightPanelUpdate])

  // ── Right panel: push content output when ready ──
  useEffect(() => {
    // For video format, push right panel even during polling (to show video progress there)
    const shouldPushRightPanel = isVideoFormat
      ? !isGenerating && !error && (content || videoPolling.videoPollingState !== 'idle')
      : !isGenerating && content && !error

    if (shouldPushRightPanel) {
      onRightPanelUpdate(
        <ContentOutputView
          content={content || {}}
          formatSpecName={wizardData.format?.spec_name || ''}
          isCarouselFormat={isCarouselFormat}
          isInfographicFormat={isInfographicFormat}
          isAudioFormat={isAudioFormat}
          imagePollingState={imagePolling.imagePollingState}
          generatedImageUrls={imagePolling.generatedImageUrls}
          expectedSlideCount={expectedSlideCount}
          onCheckAgain={handleCheckAgain}
          audioFile={audioGen.audioFile}
          currentVersion={currentVersion}
          runId={wizardData.runId}
          heroImage={heroImagePolling.heroImage}
          onRegenerateHeroImage={heroImagePolling.regenerate}
          isVideoFormat={isVideoFormat}
          videoPollingState={videoPolling.videoPollingState}
          videoUrl={videoPolling.videoUrl}
          videoProgress={videoPolling.videoProgress}
          videoStage={videoPolling.videoStage}
          videoPollingElapsed={videoPolling.videoPollingElapsed}
          onVideoRetry={handleRegenerate}
          isEditable={isCarouselFormat && imagePolling.imagePollingState === 'ready'}
          templateLimitsLookup={templateLimitsLookup}
          onSlideUpdated={handleSlideUpdated}
        />,
        `step6-v${currentVersion}-video-${videoPolling.videoPollingState}`
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGenerating, content, error, currentVersion, imagePolling.imagePollingState, imagePolling.generatedImageUrls, audioGen.audioFile, heroImagePolling.heroImage, videoPolling.videoPollingState, videoPolling.videoUrl, videoPolling.videoProgress, videoPolling.videoStage, videoPolling.videoPollingElapsed, onRightPanelUpdate, templateLimitsLookup, handleSlideUpdated])

  useEffect(() => {
    if (!content && !isGenerating && wizardData.runId) {
      generateContent()
    }
  }, [])

  const generateContent = async () => {
    // Abort any prior in-flight generation
    generationAbortRef.current?.abort()
    const abortController = new AbortController()
    generationAbortRef.current = abortController

    setIsGenerating(true)
    setError(null)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      // Track in background jobs store + show loading toast
      const formatName = wizardData.format?.spec_name || 'Content'
      const jobAdded = addJob(runId, formatName)
      if (jobAdded) {
        toast.loading(`Generating ${formatName}...`, { id: `gen-${runId}` })
      }

      // Silent storyboard generation for formats that skip Step 5 but need a storyboard
      await silentStoryboard.generateSilentStoryboard(abortController.signal)
      if (abortController.signal.aborted) return

      const response = await fetch(`/api/runs/${runId}/content`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isInfographicFormat ? { aspect_ratio: selectedAspectRatio } : {}),
        }),
        signal: abortController.signal,
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        if (response.status === 402) {
          setInsufficientCredits(true)
        }
        throw new Error(errorData.error || 'Failed to generate content')
      }

      const result = await response.json()

      if (!result.success || !result.data) {
        throw new Error('No content generated. Please try again.')
      }

      const contentData = result.data

      // Handle video response — start polling immediately
      if (contentData.video_status === 'processing') {
        setContent({ video_status: 'processing', content_output_id: contentData.content_output_id })
        updateWizardData({ content: contentData })
        setIsGenerating(false)
        videoPolling.startPolling()
        return // Skip n8n webhook / image polling / figma rendering
      }

      // Handle infographic response
      if (contentData.infographic_image) {
        setContent({ infographic_image: contentData.infographic_image })
      } else {
        setContent(contentData)
      }
      setCurrentVersion(1)
      updateWizardData({ content: contentData })

      // Start hero image polling for text formats (image generates in background)
      if (isTextFormat) {
        heroImagePolling.setHeroImage({ status: 'generating' })
        heroImagePolling.startPolling()
      }

      // Mark run as completed
      try {
        const supabase = createClient()
        await supabase
          .from('runs')
          .update({ status: 'completed', completed_at: new Date().toISOString() })
          .eq('id', runId)
      } catch (statusErr) {
        console.error('[Step6] Failed to update run status:', statusErr)
      }

      // Refresh server layout to update header credit balance
      router.refresh()

      await fetchAllVersions()

      // Check if images already exist in DB
      if (isCarouselFormat) {
        const supabase = createClient()
        const { data: imgCheck } = await supabase
          .from('content_outputs')
          .select('generated_image_urls')
          .eq('run_id', runId)
          .eq('is_current', true)
          .limit(1)
          .maybeSingle()

        if (imgCheck?.generated_image_urls && Array.isArray(imgCheck.generated_image_urls) && imgCheck.generated_image_urls.length > 0) {
          const urls = imgCheck.generated_image_urls
          const expected = contentData?.carousel_structure?.total_slides
            || contentData?.carousel_copy?.slides?.length
            || 0

          if (expected > 0 && urls.length >= expected) {
            console.log('[Step6] All images already exist in DB:', urls.length, 'of', expected, '— skipping webhook/polling')
            imagePolling.setGeneratedImageUrls(urls)
            imagePolling.setImagePollingState('ready')
            return
          } else if (urls.length > 0) {
            console.log('[Step6] Partial images in DB:', urls.length, 'of', expected, '— resuming polling (no webhook)')
            imagePolling.setGeneratedImageUrls(urls)
            imagePolling.startPolling()
            return
          }
        }
      }

      // Trigger n8n webhook for image generation
      // Note: n8n queries content_outputs directly by runId — graphic_structure is optional context only
      if (isCarouselFormat) {
        console.log('[Step6] Triggering n8n webhook for runId:', runId)
        const webhookResult = await triggerGraphicGenerationWebhook({
          runId: runId,
          newsId: wizardData.article?.news_id || '',
          newsTitle: wizardData.article?.title || '',
          formatSpecName: wizardData.format?.spec_name || '',
          storyboard: wizardData.storyboard?.graphic_structure,
          narrativeStrategy: wizardData.storyboard?.narrative_strategy || [],
          triggeredAt: new Date().toISOString(),
          lensVersion: {
            id: wizardData.lens?.lens_versions?.[0]?.id || '',
            versionNumber: wizardData.lens?.lens_versions?.[0]?.version_number || 1,
            jsonPayload: wizardData.lens?.lens_versions?.[0]?.json_payload,
            lensName: wizardData.lens?.name || ''
          }
        })

        if (webhookResult.success) {
          console.log('[Step6] n8n webhook triggered successfully — starting image polling')
          imagePolling.startPolling()
        } else if (webhookResult.error) {
          console.error('[Step6] Webhook error:', webhookResult.error)
        }
      }

      // Release spinner before Figma rendering (non-blocking)
      setIsGenerating(false)

      // Update background job status (poller handles toast resolution)
      if (runId) {
        updateJob(runId, { status: 'completed' })
      }

      // Bail if aborted during post-generation work
      if (abortController.signal.aborted) return

      // Figma auto-rendering (runs after spinner is released)
      try {
        const supabase = createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return

        const { data: brandKit, error: bkError } = await supabase
          .from('brand_kits')
          .select('templates')
          .eq('publisher_id', user.id)
          .single()

        if (bkError && bkError.code !== 'PGRST116') throw bkError

        if (brandKit?.templates) {
          const linkedTemplates = (brandKit.templates as any[]).filter(
            (t: any) => t.figma_template_id
          )

          if (linkedTemplates.length > 0) {
            const figmaImages: string[] = []

            for (const linkedTpl of linkedTemplates) {
              const figTemplate = await getFigmaTemplate(linkedTpl.figma_template_id)

              if (contentData.carousel_copy?.slides) {
                for (const slide of contentData.carousel_copy.slides) {
                  const inputs = mapSlideToTemplateInputs(slide, figTemplate)
                  if (Object.keys(inputs).length > 0) {
                    const result = await renderTemplate(linkedTpl.figma_template_id, inputs)
                    if (result.image_url) figmaImages.push(result.image_url)
                  }
                }
              } else if (contentData.body || contentData.title) {
                const inputs = mapContentToTemplateInputs(contentData, figTemplate)
                if (Object.keys(inputs).length > 0) {
                  const result = await renderTemplate(linkedTpl.figma_template_id, inputs)
                  if (result.image_url) figmaImages.push(result.image_url)
                }
              }
            }

            if (figmaImages.length > 0) {
              console.log('[Step6] Rendered', figmaImages.length, 'images via Figma')
              const existing = wizardData.generatedImages || []
              updateWizardData({ generatedImages: [...existing, ...figmaImages] })
            }
          }
        }
      } catch (figmaErr) {
        console.error('[Step6] Figma auto-render error:', figmaErr)
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') return // deliberate cancellation
      console.error('Error generating content:', error)
      setError(error instanceof Error ? error.message : 'Failed to generate content. Please try again.')
      setIsGenerating(false)

      // Update background job status (poller handles toast resolution)
      const runId = wizardData.runId
      if (runId) {
        updateJob(runId, { status: 'failed' })
      }
    }
  }

  const handleRefine = async (preset: RefinementPreset) => {
    setIsRefining(true)
    setRefiningPreset(preset.label)
    setError(null)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      const response = await fetch(`/api/runs/${runId}/content/refine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction: preset.instruction,
          ...(isInfographicFormat ? { aspect_ratio: selectedAspectRatio } : {}),
        })
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        if (response.status === 402) {
          setInsufficientCredits(true)
        }
        throw new Error(errorData.error || 'Failed to refine content')
      }

      const result = await response.json()

      if (!result.success || !result.data) {
        throw new Error('No refined content generated. Please try again.')
      }

      const refinedContent = result.data
      const newVersion = result.version

      if (refinedContent.infographic_image) {
        setContent({ infographic_image: refinedContent.infographic_image })
      } else {
        setContent(refinedContent)
      }
      setCurrentVersion(newVersion)
      updateWizardData({ content: refinedContent })

      // Refresh server layout to update header credit balance
      router.refresh()

      await fetchAllVersions()

      // Hero image is carried over during refinement — refresh from DB
      if (isTextFormat && heroImagePolling.heroImage) {
        const supabase = createClient()
        const { data: refreshed } = await supabase
          .from('content_outputs')
          .select('hero_image')
          .eq('run_id', runId)
          .eq('is_current', true)
          .limit(1)
          .maybeSingle()
        if (refreshed?.hero_image) {
          heroImagePolling.setHeroImage(refreshed.hero_image as HeroImageMetadata)
        }
      }
    } catch (error: unknown) {
      console.error('Error refining content:', error)
      setError(error instanceof Error ? error.message : 'Failed to refine content. Please try again.')
    } finally {
      setIsRefining(false)
      setRefiningPreset(null)
    }
  }

  const handleDownload = async () => {
    if (!content) return
    setIsDownloading(true)
    try {
      const runSlug = wizardData.runId ? wizardData.runId.slice(0, 8) : 'content'

      if (content.infographic_image?.image_url) {
        await downloadFile(content.infographic_image.image_url, `infographic-${runSlug}.png`)
      } else if (isCarouselFormat && imagePolling.generatedImageUrls && imagePolling.generatedImageUrls.length > 0) {
        await downloadAsZip(imagePolling.generatedImageUrls, `carousel-${runSlug}.zip`)
      } else if (audioGen.audioFile?.file_url) {
        await downloadFile(audioGen.audioFile.file_url, `audio-${runSlug}.wav`)
      } else if (videoPolling.videoUrl) {
        await downloadFile(videoPolling.videoUrl, `video-${runSlug}.mp4`)
      } else {
        // Text-based content
        let text: string
        if (isPodcastScriptOutput(content)) {
          text = content.script.segments
            .map((seg: any) =>
              seg.dialogue
                .map((turn: any) => `${turn.speaker}: ${turn.text}`)
                .join('\n')
            )
            .join('\n\n')
        } else if (isAudioScriptOutput(content)) {
          text = content.script.segments.map((s) => s.script).join('\n\n')
        } else if (isStructuredTextContent(content)) {
          const c = content.content || content
          if (c.full_text) {
            text = c.full_text
          } else if (c.tweets) {
            text = c.tweets.map((t: any) => t.text).join('\n\n')
          } else if (c.subject_line) {
            const parts = [
              `Subject: ${c.subject_line}`,
              c.greeting, '', c.introduction, '',
              ...(c.sections || []).flatMap((s: any) => [
                `## ${s.heading}`, s.body, s.key_takeaway ? `> ${s.key_takeaway}` : '', '',
              ]),
              c.cta?.text, c.sign_off,
            ]
            text = parts.filter(Boolean).join('\n')
          } else if (c.title && c.sections) {
            const parts = [
              `# ${c.title}`, '', c.introduction, '',
              ...(c.sections || []).flatMap((s: any) => [`## ${s.heading}`, '', s.body, '']),
              c.conclusion,
            ]
            text = parts.filter(Boolean).join('\n')
          } else {
            text = JSON.stringify(content, null, 2)
          }
        } else {
          text = content.body || JSON.stringify(content, null, 2)
        }
        downloadText(text, `content-${runSlug}.txt`)
      }
    } catch (err) {
      console.error('[Step6] Download error:', err)
    } finally {
      setIsDownloading(false)
    }
  }

  const handleDone = () => {
    router.push(`/dashboard/library`)
  }

  const handleRegenerate = () => {
    setContent(null)
    setError(null)
    setInsufficientCredits(false)
    setGeneratingStatus(null)
    imagePolling.setGeneratedImageUrls(null)
    imagePolling.setImagePollingState('idle')
    imagePolling.setPollingElapsed(0)
    videoPolling.setVideoPollingState('idle')
    videoPolling.setVideoUrl(null)
    videoPolling.setVideoPollingElapsed(0)
    generateContent()
  }

  const handleCheckAgain = async () => {
    try {
      const supabase = createClient()
      const { data } = await supabase
        .from('content_outputs')
        .select('generated_image_urls')
        .eq('run_id', wizardData.runId)
        .eq('is_current', true)
        .limit(1)
        .maybeSingle()

      if (data?.generated_image_urls && Array.isArray(data.generated_image_urls) && data.generated_image_urls.length > 0) {
        const urls = data.generated_image_urls
        console.log('[Step6] Check Again: images found!', urls.length, 'of', expectedSlideCount)
        imagePolling.setGeneratedImageUrls(urls)

        if (expectedSlideCount > 0 && urls.length >= expectedSlideCount) {
          imagePolling.setImagePollingState('ready')
          return
        }
        imagePolling.startPolling()
        return
      }
    } catch (err) {
      console.error('[Step6] Check Again error:', err)
    }

    // Zero images — retrigger webhook
    // Note: n8n queries content_outputs directly by runId — graphic_structure is optional context only
    if (isCarouselFormat) {
      console.log('[Step6] Check Again: no images found, retriggering webhook for runId:', wizardData.runId)
      const webhookResult = await triggerGraphicGenerationWebhook({
        runId: wizardData.runId || '',
        newsId: wizardData.article?.news_id || '',
        newsTitle: wizardData.article?.title || '',
        formatSpecName: wizardData.format?.spec_name || '',
        storyboard: wizardData.storyboard?.graphic_structure,
        narrativeStrategy: wizardData.storyboard?.narrative_strategy || [],
        triggeredAt: new Date().toISOString(),
        lensVersion: {
          id: wizardData.lens?.lens_versions?.[0]?.id || '',
          versionNumber: wizardData.lens?.lens_versions?.[0]?.version_number || 1,
          jsonPayload: wizardData.lens?.lens_versions?.[0]?.json_payload,
          lensName: wizardData.lens?.name || ''
        }
      })

      if (webhookResult.success) {
        console.log('[Step6] Check Again: webhook retriggered successfully — starting polling')
      } else {
        console.error('[Step6] Check Again: webhook retrigger failed:', webhookResult.error)
      }
    }

    imagePolling.startPolling()
  }

  const handleVersionSwitch = (versionNumber: number) => {
    const version = allVersions.find(v => v.version_number === versionNumber)
    if (version) {
      if (version.infographic_image) {
        setContent({ infographic_image: version.infographic_image })
      } else if (version.carousel_structure || version.carousel_copy) {
        setContent({
          carousel_structure: version.carousel_structure,
          carousel_copy: version.carousel_copy
        })
        if (version.generated_image_urls && Array.isArray(version.generated_image_urls) && version.generated_image_urls.length > 0) {
          imagePolling.setGeneratedImageUrls(version.generated_image_urls)
          imagePolling.setImagePollingState('ready')
        } else {
          imagePolling.setGeneratedImageUrls(null)
          imagePolling.setImagePollingState('idle')
        }
      } else {
        setContent(version.content)
      }
      if (version.audio_file) {
        audioGen.setAudioFile(version.audio_file)
      } else {
        audioGen.setAudioFile(null)
      }
      // Sync hero image state for version
      if (version.hero_image) {
        heroImagePolling.setHeroImage(version.hero_image as HeroImageMetadata)
      } else {
        heroImagePolling.setHeroImage(null)
      }
      setCurrentVersion(versionNumber)
    }
  }

  const handleMakeCurrentVersion = async (versionNumber: number) => {
    try {
      const supabase = createClient()

      await supabase
        .from('content_outputs')
        .update({ is_current: false })
        .eq('run_id', wizardData.runId)

      const { error } = await supabase
        .from('content_outputs')
        .update({ is_current: true })
        .eq('run_id', wizardData.runId)
        .eq('version_number', versionNumber)

      if (error) throw error

      await fetchAllVersions()
      handleVersionSwitch(versionNumber)
    } catch (error) {
      console.error('Error updating current version:', error)
      alert('Failed to update current version. Please try again.')
    }
  }

  return (
    <div className="p-6">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground mb-2 font-['Saira_Semi_Condensed',sans-serif]">
          Generated Content
        </h3>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Your content is auto-saved. Download or refine it below.
        </p>
      </div>

      {/* Insufficient Credits Banner */}
      {insufficientCredits && (
        <div className="bg-primary/5 border border-primary/20 rounded-xl p-6 mb-6">
          <div className="flex items-start gap-3">
            <svg className="w-6 h-6 text-primary flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold text-foreground mb-1">Out of Credits</p>
              <p className="text-sm text-muted-foreground">
                You&apos;ve used all your credits. Each content generation or refinement uses 1 credit.
                Contact <a href="mailto:support@publisherlens.com" className="text-primary hover:text-primary/80 font-semibold underline">support</a> to get more credits.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Error State */}
      {error && !insufficientCredits && (
        <div className="bg-destructive/5 border border-destructive/20 rounded-xl p-5 mb-6">
          <div className="flex items-start gap-3">
            <svg className="w-5 h-5 text-destructive flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold text-destructive mb-1 text-sm">Generation Failed</p>
              <p className="text-xs text-destructive/80">{error}</p>
              <Button variant="outline" size="sm" onClick={handleRegenerate} className="mt-3">
                Try Again
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Generating State — compact left panel status */}
      {isGenerating && (
        <>
          {/* Desktop: compact status */}
          <div className="hidden md:flex items-center gap-3 py-8">
            <Spinner className="h-8 w-8 text-primary" />
            <div>
              <p className="font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
                {generatingStatus || (isInfographicFormat ? 'Generating Infographic...' : 'Generating Content...')}
              </p>
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">This may take 30-60 seconds</p>
            </div>
          </div>
          {/* Mobile: full generating spinner */}
          <div className="md:hidden flex flex-col items-center justify-center py-20">
            <Spinner className="h-16 w-16 text-primary mb-6" />
            <p className="text-xl font-bold text-foreground mb-3 font-['Saira_Semi_Condensed',sans-serif]">
              {isInfographicFormat ? 'Generating Your Infographic...' : 'Generating Your Content...'}
            </p>
            <p className="text-muted-foreground text-center max-w-md font-['Montserrat',sans-serif]">
              {isInfographicFormat
                ? 'AI is creating your infographic image based on the approved storyboard. This may take 30-90 seconds.'
                : 'AI is crafting your content using your House Lens, selected angle, and narrative style. This may take 30-60 seconds.'}
            </p>
          </div>
        </>
      )}

      {/* Content Display */}
      {!isGenerating && content && !error && (
        <>
          {/* Mobile-only: content output inline */}
          <div className="md:hidden mb-6">
            <ContentOutputView
              content={content}
              formatSpecName={wizardData.format?.spec_name || ''}
              isCarouselFormat={isCarouselFormat}
              isInfographicFormat={isInfographicFormat}
              isAudioFormat={isAudioFormat}
              imagePollingState={imagePolling.imagePollingState}
              generatedImageUrls={imagePolling.generatedImageUrls}
              expectedSlideCount={expectedSlideCount}
              onCheckAgain={handleCheckAgain}
              audioFile={audioGen.audioFile}
              currentVersion={currentVersion}
              runId={wizardData.runId}
              isVideoFormat={isVideoFormat}
              videoPollingState={videoPolling.videoPollingState}
              videoUrl={videoPolling.videoUrl}
              videoProgress={videoPolling.videoProgress}
              videoStage={videoPolling.videoStage}
              videoPollingElapsed={videoPolling.videoPollingElapsed}
              onVideoRetry={handleRegenerate}
              isEditable={isCarouselFormat && imagePolling.imagePollingState === 'ready'}
              templateLimitsLookup={templateLimitsLookup}
              onSlideUpdated={handleSlideUpdated}
            />
          </div>

          {/* Metadata Bar — skip for carousel, structured text, and audio formats */}
          {!isCarouselFormat && !isAudioFormat && !isStructuredTextContent(content) && content.metadata && (
            <div className="bg-primary/5 rounded-xl p-4 border border-primary/20 mb-6">
              <div className="flex items-center gap-4 text-sm">
                {content.metadata.word_count && (
                  <div className="flex items-center gap-1.5">
                    <svg className="w-4 h-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    <span className="font-semibold text-foreground text-xs">{content.metadata.word_count} words</span>
                  </div>
                )}
                {content.metadata.reading_time && (
                  <div className="flex items-center gap-1.5">
                    <svg className="w-4 h-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span className="font-semibold text-foreground text-xs">{content.metadata.reading_time} read</span>
                  </div>
                )}
                {content.metadata.format && (
                  <div className="flex items-center gap-1.5">
                    <svg className="w-4 h-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                    </svg>
                    <span className="font-semibold text-foreground text-xs">{content.metadata.format}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Infographic Aspect Ratio Selector */}
          {isInfographicFormat && (
            <div className="mb-6">
              <h4 className="text-sm font-bold text-foreground mb-3 font-['Saira_Semi_Condensed',sans-serif]">
                Aspect Ratio
              </h4>
              <div className="grid grid-cols-5 gap-1.5">
                {[
                  { label: '9:16', description: 'Story' },
                  { label: '1:1', description: 'Square' },
                  { label: '3:4', description: 'Portrait' },
                  { label: '4:3', description: 'Landscape' },
                  { label: '16:9', description: 'Wide' },
                ].map((ratio) => (
                  <button
                    key={ratio.label}
                    onClick={() => setSelectedAspectRatio(ratio.label)}
                    className={`flex flex-col items-center gap-0.5 px-2 py-2 rounded-lg border text-xs transition-colors ${
                      selectedAspectRatio === ratio.label
                        ? 'border-primary bg-primary/10 text-primary font-semibold'
                        : 'border-border bg-background text-muted-foreground hover:bg-muted/50'
                    }`}
                  >
                    <span className="font-semibold">{ratio.label}</span>
                    <span className="text-[10px] opacity-70">{ratio.description}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Refinement Presets */}
          {isInfographicFormat ? (
            <div className="mb-6">
              <h4 className="text-sm font-bold text-foreground mb-3 font-['Saira_Semi_Condensed',sans-serif]">
                Refine Infographic
                {isRefining && <span className="ml-2 text-primary">(Regenerating...)</span>}
              </h4>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                {[
                  { label: 'Bolder Colors', instruction: 'Use more vibrant, bold colors with higher contrast' },
                  { label: 'Simpler Layout', instruction: 'Simplify the layout with fewer visual elements and more whitespace' },
                  { label: 'More Detail', instruction: 'Add more data points, icons, and visual detail to the infographic' },
                ].map((preset) => {
                  const isThisRefining = refiningPreset === preset.label
                  return (
                    <Button
                      key={preset.label}
                      variant="outline"
                      size="sm"
                      onClick={() => handleRefine(preset)}
                      disabled={isRefining}
                      className="justify-start text-xs"
                    >
                      {isThisRefining ? (
                        <Spinner className="w-3.5 h-3.5" />
                      ) : (
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                      )}
                      {preset.label}
                    </Button>
                  )
                })}
              </div>
              <p className="text-xs text-muted-foreground mt-2 font-['Montserrat',sans-serif]">
                Each refinement regenerates the infographic as a new version.
              </p>
            </div>
          ) : isCarouselFormat ? (
            <div className="mb-6">
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                To regenerate carousel content with different templates or copy, use the Regenerate button below.
              </p>
            </div>
          ) : (() => {
            const presets = getRefinementPresets(wizardData.format?.format)
            if (presets.length === 0) return null
            return (
              <div className="mb-6">
                <h4 className="text-sm font-bold text-foreground mb-3 font-['Saira_Semi_Condensed',sans-serif]">
                  Quick Refinements
                  {isRefining && <span className="ml-2 text-primary">(Refining...)</span>}
                </h4>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                  {presets.map((preset) => {
                    const isThisRefining = refiningPreset === preset.label
                    return (
                      <Button
                        key={preset.label}
                        variant="outline"
                        size="sm"
                        onClick={() => handleRefine(preset)}
                        disabled={isRefining}
                        className="justify-start text-xs"
                      >
                        {isThisRefining ? (
                          <Spinner className="w-3.5 h-3.5" />
                        ) : (
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                          </svg>
                        )}
                        {preset.label}
                      </Button>
                    )
                  })}
                </div>
                <p className="text-xs text-muted-foreground mt-2 font-['Montserrat',sans-serif]">
                  Each refinement creates a new version you can compare.
                </p>
              </div>
            )
          })()}

          {/* Audio Generation — voice selector + Generate TTS */}
          {isAudioFormat && content && (isAudioScriptOutput(content) || isPodcastScriptOutput(content)) && (() => {
            const isPodcast = isPodcastScriptOutput(content)
            const totalTurns = isPodcast
              ? content.script.segments.reduce((acc: number, seg: any) => acc + (seg.dialogue?.length || 0), 0)
              : content.script.segments.length

            return (
              <div className="mb-6 p-4 bg-muted/50 rounded-xl border">
                <h4 className="font-bold text-foreground mb-3 text-sm flex items-center gap-2 font-['Saira_Semi_Condensed',sans-serif]">
                  <svg className="w-4 h-4 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                  </svg>
                  Generate Audio
                  {isPodcast && (
                    <span className="text-xs bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full font-semibold">
                      2-person podcast
                    </span>
                  )}
                </h4>

                {/* Voice Picker(s) */}
                {!audioGen.audioFile && (
                  <div className="mb-3">
                    {/* Provider Toggle */}
                    <div className="flex gap-1 mb-3 p-0.5 bg-muted rounded-lg">
                      <button
                        onClick={() => { setSelectedProvider('dashscope'); setUseClonedVoice(false); setUseClonedGuestVoice(false) }}
                        className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-all ${
                          selectedProvider === 'dashscope'
                            ? 'bg-background text-foreground shadow-sm'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        DashScope
                      </button>
                      <button
                        onClick={() => { setSelectedProvider('elevenlabs'); setUseClonedVoice(false); setUseClonedGuestVoice(false) }}
                        className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-all ${
                          selectedProvider === 'elevenlabs'
                            ? 'bg-background text-foreground shadow-sm'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        ElevenLabs
                      </button>
                    </div>

                    {(() => {
                      const filteredVoices = stockVoices.filter(v => v.provider === selectedProvider)
                      const showClonedVoices = selectedProvider === 'dashscope'

                      return isPodcast ? (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-blue-700 mb-1.5">Host Voice</label>
                          <div className="space-y-1.5">
                            {showClonedVoices && clonedVoices.map((cv) => (
                              <div
                                key={`host-clone-${cv.id}`}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                  setUseClonedVoice(true)
                                  setSelectedClonedVoice(cv.id)
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    setUseClonedVoice(true)
                                    setSelectedClonedVoice(cv.id)
                                  }
                                }}
                                className={`w-full p-2 rounded-lg border text-left transition-all ${
                                  useClonedVoice && selectedClonedVoice === cv.id
                                    ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500'
                                    : 'border hover:border-foreground/20'
                                }`}
                              >
                                <div className="text-xs font-semibold text-foreground">{cv.name}</div>
                                <div className="text-[10px] text-muted-foreground">Cloned voice</div>
                              </div>
                            ))}
                            {filteredVoices.map((v) => (
                              <div
                                key={v.voice_id}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                  setUseClonedVoice(false)
                                  setSelectedVoice(v.voice_id)
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    setUseClonedVoice(false)
                                    setSelectedVoice(v.voice_id)
                                  }
                                }}
                                className={`w-full p-2 rounded-lg border text-left transition-all ${
                                  !useClonedVoice && selectedVoice === v.voice_id
                                    ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500'
                                    : 'border hover:border-foreground/20'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-foreground">{v.voice_label}</div>
                                    <div className="text-[10px] text-muted-foreground truncate">{v.description}</div>
                                  </div>
                                  {v.public_url && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        audioGen.playVoicePreview(v.public_url, v.voice_id)
                                      }}
                                      className="p-1 rounded-full hover:bg-muted transition-colors flex-shrink-0 ml-1"
                                      aria-label={`Preview ${v.voice_label} voice`}
                                    >
                                      {audioGen.previewingVoice === v.voice_id ? (
                                        <Pause className="w-3 h-3 text-primary" />
                                      ) : (
                                        <Play className="w-3 h-3 text-muted-foreground" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-emerald-700 mb-1.5">Guest Voice</label>
                          <div className="space-y-1.5">
                            {showClonedVoices && clonedVoices.map((cv) => (
                              <div
                                key={`guest-clone-${cv.id}`}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                  setUseClonedGuestVoice(true)
                                  setSelectedGuestClonedVoice(cv.id)
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    setUseClonedGuestVoice(true)
                                    setSelectedGuestClonedVoice(cv.id)
                                  }
                                }}
                                className={`w-full p-2 rounded-lg border text-left transition-all ${
                                  useClonedGuestVoice && selectedGuestClonedVoice === cv.id
                                    ? 'border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500'
                                    : 'border hover:border-foreground/20'
                                }`}
                              >
                                <div className="text-xs font-semibold text-foreground">{cv.name}</div>
                                <div className="text-[10px] text-muted-foreground">Cloned voice</div>
                              </div>
                            ))}
                            {filteredVoices.map((v) => (
                              <div
                                key={v.voice_id}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                  setUseClonedGuestVoice(false)
                                  setSelectedGuestVoice(v.voice_id)
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    setUseClonedGuestVoice(false)
                                    setSelectedGuestVoice(v.voice_id)
                                  }
                                }}
                                className={`w-full p-2 rounded-lg border text-left transition-all ${
                                  !useClonedGuestVoice && selectedGuestVoice === v.voice_id
                                    ? 'border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500'
                                    : 'border hover:border-foreground/20'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-foreground">{v.voice_label}</div>
                                    <div className="text-[10px] text-muted-foreground truncate">{v.description}</div>
                                  </div>
                                  {v.public_url && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        audioGen.playVoicePreview(v.public_url, v.voice_id)
                                      }}
                                      className="p-1 rounded-full hover:bg-muted transition-colors flex-shrink-0 ml-1"
                                      aria-label={`Preview ${v.voice_label} voice`}
                                    >
                                      {audioGen.previewingVoice === v.voice_id ? (
                                        <Pause className="w-3 h-3 text-primary" />
                                      ) : (
                                        <Play className="w-3 h-3 text-muted-foreground" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Cloned Voices Section (DashScope only) */}
                        {showClonedVoices && clonedVoices.length > 0 && (
                          <>
                            <label className="block text-xs font-semibold text-foreground mb-1.5">Your Voices</label>
                            <div className="grid grid-cols-3 gap-1.5 mb-3">
                              {clonedVoices.map((cv) => (
                                <div
                                  key={cv.id}
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => {
                                    setUseClonedVoice(true)
                                    setSelectedClonedVoice(cv.id)
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault()
                                      setUseClonedVoice(true)
                                      setSelectedClonedVoice(cv.id)
                                    }
                                  }}
                                  className={`p-2 rounded-lg border text-left transition-all ${
                                    useClonedVoice && selectedClonedVoice === cv.id
                                      ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                      : 'border hover:border-foreground/20'
                                  }`}
                                >
                                  <div className="text-xs font-semibold text-foreground">{cv.name}</div>
                                  <div className="text-[10px] text-muted-foreground">Cloned voice</div>
                                </div>
                              ))}
                            </div>
                          </>
                        )}

                        <label className="block text-xs font-semibold text-foreground mb-1.5">
                          {showClonedVoices && clonedVoices.length > 0 ? 'Stock Voices' : 'Select Voice'}
                        </label>
                        <div className="grid grid-cols-3 gap-1.5">
                          {filteredVoices.map((v) => (
                            <div
                              key={v.voice_id}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                setUseClonedVoice(false)
                                setSelectedVoice(v.voice_id)
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  setUseClonedVoice(false)
                                  setSelectedVoice(v.voice_id)
                                }
                              }}
                              className={`p-2 rounded-lg border text-left transition-all ${
                                !useClonedVoice && selectedVoice === v.voice_id
                                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                  : 'border hover:border-foreground/20'
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-foreground">{v.voice_label}</div>
                                  <div className="text-[10px] text-muted-foreground truncate">{v.description}</div>
                                </div>
                                {v.public_url && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      audioGen.playVoicePreview(v.public_url, v.voice_id)
                                    }}
                                    className="p-1 rounded-full hover:bg-muted transition-colors flex-shrink-0 ml-1"
                                    aria-label={`Preview ${v.voice_label} voice`}
                                  >
                                    {audioGen.previewingVoice === v.voice_id ? (
                                      <Pause className="w-3 h-3 text-primary" />
                                    ) : (
                                      <Play className="w-3 h-3 text-muted-foreground" />
                                    )}
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )
                    })()}
                  </div>
                )}

                {/* Audio error */}
                {audioGen.audioError && (
                  <div className="mb-3 px-3 py-2 bg-destructive/5 border border-destructive/20 rounded-lg text-xs text-destructive">
                    {audioGen.audioError}
                  </div>
                )}

                {/* Generate button */}
                {!audioGen.audioFile && (
                  <Button
                    variant="default"
                    size="default"
                    onClick={audioGen.handleGenerateAudio}
                    disabled={audioGen.isGeneratingAudio}
                    className="w-full"
                  >
                    {audioGen.isGeneratingAudio ? (
                      <>
                        <Spinner className="w-4 h-4" />
                        {audioGen.audioProgress || `Synthesising ${totalTurns} ${isPodcast ? 'dialogue turns' : 'segments'}...`}
                      </>
                    ) : (
                      <>
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                        </svg>
                        Generate Audio
                      </>
                    )}
                  </Button>
                )}

                {/* Re-generate link (when audio already generated) */}
                {audioGen.audioFile && (
                  <button
                    onClick={() => { audioGen.setAudioFile(null); audioGen.setAudioError(null) }}
                    className="text-xs text-primary hover:text-primary/80 font-semibold"
                  >
                    Re-generate with different voice{isPodcast ? 's' : ''}
                  </button>
                )}
              </div>
            )
          })()}

          {/* Version Controls */}
          {allVersions.length > 1 && (
            <div className="mb-6 p-4 bg-muted/50 rounded-xl border">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
                  Version {currentVersion} of {allVersions.length}
                </h4>
                <button
                  onClick={() => setShowVersionComparison(!showVersionComparison)}
                  className="text-xs text-primary hover:text-primary/80 font-semibold"
                >
                  {showVersionComparison ? 'Hide' : 'Compare'} Versions
                </button>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleVersionSwitch(currentVersion - 1)}
                  disabled={currentVersion === 1}
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                  Prev
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleVersionSwitch(currentVersion + 1)}
                  disabled={currentVersion === allVersions.length}
                >
                  Next
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </Button>
                {!allVersions.find(v => v.version_number === currentVersion)?.is_current && (
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => handleMakeCurrentVersion(currentVersion)}
                    className="ml-auto"
                  >
                    Make Current
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Version Comparison */}
          {showVersionComparison && allVersions.length > 1 && (
            <div className="mb-6 p-4 bg-background rounded-xl border">
              <h4 className="text-sm font-bold text-foreground mb-3 font-['Saira_Semi_Condensed',sans-serif]">Version Comparison</h4>
              <div className="grid grid-cols-1 gap-3">
                {allVersions.map((version) => (
                  <div
                    key={version.version_number}
                    className={`p-3 rounded-lg border-2 transition-all cursor-pointer ${
                      version.version_number === currentVersion
                        ? 'bg-primary/5 border-primary'
                        : 'bg-muted/50 border hover:border-primary/50'
                    }`}
                    onClick={() => handleVersionSwitch(version.version_number)}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-foreground text-sm">
                        Version {version.version_number}
                      </span>
                      {version.is_current && (
                        <span className="px-2 py-0.5 bg-primary text-white rounded text-xs font-semibold">
                          Current
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground mb-2">
                      {new Date(version.created_at).toLocaleString()}
                    </div>
                    <div className="text-xs text-foreground line-clamp-2">
                      {version.infographic_image ? (
                        <img
                          src={version.infographic_image.image_url}
                          alt={`Infographic V${version.version_number}`}
                          className="w-full max-w-[80px] h-auto rounded border"
                        />
                      ) : (
                        <>
                          {version.carousel_copy?.story_summary ||
                           version.content?.body?.substring(0, 120) ||
                           (version.carousel_structure ? `Carousel with ${version.carousel_structure.total_slides} slides` : 'No preview available')}
                          {!version.carousel_copy?.story_summary && version.content?.body && '...'}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Regenerate Button */}
          <div className="mb-6 text-center">
            <Button variant="ghost" size="sm" onClick={handleRegenerate} disabled={insufficientCredits}>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Regenerate Content
            </Button>
          </div>

          {/* Action Buttons */}
          <div className="space-y-2">
            <Button
              variant="default"
              size="default"
              onClick={handleDownload}
              disabled={isDownloading}
              className="w-full"
            >
              {isDownloading ? (
                <>
                  <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  Downloading...
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  Download
                </>
              )}
            </Button>

            {/* Post to YouTube — visible only for video format when video is ready */}
            {isVideoFormat && videoPolling.videoPollingState === 'ready' && videoPolling.videoUrl && (() => {
              const currentOutput = allVersions.find(v => v.is_current)
              const isPosted = currentOutput?.youtube_upload_status === 'completed'

              return (
                <Button
                  variant="outline"
                  size="default"
                  onClick={() => setShowYouTubeModal(true)}
                  disabled={!youtubeConnection.isConnected || isPosted}
                  className="w-full"
                  title={
                    isPosted
                      ? 'Already posted to YouTube'
                      : !youtubeConnection.isConnected
                        ? 'Connect YouTube in Settings > Integrations'
                        : 'Post this video to YouTube'
                  }
                >
                  <Youtube className="w-4 h-4" />
                  {isPosted ? 'Posted to YouTube' : 'Post to YouTube'}
                </Button>
              )
            })()}

            {/* Post to TikTok — visible only for video format when video is ready */}
            {isVideoFormat && videoPolling.videoPollingState === 'ready' && videoPolling.videoUrl && (() => {
              const currentOutput = allVersions.find(v => v.is_current)
              const isPosted = currentOutput?.tiktok_upload_status === 'completed'

              return (
                <Button
                  variant="outline"
                  size="default"
                  onClick={() => setShowTikTokModal(true)}
                  disabled={!tiktokConnection.isConnected || isPosted}
                  className="w-full"
                  title={
                    isPosted
                      ? 'Already posted to TikTok'
                      : !tiktokConnection.isConnected
                        ? 'Connect TikTok in Settings > Integrations'
                        : 'Post this video to TikTok'
                  }
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.88-2.88 2.89 2.89 0 012.88-2.88c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.3a6.34 6.34 0 0010.86 4.46 6.3 6.3 0 001.86-4.49V8.74a8.18 8.18 0 004.72 1.5V6.79a4.84 4.84 0 01-1-.1z" />
                  </svg>
                  {isPosted ? 'Posted to TikTok' : 'Post to TikTok'}
                </Button>
              )
            })()}

            {/* Post to Facebook — visible only for video format when video is ready */}
            {isVideoFormat && videoPolling.videoPollingState === 'ready' && videoPolling.videoUrl && (() => {
              const currentOutput = allVersions.find(v => v.is_current)
              const isPosted = currentOutput?.facebook_upload_status === 'completed'

              return (
                <Button
                  variant="outline"
                  size="default"
                  onClick={() => setShowFacebookModal(true)}
                  disabled={!facebookConnection.isConnected || isPosted}
                  className="w-full"
                  title={
                    isPosted
                      ? 'Already posted to Facebook'
                      : !facebookConnection.isConnected
                        ? 'Connect Facebook in Settings > Integrations'
                        : 'Post this video to Facebook'
                  }
                >
                  <Facebook className="w-4 h-4" />
                  {isPosted ? 'Posted to Facebook' : 'Post to Facebook'}
                </Button>
              )
            })()}

            <Button
              variant="outline"
              size="default"
              onClick={handleDone}
              className="w-full"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              Done
            </Button>
          </div>

          {/* YouTube Post Modal */}
          {isVideoFormat && (() => {
            const currentOutput = allVersions.find(v => v.is_current)
            return (
              <YouTubePostModal
                open={showYouTubeModal}
                onOpenChange={setShowYouTubeModal}
                wizardData={wizardData}
                videoUrl={videoPolling.videoUrl || ''}
                contentOutputId={currentOutput?.id || (content as Record<string, any>)?.content_output_id || ''}
                onPosted={() => fetchAllVersions()}
              />
            )
          })()}

          {/* TikTok Post Modal */}
          {isVideoFormat && (() => {
            const currentOutput = allVersions.find(v => v.is_current)
            return (
              <TikTokPostModal
                open={showTikTokModal}
                onOpenChange={setShowTikTokModal}
                wizardData={wizardData}
                videoUrl={videoPolling.videoUrl || ''}
                contentOutputId={currentOutput?.id || (content as Record<string, any>)?.content_output_id || ''}
                onPosted={() => fetchAllVersions()}
              />
            )
          })()}

          {/* Facebook Post Modal */}
          {isVideoFormat && (() => {
            const currentOutput = allVersions.find(v => v.is_current)
            return (
              <FacebookPostModal
                open={showFacebookModal}
                onOpenChange={setShowFacebookModal}
                wizardData={wizardData}
                videoUrl={videoPolling.videoUrl || ''}
                contentOutputId={currentOutput?.id || (content as Record<string, any>)?.content_output_id || ''}
                onPosted={() => fetchAllVersions()}
              />
            )
          })()}
        </>
      )}
    </div>
  )
}
