'use client'

import { useRef } from 'react'
import { ExternalLink } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { DownloadableTemplate } from './a47-internal-templates'

interface InternalTemplateCardProps {
  template: DownloadableTemplate
  isSelected: boolean
  onSelect: () => void
}

export function InternalTemplateCard({ template, isSelected, onSelect }: InternalTemplateCardProps) {
  const hasPreview = template.previewVideoUrl || template.previewImageUrl
  const videoRef = useRef<HTMLVideoElement>(null)

  function playPreview() {
    const video = videoRef.current
    if (!video) return
    // Upgrade preload lazily so we don't fetch N × metadata requests on mount.
    if (video.preload !== 'metadata') video.preload = 'metadata'
    video.play().catch(() => {
      // Autoplay policy or interrupted load — nothing to do, poster stays visible.
    })
  }

  function stopPreview() {
    const video = videoRef.current
    if (!video) return
    video.pause()
    video.currentTime = 0
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'relative flex flex-col rounded-xl text-left transition-all overflow-hidden w-full',
        isSelected
          ? 'ring-2 ring-primary border-2 border-primary bg-primary/5'
          : 'border border-border bg-background/60 hover:bg-muted/50 hover:border-muted-foreground/20'
      )}
      onFocus={hasPreview ? playPreview : undefined}
      onBlur={hasPreview ? stopPreview : undefined}
    >
      {/* Preview — hover/focus to play, loops silently */}
      {hasPreview && (
        <div
          className="group relative aspect-video bg-muted overflow-hidden"
          onMouseEnter={playPreview}
          onMouseLeave={stopPreview}
        >
          {template.previewVideoUrl ? (
            <>
              {template.previewImageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={template.previewImageUrl}
                  alt={`${template.name} preview`}
                  className="absolute inset-0 w-full h-full object-cover z-10 pointer-events-none transition-opacity duration-200 group-hover:opacity-0"
                />
              )}
              <video
                ref={videoRef}
                src={template.previewVideoUrl}
                muted
                loop
                playsInline
                preload="none"
                className="w-full h-full object-cover"
              />
            </>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={template.previewImageUrl}
              alt={`${template.name} preview`}
              className="w-full h-full object-cover"
            />
          )}
        </div>
      )}

      {/* Info */}
      <div className="p-3 flex-1">
        <p className="text-sm font-bold text-foreground font-display truncate">{template.name}</p>
        {template.description && (
          <p className="text-xs text-muted-foreground font-sans mt-0.5 line-clamp-2">
            {template.description}
          </p>
        )}
        {template.tags && template.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {template.tags.map(tag => (
              <span
                key={tag}
                className="text-xs bg-muted rounded-full px-2 py-0.5 text-muted-foreground font-sans"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {template.previewLinkUrl && (
          <a
            href={template.previewLinkUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 mt-2 text-xs text-primary hover:underline font-sans"
          >
            {template.previewLinkLabel ?? 'View full'}
            <ExternalLink className="w-3 h-3" />
          </a>
        )}

      </div>

      {/* Selected checkmark */}
      {isSelected && (
        <div className="absolute top-2 right-2 w-5 h-5 rounded-full bg-primary flex items-center justify-center z-20">
          <svg className="w-3 h-3 text-primary-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        </div>
      )}
    </button>
  )
}
