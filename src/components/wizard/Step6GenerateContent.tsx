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
import { QWEN_TTS_VOICES, type QwenTTSVoice, type VoiceConfig } from '@/lib/ai/dashscope-tts'
import { downloadFile, downloadText, downloadAsZip } from '@/lib/downloads'
import type { AudioFileMetadata, ClonedVoice } from '@/types/database'
import { ContentOutputView } from './right-panels/ContentOutputView'
import { Play, Pause } from 'lucide-react'
import type { WizardData } from '@/types/wizard'

interface Step6Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  onRightPanelUpdate: (content: React.ReactNode, key: string) => void
}

const CAROUSEL_FORMATS = ['Carousel 5', 'Carousel 7', 'Carousel 10', 'Quote Card', 'Single-page carousel']

const REFINEMENT_PRESETS = [
  { label: 'Shorter', instruction: 'Make the content more concise and punchy' },
  { label: 'Longer', instruction: 'Add more depth and detail to the content' },
  { label: 'More Casual', instruction: 'Make the tone more conversational and relaxed' },
  { label: 'More Formal', instruction: 'Increase formality and professionalism' },
  { label: 'Add Data', instruction: 'Include more statistics and evidence' },
  { label: 'More Story', instruction: 'Add more narrative elements and examples' },
]

const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 180000
const VIDEO_POLL_INTERVAL_MS = 8000
const VIDEO_POLL_TIMEOUT_MS = 1800000 // 30 minutes — video generation takes 15-25 min

export function Step6GenerateContent({
  wizardData,
  updateWizardData,
  onRightPanelUpdate
}: Step6Props) {
  const router = useRouter()
  const [isGenerating, setIsGenerating] = useState(false)
  const [content, setContent] = useState<any | null>(wizardData.content)
  const [isRefining, setIsRefining] = useState(false)
  const [isDownloading, setIsDownloading] = useState(false)
  const [refiningPreset, setRefiningPreset] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [insufficientCredits, setInsufficientCredits] = useState(false)
  const [currentVersion, setCurrentVersion] = useState(1)
  const [allVersions, setAllVersions] = useState<any[]>([])
  const [showVersionComparison, setShowVersionComparison] = useState(false)

  // Image polling state
  const [imagePollingState, setImagePollingState] = useState<'idle' | 'polling' | 'ready' | 'timeout'>('idle')
  const [generatedImageUrls, setGeneratedImageUrls] = useState<string[] | null>(null)
  const [pollingElapsed, setPollingElapsed] = useState(0)
  const pollingRef = useRef<NodeJS.Timeout | null>(null)
  const elapsedRef = useRef<NodeJS.Timeout | null>(null)

  // Audio TTS state
  const isAudioFormat = (wizardData.format?.format || '').toLowerCase() === 'audio'
  const [selectedVoice, setSelectedVoice] = useState<QwenTTSVoice>('Neil')
  const [selectedGuestVoice, setSelectedGuestVoice] = useState<QwenTTSVoice>('Elias')
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false)
  const [audioFile, setAudioFile] = useState<AudioFileMetadata | null>(null)
  const [audioProgress, setAudioProgress] = useState<string | null>(null)
  const [audioError, setAudioError] = useState<string | null>(null)

  // Cloned voices state
  const [clonedVoices, setClonedVoices] = useState<ClonedVoice[]>([])
  const [selectedClonedVoice, setSelectedClonedVoice] = useState<string | null>(null) // cloned voice id
  const [selectedGuestClonedVoice, setSelectedGuestClonedVoice] = useState<string | null>(null)
  const [useClonedVoice, setUseClonedVoice] = useState(false) // host uses cloned voice
  const [useClonedGuestVoice, setUseClonedGuestVoice] = useState(false) // guest uses cloned voice

  // Voice preview playback state
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null)
  const previewAudioRef = useRef<HTMLAudioElement | null>(null)

  const playVoicePreview = useCallback((previewUrl: string, voiceId: string) => {
    if (!previewUrl) return

    // Stop current audio
    if (previewAudioRef.current) {
      previewAudioRef.current.pause()
      previewAudioRef.current = null
    }

    // Toggle off if same voice
    if (previewingVoice === voiceId) {
      setPreviewingVoice(null)
      return
    }

    const audio = new Audio(previewUrl)
    previewAudioRef.current = audio
    setPreviewingVoice(voiceId)

    audio.onended = () => {
      setPreviewingVoice(null)
      previewAudioRef.current = null
    }
    audio.onerror = () => {
      setPreviewingVoice(null)
      previewAudioRef.current = null
    }

    audio.play().catch(() => {
      setPreviewingVoice(null)
      previewAudioRef.current = null
    })
  }, [previewingVoice])

  // Video polling state
  const isVideoFormat = (wizardData.format?.format || '').toLowerCase() === 'video'
  const [videoPollingState, setVideoPollingState] = useState<'idle' | 'polling' | 'ready' | 'failed'>('idle')
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [videoProgress, setVideoProgress] = useState(0)
  const [videoStage, setVideoStage] = useState('')
  const videoPollingRef = useRef<NodeJS.Timeout | null>(null)
  const videoElapsedRef = useRef<NodeJS.Timeout | null>(null)
  const [videoPollingElapsed, setVideoPollingElapsed] = useState(0)

  const isCarouselFormat = CAROUSEL_FORMATS.includes(wizardData.format?.spec_name || '')
  const isInfographicFormat = wizardData.format?.spec_name === 'Infographic'
  const isGraphicsFormat = isCarouselFormat || isInfographicFormat
  const expectedSlideCount = content?.carousel_structure?.total_slides
    || content?.carousel_copy?.slides?.length
    || 0

  // AbortController for silent storyboard generation (abortable on unmount)
  const storyboardAbortRef = useRef<AbortController | null>(null)
  // AbortController for content generation (abortable on regenerate/unmount)
  const generationAbortRef = useRef<AbortController | null>(null)

  const [generatingStatus, setGeneratingStatus] = useState<string | null>(null)

  // Abort all in-flight operations on unmount
  useEffect(() => {
    return () => {
      storyboardAbortRef.current?.abort()
      generationAbortRef.current?.abort()
      if (previewAudioRef.current) {
        previewAudioRef.current.pause()
        previewAudioRef.current = null
      }
    }
  }, [])

  // Abort all operations when runId is cleared (back-navigation)
  useEffect(() => {
    if (!wizardData.runId) {
      storyboardAbortRef.current?.abort()
      generationAbortRef.current?.abort()
      setImagePollingState('idle')
      setVideoPollingState('idle')
      setIsGenerating(false)
    }
  }, [wizardData.runId])

  // Fetch cloned voices for audio format + auto-select brand kit voice
  useEffect(() => {
    if (!isAudioFormat) return

    const fetchClonedVoices = async () => {
      try {
        const res = await fetch('/api/voices')
        const data = await res.json()
        // Handle both { success, voices } wrapper and raw array responses
        const voicesArr = Array.isArray(data) ? data : (data.voices || [])
        if (Array.isArray(voicesArr)) {
          const readyVoices = voicesArr.filter((v: ClonedVoice) => v.status === 'ready')
          console.log('[Step6] Cloned voices fetched:', readyVoices.length, 'ready of', voicesArr.length, 'total')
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
        console.error('[Step6] Failed to fetch cloned voices:', err)
      }
    }

    fetchClonedVoices()
  }, [isAudioFormat])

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
    if (!isGenerating && content && !error) {
      onRightPanelUpdate(
        <ContentOutputView
          content={content}
          formatSpecName={wizardData.format?.spec_name || ''}
          isCarouselFormat={isCarouselFormat}
          isInfographicFormat={isInfographicFormat}
          isAudioFormat={isAudioFormat}
          imagePollingState={imagePollingState}
          generatedImageUrls={generatedImageUrls}
          expectedSlideCount={expectedSlideCount}
          onCheckAgain={handleCheckAgain}
          audioFile={audioFile}
          currentVersion={currentVersion}
          runId={wizardData.runId}
        />,
        `step6-v${currentVersion}`
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGenerating, content, error, currentVersion, imagePollingState, generatedImageUrls, audioFile, onRightPanelUpdate])

  useEffect(() => {
    if (!content && !isGenerating && wizardData.runId) {
      generateContent()
    }
  }, [])

  // Ref to track current runId for polling (avoids stale closures)
  const activeRunIdRef = useRef(wizardData.runId)
  useEffect(() => { activeRunIdRef.current = wizardData.runId }, [wizardData.runId])

  // Ref to track expectedSlideCount for polling completeness check
  const expectedSlideCountRef = useRef(expectedSlideCount)
  useEffect(() => { expectedSlideCountRef.current = expectedSlideCount }, [expectedSlideCount])

  // Polling loop for carousel images
  useEffect(() => {
    if (imagePollingState !== 'polling') return

    const pollForImages = async () => {
      const currentRunId = activeRunIdRef.current
      if (!currentRunId) return // run was cleared, bail out
      try {
        const supabase = createClient()
        const { data, error } = await supabase
          .from('content_outputs')
          .select('generated_image_urls')
          .eq('run_id', currentRunId)
          .eq('is_current', true)
          .limit(1)
          .maybeSingle()

        if (error) {
          console.error('[Step6] Poll error:', error.message)
          return
        }

        if (data?.generated_image_urls && Array.isArray(data.generated_image_urls) && data.generated_image_urls.length > 0) {
          const urls = data.generated_image_urls
          const expected = expectedSlideCountRef.current
          console.log('[Step6] Images arrived:', urls.length, 'of', expected)
          setGeneratedImageUrls(urls)

          if (urls.length >= expected && expected > 0) {
            setImagePollingState('ready')
          }
        }
      } catch (err) {
        console.error('[Step6] Poll exception:', err)
      }
    }

    pollForImages()
    pollingRef.current = setInterval(pollForImages, POLL_INTERVAL_MS)

    elapsedRef.current = setInterval(() => {
      setPollingElapsed(prev => {
        const next = prev + 1000
        if (next >= POLL_TIMEOUT_MS) {
          setImagePollingState('timeout')
        }
        return next
      })
    }, 1000)

    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current)
      if (elapsedRef.current) clearInterval(elapsedRef.current)
    }
  }, [imagePollingState, wizardData.runId])

  // Cleanup polling when state changes away from 'polling'
  useEffect(() => {
    if (imagePollingState !== 'polling') {
      if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null }
      if (elapsedRef.current) { clearInterval(elapsedRef.current); elapsedRef.current = null }
    }
  }, [imagePollingState])

  // Video polling loop
  useEffect(() => {
    if (videoPollingState !== 'polling') return

    const pollForVideo = async () => {
      const currentRunId = activeRunIdRef.current
      if (!currentRunId) return // run was cleared, bail out
      try {
        const supabase = createClient()
        const { data, error } = await supabase
          .from('content_outputs')
          .select('video_status, video_url, video_progress, video_stage')
          .eq('run_id', currentRunId)
          .eq('is_current', true)
          .limit(1)
          .maybeSingle()

        if (error) {
          console.error('[Step6] Video poll error:', error.message)
          return
        }

        if (data) {
          setVideoProgress(data.video_progress || 0)
          setVideoStage(data.video_stage || '')

          if (data.video_status === 'completed' && data.video_url) {
            setVideoUrl(data.video_url)
            setVideoPollingState('ready')
          } else if (data.video_status === 'failed') {
            setVideoPollingState('failed')
          }
        }
      } catch (err) {
        console.error('[Step6] Video poll exception:', err)
      }
    }

    pollForVideo()
    videoPollingRef.current = setInterval(pollForVideo, VIDEO_POLL_INTERVAL_MS)

    videoElapsedRef.current = setInterval(() => {
      setVideoPollingElapsed(prev => {
        const next = prev + 1000
        if (next >= VIDEO_POLL_TIMEOUT_MS) {
          setVideoPollingState('failed')
        }
        return next
      })
    }, 1000)

    return () => {
      if (videoPollingRef.current) clearInterval(videoPollingRef.current)
      if (videoElapsedRef.current) clearInterval(videoElapsedRef.current)
    }
  }, [videoPollingState, wizardData.runId])

  // Cleanup video polling
  useEffect(() => {
    if (videoPollingState !== 'polling') {
      if (videoPollingRef.current) { clearInterval(videoPollingRef.current); videoPollingRef.current = null }
      if (videoElapsedRef.current) { clearInterval(videoElapsedRef.current); videoElapsedRef.current = null }
    }
  }, [videoPollingState])

  const fetchAllVersions = async () => {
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
  }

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

      // Silent storyboard generation for graphics formats
      if (isGraphicsFormat && !wizardData.storyboard) {
        setGeneratingStatus('Preparing content structure...')
        const storyboardController = new AbortController()
        storyboardAbortRef.current = storyboardController
        // Also abort if the main generation is aborted
        abortController.signal.addEventListener('abort', () => storyboardController.abort())
        const storyboardRes = await fetch(`/api/runs/${runId}/storyboard`, {
          method: 'POST',
          signal: storyboardController.signal,
        })
        storyboardAbortRef.current = null
        if (abortController.signal.aborted) return
        if (!storyboardRes.ok) {
          throw new Error('Failed to prepare content structure. Please try again.')
        }
        const storyboardResult = await storyboardRes.json()
        if (storyboardResult.data) {
          updateWizardData({ storyboard: storyboardResult.data })
        }
        setGeneratingStatus(null)
      }

      const response = await fetch(`/api/runs/${runId}/content`, {
        method: 'POST',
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
        setVideoPollingElapsed(0)
        setVideoPollingState('polling')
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

      // Mark run as completed (single source of truth — consolidated from storyboard step)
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
            setGeneratedImageUrls(urls)
            setImagePollingState('ready')
            return
          } else if (urls.length > 0) {
            console.log('[Step6] Partial images in DB:', urls.length, 'of', expected, '— resuming polling (no webhook)')
            setGeneratedImageUrls(urls)
            setPollingElapsed(0)
            setImagePollingState('polling')
            return
          }
        }
      }

      // Trigger n8n webhook for image generation
      if (wizardData.storyboard?.graphic_structure && wizardData.format?.spec_name !== 'Infographic') {
        console.log('[Step6] Triggering n8n webhook for runId:', runId)
        const webhookResult = await triggerGraphicGenerationWebhook({
          runId: runId,
          newsId: wizardData.article?.news_id || '',
          newsTitle: wizardData.article?.title || '',
          formatSpecName: wizardData.format?.spec_name || '',
          storyboard: wizardData.storyboard.graphic_structure,
          narrativeStrategy: wizardData.storyboard.narrative_strategy || [],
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
          setPollingElapsed(0)
          setImagePollingState('polling')
        } else if (webhookResult.error) {
          console.error('[Step6] Webhook error:', webhookResult.error)
        }
      }

      // Release spinner before Figma rendering (non-blocking)
      setIsGenerating(false)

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
    }
  }

  const handleRefine = async (preset: typeof REFINEMENT_PRESETS[0]) => {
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
          instruction: preset.instruction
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
      } else if (isCarouselFormat && generatedImageUrls && generatedImageUrls.length > 0) {
        await downloadAsZip(generatedImageUrls, `carousel-${runSlug}.zip`)
      } else if (audioFile?.file_url) {
        await downloadFile(audioFile.file_url, `audio-${runSlug}.wav`)
      } else if (videoUrl) {
        await downloadFile(videoUrl, `video-${runSlug}.mp4`)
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
    setGeneratedImageUrls(null)
    setImagePollingState('idle')
    setPollingElapsed(0)
    setVideoPollingState('idle')
    setVideoUrl(null)
    setVideoProgress(0)
    setVideoStage('')
    setVideoPollingElapsed(0)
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
        setGeneratedImageUrls(urls)

        if (expectedSlideCount > 0 && urls.length >= expectedSlideCount) {
          setImagePollingState('ready')
          return
        }
        setPollingElapsed(0)
        setImagePollingState('polling')
        return
      }
    } catch (err) {
      console.error('[Step6] Check Again error:', err)
    }

    // Zero images — retrigger webhook
    if (wizardData.storyboard?.graphic_structure && wizardData.format?.spec_name !== 'Infographic') {
      console.log('[Step6] Check Again: no images found, retriggering webhook for runId:', wizardData.runId)
      const webhookResult = await triggerGraphicGenerationWebhook({
        runId: wizardData.runId || '',
        newsId: wizardData.article?.news_id || '',
        newsTitle: wizardData.article?.title || '',
        formatSpecName: wizardData.format?.spec_name || '',
        storyboard: wizardData.storyboard.graphic_structure,
        narrativeStrategy: wizardData.storyboard.narrative_strategy || [],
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

    setPollingElapsed(0)
    setImagePollingState('polling')
  }

  const handleGenerateAudio = async () => {
    if (!wizardData.runId || !content) return

    // Stop any playing voice preview
    if (previewAudioRef.current) {
      previewAudioRef.current.pause()
      previewAudioRef.current = null
      setPreviewingVoice(null)
    }

    setIsGeneratingAudio(true)
    setAudioError(null)
    setAudioProgress('Starting synthesis...')

    try {
      const totalSegments = isAudioScriptOutput(content)
        ? content.script.segments.length
        : 0

      setAudioProgress(`Synthesising ${totalSegments} segments...`)

      const isPodcast = isPodcastScriptOutput(content)

      // Build voice config for host
      const hostConfig: VoiceConfig = useClonedVoice && selectedClonedVoice
        ? {
            type: 'clone',
            dashscopeVoiceId: clonedVoices.find(v => v.id === selectedClonedVoice)?.dashscope_voice_id || '',
          }
        : { type: 'stock', voiceId: selectedVoice }

      // Build voice config for guest (podcast only)
      const guestConfig: VoiceConfig | undefined = isPodcast
        ? useClonedGuestVoice && selectedGuestClonedVoice
          ? {
              type: 'clone',
              dashscopeVoiceId: clonedVoices.find(v => v.id === selectedGuestClonedVoice)?.dashscope_voice_id || '',
            }
          : { type: 'stock', voiceId: selectedGuestVoice }
        : undefined

      const response = await fetch(`/api/runs/${wizardData.runId}/audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voiceConfig: hostConfig,
          ...(guestConfig ? { guestVoiceConfig: guestConfig } : {}),
        }),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate audio')
      }

      const result = await response.json()

      if (!result.success || !result.audio_file) {
        throw new Error('No audio generated. Please try again.')
      }

      setAudioFile(result.audio_file)
      setAudioProgress(null)

      await fetchAllVersions()
      if (typeof result.version === 'number') {
        setCurrentVersion(result.version)
      }
    } catch (error: unknown) {
      console.error('Error generating audio:', error)
      setAudioError(error instanceof Error ? error.message : 'Failed to generate audio. Please try again.')
      setAudioProgress(null)
    } finally {
      setIsGeneratingAudio(false)
    }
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
          setGeneratedImageUrls(version.generated_image_urls)
          setImagePollingState('ready')
        } else {
          setGeneratedImageUrls(null)
          setImagePollingState('idle')
        }
      } else {
        setContent(version.content)
      }
      if (version.audio_file) {
        setAudioFile(version.audio_file)
      } else {
        setAudioFile(null)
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

      {/* Video Processing State */}
      {videoPollingState === 'polling' && (
        <div className="flex flex-col items-center justify-center py-20">
          <Spinner className="h-16 w-16 text-primary mb-6" />
          <p className="text-xl font-bold text-foreground mb-3">
            Generating Your Video...
          </p>
          <p className="text-muted-foreground text-center max-w-md mb-6">
            {videoStage || 'Processing scenes with AI...'}
          </p>
          <div className="w-full max-w-xs">
            <div className="h-2 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full bg-primary rounded-full transition-all duration-1000 ease-linear"
                style={{ width: `${videoProgress}%` }}
              />
            </div>
            <p className="text-xs text-muted-foreground text-center mt-2">
              {videoProgress}% — {Math.floor(videoPollingElapsed / 1000)}s elapsed
            </p>
          </div>
        </div>
      )}

      {/* Video Ready State */}
      {videoPollingState === 'ready' && videoUrl && (
        <div className="mb-6 space-y-4">
          <div className="bg-primary/5 rounded-xl p-4 border border-primary/20">
            <div className="flex items-center gap-2 mb-1">
              <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              <h4 className="font-bold text-foreground">Video Ready</h4>
            </div>
            <p className="text-sm text-muted-foreground">
              Your video has been generated successfully.
            </p>
          </div>
          <div className="flex justify-center">
            <video
              src={videoUrl}
              controls
              className="w-full max-w-sm rounded-xl border shadow-sm"
              style={{ aspectRatio: '9/16' }}
            />
          </div>
          <div className="flex justify-center gap-3">
            <Button
              variant="default"
              size="sm"
              onClick={() => downloadFile(videoUrl, `video-${wizardData.runId?.slice(0, 8) || 'output'}.mp4`)}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              Download
            </Button>
          </div>
        </div>
      )}

      {/* Video Failed State */}
      {videoPollingState === 'failed' && (
        <div className="bg-destructive/5 border border-destructive/20 rounded-xl p-6 mb-6">
          <div className="flex items-start gap-3">
            <svg className="w-6 h-6 text-destructive flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold text-destructive mb-1">Video Generation Failed</p>
              <p className="text-sm text-destructive/80">
                {videoStage || 'The video generation process encountered an error or timed out.'}
              </p>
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

      {/* Content Display */}
      {!isGenerating && content && !error && videoPollingState !== 'polling' && (
        <>
          {/* Mobile-only: content output inline */}
          <div className="md:hidden mb-6">
            <ContentOutputView
              content={content}
              formatSpecName={wizardData.format?.spec_name || ''}
              isCarouselFormat={isCarouselFormat}
              isInfographicFormat={isInfographicFormat}
              isAudioFormat={isAudioFormat}
              imagePollingState={imagePollingState}
              generatedImageUrls={generatedImageUrls}
              expectedSlideCount={expectedSlideCount}
              onCheckAgain={handleCheckAgain}
              audioFile={audioFile}
              currentVersion={currentVersion}
              runId={wizardData.runId}
            />
          </div>

          {/* Metadata Bar — skip for carousel formats and structured text content */}
          {!isCarouselFormat && !isStructuredTextContent(content) && content.metadata && (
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
          ) : (
            <div className="mb-6">
              <h4 className="text-sm font-bold text-foreground mb-3 font-['Saira_Semi_Condensed',sans-serif]">
                Quick Refinements
                {isRefining && <span className="ml-2 text-primary">(Refining...)</span>}
              </h4>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                {REFINEMENT_PRESETS.map((preset) => {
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
          )}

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
                {!audioFile && (
                  <div className="mb-3">
                    {isPodcast ? (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-blue-700 mb-1.5">Host Voice</label>
                          <div className="space-y-1.5">
                            {clonedVoices.map((cv) => (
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
                            {QWEN_TTS_VOICES.map((v) => (
                              <div
                                key={v.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                  setUseClonedVoice(false)
                                  setSelectedVoice(v.id)
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    setUseClonedVoice(false)
                                    setSelectedVoice(v.id)
                                  }
                                }}
                                className={`w-full p-2 rounded-lg border text-left transition-all ${
                                  !useClonedVoice && selectedVoice === v.id
                                    ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500'
                                    : 'border hover:border-foreground/20'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-foreground">{v.label}</div>
                                    <div className="text-[10px] text-muted-foreground truncate">{v.description}</div>
                                  </div>
                                  {v.preview_url && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        playVoicePreview(v.preview_url, v.id)
                                      }}
                                      className="p-1 rounded-full hover:bg-muted transition-colors flex-shrink-0 ml-1"
                                      aria-label={`Preview ${v.label} voice`}
                                    >
                                      {previewingVoice === v.id ? (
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
                            {clonedVoices.map((cv) => (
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
                            {QWEN_TTS_VOICES.map((v) => (
                              <div
                                key={v.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                  setUseClonedGuestVoice(false)
                                  setSelectedGuestVoice(v.id)
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    setUseClonedGuestVoice(false)
                                    setSelectedGuestVoice(v.id)
                                  }
                                }}
                                className={`w-full p-2 rounded-lg border text-left transition-all ${
                                  !useClonedGuestVoice && selectedGuestVoice === v.id
                                    ? 'border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500'
                                    : 'border hover:border-foreground/20'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-foreground">{v.label}</div>
                                    <div className="text-[10px] text-muted-foreground truncate">{v.description}</div>
                                  </div>
                                  {v.preview_url && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        playVoicePreview(v.preview_url, v.id)
                                      }}
                                      className="p-1 rounded-full hover:bg-muted transition-colors flex-shrink-0 ml-1"
                                      aria-label={`Preview ${v.label} voice`}
                                    >
                                      {previewingVoice === v.id ? (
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
                        {/* Cloned Voices Section */}
                        {clonedVoices.length > 0 && (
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
                          {clonedVoices.length > 0 ? 'Stock Voices' : 'Select Voice'}
                        </label>
                        <div className="grid grid-cols-3 gap-1.5">
                          {QWEN_TTS_VOICES.map((v) => (
                            <div
                              key={v.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                setUseClonedVoice(false)
                                setSelectedVoice(v.id)
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  setUseClonedVoice(false)
                                  setSelectedVoice(v.id)
                                }
                              }}
                              className={`p-2 rounded-lg border text-left transition-all ${
                                !useClonedVoice && selectedVoice === v.id
                                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                  : 'border hover:border-foreground/20'
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-foreground">{v.label}</div>
                                  <div className="text-[10px] text-muted-foreground truncate">{v.description}</div>
                                </div>
                                {v.preview_url && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      playVoicePreview(v.preview_url, v.id)
                                    }}
                                    className="p-1 rounded-full hover:bg-muted transition-colors flex-shrink-0 ml-1"
                                    aria-label={`Preview ${v.label} voice`}
                                  >
                                    {previewingVoice === v.id ? (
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
                    )}
                  </div>
                )}

                {/* Audio error */}
                {audioError && (
                  <div className="mb-3 px-3 py-2 bg-destructive/5 border border-destructive/20 rounded-lg text-xs text-destructive">
                    {audioError}
                  </div>
                )}

                {/* Generate button */}
                {!audioFile && (
                  <Button
                    variant="default"
                    size="default"
                    onClick={handleGenerateAudio}
                    disabled={isGeneratingAudio}
                    className="w-full"
                  >
                    {isGeneratingAudio ? (
                      <>
                        <Spinner className="w-4 h-4" />
                        {audioProgress || `Synthesising ${totalTurns} ${isPodcast ? 'dialogue turns' : 'segments'}...`}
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
                {audioFile && (
                  <button
                    onClick={() => { setAudioFile(null); setAudioError(null) }}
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
        </>
      )}
    </div>
  )
}
