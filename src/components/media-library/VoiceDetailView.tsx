import type { MediaLibraryItem } from '@/lib/media-library/types'
import { GenerationStatePanel } from '@/components/shared/GenerationStatePanel'
import { ProviderMark } from '@/components/shared/ProviderMark'

function duration(seconds: number | null) { if (seconds === null) return '—'; return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}` }

export function VoiceDetailView({ item }: { item: MediaLibraryItem }) {
  return <div data-testid="voice-preview" className="w-full max-w-3xl rounded-[22px] bg-card p-5 shadow-[0_8px_32px_rgba(20,20,20,0.06)]"><div className="flex items-center gap-3">{item.provider && <ProviderMark provider={item.provider} className="h-11 w-11 rounded-full" />}<div className="min-w-0"><p className="truncate font-medium text-foreground">{item.voiceLabel ?? 'Legacy voice'}</p><p className="truncate text-sm text-muted-foreground"><span>{item.modelLabel ?? 'Voice model'}</span><span aria-hidden="true"> · </span><span>{duration(item.durationSeconds)}</span></p></div></div>{item.status === 'failed' ? <div className="mt-5"><GenerationStatePanel status="failed" errorMessage={item.errorMessage} creditsRefunded={item.refunded} /></div> : item.mediaUrl ? <audio controls preload="metadata" src={item.mediaUrl} className="mt-5 w-full" aria-label={`Play ${item.title}`} /> : <p className="mt-5 text-sm text-muted-foreground">{item.status}</p>}<div data-testid="voice-script" className="mt-5 max-h-72 overflow-y-auto rounded-2xl bg-muted/55 p-4"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Script</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">{item.prompt ?? 'No script available.'}</p></div></div>
}
