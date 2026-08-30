import { ImageIcon, Play } from 'lucide-react'

type InspirationType = 'image' | 'video'

interface InspirationPlaceholderProps {
  type: InspirationType
  title: string
}

export function InspirationPlaceholder({ type, title }: InspirationPlaceholderProps) {
  const isVideo = type === 'video'

  return (
    <div
      aria-label={`${type} inspiration: ${title}`}
      className={`relative overflow-hidden rounded-sm border border-white/15 bg-white/10 p-4 ${
        isVideo ? 'aspect-video' : 'aspect-[4/3]'
      }`}
    >
      <div className="relative flex h-full flex-col justify-between">
        <div className="flex items-center justify-between text-white/70">
          {isVideo ? <Play className="h-5 w-5" aria-hidden="true" /> : <ImageIcon className="h-5 w-5" aria-hidden="true" />}
          <span className="font-sans text-xs font-semibold">{type}</span>
        </div>
        <div>
          {isVideo && <span className="mb-2 inline-flex rounded-sm border border-white/20 px-2 py-1 text-xs text-white">Play preview</span>}
          <p className="font-display text-lg font-medium leading-tight text-white">{title}</p>
        </div>
      </div>
    </div>
  )
}
