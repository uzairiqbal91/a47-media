'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { getTemplates } from '@/lib/figma/api'
import type { TemplateListItem } from '@/lib/figma/api'
import type { Layer } from '@/lib/figma/types'
import { cn } from '@/lib/utils'

interface TemplatePickerProps {
  currentTemplateId?: string
  onSelect: (templateId: string) => void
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

/** Inline CSS preview for templates without a rendered preview_url */
function MiniLayerPreview({ layers: rawLayers, bg, dims }: { layers: any[]; bg: string; dims: { w: number; h: number } }) {
  const parsed = rawLayers
    .sort((a: any, b: any) => a.layer_order - b.layer_order)
    .map(mapDbLayer)

  const scale = 160 / dims.w
  const scaledH = dims.h * scale

  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
      <div style={{ width: 160, height: scaledH, position: 'relative', overflow: 'hidden', flexShrink: 0 }}>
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
          {parsed.map((layer, i) => {
            if (layer.type === 'image') {
              return (
                <div key={i} className="absolute bg-white/5"
                  style={{ left: layer.x, top: layer.y, width: layer.width, height: layer.height, opacity: layer.opacity }} />
              )
            }
            if (layer.type === 'overlay') {
              const g = layer.gradientStops
              return (
                <div key={i} className="absolute"
                  style={{
                    left: layer.x, top: layer.y, width: layer.width, height: layer.height, opacity: layer.opacity,
                    background: g
                      ? `linear-gradient(to bottom, ${g.map(s => `${s.color} ${s.position * 100}%`).join(', ')})`
                      : layer.fillColor || 'transparent',
                  }} />
              )
            }
            if (layer.type === 'shape' || layer.type === 'decorative') {
              return (
                <div key={i} className="absolute overflow-hidden"
                  style={{
                    left: layer.x, top: layer.y, width: layer.width, height: layer.height,
                    backgroundColor: layer.assetUrl ? 'transparent' : (layer.fillColor || 'transparent'),
                    borderRadius: layer.borderRadius || 0, opacity: layer.opacity,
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
                <div key={i} className="absolute overflow-hidden"
                  style={{
                    left: layer.x, top: layer.y, width: layer.width, height: layer.height,
                    color: layer.textColor || '#fff', fontFamily: layer.fontFamily || 'Inter, sans-serif',
                    fontWeight: layer.fontWeight || 400, fontSize: layer.fontSize || 16,
                    textAlign: (layer.textAlign as React.CSSProperties['textAlign']) || 'left',
                    lineHeight: layer.lineHeight || 1.2, opacity: layer.opacity,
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

export function TemplatePicker({ currentTemplateId, onSelect }: TemplatePickerProps) {
  const [templates, setTemplates] = useState<TemplateListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getTemplates()
      .then((list) => {
        if (!cancelled) setTemplates(list)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Failed to load templates')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  if (loading) {
    return (
      <div className="grid grid-cols-2 gap-2 p-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="aspect-[4/5] rounded bg-muted animate-pulse" />
        ))}
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-3">
        <p className="text-xs text-destructive">{error}</p>
      </div>
    )
  }

  if (templates.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-6 gap-2">
        <p className="text-xs text-muted-foreground">No templates yet</p>
        <Link
          href="/dashboard/templates"
          className="text-xs text-primary hover:text-primary/80 font-medium transition-colors"
        >
          Generate one from your brand knowledge
        </Link>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto p-3">
      <div className="grid grid-cols-2 gap-2">
        {templates.map((tpl) => {
          const isActive = tpl.id === currentTemplateId
          const tplAny = tpl as any
          const hasLayers = tplAny.layers && tplAny.layers.length > 0
          return (
            <button
              key={tpl.id}
              onClick={() => onSelect(tpl.id)}
              className={cn(
                'group relative flex flex-col rounded border overflow-hidden text-left transition-colors',
                isActive
                  ? 'border-primary ring-1 ring-primary/30 bg-primary/5'
                  : 'border-border hover:border-muted-foreground/50 hover:bg-muted/50',
              )}
            >
              <div className="aspect-[4/5] bg-muted relative">
                {tpl.preview_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={tpl.preview_url}
                    alt={tpl.name}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                ) : hasLayers ? (
                  <MiniLayerPreview
                    layers={tplAny.layers}
                    bg={tplAny.background_color || '#1a1a2e'}
                    dims={{ w: tpl.width || 1080, h: tpl.height || 1350 }}
                  />
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-[9px] text-muted-foreground">No preview</span>
                  </div>
                )}
                {isActive && (
                  <div className="absolute top-1 right-1 bg-primary text-primary-foreground text-[8px] font-medium px-1 py-0.5 rounded">
                    Current
                  </div>
                )}
              </div>
              <div className="px-1.5 py-1 min-w-0">
                <p className="text-[10px] font-medium text-foreground truncate">{tpl.name}</p>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
