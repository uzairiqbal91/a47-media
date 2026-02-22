'use client'

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Download, Clock } from 'lucide-react'
import type { VideoRecord } from '@/types/video'

interface VideoPreviewModalProps {
  video: VideoRecord | null
  onClose: () => void
}

export function VideoPreviewModal({ video, onClose }: VideoPreviewModalProps) {
  if (!video) return null

  return (
    <Dialog open={!!video} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-3xl p-0 gap-0">
        <DialogHeader className="px-6 pt-6 pb-3">
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold line-clamp-1">
            {video.title}
          </DialogTitle>
        </DialogHeader>

        {/* Video Player */}
        <div className="px-6">
          <div className="rounded-lg overflow-hidden border bg-black">
            <video
              src={video.video_url}
              controls
              autoPlay
              className="w-full"
              poster={video.thumbnail_url || undefined}
            />
          </div>
        </div>

        {/* Metadata + Actions */}
        <div className="px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {new Date(video.created_at).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </span>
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
          <a
            href={video.video_url}
            download
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button variant="outline" size="sm" className="gap-1.5">
              <Download className="w-3.5 h-3.5" />
              Download
            </Button>
          </a>
        </div>
      </DialogContent>
    </Dialog>
  )
}
