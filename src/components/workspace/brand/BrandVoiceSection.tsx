'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check, Loader2, Pause, Play, Search, Trash2, Upload, Volume2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { CloneOwner } from '@/lib/brand/clone-owner'
import { BrandTile, TileAction } from './BrandTile'
import { VoiceCloneSheet } from '@/components/ai-voice/VoiceCloneSheet'
import { VOICE_CLONE_COST, type StudioClonedVoice } from '@/lib/ai/voice-clones'
import type { VideoConfig, VoiceSource } from '@/lib/brand/video-config'
import { formatUsageDollars, voiceoverCents } from '@/lib/usage/prices'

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
 * ─── Why the stock list is long ───
 *
 * The first cut offered `video_voices` — four voices, of which exactly one had a sample anyone
 * could play. A voice you cannot hear before choosing is not a choice, so this offers the studio
 * catalogue instead: 39 voices (October 2026), every one with a stored preview. Long enough to need a filter,
 * which is the trade.
 *
 * ─── Hearing a cloned voice say something ───
 *
 * A stock voice ships with a sample. A CLONE does not — the only recording of it is the client
 * reading whatever they happened to read, which does not tell you how it handles your copy. So a
 * clone gets a text box, and synthesising costs a credit. It goes through `/api/v1/ai-voice`, the
 * studio's own paid path, rather than a second billing route: that one already has the deduct,
 * the refund and the indeterminate-failure handling this must not reimplement.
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
 *
 * ─── ENG-1332: one Narrator tile ───
 *
 * The Sound screen became a tile on Identity: the voice in use, a play button, and "Change", which
 * opens the full list (and the recorder) in a side panel. Each clone says whose it is — a staffer's
 * own clone was listed as "This client's own voice".
 */

interface StockVoice {
  slug: string
  voice_label: string
  description: string
  gender: string
  provider: string
  public_url: string
}

type BrandVoice =
  | { kind: 'clone'; id: string }
  | { kind: 'stock'; slug: string; source: VoiceSource }

type BrandClone = StudioClonedVoice & { belongsTo?: CloneOwner }

interface BrandVoiceState {
  brandVoice: BrandVoice | null
  videoConfig: VideoConfig
  clones: BrandClone[]
  stockVoices: StockVoice[]
}

/** A clone is worth polling for about four minutes; past that it is stuck, not slow. */
const POLL_INTERVAL_MS = 5000
const MAX_POLLS = 48

/** Long enough to judge a voice, short enough that the smallest voiceover charge covers it. */
const PREVIEW_MAX_CHARS = 200
/** ENG-1142: a preview's usage at most (the server charges the real character count). */
const PREVIEW_MAX_CENTS = voiceoverCents(PREVIEW_MAX_CHARS)
const DEFAULT_PREVIEW_TEXT =
  'Here is how this voice sounds reading a line of our copy, at the pace of a finished piece.'

export function BrandVoiceSection({ workspaceId, canEdit = true }: { workspaceId: string; canEdit?: boolean }) {
  const [state, setState] = useState<BrandVoiceState | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<string | null>(null)
  const [cloneSheetOpen, setCloneSheetOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [consented, setConsented] = useState(false)
  const [playing, setPlaying] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  // Keyed by clone: the box is rendered per row, so a single shared value would have typing in
  // one client voice's box silently rewrite the other's.
  const [previewText, setPreviewText] = useState<Record<string, string>>({})
  const [previewing, setPreviewing] = useState<string | null>(null)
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
  const building = state?.clones?.some((c) => c.status === 'registering') ?? false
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
      void (async () => {
        // A `qwen_audio` clone does not advance on its own — its row only changes when someone
        // asks the provider. Re-reading forever would spin "Building…" until the person who
        // recorded it happened to open the consumer studio, so ask here too.
        const stuck = (state?.clones ?? []).filter((c) => c.requiresStatusRefresh)
        await Promise.all(stuck.map((c) =>
          fetch(`/api/voices/${c.id}/refresh`, { method: 'POST' }).catch(() => undefined),
        ))
        await load()
      })()
    }, POLL_INTERVAL_MS)
    return () => clearInterval(t)
  }, [building, load, state?.clones])

  useEffect(() => () => audioRef.current?.pause(), [])

  /** Start this audio, whatever is playing now. Never a toggle: see `toggle` below. */
  const start = useCallback((key: string, url: string | null) => {
    if (!url) return
    audioRef.current?.pause()
    const audio = new Audio(url)
    audioRef.current = audio
    audio.onended = () => setPlaying(null)
    audio.onerror = () => {
      setPlaying(null)
      toast.error('That preview could not be played.')
    }
    void audio.play().then(() => setPlaying(key)).catch(() => setPlaying(null))
  }, [])

  /**
   * Play/pause for the round sample buttons, where clicking the one that is playing should stop it.
   *
   * Deliberately NOT what a freshly synthesised preview uses. That audio is new every time and has
   * just been paid for, so a toggle would pause it — the client presses "Hear it" a second time,
   * spends another credit, and hears silence.
   */
  const toggle = useCallback((key: string, url: string | null) => {
    if (!url) return
    if (playing === key) {
      audioRef.current?.pause()
      setPlaying(null)
      return
    }
    start(key, url)
  }, [playing, start])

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
          // `narration_voice` is the ONLY way to move the voice. It deliberately carries no other
          // video settings: the server keeps those as stored, so this save cannot reset an aspect
          // ratio, and a save from the video panel cannot move the voice. Sending the whole config
          // is what let a stale copy revert a voice someone had just chosen.
          : { narration_voice: { slug: choice.slug, source: 'voice_samples' satisfies VoiceSource } }
      const res = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error || 'Could not set the brand voice')
      // ENG-1642 — an ILMU voice narrates audio pieces only; videos keep the house voice.
      const audioOnly = choice.kind === 'stock' && (state?.stockVoices ?? []).some((v) => v.slug === choice.slug && v.provider === 'ilmu')
      toast.success(audioOnly
        ? 'Brand voice set. Audio pieces use it from the next piece; videos keep the house voice.'
        : 'Brand voice set. Videos and audio use it from the next piece.')
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not set the brand voice')
    } finally {
      setSaving(null)
    }
  }

  /** Synthesise the typed line in a cloned voice. Charged, and the button says so. */
  async function hearClone(clone: StudioClonedVoice) {
    const text = (previewText[clone.id] ?? DEFAULT_PREVIEW_TEXT).trim()
    if (!text) return
    setPreviewing(clone.id)
    try {
      const res = await fetch('/api/v1/ai-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice: { type: 'clone', cloneId: clone.id },
          generationId: crypto.randomUUID(),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { audioUrl?: string | null; error?: string }
      if (!res.ok) throw new Error(data.error || 'Could not play that back')
      if (!data.audioUrl) throw new Error('The voice was generated but has no audio to play yet.')
      start(`say:${clone.id}`, data.audioUrl)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not play that back')
    } finally {
      setPreviewing(null)
    }
  }

  /** Delete a cloned voice. Irreversible: it goes at the provider and the recording goes with it. */
  async function removeClone(clone: StudioClonedVoice) {
    setRemoving(clone.id)
    try {
      const res = await fetch(`/api/voices/${clone.id}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error || 'Could not remove that voice')
      toast.success(`“${clone.name}” removed.`)
      setConfirmRemove(null)
      await load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove that voice')
    } finally {
      setRemoving(null)
    }
  }

  const brandVoice = state?.brandVoice ?? null
  const readyClones = useMemo(
    () => (state?.clones ?? []).filter((c) => c.status === 'ready'),
    [state?.clones],
  )
  // 'registering' is the only status that will change on its own. Anything else that is not ready
  // — failed, deleting — is a FINISHED state, and rendering it as "Building… about a minute"
  // leaves a spinner running forever over a clone that will never appear.
  const buildingClones = (state?.clones ?? []).filter((c) => c.status === 'registering')
  const failedClones = (state?.clones ?? []).filter(
    (c) => c.status !== 'ready' && c.status !== 'registering' && c.status !== 'deleting',
  )

  const stockVoices = state?.stockVoices ?? []
  const visibleStock = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    if (!needle) return stockVoices
    return stockVoices.filter((v) =>
      `${v.voice_label} ${v.description} ${v.gender}`.toLowerCase().includes(needle),
    )
  }, [stockVoices, filter])

  const currentClone = brandVoice?.kind === 'clone' ? state?.clones.find((c) => c.id === brandVoice.id) ?? null : null
  const currentStock = brandVoice?.kind === 'stock' ? stockVoices.find((v) => v.slug === brandVoice.slug) ?? null : null
  const currentSample = currentClone?.sampleUrl ?? currentStock?.public_url ?? null
  const groups: Array<{ owner: CloneOwner; heading: string; rowNote: string }> = [
    { owner: 'client', heading: 'This client\'s voice', rowNote: 'their own voice, cloned' },
    { owner: 'you', heading: 'Your own voices', rowNote: 'your personal clone. Using it here lends it to this client' },
    { owner: 'teammate', heading: 'A teammate\'s voice', rowNote: 'a teammate\'s personal clone, in use here' },
  ]

  function renderClone(clone: BrandClone, rowNote: string) {
    const selected = brandVoice?.kind === 'clone' && brandVoice.id === clone.id
    const removable = canEdit && clone.belongsTo !== 'teammate'
    return (
      <div
        key={clone.id}
        data-testid={`voice-row-${clone.name}`}
        className={`space-y-3 rounded-md border px-3 py-2.5 ${selected ? 'border-primary bg-primary/5' : 'border-border'}`}
      >
        <div className="flex items-center gap-3">
          <PlayButton
            name={clone.name}
            url={clone.sampleUrl}
            playing={playing === `clone:${clone.id}`}
            onClick={() => toggle(`clone:${clone.id}`, clone.sampleUrl)}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate font-sans text-[13px] font-medium text-foreground">{clone.name}</p>
            <p className="font-sans text-[11px] text-muted-foreground">{rowNote}</p>
          </div>
          {selected ? (
            <span className="inline-flex items-center gap-1 font-sans text-xs font-semibold text-primary">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              In use
            </span>
          ) : canEdit ? (
            <Button
              type="button" variant="outline" size="sm"
              disabled={saving === `clone:${clone.id}`}
              onClick={() => choose({ kind: 'clone', id: clone.id })}
              className="h-7 px-2 text-xs"
            >
              {saving === `clone:${clone.id}` && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />}
              Use
            </Button>
          ) : null}
          {removable && (
            <Button
              type="button" variant="ghost" size="sm"
              onClick={() => setConfirmRemove(clone.id)}
              aria-label={`Remove ${clone.name}`}
              className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>

        {/* Hear it say your own words — the recorded sample cannot tell you that. A teammate's own
            clone cannot be synthesised by anyone else (the studio path refuses it), so no box. */}
        {canEdit && clone.belongsTo !== 'teammate' && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
            <Input
              value={previewText[clone.id] ?? DEFAULT_PREVIEW_TEXT}
              maxLength={PREVIEW_MAX_CHARS}
              onChange={(e) => setPreviewText((prev) => ({ ...prev, [clone.id]: e.target.value }))}
              aria-label={`Text for ${clone.name} to read`}
              placeholder="Type a line for this voice to read"
              className="h-8 min-w-[12rem] flex-1 text-xs"
            />
            <Button
              type="button" variant="outline" size="sm"
              disabled={previewing === clone.id || (previewText[clone.id] ?? DEFAULT_PREVIEW_TEXT).trim().length === 0}
              onClick={() => void hearClone(clone)}
              className="h-8 gap-1.5 px-2.5 text-xs"
            >
              {previewing === clone.id
                ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                : <Volume2 className="h-3 w-3" aria-hidden="true" />}
              Hear it — {formatUsageDollars(PREVIEW_MAX_CENTS)}
            </Button>
          </div>
        )}

        {removable && confirmRemove === clone.id && (
          <div
            role="alertdialog"
            aria-label={`Confirm removing ${clone.name}`}
            className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2"
          >
            <p className="flex-1 font-sans text-xs text-foreground">
              Remove “{clone.name}”? The recording and the voice are deleted for good.
              {' '}{refundSentence(clone)}
            </p>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmRemove(null)} className="h-7 px-2 text-xs">
              Keep it
            </Button>
            <Button
              type="button" variant="destructive" size="sm"
              disabled={removing === clone.id}
              onClick={() => void removeClone(clone)}
              className="h-7 px-2 text-xs"
            >
              {removing === clone.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />}
              Remove for good
            </Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <BrandTile
        title="Narrator"
        testId="narrator-tile"
        note="Reads chat's AI videos and audio pieces. Morning videos and reels have no narrator."
        action={canEdit ? <TileAction onClick={() => setPickerOpen(true)}>Change</TileAction> : undefined}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading voices" />
        ) : (
          <div className="flex items-center gap-3">
            <PlayButton
              name={currentName(brandVoice, state)}
              url={currentSample}
              playing={playing === 'current'}
              onClick={() => toggle('current', currentSample)}
            />
            <div className="min-w-0">
              <p className="truncate font-sans text-sm font-medium text-foreground" data-testid="brand-voice-current">
                {brandVoice === null ? 'The stock voice' : currentName(brandVoice, state)}
              </p>
              <p className="font-sans text-xs text-muted-foreground">
                {brandVoice === null
                  ? 'Nothing chosen, so the default narrator reads.'
                  : brandVoice.kind === 'clone'
                    ? currentClone?.status === 'ready' || !currentClone ? 'A cloned voice.' : 'A cloned voice, not ready yet. The default narrator reads until it is.'
                    : 'A stock voice.'}
              </p>
            </div>
          </div>
        )}
        {buildingClones.map((clone) => (
          <p
            key={clone.id}
            role="status"
            data-testid={`voice-building-${clone.name}`}
            className="rounded-md border border-border bg-muted/30 px-3 py-2 font-sans text-xs text-muted-foreground"
          >
            <Loader2 className="mr-1.5 inline h-3 w-3 animate-spin" aria-hidden="true" />
            Building “{clone.name}” — about a minute. It appears in the list when it is ready.
          </p>
        ))}
      </BrandTile>

      <Sheet open={pickerOpen} onOpenChange={setPickerOpen}>
        <SheetContent side="right" className="theme-creator theme-a47 w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>Choose the narrator</SheetTitle>
            <SheetDescription>
              One voice reads every narrated piece. Choosing a voice replaces the one before it.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-5 space-y-5" aria-label="Brand voice">
            {groups.map(({ owner, heading, rowNote }) => {
              const list = readyClones.filter((c) => (c.belongsTo ?? 'client') === owner)
              if (list.length === 0) return null
              return (
                <div key={owner} className="space-y-2">
                  <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{heading}</p>
                  {list.map((clone) => renderClone(clone, rowNote))}
                </div>
              )
            })}

            {failedClones.map((clone) => (
              <div
                key={clone.id}
                data-testid={`voice-failed-${clone.name}`}
                className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2"
              >
                <p className="flex-1 font-sans text-xs text-foreground">
                  “{clone.name}” could not be built{clone.errorMessage ? `: ${clone.errorMessage}` : '.'}
                  {' '}{refundSentence(clone)}
                </p>
                {canEdit && clone.belongsTo !== 'teammate' && (
                  <Button
                    type="button" variant="ghost" size="sm"
                    onClick={() => setConfirmRemove(clone.id)}
                    aria-label={`Remove ${clone.name}`}
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                  >
                    Remove
                  </Button>
                )}
                {confirmRemove === clone.id && (
                  <Button
                    type="button" variant="destructive" size="sm"
                    disabled={removing === clone.id}
                    onClick={() => void removeClone(clone)}
                    className="h-7 px-2 text-xs"
                  >
                    {removing === clone.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />}
                    Remove for good
                  </Button>
                )}
              </div>
            ))}

            {canEdit && (
              <div className="space-y-3 rounded-lg border border-border bg-card p-4">
                <h4 className="text-sm font-semibold text-foreground">Clone their voice</h4>
                <p className="font-sans text-sm text-muted-foreground">
                  Record 15 to 30 seconds of the client reading, or upload a clip. The voice belongs to this
                  client, so anyone on the team can use it. It costs {formatUsageDollars(VOICE_CLONE_COST)} of usage from your
                  account.
                </p>
                <label className="flex items-start gap-2 font-sans text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={consented}
                    onChange={(e) => setConsented(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 accent-primary"
                  />
                  <span>The client has agreed to have their voice cloned and used to narrate their content.</span>
                </label>
                <Button type="button" variant="outline" disabled={!consented} onClick={() => setCloneSheetOpen(true)} className="gap-2">
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Record or upload a sample
                </Button>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Stock voices</p>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    aria-label="Filter stock voices"
                    placeholder="Filter voices"
                    className="h-8 w-48 pl-7 text-xs"
                  />
                </div>
              </div>
              {stockVoices.length === 0 ? (
                <p className="font-sans text-xs text-muted-foreground">No stock voices are available.</p>
              ) : visibleStock.length === 0 ? (
                <p className="font-sans text-xs text-muted-foreground" role="status">No voice matches “{filter}”.</p>
              ) : (
                <div className="space-y-2">
                  {visibleStock.map((voice) => {
                    const selected = brandVoice?.kind === 'stock' && brandVoice.source === 'voice_samples' && brandVoice.slug === voice.slug
                    return (
                      <div
                        key={voice.slug}
                        data-testid={`voice-row-${voice.voice_label}`}
                        className={`flex items-center gap-3 rounded-md border px-3 py-2.5 ${selected ? 'border-primary bg-primary/5' : 'border-border'}`}
                      >
                        <PlayButton
                          name={voice.voice_label}
                          url={voice.public_url}
                          playing={playing === `stock:${voice.slug}`}
                          onClick={() => toggle(`stock:${voice.slug}`, voice.public_url)}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-sans text-[13px] font-medium text-foreground">{voice.voice_label}</p>
                          <p className="truncate font-sans text-[11px] text-muted-foreground">
                            {voice.provider === 'ilmu' ? 'Audio pieces only · ' : ''}{voice.description}
                          </p>
                        </div>
                        {selected ? (
                          <span className="inline-flex items-center gap-1 font-sans text-xs font-semibold text-primary">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            In use
                          </span>
                        ) : canEdit ? (
                          <Button
                            type="button" variant="outline" size="sm"
                            disabled={saving === `stock:${voice.slug}`}
                            onClick={() => choose({ kind: 'stock', slug: voice.slug })}
                            className="h-7 px-2 text-xs"
                          >
                            {saving === `stock:${voice.slug}` && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />}
                            Use
                          </Button>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <VoiceCloneSheet
        open={cloneSheetOpen}
        clientWorkspaceId={workspaceId}
        onOpenChange={setCloneSheetOpen}
        onCreateStarted={() => {
          // Deliberately NOT a reload. This fires before the sheet's first request, so the row it
          // would reveal does not exist yet — the reload would return the same list and the screen
          // would look like nothing happened. `onCreated` and `onCreateFinished` below run after
          // the server has the row, and they are what makes it appear.
        }}
        onCreated={() => void load()}
        onCreateFinished={() => void load()}
      />
    </>
  )
}

/**
 * What deleting costs, read off the ROW rather than off `VOICE_CLONE_COST`.
 *
 * The constant describes what a clone costs TODAY; this row records what it actually cost, and
 * whether that was already given back. Telling someone "the 5 credits are not returned" about a
 * clone that was refunded, or one charged a different amount, is exactly the drift that let the
 * cost constant sit two credits below the real charge for months.
 */
function refundSentence(clone: StudioClonedVoice): string {
  if (clone.creditsRefunded) return 'Its usage was already returned.'
  if (!clone.creditsCharged) return 'No usage was charged for it.'
  return `The ${formatUsageDollars(clone.creditsCharged)} already spent is not returned.`
}

function currentName(brandVoice: BrandVoice | null, state: BrandVoiceState | null): string {
  if (!brandVoice) return 'The stock voice'
  if (brandVoice.kind === 'clone') {
    return state?.clones.find((c) => c.id === brandVoice.id)?.name ?? 'a cloned voice'
  }
  return state?.stockVoices.find((v) => v.slug === brandVoice.slug)?.voice_label ?? brandVoice.slug
}

function PlayButton({
  name, url, playing, onClick,
}: {
  name: string
  url: string | null
  playing: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!url}
      aria-label={url ? `Play ${name}` : `No preview for ${name}`}
      title={url ? undefined : 'No preview recorded for this voice'}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border text-foreground disabled:opacity-40"
    >
      {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
    </button>
  )
}
