'use client'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Check, ImageIcon, Layers, Loader2 } from 'lucide-react'
import type { GeneratedTemplate } from './types'

interface Props {
  template: GeneratedTemplate
  onSelect: () => void
  isSaving: boolean
  disabled: boolean
}

export function TemplatePreviewCard({ template, onSelect, isSaving, disabled }: Props) {
  const scale = 200 / template.width
  const previewHeight = template.height * scale

  return (
    <div className="rounded-lg border bg-card overflow-hidden flex flex-col">
      <div className="relative overflow-hidden bg-muted" style={{ height: Math.min(previewHeight, 250) }}>
        <div
          style={{
            width: template.width,
            height: template.height,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            position: 'relative',
            backgroundColor: template.background?.color || '#000',
          }}
        >
          {template.layers.map((layer, i) => {
            if (layer.type === 'image') {
              return (
                <div
                  key={i}
                  className="absolute bg-muted-foreground/10 flex items-center justify-center"
                  style={{ left: layer.x, top: layer.y, width: layer.width, height: layer.height, opacity: layer.opacity ?? 1 }}
                >
                  <ImageIcon className="w-8 h-8 text-muted-foreground/30" />
                </div>
              )
            }
            if (layer.type === 'overlay') {
              const gradient = layer.gradientStops
              return (
                <div
                  key={i}
                  className="absolute"
                  style={{
                    left: layer.x,
                    top: layer.y,
                    width: layer.width,
                    height: layer.height,
                    opacity: layer.opacity ?? 1,
                    background: gradient
                      ? `linear-gradient(to bottom, ${gradient.map(s => `${s.color} ${s.position * 100}%`).join(', ')})`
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
                    left: layer.x,
                    top: layer.y,
                    width: layer.width,
                    height: layer.height,
                    backgroundColor: layer.assetUrl ? 'transparent' : (layer.fillColor || 'transparent'),
                    borderRadius: layer.borderRadius || 0,
                    opacity: layer.opacity ?? 1,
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
                <div
                  key={i}
                  className="absolute overflow-hidden"
                  style={{
                    left: layer.x,
                    top: layer.y,
                    width: layer.width,
                    height: layer.height,
                    color: layer.textColor || '#fff',
                    fontFamily: layer.fontFamily || 'Inter',
                    fontWeight: layer.fontWeight || 400,
                    fontSize: layer.fontSize || 16,
                    textAlign: (layer.textAlign as React.CSSProperties['textAlign']) || 'left',
                    lineHeight: layer.lineHeight || 1.2,
                    opacity: layer.opacity ?? 1,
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
