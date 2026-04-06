'use client'

import { useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Check, Copy, RefreshCw, Instagram, Linkedin, Twitter, Facebook, Music2 } from 'lucide-react'
import type { SocialPlatform, SocialPostConfig, SocialPostVariation } from '@/types/wizard'

interface SocialPostResultsPanelProps {
  config: SocialPostConfig
  variations: SocialPostVariation[]
  onSelect: (variation: SocialPostVariation) => void
  onRegenerate: () => void
  isRegenerating?: boolean
}

const PLATFORM_ICONS: Record<SocialPlatform, typeof Instagram> = {
  instagram: Instagram,
  linkedin: Linkedin,
  x: Twitter,
  facebook: Facebook,
  tiktok: Music2,
}

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X (Twitter)',
  facebook: 'Facebook',
  tiktok: 'TikTok',
}

const PLATFORM_LIMITS: Record<SocialPlatform, number> = {
  instagram: 2200,
  linkedin: 3000,
  x: 280,
  facebook: 63206,
  tiktok: 4000,
}

export function SocialPostResultsPanel({
  config,
  variations,
  onSelect,
  onRegenerate,
  isRegenerating = false,
}: SocialPostResultsPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const PlatformIcon = PLATFORM_ICONS[config.platform]
  const platformLabel = PLATFORM_LABELS[config.platform]
  const charLimit = PLATFORM_LIMITS[config.platform]

  const handleCopy = useCallback(async (variation: SocialPostVariation) => {
    const fullText = variation.hashtags.length > 0
      ? `${variation.text}\n\n${variation.hashtags.map(h => `#${h}`).join(' ')}`
      : variation.text
    await navigator.clipboard.writeText(fullText)
    setCopiedId(variation.id)
    setTimeout(() => setCopiedId(null), 2000)
  }, [])

  const handleSelect = useCallback((variation: SocialPostVariation) => {
    setSelectedId(variation.id)
    onSelect(variation)
  }, [onSelect])

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <PlatformIcon className="w-4 h-4 text-primary" />
            <h3 className="text-lg font-bold text-foreground font-display">
              {platformLabel} Post
            </h3>
          </div>
          <p className="text-sm text-muted-foreground font-sans">
            {variations.length} variations generated. Pick one or regenerate.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={onRegenerate}
          disabled={isRegenerating}
        >
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${isRegenerating ? 'animate-spin' : ''}`} />
          Regenerate
        </Button>
      </div>

      {/* Variations */}
      <div className="space-y-3">
        {variations.map((v, idx) => {
          const isSelected = selectedId === v.id
          const isCopied = copiedId === v.id
          const isOverLimit = v.characterCount > charLimit

          return (
            <div
              key={v.id}
              className={`rounded-xl border-2 p-4 transition-all cursor-pointer ${
                isSelected
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/40 hover:bg-muted/30'
              }`}
              onClick={() => handleSelect(v)}
            >
              {/* Variation header */}
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-muted-foreground font-sans uppercase">
                    Variation {idx + 1}
                  </span>
                  <span className="text-xs text-muted-foreground font-sans px-1.5 py-0.5 rounded bg-muted">
                    {v.tone}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-sans ${isOverLimit ? 'text-red-500 font-semibold' : 'text-muted-foreground'}`}>
                    {v.characterCount}/{charLimit}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      handleCopy(v)
                    }}
                    className="p-1 rounded hover:bg-muted transition-colors"
                    title="Copy to clipboard"
                  >
                    {isCopied ? (
                      <Check className="w-3.5 h-3.5 text-green-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                    )}
                  </button>
                </div>
              </div>

              {/* Post text */}
              <p className="text-sm text-foreground font-sans whitespace-pre-wrap leading-relaxed">
                {v.text}
              </p>

              {/* Hashtags */}
              {v.hashtags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {v.hashtags.map((h) => (
                    <span
                      key={h}
                      className="text-xs font-sans text-primary/80 bg-primary/5 px-2 py-0.5 rounded"
                    >
                      #{h}
                    </span>
                  ))}
                </div>
              )}

              {/* Selected indicator */}
              {isSelected && (
                <div className="mt-3 flex items-center gap-1.5 text-primary">
                  <Check className="w-3.5 h-3.5" />
                  <span className="text-xs font-semibold font-sans">Selected</span>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
