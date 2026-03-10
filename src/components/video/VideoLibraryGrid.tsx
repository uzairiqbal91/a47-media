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
  Share2,
  ExternalLink,
} from 'lucide-react'
import { VideoPreviewModal } from './VideoPreviewModal'
import type { VideoRecord } from '@/types/video'
import type { Dispatch, SetStateAction } from 'react'

const ITEMS_PER_PAGE = 9

// ── Platform definitions for the Share dropdown ─────────────────────────────
const SHARE_PLATFORMS = [
  {
    id: 'youtube',
    name: 'YouTube',
    color: '#FF0000',
    hoverBg: 'hover:bg-red-50',
    icon: (
      <svg className="w-5 h-5 text-[#FF0000] flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
      </svg>
    ),
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    color: '#010101',
    hoverBg: 'hover:bg-neutral-100',
    icon: (
      <svg className="w-5 h-5 text-[#010101] flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.33 6.33 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.17 8.17 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.01-.07z" />
      </svg>
    ),
  },
  {
    id: 'instagram',
    name: 'Instagram',
    color: '#E4405F',
    hoverBg: 'hover:bg-pink-50',
    icon: (
      <svg className="w-5 h-5 text-[#E4405F] flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
      </svg>
    ),
  },
  {
    id: 'facebook',
    name: 'Facebook',
    color: '#1877F2',
    hoverBg: 'hover:bg-blue-50',
    icon: (
      <svg className="w-5 h-5 text-[#1877F2] flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
        <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
      </svg>
    ),
  },
  {
    id: 'x',
    name: 'X (Twitter)',
    color: '#000000',
    hoverBg: 'hover:bg-neutral-100',
    icon: (
      <svg className="w-5 h-5 text-[#000000] flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    ),
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    color: '#0A66C2',
    hoverBg: 'hover:bg-blue-50',
    icon: (
      <svg className="w-5 h-5 text-[#0A66C2] flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
        <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
      </svg>
    ),
  },
] as const

interface VideoLibraryGridProps {
  videos: VideoRecord[]
  onDelete: (id: string) => Promise<void>
  openShareDropdown?: string | null
  setOpenShareDropdown?: Dispatch<SetStateAction<string | null>>
  onShareToYoutube?: (video: VideoRecord) => Promise<void>
  onShareToPlatform?: (video: VideoRecord, platform: string) => void
  isConnected?: (platform: string) => boolean
}

// ── Main Grid ────────────────────────────────────────────────────────────────
export function VideoLibraryGrid({
  videos,
  onDelete,
  openShareDropdown = null,
  setOpenShareDropdown,
  onShareToYoutube,
  onShareToPlatform,
  isConnected,
}: VideoLibraryGridProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(ITEMS_PER_PAGE)
  const [previewVideo, setPreviewVideo] = useState<VideoRecord | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [connectPrompt, setConnectPrompt] = useState<{ platformId: string; platformName: string; icon: React.ReactNode; color: string } | null>(null)

  const filteredVideos = useMemo(() => {
    if (!searchQuery) return videos
    const q = searchQuery.toLowerCase()
    return videos.filter(
      (v) =>
        v.title?.toLowerCase().includes(q) ||
        v.avatar?.toLowerCase().includes(q),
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

  const toggleShareDropdown = (e: React.MouseEvent, videoId: string) => {
    e.stopPropagation()
    setOpenShareDropdown?.((prev) => (prev === videoId ? null : videoId))
  }

  const handlePlatformClick = (e: React.MouseEvent, video: VideoRecord, platformId: string) => {
    e.stopPropagation()
    setOpenShareDropdown?.(null)

    // YouTube has its own dedicated handler (backward compat)
    if (platformId === 'youtube' && onShareToYoutube) {
      onShareToYoutube(video)
      return
    }

    // Check connection status — show branded prompt if not connected
    if (isConnected && !isConnected(platformId)) {
      const platform = SHARE_PLATFORMS.find((p) => p.id === platformId)
      setConnectPrompt({
        platformId,
        platformName: platform?.name ?? platformId,
        icon: platform?.icon ?? null,
        color: platform?.color ?? '#000',
      })
      return
    }

    // Platform is connected — delegate to parent handler
    onShareToPlatform?.(video, platformId)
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
                          variant={
                            video.status === 'completed'
                              ? 'default'
                              : video.status === 'failed'
                                ? 'destructive'
                                : 'secondary'
                          }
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
                      {/* Preview */}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                        onClick={() => setPreviewVideo(video)}
                      >
                        <Play className="w-3.5 h-3.5" />
                      </Button>

                      {/* Share dropdown */}
                      {onShareToYoutube && setOpenShareDropdown && (
                        <div className="relative">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                            onClick={(e) => toggleShareDropdown(e, video.id)}
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </Button>

                          {openShareDropdown === video.id && (
                            <div className="absolute bottom-full right-0 mb-2 w-48 bg-white rounded-xl shadow-xl border border-neutral-200 overflow-hidden z-20">
                              <div className="p-2">
                                <p className="text-xs text-neutral-400 font-medium px-2 py-1 mb-1">
                                  Share to
                                </p>

                                {SHARE_PLATFORMS.map((platform) => {
                                  const connected = isConnected?.(platform.id) ?? false
                                  return (
                                    <button
                                      key={platform.id}
                                      onClick={(e) => handlePlatformClick(e, video, platform.id)}
                                      className={`flex items-center gap-3 px-3 py-2 rounded-lg ${platform.hoverBg} transition-colors group w-full text-left`}
                                    >
                                      {platform.icon}
                                      <span
                                        className="text-sm font-medium text-neutral-700 transition-colors flex-1"
                                        style={{ '--hover-color': platform.color } as React.CSSProperties}
                                      >
                                        {platform.name}
                                      </span>
                                      {!connected && (
                                        <ExternalLink className="w-3 h-3 text-neutral-300" />
                                      )}
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Delete */}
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
      <VideoPreviewModal video={previewVideo} onClose={() => setPreviewVideo(null)} />

      {/* Connect Platform Prompt */}
      {connectPrompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm"
          onClick={() => setConnectPrompt(null)}
        >
          <div
            className="relative w-full max-w-sm mx-4 bg-card rounded-2xl shadow-2xl overflow-hidden border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6 text-center">
              {/* Platform icon */}
              <div
                className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4"
                style={{ backgroundColor: `${connectPrompt.color}10` }}
              >
                <div className="scale-125">{connectPrompt.icon}</div>
              </div>

              <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
                Connect {connectPrompt.platformName}
              </h3>
              <p className="text-sm text-muted-foreground mb-6">
                You need to connect your {connectPrompt.platformName} account before sharing. Head to Settings to get started.
              </p>

              <div className="flex gap-3">
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => setConnectPrompt(null)}
                >
                  Cancel
                </Button>
                <Button
                  className="flex-1"
                  onClick={() => {
                    window.location.href = '/dashboard/settings?tab=integrations'
                  }}
                >
                  Go to Settings
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}