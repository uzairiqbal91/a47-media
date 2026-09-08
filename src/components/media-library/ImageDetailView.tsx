import Image from 'next/image'
import { ImageIcon } from 'lucide-react'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { GenerationStatePanel } from '@/components/shared/GenerationStatePanel'

export function ImageDetailView({ item }: { item: MediaLibraryItem }) {
  if (item.status === 'failed') return <div className="aspect-square w-full max-w-3xl"><GenerationStatePanel status="failed" creditsRefunded={item.refunded} /></div>
  if (!item.mediaUrl) return <div className="flex aspect-square w-full max-w-3xl flex-col items-center justify-center gap-3 rounded-[22px] bg-muted text-muted-foreground"><ImageIcon className="h-8 w-8" aria-hidden="true" /><p className="text-sm">{item.status}</p></div>
  return <div className="relative aspect-square w-full max-w-3xl overflow-hidden rounded-[22px]"><Image src={item.mediaUrl} alt={item.title} fill unoptimized sizes="(max-width: 1024px) 100vw, 70vw" className="object-contain" /></div>
}
