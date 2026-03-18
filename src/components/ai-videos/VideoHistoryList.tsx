'use client'

import { VideoRow } from './VideoRow'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

interface VideoHistoryListProps {
  videos: AiVideoGeneration[]
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
  expandedId: string | null
  onToggleExpand: (id: string) => void
}

export function VideoHistoryList({ videos, onDelete, onRetry, onRefine, expandedId, onToggleExpand }: VideoHistoryListProps) {
  if (videos.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center px-6">
        <div className="w-16 h-16 rounded-2xl bg-muted flex items-center justify-center mb-4">
          <svg className="h-8 w-8 text-muted-foreground/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M15 10l4.553-2.069A1 1 0 0121 8.82v6.36a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
        </div>
        <h3 className="text-sm font-semibold text-foreground mb-1">No videos yet</h3>
        <p className="text-xs text-muted-foreground max-w-xs">
          Type a prompt to the left to generate your first AI video.
        </p>
      </div>
    )
  }

  return (
    <div className="divide-y divide-border">
      {videos.map(video => (
        <VideoRow
          key={video.id}
          video={video}
          isExpanded={expandedId === video.id}
          onToggleExpand={onToggleExpand}
          onDelete={onDelete}
          onRetry={onRetry}
          onRefine={onRefine}
        />
      ))}
    </div>
  )
}
