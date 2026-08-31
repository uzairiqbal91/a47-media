import { Play } from 'lucide-react'

type InspirationType = 'image' | 'video'

interface InspirationPlaceholderProps {
  type: InspirationType
  title: string
  alt?: string
  previewSrc?: string
  posterSrc?: string
  width?: number
  height?: number
}

export function InspirationPlaceholder({
  type,
  title,
  alt,
  previewSrc,
  posterSrc,
  width,
  height,
}: InspirationPlaceholderProps) {
  const accessibleName = alt ?? `${type} inspiration: ${title}`

  if (!previewSrc) return null

  return (
    <div
      style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
      className="group relative overflow-hidden rounded-[14px] bg-muted"
    >
      {type === 'video' ? (
        <video
          aria-label={accessibleName}
          src={previewSrc}
          poster={posterSrc}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
        />
      ) : (
        <img
          src={previewSrc}
          alt={accessibleName}
          width={width}
          height={height}
          loading="lazy"
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
        />
      )}

      {type === 'video' && (
        <span className="absolute left-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
          <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden="true" />
        </span>
      )}

      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent px-4 pb-3 pt-10 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
        <p className="text-sm font-medium leading-tight text-white">{title}</p>
      </div>
    </div>
  )
}
