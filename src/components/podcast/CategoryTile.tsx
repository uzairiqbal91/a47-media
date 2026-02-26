'use client'

import { Button } from '@/components/ui/button'
import { Loader2, Radio, AlertCircle } from 'lucide-react'
import type { PodcastCategory } from '@/types/podcast'

const CATEGORY_ICONS: Record<string, string> = {
  Technology: '💻',
  Politics: '🏛️',
  Business: '📊',
  Science: '🔬',
  Lifestyle: '🌿',
  Sports: '⚽',
  Entertainment: '🎬',
}

interface CategoryTileProps {
  category: PodcastCategory
  articleCount: number
  isGenerating: boolean
  generatingStage?: string
  onGenerate: () => void
  disabled?: boolean
}

export function CategoryTile({
  category,
  articleCount,
  isGenerating,
  generatingStage,
  onGenerate,
  disabled,
}: CategoryTileProps) {
  const hasEnoughArticles = articleCount >= 3
  const icon = CATEGORY_ICONS[category] || '📰'

  return (
    <div className="bg-card border rounded-lg p-5 flex flex-col gap-3 transition-smooth hover:border-primary/30">
      {/* Category header */}
      <div className="flex items-center gap-3">
        <span className="text-2xl">{icon}</span>
        <div className="flex-1 min-w-0">
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-semibold text-foreground">
            {category}
          </h3>
          <p className="text-xs text-muted-foreground">
            {articleCount} article{articleCount !== 1 ? 's' : ''} this week
          </p>
        </div>
      </div>

      {/* Status / Action */}
      {isGenerating ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span>{generatingStage || 'Generating...'}</span>
        </div>
      ) : !hasEnoughArticles ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <AlertCircle className="h-3.5 w-3.5" />
          <span>Not enough articles (need 3+)</span>
        </div>
      ) : (
        <Button
          size="sm"
          onClick={onGenerate}
          disabled={disabled || !hasEnoughArticles}
          className="w-full"
        >
          <Radio className="h-4 w-4 mr-2" />
          Generate Podcast
        </Button>
      )}
    </div>
  )
}
