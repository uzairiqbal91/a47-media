'use client'

import { useState, useMemo } from 'react'
import Image from 'next/image'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Search,
  ChevronDown,
  Clock,
  Play,
  Trash2,
  Video,
  Loader2,
} from 'lucide-react'
import { VideoPreviewModal } from './VideoPreviewModal'
import type { VideoRecord } from '@/types/video'

const ITEMS_PER_PAGE = 9

interface VideoLibraryGridProps {
  videos: VideoRecord[]
  onDelete: (id: string) => Promise<void>
}

export function VideoLibraryGrid({ videos, onDelete }: VideoLibraryGridProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(ITEMS_PER_PAGE)
  const [previewVideo, setPreviewVideo] = useState<VideoRecord | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const filteredVideos = useMemo(() => {
    if (!searchQuery) return videos
    const q = searchQuery.toLowerCase()
    return videos.filter(
      (v) =>
        v.title?.toLowerCase().includes(q) ||
        v.avatar?.toLowerCase().includes(q)
    )
  }, [videos, searchQuery])

  const visibleVideos = filteredVideos.slice(0, visibleCount)
  const hasMore = visibleCount < filteredVideos.length

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this video? This cannot be undone.')) return
    setDeletingId(id)
    try {
      await onDelete(id)
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <>
      <div className="space-y-5">
        {/* Search */}
        <div className="flex items-center gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setVisibleCount(ITEMS_PER_PAGE)
              }}
              placeholder="Search videos..."
              className="pl-9"
            />
          </div>
          <p className="text-xs text-muted-foreground whitespace-nowrap">
            <span className="font-semibold text-foreground">{filteredVideos.length}</span> videos
          </p>
        </div>

        {/* Grid */}
        {filteredVideos.length === 0 ? (
          <div className="py-16 text-center">
            <Video className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
            <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
              {searchQuery ? 'No videos match your search' : 'No videos yet'}
            </h3>
            <p className="text-sm text-muted-foreground">
              {searchQuery
                ? 'Try a different search term'
                : 'Generate your first video from the Create tab'}
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {visibleVideos.map((video) => (
                <div
                  key={video.id}
                  className="group flex flex-col rounded-[4px] border bg-card overflow-hidden hover:shadow-xl transition-all duration-300"
                >
                  {/* Thumbnail */}
                  <button
                    onClick={() => setPreviewVideo(video)}
                    className="relative aspect-video bg-muted overflow-hidden"
                  >
                    {video.thumbnail_url ? (
                      <Image
                        src={video.thumbnail_url}
                        alt={video.title}
                        fill
                        className="object-cover group-hover:scale-105 transition-transform duration-700"
                        sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Video className="w-8 h-8 text-muted-foreground/40" />
                      </div>
                    )}
                    <div className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/20 transition-colors">
                      <div className="w-10 h-10 rounded-full bg-white/90 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <Play className="w-5 h-5 text-foreground ml-0.5" />
                      </div>
                    </div>
                    {video.status && (
                      <div className="absolute top-2 right-2">
                        <Badge
                          variant={video.status === 'completed' ? 'default' : video.status === 'failed' ? 'destructive' : 'secondary'}
                          className="text-[10px]"
                        >
                          {video.status}
                        </Badge>
                      </div>
                    )}
                  </button>

                  {/* Body */}
                  <div className="flex-1 p-4 flex flex-col gap-2">
                    <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground text-base leading-tight line-clamp-2">
                      {video.title}
                    </h3>
                    <div className="flex items-center gap-2">
                      {video.aspect_ratio && (
                        <Badge variant="outline" className="text-[10px]">
                          {video.aspect_ratio}
                        </Badge>
                      )}
                      {video.language && (
                        <Badge variant="secondary" className="text-[10px]">
                          {video.language}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="px-4 py-3 bg-muted/50 border-t flex items-center justify-between">
                    <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(video.created_at).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                        onClick={() => setPreviewVideo(video)}
                      >
                        <Play className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                        onClick={() => handleDelete(video.id)}
                        disabled={deletingId === video.id}
                      >
                        {deletingId === video.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {hasMore && (
              <div className="flex justify-center py-4">
                <Button
                  variant="outline"
                  onClick={() => setVisibleCount((prev) => prev + ITEMS_PER_PAGE)}
                  className="gap-2"
                >
                  Load More
                  <ChevronDown className="w-4 h-4" />
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Preview Modal */}
      <VideoPreviewModal
        video={previewVideo}
        onClose={() => setPreviewVideo(null)}
      />
    </>
  )
}
