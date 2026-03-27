'use client'

import { useState } from 'react'
import { VideoCard } from './VideoCard'
import { VideoLightbox } from './VideoLightbox'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { GalleryViewMode } from '@/components/shared/GalleryViewToggle'

interface VideoHistoryListProps {
  videos: AiVideoGeneration[]
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
  onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) => void
  onSubmitSwapped?: (formData: { prompt: string; model: string; options: Record<string, unknown>; parentVideoId?: string }) => void
  availableSlots: number
  viewMode?: GalleryViewMode
}

export function VideoHistoryList({ videos, onDelete, onRetry, onRefine, onSubmitRefined, onSubmitSwapped, availableSlots, viewMode = 'detailed' }: VideoHistoryListProps) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  if (videos.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center px-6">
        <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mb-4">
          <svg className="h-8 w-8 text-muted-foreground/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M15 10l4.553-2.069A1 1 0 0121 8.82v6.36a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
        </div>
        <h3 className="text-lg font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-1">Create your first video</h3>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] max-w-sm">
          Describe a scene below to generate AI videos
        </p>
      </div>
    )
  }

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {videos.map((video, i) => (
          <div
            key={video.id}
            {...(['pending', 'processing', 'downloading'].includes(video.status) ? { 'data-processing': '' } : {})}
          >
            <VideoCard
              video={video}
              onClick={() => setLightboxIndex(i)}
              compact={viewMode === 'compact'}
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
          onSubmitRefined={(video, prompt, options) => {
            setLightboxIndex(null)
            onSubmitRefined(video, prompt, options)
          }}
          onSubmitSwapped={onSubmitSwapped ? (formData) => {
            setLightboxIndex(null)
            onSubmitSwapped(formData)
          } : undefined}
          availableSlots={availableSlots}
        />
      )}
    </>
  )
}
