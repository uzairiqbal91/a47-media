import { Video } from 'lucide-react'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { GenerationStatePanel } from '@/components/shared/GenerationStatePanel'

export function VideoDetailView({ item }: { item: MediaLibraryItem }) {
  if (item.status === 'failed') return <div className="aspect-video w-full max-w-4xl"><GenerationStatePanel status="failed" creditsRefunded={item.refunded} /></div>
  if (!item.mediaUrl) return <div className="flex aspect-video w-full max-w-4xl flex-col items-center justify-center gap-3 rounded-[22px] bg-muted text-muted-foreground"><Video className="h-8 w-8" aria-hidden="true" /><p className="text-sm">{item.status}</p></div>
  return <video key={item.id} controls autoPlay preload="auto" playsInline src={item.mediaUrl} poster={item.posterUrl ?? undefined} className="aspect-video w-full max-w-4xl rounded-[22px] bg-secondary object-contain" aria-label={item.title} />
}
