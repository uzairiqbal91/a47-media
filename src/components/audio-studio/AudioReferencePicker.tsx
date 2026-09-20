'use client'

import { AudioLines, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { AudioSceneReferenceOption } from '@/lib/ai/audio-scene-references'
import { AUDIO_SCENE_MAX_REFERENCE_BYTES, type AudioSceneReferenceSelection } from '@/lib/ai/audio-scene-model'
import { AudioClipSelector, releaseAudioPreview } from './AudioClipSelector'

const SEARCH_DEBOUNCE_MS = 250
// Preview links last five minutes. Keep them only in component memory and expire them
// before then, so a signed private link never survives a reload or outlives its TTL.
const SEARCH_CACHE_MS = 4 * 60_000

interface Props {
  query: string
  onSelect(option: AudioSceneReferenceOption, selection: AudioSceneReferenceSelection): void
  onClose(): void
}

export function AudioReferencePicker({ query, onSelect, onClose }: Props) {
  const [search, setSearch] = useState(query)
  const [references, setReferences] = useState<AudioSceneReferenceOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [clip, setClip] = useState<AudioSceneReferenceOption | null>(null)
  const [preview, setPreview] = useState<AudioSceneReferenceOption | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [consent, setConsent] = useState(false)
  const [sampleRate, setSampleRate] = useState('44100')
  const [channels, setChannels] = useState('1')
  const [uploading, setUploading] = useState(false)
  const [isDraggingAudio, setIsDraggingAudio] = useState(false)
  const [revision, setRevision] = useState(0)
  const previewAudio = useRef<HTMLAudioElement>(null)
  const uploadController = useRef<AbortController | null>(null)
  const resultsByQuery = useRef(new Map<string, { expiresAt: number; references: AudioSceneReferenceOption[] }>())
  useEffect(() => setSearch(query), [query])
  useEffect(() => () => uploadController.current?.abort(), [])
  useEffect(() => {
    const element = previewAudio.current
    if (preview) element?.setAttribute('src', preview.previewUrl)
    return () => releaseAudioPreview(element)
  }, [preview])
  useEffect(() => {
    const normalizedSearch = search.trim().slice(0, 100)
    const cached = resultsByQuery.current.get(normalizedSearch)
    if (cached && cached.expiresAt > Date.now()) {
      setLoading(false); setError(''); setReferences(cached.references); setPreview(null); setClip(null)
      return
    }
    if (cached) resultsByQuery.current.delete(normalizedSearch)
    const controller = new AbortController()
    setLoading(true); setError(''); setPreview(null); setClip(null)
    const timer = window.setTimeout(() => { void (async () => {
      try {
        const response = await fetch(`/api/audio-scenes/references?q=${encodeURIComponent(normalizedSearch)}`, { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error()
        const data = await response.json() as { references: AudioSceneReferenceOption[] }
        if (!controller.signal.aborted) {
          resultsByQuery.current.set(normalizedSearch, { expiresAt: Date.now() + SEARCH_CACHE_MS, references: data.references })
          setReferences(data.references)
        }
      } catch { if (!controller.signal.aborted) setError('Could not load references. Try another search.') }
      finally { if (!controller.signal.aborted) setLoading(false) }
    })() }, normalizedSearch ? SEARCH_DEBOUNCE_MS : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [search, revision])

  const select = (option: AudioSceneReferenceOption) => {
    setPreview(null)
    if (option.requiresClip || !option.durationSeconds || option.durationSeconds > 30) setClip(option)
    else onSelect(option, { referenceKey: option.referenceKey, clipStartSeconds: 0, clipDurationSeconds: option.durationSeconds })
  }
  const selectFile = (nextFile: File | undefined) => { setFile(nextFile ?? null); setConsent(false) }
  const upload = async () => {
    if (!file || !consent || uploading) return
    if (file.size > AUDIO_SCENE_MAX_REFERENCE_BYTES) { setError('Files must be no larger than 10 MB.'); return }
    const controller = new AbortController()
    uploadController.current = controller
    setUploading(true); setError('')
    const form = new FormData()
    form.set('file', file); form.set('consentConfirmed', 'true')
    if (/\.pcm$/i.test(file.name)) { form.set('sampleRate', sampleRate); form.set('channels', channels); form.set('bitsPerSample', '16') }
    try {
      const response = await fetch('/api/audio-scenes/assets', { method: 'POST', body: form, signal: controller.signal })
      if (!response.ok) throw new Error()
      if (!controller.signal.aborted) { resultsByQuery.current.clear(); setFile(null); setConsent(false); setSearch(''); setRevision(value => value + 1) }
    } catch { if (!controller.signal.aborted) setError('Could not upload the reference. Check the file and try again.') }
    finally { if (!controller.signal.aborted) setUploading(false) }
  }

  return <section aria-label="Audio references" className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-lg">
    <div className="flex items-center gap-2">
      <input aria-label="Search audio references" value={search} maxLength={100} onChange={event => setSearch(event.target.value)} placeholder="Search voices and audio" className="min-w-0 flex-1 rounded-lg border border-border bg-background p-2 text-sm" />
      <button type="button" aria-label="Close audio references" title="Close references" onClick={onClose} className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
    {loading && <p role="status" className="text-sm">Loading references…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!loading && !error && references.length === 0 && <p className="text-sm text-muted-foreground">No references found.</p>}
    <div className="max-h-64 space-y-3 overflow-y-auto">
      {(['My Voices', 'Uploads', 'Previous Creations'] as const).map(group => {
        const options = references.filter(option => option.group === group)
        return options.length > 0 && <section key={group} aria-label={group}>
          <h3 className="mb-1 text-xs font-semibold text-muted-foreground">{group}</h3>
          {options.map(option => <div key={option.referenceKey} className="flex items-center justify-between gap-3 rounded-lg px-1 py-1 text-sm transition-colors hover:bg-muted/60">
            <button type="button" aria-label={`Use ${option.label}`} className="min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => select(option)}>{option.label}</button>
            <button type="button" aria-label={`Preview ${option.label}`} className="rounded-md border border-border px-2 py-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setPreview(option)}>Preview</button>
          </div>)}
        </section>
      })}
    </div>
    {preview && <audio ref={previewAudio} key={preview.referenceKey} aria-label={`Preview ${preview.label}`} src={preview.previewUrl} controls autoPlay preload="none" className="h-10 w-full" onError={() => setError('This preview link has expired. Search again to refresh it.')} />}
    {clip && <AudioClipSelector key={clip.referenceKey} previewUrl={clip.previewUrl} durationSeconds={clip.durationSeconds} onCancel={() => setClip(null)} onSelect={selection => onSelect(clip, { ...selection, referenceKey: clip.referenceKey })} />}
    <details className="border-t border-border pt-3 text-sm" open={!!file}>
      <summary className="cursor-pointer">Upload a reference</summary>
      <div className="mt-3 space-y-3">
        <label
          className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors ${isDraggingAudio ? 'border-primary bg-primary/5' : 'border-border/50 hover:border-primary/50'} ${uploading ? 'pointer-events-none opacity-60' : ''}`}
          onDragOver={event => { event.preventDefault(); setIsDraggingAudio(true) }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDraggingAudio(false) }}
          onDrop={event => { event.preventDefault(); setIsDraggingAudio(false); selectFile(event.dataTransfer.files[0]) }}
        >
          <input aria-label="Upload audio" type="file" accept="audio/*,.pcm" className="sr-only" onChange={event => { selectFile(event.target.files?.[0]); event.target.value = '' }} />
          <AudioLines className="h-5 w-5 text-muted-foreground/50" aria-hidden="true" />
          <span className="text-sm text-muted-foreground">{isDraggingAudio ? 'Drop audio here' : file ? 'Replace audio file' : 'Click or drag audio here'}</span>
          <span className="text-xs text-muted-foreground/60">Audio or PCM · up to 10 MB</span>
        </label>
        {file && <p aria-label="Selected audio file" className="text-sm text-muted-foreground">{file.name}</p>}
        <p className="text-xs text-muted-foreground">Maximum 10 MB. Select a clip for audio longer than 30 seconds.</p>
        {file && /\.pcm$/i.test(file.name) && <div className="flex gap-3">
          <label>Sample rate<select value={sampleRate} onChange={event => setSampleRate(event.target.value)} className="ml-2 rounded border border-border bg-background p-1">{[8000, 16000, 24000, 32000, 44100, 48000].map(rate => <option key={rate} value={rate}>{rate} Hz</option>)}</select></label>
          <label>Channels<select value={channels} onChange={event => setChannels(event.target.value)} className="ml-2 rounded border border-border bg-background p-1"><option value="1">Mono</option><option value="2">Stereo</option></select></label>
          <span>16-bit PCM</span>
        </div>}
        <label className="flex gap-2"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />I have permission to use this audio and any voices in it.</label>
        <button type="button" disabled={!file || !consent || uploading} onClick={() => void upload()} className="rounded-lg bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">{uploading ? 'Uploading…' : 'Upload reference'}</button>
      </div>
    </details>
  </section>
}
