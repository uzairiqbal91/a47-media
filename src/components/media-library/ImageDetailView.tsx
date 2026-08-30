import Image from 'next/image'
import { AlertCircle, ImageIcon } from 'lucide-react'
import type { MediaLibraryItem } from '@/lib/media-library/types'

export function ImageDetailView({ item }: { item: MediaLibraryItem }) {
  if (item.status === 'failed') return <div className="flex aspect-square w-full max-w-3xl flex-col items-center justify-center gap-3 border border-destructive/20 bg-destructive/5 p-8 text-center"><AlertCircle className="h-8 w-8 text-destructive" aria-hidden="true" /><p className="text-sm text-destructive">This generation failed.</p>{item.refunded && <p className="text-xs text-muted-foreground">Credits were refunded.</p>}</div>
  if (!item.mediaUrl) return <div className="flex aspect-square w-full max-w-3xl flex-col items-center justify-center gap-3 border border-border bg-muted text-muted-foreground"><ImageIcon className="h-8 w-8" aria-hidden="true" /><p className="text-sm">{item.status}</p></div>
  return <div className="relative aspect-square w-full max-w-3xl overflow-hidden"><Image src={item.mediaUrl} alt={item.title} fill unoptimized sizes="(max-width: 1024px) 100vw, 70vw" className="object-contain" /></div>
}
