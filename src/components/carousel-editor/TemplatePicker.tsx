'use client'

import { useState, useEffect } from 'react'
import { getTemplates } from '@/lib/figma/api'
import type { TemplateListItem } from '@/lib/figma/api'
import { cn } from '@/lib/utils'

interface TemplatePickerProps {
  currentTemplateId?: string
  onSelect: (templateId: string) => void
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
      <div className="flex items-center justify-center p-6">
        <p className="text-xs text-muted-foreground">No templates available</p>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto p-3">
      <div className="grid grid-cols-2 gap-2">
        {templates.map((tpl) => {
          const isActive = tpl.id === currentTemplateId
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
