'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { safeEndCardHandle } from '@/lib/brand/end-card-setting'

/**
 * ENG-997 — "End every carousel with a follow slide", and the account it names.
 *
 * On: every new carousel of two or more slides ends on one follow slide in the deck's own style
 * ("Follow <brand> for more", or "Follow @<handle> for more" with a handle). Off: an end slide only
 * when someone asks for one in chat. A deck made from copy kept exactly as written never gets one.
 * The switch saves on click; the handle saves with its button. Both go through the brand-kit route,
 * which validates them and writes only the field sent.
 */
export function EndCardControl({
  workspaceId,
  canEdit = true,
}: {
  workspaceId: string
  canEdit?: boolean
}) {
  const [always, setAlways] = useState(false)
  const [handle, setHandle] = useState('')
  const [storedHandle, setStoredHandle] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  // A setting that could not be read is not shown as Off, and nothing is saved over it.
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const response = await fetch(`/api/w/${workspaceId}/brand-kit`)
        const payload = await response.json().catch(() => ({}))
        if (cancelled) return
        if (!response.ok) {
          setLoadFailed(true)
          return
        }
        const kitHandle = safeEndCardHandle(payload.brandKit?.end_card_handle)
        setAlways(payload.brandKit?.always_end_card === true)
        setStoredHandle(kitHandle)
        setHandle(kitHandle ? `@${kitHandle}` : '')
      } catch {
        if (!cancelled) setLoadFailed(true)
      } finally {
        if (!cancelled) setLoaded(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  async function save(body: { always_end_card?: boolean; end_card_handle?: string | null }, success: string) {
    setSaving(true)
    try {
      const response = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error ?? 'Could not save the follow slide setting')
      const kitHandle = safeEndCardHandle(payload.brandKit?.end_card_handle)
      setAlways(payload.brandKit?.always_end_card === true)
      setStoredHandle(kitHandle)
      // Review round 1 — saving the switch never throws away a handle typed but not yet saved.
      if (body.end_card_handle !== undefined) setHandle(kitHandle ? `@${kitHandle}` : '')
      toast.success(success)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the follow slide setting')
    } finally {
      setSaving(false)
    }
  }

  const typed = handle.trim().replace(/^@/, '')
  const handleChanged = typed !== (storedHandle ?? '')
  const editable = canEdit && loaded && !loadFailed && !saving
  const line = storedHandle ? `Follow @${storedHandle} for more` : 'Follow <brand name> for more'

  return (
    <div className="space-y-2.5 border-t border-border pt-3" data-testid="end-card-setting">
      <div className="flex items-center gap-2">
        <p className="font-sans text-sm font-medium text-foreground">Follow slide at the end</p>
        {(saving || !loaded) && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden="true" />}
      </div>
      {loadFailed ? (
        <p className="font-sans text-xs text-destructive">This setting could not be loaded. Reload the page to change it.</p>
      ) : (
        <>
          <label className="flex items-start gap-3">
            <Switch
              checked={always}
              disabled={!editable}
              onCheckedChange={(next) =>
                void save(
                  { always_end_card: next },
                  next ? 'New carousels will end with a follow slide.' : 'New carousels end with a follow slide only when asked.',
                )
              }
              aria-label="End every carousel with a follow slide"
            />
            <span className="space-y-0.5">
              <span className="block font-sans text-[13px] text-foreground">End every carousel with a follow slide</span>
              <span className="block font-sans text-xs text-muted-foreground">
                {always
                  ? `On: every new carousel ends with one slide saying "${line}", in the deck's own style.`
                  : 'Off: a follow slide is added only when someone asks for one in chat.'}{' '}
                Copy kept exactly as written never gets one.
              </span>
            </span>
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <label htmlFor={`end-card-handle-${workspaceId}`} className="block font-sans text-xs text-muted-foreground">
                Handle to follow (optional)
              </label>
              <Input
                id={`end-card-handle-${workspaceId}`}
                value={handle}
                onChange={(event) => setHandle(event.target.value)}
                disabled={!editable}
                placeholder="@yourbrand"
                maxLength={31}
                className="h-8 w-48 text-[13px]"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={!editable || !handleChanged}
              onClick={() =>
                void save(
                  { end_card_handle: typed || null },
                  typed ? `The follow slide will say "Follow @${typed} for more".` : 'The follow slide will name the brand.',
                )
              }
              className="h-8 text-[13px]"
            >
              Save handle
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
