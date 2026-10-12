'use client'

import { MediaCard } from '@/components/creation/media-card'

export type TemplateCardKind = 'starter' | 'library'

export interface TemplateCardProps {
  kind: TemplateCardKind
  title: string
  detail?: string
  coverSrc?: string | null
  videoSrc?: string | null
  aspectRatio?: number
  href?: string
  onOpen?: () => void
  onRecreate?: () => void
  linkLabel?: string
  templateId?: string
  paused?: boolean
  className?: string
}

export function TemplateCard({ title, detail, coverSrc, videoSrc, aspectRatio, href, onOpen, onRecreate, templateId, paused, className }: TemplateCardProps) {
  return (
    <MediaCard
      title={title}
      detail={detail}
      posterSrc={coverSrc}
      videoSrc={videoSrc}
      kind={videoSrc ? 'video' : 'image'}
      aspectRatio={aspectRatio}
      href={href}
      onOpen={onOpen}
      onRecreate={onRecreate}
      openLabel={`Open template: ${title}`}
      templateId={templateId}
      paused={paused}
      className={className}
    />
  )
}
