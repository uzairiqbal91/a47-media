'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Loader2, Sparkles, Palette, Type, Image as ImageIcon, ArrowRight,
  Check, Layers, Upload, X, LayoutTemplate, Wand2,
} from 'lucide-react'

interface BrandProfile {
  colors: string[]
  fonts: string[]
  logoUrl?: string
  layoutStyle?: string
  guidelines?: string
  typography?: string
  suggestedTone?: 'bold' | 'minimal' | 'editorial' | 'playful'
}

interface GeneratedTemplate {
  name: string
  width: number
  height: number
  background?: { type: string; color?: string }
  layers: GeneratedLayer[]
}

interface GeneratedLayer {
  name: string
  type: string
  x: number; y: number; width: number; height: number
  opacity?: number
  requiresInput?: boolean
  inputName?: string
  fontFamily?: string
  fontWeight?: number
  fontSize?: number
  textColor?: string
  textAlign?: string
  lineHeight?: number
  fillColor?: string
  borderRadius?: number
  gradientStops?: { position: number; color: string }[]
  textContent?: string
  assetUrl?: string
  maxWords?: number
  maxCharacters?: number
}

interface SystemTemplate {
  id: string
  name: string
  slug: string
  width: number
  height: number
  backgroundColor: string | null
  previewUrl: string | null
  layerCount: number
}

type Step = 'analyzing' | 'brand-preview' | 'generating' | 'preview-select' | 'no-brand'
type GenerationMode = 'ai' | 'base'

interface GenerateTemplateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onTemplateCreated: () => void
}

function getCategory(slug: string): string {
  if (slug.startsWith('breaking_news')) return 'Breaking News'
  if (slug.startsWith('news_carousel')) return 'News Carousel'
  if (slug.startsWith('lifestyle')) return 'Lifestyle'
  if (slug.startsWith('timeline')) return 'Timeline'
  if (slug.startsWith('circle_shape')) return 'Circle Shape'
  if (slug.startsWith('weather')) return 'Weather'
  if (slug.startsWith('instagram')) return 'Instagram'
  if (slug.startsWith('end_slide')) return 'End Slide'
  return 'Other'
}

export function GenerateTemplateDialog({ open, onOpenChange, onTemplateCreated }: GenerateTemplateDialogProps) {
  const router = useRouter()
  const [step, setStep] = useState<Step>('analyzing')
  const [brandProfile, setBrandProfile] = useState<BrandProfile | null>(null)
  const [templates, setTemplates] = useState<GeneratedTemplate[]>([])
  const [error, setError] = useState<string | null>(null)
  const [savingIndex, setSavingIndex] = useState<number | null>(null)
  const [logoUploading, setLogoUploading] = useState(false)
  const logoInputRef = useRef<HTMLInputElement>(null)

  // Template options
  const [includeHeadline, setIncludeHeadline] = useState(true)
  const [includeBody, setIncludeBody] = useState(true)
  const [includeCaption, setIncludeCaption] = useState(false)
  const [templateCount, setTemplateCount] = useState(3)
  const [contentTone, setContentTone] = useState<'bold' | 'minimal' | 'editorial' | 'playful'>('bold')
  const [logoPosition, setLogoPosition] = useState<string>('top-left')

  // Text styling
  const [headlineColor, setHeadlineColor] = useState('#FFFFFF')
  const [descriptionColor, setDescriptionColor] = useState('#FFFFFF')
  const [headlineFontSize, setHeadlineFontSize] = useState(80)
  const [descriptionFontSize, setDescriptionFontSize] = useState(32)

  // Accent/vector color (for bars, lines, decorative shapes)
  const [accentColor, setAccentColor] = useState('#FF3C51')

  // Generation mode
  const [generationMode, setGenerationMode] = useState<GenerationMode>('ai')

  // System templates for "Use Base Template" mode
  const [systemTemplates, setSystemTemplates] = useState<SystemTemplate[] | null>(null)
  const [loadingSystemTemplates, setLoadingSystemTemplates] = useState(false)

  // Run brand analysis when dialog opens
  useEffect(() => {
    if (open) {
      setStep('analyzing')
      setBrandProfile(null)
      setTemplates([])
      setError(null)
      setSavingIndex(null)
      setGenerationMode('ai')
      setSystemTemplates(null)

      let cancelled = false
      ;(async () => {
        try {
          const res = await fetch('/api/figma/generate-templates?analyze=true')
          if (cancelled) return
          const data = await res.json()

          if (!res.ok) {
            setError(data.error || 'Failed to analyze brand')
            setStep('brand-preview')
            return
          }

          if (!data.hasBrandKnowledge) {
            setStep('no-brand')
            return
          }

          const bp = data.brandProfile as BrandProfile
          setBrandProfile(bp)
          // Pre-select content tone from brand knowledge
          if (bp.suggestedTone) setContentTone(bp.suggestedTone)
          // Set default text colors based on brand palette
          if (bp.colors.length > 0) {
            setHeadlineColor(bp.colors[0])
          }
          // Set accent color — pick the most vibrant/saturated brand color (or first)
          if (bp.colors.length > 0) {
            setAccentColor(bp.colors[0])
          }
          setStep('brand-preview')
        } catch {
          if (!cancelled) {
            setError('Failed to connect to the server')
            setStep('brand-preview')
          }
        }
      })()

      return () => { cancelled = true }
    }
  }, [open])

  // Load system templates lazily when switching to base mode
  useEffect(() => {
    if (generationMode === 'base' && !systemTemplates && !loadingSystemTemplates) {
      setLoadingSystemTemplates(true)
      fetch('/api/figma/system-templates')
        .then(r => r.json())
        .then(data => {
          setSystemTemplates(data.templates || [])
        })
        .catch(() => {
          setError('Failed to load base templates')
        })
        .finally(() => setLoadingSystemTemplates(false))
    }
  }, [generationMode, systemTemplates, loadingSystemTemplates])

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !brandProfile) return

    if (file.size > 10 * 1024 * 1024) {
      setError('Logo must be under 10MB')
      return
    }
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      setError('Logo must be PNG, JPEG, WebP, or GIF')
      return
    }

    setLogoUploading(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/brand-kit/avatar', { method: 'POST', body: formData })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Upload failed')
      setBrandProfile({ ...brandProfile, logoUrl: data.avatar_url })
    } catch (err: any) {
      setError(err.message || 'Failed to upload logo')
    } finally {
      setLogoUploading(false)
      if (logoInputRef.current) logoInputRef.current.value = ''
    }
  }

  const removeLogo = () => {
    if (!brandProfile) return
    setBrandProfile({ ...brandProfile, logoUrl: undefined })
  }

  const generateTemplates = async (baseTemplateId?: string) => {
    if (!brandProfile) return
    setStep('generating')
    setError(null)
    try {
      const res = await fetch('/api/figma/generate-templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brandProfile,
          options: {
            includeHeadline,
            includeBody,
            includeCaption,
            templateCount: baseTemplateId ? 1 : templateCount,
            contentTone,
            logoPosition: brandProfile.logoUrl ? logoPosition : undefined,
            baseTemplateId,
            headlineColor,
            descriptionColor,
            headlineFontSize,
            descriptionFontSize,
            accentColor,
          },
        }),
      })
      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Failed to generate templates')
        setStep('brand-preview')
        return
      }

      setTemplates(data.templates)
      setStep('preview-select')
    } catch {
      setError('Failed to generate templates')
      setStep('brand-preview')
    }
  }

  const saveTemplate = async (index: number) => {
    const template = templates[index]
    if (!template) return
    setSavingIndex(index)
    setError(null)
    try {
      const res = await fetch('/api/figma/save-generated-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(template),
      })
      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Failed to save template')
        setSavingIndex(null)
        return
      }

      onOpenChange(false)
      onTemplateCreated()
    } catch {
      setError('Failed to save template')
      setSavingIndex(null)
    }
  }

  // Dynamic dialog width
  const dialogWidth =
    step === 'preview-select' ? 'max-w-3xl' :
    (step === 'brand-preview' && generationMode === 'base') ? 'max-w-2xl' :
    'max-w-lg'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${dialogWidth} max-h-[85vh] !flex !flex-col gap-0`}>
        <DialogHeader className="shrink-0 pb-4">
          <DialogTitle className="flex items-center gap-2 font-display">
            <Sparkles className="w-5 h-5 text-primary" />
            {step === 'no-brand' ? 'No Brand Knowledge Found' :
             step === 'preview-select' ? 'Choose a Template' :
             'AI Template Generator'}
          </DialogTitle>
          <DialogDescription>
            {step === 'analyzing' && 'Analyzing your brand knowledge...'}
            {step === 'brand-preview' && 'Review your brand elements and choose how to generate templates.'}
            {step === 'generating' && 'Creating template variations from your brand...'}
            {step === 'preview-select' && 'Select a template to save to your library.'}
            {step === 'no-brand' && 'Add brand knowledge to generate branded templates.'}
          </DialogDescription>
        </DialogHeader>

        {/* Scrollable content area */}
        <div className="flex-1 overflow-y-auto min-h-0 -mx-6 px-6 pb-1">
          {/* Error banner */}
          {error && (
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-3 mb-4">
              <p className="text-sm text-destructive">{error}</p>
              {!brandProfile && step === 'brand-preview' && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => {
                    onOpenChange(false)
                    setTimeout(() => onOpenChange(true), 100)
                  }}
                >
                  Try Again
                </Button>
              )}
            </div>
          )}

          {/* Step: Analyzing */}
          {step === 'analyzing' && (
            <div className="flex flex-col items-center justify-center py-12">
              <Loader2 className="w-8 h-8 animate-spin text-primary mb-4" />
              <p className="text-sm text-muted-foreground">Analyzing your brand knowledge...</p>
            </div>
          )}

          {/* Step: No Brand Knowledge */}
          {step === 'no-brand' && (
            <div className="flex flex-col items-center py-8">
              <Palette className="w-12 h-12 text-muted-foreground/40 mb-4" />
              <p className="text-sm text-muted-foreground text-center max-w-sm mb-6">
                No brand knowledge found. Add your brand colors, logo, or upload social media posts to get started.
              </p>
              <Button
                onClick={() => {
                  onOpenChange(false)
                  router.push('/dashboard/templates?tab=brand-kit')
                }}
                className="gap-2"
              >
                <ArrowRight className="w-4 h-4" />
                Go to Brand Kit
              </Button>
            </div>
          )}

          {/* Step: Brand Preview + Options */}
          {step === 'brand-preview' && brandProfile && (
            <div className="space-y-5">
              {/* --- Brand Elements Section --- */}

              {/* Colors */}
              <div>
                <label className="text-sm font-semibold text-foreground mb-2 flex items-center gap-1.5">
                  <Palette className="w-4 h-4" />
                  Brand Colors
                </label>
                <div className="flex flex-wrap gap-2">
                  {brandProfile.colors.map((color, i) => (
                    <div key={i} className="group flex items-center gap-1.5 rounded-md border px-2 py-1.5 relative">
                      <label className="cursor-pointer flex items-center gap-1.5">
                        <input
                          type="color"
                          value={color}
                          onChange={(e) => {
                            const updated = [...brandProfile.colors]
                            updated[i] = e.target.value
                            setBrandProfile({ ...brandProfile, colors: updated })
                          }}
                          className="w-5 h-5 rounded-full border border-border cursor-pointer p-0 appearance-none overflow-hidden [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
                        />
                        <span className="text-xs font-mono text-muted-foreground">{color}</span>
                      </label>
                      <button
                        onClick={() => {
                          const updated = brandProfile.colors.filter((_, idx) => idx !== i)
                          setBrandProfile({ ...brandProfile, colors: updated })
                        }}
                        className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {brandProfile.colors.length < 8 && (
                    <label className="relative flex items-center gap-1.5 rounded-md border border-dashed px-2 py-1.5 cursor-pointer hover:bg-muted/50 transition-colors">
                      <input
                        type="color"
                        defaultValue="#FF3C51"
                        onChange={(e) => {
                          setBrandProfile({ ...brandProfile, colors: [...brandProfile.colors, e.target.value] })
                        }}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                      <span className="text-xs text-muted-foreground">+ Add</span>
                    </label>
                  )}
                </div>
              </div>

              {/* Fonts */}
              {brandProfile.fonts.length > 0 && (
                <div>
                  <label className="text-sm font-semibold text-foreground mb-2 flex items-center gap-1.5">
                    <Type className="w-4 h-4" />
                    Fonts
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {brandProfile.fonts.map((font, i) => (
                      <Badge key={i} variant="secondary">{font}</Badge>
                    ))}
                  </div>
                </div>
              )}

              {/* Typography description */}
              {brandProfile.typography && (
                <div>
                  <label className="text-sm font-semibold text-foreground mb-1 block">Typography</label>
                  <p className="text-xs text-muted-foreground leading-relaxed">{brandProfile.typography}</p>
                </div>
              )}

              {/* Logo */}
              <div>
                <label className="text-sm font-semibold text-foreground mb-2 flex items-center gap-1.5">
                  <ImageIcon className="w-4 h-4" />
                  Logo
                </label>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
                {brandProfile.logoUrl ? (
                  <div className="flex items-center gap-3">
                    <div className="w-16 h-16 rounded-lg border overflow-hidden bg-muted">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={brandProfile.logoUrl} alt="Brand logo" className="w-full h-full object-contain" />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Button variant="outline" size="sm" className="gap-1.5 h-7 text-xs" onClick={() => logoInputRef.current?.click()} disabled={logoUploading}>
                        {logoUploading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                        Change
                      </Button>
                      <Button variant="ghost" size="sm" className="gap-1.5 h-7 text-xs text-muted-foreground hover:text-destructive" onClick={removeLogo} disabled={logoUploading}>
                        <X className="w-3 h-3" />
                        Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" className="gap-2" onClick={() => logoInputRef.current?.click()} disabled={logoUploading}>
                    {logoUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    {logoUploading ? 'Uploading...' : 'Upload Logo'}
                  </Button>
                )}
                {brandProfile.logoUrl && (
                  <div className="mt-2">
                    <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Logo Position</label>
                    <div className="inline-grid grid-cols-3 gap-1 border rounded-lg p-1.5 bg-muted/30">
                      {([
                        { key: 'top-left', label: '\u2196' }, { key: 'top', label: '\u2191' }, { key: 'top-right', label: '\u2197' },
                        { key: 'left', label: '\u2190' }, { key: 'center', label: '\u00b7' }, { key: 'right', label: '\u2192' },
                        { key: 'bottom-left', label: '\u2199' }, { key: 'bottom', label: '\u2193' }, { key: 'bottom-right', label: '\u2198' },
                      ] as const).map(({ key, label }) => (
                        <button key={key} onClick={() => setLogoPosition(key)} title={key}
                          className={`w-7 h-7 rounded text-xs font-bold flex items-center justify-center transition-all ${
                            logoPosition === key ? 'bg-primary text-primary-foreground shadow-sm' : 'hover:bg-muted text-muted-foreground'
                          }`}
                        >{label}</button>
                      ))}
                    </div>
                  </div>
                )}
                {!brandProfile.logoUrl && (
                  <p className="text-xs text-muted-foreground mt-1.5">Optional. Will be placed on generated templates.</p>
                )}
              </div>

              {/* Layout Style */}
              <div>
                <label className="text-sm font-semibold text-foreground mb-2 block">Style</label>
                <div className="flex flex-wrap gap-2">
                  {['modern and clean', 'bold and vibrant', 'minimalist', 'elegant and sophisticated'].map((style) => (
                    <button key={style} onClick={() => setBrandProfile({ ...brandProfile, layoutStyle: style })}
                      className={`px-3 py-1.5 rounded-md border text-xs font-medium capitalize transition-all ${
                        brandProfile.layoutStyle === style
                          ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary/30'
                          : 'border-border text-muted-foreground hover:border-primary/40 hover:bg-muted/50'
                      }`}
                    >{style}</button>
                  ))}
                </div>
              </div>

              {/* --- Text & Accent Styling Section --- */}
              <div className="border-t pt-4">
                <label className="text-sm font-semibold text-foreground mb-3 block">Text & Accent Styling</label>
                <div className="space-y-3">
                  {/* Headline row */}
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-xs font-medium text-muted-foreground w-20 shrink-0">Headline</span>
                    <label className="flex items-center gap-1.5 cursor-pointer rounded-md border px-2 py-1 hover:bg-muted/50">
                      <input
                        type="color"
                        value={headlineColor}
                        onChange={(e) => setHeadlineColor(e.target.value)}
                        className="w-4 h-4 rounded-full border border-border cursor-pointer p-0 appearance-none overflow-hidden [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
                      />
                      <span className="text-[10px] font-mono text-muted-foreground">{headlineColor}</span>
                    </label>
                    <div className="flex gap-1">
                      {[64, 72, 80, 96].map((sz) => (
                        <button key={sz} onClick={() => setHeadlineFontSize(sz)}
                          className={`px-2 py-0.5 rounded border text-[10px] font-medium transition-all ${
                            headlineFontSize === sz
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border text-muted-foreground hover:border-primary/40'
                          }`}
                        >{sz}px</button>
                      ))}
                    </div>
                  </div>
                  {/* Description row */}
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-xs font-medium text-muted-foreground w-20 shrink-0">Description</span>
                    <label className="flex items-center gap-1.5 cursor-pointer rounded-md border px-2 py-1 hover:bg-muted/50">
                      <input
                        type="color"
                        value={descriptionColor}
                        onChange={(e) => setDescriptionColor(e.target.value)}
                        className="w-4 h-4 rounded-full border border-border cursor-pointer p-0 appearance-none overflow-hidden [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
                      />
                      <span className="text-[10px] font-mono text-muted-foreground">{descriptionColor}</span>
                    </label>
                    <div className="flex gap-1">
                      {[24, 28, 32, 36].map((sz) => (
                        <button key={sz} onClick={() => setDescriptionFontSize(sz)}
                          className={`px-2 py-0.5 rounded border text-[10px] font-medium transition-all ${
                            descriptionFontSize === sz
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border text-muted-foreground hover:border-primary/40'
                          }`}
                        >{sz}px</button>
                      ))}
                    </div>
                  </div>
                  {/* Accent color row */}
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-xs font-medium text-muted-foreground w-20 shrink-0">Accent</span>
                    <label className="flex items-center gap-1.5 cursor-pointer rounded-md border px-2 py-1 hover:bg-muted/50">
                      <input
                        type="color"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className="w-4 h-4 rounded-full border border-border cursor-pointer p-0 appearance-none overflow-hidden [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
                      />
                      <span className="text-[10px] font-mono text-muted-foreground">{accentColor}</span>
                    </label>
                    {/* Quick-pick from brand colors */}
                    {brandProfile.colors.length > 0 && (
                      <div className="flex gap-1">
                        {brandProfile.colors.slice(0, 6).map((c, i) => (
                          <button
                            key={i}
                            onClick={() => setAccentColor(c)}
                            title={c}
                            className={`w-6 h-6 rounded-full border-2 transition-all ${
                              accentColor === c ? 'border-primary scale-110 ring-1 ring-primary/40' : 'border-transparent hover:scale-105'
                            }`}
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </div>
                    )}
                    <span className="text-[9px] text-muted-foreground">Lines & bars</span>
                  </div>
                </div>
              </div>

              {/* --- Generation Mode Selector --- */}
              <div className="border-t pt-4">
                <label className="text-sm font-semibold text-foreground mb-3 block">Template Generation</label>
                <div className="flex gap-2 mb-4">
                  <button onClick={() => setGenerationMode('ai')}
                    className={`flex-1 flex items-center justify-center gap-2 rounded-lg border p-3 text-sm font-medium transition-all ${
                      generationMode === 'ai'
                        ? 'border-primary bg-primary/5 text-primary ring-1 ring-primary/30'
                        : 'border-border text-muted-foreground hover:border-primary/40 hover:bg-muted/30'
                    }`}
                  >
                    <Wand2 className="w-4 h-4" />
                    AI Generate
                  </button>
                  <button onClick={() => setGenerationMode('base')}
                    className={`flex-1 flex items-center justify-center gap-2 rounded-lg border p-3 text-sm font-medium transition-all ${
                      generationMode === 'base'
                        ? 'border-primary bg-primary/5 text-primary ring-1 ring-primary/30'
                        : 'border-border text-muted-foreground hover:border-primary/40 hover:bg-muted/30'
                    }`}
                  >
                    <LayoutTemplate className="w-4 h-4" />
                    Use Base Template
                  </button>
                </div>

                {/* AI Generate Mode */}
                {generationMode === 'ai' && (
                  <div className="space-y-3">
                    {/* Text elements */}
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-2 block">Text Elements</label>
                      <div className="flex flex-wrap gap-2">
                        {([
                          { key: 'headline', label: 'Headline', state: includeHeadline, setter: setIncludeHeadline },
                          { key: 'body', label: 'Description', state: includeBody, setter: setIncludeBody },
                          { key: 'caption', label: 'Caption / CTA', state: includeCaption, setter: setIncludeCaption },
                        ] as const).map(({ key, label, state, setter }) => (
                          <button key={key} onClick={() => setter(!state)}
                            className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-all ${
                              state ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary/30' : 'border-border text-muted-foreground hover:border-primary/40'
                            }`}
                          >
                            {state ? <Check className="w-3 h-3 inline mr-1" /> : null}
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Content tone */}
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-2 block">Content Tone</label>
                      <div className="flex flex-wrap gap-2">
                        {([
                          { key: 'bold' as const, label: 'Bold & Vibrant' },
                          { key: 'minimal' as const, label: 'Minimal & Clean' },
                          { key: 'editorial' as const, label: 'Editorial' },
                          { key: 'playful' as const, label: 'Playful & Fun' },
                        ]).map(({ key, label }) => (
                          <button key={key} onClick={() => setContentTone(key)}
                            className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-all ${
                              contentTone === key ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary/30' : 'border-border text-muted-foreground hover:border-primary/40'
                            }`}
                          >
                            {label}
                            {brandProfile.suggestedTone === key && (
                              <span className="ml-1 text-[9px] opacity-60">(detected)</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>

                    <Button
                      onClick={() => generateTemplates()}
                      disabled={!includeHeadline && !includeBody && !includeCaption}
                      className="w-full gap-2 mt-2"
                    >
                      <Sparkles className="w-4 h-4" />
                      Generate Templates
                    </Button>
                  </div>
                )}

                {/* Use Base Template Mode */}
                {generationMode === 'base' && (
                  <div>
                    {loadingSystemTemplates ? (
                      <div className="flex flex-col items-center justify-center py-8">
                        <Loader2 className="w-6 h-6 animate-spin text-primary mb-2" />
                        <p className="text-xs text-muted-foreground">Loading base templates...</p>
                      </div>
                    ) : systemTemplates && systemTemplates.length > 0 ? (
                      <div className="space-y-4">
                        <p className="text-xs text-muted-foreground">
                          Pick a layout as inspiration. AI will generate a new template using this structure with your brand identity.
                        </p>
                        {Object.entries(
                          systemTemplates.reduce((acc, t) => {
                            const cat = getCategory(t.slug)
                            ;(acc[cat] ??= []).push(t)
                            return acc
                          }, {} as Record<string, SystemTemplate[]>)
                        ).map(([category, tpls]) => (
                          <div key={category}>
                            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                              {category}
                            </h4>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {tpls.map((t) => (
                                <button
                                  key={t.id}
                                  onClick={() => generateTemplates(t.id)}
                                  className="rounded-lg border bg-card p-2 text-left hover:border-primary/60 hover:shadow-sm transition-all group"
                                >
                                  <div
                                    className="aspect-[4/5] rounded mb-1.5 flex items-center justify-center overflow-hidden"
                                    style={{ backgroundColor: t.backgroundColor || '#12122E' }}
                                  >
                                    {t.previewUrl ? (
                                      // eslint-disable-next-line @next/next/no-img-element
                                      <img src={t.previewUrl} alt={t.name} className="w-full h-full object-cover" loading="lazy" />
                                    ) : (
                                      <LayoutTemplate className="w-6 h-6 text-white/30" />
                                    )}
                                  </div>
                                  <p className="text-[10px] font-medium truncate text-foreground">{t.name}</p>
                                  <div className="flex items-center gap-1 mt-0.5">
                                    <span className="text-[9px] text-muted-foreground">{t.layerCount} layers</span>
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground text-center py-4">No base templates available</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Step: Generating */}
          {step === 'generating' && (
            <div className="flex flex-col items-center justify-center py-12">
              <Loader2 className="w-8 h-8 animate-spin text-primary mb-4" />
              <p className="text-sm text-muted-foreground">Generating template{templateCount > 1 && generationMode === 'ai' ? ` (${templateCount} variations)` : ''}...</p>
              <p className="text-xs text-muted-foreground/60 mt-1">This may take 10-20 seconds</p>
            </div>
          )}

          {/* Step: Preview & Select */}
          {step === 'preview-select' && templates.length > 0 && (
            <div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {templates.map((template, idx) => (
                  <TemplatePreviewCard
                    key={idx}
                    template={template}
                    onSelect={() => saveTemplate(idx)}
                    isSaving={savingIndex === idx}
                    disabled={savingIndex !== null}
                  />
                ))}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-4 w-full"
                onClick={() => { setStep('brand-preview'); setTemplates([]) }}
                disabled={savingIndex !== null}
              >
                Back to Options
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// --- Template Preview Card ---

function TemplatePreviewCard({
  template,
  onSelect,
  isSaving,
  disabled,
}: {
  template: GeneratedTemplate
  onSelect: () => void
  isSaving: boolean
  disabled: boolean
}) {
  const scale = 200 / template.width
  const previewHeight = template.height * scale

  return (
    <div className="rounded-lg border bg-card overflow-hidden flex flex-col">
      <div className="relative overflow-hidden bg-muted" style={{ height: Math.min(previewHeight, 250) }}>
        <div
          style={{
            width: template.width, height: template.height,
            transform: `scale(${scale})`, transformOrigin: 'top left',
            position: 'relative', backgroundColor: template.background?.color || '#000',
          }}
        >
          {template.layers.map((layer, i) => {
            if (layer.type === 'image') {
              return (
                <div key={i} className="absolute bg-muted-foreground/10 flex items-center justify-center"
                  style={{ left: layer.x, top: layer.y, width: layer.width, height: layer.height, opacity: layer.opacity ?? 1 }}
                >
                  <ImageIcon className="w-8 h-8 text-muted-foreground/30" />
                </div>
              )
            }
            if (layer.type === 'overlay') {
              const gradient = layer.gradientStops
              return (
                <div key={i} className="absolute"
                  style={{
                    left: layer.x, top: layer.y, width: layer.width, height: layer.height, opacity: layer.opacity ?? 1,
                    background: gradient
                      ? `linear-gradient(to bottom, ${gradient.map(s => `${s.color} ${s.position * 100}%`).join(', ')})`
                      : layer.fillColor || 'transparent',
                  }}
                />
              )
            }
            if (layer.type === 'shape' || layer.type === 'decorative') {
              return (
                <div key={i} className="absolute overflow-hidden"
                  style={{
                    left: layer.x, top: layer.y, width: layer.width, height: layer.height,
                    backgroundColor: layer.assetUrl ? 'transparent' : (layer.fillColor || 'transparent'),
                    borderRadius: layer.borderRadius || 0, opacity: layer.opacity ?? 1,
                  }}
                >
                  {layer.assetUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={layer.assetUrl} alt={layer.name} className="w-full h-full object-contain" />
                  )}
                </div>
              )
            }
            if (layer.type === 'text') {
              return (
                <div key={i} className="absolute overflow-hidden"
                  style={{
                    left: layer.x, top: layer.y, width: layer.width, height: layer.height,
                    color: layer.textColor || '#fff', fontFamily: layer.fontFamily || 'Inter',
                    fontWeight: layer.fontWeight || 400, fontSize: layer.fontSize || 16,
                    textAlign: (layer.textAlign as React.CSSProperties['textAlign']) || 'left',
                    lineHeight: layer.lineHeight || 1.2, opacity: layer.opacity ?? 1,
                  }}
                >
                  {layer.textContent || layer.inputName || layer.name}
                </div>
              )
            }
            return null
          })}
        </div>
      </div>
      <div className="p-3 flex-1 flex flex-col justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-foreground truncate">{template.name}</h4>
          <div className="flex items-center gap-2 mt-1">
            <Badge variant="secondary" className="text-xs">{template.width}x{template.height}</Badge>
            <span className="text-xs text-muted-foreground flex items-center gap-1">
              <Layers className="w-3 h-3" />
              {template.layers.length} layers
            </span>
          </div>
        </div>
        <Button size="sm" onClick={onSelect} disabled={disabled} className="w-full gap-1.5 mt-1">
          {isSaving ? (
            <><Loader2 className="w-3.5 h-3.5 animate-spin" />Saving...</>
          ) : (
            <><Check className="w-3.5 h-3.5" />Use This Template</>
          )}
        </Button>
      </div>
    </div>
  )
}
