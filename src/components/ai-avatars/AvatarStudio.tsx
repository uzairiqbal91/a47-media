'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { toast } from 'sonner'
import {
  Loader2, Sparkles, Upload, User, UserRound, ScanFace, Sun, Contrast, Flame, Zap, Mic, Headphones, Library,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { AvatarHistoryList } from './AvatarHistoryList'
import { compressToJpeg, isHeicFile } from '@/lib/ai/image-compress'
import {
  MAX_SCRIPT_CHARS, MAX_PORTRAIT_PROMPT_CHARS,
  AVATAR_FRAMING_OPTIONS, AVATAR_LIGHTING_OPTIONS, AVATAR_PROP_OPTIONS,
  type SceneOption, type AiAvatarGeneration, type PresetAvatar,
} from '@/lib/ai/ai-avatar-models'

const SCENE_ICONS: Record<string, LucideIcon> = {
  User, UserRound, ScanFace, Sun, Contrast, Flame, Zap, Mic, Headphones, Library,
}

function SceneChip({ opt, active, onClick }: { opt: SceneOption; active: boolean; onClick: () => void }) {
  const Icon = SCENE_ICONS[opt.icon] ?? User
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition ${
        active
          ? 'border-primary bg-primary/10 text-primary font-medium'
          : 'border-editorial-rule text-muted-foreground hover:border-foreground/40'
      }`}
    >
      <Icon className="h-3.5 w-3.5" />
      {opt.label}
    </button>
  )
}

interface VoiceOption { slug: string; name: string }
interface AvatarStudioProps {
  presets: PresetAvatar[]
  voices: VoiceOption[]
  initialAvatars: AiAvatarGeneration[]
}

type Mode = 'preset' | 'generate' | 'upload'
const MODE_LABELS: Record<Mode, string> = { preset: 'Preset', generate: 'Generate', upload: 'Upload' }
const TERMINAL = ['completed', 'failed', 'cancelled']
const POLL_INTERVAL_MS = 8_000
const POLL_MAX_ATTEMPTS = 120 // ~16 min

export function AvatarStudio({ presets, voices, initialAvatars }: AvatarStudioProps) {
  const [avatars, setAvatars] = useState<AiAvatarGeneration[]>(initialAvatars)
  const [mode, setMode] = useState<Mode>('preset')
  const [presetId, setPresetId] = useState(presets[0]?.id ?? '')
  const [portraitPrompt, setPortraitPrompt] = useState('')
  const [generatedPortraitUrl, setGeneratedPortraitUrl] = useState<string | null>(null)
  const [isGenPortrait, setIsGenPortrait] = useState(false)
  const [isEnhancing, setIsEnhancing] = useState(false)
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null) // signed preview URL only
  const [uploadedPhotoPath, setUploadedPhotoPath] = useState<string | null>(null) // private-bucket path sent on submit
  const [isUploading, setIsUploading] = useState(false)
  const [consent, setConsent] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [framing, setFraming] = useState('front')
  const [lighting, setLighting] = useState('soft')
  const [sceneProps, setSceneProps] = useState<string[]>([])
  const [voiceSlug, setVoiceSlug] = useState(voices[0]?.slug ?? '')
  const [script, setScript] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const pollers = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)
  const inFlightRef = useRef(false)

  // Stop all polling loops from touching state after the component unmounts.
  useEffect(() => () => { mountedRef.current = false }, [])

  const pollJob = useCallback(async (id: string) => {
    if (pollers.current.has(id)) return
    pollers.current.add(id)
    try {
      for (let i = 0; i < POLL_MAX_ATTEMPTS; i++) {
        await new Promise(r => setTimeout(r, POLL_INTERVAL_MS))
        if (!mountedRef.current) return // navigated away — stop polling, don't setState on a dead component
        const res = await fetch(`/api/ai-avatars/${id}`)
        if (!mountedRef.current) return
        if (!res.ok) continue
        const row: AiAvatarGeneration = await res.json()
        setAvatars(prev => prev.map(a => (a.id === id ? row : a)))
        if (TERMINAL.includes(row.status)) {
          if (row.status === 'failed') toast.error(row.error_message || 'Avatar generation failed')
          if (row.status === 'completed') toast.success('Avatar video ready')
          break
        }
      }
    } finally {
      pollers.current.delete(id)
    }
  }, [])

  // Resume polling any in-progress rows after a page load/refresh.
  useEffect(() => {
    initialAvatars
      .filter(a => ['pending', 'processing', 'downloading'].includes(a.status))
      .forEach(a => pollJob(a.id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Consent is photo-specific — clear it whenever the source mode changes so a stale tick
  // can never carry over to a different photo (or to a non-upload source).
  useEffect(() => { setConsent(false) }, [mode])

  const handleEnhancePrompt = useCallback(async () => {
    if (!portraitPrompt.trim()) return toast.error('Describe your avatar first')
    setIsEnhancing(true)
    try {
      const res = await fetch('/api/ai-avatars/enhance-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: portraitPrompt.trim() }),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not enhance description'); return }
      setPortraitPrompt(data.prompt)
      toast.success('Description enhanced')
    } catch {
      toast.error('Network error — please try again')
    } finally {
      setIsEnhancing(false)
    }
  }, [portraitPrompt])

  const handleGeneratePortrait = useCallback(async () => {
    if (!portraitPrompt.trim()) return toast.error('Describe your avatar')
    setIsGenPortrait(true)
    try {
      const res = await fetch('/api/ai-avatars/generate-portrait', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: portraitPrompt.trim(), framing, lighting, props: sceneProps }),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not generate avatar'); return }
      setGeneratedPortraitUrl(data.portraitUrl)
    } catch {
      toast.error('Network error — please try again')
    } finally {
      setIsGenPortrait(false)
    }
  }, [portraitPrompt, framing, lighting, sceneProps])

  const handlePickPhoto = useCallback(async (file: File) => {
    if (await isHeicFile(file)) {
      return toast.error('HEIC photos aren’t supported. Please use a JPEG or PNG.')
    }
    setIsUploading(true)
    setConsent(false) // re-confirm consent for each new photo
    try {
      const jpeg = await compressToJpeg(file)
      const form = new FormData()
      form.append('photo', jpeg, 'photo.jpg')
      const res = await fetch('/api/ai-avatars/upload-photo', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not upload photo'); return }
      setUploadedPhotoUrl(data.previewUrl)
      setUploadedPhotoPath(data.uploadPath)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read this image')
    } finally {
      setIsUploading(false)
    }
  }, [])

  const toggleProp = useCallback((id: string) => {
    setSceneProps(prev => (prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]))
  }, [])

  const handleSubmit = useCallback(async () => {
    const avatarSource = mode === 'preset' ? 'preset' : mode === 'generate' ? 'generated' : 'upload'
    const portrait = mode === 'generate' ? generatedPortraitUrl : mode === 'upload' ? uploadedPhotoUrl : null
    if (mode === 'generate' && !generatedPortraitUrl) return toast.error('Generate an avatar first')
    if (mode === 'upload' && !uploadedPhotoPath) return toast.error('Upload a photo first')
    if (mode === 'upload' && !consent) return toast.error('Please confirm you have the right to use this photo')
    if (mode === 'preset' && !presetId) return toast.error('Pick an avatar')
    if (!voiceSlug) return toast.error('Pick a voice')
    if (!script.trim()) return toast.error('Write a script')
    if (script.length > MAX_SCRIPT_CHARS) return toast.error(`Script must be ${MAX_SCRIPT_CHARS} characters or fewer`)

    // Synchronous in-flight guard: setSubmitting is async, so a rapid second click could
    // otherwise enqueue a duplicate submit (and a duplicate paid render) before re-render.
    if (inFlightRef.current) return
    inFlightRef.current = true

    const tempId = `temp-${Date.now()}`
    const poster = portrait ?? (presets.find(p => p.id === presetId)?.previewUrl ?? null)
    const optimistic: AiAvatarGeneration = {
      id: tempId,
      publisher_id: '',
      avatar_source: avatarSource,
      preset_id: mode === 'preset' ? presetId : null,
      portrait_url: portrait,
      heygen_image_key: null,
      heygen_audio_asset_id: null,
      voice_slug: voiceSlug,
      script: script.trim(),
      audio_duration_sec: null,
      final_duration_sec: null,
      credits_charged: 0,
      credits_refunded: false,
      status: 'processing',
      external_task_id: null,
      storage_path: null,
      video_url: null,
      thumbnail_url: poster,
      reupload_status: null,
      completed_via: null,
      error_code: null,
      error_message: null,
      consent_given_at: mode === 'upload' ? new Date().toISOString() : null,
      processing_started_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      completed_at: null,
    }
    setAvatars(prev => [optimistic, ...prev])
    setSubmitting(true)
    try {
      const res = await fetch('/api/ai-avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          avatarSource,
          presetId: mode === 'preset' ? presetId : undefined,
          // generated → public portrait URL; upload → private-bucket path (resolved server-side)
          portraitUrl: mode === 'generate' ? (generatedPortraitUrl ?? undefined) : undefined,
          uploadPath: mode === 'upload' ? (uploadedPhotoPath ?? undefined) : undefined,
          consent: mode === 'upload' ? consent : undefined,
          voiceSlug,
          script: script.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setAvatars(prev => prev.filter(a => a.id !== tempId))
        toast.error(data.error || 'Could not start generation')
        return
      }
      setAvatars(prev => prev.map(a => (a.id === tempId ? { ...a, id: data.id } : a)))
      setScript('')
      pollJob(data.id)
    } catch {
      setAvatars(prev => prev.filter(a => a.id !== tempId))
      toast.error('Network error — please try again')
    } finally {
      setSubmitting(false)
      inFlightRef.current = false
    }
  }, [mode, generatedPortraitUrl, uploadedPhotoUrl, uploadedPhotoPath, consent, presetId, voiceSlug, script, presets, pollJob])

  const handleDelete = useCallback(async (id: string) => {
    setAvatars(prev => prev.filter(a => a.id !== id))
    await fetch(`/api/ai-avatars/${id}`, { method: 'DELETE' }).catch(() => {})
  }, [])

  const canSubmit = !submitting && !!voiceSlug && !!script.trim() && (
    mode === 'preset' ? !!presetId
    : mode === 'generate' ? !!generatedPortraitUrl
    : (!!uploadedPhotoPath && consent)
  )

  return (
    <div className="flex h-[calc(100vh-4rem)] gap-6 p-6">
      {/* Left: form */}
      <div className="w-[380px] shrink-0 space-y-5 overflow-y-auto">
        <div>
          <h1 className="font-serif text-2xl">AI Avatars</h1>
          <p className="text-muted-foreground text-sm">Turn a script into a talking-avatar video.</p>
        </div>

        {/* Source toggle */}
        <div className="border-editorial-rule inline-flex rounded-md border p-0.5 text-sm">
          {(['preset', 'generate', 'upload'] as Mode[]).map(m => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded px-3 py-1.5 transition ${
                mode === m ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {MODE_LABELS[m]}
            </button>
          ))}
        </div>

        {mode === 'preset' ? (
          <div className="space-y-3">
            {(['front', 'side'] as const).map(angle => {
              const group = presets.filter(p => p.angle === angle)
              if (group.length === 0) return null
              return (
                <div key={angle} className="space-y-2">
                  <label className="text-sm font-medium">{angle === 'front' ? 'Front-facing' : 'Side angle'}</label>
                  <div className="grid grid-cols-4 gap-2">
                    {group.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPresetId(p.id)}
                        className={`overflow-hidden rounded-md border transition ${
                          presetId === p.id ? 'border-primary ring-2 ring-primary/30' : 'border-editorial-rule hover:border-foreground/40'
                        }`}
                        title={p.name}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.previewUrl} alt={p.name} className="aspect-[3/4] w-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        ) : mode === 'generate' ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="portrait" className="text-sm font-medium">Describe your avatar</label>
              <button
                type="button"
                onClick={handleEnhancePrompt}
                disabled={isEnhancing || !portraitPrompt.trim()}
                className="text-primary inline-flex items-center gap-1 text-xs font-medium disabled:opacity-40"
              >
                {isEnhancing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                Enhance
              </button>
            </div>
            <Textarea
              id="portrait"
              value={portraitPrompt}
              onChange={e => setPortraitPrompt(e.target.value.slice(0, MAX_PORTRAIT_PROMPT_CHARS))}
              placeholder="e.g. A friendly woman in her 30s, professional, warm smile"
              rows={3}
            />

            {/* Scene controls — feed framing / lighting / props into the prompt */}
            <div className="space-y-2.5 pt-1">
              <div>
                <p className="text-muted-foreground mb-1.5 text-xs font-medium">Framing</p>
                <div className="flex flex-wrap gap-1.5">
                  {AVATAR_FRAMING_OPTIONS.map(o => (
                    <SceneChip key={o.id} opt={o} active={framing === o.id} onClick={() => setFraming(o.id)} />
                  ))}
                </div>
              </div>
              <div>
                <p className="text-muted-foreground mb-1.5 text-xs font-medium">Lighting</p>
                <div className="flex flex-wrap gap-1.5">
                  {AVATAR_LIGHTING_OPTIONS.map(o => (
                    <SceneChip key={o.id} opt={o} active={lighting === o.id} onClick={() => setLighting(o.id)} />
                  ))}
                </div>
              </div>
              <div>
                <p className="text-muted-foreground mb-1.5 text-xs font-medium">Scene (optional)</p>
                <div className="flex flex-wrap gap-1.5">
                  {AVATAR_PROP_OPTIONS.map(o => (
                    <SceneChip key={o.id} opt={o} active={sceneProps.includes(o.id)} onClick={() => toggleProp(o.id)} />
                  ))}
                </div>
              </div>
            </div>

            <Button variant="outline" onClick={handleGeneratePortrait} disabled={isGenPortrait || !portraitPrompt.trim()} className="w-full">
              {isGenPortrait ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Generating avatar…</> : 'Generate avatar'}
            </Button>
            {generatedPortraitUrl && (
              <div className="border-editorial-rule overflow-hidden rounded-md border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={generatedPortraitUrl} alt="Generated avatar" className="aspect-[9/16] w-full object-cover" />
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <label className="text-sm font-medium">Your photo</label>
            <p className="text-muted-foreground text-xs">
              A clear, front-facing portrait works best. We’ll resize it for you.
            </p>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0]
                e.target.value = '' // allow re-selecting the same file
                if (f) handlePickPhoto(f)
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={isUploading} className="w-full">
              {isUploading
                ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Uploading…</>
                : <><Upload className="mr-2 h-4 w-4" /> {uploadedPhotoUrl ? 'Choose a different photo' : 'Choose photo'}</>}
            </Button>
            {uploadedPhotoUrl && (
              <>
                <div className="border-editorial-rule overflow-hidden rounded-md border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={uploadedPhotoUrl} alt="Uploaded photo" className="aspect-[9/16] w-full object-cover" />
                </div>
                <label className="text-muted-foreground flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={e => setConsent(e.target.checked)}
                    className="mt-0.5 shrink-0"
                  />
                  <span>I confirm I have the right to use this photo and consent to creating an avatar from it.</span>
                </label>
              </>
            )}
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="voice" className="text-sm font-medium">Voice</label>
          <select
            id="voice"
            value={voiceSlug}
            onChange={e => setVoiceSlug(e.target.value)}
            className="border-editorial-rule w-full rounded-md border bg-background px-3 py-2 text-sm"
          >
            {voices.length === 0 && <option value="">No voices available</option>}
            {voices.map(v => <option key={v.slug} value={v.slug}>{v.name}</option>)}
          </select>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="script" className="text-sm font-medium">Script</label>
            <span className="text-muted-foreground text-xs">{script.length}/{MAX_SCRIPT_CHARS}</span>
          </div>
          <Textarea
            id="script"
            value={script}
            onChange={e => setScript(e.target.value.slice(0, MAX_SCRIPT_CHARS))}
            placeholder="What should your avatar say?"
            rows={6}
          />
        </div>

        <Button onClick={handleSubmit} disabled={!canSubmit} className="w-full">
          {submitting ? 'Starting…' : 'Generate avatar video'}
        </Button>
      </div>

      {/* Right: history */}
      <div className="flex-1 overflow-y-auto">
        <AvatarHistoryList avatars={avatars} onDelete={handleDelete} />
      </div>
    </div>
  )
}
