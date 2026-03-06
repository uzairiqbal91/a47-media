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
  X,
} from 'lucide-react'
import { VideoPreviewModal } from './VideoPreviewModal'
import type { VideoRecord } from '@/types/video'
import type { Dispatch, SetStateAction } from 'react'

const ITEMS_PER_PAGE = 9

interface VideoLibraryGridProps {
  videos: VideoRecord[]
  onDelete: (id: string) => Promise<void>
  openShareDropdown?: string | null
  setOpenShareDropdown?: Dispatch<SetStateAction<string | null>>
  onShareToYoutube?: (video: VideoRecord) => Promise<void>
}

// ── TikTok Modal ─────────────────────────────────────────────────────────────
interface TikTokModalProps {
  video: VideoRecord
  onClose: () => void
}

function TikTokModal({ video, onClose }: TikTokModalProps) {
  const [caption, setCaption] = useState(video.title ?? '')
  const [privacyLevel, setPrivacyLevel] = useState<
    'SELF_ONLY' | 'MUTUAL_FOLLOW_FRIENDS' | 'FOLLOWER_OF_CREATOR' | 'PUBLIC_TO_EVERYONE'
  >('SELF_ONLY')
  const [uploading, setUploading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handlePost = async () => {
    setUploading(true)
    setError(null)
    try {
      const res = await fetch('/api/tiktok/post-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_output_id: video.id,
          caption,
          privacy_level: privacyLevel,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Upload failed')
      setDone(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div className="relative w-full max-w-md mx-4 bg-white rounded-2xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div className="flex items-center gap-2.5">
            <svg className="w-6 h-6 text-[#010101]" viewBox="0 0 24 24" fill="currentColor">
              <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.33 6.33 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.17 8.17 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.01-.07z" />
            </svg>
            <span className="font-semibold text-neutral-800 text-base">Share to TikTok</span>
          </div>
          <button onClick={onClose} className="text-neutral-400 hover:text-neutral-600 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {done ? (
          <div className="px-5 py-10 text-center">
            <div className="w-14 h-14 rounded-full bg-green-50 flex items-center justify-center mx-auto mb-4">
              <svg className="w-7 h-7 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <p className="font-semibold text-neutral-800 text-lg mb-1">Upload started!</p>
            <p className="text-sm text-neutral-500">Your video is being processed by TikTok and will appear on your profile shortly.</p>
            <Button className="mt-6 w-full" onClick={onClose}>Done</Button>
          </div>
        ) : (
          <div className="px-5 py-5 space-y-4">
            {video.thumbnail_url && (
              <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-neutral-100">
                <Image src={video.thumbnail_url} alt={video.title} fill className="object-cover" />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1.5">Caption</label>
              <textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                maxLength={2200}
                rows={3}
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-800 resize-none focus:outline-none focus:ring-2 focus:ring-[#010101]/20"
                placeholder="Write a caption..."
              />
              <p className="text-right text-[10px] text-neutral-400 mt-0.5">{caption.length}/2200</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1.5">Privacy</label>
              <select
                value={privacyLevel}
                onChange={(e) => setPrivacyLevel(e.target.value as typeof privacyLevel)}
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-800 focus:outline-none focus:ring-2 focus:ring-[#010101]/20 bg-white"
              >
                <option value="SELF_ONLY">Private (Only me)</option>
                <option value="MUTUAL_FOLLOW_FRIENDS">Friends</option>
                <option value="FOLLOWER_OF_CREATOR">Followers</option>
                <option value="PUBLIC_TO_EVERYONE">Public</option>
              </select>
            </div>
            {error && <p className="text-xs text-red-500 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
            <div className="flex gap-3 pt-1">
              <Button variant="outline" className="flex-1" onClick={onClose} disabled={uploading}>Cancel</Button>
              <Button
                className="flex-1 bg-[#010101] hover:bg-neutral-800 text-white"
                onClick={handlePost}
                disabled={uploading || !caption.trim()}
              >
                {uploading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Posting…</> : 'Post'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Facebook Modal ────────────────────────────────────────────────────────────
interface FacebookModalProps {
  video: VideoRecord
  onClose: () => void
}

function FacebookModal({ video, onClose }: FacebookModalProps) {
  const [title, setTitle] = useState(video.title ?? '')
  const [description, setDescription] = useState('')
  const [targetType, setTargetType] = useState<'personal' | 'page'>('personal')
  const [pageId, setPageId] = useState('')
  const [pages, setPages] = useState<{ page_id: string; page_name: string }[]>([])
  const [loadingPages, setLoadingPages] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Load pages when "Page" target is selected
  const handleTargetTypeChange = async (type: 'personal' | 'page') => {
    setTargetType(type)
    if (type === 'page' && pages.length === 0) {
      setLoadingPages(true)
      try {
        const res = await fetch('/api/facebook/pages')
        const data = await res.json()
        if (res.ok && data.pages) {
          setPages(data.pages)
          if (data.pages.length > 0) setPageId(data.pages[0].page_id)
        }
      } catch {
        setError('Failed to load pages')
      } finally {
        setLoadingPages(false)
      }
    }
  }

  const handlePost = async () => {
    setUploading(true)
    setError(null)
    try {
      const res = await fetch('/api/facebook/post-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content_output_id: video.id,
          title,
          description,
          target_type: targetType,
          page_id: targetType === 'page' ? pageId : undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Upload failed')
      setDone(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div className="relative w-full max-w-md mx-4 bg-white rounded-2xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div className="flex items-center gap-2.5">
            <svg className="w-6 h-6 text-[#1877F2]" viewBox="0 0 24 24" fill="currentColor">
              <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
            </svg>
            <span className="font-semibold text-neutral-800 text-base">Share to Facebook</span>
          </div>
          <button onClick={onClose} className="text-neutral-400 hover:text-neutral-600 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {done ? (
          <div className="px-5 py-10 text-center">
            <div className="w-14 h-14 rounded-full bg-green-50 flex items-center justify-center mx-auto mb-4">
              <svg className="w-7 h-7 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <p className="font-semibold text-neutral-800 text-lg mb-1">Upload started!</p>
            <p className="text-sm text-neutral-500">Your video is being uploaded to Facebook and will appear shortly.</p>
            <Button className="mt-6 w-full" onClick={onClose}>Done</Button>
          </div>
        ) : (
          <div className="px-5 py-5 space-y-4">
            {video.thumbnail_url && (
              <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-neutral-100">
                <Image src={video.thumbnail_url} alt={video.title} fill className="object-cover" />
              </div>
            )}

            {/* Title */}
            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1.5">Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-800 focus:outline-none focus:ring-2 focus:ring-[#1877F2]/20"
                placeholder="Video title"
              />
            </div>

            {/* Description */}
            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1.5">Description</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-800 resize-none focus:outline-none focus:ring-2 focus:ring-[#1877F2]/20"
                placeholder="Write a description..."
              />
            </div>

            {/* Post to */}
            <div>
              <label className="block text-xs font-medium text-neutral-500 mb-1.5">Post to</label>
              <select
                value={targetType}
                onChange={(e) => handleTargetTypeChange(e.target.value as 'personal' | 'page')}
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-800 focus:outline-none focus:ring-2 focus:ring-[#1877F2]/20 bg-white"
              >
                <option value="personal">My Timeline</option>
                <option value="page">My Page</option>
              </select>
            </div>

            {/* Page selector */}
            {targetType === 'page' && (
              <div>
                <label className="block text-xs font-medium text-neutral-500 mb-1.5">Select Page</label>
                {loadingPages ? (
                  <div className="flex items-center gap-2 text-sm text-neutral-500">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading pages...
                  </div>
                ) : pages.length === 0 ? (
                  <p className="text-xs text-neutral-400">No pages found on your account.</p>
                ) : (
                  <select
                    value={pageId}
                    onChange={(e) => setPageId(e.target.value)}
                    className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-800 focus:outline-none focus:ring-2 focus:ring-[#1877F2]/20 bg-white"
                  >
                    {pages.map((p) => (
                      <option key={p.page_id} value={p.page_id}>{p.page_name}</option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {error && <p className="text-xs text-red-500 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

            <div className="flex gap-3 pt-1">
              <Button variant="outline" className="flex-1" onClick={onClose} disabled={uploading}>Cancel</Button>
              <Button
                className="flex-1 bg-[#1877F2] hover:bg-[#1877F2]/90 text-white"
                onClick={handlePost}
                disabled={uploading || !title.trim() || (targetType === 'page' && !pageId)}
              >
                {uploading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Posting…</> : 'Post'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Main Grid ─────────────────────────────────────────────────────────────────
export function VideoLibraryGrid({
  videos,
  onDelete,
  openShareDropdown = null,
  setOpenShareDropdown,
  onShareToYoutube,
}: VideoLibraryGridProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(ITEMS_PER_PAGE)
  const [previewVideo, setPreviewVideo] = useState<VideoRecord | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [tiktokVideo, setTiktokVideo] = useState<VideoRecord | null>(null)
  const [facebookVideo, setFacebookVideo] = useState<VideoRecord | null>(null)

  const filteredVideos = useMemo(() => {
    if (!searchQuery) return videos
    const q = searchQuery.toLowerCase()
    return videos.filter(
      (v) => v.title?.toLowerCase().includes(q) || v.avatar?.toLowerCase().includes(q),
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

  const handleTikTokClick = (e: React.MouseEvent, video: VideoRecord) => {
    e.stopPropagation()
    setOpenShareDropdown?.(null)
    setTiktokVideo(video)
  }

  const handleFacebookClick = (e: React.MouseEvent, video: VideoRecord) => {
    e.stopPropagation()
    setOpenShareDropdown?.(null)
    setFacebookVideo(video)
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
              onChange={(e) => { setSearchQuery(e.target.value); setVisibleCount(ITEMS_PER_PAGE) }}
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
              {searchQuery ? 'Try a different search term' : 'Generate your first video from the Create tab'}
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
                  <button onClick={() => setPreviewVideo(video)} className="relative aspect-video bg-muted overflow-hidden">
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
                      {video.aspect_ratio && <Badge variant="outline" className="text-[10px]">{video.aspect_ratio}</Badge>}
                      {video.language && <Badge variant="secondary" className="text-[10px]">{video.language}</Badge>}
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="px-4 py-3 bg-muted/50 border-t flex items-center justify-between">
                    <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(video.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </span>

                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost" size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                        onClick={() => setPreviewVideo(video)}
                      >
                        <Play className="w-3.5 h-3.5" />
                      </Button>

                      {/* Share dropdown */}
                      {onShareToYoutube && setOpenShareDropdown && (
                        <div className="relative">
                          <Button
                            variant="ghost" size="sm"
                            className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                            onClick={(e) => toggleShareDropdown(e, video.id)}
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </Button>

                          {openShareDropdown === video.id && (
                            <div className="absolute bottom-full right-0 mb-2 w-44 bg-white rounded-xl shadow-xl border border-neutral-200 overflow-hidden z-20">
                              <div className="p-2">
                                <p className="text-xs text-neutral-400 font-medium px-2 py-1 mb-1">Share to</p>

                                {/* YouTube */}
                                <button
                                  onClick={(e) => { e.stopPropagation(); onShareToYoutube(video) }}
                                  className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-red-50 transition-colors group w-full text-left"
                                >
                                  <svg className="w-5 h-5 text-[#FF0000] flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                                  </svg>
                                  <span className="text-sm font-medium text-neutral-700 group-hover:text-[#FF0000] transition-colors">YouTube</span>
                                </button>

                                {/* TikTok */}
                                <button
                                  onClick={(e) => handleTikTokClick(e, video)}
                                  className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-neutral-100 transition-colors group w-full text-left"
                                >
                                  <svg className="w-5 h-5 text-[#010101] flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.33 6.33 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.17 8.17 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.01-.07z" />
                                  </svg>
                                  <span className="text-sm font-medium text-neutral-700 group-hover:text-[#010101] transition-colors">TikTok</span>
                                </button>

                                {/* Facebook */}
                                <button
                                  onClick={(e) => handleFacebookClick(e, video)}
                                  className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-blue-50 transition-colors group w-full text-left"
                                >
                                  <svg className="w-5 h-5 text-[#1877F2] flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                                  </svg>
                                  <span className="text-sm font-medium text-neutral-700 group-hover:text-[#1877F2] transition-colors">Facebook</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Delete */}
                      <Button
                        variant="ghost" size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                        onClick={() => handleDelete(video.id)}
                        disabled={deletingId === video.id}
                      >
                        {deletingId === video.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {hasMore && (
              <div className="flex justify-center py-4">
                <Button variant="outline" onClick={() => setVisibleCount((prev) => prev + ITEMS_PER_PAGE)} className="gap-2">
                  Load More <ChevronDown className="w-4 h-4" />
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <VideoPreviewModal video={previewVideo} onClose={() => setPreviewVideo(null)} />
      {tiktokVideo && <TikTokModal video={tiktokVideo} onClose={() => setTiktokVideo(null)} />}
      {facebookVideo && <FacebookModal video={facebookVideo} onClose={() => setFacebookVideo(null)} />}
    </>
  )
}