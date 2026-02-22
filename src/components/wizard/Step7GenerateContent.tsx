'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { triggerGraphicGenerationWebhook } from '@/lib/webhooks/n8n'
import { renderTemplate, getTemplate as getFigmaTemplate } from '@/lib/figma/api'
import { mapSlideToTemplateInputs, mapContentToTemplateInputs } from '@/lib/figma/content-mapper'
import { FinalContentDisplay } from '@/components/history/FinalContentDisplay'
import { FormatContentDisplay, AudioPlayer } from '@/components/content-display'
import { isStructuredTextContent } from '@/types/text-content'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import { QWEN_TTS_VOICES, type QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import type { AudioFileMetadata } from '@/types/database'
import type { WizardData } from './ContentWizard'

interface Step7Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  prevStep: () => void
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

export function Step7GenerateContent({
  wizardData,
  updateWizardData,
  prevStep
}: Step7Props) {
  const router = useRouter()
  const [isGenerating, setIsGenerating] = useState(false)
  const [content, setContent] = useState<any | null>(wizardData.content)
  const [copied, setCopied] = useState(false)
  const [isRefining, setIsRefining] = useState(false)
  const [refiningPreset, setRefiningPreset] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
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
  const [selectedVoice, setSelectedVoice] = useState<QwenTTSVoice>('Cherry')
  const [selectedGuestVoice, setSelectedGuestVoice] = useState<QwenTTSVoice>('Neil')
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false)
  const [audioFile, setAudioFile] = useState<AudioFileMetadata | null>(null)
  const [audioProgress, setAudioProgress] = useState<string | null>(null)
  const [audioError, setAudioError] = useState<string | null>(null)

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
  const expectedSlideCount = content?.carousel_structure?.total_slides
    || content?.carousel_copy?.slides?.length
    || 0

  useEffect(() => {
    if (!content && !isGenerating && wizardData.runId) {
      generateContent()
    }
  }, [])

  // Polling loop for carousel images
  useEffect(() => {
    if (imagePollingState !== 'polling') return

    const pollForImages = async () => {
      try {
        const supabase = createClient()
        const { data, error } = await supabase
          .from('content_outputs')
          .select('generated_image_urls')
          .eq('run_id', wizardData.runId)
          .eq('is_current', true)
          .limit(1)
          .maybeSingle()

        if (error) {
          console.error('[Step7] Poll error:', error.message)
          return
        }

        if (data?.generated_image_urls && Array.isArray(data.generated_image_urls) && data.generated_image_urls.length > 0) {
          const urls = data.generated_image_urls
          console.log('[Step7] Images arrived:', urls.length, 'of', expectedSlideCount)
          setGeneratedImageUrls(urls)

          if (urls.length >= expectedSlideCount && expectedSlideCount > 0) {
            setImagePollingState('ready')
          }
          // Otherwise: stay in 'polling', partial images are displayed
        }
      } catch (err) {
        console.error('[Step7] Poll exception:', err)
      }
    }

    // Initial poll immediately
    pollForImages()

    pollingRef.current = setInterval(pollForImages, POLL_INTERVAL_MS)

    // Elapsed timer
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
      try {
        const supabase = createClient()
        const { data, error } = await supabase
          .from('content_outputs')
          .select('video_status, video_url, video_progress, video_stage')
          .eq('run_id', wizardData.runId)
          .eq('is_current', true)
          .limit(1)
          .maybeSingle()

        if (error) {
          console.error('[Step7] Video poll error:', error.message)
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
        console.error('[Step7] Video poll exception:', err)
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
    setIsGenerating(true)
    setError(null)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      // Call the non-streaming API
      const response = await fetch(`/api/runs/${runId}/content`, {
        method: 'POST'
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate content')
      }

      const result = await response.json()

      if (!result.success || !result.data) {
        throw new Error('No content generated. Please try again.')
      }

      // API already saved to content_outputs and updated run status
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

      // Fetch all versions
      await fetchAllVersions()

      // Check if images already exist in DB (handles: returning to Step 7, n8n callback already succeeded, etc.)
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
            console.log('[Step7] All images already exist in DB:', urls.length, 'of', expected, '— skipping webhook/polling')
            setGeneratedImageUrls(urls)
            setImagePollingState('ready')
            return // All images present → skip webhook + polling entirely
          } else if (urls.length > 0) {
            console.log('[Step7] Partial images in DB:', urls.length, 'of', expected, '— resuming polling (no webhook)')
            setGeneratedImageUrls(urls)
            setPollingElapsed(0)
            setImagePollingState('polling')
            return // Partial images → poll for remaining (skip webhook)
          }
        }
      }

      // Trigger n8n webhook for image generation (fire-and-forget, carousel/graphic formats, NOT infographic)
      // Images will be delivered asynchronously via the n8n callback endpoint
      if (wizardData.storyboard?.graphic_structure && wizardData.format?.spec_name !== 'Infographic') {
        console.log('[Step7] Triggering n8n webhook for runId:', runId)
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
          console.log('[Step7] n8n webhook triggered successfully — starting image polling')
          setPollingElapsed(0)
          setImagePollingState('polling')
        } else if (webhookResult.error) {
          console.error('[Step7] Webhook error:', webhookResult.error)
        }
      }

      // Figma auto-rendering: check for linked templates in Brand Kit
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

              // Carousel content: render each slide
              if (contentData.carousel_copy?.slides) {
                for (const slide of contentData.carousel_copy.slides) {
                  const inputs = mapSlideToTemplateInputs(slide, figTemplate)
                  if (Object.keys(inputs).length > 0) {
                    const result = await renderTemplate(linkedTpl.figma_template_id, inputs)
                    if (result.image_url) figmaImages.push(result.image_url)
                  }
                }
              }
              // Graphic content: render once
              else if (contentData.body || contentData.title) {
                const inputs = mapContentToTemplateInputs(contentData, figTemplate)
                if (Object.keys(inputs).length > 0) {
                  const result = await renderTemplate(linkedTpl.figma_template_id, inputs)
                  if (result.image_url) figmaImages.push(result.image_url)
                }
              }
            }

            if (figmaImages.length > 0) {
              console.log('[Step7] Rendered', figmaImages.length, 'images via Figma')
              const existing = wizardData.generatedImages || []
              updateWizardData({ generatedImages: [...existing, ...figmaImages] })
            }
          }
        }
      } catch (figmaErr) {
        console.error('[Step7] Figma auto-render error:', figmaErr)
        // Non-blocking — n8n images (if any) are already saved
      }
    } catch (error: any) {
      console.error('Error generating content:', error)
      setError(error.message || 'Failed to generate content. Please try again.')
    } finally {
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
        throw new Error(errorData.error || 'Failed to refine content')
      }

      const result = await response.json()

      if (!result.success || !result.data) {
        throw new Error('No refined content generated. Please try again.')
      }

      const refinedContent = result.data
      const newVersion = result.version

      // Handle infographic refinement response
      if (refinedContent.infographic_image) {
        setContent({ infographic_image: refinedContent.infographic_image })
      } else {
        setContent(refinedContent)
      }
      setCurrentVersion(newVersion)
      updateWizardData({ content: refinedContent })

      // Refresh all versions
      await fetchAllVersions()
    } catch (error: any) {
      console.error('Error refining content:', error)
      setError(error.message || 'Failed to refine content. Please try again.')
    } finally {
      setIsRefining(false)
      setRefiningPreset(null)
    }
  }

  const handleCopy = async () => {
    if (!content) return

    // Handle different content types
    let textToCopy: string
    if (content.infographic_image) {
      textToCopy = content.infographic_image.image_url
    } else if (content.carousel_structure || content.carousel_copy) {
      textToCopy = JSON.stringify({
        carousel_structure: content.carousel_structure,
        carousel_copy: content.carousel_copy,
        ...(generatedImageUrls ? { generated_image_urls: generatedImageUrls } : {})
      }, null, 2)
    } else if (isPodcastScriptOutput(content)) {
      // Podcast script — format as HOST/GUEST dialogue
      textToCopy = content.script.segments
        .map((seg: any) =>
          seg.dialogue
            .map((turn: any) => `${turn.speaker}: ${turn.text}`)
            .join('\n')
        )
        .join('\n\n')
    } else if (isAudioScriptOutput(content)) {
      // Audio script — concatenate all segment scripts
      textToCopy = content.script.segments.map((s) => s.script).join('\n\n')
    } else if (isStructuredTextContent(content)) {
      // Structured text format — extract the relevant text
      const c = content.content || content
      if (c.full_text) {
        // LinkedIn
        textToCopy = c.full_text
      } else if (c.tweets) {
        // Tweet thread
        textToCopy = c.tweets.map((t: any) => t.text).join('\n\n')
      } else if (c.subject_line) {
        // Newsletter
        const parts = [
          `Subject: ${c.subject_line}`,
          c.greeting, '', c.introduction, '',
          ...(c.sections || []).flatMap((s: any) => [
            `## ${s.heading}`, s.body, s.key_takeaway ? `> ${s.key_takeaway}` : '', '',
          ]),
          c.cta?.text, c.sign_off,
        ]
        textToCopy = parts.filter(Boolean).join('\n')
      } else if (c.title && c.sections) {
        // Blog post
        const parts = [
          `# ${c.title}`, '', c.introduction, '',
          ...(c.sections || []).flatMap((s: any) => [`## ${s.heading}`, '', s.body, '']),
          c.conclusion,
        ]
        textToCopy = parts.filter(Boolean).join('\n')
      } else {
        textToCopy = JSON.stringify(content, null, 2)
      }
    } else {
      textToCopy = content.body || JSON.stringify(content, null, 2)
    }

    await navigator.clipboard.writeText(textToCopy)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleSaveAndExit = () => {
    router.push('/dashboard/history')
  }

  const handleCreateAnother = () => {
    router.push('/dashboard/create')
    router.refresh()
  }

  const handleRegenerate = () => {
    setContent(null)
    setError(null)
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
    // Do an instant DB check first before restarting full polling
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
        console.log('[Step7] Check Again: images found!', urls.length, 'of', expectedSlideCount)
        setGeneratedImageUrls(urls)

        if (expectedSlideCount > 0 && urls.length >= expectedSlideCount) {
          setImagePollingState('ready')
          return
        }
        // Partial images — restart polling for remaining (n8n is still working)
        setPollingElapsed(0)
        setImagePollingState('polling')
        return
      }
    } catch (err) {
      console.error('[Step7] Check Again error:', err)
    }

    // Zero images — retrigger webhook (n8n likely failed or never received it)
    if (wizardData.storyboard?.graphic_structure && wizardData.format?.spec_name !== 'Infographic') {
      console.log('[Step7] Check Again: no images found, retriggering webhook for runId:', wizardData.runId)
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
        console.log('[Step7] Check Again: webhook retriggered successfully — starting polling')
      } else {
        console.error('[Step7] Check Again: webhook retrigger failed:', webhookResult.error)
      }
    }

    setPollingElapsed(0)
    setImagePollingState('polling')
  }

  const handleDownloadInfographic = () => {
    if (!content?.infographic_image?.image_url) return
    const link = document.createElement('a')
    link.href = content.infographic_image.image_url
    link.download = `infographic-v${currentVersion}.png`
    link.target = '_blank'
    link.click()
  }

  const handleGenerateAudio = async () => {
    if (!wizardData.runId || !content) return

    setIsGeneratingAudio(true)
    setAudioError(null)
    setAudioProgress('Starting synthesis...')

    try {
      const totalSegments = isAudioScriptOutput(content)
        ? content.script.segments.length
        : 0

      setAudioProgress(`Synthesising ${totalSegments} segments...`)

      const isPodcast = isPodcastScriptOutput(content)
      const response = await fetch(`/api/runs/${wizardData.runId}/audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice: selectedVoice,
          ...(isPodcast ? { guestVoice: selectedGuestVoice } : {}),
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

      // Refresh versions to include audio_file
      await fetchAllVersions()
    } catch (error: any) {
      console.error('Error generating audio:', error)
      setAudioError(error.message || 'Failed to generate audio. Please try again.')
      setAudioProgress(null)
    } finally {
      setIsGeneratingAudio(false)
    }
  }

  const handleVersionSwitch = (versionNumber: number) => {
    const version = allVersions.find(v => v.version_number === versionNumber)
    if (version) {
      // Handle infographic, carousel, and regular content
      if (version.infographic_image) {
        setContent({ infographic_image: version.infographic_image })
      } else if (version.carousel_structure || version.carousel_copy) {
        setContent({
          carousel_structure: version.carousel_structure,
          carousel_copy: version.carousel_copy
        })
        // Load images for this version if available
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
      // Handle audio_file for version switching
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

      // Mark all as not current
      await supabase
        .from('content_outputs')
        .update({ is_current: false })
        .eq('run_id', wizardData.runId)

      // Mark selected version as current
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

  const imageCount = generatedImageUrls?.length || 0
  const pollingProgressPercent = expectedSlideCount > 0
    ? Math.min((imageCount / expectedSlideCount) * 100, 100)
    : 0
  const pollingElapsedSec = Math.floor(pollingElapsed / 1000)

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground mb-2">
          Generated Content
        </h3>
        <p className="text-muted-foreground">
          Your final content is ready. Copy it to your clipboard or refine further.
        </p>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-destructive/5 border border-destructive/20 rounded-xl p-6 mb-6">
          <div className="flex items-start gap-3">
            <svg className="w-6 h-6 text-destructive flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold text-destructive mb-1">Generation Failed</p>
              <p className="text-sm text-destructive/80">{error}</p>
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

      {/* Generating State */}
      {isGenerating && (
        <div className="flex flex-col items-center justify-center py-20">
          <svg className="animate-spin h-16 w-16 text-primary mb-6" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
          <p className="text-xl font-bold text-foreground mb-3">
            {isInfographicFormat ? 'Generating Your Infographic...' : 'Generating Your Content...'}
          </p>
          <p className="text-muted-foreground text-center max-w-md">
            {isInfographicFormat
              ? 'AI is creating your infographic image based on the approved storyboard. This may take 30-90 seconds.'
              : 'AI is crafting your content using your House Lens, selected angle, and narrative style. This may take 30-60 seconds.'}
          </p>
        </div>
      )}

      {/* Video Processing State */}
      {videoPollingState === 'polling' && (
        <div className="flex flex-col items-center justify-center py-20">
          <svg className="animate-spin h-16 w-16 text-primary mb-6" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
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
              onClick={() => {
                const link = document.createElement('a')
                link.href = videoUrl
                link.download = `video-${wizardData.runId}.mp4`
                link.target = '_blank'
                link.click()
              }}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              Download
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.open(videoUrl, '_blank')}
            >
              Open in New Tab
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
          {/* Metadata Bar — skip for carousel formats and structured text content */}
          {!isCarouselFormat && !isStructuredTextContent(content) && content.metadata && (
            <div className="bg-primary/5 rounded-xl p-4 border border-primary/20 mb-6 flex items-center justify-between">
              <div className="flex items-center gap-6 text-sm">
                {content.metadata.word_count && (
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    <span className="font-semibold text-foreground">{content.metadata.word_count} words</span>
                  </div>
                )}
                {content.metadata.reading_time && (
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span className="font-semibold text-foreground">{content.metadata.reading_time} read</span>
                  </div>
                )}
                {content.metadata.format && (
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                    </svg>
                    <span className="font-semibold text-foreground">{content.metadata.format}</span>
                  </div>
                )}
              </div>

              <Button
                variant="default"
                size="sm"
                onClick={handleCopy}
                className="flex-shrink-0"
              >
                {copied ? (
                  <>
                    <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                    Copied!
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                    </svg>
                    Copy to Clipboard
                  </>
                )}
              </Button>
            </div>
          )}

          {/* Infographic Display */}
          {content.infographic_image && (
            <div className="space-y-4 mb-6">
              <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl p-4 border border-purple-200">
                <div className="flex items-center gap-2 mb-1">
                  <svg className="w-5 h-5 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <h4 className="font-bold text-foreground">Infographic</h4>
                  <span className="text-xs bg-purple-200 text-purple-700 px-2 py-0.5 rounded-full font-semibold">
                    1080 x 1920
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  AI-generated infographic ready for Instagram Story.
                </p>
              </div>

              <div className="flex justify-center">
                <div className="relative group max-w-sm w-full rounded-xl overflow-hidden border bg-white shadow-sm">
                  <img
                    src={content.infographic_image.image_url}
                    alt="Generated infographic"
                    className="w-full h-auto"
                    style={{ aspectRatio: '9/16' }}
                  />
                  <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                    <Button
                      variant="default"
                      size="sm"
                      onClick={handleDownloadInfographic}
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                      Download
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => window.open(content.infographic_image.image_url, '_blank')}
                      className="bg-white/90"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                      </svg>
                      Full Size
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Carousel Display — banner + content always visible */}
          {isCarouselFormat && (content.carousel_structure || content.carousel_copy) && (
            <div className="mb-6 space-y-4">
              {/* Image status banner — polling */}
              {imagePollingState === 'polling' && (
                <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
                  <div className="flex items-center gap-3">
                    <svg className="animate-spin h-5 w-5 text-blue-600 flex-shrink-0" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    <div className="flex-1">
                      <p className="font-semibold text-blue-900 text-sm">
                        Generating slide images — {imageCount} of {expectedSlideCount}
                      </p>
                      <p className="text-xs text-blue-700 mt-0.5">
                        n8n is rendering your slides. {pollingElapsedSec}s elapsed
                      </p>
                    </div>
                  </div>
                  <div className="mt-3">
                    <div className="h-1.5 bg-blue-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-500 rounded-full transition-all duration-1000 ease-linear"
                        style={{ width: `${pollingProgressPercent}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Image status banner — timeout */}
              {imagePollingState === 'timeout' && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                  <div className="flex items-start gap-3">
                    <svg className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
                    </svg>
                    <div className="flex-1">
                      <p className="font-semibold text-amber-900 text-sm">
                        {imageCount > 0
                          ? `${imageCount} of ${expectedSlideCount} images generated — some are still processing`
                          : 'Image generation timed out'}
                      </p>
                      <p className="text-xs text-amber-700 mt-0.5">
                        {imageCount > 0
                          ? 'Click "Check Again" to see if more images have arrived.'
                          : 'Images may still be processing. Your carousel content is shown below.'}
                      </p>
                      <div className="flex items-center gap-3 mt-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={handleCheckAgain}
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                          </svg>
                          Check Again
                        </Button>
                        <button
                          onClick={() => router.push(`/dashboard/history/${wizardData.runId}`)}
                          className="text-xs text-primary hover:text-primary/80 font-semibold"
                        >
                          View in History
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Content: slideshow when images ready, structured preview otherwise */}
              {imagePollingState === 'ready' && generatedImageUrls ? (
                <FinalContentDisplay
                  contentData={null}
                  infographicImage={null}
                  carouselStructure={content.carousel_structure}
                  carouselCopy={content.carousel_copy}
                  generatedImageUrls={generatedImageUrls}
                  formatSpecName={wizardData.format?.spec_name || ''}
                />
              ) : (
                <div className="bg-muted/50 rounded-xl border overflow-hidden">
                  {/* Header */}
                  <div className="bg-primary/5 px-5 py-3 border-b flex items-center gap-2">
                    <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    <h4 className="font-bold text-foreground">Carousel Preview</h4>
                    <span className="text-xs bg-primary/20 text-primary px-2 py-0.5 rounded-full font-semibold">
                      {content.carousel_structure?.total_slides || content.carousel_copy?.slides?.length || 0} slides
                    </span>
                  </div>
                  {/* Slide cards */}
                  <div className="p-5 space-y-3">
                    {(() => {
                      const slides = content.carousel_structure?.slides || []
                      const copySlides = content.carousel_copy?.slides || []
                      return slides.map((slide: any, idx: number) => {
                        const copy = copySlides[idx]
                        const slideImageUrl = generatedImageUrls?.[idx]
                        return (
                          <div key={idx} className="flex gap-4 p-3 bg-muted/50 rounded-lg border border">
                            {/* Thumbnail or pending indicator */}
                            {slideImageUrl ? (
                              <div className="flex-shrink-0 relative">
                                <img
                                  src={slideImageUrl}
                                  alt={`Slide ${idx + 1}`}
                                  className="w-12 h-12 rounded-lg object-cover border"
                                />
                                <div className="absolute -top-1 -right-1 w-4 h-4 bg-green-500 rounded-full flex items-center justify-center">
                                  <svg className="w-2.5 h-2.5 text-white" fill="currentColor" viewBox="0 0 20 20">
                                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                                  </svg>
                                </div>
                              </div>
                            ) : imagePollingState === 'polling' ? (
                              <div className="flex-shrink-0 w-12 h-12 rounded-lg bg-muted flex items-center justify-center">
                                <svg className="animate-spin w-4 h-4 text-muted-foreground/60" fill="none" viewBox="0 0 24 24">
                                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                </svg>
                              </div>
                            ) : (
                              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center text-sm font-bold">
                                {idx + 1}
                              </div>
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1">
                                <span className="text-xs font-semibold text-muted-foreground uppercase">{slide.slide_type || 'Slide'}</span>
                                <span className="text-xs text-muted-foreground/60">·</span>
                                <span className="text-xs text-muted-foreground/60 truncate">{slide.template_id}</span>
                              </div>
                              {copy?.headline && (
                                <p className="text-sm font-semibold text-foreground mb-0.5">{copy.headline}</p>
                              )}
                              {copy?.body && (
                                <p className="text-xs text-muted-foreground line-clamp-2">{copy.body}</p>
                              )}
                              {copy?.cta && (
                                <p className="text-xs text-primary font-semibold mt-1">{copy.cta}</p>
                              )}
                              {!copy?.headline && !copy?.body && slide.purpose && (
                                <p className="text-xs text-muted-foreground italic">{slide.purpose}</p>
                              )}
                            </div>
                          </div>
                        )
                      })
                    })()}
                    {content.carousel_copy?.story_summary && (
                      <p className="text-xs text-muted-foreground mt-2 pt-2 border-t border">
                        {content.carousel_copy.story_summary}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Regular Content Display (non-carousel, non-infographic) */}
          {!content.carousel_structure && !content.carousel_copy && !content.infographic_image && (
            <div className="mb-6">
              <FormatContentDisplay
                content={content}
                formatSpecName={wizardData.format?.spec_name || ''}
              />
            </div>
          )}

          {/* Audio Generation Section — shown for audio formats after script is ready */}
          {isAudioFormat && content && (isAudioScriptOutput(content) || isPodcastScriptOutput(content)) && (() => {
            const isPodcast = isPodcastScriptOutput(content)
            const totalTurns = isPodcast
              ? content.script.segments.reduce((acc: number, seg: any) => acc + (seg.dialogue?.length || 0), 0)
              : content.script.segments.length

            return (
              <div className="mt-6 mb-6 p-5 bg-muted/50 rounded-xl border">
                <h4 className="font-bold text-foreground mb-4 flex items-center gap-2">
                  <svg className="w-5 h-5 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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
                  <div className="mb-4">
                    {isPodcast ? (
                      <div className="grid grid-cols-2 gap-4">
                        {/* Host Voice */}
                        <div>
                          <label className="block text-sm font-semibold text-blue-700 mb-2">
                            Host Voice
                          </label>
                          <div className="space-y-2">
                            {QWEN_TTS_VOICES.map((v) => (
                              <button
                                key={v.id}
                                onClick={() => setSelectedVoice(v.id)}
                                className={`w-full p-2.5 rounded-lg border text-left transition-all ${
                                  selectedVoice === v.id
                                    ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500'
                                    : 'border hover:border'
                                }`}
                              >
                                <div className="text-sm font-semibold text-foreground">{v.label}</div>
                                <div className="text-xs text-muted-foreground">{v.description}</div>
                                <div className="text-[10px] text-muted-foreground/60 mt-0.5 capitalize">{v.gender}</div>
                              </button>
                            ))}
                          </div>
                        </div>
                        {/* Guest Voice */}
                        <div>
                          <label className="block text-sm font-semibold text-emerald-700 mb-2">
                            Guest Voice
                          </label>
                          <div className="space-y-2">
                            {QWEN_TTS_VOICES.map((v) => (
                              <button
                                key={v.id}
                                onClick={() => setSelectedGuestVoice(v.id)}
                                className={`w-full p-2.5 rounded-lg border text-left transition-all ${
                                  selectedGuestVoice === v.id
                                    ? 'border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500'
                                    : 'border hover:border'
                                }`}
                              >
                                <div className="text-sm font-semibold text-foreground">{v.label}</div>
                                <div className="text-xs text-muted-foreground">{v.description}</div>
                                <div className="text-[10px] text-muted-foreground/60 mt-0.5 capitalize">{v.gender}</div>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <label className="block text-sm font-semibold text-foreground mb-2">
                          Select Voice
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          {QWEN_TTS_VOICES.map((v) => (
                            <button
                              key={v.id}
                              onClick={() => setSelectedVoice(v.id)}
                              className={`p-2.5 rounded-lg border text-left transition-all ${
                                selectedVoice === v.id
                                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                  : 'border hover:border'
                              }`}
                            >
                              <div className="text-sm font-semibold text-foreground">{v.label}</div>
                              <div className="text-xs text-muted-foreground">{v.description}</div>
                              <div className="text-[10px] text-muted-foreground/60 mt-0.5 capitalize">{v.gender}</div>
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Audio error */}
                {audioError && (
                  <div className="mb-4 px-3 py-2 bg-destructive/5 border border-destructive/20 rounded-lg text-xs text-destructive">
                    {audioError}
                  </div>
                )}

                {/* Generate button */}
                {!audioFile && (
                  <Button
                    variant="default"
                    size="lg"
                    onClick={handleGenerateAudio}
                    disabled={isGeneratingAudio}
                    className="w-full"
                  >
                    {isGeneratingAudio ? (
                      <>
                        <svg className="animate-spin w-5 h-5" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        {audioProgress || `Synthesising ${totalTurns} ${isPodcast ? 'dialogue turns' : 'segments'}...`}
                      </>
                    ) : (
                      <>
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                        </svg>
                        Generate Audio
                      </>
                    )}
                  </Button>
                )}

                {/* Audio Player — shown after synthesis */}
                {audioFile && (
                  <div className="space-y-3">
                    <AudioPlayer audioFile={audioFile} />
                    <button
                      onClick={() => { setAudioFile(null); setAudioError(null) }}
                      className="text-xs text-primary hover:text-primary/80 font-semibold"
                    >
                      Re-generate with different voice{isPodcast ? 's' : ''}
                    </button>
                  </div>
                )}
              </div>
            )
          })()}

          {/* Version Controls */}
          {allVersions.length > 1 && (
            <div className="mb-6 p-4 bg-muted/50 rounded-xl border">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-sm font-bold text-foreground">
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
                  Previous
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

          {/* Refinement Presets */}
          {isInfographicFormat ? (
            <div className="mb-8">
              <h4 className="text-sm font-bold text-foreground mb-4">
                Refine Infographic
                {isRefining && <span className="ml-2 text-primary">(Regenerating...)</span>}
              </h4>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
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
                      className="justify-start"
                    >
                      {isThisRefining ? (
                        <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                      ) : (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                      )}
                      {preset.label}
                    </Button>
                  )
                })}
              </div>
              <p className="text-xs text-muted-foreground mt-3">
                Each refinement regenerates the infographic as a new version.
              </p>
            </div>
          ) : isCarouselFormat ? (
            <div className="mb-8">
              <p className="text-sm text-muted-foreground">
                To regenerate carousel content with different templates or copy, use the Regenerate button below.
              </p>
            </div>
          ) : (
            <div className="mb-8">
              <h4 className="text-sm font-bold text-foreground mb-4">
                Quick Refinements
                {isRefining && <span className="ml-2 text-primary">(Refining...)</span>}
              </h4>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {REFINEMENT_PRESETS.map((preset) => {
                  const isThisRefining = refiningPreset === preset.label
                  return (
                    <Button
                      key={preset.label}
                      variant="outline"
                      size="sm"
                      onClick={() => handleRefine(preset)}
                      disabled={isRefining}
                      className="justify-start"
                    >
                      {isThisRefining ? (
                        <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                      ) : (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                      )}
                      {preset.label}
                    </Button>
                  )
                })}
              </div>
              <p className="text-xs text-muted-foreground mt-3">
                Each refinement creates a new version. You can switch between versions and compare them.
              </p>
            </div>
          )}

          {/* Version Comparison */}
          {showVersionComparison && allVersions.length > 1 && (
            <div className="mb-8 p-6 bg-background rounded-xl border">
              <h4 className="text-sm font-bold text-foreground mb-4">Version Comparison</h4>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {allVersions.map((version) => (
                  <div
                    key={version.version_number}
                    className={`p-4 rounded-lg border-2 transition-all cursor-pointer ${
                      version.version_number === currentVersion
                        ? 'bg-primary/5 border-primary'
                        : 'bg-muted/50 border hover:border-primary/50'
                    }`}
                    onClick={() => handleVersionSwitch(version.version_number)}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-semibold text-foreground">
                        Version {version.version_number}
                      </span>
                      {version.is_current && (
                        <span className="px-2 py-0.5 bg-primary text-white rounded text-xs font-semibold">
                          Current
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground mb-3">
                      {new Date(version.created_at).toLocaleString()}
                    </div>
                    <div className="text-sm text-foreground line-clamp-3">
                      {version.infographic_image ? (
                        <img
                          src={version.infographic_image.image_url}
                          alt={`Infographic V${version.version_number}`}
                          className="w-full max-w-[120px] h-auto rounded border"
                        />
                      ) : (
                        <>
                          {version.carousel_copy?.story_summary ||
                           version.content?.body?.substring(0, 150) ||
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
          <div className="mb-8 text-center">
            <Button variant="ghost" size="sm" onClick={handleRegenerate}>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Regenerate Content
            </Button>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-4">
            <Button
              variant="default"
              size="lg"
              onClick={handleSaveAndExit}
              className="flex-1"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              Save & View in History
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={handleCreateAnother}
              className="flex-1"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
              </svg>
              Create Another
            </Button>
            <Button
              variant="ghost"
              size="lg"
              onClick={prevStep}
            >
              Back
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
