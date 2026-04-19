'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Film, Check, AlertTriangle, Copy, CheckCheck, ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ArticleCombobox } from './ArticleCombobox'
import { TemplateUploadForm } from './TemplateUploadForm'
import { InternalTemplatesSection } from './InternalTemplatesSection'
import type { VideoOverlayTemplate, VideoOverlayTemplateCategory } from '@/types'

interface VideoTemplateCatalogProps {
  userId: string
  isAdmin?: boolean
}

const CATEGORY_CONFIG: { key: VideoOverlayTemplateCategory; label: string; required: boolean }[] = [
  { key: 'overlay', label: 'Overlay Style', required: true },
  { key: 'caption', label: 'Caption Style', required: false },
  { key: 'intro', label: 'Intro', required: false },
  { key: 'outro', label: 'Outro', required: false },
]

export function VideoTemplateCatalog({ userId, isAdmin = false }: VideoTemplateCatalogProps) {
  const [templates, setTemplates] = useState<VideoOverlayTemplate[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [articleUrl, setArticleUrl] = useState('')
  const [selections, setSelections] = useState<Record<VideoOverlayTemplateCategory, string | null>>({
    overlay: null,
    caption: null,
    transition: null,
    intro: null,
    outro: null,
  })
  const [copied, setCopied] = useState(false)
  const [showUpload, setShowUpload] = useState(false)

  const loadTemplates = useCallback(async () => {
    setIsLoading(true)
    const supabase = createClient()
    const { data } = await supabase
      .from('video_overlay_templates')
      .select('*')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
    if (data) setTemplates(data as VideoOverlayTemplate[])
    setIsLoading(false)
  }, [])

  useEffect(() => {
    let cancelled = false
    loadTemplates().catch(() => { if (!cancelled) setIsLoading(false) })
    return () => { cancelled = true }
  }, [loadTemplates])

  // Group by category
  const grouped = useMemo(() => {
    const map: Record<VideoOverlayTemplateCategory, VideoOverlayTemplate[]> = {
      overlay: [], caption: [], transition: [], intro: [], outro: [],
    }
    for (const t of templates) {
      if (map[t.category]) map[t.category].push(t)
    }
    return map
  }, [templates])

  // Aggregated required fonts
  const requiredFonts = useMemo(() => {
    const fonts = new Set<string>()
    for (const id of Object.values(selections)) {
      if (!id) continue
      const t = templates.find(tmpl => tmpl.id === id)
      if (t) t.fonts_required.forEach(f => fonts.add(f))
    }
    return Array.from(fonts).sort()
  }, [selections, templates])

  // Command generation
  const canGenerate = Boolean(articleUrl && selections.overlay)

  const command = useMemo(() => {
    if (!canGenerate) return ''
    // Shell-escape URL for bash double-quoted strings: backslash, double-quote,
    // backtick, and $ are the only chars that need escaping inside "..."
    const safeUrl = articleUrl.replace(/[\\"`$]/g, c => '\\' + c)
    const parts = [
      '/video news-presenter',
      `"${safeUrl}"`,
    ]
    if (selections.overlay) parts.push(`--overlay ${selections.overlay}`)
    if (selections.caption) parts.push(`--caption-style ${selections.caption}`)
    if (selections.intro) parts.push(`--intro ${selections.intro}`)
    if (selections.outro) parts.push(`--outro ${selections.outro}`)
    parts.push('--broll ai')
    parts.push('--layout black-bars')
    return parts.join(' \\\n  ')
  }, [articleUrl, selections, canGenerate])

  function handleSelect(category: VideoOverlayTemplateCategory, templateId: string) {
    setSelections(prev => ({
      ...prev,
      [category]: prev[category] === templateId ? null : templateId,
    }))
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback handled by textarea display
    }
  }

  return (
    <div className="space-y-8">
      {/* A47 Internal Templates */}
      <InternalTemplatesSection />

      {/* Article Combobox */}
      <ArticleCombobox
        userId={userId}
        value={articleUrl}
        onChange={(url) => setArticleUrl(url)}
      />

      {/* Template Grids */}
      {isLoading ? (
        <div className="text-sm text-muted-foreground font-sans py-8 text-center">Loading templates...</div>
      ) : (
        <div className="space-y-8">
          {CATEGORY_CONFIG.map(({ key, label, required }) => (
            <div key={key}>
              <div className="flex items-baseline gap-2 mb-3">
                <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans">
                  {label}
                </h2>
                {required && (
                  <span className="text-xs text-primary font-sans">Required</span>
                )}
              </div>

              {grouped[key].length === 0 ? (
                <p className="text-sm text-muted-foreground/60 font-sans py-4">
                  No templates available
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                  {grouped[key].map((template) => {
                    const isSelected = selections[key] === template.id
                    return (
                      <button
                        key={template.id}
                        onClick={() => handleSelect(key, template.id)}
                        className={`relative flex flex-col rounded-xl text-left transition-all overflow-hidden ${
                          isSelected
                            ? 'bg-primary/5 border-2 border-primary'
                            : 'bg-background/60 border border-border hover:bg-muted/50 hover:border-muted-foreground/20'
                        }`}
                      >
                        {/* Preview: hover-to-play video, fallback to image, fallback to icon */}
                        <div
                          className="group/card relative aspect-video bg-muted/30 flex items-center justify-center overflow-hidden"
                          onMouseEnter={(e) => {
                            const video = e.currentTarget.querySelector('video')
                            video?.play()
                          }}
                          onMouseLeave={(e) => {
                            const video = e.currentTarget.querySelector('video')
                            if (video) { video.pause(); video.currentTime = 0 }
                          }}
                        >
                          {template.preview_video_url ? (
                            <>
                            {/* Thumbnail overlay — fades out on hover to reveal video */}
                            {template.thumbnail_url && (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={template.thumbnail_url}
                                alt={template.name}
                                className="absolute inset-0 w-full h-full object-cover z-10 pointer-events-none transition-opacity duration-200 group-hover/card:opacity-0"
                              />
                            )}
                            <video
                              src={template.preview_video_url}
                              muted
                              loop
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover"
                            />
                            </>
                          ) : template.thumbnail_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={template.thumbnail_url}
                              alt={template.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Film className="w-8 h-8 text-muted-foreground/40" />
                          )}
                        </div>

                        {/* Info */}
                        <div className="p-3 flex-1">
                          <p className="text-sm font-bold text-foreground font-display truncate">
                            {template.name}
                          </p>
                          {template.description && (
                            <p className="text-xs text-muted-foreground font-sans mt-0.5 line-clamp-2">
                              {template.description}
                            </p>
                          )}
                          <div className="flex items-center gap-2 mt-2">
                            {template.duration && (
                              <span className="text-xs bg-muted rounded-full px-2 py-0.5 text-muted-foreground font-sans">
                                {template.duration}s
                              </span>
                            )}
                            {template.tags.slice(0, 2).map(tag => (
                              <span key={tag} className="text-xs bg-muted/50 rounded-full px-2 py-0.5 text-muted-foreground/70 font-sans">
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        {/* Selected checkmark */}
                        {isSelected && (
                          <div className="absolute top-2 right-2 w-6 h-6 rounded-full bg-primary flex items-center justify-center">
                            <Check className="w-3.5 h-3.5 text-primary-foreground" />
                          </div>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Font Warning */}
      {requiredFonts.length > 0 && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-foreground font-sans">Required Fonts</p>
            <p className="text-xs text-muted-foreground font-sans mt-1">
              Install these fonts via Adobe Creative Cloud before generating:
            </p>
            <div className="flex flex-wrap gap-2 mt-2">
              {requiredFonts.map(font => (
                <span key={font} className="text-xs bg-amber-500/10 text-amber-700 dark:text-amber-400 rounded-full px-2.5 py-1 font-mono">
                  {font}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Command Generator */}
      {canGenerate && (
        <div className="space-y-3">
          <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider font-sans">
            Your Video Command
          </h2>
          <div className="rounded-xl border border-border bg-muted/20 p-4">
            <pre className="text-sm font-mono text-foreground whitespace-pre-wrap break-all">
              {command}
            </pre>
          </div>
          <div className="flex items-center gap-3">
            <Button onClick={handleCopy} variant="default" size="sm" className="gap-2">
              {copied ? <CheckCheck className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied!' : 'Copy to Clipboard'}
            </Button>
            {copied && (
              <span className="text-xs text-muted-foreground font-sans">
                Paste this in Claude Code to start generating.
              </span>
            )}
          </div>

          {/* Textarea fallback for when clipboard API is unavailable */}
          <noscript>
            <textarea
              readOnly
              value={command}
              className="w-full h-32 font-mono text-sm p-3 rounded-lg border border-border bg-background"
            />
          </noscript>
        </div>
      )}

      {!canGenerate && articleUrl && (
        <p className="text-sm text-muted-foreground font-sans">
          Select at least an <span className="font-semibold">overlay</span> template to generate the command.
        </p>
      )}

      {/* Upload Section — admin only */}
      {isAdmin && (
        <div className="border-t border-border pt-6">
          <button
            onClick={() => setShowUpload(!showUpload)}
            className="flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors font-sans"
          >
            {showUpload ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            Upload Template (Admin)
          </button>
          {showUpload && (
            <div className="mt-4">
              <TemplateUploadForm userId={userId} onUploaded={loadTemplates} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
