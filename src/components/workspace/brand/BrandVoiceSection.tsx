'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check, Loader2, Mic, Pause, Play, Upload } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { VoiceCloneSheet } from '@/components/ai-voice/VoiceCloneSheet'
import { VOICE_CLONE_COST, type StudioClonedVoice } from '@/lib/ai/voice-clones'
import type { VideoConfig } from '@/lib/brand/video-config'

/**
 * ENG-481 PR 2 — the client's brand voice: the ONE voice every video voiceover and every audio
 * piece is read in.
 *
 * ─── What this replaced ───
 *
 * Two controls that looked unrelated because they were: a "narration voice" dropdown inside the
 * video settings, and a "cloned voices" dropdown further down the page. One reached video, the
 * other reached audio, neither said so, and a client could end up with two different readers.
 * There is one setting here, and choosing anything replaces whatever was chosen before.
 *
 * ─── Cloning happens here, not on the consumer page ───
 *
 * The client's own voice is the point of this screen, so recording it is a control on it rather
 * than a trip to AI Voice and back. The sheet is the SAME component the consumer studio mounts —
 * a second recorder would be a second way for a clone to be made differently — handed the
 * workspace so the voice belongs to the client rather than to whoever pressed record.
 *
 * A clone takes a minute or two to build, so a fresh one is polled until it is ready; the poll is
 * bounded, because a stuck clone should read as stuck rather than spin forever.
 */

interface BrandVoiceState {
  brandVoice: { kind: 'clone'; id: string } | { kind: 'stock'; slug: string } | null
  videoConfig: VideoConfig
  clones: StudioClonedVoice[]
  stockVoices: Array<{ slug: string; name: string; sample_url: string | null; is_default: boolean }>
}

/** A clone is worth polling for about four minutes; past that it is stuck, not slow. */
const POLL_INTERVAL_MS = 5000
const MAX_POLLS = 48

export function BrandVoiceSection({ workspaceId }: { workspaceId: string }) {
  const [state, setState] = useState<BrandVoiceState | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<string | null>(null)
  const [cloneSheetOpen, setCloneSheetOpen] = useState(false)
  const [consented, setConsented] = useState(false)
  const [playing, setPlaying] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const pollsRef = useRef(0)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/voices`)
      if (!res.ok) return
      setState((await res.json()) as BrandVoiceState)
    } catch {
      /* transient — the next action reloads */
    } finally {
      setLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    void load()
  }, [load])

  // Poll only while a clone is actually being built.
  const building = state?.clones.some((c) => c.status === 'registering') ?? false
  useEffect(() => {
    if (!building) {
      pollsRef.current = 0
      return
    }
    const t = setInterval(() => {
      if (pollsRef.current >= MAX_POLLS) {
        clearInterval(t)
        return
      }
      pollsRef.current += 1
      void load()
    }, POLL_INTERVAL_MS)
    return () => clearInterval(t)
  }, [building, load])

  useEffect(() => () => audioRef.current?.pause(), [])

  function preview(key: string, url: string | null) {
    if (!url) return
    if (playing === key) {
      audioRef.current?.pause()
      setPlaying(null)
      return
    }
    audioRef.current?.pause()
    const audio = new Audio(url)
    audioRef.current = audio
    audio.onended = () => setPlaying(null)
    audio.onerror = () => {
      setPlaying(null)
      toast.error('That preview could not be played.')
    }
    void audio.play().then(() => setPlaying(key)).catch(() => setPlaying(null))
  }

  /**
   * Choose the brand voice. The two shapes go to the same endpoint, which clears whichever one is
   * being replaced — the screen never has to reason about a precedence rule.
   */
  async function choose(choice: { kind: 'clone'; id: string } | { kind: 'stock'; slug: string }) {
    const key = choice.kind === 'clone' ? `clone:${choice.id}` : `stock:${choice.slug}`
    setSaving(key)
    try {
      const body =
        choice.kind === 'clone'
          ? { cloned_voice_id: choice.id }
          : // The whole config, because the write replaces it wholesale: sending the slug alone
            // would silently reset the aspect ratio and visual style.
            { video_config: { ...(state?.videoConfig ?? {}), voiceSlug: choice.slug } }
      const res = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error || 'Could not set the brand voice')
      toast.success('Brand voice set. Videos and audio use it from the next piece.')
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not set the brand voice')
    } finally {
      setSaving(null)
    }
  }

  if (loading) {
    return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading voices" />
  }

  const brandVoice = state?.brandVoice ?? null
  const readyClones = (state?.clones ?? []).filter((c) => c.status === 'ready')
  const pendingClones = (state?.clones ?? []).filter((c) => c.status !== 'ready')

  return (
    <section className="space-y-4" aria-label="Brand voice">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Mic className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <h3 className="font-display text-base font-semibold text-foreground">Brand voice</h3>
        </div>
        <p className="font-sans text-xs text-muted-foreground" data-testid="brand-voice-current">
          {brandVoice === null
            ? 'Not set — videos and audio use the stock narrator'
            : `Currently: ${currentName(brandVoice, state)}`}
        </p>
      </div>
      <p className="font-sans text-sm text-muted-foreground">
        One voice reads everything: every video voiceover and every audio piece. Choosing a voice
        replaces the one before it.
      </p>

      {readyClones.length > 0 && (
        <div className="space-y-2">
          <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
            This client&apos;s own voice
          </p>
          {readyClones.map((clone) => (
            <VoiceRow
              key={clone.id}
              name={clone.name}
              detail="their own voice, cloned"
              selected={brandVoice?.kind === 'clone' && brandVoice.id === clone.id}
              busy={saving === `clone:${clone.id}`}
              playing={playing === `clone:${clone.id}`}
              sampleUrl={clone.sampleUrl}
              onPreview={() => preview(`clone:${clone.id}`, clone.sampleUrl)}
              onUse={() => choose({ kind: 'clone', id: clone.id })}
            />
          ))}
        </div>
      )}

      {pendingClones.map((clone) => (
        <p
          key={clone.id}
          role="status"
          className="rounded-md border border-border bg-muted/30 px-3 py-2 font-sans text-xs text-muted-foreground"
        >
          <Loader2 className="mr-1.5 inline h-3 w-3 animate-spin" aria-hidden="true" />
          Building “{clone.name}” — about a minute. It appears here when it is ready.
        </p>
      ))}

      <div className="space-y-2">
        <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          Stock voices
        </p>
        {(state?.stockVoices ?? []).map((voice) => (
          <VoiceRow
            key={voice.slug}
            name={voice.name}
            detail={voice.is_default ? 'the default narrator' : 'stock voice'}
            selected={brandVoice?.kind === 'stock' && brandVoice.slug === voice.slug}
            busy={saving === `stock:${voice.slug}`}
            playing={playing === `stock:${voice.slug}`}
            sampleUrl={voice.sample_url}
            onPreview={() => preview(`stock:${voice.slug}`, voice.sample_url)}
            onUse={() => choose({ kind: 'stock', slug: voice.slug })}
          />
        ))}
        {(state?.stockVoices ?? []).length === 0 && (
          <p className="font-sans text-xs text-muted-foreground">No stock voices are available.</p>
        )}
      </div>

      <div className="space-y-3 rounded-lg border border-border bg-card p-4">
        <h4 className="font-display text-sm font-semibold text-foreground">Clone their voice</h4>
        <p className="font-sans text-sm text-muted-foreground">
          Record 15 to 30 seconds of the client reading, or upload a clip. The voice belongs to this
          client, so anyone on the team can use it. It costs {VOICE_CLONE_COST} credits from your
          account.
        </p>
        <label className="flex items-start gap-2 font-sans text-xs text-foreground">
          <input
            type="checkbox"
            checked={consented}
            onChange={(e) => setConsented(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 accent-primary"
          />
          <span>
            The client has agreed to have their voice cloned and used to narrate their content.
          </span>
        </label>
        <Button
          type="button"
          variant="outline"
          disabled={!consented}
          onClick={() => setCloneSheetOpen(true)}
          className="gap-2"
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          Record or upload a sample
        </Button>
      </div>

      <VoiceCloneSheet
        open={cloneSheetOpen}
        clientWorkspaceId={workspaceId}
        onOpenChange={setCloneSheetOpen}
        onCreateStarted={() => {
          // The sheet closes itself and the clone builds server-side; reload so the "building"
          // row appears and the poll starts.
          void load()
        }}
        onCreated={() => void load()}
        onCreateFinished={() => void load()}
      />
    </section>
  )
}

function currentName(
  brandVoice: NonNullable<BrandVoiceState['brandVoice']>,
  state: BrandVoiceState | null,
): string {
  if (brandVoice.kind === 'clone') {
    return state?.clones.find((c) => c.id === brandVoice.id)?.name ?? 'a cloned voice'
  }
  return state?.stockVoices.find((v) => v.slug === brandVoice.slug)?.name ?? brandVoice.slug
}

function VoiceRow({
  name,
  detail,
  selected,
  busy,
  playing,
  sampleUrl,
  onPreview,
  onUse,
}: {
  name: string
  detail: string
  selected: boolean
  busy: boolean
  playing: boolean
  sampleUrl: string | null
  onPreview: () => void
  onUse: () => void
}) {
  return (
    <div
      data-testid={`voice-row-${name}`}
      className={`flex items-center gap-3 rounded-md border px-3 py-2.5 ${
        selected ? 'border-primary bg-primary/5' : 'border-border'
      }`}
    >
      <button
        type="button"
        onClick={onPreview}
        disabled={!sampleUrl}
        aria-label={sampleUrl ? `Play ${name}` : `No preview for ${name}`}
        title={sampleUrl ? undefined : 'No preview recorded for this voice'}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border text-foreground disabled:opacity-40"
      >
        {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate font-sans text-[13px] font-medium text-foreground">{name}</p>
        <p className="font-sans text-[11px] text-muted-foreground">{detail}</p>
      </div>
      {selected ? (
        <span className="inline-flex items-center gap-1 font-sans text-xs font-semibold text-primary">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          In use
        </span>
      ) : (
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onUse} className="h-7 px-2 text-xs">
          {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />}
          Use
        </Button>
      )}
    </div>
  )
}
