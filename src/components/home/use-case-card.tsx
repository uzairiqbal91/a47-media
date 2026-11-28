'use client'

import { MediaCard } from '@/components/patterns/MediaCard'

export interface UseCaseCardProps {
  title: string
  line: string
  coverSrc: string
  videoSrc?: string
  kind?: 'image' | 'video' | 'audio'
  aspectRatio?: number
  coverLoading?: 'eager' | 'lazy' | 'visible'
  href?: string
  onOpen?: () => void
  onRecreate?: () => void
  paused?: boolean
  className?: string
}

export function UseCaseCard({ title, line, coverSrc, videoSrc, kind, aspectRatio = 16 / 9, coverLoading = 'lazy', href, onOpen, onRecreate, paused, className }: UseCaseCardProps) {
  return (
    <MediaCard
      title={title}
      detail={line}
      posterSrc={coverSrc}
      videoSrc={videoSrc}
      kind={kind ?? (videoSrc ? 'video' : 'image')}
      aspectRatio={aspectRatio}
      coverLoading={coverLoading}
      href={href}
      onOpen={onOpen}
      onRecreate={onRecreate}
      paused={paused}
      className={className}
    />
  )
}
