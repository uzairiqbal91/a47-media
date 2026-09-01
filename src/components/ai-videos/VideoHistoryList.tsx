'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { VideoCard } from './VideoCard'
import { VideoLightbox } from './VideoLightbox'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { CreatorEmptyState } from '@/components/shared/CreatorEmptyState'
import { cn } from '@/lib/utils'
interface VideoHistoryListProps {
  videos: AiVideoGeneration[]
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
  onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) => void
  availableSlots: number
  hasMore?: boolean
  isLoadingMore?: boolean
  onLoadMore?: () => void
  onCreate: () => void
  view?: 'grid' | 'list'
}

export function VideoHistoryList({ videos, onDelete, onRetry, onRefine, onSubmitRefined, availableSlots, hasMore, isLoadingMore, onLoadMore, onCreate, view = 'grid' }: VideoHistoryListProps) {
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
        <VideoLightbox
          videos={visibleVideos}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onDelete={async (id) => {
            await onDelete(id)
            setLightboxIndex(null)
          }}
          onRetry={(video) => {
            setLightboxIndex(null)
            onRetry(video)
          }}
          onRefine={onRefine}
          onSubmitRefined={(video, prompt, options) => {
            setLightboxIndex(null)
            onSubmitRefined(video, prompt, options)
          }}
          availableSlots={availableSlots}
        />
      )}
    </>
  )
}
