'use client'

import { useState } from 'react'
import { Video } from 'lucide-react'
import { VideoCard } from './VideoCard'
import { VideoLightbox } from './VideoLightbox'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
interface VideoHistoryListProps {
  videos: AiVideoGeneration[]
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
  onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>, frameBase64?: string) => void
  availableSlots: number
}

export function VideoHistoryList({ videos, onDelete, onRetry, onRefine, onSubmitRefined, availableSlots }: VideoHistoryListProps) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  if (videos.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center text-center max-w-[400px] mx-auto py-24">
        <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-4">
          <Video className="h-8 w-8 text-primary" />
        </div>
        <h3 className="text-lg font-semibold text-foreground font-display mb-1">Create your first video</h3>
        <p className="text-sm text-muted-foreground font-sans max-w-sm">
          Describe a scene in the panel on the left to generate AI videos. Your creations will appear here.
        </p>
      </div>
    )
  }

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {videos.map((video, i) => (
          <div
            key={video.id}
            {...(['pending', 'processing', 'downloading'].includes(video.status) ? { 'data-processing': '' } : {})}
          >
            <VideoCard
              video={video}
              onClick={() => setLightboxIndex(i)}
            />
          </div>
        ))}
      </div>

      {lightboxIndex !== null && (
        <VideoLightbox
          videos={videos}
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
          onSubmitRefined={(video, prompt, options, frameBase64) => {
            setLightboxIndex(null)
            onSubmitRefined(video, prompt, options, frameBase64)
          }}
          availableSlots={availableSlots}
        />
      )}
    </>
  )
}
