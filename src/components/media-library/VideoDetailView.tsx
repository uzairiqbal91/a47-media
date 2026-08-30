import { AlertCircle, Video } from 'lucide-react'
import type { MediaLibraryItem } from '@/lib/media-library/types'

export function VideoDetailView({ item }: { item: MediaLibraryItem }) {
  if (item.status === 'failed') return <div className="flex aspect-video w-full max-w-4xl flex-col items-center justify-center gap-3 border border-destructive/20 bg-destructive/5 p-8 text-center"><AlertCircle className="h-8 w-8 text-destructive" aria-hidden="true" /><p className="text-sm text-destructive">This generation failed.</p>{item.refunded && <p className="text-xs text-muted-foreground">Credits were refunded.</p>}</div>
  if (!item.mediaUrl) return <div className="flex aspect-video w-full max-w-4xl flex-col items-center justify-center gap-3 border border-border bg-muted text-muted-foreground"><Video className="h-8 w-8" aria-hidden="true" /><p className="text-sm">{item.status}</p></div>
  return <video key={item.id} controls autoPlay preload="auto" playsInline src={item.mediaUrl} poster={item.posterUrl ?? undefined} className="aspect-video w-full max-w-4xl bg-secondary object-contain" aria-label={item.title} />
}
