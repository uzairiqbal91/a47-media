'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { VideoCard } from './VideoCard'
import { VideoPreviewDialog, type VideoPreviewItem } from '@/components/shared/VideoPreviewDialog'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { normalizeVideo } from '@/lib/media-library/normalize'
import { CreatorEmptyState } from '@/components/shared/CreatorEmptyState'
import { cn } from '@/lib/utils'
interface VideoHistoryListProps {
  videos: AiVideoGeneration[]
  onDelete: (id: string) => Promise<void>
  onPrefill: (video: AiVideoGeneration) => void | Promise<void>
  onUpdateMetadata: (video: AiVideoGeneration, update: { title?: string; isFavorite?: boolean }) => Promise<void>
  hasMore?: boolean
  isLoadingMore?: boolean
  onLoadMore?: () => void
  onCreate: () => void
  onPromoted?: (videoId: string) => void | Promise<void>
  view?: 'grid' | 'list'
}

export function VideoHistoryList({ videos, onDelete, onPrefill, onUpdateMetadata, hasMore, isLoadingMore, onLoadMore, onCreate, onPromoted, view = 'grid' }: VideoHistoryListProps) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const visibleVideos = videos.filter(video => video.status !== 'failed')

  if (visibleVideos.length === 0) {
    return <CreatorEmptyState kind="empty" onAction={onCreate} />
  }

  return (
    <>
      <div className={cn(view === 'grid' ? 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3' : 'grid grid-cols-1 gap-3')}>
        {visibleVideos.map((video, i) => (
          <div
            key={video.id}
            className="min-w-0"
            {...(['pending', 'processing', 'downloading'].includes(video.status) ? { 'data-processing': '' } : {})}
          >
            <VideoCard
              video={video}
              onClick={() => setLightboxIndex(i)}
              view={view}
            />
          </div>
        ))}
      </div>

      {hasMore && onLoadMore && (
        <div className="flex justify-center mt-6">
          <button
            onClick={onLoadMore}
            disabled={isLoadingMore}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground bg-muted/50 hover:bg-muted rounded-lg border border-border transition-colors disabled:opacity-50"
          >
            {isLoadingMore ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading...
              </>
            ) : (
              'Load more videos'
            )}
          </button>
        </div>
      )}

      {lightboxIndex !== null && (
        <VideoPreviewDialog
          open
          item={normalizeVideo(visibleVideos[lightboxIndex] as unknown as Record<string, unknown>, {
            display_name: visibleVideos[lightboxIndex].display_name ?? null,
            is_favorite: visibleVideos[lightboxIndex].is_favorite === true,
          }) as VideoPreviewItem}
          onOpenChange={(open) => { if (!open) setLightboxIndex(null) }}
          onPrevious={lightboxIndex > 0 ? () => setLightboxIndex(lightboxIndex - 1) : undefined}
          onNext={lightboxIndex < visibleVideos.length - 1 ? () => setLightboxIndex(lightboxIndex + 1) : undefined}
          onUpdate={(_, update) => onUpdateMetadata(visibleVideos[lightboxIndex], update)}
          onDelete={() => onDelete(visibleVideos[lightboxIndex].id)}
          onCancel={() => onDelete(visibleVideos[lightboxIndex].id)}
          onPrefill={async () => {
            await onPrefill(visibleVideos[lightboxIndex])
            setLightboxIndex(null)
          }}
          onPromoted={onPromoted}
        />
      )}
    </>
  )
}
