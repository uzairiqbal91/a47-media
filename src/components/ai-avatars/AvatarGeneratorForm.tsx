'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { toast } from 'sonner'
import {
  Loader2, Sparkles, Upload, User, UserRound, ScanFace, Sun, Contrast, Flame, Zap, Mic, Headphones, Library,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { compressToJpeg, isHeicFile } from '@/lib/ai/image-compress'
import type { SubmitResult } from '@/lib/dashboard/submit-result'
import {
  MAX_SCRIPT_CHARS, MAX_PORTRAIT_PROMPT_CHARS,
  AVATAR_FRAMING_OPTIONS, AVATAR_LIGHTING_OPTIONS, AVATAR_PROP_OPTIONS,
  type SceneOption, type PresetAvatar,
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
      // 44px minimum on touch (DESIGN.md §12); the chip keeps its cursor-sized
      // padding from `lg` up, where the whole panel is tuned for a mouse.
      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition lg:min-h-0 ${
        active
          ? 'border-primary bg-primary/10 text-primary font-medium'
          : 'border-editorial-rule text-muted-foreground hover:border-foreground/40'
      }`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {opt.label}
    </button>
  )
}

export type AvatarSource = 'preset' | 'generated' | 'upload'

/** Everything the studio needs to POST a generation and to draw its optimistic row. */
export interface AvatarSubmitPayload {
  avatarSource: AvatarSource
  presetId?: string
  /** `generate` mode — the public portrait URL. */
  portraitUrl?: string
  /** `upload` mode — the private-bucket path the server resolves. */
  uploadPath?: string
  consent?: boolean
  voiceSlug: string
  script: string
  /** The portrait to show on the optimistic row; null for a preset. */
  portraitForRow: string | null
  /** Poster image for the optimistic row — the portrait, or the preset's preview. */
  posterUrl: string | null
}

type Mode = 'preset' | 'generate' | 'upload'
const MODE_LABELS: Record<Mode, string> = { preset: 'Preset', generate: 'Generate', upload: 'Upload' }

interface VoiceOption { slug: string; name: string }

interface AvatarGeneratorFormProps {
  presets: PresetAvatar[]
  voices: VoiceOption[]
  isSubmitting: boolean
  /**
   * The submit-result contract (KTD12). The caller decides where a refusal is shown —
   * a toast on desktop, inside the creation sheet on a phone. Field-level validation
   * below never reaches it: those are pre-submit, immediate, and stay toasts.
   */
  onSubmit: (payload: AvatarSubmitPayload) => Promise<SubmitResult>
}

/**
 * The avatar creation controls, extracted from `AvatarStudio`'s inline left panel so the
 * phone branch can put exactly the same form inside a creation sheet (U9). It owns all of
 * its own draft state; the studio owns the results, the polling, and the submit call.
 */
export function AvatarGeneratorForm({ presets, voices, isSubmitting, onSubmit }: AvatarGeneratorFormProps) {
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
    const avatarSource: AvatarSource = mode === 'preset' ? 'preset' : mode === 'generate' ? 'generated' : 'upload'
    const portrait = mode === 'generate' ? generatedPortraitUrl : mode === 'upload' ? uploadedPhotoUrl : null
    if (mode === 'generate' && !generatedPortraitUrl) return toast.error('Generate an avatar first')
    if (mode === 'upload' && !uploadedPhotoPath) return toast.error('Upload a photo first')
    if (mode === 'upload' && !consent) return toast.error('Please confirm you have the right to use this photo')
    if (mode === 'preset' && !presetId) return toast.error('Pick an avatar')
    if (!voiceSlug) return toast.error('Pick a voice')
    if (!script.trim()) return toast.error('Write a script')
    if (script.length > MAX_SCRIPT_CHARS) return toast.error(`Script must be ${MAX_SCRIPT_CHARS} characters or fewer`)

    const result = await onSubmit({
      avatarSource,
      presetId: mode === 'preset' ? presetId : undefined,
      portraitUrl: mode === 'generate' ? (generatedPortraitUrl ?? undefined) : undefined,
      uploadPath: mode === 'upload' ? (uploadedPhotoPath ?? undefined) : undefined,
      consent: mode === 'upload' ? consent : undefined,
      voiceSlug,
      script: script.trim(),
      portraitForRow: portrait,
      posterUrl: portrait ?? (presets.find(p => p.id === presetId)?.previewUrl ?? null),
    })

    // Clear only on an acceptance — a refusal has to leave the script where it was, or
    // the user retypes it to find out whether the refusal was about the script at all.
    if (result?.accepted) setScript('')
  }, [mode, generatedPortraitUrl, uploadedPhotoUrl, uploadedPhotoPath, consent, presetId, voiceSlug, script, presets, onSubmit])

  const canSubmit = !isSubmitting && !!voiceSlug && !!script.trim() && (
    mode === 'preset' ? !!presetId
    : mode === 'generate' ? !!generatedPortraitUrl
    : (!!uploadedPhotoPath && consent)
  )

  return (
    <div className="space-y-5">
      {/* Source toggle */}
      <div className="border-editorial-rule inline-flex rounded-md border p-0.5 text-sm">
        {(['preset', 'generate', 'upload'] as Mode[]).map(m => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`min-h-[44px] rounded px-3 py-1.5 transition lg:min-h-0 ${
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
                {/* Three across on a phone: four 3:4 portraits in a 320px sheet are too
                    small to tell apart. Desktop keeps its four. */}
                <div className="grid grid-cols-3 lg:grid-cols-4 gap-2">
                  {group.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPresetId(p.id)}
                      aria-label={`Use avatar ${p.name}`}
                      aria-pressed={presetId === p.id}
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
              className="text-primary inline-flex min-h-[44px] items-center gap-1 text-xs font-medium disabled:opacity-40 lg:min-h-0"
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
            minRows={3}
            maxRows={12}
            expandLabel="Edit portrait prompt"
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
              <label className="text-muted-foreground flex min-h-[44px] items-start gap-2 py-2 text-xs lg:min-h-0 lg:py-0">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={e => setConsent(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 lg:h-4 lg:w-4"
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
          className="border-editorial-rule min-h-[44px] w-full rounded-md border bg-background px-3 py-2 text-sm lg:min-h-0"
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
          minRows={6}
          maxRows={18}
          expandLabel="Edit script"
        />
      </div>

      <Button onClick={handleSubmit} disabled={!canSubmit} className="w-full">
        {isSubmitting ? 'Starting…' : 'Generate avatar video'}
      </Button>
    </div>
  )
}
