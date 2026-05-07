import Image from 'next/image'
import { cn } from '@/lib/utils'

type Props = {
  src: string
  alt: string
  caption?: React.ReactNode
  width: number
  height: number
  className?: string
  priority?: boolean
}

// §6.10 Embedded chart with citation underneath.
export function EmbeddedChart({
  src,
  alt,
  caption,
  width,
  height,
  className,
  priority,
}: Props) {
  return (
    <figure className={cn('flex flex-col gap-4', className)}>
      <div className="overflow-hidden rounded-sm border border-editorial-rule bg-white">
        <Image
          src={src}
          alt={alt}
          width={width}
          height={height}
          priority={priority}
          className="h-auto w-full"
          sizes="(max-width: 768px) 100vw, 800px"
        />
      </div>
      {caption && (
        <figcaption className="font-editorial-sans text-sm italic leading-relaxed text-editorial-muted">
          {caption}
        </figcaption>
      )}
    </figure>
  )
}
