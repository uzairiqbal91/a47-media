'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { toast } from 'sonner'
import { AvatarHistoryList } from './AvatarHistoryList'
import { AvatarGeneratorForm, type AvatarSubmitPayload } from './AvatarGeneratorForm'
import { CreationSheet } from '@/components/dashboard/CreationSheet'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import { submitAccepted, submitRefused, type SubmitResult } from '@/lib/dashboard/submit-result'
import type { AiAvatarGeneration, PresetAvatar } from '@/lib/ai/ai-avatar-models'

interface VoiceOption { slug: string; name: string }
interface AvatarStudioProps {
  presets: PresetAvatar[]
  voices: VoiceOption[]
  initialAvatars: AiAvatarGeneration[]
}

const TERMINAL = ['completed', 'failed', 'cancelled']
const POLL_INTERVAL_MS = 8_000
const POLL_MAX_ATTEMPTS = 120 // ~16 min

export function AvatarStudio({ presets, voices, initialAvatars }: AvatarStudioProps) {
  const isPhone = useIsPhoneViewport()
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [avatars, setAvatars] = useState<AiAvatarGeneration[]>(initialAvatars)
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

  /**
   * Returns the submit-result contract (KTD12) and does NOT toast a server refusal: on a
   * phone the reason has to render inside the creation sheet, where the on-screen keyboard
   * cannot cover it. `submitAndToast` restores the toast for the desktop panel.
   */
  const submitAvatar = useCallback(async (payload: AvatarSubmitPayload): Promise<SubmitResult> => {
    // Synchronous in-flight guard: setSubmitting is async, so a rapid second tap could
    // otherwise enqueue a duplicate submit (and a duplicate paid render) before re-render.
    if (inFlightRef.current) return submitRefused('A generation is already being submitted.')
    inFlightRef.current = true

    const tempId = `temp-${Date.now()}`
    const optimistic: AiAvatarGeneration = {
      id: tempId,
      publisher_id: '',
      avatar_source: payload.avatarSource,
      preset_id: payload.presetId ?? null,
      portrait_url: payload.portraitForRow,
      heygen_image_key: null,
      heygen_audio_asset_id: null,
      voice_slug: payload.voiceSlug,
      script: payload.script,
      audio_duration_sec: null,
      final_duration_sec: null,
      credits_charged: 0,
      credits_refunded: false,
      status: 'processing',
      external_task_id: null,
      storage_path: null,
      video_url: null,
      thumbnail_url: payload.posterUrl,
      reupload_status: null,
      completed_via: null,
      error_code: null,
      error_message: null,
      consent_given_at: payload.avatarSource === 'upload' ? new Date().toISOString() : null,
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
          avatarSource: payload.avatarSource,
          presetId: payload.presetId,
          // generated → public portrait URL; upload → private-bucket path (resolved server-side)
          portraitUrl: payload.portraitUrl,
          uploadPath: payload.uploadPath,
          consent: payload.consent,
          voiceSlug: payload.voiceSlug,
          script: payload.script,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setAvatars(prev => prev.filter(a => a.id !== tempId))
        return submitRefused(data.error || 'Could not start generation')
      }
      setAvatars(prev => prev.map(a => (a.id === tempId ? { ...a, id: data.id } : a)))
      pollJob(data.id)
      return submitAccepted()
    } catch {
      setAvatars(prev => prev.filter(a => a.id !== tempId))
      return submitRefused('Network error — please try again')
    } finally {
      setSubmitting(false)
      inFlightRef.current = false
    }
  }, [pollJob])

  /** The desktop path: no sheet to render a refusal into, so the toast stays. */
  const submitAndToast = useCallback(async (payload: AvatarSubmitPayload): Promise<SubmitResult> => {
    const result = await submitAvatar(payload)
    if (!result.accepted) toast.error(result.reason, { description: result.detail })
    return result
  }, [submitAvatar])

  const handleDelete = useCallback(async (id: string) => {
    setAvatars(prev => prev.filter(a => a.id !== id))
    await fetch(`/api/ai-avatars/${id}`, { method: 'DELETE' }).catch(() => {})
  }, [])

  // ── PHONE: results first, creation in a sheet over them (R7, R8, KD1) ──
  // A branch, not a `lg:` class: the 380px control panel must not MOUNT here, or the
  // avatar form runs twice with two uploads and two consent ticks (KTD11).
  if (isPhone) {
    return (
      <div className="flex flex-col mobile-shell-min-height">
        <div className="sticky top-0 z-10 border-b border-border bg-background/95 py-3 backdrop-blur-sm">
          <h1 className="font-serif text-xl">AI Avatars</h1>
          <p className="text-muted-foreground text-xs">Turn a script into a talking-avatar video.</p>
        </div>

        <div className="flex-1 py-4">
          <AvatarHistoryList avatars={avatars} onDelete={handleDelete} />
        </div>

        <CreationSheet
          open={isCreateOpen}
          onOpenChange={setIsCreateOpen}
          title="New avatar video"
          description="Pick an avatar and a voice, then write the script."
          triggerLabel="Create avatar video"
        >
          {(submit) => (
            <AvatarGeneratorForm
              presets={presets}
              voices={voices}
              isSubmitting={submitting}
              onSubmit={(payload) => submit(() => submitAvatar(payload))}
            />
          )}
        </CreationSheet>
      </div>
    )
  }

  // ── DESKTOP: the split-pane, unchanged ──
  // `hidden lg:flex` — see AiVideoStudio: the hook reports desktop for the first render,
  // and a phone must not paint the split-pane while waiting for it.
  return (
    <div className="hidden lg:flex h-[calc(100vh-4rem)] gap-6 p-6">
      {/* Left: form */}
      <div className="w-[380px] shrink-0 space-y-5 overflow-y-auto">
        <div>
          <h1 className="font-serif text-2xl">AI Avatars</h1>
          <p className="text-muted-foreground text-sm">Turn a script into a talking-avatar video.</p>
        </div>

        <AvatarGeneratorForm
          presets={presets}
          voices={voices}
          isSubmitting={submitting}
          onSubmit={submitAndToast}
        />
      </div>

      {/* Right: history */}
      <div className="flex-1 overflow-y-auto">
        <AvatarHistoryList avatars={avatars} onDelete={handleDelete} />
      </div>
    </div>
  )
}
