import { ImageIcon, Play } from 'lucide-react'

type InspirationType = 'image' | 'video'

interface InspirationPlaceholderProps {
  type: InspirationType
  title: string
  alt?: string
  width?: number
  height?: number
}

export function InspirationPlaceholder({ type, title, alt, width, height }: InspirationPlaceholderProps) {
  const isVideo = type === 'video'

  return (
    <div
      aria-label={alt ?? `${type} inspiration: ${title}`}
      style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
      className="relative overflow-hidden rounded-sm border border-sidebar-border bg-sidebar-accent p-4"
    >
      <div className="relative flex h-full flex-col justify-between">
        <div className="flex items-center justify-between text-secondary-foreground">
          {isVideo ? <Play className="h-5 w-5" aria-hidden="true" /> : <ImageIcon className="h-5 w-5" aria-hidden="true" />}
          <span className="font-sans text-xs font-semibold">{type}</span>
        </div>
        <div>
          {isVideo && <span className="mb-2 inline-flex rounded-sm border border-sidebar-border px-2 py-1 text-xs text-secondary-foreground">Preview unavailable</span>}
          <p className="font-display text-lg font-medium leading-tight text-secondary-foreground">{title}</p>
        </div>
      </div>
    </div>
  )
}
