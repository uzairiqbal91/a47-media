import { Play } from 'lucide-react'
import { cn } from '@/lib/utils'

type InspirationType = 'image' | 'video'

interface InspirationPlaceholderProps {
  type: InspirationType
  title: string
  alt?: string
  previewSrc?: string
  posterSrc?: string
  width?: number
  height?: number
  featured?: boolean
  className?: string
  mediaClassName?: string
  showDetails?: boolean
}

export function InspirationPlaceholder({
  type,
  title,
  alt,
  previewSrc,
  posterSrc,
  width,
  height,
  featured = false,
  className,
  mediaClassName,
  showDetails = true,
}: InspirationPlaceholderProps) {
  const accessibleName = alt ?? `${type} inspiration: ${title}`

  if (!previewSrc) return null

  return (
    <div
      style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
      className={cn(
        'group relative overflow-hidden rounded-[14px] bg-muted lg:h-full',
        featured && 'lg:!aspect-auto',
        className,
      )}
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
          className={cn(
            'h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]',
            mediaClassName,
          )}
        />
      ) : (
        <img
          src={previewSrc}
          alt={accessibleName}
          width={width}
          height={height}
          loading="lazy"
          className={cn(
            'h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]',
            mediaClassName,
          )}
        />
      )}

      {type === 'video' && (
        <span className="absolute left-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
          <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden="true" />
        </span>
      )}

      {showDetails && (
        <div className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent px-4 pb-4 pt-14 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 ${featured ? 'lg:opacity-100' : 'opacity-0'}`}>
          <p className={featured ? 'text-base font-semibold leading-tight text-white lg:text-xl' : 'text-sm font-medium leading-tight text-white'}>{title}</p>
          {featured && <span className="mt-3 hidden w-fit rounded-full bg-white px-4 py-2 text-xs font-semibold text-neutral-950 shadow-sm lg:inline-flex">Make something like this</span>}
        </div>
      )}
    </div>
  )
}
