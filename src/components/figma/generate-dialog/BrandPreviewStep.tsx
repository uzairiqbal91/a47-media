'use client'

import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Image as ImageIcon, Loader2, Palette, Type, Upload, X, Wand2, LayoutTemplate, Check, Sparkles } from 'lucide-react'
import type { BrandProfile, GenerationMode, SystemTemplate, TemplateOptions } from './types'

interface Props {
  brandProfile: BrandProfile
  options: TemplateOptions
  generationMode: GenerationMode
  systemTemplates: SystemTemplate[] | null
  loadingSystemTemplates: boolean
  logoUploading: boolean
  onUpdateBrand: (profile: BrandProfile) => void
  onUpdateOptions: (patch: Partial<TemplateOptions>) => void
  onSetGenerationMode: (mode: GenerationMode) => void
  onLogoUpload: (file: File) => void
  onLogoRemove: () => void
  onGenerateAi: () => void
  onGenerateBase: (baseId: string) => void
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

export function BrandPreviewStep({
  brandProfile,
  options,
  generationMode,
  systemTemplates,
  loadingSystemTemplates,
  logoUploading,
  onUpdateBrand,
  onUpdateOptions,
  onSetGenerationMode,
  onLogoUpload,
  onLogoRemove,
  onGenerateAi,
  onGenerateBase,
}: Props) {
  const logoInputRef = useRef<HTMLInputElement>(null)

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) onLogoUpload(file)
    if (logoInputRef.current) logoInputRef.current.value = ''
  }

  return (
    <div className="space-y-5">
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
                    onUpdateBrand({ ...brandProfile, colors: updated })
                  }}
                  className="w-5 h-5 rounded-full border border-border cursor-pointer p-0 appearance-none overflow-hidden [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
                />
                <span className="text-xs font-mono text-muted-foreground">{color}</span>
              </label>
              <button
                onClick={() => onUpdateBrand({ ...brandProfile, colors: brandProfile.colors.filter((_, idx) => idx !== i) })}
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
                onChange={(e) => onUpdateBrand({ ...brandProfile, colors: [...brandProfile.colors, e.target.value] })}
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
          onChange={handleFileChange}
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
              <Button variant="ghost" size="sm" className="gap-1.5 h-7 text-xs text-muted-foreground hover:text-destructive" onClick={onLogoRemove} disabled={logoUploading}>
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
                <button
                  key={key}
                  onClick={() => onUpdateOptions({ logoPosition: key })}
                  title={key}
                  className={`w-7 h-7 rounded text-xs font-bold flex items-center justify-center transition-all ${
                    options.logoPosition === key ? 'bg-primary text-primary-foreground shadow-sm' : 'hover:bg-muted text-muted-foreground'
                  }`}
                >
                  {label}
                </button>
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
            <button
              key={style}
              onClick={() => onUpdateBrand({ ...brandProfile, layoutStyle: style })}
              className={`px-3 py-1.5 rounded-md border text-xs font-medium capitalize transition-all ${
                brandProfile.layoutStyle === style
                  ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary/30'
                  : 'border-border text-muted-foreground hover:border-primary/40 hover:bg-muted/50'
              }`}
            >
              {style}
            </button>
          ))}
        </div>
      </div>

      {/* Text & Accent Styling */}
      <div className="border-t pt-4">
        <label className="text-sm font-semibold text-foreground mb-3 block">Text & Accent Styling</label>
        <div className="space-y-3">
          {/* Headline row */}
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs font-medium text-muted-foreground w-20 shrink-0">Headline</span>
            <label className="flex items-center gap-1.5 cursor-pointer rounded-md border px-2 py-1 hover:bg-muted/50">
              <input
                type="color"
                value={options.headlineColor}
                onChange={(e) => onUpdateOptions({ headlineColor: e.target.value })}
                className="w-4 h-4 rounded-full border border-border cursor-pointer p-0 appearance-none overflow-hidden [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
              />
              <span className="text-[10px] font-mono text-muted-foreground">{options.headlineColor}</span>
            </label>
            <div className="flex gap-1">
              {[64, 72, 80, 96].map((sz) => (
                <button
                  key={sz}
                  onClick={() => onUpdateOptions({ headlineFontSize: sz })}
                  className={`px-2 py-0.5 rounded border text-[10px] font-medium transition-all ${
                    options.headlineFontSize === sz
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:border-primary/40'
                  }`}
                >
                  {sz}px
                </button>
              ))}
            </div>
          </div>
          {/* Description row */}
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs font-medium text-muted-foreground w-20 shrink-0">Description</span>
            <label className="flex items-center gap-1.5 cursor-pointer rounded-md border px-2 py-1 hover:bg-muted/50">
              <input
                type="color"
                value={options.descriptionColor}
                onChange={(e) => onUpdateOptions({ descriptionColor: e.target.value })}
                className="w-4 h-4 rounded-full border border-border cursor-pointer p-0 appearance-none overflow-hidden [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
              />
              <span className="text-[10px] font-mono text-muted-foreground">{options.descriptionColor}</span>
            </label>
            <div className="flex gap-1">
              {[24, 28, 32, 36].map((sz) => (
                <button
                  key={sz}
                  onClick={() => onUpdateOptions({ descriptionFontSize: sz })}
                  className={`px-2 py-0.5 rounded border text-[10px] font-medium transition-all ${
                    options.descriptionFontSize === sz
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:border-primary/40'
                  }`}
                >
                  {sz}px
                </button>
              ))}
            </div>
          </div>
          {/* Accent color row */}
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs font-medium text-muted-foreground w-20 shrink-0">Accent</span>
            <label className="flex items-center gap-1.5 cursor-pointer rounded-md border px-2 py-1 hover:bg-muted/50">
              <input
                type="color"
                value={options.accentColor}
                onChange={(e) => onUpdateOptions({ accentColor: e.target.value })}
                className="w-4 h-4 rounded-full border border-border cursor-pointer p-0 appearance-none overflow-hidden [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
              />
              <span className="text-[10px] font-mono text-muted-foreground">{options.accentColor}</span>
            </label>
            {brandProfile.colors.length > 0 && (
              <div className="flex gap-1">
                {brandProfile.colors.slice(0, 6).map((c, i) => (
                  <button
                    key={i}
                    onClick={() => onUpdateOptions({ accentColor: c })}
                    title={c}
                    className={`w-6 h-6 rounded-full border-2 transition-all ${
                      options.accentColor === c ? 'border-primary scale-110 ring-1 ring-primary/40' : 'border-transparent hover:scale-105'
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

      {/* Generation Mode + sub-form */}
      <div className="border-t pt-4">
        <label className="text-sm font-semibold text-foreground mb-3 block">Template Generation</label>
        <div className="flex gap-2 mb-4">
          <button
            onClick={() => onSetGenerationMode('ai')}
            className={`flex-1 flex items-center justify-center gap-2 rounded-lg border p-3 text-sm font-medium transition-all ${
              generationMode === 'ai'
                ? 'border-primary bg-primary/5 text-primary ring-1 ring-primary/30'
                : 'border-border text-muted-foreground hover:border-primary/40 hover:bg-muted/30'
            }`}
          >
            <Wand2 className="w-4 h-4" />
            AI Generate
          </button>
          <button
            onClick={() => onSetGenerationMode('base')}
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

        {generationMode === 'ai' && (
          <AiOptionsForm options={options} suggestedTone={brandProfile.suggestedTone} onUpdate={onUpdateOptions} onGenerate={onGenerateAi} />
        )}

        {generationMode === 'base' && (
          <BaseTemplatePicker
            loading={loadingSystemTemplates}
            templates={systemTemplates}
            onSelect={onGenerateBase}
          />
        )}
      </div>
    </div>
  )
}

// --- Sub-components ---

function AiOptionsForm({
  options,
  suggestedTone,
  onUpdate,
  onGenerate,
}: {
  options: TemplateOptions
  suggestedTone?: BrandProfile['suggestedTone']
  onUpdate: (patch: Partial<TemplateOptions>) => void
  onGenerate: () => void
}) {
  return (
    <div className="space-y-3">
      <div>
        <label className="text-xs font-medium text-muted-foreground mb-2 block">Text Elements</label>
        <div className="flex flex-wrap gap-2">
          {([
            { key: 'headline', label: 'Headline', stateKey: 'includeHeadline' as const },
            { key: 'body', label: 'Description', stateKey: 'includeBody' as const },
            { key: 'caption', label: 'Caption / CTA', stateKey: 'includeCaption' as const },
          ]).map(({ key, label, stateKey }) => {
            const state = options[stateKey]
            return (
              <button
                key={key}
                onClick={() => onUpdate({ [stateKey]: !state } as Partial<TemplateOptions>)}
                className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-all ${
                  state ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary/30' : 'border-border text-muted-foreground hover:border-primary/40'
                }`}
              >
                {state ? <Check className="w-3 h-3 inline mr-1" /> : null}
                {label}
              </button>
            )
          })}
        </div>
      </div>

      <div>
        <label className="text-xs font-medium text-muted-foreground mb-2 block">Content Tone</label>
        <div className="flex flex-wrap gap-2">
          {([
            { key: 'bold' as const, label: 'Bold & Vibrant' },
            { key: 'minimal' as const, label: 'Minimal & Clean' },
            { key: 'editorial' as const, label: 'Editorial' },
            { key: 'playful' as const, label: 'Playful & Fun' },
          ]).map(({ key, label }) => (
            <button
              key={key}
              onClick={() => onUpdate({ contentTone: key })}
              className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-all ${
                options.contentTone === key ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary/30' : 'border-border text-muted-foreground hover:border-primary/40'
              }`}
            >
              {label}
              {suggestedTone === key && <span className="ml-1 text-[9px] opacity-60">(detected)</span>}
            </button>
          ))}
        </div>
      </div>

      <Button
        onClick={onGenerate}
        disabled={!options.includeHeadline && !options.includeBody && !options.includeCaption}
        className="w-full gap-2 mt-2"
      >
        <Sparkles className="w-4 h-4" />
        Generate Templates
      </Button>
    </div>
  )
}

function BaseTemplatePicker({
  loading,
  templates,
  onSelect,
}: {
  loading: boolean
  templates: SystemTemplate[] | null
  onSelect: (id: string) => void
}) {
  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-8">
        <Loader2 className="w-6 h-6 animate-spin text-primary mb-2" />
        <p className="text-xs text-muted-foreground">Loading base templates...</p>
      </div>
    )
  }

  if (!templates || templates.length === 0) {
    return <p className="text-sm text-muted-foreground text-center py-4">No base templates available</p>
  }

  const grouped = templates.reduce<Record<string, SystemTemplate[]>>((acc, t) => {
    const cat = getCategory(t.slug)
    ;(acc[cat] ??= []).push(t)
    return acc
  }, {})

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Pick a layout as inspiration. AI will generate a new template using this structure with your brand identity.
      </p>
      {Object.entries(grouped).map(([category, tpls]) => (
        <div key={category}>
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
            {category}
          </h4>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {tpls.map((t) => (
              <button
                key={t.id}
                onClick={() => onSelect(t.id)}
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
  )
}
