'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { ChevronRight, ChevronLeft, Image, Video, Upload, X, Loader2, Check, Sparkles, LayoutGrid } from 'lucide-react'
import { TemplatePicker } from '@/components/carousel-editor/TemplatePicker'
import type { SocialPlatform, SocialContentType, SocialPostConfig, VideoScript, ModelAppearance, AppearanceSuggestions } from '@/types/wizard'

interface SocialPostInputPanelProps {
  onSubmit: (config: SocialPostConfig) => void
}

const MAX_TOPIC_LENGTH = 500
const MAX_DIRECTION_LENGTH = 1000
const MAX_PRODUCT_IMAGES = 5

/** Video creation sub-steps: input → scripts → appearance → submit */
type VideoStep = 'input' | 'scripts' | 'appearance'


export function SocialPostInputPanel({ onSubmit }: SocialPostInputPanelProps) {
  // Defaults — platform/postType hidden from UI, used internally for API
  const platform: SocialPlatform = 'instagram'
  const postType = 'caption'
  const [topic, setTopic] = useState('')
  const [contentType, setContentType] = useState<SocialContentType>('image')
  const [creativeDirection, setCreativeDirection] = useState('')
  const [productImageUrls, setProductImageUrls] = useState<string[]>([])
  const [uploading, setUploading] = useState(false)
  const [brandSuggestions, setBrandSuggestions] = useState<{ label: string; prompt: string }[]>([])
  const [suggestionsLoading, setSuggestionsLoading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const suggestionsFetched = useRef(false)

  // ── Video multi-step state ──
  const [videoStep, setVideoStep] = useState<VideoStep>('input')
  const [scripts, setScripts] = useState<VideoScript[]>([])
  const [selectedScript, setSelectedScript] = useState<VideoScript | null>(null)
  const [appearanceSuggestions, setAppearanceSuggestions] = useState<AppearanceSuggestions | null>(null)
  const [scriptsLoading, setScriptsLoading] = useState(false)
  const [scriptsError, setScriptsError] = useState<string | null>(null)
  const [selectedScriptId, setSelectedScriptId] = useState<string | null>(null)
  const [modelAppearance, setModelAppearance] = useState({ gender: '', look: '', outfit: '', setting: '', details: '' })
  const updateAppearance = useCallback((field: string, value: string) => {
    setModelAppearance(prev => ({ ...prev, [field]: value }))
  }, [])

  // ── Carousel state ──
  const [carouselTemplateId, setCarouselTemplateId] = useState<string | null>(null)
  const isManualTemplateRef = useRef(false) // true if user picked from TemplatePicker
  const [carouselSlideCount, setCarouselSlideCount] = useState<number>(5)
  // Always use AI to generate carousel images — when product images are uploaded,
  // they're passed as reference so Seedream generates images featuring the exact same product
  const carouselImageMode = 'ai' as const

  // Derive text mode from template selection — no separate toggle needed
  const carouselTextMode = carouselTemplateId ? 'with_text' : 'no_text' as const

  // Fetch brand-based creative direction suggestions on mount
  useEffect(() => {
    if (suggestionsFetched.current) return
    suggestionsFetched.current = true
    setSuggestionsLoading(true)

    fetch('/api/social-post/brand-suggestions')
      .then(res => res.ok ? res.json() : { suggestions: [] })
      .then(data => setBrandSuggestions(data.suggestions || []))
      .catch(() => { })
      .finally(() => setSuggestionsLoading(false))
  }, [])

  const trimmedTopic = topic.trim()
  const isVideoFlow = contentType === 'video'
  const isImageFlow = contentType === 'image'
  const isCarouselFlow = contentType === 'carousel'
  const isMultiStepFlow = isVideoFlow || isImageFlow || isCarouselFlow  // All use idea selection

  const canGenerateScripts = trimmedTopic.length >= 3 && !uploading && !scriptsLoading


  // Reset video step state when content type changes
  const resetVideoSteps = useCallback(() => {
    setVideoStep('input')
    setScripts([])
    setSelectedScript(null)
    setAppearanceSuggestions(null)
    setScriptsError(null)
    setSelectedScriptId(null)
    setModelAppearance({ gender: '', look: '', outfit: '', setting: '', details: '' })
    setCarouselTemplateId(null)
    setCarouselSlideCount(5)
  }, [])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (videoStep === 'input') handleGenerateScripts()
    }
  }

  // ── Generate scripts/ideas ──
  const handleGenerateScripts = useCallback(async () => {
    if (!canGenerateScripts) return
    setScriptsLoading(true)
    setScriptsError(null)

    console.log(`[SocialPost UI] Generating scripts: contentType=${contentType}, platform=${platform}, postType=${postType}, productImages=${productImageUrls.length}`)

    try {
      // Build the script generation promise
      const scriptPromise = fetch('/api/social-post/generate-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform,
          postType,
          topic: trimmedTopic,
          creativeDirection: creativeDirection.trim() || undefined,
          contentType,
          hasProductImages: productImageUrls.length > 0,
          productImageUrls: productImageUrls.length > 0 ? productImageUrls.slice(0, 3) : undefined,
          ...(isCarouselFlow ? { slideCount: carouselSlideCount } : {}),
        }),
      })

      // Auto-generate a FRESH template for carousel flow when user hasn't manually picked one.
      // Reset any previous auto-generated template so we always get a new one.
      if (isCarouselFlow && !isManualTemplateRef.current) {
        setCarouselTemplateId(null)
      }
      const shouldAutoGenTemplate = isCarouselFlow && !isManualTemplateRef.current
      const templatePromise = shouldAutoGenTemplate
        ? fetch('/api/social-post/generate-template', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) })
            .then(async (res) => {
              if (!res.ok) return null
              const data = await res.json()
              return data.templateId || null
            })
            .catch((err) => {
              console.error('[SocialPost UI] Auto-generate template failed (non-blocking):', err)
              return null
            })
        : Promise.resolve(null)

      // Run both in parallel
      const [res, autoTemplateId] = await Promise.all([scriptPromise, templatePromise])

      // Set auto-generated template (silently — no error if it failed)
      if (autoTemplateId) {
        setCarouselTemplateId(autoTemplateId)
        isManualTemplateRef.current = false
      }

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
        setModelAppearance({
          gender: sug.genderOptions?.[0] || '',
          look: sug.lookOptions?.[0] || '',
          outfit: sug.outfitSuggestions?.[0] || '',
          setting: sug.settingSuggestions?.[0] || '',
          details: '',
        })
      }

      setVideoStep('scripts')
    } catch (err) {
      console.error('Script generation failed:', err)
      setScriptsError(err instanceof Error ? err.message : 'Failed to generate scripts')
    } finally {
      setScriptsLoading(false)
    }
  }, [canGenerateScripts, platform, postType, trimmedTopic, creativeDirection, contentType, productImageUrls.length, isCarouselFlow, carouselSlideCount])

  // ── Select script and go to next step ──
  const handleScriptSelect = useCallback((script: VideoScript) => {
    setSelectedScript(script)
    setSelectedScriptId(script.id)
    if (contentType === 'image') {
      // Image flow: skip appearance, submit directly with selected concept
      onSubmit({
        platform,
        postType,
        topic: trimmedTopic,
        contentType: 'image',
        creativeDirection: creativeDirection.trim() || undefined,
        productImageUrls: productImageUrls.length > 0 ? productImageUrls : undefined,
        videoScript: script,
      })
    } else if (contentType === 'carousel') {
      // Carousel flow: skip appearance, submit with template + slide config
      // Text mode is derived: template selected → with_text, no template → no_text
      onSubmit({
        platform,
        postType,
        topic: trimmedTopic,
        contentType: 'carousel',
        creativeDirection: creativeDirection.trim() || undefined,
        productImageUrls: productImageUrls.length > 0 ? productImageUrls : undefined,
        videoScript: script,
        templateId: carouselTemplateId || undefined,
        slideCount: carouselSlideCount,
        carouselImageMode,
        carouselTextMode,
      })
    } else {
      // Video flow: go to appearance step
      setVideoStep('appearance')
    }
  }, [contentType, trimmedTopic, creativeDirection, productImageUrls, onSubmit, carouselTemplateId, carouselSlideCount, carouselImageMode, carouselTextMode])

  // ── Final video submit with script + appearance ──
  const handleVideoSubmit = useCallback(() => {
    if (!selectedScript) return

    const appearance: ModelAppearance = {
      gender: modelAppearance.gender,
      look: modelAppearance.look,
      outfit: modelAppearance.outfit,
      setting: modelAppearance.setting,
      additionalDetails: modelAppearance.details.trim() || undefined,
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
  }, [selectedScript, modelAppearance, trimmedTopic, creativeDirection, productImageUrls, onSubmit])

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

  // ── Step: Idea/Script Selection (for both image and video) ──
  if (isMultiStepFlow && videoStep === 'scripts') {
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
          <div className="flex items-center gap-2 mb-1">
            <h3 className="text-lg font-bold text-foreground font-display">
              {isCarouselFlow ? 'Choose a Carousel Concept' : isImageFlow ? 'Choose an Image Concept' : 'Choose a Video Concept'}
            </h3>
            <span className={`text-[10px] font-sans font-bold uppercase px-2 py-0.5 rounded-full ${isCarouselFlow ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : isImageFlow ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' : 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400'
              }`}>
              {isCarouselFlow ? 'Carousel' : isImageFlow ? 'Image' : 'Video'}
            </span>
          </div>
          <p className="text-sm text-muted-foreground font-sans">
            {isCarouselFlow
              ? `Select the concept for your ${carouselSlideCount}-slide carousel. Text content will be generated for each slide.`
              : isImageFlow
                ? 'Select the concept that best matches your vision. Your uploaded product will be used exactly as-is.'
                : 'Select the script that best matches your vision. Each concept will be used to generate your video.'}
          </p>
        </div>

        <div className="space-y-3">
          {scripts.map((script, idx) => {
            const labels = ['Safe & Classic', 'Trendy & Engaging', 'Bold & Creative']
            const isSelected = selectedScriptId === script.id
            const isDisabled = !!selectedScriptId
            return (
              <button
                key={script.id}
                onClick={() => handleScriptSelect(script)}
                disabled={isDisabled}
                className={`w-full text-left rounded-xl border-2 p-4 transition-all group ${isSelected
                    ? 'border-primary bg-primary/5'
                    : isDisabled
                      ? 'border-border opacity-50 cursor-not-allowed'
                      : 'border-border hover:border-primary hover:bg-primary/5'
                  }`}
              >
                <div className="flex items-start gap-3">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold font-sans transition-colors ${isSelected ? 'bg-primary text-white' : 'bg-primary/10 text-primary group-hover:bg-primary/20'
                    }`}>
                    {isSelected ? <Loader2 className="w-4 h-4 animate-spin" /> : idx + 1}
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
                  {isSelected ? (
                    <Loader2 className="w-4 h-4 text-primary animate-spin flex-shrink-0 mt-1" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary flex-shrink-0 mt-1 transition-colors" />
                  )}
                </div>
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  // ── Video Step: Model Appearance (video only) ──
  if (isVideoFlow && !isImageFlow && videoStep === 'appearance' && selectedScript) {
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
                onClick={() => updateAppearance('gender',opt)}
                className={`px-4 py-2 rounded-lg border text-sm font-sans font-medium transition-all ${modelAppearance.gender ===opt
                    ? 'border-primary bg-primary/5 text-foreground ring-1 ring-primary/30'
                    : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
                  }`}
              >
                {modelAppearance.gender ===opt && <Check className="w-3.5 h-3.5 inline mr-1.5" />}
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
                  onClick={() => updateAppearance('look', opt)}
                  className={`text-xs font-sans font-medium px-2.5 py-1 rounded-md transition-colors ${modelAppearance.look === opt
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
            value={modelAppearance.look}
            onChange={(e) => updateAppearance('look', e.target.value)}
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
                  onClick={() => updateAppearance('outfit', opt)}
                  className={`text-xs font-sans font-medium px-2.5 py-1 rounded-md transition-colors ${modelAppearance.outfit === opt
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
            value={modelAppearance.outfit}
            onChange={(e) => updateAppearance('outfit', e.target.value)}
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
                  onClick={() => updateAppearance('setting', opt)}
                  className={`text-xs font-sans font-medium px-2.5 py-1 rounded-md transition-colors ${modelAppearance.setting === opt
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
            value={modelAppearance.setting}
            onChange={(e) => updateAppearance('setting', e.target.value)}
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
            value={modelAppearance.details}
            onChange={(e) => updateAppearance('details', e.target.value)}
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
          disabled={!modelAppearance.gender || !modelAppearance.look || !modelAppearance.outfit || !modelAppearance.setting}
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
          Choose a content type and describe what you want to create. We&apos;ll use your brand voice and knowledge to generate optimized content.
        </p>
      </div>

      {/* Content Type Toggle */}
      <div>
        <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
          Content Type
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => { setContentType('image'); resetVideoSteps() }}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 text-sm font-sans font-medium transition-all ${contentType === 'image'
                ? 'border-primary bg-primary text-white'
                : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
              }`}
          >
            <Image className="w-4 h-4" />
            Image Post
          </button>
          <button
            onClick={() => { setContentType('video'); resetVideoSteps() }}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 text-sm font-sans font-medium transition-all ${contentType === 'video'
                ? 'border-primary bg-primary text-white'
                : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
              }`}
          >
            <Video className="w-4 h-4" />
            Video Reel
          </button>
          <button
            onClick={() => { setContentType('carousel'); resetVideoSteps() }}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 text-sm font-sans font-medium transition-all ${contentType === 'carousel'
                ? 'border-primary bg-primary text-white'
                : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
              }`}
          >
            <LayoutGrid className="w-4 h-4" />
            Carousel
          </button>
        </div>
        {contentType === 'image' && (
          <div className="mt-2 rounded-lg border border-primary/20 bg-primary/5 p-2.5">
            <p className="text-xs font-semibold text-primary font-sans mb-1">Image Creation Flow (2 steps):</p>
            <div className="flex items-center gap-1.5 text-[11px] text-primary/70 font-sans">
              <span className="bg-primary text-white w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">1</span>
              <span>Creative Ideas</span>
              <ChevronRight className="w-3 h-3" />
              <span className="bg-primary/20 text-primary w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">2</span>
              <span>Generate</span>
            </div>
          </div>
        )}
        {contentType === 'video' && (
          <div className="mt-2 rounded-lg border border-primary/20 bg-primary/5 p-2.5">
            <p className="text-xs font-semibold text-primary font-sans mb-1">Video Creation Flow (3 steps):</p>
            <div className="flex items-center gap-1.5 text-[11px] text-primary/70 font-sans">
              <span className="bg-primary text-white w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">1</span>
              <span>Script Options</span>
              <ChevronRight className="w-3 h-3" />
              <span className="bg-primary/20 text-primary w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">2</span>
              <span>Creative Idea</span>
              <ChevronRight className="w-3 h-3" />
              <span className="bg-primary/20 text-primary w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">3</span>
              <span>Generate</span>
            </div>
          </div>
        )}
        {contentType === 'carousel' && (
          <div className="mt-2 rounded-lg border border-primary/20 bg-primary/5 p-2.5">
            <p className="text-xs font-semibold text-primary font-sans mb-1">Carousel Creation Flow (2 steps):</p>
            <div className="flex items-center gap-1.5 text-[11px] text-primary/70 font-sans">
              <span className="bg-primary text-white w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">1</span>
              <span>Carousel Ideas</span>
              <ChevronRight className="w-3 h-3" />
              <span className="bg-primary/20 text-primary w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold">2</span>
              <span>Generate Carousel</span>
            </div>
          </div>
        )}
      </div>

      {/* Carousel config: slide count + template (optional) */}
      {isCarouselFlow && (
        <div className="space-y-4">
          {/* Slide Count */}
          <div>
            <label className="text-sm font-semibold text-foreground font-sans mb-2 block">
              Number of Slides
            </label>
            <div className="flex gap-2">
              {[3, 5, 7].map((count) => (
                <button
                  key={count}
                  onClick={() => setCarouselSlideCount(count)}
                  className={`flex-1 px-4 py-2.5 rounded-lg border-2 text-sm font-sans font-bold transition-all ${carouselSlideCount === count
                      ? 'border-primary bg-primary/5 text-foreground ring-1 ring-primary/30'
                      : 'border-border hover:border-primary/40 hover:bg-muted/50 text-muted-foreground'
                    }`}
                >
                  {count} slides
                </button>
              ))}
            </div>
          </div>

          {/* Template — optional. Selecting a template enables text overlay on slides. */}
          <div className="space-y-3">
            <div>
              <label className="text-sm font-semibold text-foreground font-sans mb-1 block">
                Template <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <p className="text-xs text-muted-foreground font-sans mb-2">
                {carouselTemplateId
                  ? 'Text will be overlaid on images using the selected template.'
                  : 'A branded template will be auto-generated when you generate ideas. Or pick a saved template below.'}
              </p>
            </div>

            {/* Saved templates */}
            <div>
              <label className="text-xs font-medium text-muted-foreground font-sans mb-1.5 block">
                Pick a saved template
              </label>
              <div className="rounded-lg border border-border max-h-48 overflow-y-auto">
                <TemplatePicker
                  currentTemplateId={carouselTemplateId || undefined}
                  onSelect={(id) => { setCarouselTemplateId(id); isManualTemplateRef.current = true }}
                />
              </div>
            </div>

            {carouselTemplateId && (
              <div className="flex items-center justify-between rounded-lg border border-green-200 dark:border-green-900/50 bg-green-50 dark:bg-green-950/20 px-3 py-2">
                <div className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-green-600 dark:text-green-400" />
                  <span className="text-xs font-medium text-green-700 dark:text-green-400 font-sans">Template selected — text will overlay images</span>
                </div>
                <button
                  onClick={() => { setCarouselTemplateId(null); isManualTemplateRef.current = false }}
                  className="text-xs text-green-600 dark:text-green-400 hover:text-green-800 dark:hover:text-green-300 font-sans font-medium transition-colors"
                >
                  Remove
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Topic Input */}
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

      {/* Creative Direction (optional) with brand-based suggestions */}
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

      {/* Product Image Upload */}
      <div>
        <label className="text-sm font-semibold text-foreground font-sans mb-1 block">
          Product Images {contentType === 'video' ? <span className="text-primary font-normal">(recommended for realistic video)</span> : contentType === 'carousel' ? <span className="text-primary font-normal">(for slide images)</span> : <span className="text-muted-foreground font-normal">(optional)</span>}
        </label>
        <p className="text-xs text-muted-foreground font-sans mb-2">
          {contentType === 'video'
            ? 'Upload real product photos — the model will wear these in the video. Makes the video look much more realistic.'
            : contentType === 'carousel'
              ? 'Upload your product photos. AI will generate unique slide images featuring your exact product in different scenes.'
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

      {/* Script generation error */}
      {scriptsError && (
        <div className="rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900/50 p-3">
          <p className="text-sm text-red-600 dark:text-red-400 font-sans">{scriptsError}</p>
        </div>
      )}

      {/* Submit */}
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
            {isCarouselFlow ? 'Generating Carousel Ideas...' : isImageFlow ? 'Generating Ideas...' : 'Generating Scripts...'}
          </>
        ) : (
          <>
            {isCarouselFlow ? <LayoutGrid className="w-4 h-4 mr-1" /> : isImageFlow ? <Image className="w-4 h-4 mr-1" /> : <Video className="w-4 h-4 mr-1" />}
            Step 1: {isCarouselFlow ? 'Generate Carousel Ideas' : isImageFlow ? 'Generate Creative Ideas' : 'Generate Script Options'}
            <Sparkles className="w-4 h-4 ml-1" />
          </>
        )}
      </Button>
    </div>
  )
}
