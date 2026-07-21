'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Mic } from 'lucide-react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { VoiceManager } from '@/components/voices/VoiceManager'
import type { ClonedVoice } from '@/types/database'

/**
 * Brand Setup · Cloned voices (dashboard-consolidation, Jul 2026 — R8/R9).
 *
 * Folds cloned-voice management into the workspace Brand Setup: link a READY cloned voice to THIS
 * workspace's brand kit (`brand_kits.cloned_voice_id`, the field the agent reads via
 * `loadBrandIdentity().tts`), and create/manage/remove clones inline via the reused {@link VoiceManager}.
 *
 * Cloned-voice list scoping is publisher-level (`/api/voices`) by design: a staff publisher's clones
 * are theirs to link into any of their workspaces. Stock voices are untouched — they stay in the
 * AI Videos / Avatars pickers and in the narration-voice picker above (R9).
 */

const NONE = '__none__'

export function WorkspaceClonedVoices({ workspaceId }: { workspaceId: string }) {
  const [voices, setVoices] = useState<ClonedVoice[]>([])
  const [linkedId, setLinkedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const loadVoices = useCallback(async () => {
    try {
      const res = await fetch('/api/voices')
      if (res.ok) {
        const data = await res.json()
        const list: ClonedVoice[] = data.voices || data || []
        setVoices(Array.isArray(list) ? list : [])
      }
    } catch (err) {
      console.error('[WorkspaceClonedVoices] load voices error:', err)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [voicesRes, kitRes] = await Promise.all([
          fetch('/api/voices'),
          fetch(`/api/w/${workspaceId}/brand-kit`),
        ])
        if (!cancelled && voicesRes.ok) {
          const data = await voicesRes.json()
          const list: ClonedVoice[] = data.voices || data || []
          setVoices(Array.isArray(list) ? list : [])
        }
        if (!cancelled && kitRes.ok) {
          const data = await kitRes.json()
          setLinkedId(data?.brandKit?.cloned_voice_id ?? null)
        }
      } catch (err) {
        console.error('[WorkspaceClonedVoices] load error:', err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  async function linkVoice(next: string | null) {
    setSaving(true)
    const prev = linkedId
    setLinkedId(next)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cloned_voice_id: next }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.error || 'Failed to link voice')
      }
      const data = await res.json()
      setLinkedId(data?.brandKit?.cloned_voice_id ?? next)
      toast.success(next ? 'Cloned voice linked to this workspace' : 'Cloned voice unlinked')
    } catch (err) {
      setLinkedId(prev)
      toast.error(err instanceof Error ? err.message : 'Failed to link voice')
    } finally {
      setSaving(false)
    }
  }

  const readyVoices = voices.filter((v) => v.status === 'ready')

  return (
    <section className="space-y-4" aria-label="Cloned voices">
      <div className="flex items-center gap-2">
        <Mic className="h-4 w-4 text-muted-foreground" />
        <h3 className="font-display text-base font-semibold text-foreground">Cloned voices</h3>
      </div>
      <p className="font-sans text-sm text-muted-foreground">
        Link one of your cloned voices as this workspace&apos;s brand voice — the agent uses it for
        narration. Create and manage your clones below.
      </p>

      <div className="max-w-sm space-y-1.5">
        <Label htmlFor="wcv-link">Workspace brand voice</Label>
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
        ) : (
          <Select
            value={linkedId ?? NONE}
            onValueChange={(v) => linkVoice(v === NONE ? null : v)}
            disabled={saving}
          >
            <SelectTrigger id="wcv-link">
              <SelectValue placeholder="Stock default" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Stock default (no clone)</SelectItem>
              {readyVoices.map((v) => (
                <SelectItem key={v.id} value={v.id}>
                  {v.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {!loading && readyVoices.length === 0 && (
          <p className="font-sans text-xs text-muted-foreground">
            No ready cloned voices yet — create one below to link it.
          </p>
        )}
      </div>

      <VoiceManager onVoicesChanged={loadVoices} />
    </section>
  )
}
