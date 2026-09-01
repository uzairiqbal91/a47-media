import { Mic } from 'lucide-react'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { GenerationStatePanel } from '@/components/shared/GenerationStatePanel'

function duration(seconds: number | null) { if (seconds === null) return '—'; return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}` }

export function VoiceDetailView({ item }: { item: MediaLibraryItem }) {
  return <div data-testid="voice-preview" className="w-full max-w-3xl rounded-[22px] bg-card p-5 shadow-[0_8px_32px_rgba(20,20,20,0.06)]"><div className="flex items-center gap-3"><span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary"><Mic className="h-5 w-5" aria-hidden="true" /></span><div><p className="font-medium text-foreground">{item.model ?? 'Voice'}</p><p className="text-sm text-muted-foreground">{duration(item.durationSeconds)}</p></div></div>{item.status === 'failed' ? <div className="mt-5"><GenerationStatePanel status="failed" creditsRefunded={item.refunded} /></div> : item.mediaUrl ? <audio controls preload="metadata" src={item.mediaUrl} className="mt-5 w-full" aria-label={`Play ${item.title}`} /> : <p className="mt-5 text-sm text-muted-foreground">{item.status}</p>}<div data-testid="voice-script" className="mt-5 rounded-2xl bg-muted/55 p-4"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Script</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">{item.prompt ?? 'No script available.'}</p></div></div>
}
