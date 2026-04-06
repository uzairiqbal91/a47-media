'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Instagram, Linkedin, Twitter, Facebook, Music2, ChevronRight, ChevronLeft, Image, Video, Upload, X, Loader2, Film, Check, Sparkles } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import type { SocialPlatform, SocialContentType, SocialPostConfig, VideoScript, ModelAppearance, AppearanceSuggestions } from '@/types/wizard'
import { SOCIAL_POST_TYPES } from '@/types/wizard'

interface SocialPostInputPanelProps {
  onSubmit: (config: SocialPostConfig) => void
}

const MAX_TOPIC_LENGTH = 500
const MAX_DIRECTION_LENGTH = 1000
const MAX_PRODUCT_IMAGES = 5
const MAX_VIDEO_SIZE_MB = 50
const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm']

/** Video creation sub-steps: input → scripts → appearance → submit */
type VideoStep = 'input' | 'scripts' | 'appearance'

const PLATFORMS: { value: SocialPlatform; label: string; icon: typeof Instagram; color: string }[] = [
  { value: 'instagram', label: 'Instagram', icon: Instagram, color: 'text-pink-500' },
  { value: 'linkedin', label: 'LinkedIn', icon: Linkedin, color: 'text-blue-600' },
  { value: 'x', label: 'X (Twitter)', icon: Twitter, color: 'text-foreground' },
  { value: 'facebook', label: 'Facebook', icon: Facebook, color: 'text-blue-500' },
  { value: 'tiktok', label: 'TikTok', icon: Music2, color: 'text-foreground' },
]

export function SocialPostInputPanel({ onSubmit }: SocialPostInputPanelProps) {
  const [platform, setPlatform] = useState<SocialPlatform | null>(null)
  const [postType, setPostType] = useState<string | null>(null)
  const [topic, setTopic] = useState('')
  const [contentType, setContentType] = useState<SocialContentType>('image')
  const [creativeDirection, setCreativeDirection] = useState('')
  const [productImageUrls, setProductImageUrls] = useState<string[]>([])
  const [uploading, setUploading] = useState(false)
  const [brandSuggestions, setBrandSuggestions] = useState<{ label: string; prompt: string }[]>([])
  const [suggestionsLoading, setSuggestionsLoading] = useState(false)
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null)
  const [uploadedVideoName, setUploadedVideoName] = useState<string | null>(null)
  const [videoUploadProgress, setVideoUploadProgress] = useState<number | null>(null)
  const [videoUploadError, setVideoUploadError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)
  const suggestionsFetched = useRef(false)

  // ── Video multi-step state ──
  const [videoStep, setVideoStep] = useState<VideoStep>('input')
  const [scripts, setScripts] = useState<VideoScript[]>([])
  const [selectedScript, setSelectedScript] = useState<VideoScript | null>(null)
  const [appearanceSuggestions, setAppearanceSuggestions] = useState<AppearanceSuggestions | null>(null)
  const [scriptsLoading, setScriptsLoading] = useState(false)
  const [scriptsError, setScriptsError] = useState<string | null>(null)
  const [modelGender, setModelGender] = useState('')
  const [modelLook, setModelLook] = useState('')
  const [modelOutfit, setModelOutfit] = useState('')
  const [modelSetting, setModelSetting] = useState('')
  const [modelDetails, setModelDetails] = useState('')

  // Fetch brand-based creative direction suggestions on mount
  useEffect(() => {
    if (suggestionsFetched.current) return
    suggestionsFetched.current = true
    setSuggestionsLoading(true)

    fetch('/api/social-post/brand-suggestions')
      .then(res => res.ok ? res.json() : { suggestions: [] })
      .then(data => setBrandSuggestions(data.suggestions || []))
      .catch(() => {})
      .finally(() => setSuggestionsLoading(false))
  }, [])

  const trimmedTopic = topic.trim()
  const needsVideo = contentType === 'upload_video'
  const isVideoFlow = contentType === 'video'

  // For non-video flows, can submit directly. For video, handled by multi-step.
  const canSubmitDirect = platform && postType && trimmedTopic.length >= 3 && !uploading && (!needsVideo || !!uploadedVideoUrl) && !isVideoFlow
  const canGenerateScripts = platform && postType && trimmedTopic.length >= 3 && !uploading && !scriptsLoading

  const handlePlatformSelect = useCallback((p: SocialPlatform) => {
    setPlatform(p)
    setPostType(null)
  }, [])

  // Reset video step state when content type changes
  const resetVideoSteps = useCallback(() => {
    setVideoStep('input')
    setScripts([])
    setSelectedScript(null)
    setAppearanceSuggestions(null)
    setScriptsError(null)
    setModelGender('')
    setModelLook('')
    setModelOutfit('')
    setModelSetting('')
    setModelDetails('')
  }, [])

  const handleDirectSubmit = useCallback(() => {
    if (!canSubmitDirect || !platform || !postType) return
    onSubmit({
      platform,
      postType,
      topic: trimmedTopic,
      contentType,
      creativeDirection: creativeDirection.trim() || undefined,
      productImageUrls: productImageUrls.length > 0 ? productImageUrls : undefined,
      uploadedVideoUrl: uploadedVideoUrl || undefined,
    })
  }, [canSubmitDirect, platform, postType, trimmedTopic, contentType, creativeDirection, productImageUrls, uploadedVideoUrl, onSubmit])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (isVideoFlow) {
        if (videoStep === 'input') handleGenerateScripts()
      } else {
        handleDirectSubmit()
      }
    }
  }

  // ── Generate video scripts ──
  const handleGenerateScripts = useCallback(async () => {
    if (!canGenerateScripts || !platform || !postType) return
    setScriptsLoading(true)
    setScriptsError(null)

    try {
      const res = await fetch('/api/social-post/generate-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform,
          postType,
          topic: trimmedTopic,
          creativeDirection: creativeDirection.trim() || undefined,
        }),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({ error: 'Failed to generate scripts' }))
        throw new Error(errData.error || `Script generation failed (${res.status})`)
      }

      const data = await res.json()
      if (!data.success || !data.scripts?.length) {
        throw new Error('No scripts returned')
      }

      setScripts(data.scripts)
      setAppearanceSuggestions(data.appearanceSuggestions || null)

      // Pre-fill appearance with first suggestion
      const sug = data.appearanceSuggestions as AppearanceSuggestions | null
      if (sug) {
        if (sug.genderOptions?.[0]) setModelGender(sug.genderOptions[0])
        if (sug.lookOptions?.[0]) setModelLook(sug.lookOptions[0])
        if (sug.outfitSuggestions?.[0]) setModelOutfit(sug.outfitSuggestions[0])
        if (sug.settingSuggestions?.[0]) setModelSetting(sug.settingSuggestions[0])
      }

      setVideoStep('scripts')
    } catch (err) {
      console.error('Script generation failed:', err)
      setScriptsError(err instanceof Error ? err.message : 'Failed to generate scripts')
    } finally {
      setScriptsLoading(false)
    }
  }, [canGenerateScripts, platform, postType, trimmedTopic, creativeDirection])

  // ── Select script and go to appearance ──
  const handleScriptSelect = useCallback((script: VideoScript) => {
    setSelectedScript(script)
    setVideoStep('appearance')
  }, [])

  // ── Final video submit with script + appearance ──
  const handleVideoSubmit = useCallback(() => {
    if (!platform || !postType || !selectedScript) return

    const appearance: ModelAppearance = {
      gender: modelGender,
      look: modelLook,
      outfit: modelOutfit,
      setting: modelSetting,
      additionalDetails: modelDetails.trim() || undefined,
    }

    onSubmit({
      platform,
      postType,
      topic: trimmedTopic,
      contentType: 'video',
      creativeDirection: creativeDirection.trim() || undefined,
      productImageUrls: productImageUrls.length > 0 ? productImageUrls : undefined,
      videoScript: selectedScript,
      modelAppearance: appearance,
    })
  }, [platform, postType, selectedScript, modelGender, modelLook, modelOutfit, modelSetting, modelDetails, trimmedTopic, creativeDirection, productImageUrls, onSubmit])

  const handleFileUpload = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const remaining = MAX_PRODUCT_IMAGES - productImageUrls.length
    if (remaining <= 0) return

    const toUpload = Array.from(files).slice(0, remaining)
    setUploading(true)

    try {
      for (const file of toUpload) {
        if (!file.type.startsWith('image/')) continue

        const formData = new FormData()
        formData.append('file', file)

        const res = await fetch('/api/ai-images/upload-reference', {
          method: 'POST',
          body: formData,
        })

        if (!res.ok) {
          console.error('Upload failed:', res.status)
          continue
        }

        const data = await res.json()
        if (data.url) {
          setProductImageUrls(prev => [...prev, data.url])
        }
      }
    } catch (err) {
      console.error('Product image upload failed:', err)
    } finally {
      setUploading(false)
    }
  }, [productImageUrls.length])

  const removeProductImage = useCallback((index: number) => {
    setProductImageUrls(prev => prev.filter((_, i) => i !== index))
  }, [])

  const handleVideoUpload = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const file = files[0]

    if (!ALLOWED_VIDEO_TYPES.includes(file.type)) {
      setVideoUploadError('Please upload an MP4, MOV, or WebM file.')
      return
    }
    if (file.size > MAX_VIDEO_SIZE_MB * 1024 * 1024) {
      setVideoUploadError(`File too large. Maximum size: ${MAX_VIDEO_SIZE_MB}MB`)
      return
    }

    setUploading(true)
    setVideoUploadError(null)
    setVideoUploadProgress(0)

    try {
      const res = await fetch('/api/social-post/upload-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          fileType: file.type,
          fileSize: file.size,
        }),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({ error: 'Upload failed' }))
        throw new Error(errData.error || `Upload failed (${res.status})`)
      }

      const { token, publicUrl, storagePath } = await res.json()

      setVideoUploadProgress(10)
      const supabase = createClient()
      const { error: uploadError } = await supabase.storage
        .from('ai_videos')
        .uploadToSignedUrl(storagePath, token, file, {
          contentType: file.type,
        })

      if (uploadError) {
        throw new Error(uploadError.message || 'Upload to storage failed')
      }

      setVideoUploadProgress(100)
      setUploadedVideoUrl(publicUrl)
      setUploadedVideoName(file.name)
    } catch (err) {
      console.error('Video upload failed:', err)
      setVideoUploadError(err instanceof Error ? err.message : 'Upload failed')
      setVideoUploadProgress(null)
    } finally {
      setUploading(false)
    }
  }, [])

  const removeUploadedVideo = useCallback(() => {
    setUploadedVideoUrl(null)
    setUploadedVideoName(null)
    setVideoUploadProgress(null)
    setVideoUploadError(null)
  }, [])

  const postTypes = platform ? SOCIAL_POST_TYPES[platform] : []

  // ── Video Step: Script Selection ──
  if (isVideoFlow && videoStep === 'scripts') {
    return (
      <div className="space-y-5">
        <div>
          <button
            onClick={() => setVideoStep('input')}
            className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground font-sans mb-3 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            Back to input
          </button>
          <h3 className="text-lg font-bold text-foreground font-display mb-1">
            Choose a Video Concept
          </h3>
          <p className="text-sm text-muted-foreground font-sans">
            Select the script that best matches your vision. Each concept will be used to generate your video.
          </p>
        </div>

        <div className="space-y-3">
          {scripts.map((script, idx) => {
            const labels = ['Safe & Classic', 'Trendy & Engaging', 'Bold & Creative']
            return (
              <button
                key={script.id}
                onClick={() => handleScriptSelect(script)}
                className="w-full text-left rounded-xl border-2 border-border hover:border-primary p-4 transition-all hover:bg-primary/5 group"
              >
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0 text-sm font-bold text-primary font-sans group-hover:bg-primary/20 transition-colors">
                    {idx + 1}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h4 className="text-sm font-bold text-foreground font-sans">
                        {script.title}
                      </h4>
                      <span className="text-[10px] font-sans font-medium bg-muted text-muted-foreground px-1.5 py-0.5 rounded-full">
                        {labels[idx] || `Option ${idx + 1}`}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground font-sans leading-relaxed">
                      {script.description}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary flex-shrink-0 mt-1 transition-colors" />
                </div>
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  // ── Video Step: Model Appearance ──
  if (isVideoFlow && videoStep === 'appearance' && selectedScript) {
    const sug = appearanceSuggestions
    return (
      <div className="space-y-5">
        <div>
          <button
            onClick={() => setVideoStep('scripts')}
            className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground font-sans mb-3 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            Back to scripts
          </button>
          <h3 className="text-lg font-bold text-foreground font-display mb-1">
            Model Appearance
          </h3>
          <p className="text-sm text-muted-foreground font-sans">
            Configure the model&apos;s look for your video. Suggestions are based on your brand identity.
          </p>
        </div>

        {/* Selected script summary */}
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <div className="flex items-center gap-2 mb-1">
            <Sparkles className="w-3.5 h-3.5 text-primary" />
            <span className="text-xs font-semibold text-primary font-sans">Selected Script</span>
          </div>
          <p className="text-sm font-medium text-foreground font-sans">{selectedScript.title}</p>
        </div>

        {/* Gender */}
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
            Gender
          </label>
          <div className="flex flex-wrap gap-2">
            {(sug?.genderOptions || ['Female', 'Male']).map((opt) => (
              <button
                key={opt}
                onClick={() => setModelGender(opt)}
                className={`px-4 py-2 rounded-lg border text-sm font-sans font-medium transition-all ${
                  modelGender === opt
                    ? 'border-primary bg-primary/5 text-foreground ring-1 ring-primary/30'
                    : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
                }`}
              >
                {modelGender === opt && <Check className="w-3.5 h-3.5 inline mr-1.5" />}
                {opt}
              </button>
            ))}
          </div>
        </div>

        {/* Look / Style */}
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
            Look / Style
          </label>
          {sug?.lookOptions && sug.lookOptions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {sug.lookOptions.map((opt) => (
                <button
                  key={opt}
                  onClick={() => setModelLook(opt)}
                  className={`text-xs font-sans font-medium px-2.5 py-1 rounded-md transition-colors ${
                    modelLook === opt
                      ? 'bg-primary text-white'
                      : 'bg-primary/10 text-primary hover:bg-primary/20'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
          <input
            type="text"
            value={modelLook}
            onChange={(e) => setModelLook(e.target.value)}
            placeholder="e.g. Elegant & Polished, Casual Chic"
            className="w-full px-4 py-2.5 rounded-lg border bg-background text-foreground placeholder:text-muted-foreground text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          />
        </div>

        {/* Outfit */}
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
            Outfit
          </label>
          {sug?.outfitSuggestions && sug.outfitSuggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {sug.outfitSuggestions.map((opt) => (
                <button
                  key={opt}
                  onClick={() => setModelOutfit(opt)}
                  className={`text-xs font-sans font-medium px-2.5 py-1 rounded-md transition-colors ${
                    modelOutfit === opt
                      ? 'bg-primary text-white'
                      : 'bg-primary/10 text-primary hover:bg-primary/20'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
          <input
            type="text"
            value={modelOutfit}
            onChange={(e) => setModelOutfit(e.target.value)}
            placeholder="e.g. Summer floral midi dress, Black sequin evening gown"
            className="w-full px-4 py-2.5 rounded-lg border bg-background text-foreground placeholder:text-muted-foreground text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          />
        </div>

        {/* Setting / Environment */}
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
            Setting / Environment
          </label>
          {sug?.settingSuggestions && sug.settingSuggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {sug.settingSuggestions.map((opt) => (
                <button
                  key={opt}
                  onClick={() => setModelSetting(opt)}
                  className={`text-xs font-sans font-medium px-2.5 py-1 rounded-md transition-colors ${
                    modelSetting === opt
                      ? 'bg-primary text-white'
                      : 'bg-primary/10 text-primary hover:bg-primary/20'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
          <input
            type="text"
            value={modelSetting}
            onChange={(e) => setModelSetting(e.target.value)}
            placeholder="e.g. Modern showroom, Outdoor terrace, Urban street"
            className="w-full px-4 py-2.5 rounded-lg border bg-background text-foreground placeholder:text-muted-foreground text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          />
        </div>

        {/* Additional Details */}
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-1 block">
            Additional Details <span className="text-muted-foreground font-normal">(optional)</span>
          </label>
          <input
            type="text"
            value={modelDetails}
            onChange={(e) => setModelDetails(e.target.value)}
            placeholder="e.g. Hair up, gold accessories, warm lighting"
            className="w-full px-4 py-2.5 rounded-lg border bg-background text-foreground placeholder:text-muted-foreground text-sm font-sans focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          />
        </div>

        {/* Product Images — strongly recommended for realistic video */}
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-1 block">
            Product Images <span className="text-primary font-normal">(recommended)</span>
          </label>
          <p className="text-xs text-muted-foreground font-sans mb-1">
            Upload real product photos for the model to wear in the video.
          </p>
          {productImageUrls.length === 0 && (
            <p className="text-xs text-amber-600 dark:text-amber-400 font-sans mb-2">
              Uploading real photos makes the video look much more realistic and less AI-generated.
            </p>
          )}

          {productImageUrls.length < MAX_PRODUCT_IMAGES && (
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="w-full border-2 border-dashed border-border rounded-lg p-4 flex flex-col items-center gap-2 hover:border-primary/40 hover:bg-muted/30 transition-all disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="w-5 h-5 text-primary animate-spin" />
              ) : (
                <Upload className="w-5 h-5 text-muted-foreground" />
              )}
              <span className="text-xs text-muted-foreground font-sans">
                {uploading ? 'Uploading...' : `Click to upload (max ${MAX_PRODUCT_IMAGES})`}
              </span>
            </button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            onChange={(e) => handleFileUpload(e.target.files)}
            className="hidden"
          />

          {productImageUrls.length > 0 && (
            <div className="flex gap-2 mt-2 flex-wrap">
              {productImageUrls.map((url, idx) => (
                <div key={idx} className="relative group w-16 h-16 rounded-lg overflow-hidden border border-border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`Product ${idx + 1}`} className="w-full h-full object-cover" />
                  <button
                    onClick={() => removeProductImage(idx)}
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <X className="w-2.5 h-2.5 text-white" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <Button
          variant="default"
          onClick={handleVideoSubmit}
          disabled={!modelGender || !modelLook || !modelOutfit || !modelSetting}
          className="w-full"
          size="lg"
        >
          Generate Video + Captions
          <ChevronRight className="w-4 h-4 ml-1" />
        </Button>
      </div>
    )
  }

  // ── Default: Input Step (for all content types, and video step 'input') ──
  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h3 className="text-lg font-bold text-foreground font-display mb-1">
          Create Social Post
        </h3>
        <p className="text-sm text-muted-foreground font-sans">
          Choose a platform, post type, and describe what you want to post about. We&apos;ll use your brand voice and knowledge to generate optimized content.
        </p>
      </div>

      {/* Platform Selection */}
      <div>
        <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
          Platform
        </label>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {PLATFORMS.map((p) => {
            const Icon = p.icon
            const isSelected = platform === p.value
            return (
              <button
                key={p.value}
                onClick={() => handlePlatformSelect(p.value)}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-sm font-sans font-medium transition-all ${
                  isSelected
                    ? 'border-primary bg-primary/5 text-foreground ring-1 ring-primary/30'
                    : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
                }`}
              >
                <Icon className={`w-4 h-4 ${isSelected ? p.color : 'text-muted-foreground'}`} />
                {p.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Post Type Selection */}
      {platform && (
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
            Post Type
          </label>
          <div className="flex flex-wrap gap-2">
            {postTypes.map((pt) => (
              <button
                key={pt.value}
                onClick={() => setPostType(pt.value)}
                className={`px-3 py-1.5 rounded-full text-sm font-sans font-medium transition-all ${
                  postType === pt.value
                    ? 'bg-primary text-white'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground'
                }`}
              >
                {pt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Content Type Toggle */}
      {platform && postType && (
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
            Content Type
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => { setContentType('image'); removeUploadedVideo(); resetVideoSteps() }}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 text-sm font-sans font-medium transition-all ${
                contentType === 'image'
                  ? 'border-primary bg-primary text-white'
                  : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
              }`}
            >
              <Image className="w-4 h-4" />
              Image Post
            </button>
            <button
              onClick={() => { setContentType('video'); removeUploadedVideo(); resetVideoSteps() }}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 text-sm font-sans font-medium transition-all ${
                contentType === 'video'
                  ? 'border-primary bg-primary text-white'
                  : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
              }`}
            >
              <Video className="w-4 h-4" />
              Video Reel
            </button>
            <button
              onClick={() => { setContentType('upload_video'); resetVideoSteps() }}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 text-sm font-sans font-medium transition-all ${
                contentType === 'upload_video'
                  ? 'border-primary bg-primary text-white'
                  : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
              }`}
            >
              <Film className="w-4 h-4" />
              Upload Own Video
            </button>
          </div>
          {contentType === 'video' && (
            <div className="mt-2 rounded-lg border border-primary/20 bg-primary/5 p-2.5">
              <p className="text-xs font-semibold text-primary font-sans mb-1">Video Creation Flow (3 steps):</p>
              <div className="flex items-center gap-1.5 text-[11px] text-primary/70 font-sans">
                <span className="bg-primary text-white w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">1</span>
                <span>Script Options</span>
                <ChevronRight className="w-3 h-3" />
                <span className="bg-primary/20 text-primary w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">2</span>
                <span>Model Look</span>
                <ChevronRight className="w-3 h-3" />
                <span className="bg-primary/20 text-primary w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">3</span>
                <span>Generate</span>
              </div>
            </div>
          )}
          {contentType === 'upload_video' && (
            <p className="text-xs text-muted-foreground font-sans mt-1.5">
              Upload your own filmed video. We&apos;ll generate optimized captions and hashtags using your brand voice.
            </p>
          )}
        </div>
      )}

      {/* Video Upload Area (for Upload Own Video) */}
      {platform && postType && contentType === 'upload_video' && (
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-1 block">
            Your Video
          </label>
          <p className="text-xs text-muted-foreground font-sans mb-2">
            MP4, MOV, or WebM up to {MAX_VIDEO_SIZE_MB}MB.
          </p>

          {!uploadedVideoUrl ? (
            <>
              <button
                onClick={() => videoInputRef.current?.click()}
                disabled={uploading}
                className="w-full border-2 border-dashed border-border rounded-lg p-6 flex flex-col items-center gap-2 hover:border-primary/40 hover:bg-muted/30 transition-all disabled:opacity-50"
              >
                {uploading ? (
                  <>
                    <Loader2 className="w-6 h-6 text-primary animate-spin" />
                    <span className="text-sm font-medium text-foreground font-sans">
                      Uploading...
                    </span>
                    {videoUploadProgress !== null && (
                      <div className="w-full max-w-48 bg-muted rounded-full h-1.5 mt-1">
                        <div
                          className="bg-primary h-1.5 rounded-full transition-all"
                          style={{ width: `${videoUploadProgress}%` }}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <Upload className="w-6 h-6 text-muted-foreground" />
                    <span className="text-sm font-medium text-foreground font-sans">
                      Click to upload video
                    </span>
                    <span className="text-xs text-muted-foreground font-sans">
                      or drag and drop
                    </span>
                  </>
                )}
              </button>

              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/quicktime,video/webm"
                onChange={(e) => handleVideoUpload(e.target.files)}
                className="hidden"
              />

              {videoUploadError && (
                <p className="text-xs text-red-500 font-sans mt-1.5">
                  {videoUploadError}
                </p>
              )}
            </>
          ) : (
            <div className="rounded-lg border border-border bg-muted/30 p-3 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                <Film className="w-5 h-5 text-primary" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground font-sans truncate">
                  {uploadedVideoName}
                </p>
                <p className="text-xs text-green-600 font-sans">Uploaded successfully</p>
              </div>
              <button
                onClick={removeUploadedVideo}
                className="p-1 rounded hover:bg-muted transition-colors flex-shrink-0"
                title="Remove video"
              >
                <X className="w-4 h-4 text-muted-foreground" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Topic Input */}
      {platform && postType && (
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
            What should this post be about?
          </label>
          <textarea
            value={topic}
            onChange={(e) => setTopic(e.target.value.slice(0, MAX_TOPIC_LENGTH))}
            onKeyDown={handleKeyDown}
            placeholder='e.g. "Our Q1 product launch results" or "Industry trend commentary on AI in retail"'
            className="w-full h-24 px-4 py-3 rounded-lg border bg-background text-foreground placeholder:text-muted-foreground text-sm font-sans resize-none focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
            autoFocus
          />
          <div className="flex items-center justify-between mt-1">
            <span className="text-xs text-muted-foreground font-sans">
              {trimmedTopic.length}/{MAX_TOPIC_LENGTH}
            </span>
            <span className="text-xs text-muted-foreground font-sans">
              Brand voice &amp; knowledge used automatically
            </span>
          </div>
        </div>
      )}

      {/* Creative Direction (optional) with brand-based suggestions */}
      {platform && postType && (
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-1 block">
            Creative Direction <span className="text-muted-foreground font-normal">(optional)</span>
          </label>
          <p className="text-xs text-muted-foreground font-sans mb-2">
            Click a suggestion from your brand knowledge or write your own.
          </p>

          {/* Brand-based suggestion chips */}
          {brandSuggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {brandSuggestions.map((s, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setCreativeDirection(prev => {
                      const sep = prev.trim() ? '. ' : ''
                      return (prev.trim() + sep + s.prompt).slice(0, MAX_DIRECTION_LENGTH)
                    })
                  }}
                  className="inline-flex items-center gap-1 text-xs font-sans font-medium bg-primary/10 text-primary hover:bg-primary/20 px-2 py-1 rounded-md transition-colors"
                  title={s.prompt}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-primary/50 flex-shrink-0" />
                  {s.label}
                </button>
              ))}
            </div>
          )}
          {suggestionsLoading && (
            <div className="flex items-center gap-2 mb-2">
              <Loader2 className="w-3 h-3 text-muted-foreground animate-spin" />
              <span className="text-xs text-muted-foreground font-sans">Loading brand suggestions...</span>
            </div>
          )}

          <textarea
            value={creativeDirection}
            onChange={(e) => setCreativeDirection(e.target.value.slice(0, MAX_DIRECTION_LENGTH))}
            placeholder='e.g. "Outdoor setting, model wearing our summer collection, golden hour lighting, beach environment"'
            className="w-full h-20 px-4 py-3 rounded-lg border bg-background text-foreground placeholder:text-muted-foreground text-sm font-sans resize-none focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          />
          <div className="flex items-center justify-between mt-1">
            <span className="text-xs text-muted-foreground font-sans">
              {creativeDirection.length}/{MAX_DIRECTION_LENGTH}
            </span>
            {creativeDirection.length > 0 && (
              <button
                type="button"
                onClick={() => setCreativeDirection('')}
                className="text-xs text-muted-foreground hover:text-foreground font-sans transition-colors"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* Product Image Upload (for image and video — not upload_video) */}
      {platform && postType && contentType !== 'upload_video' && (
        <div>
          <label className="text-sm font-semibold text-foreground font-sans mb-1 block">
            Product Images {contentType === 'video' ? <span className="text-primary font-normal">(recommended for realistic video)</span> : <span className="text-muted-foreground font-normal">(optional)</span>}
          </label>
          <p className="text-xs text-muted-foreground font-sans mb-2">
            {contentType === 'video'
              ? 'Upload real product photos — the model will wear these in the video. Makes the video look much more realistic.'
              : 'Upload product photos as reference for the generated visual.'}
          </p>

          {productImageUrls.length < MAX_PRODUCT_IMAGES && (
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="w-full border-2 border-dashed border-border rounded-lg p-4 flex flex-col items-center gap-2 hover:border-primary/40 hover:bg-muted/30 transition-all disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="w-5 h-5 text-primary animate-spin" />
              ) : (
                <Upload className="w-5 h-5 text-muted-foreground" />
              )}
              <span className="text-xs text-muted-foreground font-sans">
                {uploading ? 'Uploading...' : `Click to upload (max ${MAX_PRODUCT_IMAGES})`}
              </span>
            </button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            onChange={(e) => handleFileUpload(e.target.files)}
            className="hidden"
          />

          {productImageUrls.length > 0 && (
            <div className="flex gap-2 mt-2 flex-wrap">
              {productImageUrls.map((url, idx) => (
                <div key={idx} className="relative group w-16 h-16 rounded-lg overflow-hidden border border-border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`Product ${idx + 1}`} className="w-full h-full object-cover" />
                  <button
                    onClick={() => removeProductImage(idx)}
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/60 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <X className="w-2.5 h-2.5 text-white" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Script generation error */}
      {scriptsError && (
        <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900/50 p-3">
          <p className="text-sm text-red-600 dark:text-red-400 font-sans">{scriptsError}</p>
        </div>
      )}

      {/* Submit */}
      {isVideoFlow ? (
        <Button
          variant="default"
          onClick={handleGenerateScripts}
          disabled={!canGenerateScripts}
          className="w-full bg-primary hover:bg-primary/90"
          size="lg"
        >
          {scriptsLoading ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Generating Scripts...
            </>
          ) : (
            <>
              <Video className="w-4 h-4 mr-1" />
              Step 1: Generate Script Options
              <Sparkles className="w-4 h-4 ml-1" />
            </>
          )}
        </Button>
      ) : (
        <Button
          variant="default"
          onClick={handleDirectSubmit}
          disabled={!canSubmitDirect}
          className="w-full"
          size="lg"
        >
          {contentType === 'upload_video' ? 'Generate Captions' : 'Generate Post'}
          <ChevronRight className="w-4 h-4 ml-1" />
        </Button>
      )}
    </div>
  )
}
