'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { LanguageStep } from './steps/LanguageStep'
import { ScriptStep } from './steps/ScriptStep'
import { AvatarStep } from './steps/AvatarStep'
import { SettingsStep } from './steps/SettingsStep'
import { BackgroundStep } from './steps/BackgroundStep'
import { VoiceStep } from './steps/VoiceStep'
import { GenerateStep } from './steps/GenerateStep'
import type {
  VideoWizardData,
  WizardStep,
  HeyGenAvatar,
  HeyGenLocale,
  HeyGenVoice,
} from '@/types/video'
import { WIZARD_STEPS, WIZARD_STEP_LABELS, DEFAULT_WIZARD_DATA } from '@/types/video'

interface VideoWizardModalProps {
  open: boolean
  onClose: () => void
  articleId: string | null
  articleTitle: string
  articleSummary: string
  articleImage: string
  onVideoSaved: () => void
}

export function VideoWizardModal({
  open,
  onClose,
  articleId,
  articleTitle,
  articleSummary,
  articleImage,
  onVideoSaved,
}: VideoWizardModalProps) {
  // Wizard state
  const [wizardData, setWizardData] = useState<VideoWizardData>({
    ...DEFAULT_WIZARD_DATA,
    articleId,
  })
  const [currentStep, setCurrentStep] = useState<WizardStep>('language')

  // Data fetched by steps
  const [locales, setLocales] = useState<HeyGenLocale[]>([])
  const [avatars, setAvatars] = useState<HeyGenAvatar[]>([])
  const [voices, setVoices] = useState<HeyGenVoice[]>([])

  // Loading/error states managed per step
  const [loadingLocales, setLoadingLocales] = useState(false)
  const [localeError, setLocaleError] = useState<string | null>(null)
  const [loadingScript, setLoadingScript] = useState(false)
  const [scriptError, setScriptError] = useState<string | null>(null)
  const [loadingAvatars, setLoadingAvatars] = useState(false)
  const [avatarError, setAvatarError] = useState<string | null>(null)
  const [loadingVoices, setLoadingVoices] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const [uploadingBackground, setUploadingBackground] = useState(false)
  const [backgroundError, setBackgroundError] = useState<string | null>(null)

  // Generation state
  const [generatingVideo, setGeneratingVideo] = useState(false)
  const [pollingVideo, setPollingVideo] = useState(false)
  const [videoError, setVideoError] = useState<string | null>(null)
  const [videoResult, setVideoResult] = useState<{
    video_id: string
    status: string
    video_url?: string
    thumbnail_url?: string
  } | null>(null)
  const [savingToDb, setSavingToDb] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [generatedVideoUrl, setGeneratedVideoUrl] = useState<string | null>(null)
  const [generatedVideoId, setGeneratedVideoId] = useState<string | null>(null)
  const [generatedThumbnailUrl, setGeneratedThumbnailUrl] = useState<string | null>(null)
  const [pollingStartTime, setPollingStartTime] = useState<number | null>(null)

  // Polling cancellation
  const abortRef = useRef<AbortController | null>(null)
  // Auto-close timer after successful save
  const autoCloseRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Ref to always access the latest handleClose (avoids stale closure in setTimeout)
  const handleCloseRef = useRef<() => void>(() => {})

  // Ref to always access the latest saveVideo from inside pollVideoStatus
  const saveVideoRef = useRef<(videoId: string, videoUrl: string, thumbnailUrl?: string) => Promise<void>>(
    async () => {}
  )

  // Keep articleId in sync
  useEffect(() => {
    if (articleId) {
      setWizardData((prev) => ({ ...prev, articleId }))
    }
  }, [articleId])

  const updateWizardData = useCallback(
    (updates: Partial<VideoWizardData>) => {
      setWizardData((prev) => ({ ...prev, ...updates }))
    },
    []
  )

  // ─── API Calls ───────────────────────────────────────────

  const fetchLocales = useCallback(async () => {
    setLoadingLocales(true)
    setLocaleError(null)
    try {
      const res = await fetch('/api/video-generation/heygen/languages')
      if (!res.ok) throw new Error('Failed to fetch languages')
      const data = await res.json()
      const list: HeyGenLocale[] = (data.locales || []).map((loc: Record<string, string>) => ({
        locale: loc.locale || loc.language_code,
        locale_name: loc.value || loc.label,
        language: loc.language,
        language_name: loc.language,
      }))
      setLocales(list)
    } catch (err) {
      setLocaleError(err instanceof Error ? err.message : 'Failed to load languages')
    } finally {
      setLoadingLocales(false)
    }
  }, [])

  const fetchScript = useCallback(async () => {
    if (!articleId) return
    setLoadingScript(true)
    setScriptError(null)
    try {
      const selectedLocaleObj = locales.find((l) => l.locale === wizardData.locale)
      const languageName = selectedLocaleObj?.language?.toLowerCase() || 'english'

      const res = await fetch('/api/video-generation/heygen/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          articles: [
            {
              header: articleTitle,
              detail: articleSummary,
              image: articleImage,
            },
          ],
          limit: Boolean(wizardData.scriptLimit),
          language: languageName,
        }),
      })
      if (!res.ok) throw new Error('Failed to generate script')
      const content = await res.json()
      updateWizardData({ script: typeof content === 'string' ? content : '' })
    } catch (err) {
      setScriptError(err instanceof Error ? err.message : 'Failed to generate script')
    } finally {
      setLoadingScript(false)
    }
  }, [articleId, articleTitle, articleSummary, articleImage, locales, wizardData.locale, wizardData.scriptLimit, updateWizardData])

  const fetchAvatars = useCallback(async () => {
    setLoadingAvatars(true)
    setAvatarError(null)
    try {
      const res = await fetch('/api/video-generation/heygen/avatars')
      if (!res.ok) throw new Error('Failed to fetch avatars')
      const data = await res.json()
      setAvatars(data.avatars || [])
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Failed to load avatars')
    } finally {
      setLoadingAvatars(false)
    }
  }, [])

  const fetchVoices = useCallback(
    async (gender: 'male' | 'female') => {
      setLoadingVoices(true)
      setVoiceError(null)
      try {
        const selectedLocaleObj = locales.find((l) => l.locale === wizardData.locale)
        const languageName = selectedLocaleObj?.language?.toLowerCase() || 'english'

        const res = await fetch('/api/video-generation/heygen/voice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ language: languageName, gender }),
        })
        if (!res.ok) throw new Error('Failed to fetch voices')
        const data = await res.json()
        setVoices(Array.isArray(data) ? data : [])
      } catch (err) {
        setVoiceError(err instanceof Error ? err.message : 'Failed to load voices')
      } finally {
        setLoadingVoices(false)
      }
    },
    [locales, wizardData.locale]
  )

  const uploadBackground = useCallback(async (file: File) => {
    setUploadingBackground(true)
    setBackgroundError(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/video-generation/heygen/upload-background', {
        method: 'POST',
        body: formData,
      })
      if (!res.ok) throw new Error('Failed to upload background')
      const data = await res.json()
      return (data.url || data.data?.url) as string
    } catch (err) {
      setBackgroundError(err instanceof Error ? err.message : 'Upload failed')
      return null
    } finally {
      setUploadingBackground(false)
    }
  }, [])

  const generateVideo = useCallback(async () => {
    if (!wizardData.avatarId || !wizardData.script || !wizardData.voiceId || !wizardData.locale) {
      setVideoError('Missing required parameters')
      return
    }

    setGeneratingVideo(true)
    setVideoError(null)

    try {
      const res = await fetch('/api/video-generation/heygen/generate-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          avatar: wizardData.avatarId,
          script: wizardData.script,
          voice_id: wizardData.voiceId,
          emotion: wizardData.emotion,
          language: wizardData.locale,
          talking_style: wizardData.talkingStyle,
          expression: wizardData.expression,
          background: wizardData.backgroundUrl || undefined,
          background_type: wizardData.backgroundUrl ? 'image' : 'color',
          width: String(wizardData.aspectRatio.width),
          height: String(wizardData.aspectRatio.height),
          pitch: String(wizardData.pitch),
          offset_x: String(wizardData.offsetX),
          offset_y: String(wizardData.offsetY),
        }),
      })

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to start video generation')
      }
      const data = await res.json()

      if (data.data?.video_id) {
        setGeneratingVideo(false)
        setPollingVideo(true)
        setPollingStartTime(Date.now())
        await pollVideoStatus(data.data.video_id)
      }
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Video generation failed')
      setGeneratingVideo(false)
    }
  }, [wizardData])

  const pollVideoStatus = useCallback(
    async (videoId: string) => {
      const controller = new AbortController()
      abortRef.current = controller
      let attempts = 0
      const maxAttempts = 200

      while (attempts < maxAttempts && !controller.signal.aborted) {
        try {
          const res = await fetch('/api/video-generation/heygen/poll-video', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ video_id: videoId }),
            signal: controller.signal,
          })

          if (!res.ok) throw new Error('Poll failed')
          const statusData = await res.json()
          const status = statusData.data?.status || 'processing'

          setVideoResult({
            video_id: videoId,
            status,
            video_url: statusData.data?.video_url,
            thumbnail_url: statusData.data?.thumbnail_url,
          })

          if (status === 'completed') {
            setPollingVideo(false)
            setPollingStartTime(null)
            if (statusData.data?.video_url) {
              setGeneratedVideoUrl(statusData.data.video_url)
              setGeneratedVideoId(videoId)
              setGeneratedThumbnailUrl(statusData.data.thumbnail_url || null)
              await saveVideoRef.current(videoId, statusData.data.video_url, statusData.data.thumbnail_url)
            }
            return
          }
          if (status === 'failed') {
            setPollingVideo(false)
            setPollingStartTime(null)
            const errorDetail = statusData.data?.error?.detail || statusData.data?.error?.message
            const errorCode = statusData.data?.error?.code || ''
            let message = 'Video generation failed on HeyGen side'
            if (errorCode.includes('INSUFFICIENT_CREDIT')) {
              message = 'HeyGen account has insufficient credits. Please top up your HeyGen plan to continue generating videos.'
            } else if (errorDetail) {
              message = `HeyGen error: ${errorDetail}`
            }
            setVideoError(message)
            return
          }

          await new Promise((r) => setTimeout(r, 3000))
          attempts++
        } catch (err) {
          if (controller.signal.aborted) return
          await new Promise((r) => setTimeout(r, 5000))
          attempts++
        }
      }

      if (attempts >= maxAttempts) {
        setPollingVideo(false)
        setPollingStartTime(null)
        setVideoError('Still processing — HeyGen is taking longer than expected. Your video may still complete. Check the Videos tab in a few minutes.')
      }
    },
    []
  )

  const saveVideo = useCallback(
    async (videoId: string, videoUrl: string, thumbnailUrl?: string) => {
      if (!wizardData.avatarId) {
        setSaveError('Missing avatar selection. Please try generating again.')
        return
      }

      setSavingToDb(true)
      setSaveError(null)
      try {
        const formData = new FormData()
        formData.append('video_url', videoUrl)
        formData.append('avatar', wizardData.avatarId)
        formData.append('platform', 'heygen')
        formData.append('title', articleTitle || 'Generated Video')
        formData.append('heygen_video_id', videoId)
        if (articleId) formData.append('news_id', articleId)
        if (thumbnailUrl) formData.append('thumbnail_url', thumbnailUrl)
        if (wizardData.aspectRatio) formData.append('aspect_ratio', wizardData.aspectRatio.label)
        if (wizardData.locale) formData.append('language', wizardData.locale)
        if (wizardData.voiceId) formData.append('voice_id', wizardData.voiceId)
        if (wizardData.script) formData.append('script_text', wizardData.script)

        const res = await fetch('/api/videos', { method: 'POST', body: formData })
        if (!res.ok) {
          const errorData = await res.json().catch(() => ({}))
          throw new Error(errorData.error || 'Failed to save video')
        }
        setSaveError(null)
        onVideoSaved()
        // Auto-close modal after 2s to reveal the library tab
        if (autoCloseRef.current) clearTimeout(autoCloseRef.current)
        autoCloseRef.current = setTimeout(() => {
          handleCloseRef.current()
        }, 2000)
      } catch (err) {
        console.error('[VideoWizard] Save error:', err)
        setSaveError(
          err instanceof Error ? err.message : 'Failed to save video to your library. You can retry or download it directly.'
        )
      } finally {
        setSavingToDb(false)
      }
    },
    [wizardData, articleTitle, articleId, onVideoSaved]
  )

  // Keep ref in sync so pollVideoStatus always calls the latest saveVideo
  useEffect(() => { saveVideoRef.current = saveVideo }, [saveVideo])

  const handleRetrySave = useCallback(() => {
    if (generatedVideoId && generatedVideoUrl) {
      saveVideo(generatedVideoId, generatedVideoUrl, generatedThumbnailUrl || undefined)
    }
  }, [generatedVideoId, generatedVideoUrl, generatedThumbnailUrl, saveVideo])

  // ─── Step Navigation ─────────────────────────────────────

  const currentStepIndex = WIZARD_STEPS.indexOf(currentStep)

  const canGoNext = (): boolean => {
    switch (currentStep) {
      case 'language':
        return !!wizardData.locale && !loadingLocales
      case 'script':
        return !!wizardData.script.trim() && !loadingScript
      case 'avatar':
        return !!wizardData.avatarId && !loadingAvatars
      case 'settings':
        return true
      case 'background':
        return !uploadingBackground
      case 'voice':
        return !!wizardData.voiceId && !loadingVoices
      case 'generate':
        return false // No "next" from generate
    }
  }

  const goNext = async () => {
    const nextIndex = currentStepIndex + 1
    if (nextIndex >= WIZARD_STEPS.length) return

    // Trigger fetches on transition
    const nextStep = WIZARD_STEPS[nextIndex]
    if (nextStep === 'script') await fetchScript()
    if (nextStep === 'avatar' && avatars.length === 0) await fetchAvatars()
    if (nextStep === 'voice') await fetchVoices(wizardData.gender)

    setCurrentStep(nextStep)
  }

  const goBack = () => {
    const prevIndex = currentStepIndex - 1
    if (prevIndex < 0) return
    setCurrentStep(WIZARD_STEPS[prevIndex])
  }

  // ─── Modal Close / Reset ─────────────────────────────────

  const handleClose = () => {
    if (generatingVideo || pollingVideo || savingToDb) {
      const message = savingToDb
        ? 'Your video is being saved. If you close now, it may not appear in your library. Are you sure?'
        : 'Your video is still being generated. If you close now, you may lose it. Are you sure?'
      if (!window.confirm(message)) {
        return
      }
    }
    if (autoCloseRef.current) clearTimeout(autoCloseRef.current)
    if (abortRef.current) abortRef.current.abort()
    setWizardData({ ...DEFAULT_WIZARD_DATA, articleId: null })
    setCurrentStep('language')
    setLocales([])
    setAvatars([])
    setVoices([])
    setLocaleError(null)
    setScriptError(null)
    setAvatarError(null)
    setVoiceError(null)
    setBackgroundError(null)
    setVideoError(null)
    setVideoResult(null)
    setGeneratingVideo(false)
    setPollingVideo(false)
    setPollingStartTime(null)
    setSavingToDb(false)
    setSaveError(null)
    setGeneratedVideoUrl(null)
    setGeneratedVideoId(null)
    setGeneratedThumbnailUrl(null)
    onClose()
  }

  // Keep handleCloseRef in sync so auto-close timer always calls the latest version
  handleCloseRef.current = handleClose

  // Clean up auto-close timer on unmount
  useEffect(() => {
    return () => {
      if (autoCloseRef.current) clearTimeout(autoCloseRef.current)
    }
  }, [])

  // Fetch locales when modal opens
  useEffect(() => {
    if (open && locales.length === 0) {
      fetchLocales()
    }
  }, [open, locales.length, fetchLocales])

  // ─── Render Step ─────────────────────────────────────────

  const renderStep = () => {
    switch (currentStep) {
      case 'language':
        return (
          <LanguageStep
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            locales={locales}
            loading={loadingLocales}
            error={localeError}
          />
        )
      case 'script':
        return (
          <ScriptStep
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            loading={loadingScript}
            error={scriptError}
            onRegenerate={fetchScript}
          />
        )
      case 'avatar':
        return (
          <AvatarStep
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            avatars={avatars}
            loading={loadingAvatars}
            error={avatarError}
          />
        )
      case 'settings':
        return (
          <SettingsStep
            wizardData={wizardData}
            updateWizardData={updateWizardData}
          />
        )
      case 'background':
        return (
          <BackgroundStep
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            uploading={uploadingBackground}
            error={backgroundError}
            onUpload={uploadBackground}
          />
        )
      case 'voice':
        return (
          <VoiceStep
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            voices={voices}
            loading={loadingVoices}
            error={voiceError}
            onGenderChange={(gender) => {
              updateWizardData({ gender, voiceId: null })
              fetchVoices(gender)
            }}
          />
        )
      case 'generate':
        return (
          <GenerateStep
            wizardData={wizardData}
            articleTitle={articleTitle}
            generating={generatingVideo}
            polling={pollingVideo}
            pollingStartTime={pollingStartTime}
            saving={savingToDb}
            error={videoError}
            result={videoResult}
            onGenerate={generateVideo}
            saveError={saveError}
            onRetrySave={handleRetrySave}
            generatedVideoUrl={generatedVideoUrl}
          />
        )
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col p-0 gap-0">
        {/* Header */}
        <DialogHeader className="px-6 pt-6 pb-4 border-b">
          <div className="flex items-center justify-between">
            <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold">
              Generate Video
            </DialogTitle>
            <DialogDescription className="sr-only">
              Step-by-step wizard to generate an AI avatar video
            </DialogDescription>
          </div>

          {/* Step Indicators */}
          <div className="flex items-center gap-2 pt-3">
            {WIZARD_STEPS.map((step, i) => (
              <div key={step} className="flex items-center gap-2">
                <button
                  onClick={() => i <= currentStepIndex && setCurrentStep(step)}
                  disabled={i > currentStepIndex}
                  className={cn(
                    'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-colors',
                    i === currentStepIndex
                      ? 'bg-primary text-white'
                      : i < currentStepIndex
                        ? 'bg-primary/10 text-primary cursor-pointer hover:bg-primary/20'
                        : 'bg-muted text-muted-foreground'
                  )}
                >
                  <span className="w-4 h-4 flex items-center justify-center rounded-full bg-white/20 text-[10px] font-bold">
                    {i + 1}
                  </span>
                  <span className="hidden sm:inline">{WIZARD_STEP_LABELS[step]}</span>
                </button>
                {i < WIZARD_STEPS.length - 1 && (
                  <div className={cn('w-4 h-px', i < currentStepIndex ? 'bg-primary/30' : 'bg-border')} />
                )}
              </div>
            ))}
          </div>
        </DialogHeader>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">{renderStep()}</div>

        {/* Footer */}
        <div className="px-6 py-4 border-t flex items-center justify-between">
          <Button
            variant="ghost"
            onClick={currentStepIndex === 0 ? handleClose : goBack}
            disabled={generatingVideo || pollingVideo}
            className="gap-1"
          >
            {currentStepIndex === 0 ? (
              <>
                <X className="w-4 h-4" /> Cancel
              </>
            ) : (
              <>
                <ChevronLeft className="w-4 h-4" /> Back
              </>
            )}
          </Button>

          {currentStep !== 'generate' && (
            <Button
              onClick={goNext}
              disabled={!canGoNext()}
              className="gap-1 bg-primary hover:bg-primary/85"
            >
              Next <ChevronRight className="w-4 h-4" />
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
