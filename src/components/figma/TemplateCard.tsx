'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { MoreVertical, Pencil, ImageIcon, Trash2 } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Layer } from '@/lib/figma/types'

interface TemplateCardProps {
  id: string
  name: string
  inputFieldCount: number
  previewUrl?: string | null
  dimensions?: string
  onDelete?: (id: string) => void
  /** Pre-loaded layer data from list API (avoids extra fetch for inline preview) */
  preloadedLayers?: any[]
  /** Pre-loaded background color */
  backgroundColor?: string | null
}

export function TemplateCard({ id, name, inputFieldCount, previewUrl, dimensions, onDelete, preloadedLayers, backgroundColor }: TemplateCardProps) {
  return (
    <div className="bg-card rounded-xl border hover:shadow-md hover:border-foreground/20 transition-all duration-300 overflow-hidden">
      {/* Thumbnail */}
      <div className="w-full aspect-video bg-muted/50 border-b flex items-center justify-center overflow-hidden">
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt={name}
            className="w-full h-full object-contain"
            loading="lazy"
          />
        ) : (
          <LayerPreview templateId={id} preloadedLayers={preloadedLayers} preloadedBg={backgroundColor} />
        )}
      </div>

      {/* Info */}
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground truncate">{name}</h3>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="p-1 rounded-md hover:bg-muted transition-colors shrink-0">
                <MoreVertical className="w-4 h-4 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              <DropdownMenuItem asChild>
                <Link href={`/dashboard/templates/${id}`} className="flex items-center gap-2 cursor-pointer">
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={`/dashboard/templates/${id}/render`} className="flex items-center gap-2 cursor-pointer">
                  <ImageIcon className="w-3.5 h-3.5" />
                  Render
                </Link>
              </DropdownMenuItem>
              {onDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => onDelete(id)}
                    className="flex items-center gap-2 cursor-pointer text-destructive focus:text-destructive"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex items-center gap-2 mt-2">
          <span className="px-2 py-0.5 bg-primary/10 text-primary text-xs font-semibold rounded-full">
            {inputFieldCount} input{inputFieldCount !== 1 ? 's' : ''}
          </span>
          {dimensions && (
            <span className="px-2 py-0.5 bg-muted text-muted-foreground text-xs font-medium rounded-full">
              {dimensions}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

/** Map a DB layer row to a frontend Layer object */
function mapDbLayer(lr: any): Layer {
  return {
    id: lr.layer_key,
    name: lr.name,
    type: lr.layer_type,
    x: lr.x, y: lr.y, width: lr.width, height: lr.height,
    opacity: lr.opacity,
    fillColor: lr.fill_color || undefined,
    textColor: lr.text_color || undefined,
    fontFamily: lr.font_family || undefined,
    fontWeight: lr.font_weight || undefined,
    fontSize: lr.font_size || undefined,
    textAlign: lr.text_align || undefined,
    lineHeight: lr.line_height || undefined,
    gradientStops: lr.gradient_stops || undefined,
    assetUrl: lr.asset_url || undefined,
    inputName: lr.input_name || undefined,
    borderRadius: lr.border_radius || undefined,
    requiresInput: lr.requires_input,
    textContent: lr.text_content || undefined,
  }
}

/** Inline CSS preview for templates without a rendered preview_url (e.g. AI-generated). */
function LayerPreview({
  templateId,
  preloadedLayers,
  preloadedBg,
}: {
  templateId: string
  preloadedLayers?: any[]
  preloadedBg?: string | null
}) {
  // Parse preloaded layers synchronously so they're available on first render (no flash)
  const hasPreload = !!(preloadedLayers && preloadedLayers.length > 0)

  const [layers, setLayers] = useState<Layer[] | null>(() => {
    if (hasPreload) {
      return [...preloadedLayers!].sort((a: any, b: any) => a.layer_order - b.layer_order).map(mapDbLayer)
    }
    return null
  })
  const [bg, setBg] = useState<string>(preloadedBg || '#1a1a2e')
  const [dims, setDims] = useState({ w: 1080, h: 1350 })

  useEffect(() => {
    // If we already have layers from preload, skip fetch
    if (hasPreload) return

    // Fallback: fetch from API
    let cancelled = false
    fetch(`/api/figma/templates/${encodeURIComponent(templateId)}`)
      .then(r => r.json())
      .then(data => {
        if (cancelled || !data.template) return
        const t = data.template
        setDims({ w: t.width || 1080, h: t.height || 1350 })
        setBg(t.background_color || '#1a1a2e')
        if (data.layers) {
          const sorted = (data.layers as any[]).sort((a: any, b: any) => a.layer_order - b.layer_order)
          setLayers(sorted.map(mapDbLayer))
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [templateId, hasPreload])

  if (!layers) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <div className="w-12 h-8 rounded bg-muted-foreground/10 animate-pulse" />
      </div>
    )
  }

  // Scale to fit the card thumbnail (aspect-video ≈ 16:9 container)
  const containerW = 320
  const scale = containerW / dims.w
  const scaledH = dims.h * scale

  return (
    <div className="w-full h-full flex items-center justify-center overflow-hidden">
      {/* Wrapper sized to visual (post-scale) dimensions so flex centering works */}
      <div style={{ width: containerW, height: scaledH, position: 'relative', overflow: 'hidden', flexShrink: 0 }}>
        <div
          style={{
            width: dims.w,
            height: dims.h,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            position: 'absolute',
            top: 0,
            left: 0,
            backgroundColor: bg,
          }}
        >
        {layers.map((layer, i) => {
          if (layer.type === 'image') {
            return (
              <div
                key={i}
                className="absolute bg-white/5"
                style={{ left: layer.x, top: layer.y, width: layer.width, height: layer.height, opacity: layer.opacity }}
              />
            )
          }
          if (layer.type === 'overlay') {
            const g = layer.gradientStops
            return (
              <div
                key={i}
                className="absolute"
                style={{
                  left: layer.x, top: layer.y, width: layer.width, height: layer.height,
                  opacity: layer.opacity,
                  background: g
                    ? `linear-gradient(to bottom, ${g.map(s => `${s.color} ${s.position * 100}%`).join(', ')})`
                    : layer.fillColor || 'transparent',
                }}
              />
            )
          }
          if (layer.type === 'shape' || layer.type === 'decorative') {
            return (
              <div
                key={i}
                className="absolute overflow-hidden"
                style={{
                  left: layer.x, top: layer.y, width: layer.width, height: layer.height,
                  backgroundColor: layer.assetUrl ? 'transparent' : (layer.fillColor || 'transparent'),
                  borderRadius: layer.borderRadius || 0,
                  opacity: layer.opacity,
                }}
              >
                {layer.assetUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={layer.assetUrl} alt="" className="w-full h-full object-contain" />
                )}
              </div>
            )
          }
          if (layer.type === 'text') {
            return (
              <div
                key={i}
                className="absolute overflow-hidden"
                style={{
                  left: layer.x, top: layer.y, width: layer.width, height: layer.height,
                  color: layer.textColor || '#fff',
                  fontFamily: layer.fontFamily || 'Inter, sans-serif',
                  fontWeight: layer.fontWeight || 400,
                  fontSize: layer.fontSize || 16,
                  textAlign: (layer.textAlign as React.CSSProperties['textAlign']) || 'left',
                  lineHeight: layer.lineHeight || 1.2,
                  opacity: layer.opacity,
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
    </div>
  )
}
