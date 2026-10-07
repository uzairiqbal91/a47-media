import type { MediaLibraryItem } from '@/lib/media-library/types'
import { ProviderMark } from '@/components/shared/ProviderMark'
import { VoiceDetailView } from './VoiceDetailView'
import { formatUsageDollars } from '@/lib/usage/prices'

export function AudioDetailView({ item }: { item: MediaLibraryItem }) {
  if (item.audioSourceKind === 'music') return <div className="w-full max-w-3xl rounded-[22px] bg-card p-5 shadow-[0_8px_32px_rgba(20,20,20,0.06)]">
    <div className="flex items-center gap-3"><ProviderMark provider="google" className="h-11 w-11 rounded-full" />
      <div><p className="font-medium">Music</p><p className="text-sm text-muted-foreground">{item.musicTrackType === 'song' ? 'Song' : 'Background music'} · {item.musicLength === 'full' ? 'Longer track' : '30-second clip'}</p></div></div>
    {item.mediaUrl ? <audio controls preload="metadata" src={item.mediaUrl} className="mt-5 w-full" aria-label={`Play ${item.title}`} />
      : <p className="mt-5 text-sm text-muted-foreground">{item.status === 'indeterminate'
        ? item.submissionUnconfirmed
          ? 'We’re confirming whether the request was saved. Refresh before trying again.'
          : 'This track needs manual review. Your request and credits are saved; the outcome will update here.'
        : 'Audio unavailable'}</p>}
    <div className="mt-5 max-h-72 overflow-y-auto rounded-2xl bg-muted/55 p-4"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Music brief</p>
      <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{item.prompt ?? 'No music brief available.'}</p></div>
    {item.musicLyrics && item.musicLyricsLabel && <div className="mt-3 max-h-72 overflow-y-auto rounded-2xl bg-muted/55 p-4">
      <div className="flex items-center justify-between gap-3"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{item.musicLyricsLabel}</p>
        <button type="button" onClick={() => void navigator.clipboard.writeText(item.musicLyrics!)} className="text-sm font-medium text-primary">Copy lyrics</button></div>
      <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{item.musicLyrics}</p></div>}
  </div>
  if (item.audioSourceKind !== 'sound-scene') return <VoiceDetailView item={item} />
  return <div className="w-full max-w-3xl rounded-[22px] bg-card p-5 shadow-[0_8px_32px_rgba(20,20,20,0.06)]">
    <div className="flex items-center gap-3">
      <ProviderMark provider="byteplus" className="h-11 w-11 rounded-full" />
      <div><p className="font-medium">Sound Scene</p><p className="text-sm text-muted-foreground">Seed Audio 1.0</p></div>
    </div>
    {item.mediaUrl ? <audio controls preload="metadata" src={item.mediaUrl} className="mt-5 w-full" aria-label={`Play ${item.title}`} /> : <p className="mt-5 text-sm text-muted-foreground">Audio unavailable</p>}
    <div className="mt-5 max-h-72 overflow-y-auto rounded-2xl bg-muted/55 p-4">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Scene brief</p>
      <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{item.prompt ?? 'No scene brief available.'}</p>
    </div>
  </div>
}

export function AudioDetailMetadata({ item }: { item: MediaLibraryItem }) {
  const scene = item.audioSourceKind === 'sound-scene'
  const music = item.audioSourceKind === 'music'
  return <dl className="mt-6 space-y-5 border-y border-border/70 py-5">
    <div data-testid="voice-model"><dt className="text-sm text-muted-foreground">Model</dt><dd className="mt-2 flex items-center gap-2 text-sm font-medium">{item.provider && <ProviderMark provider={item.provider} className="h-8 w-8 rounded-[10px]" />}{item.modelLabel ?? 'Voice model'}</dd></div>
    {music ? <>
      <div><dt className="text-sm text-muted-foreground">Track</dt><dd>{item.musicTrackType === 'song' ? 'Song' : 'Background music'}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Actual duration</dt><dd>{item.durationSeconds == null ? '—' : `${item.durationSeconds} seconds`}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Usage charged</dt><dd>{item.creditsCharged == null ? '—' : formatUsageDollars(item.creditsCharged)}</dd></div>
    </> : scene ? <>
      <div><dt className="text-sm text-muted-foreground">Requested duration</dt><dd>{item.requestedDurationSeconds == null ? '—' : `${item.requestedDurationSeconds} seconds`}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Actual duration</dt><dd>{item.durationSeconds == null ? '—' : `${item.durationSeconds} seconds`}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Usage charged</dt><dd>{item.creditsCharged == null ? '—' : formatUsageDollars(item.creditsCharged)}{item.refunded ? ' · Refunded' : ''}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Status</dt><dd>{item.status === 'indeterminate' ? 'Checking generation' : item.status.charAt(0).toUpperCase() + item.status.slice(1)}</dd></div>
    </> : <div><dt className="text-sm text-muted-foreground">Voice</dt><dd className="mt-2 text-sm font-medium">{item.voiceLabel ?? 'Legacy voice'}</dd></div>}
  </dl>
}
