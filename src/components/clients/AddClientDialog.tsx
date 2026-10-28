'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TestClientSwitch } from '@/components/clients/TestClientSwitch'
import { generateSlug, isValidSlug } from '@/lib/workspace/workspace-types'

/**
 * Name-only "Add client" dialog (U3).
 *
 * Two visible fields:
 *   - Client name (free text)
 *   - Slug (auto-populated from name, but editable). The slug field uses an
 *     INPUT MASK pattern — every keystroke is normalized via `generateSlug`
 *     so invalid characters can't make it to submission.
 *
 * Submit posts to `POST /api/workspaces` (staff-gated by U1). On 201 we route
 * to the onboarding flow (`/mission-control/onboard/[id]`) — a client's life begins in
 * onboarding (O4). Callers can override the destination via `navigateTo`.
 *
 * The userEditedSlug flag is what stops the slug from snapping back to the
 * generated value once the AM has hand-tuned it — same UX the now-deleted
 * `CreateWorkspaceDialog` shipped, distilled to two fields.
 */
export interface AddClientDialogProps {
  open: boolean
  onClose: () => void
  /** Where to route after a successful create. Defaults to the onboarding flow. */
  navigateTo?: (workspaceId: string) => string
}

export function AddClientDialog({ open, onClose, navigateTo }: AddClientDialogProps) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [isTest, setIsTest] = useState(false)
  const [userEditedSlug, setUserEditedSlug] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const [showRetry, setShowRetry] = useState(false)

  useEffect(() => {
    if (open) {
      setName('')
      setSlug('')
      setIsTest(false)
      setUserEditedSlug(false)
      setIsSubmitting(false)
      setInlineError(null)
      setShowRetry(false)
    }
  }, [open])

  function onNameChange(value: string) {
    setName(value)
    if (!userEditedSlug) {
      setSlug(generateSlug(value))
    }
  }

  function onSlugChange(value: string) {
    setUserEditedSlug(true)
    setSlug(generateSlug(value))
  }

  async function handleSubmit() {
    const trimmedName = name.trim()
    if (!trimmedName) return

    // Defensive — the mask should already enforce this. The server also
    // validates, so we only surface here for an immediate UX hint.
    if (!isValidSlug(slug)) {
      setInlineError(
        'Slug must be lowercase letters, numbers, and hyphens only.'
      )
      setShowRetry(false)
      return
    }

    setIsSubmitting(true)
    setInlineError(null)
    setShowRetry(false)

    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmedName, slug, is_test: isTest }),
      })

      if (res.status === 201) {
        const body = (await res.json().catch(() => ({}))) as {
          workspace?: { id?: string }
        }
        const id = body?.workspace?.id
        if (!id) {
          setInlineError('Workspace created but no id returned. Reload to find it.')
          setShowRetry(true)
          return
        }
        onClose()
        router.push(navigateTo ? navigateTo(id) : `/mission-control/onboard/${id}`)
        router.refresh()
        return
      }

      if (res.status === 409) {
        setInlineError(
          'A workspace with this slug already exists. Try a different slug.'
        )
        setShowRetry(false)
        return
      }

      if (res.status === 400) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setInlineError(body?.error ?? 'Invalid input.')
        setShowRetry(false)
        return
      }

      if (res.status === 403) {
        toast.error('Staff access required')
        onClose()
        return
      }

      // 500 (or anything else) — offer Retry so the AM can re-try without
      // re-typing the name and slug.
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      setInlineError(body?.error ?? `Failed to create client (${res.status})`)
      setShowRetry(true)
    } catch (err) {
      setInlineError((err as Error).message || 'Network error creating client.')
      setShowRetry(true)
    } finally {
      setIsSubmitting(false)
    }
  }

  const canSubmit = !!name.trim() && !!slug && !isSubmitting

  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent
        className="max-sm:inset-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:left-0 max-sm:top-0 max-sm:max-w-none max-sm:w-screen max-sm:h-screen max-sm:rounded-none sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>Add client</DialogTitle>
          <DialogDescription>
            Create a new client workspace. You can finish the lens, AM
            assignment, and intake details on the next page.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="add-client-name">Client name</Label>
            <Input
              id="add-client-name"
              autoFocus
              value={name}
              onChange={e => onNameChange(e.target.value)}
              placeholder="Acme Newsroom"
              disabled={isSubmitting}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="add-client-slug">Slug</Label>
            <Input
              id="add-client-slug"
              value={slug}
              onChange={e => onSlugChange(e.target.value)}
              placeholder="acme-newsroom"
              disabled={isSubmitting}
            />
            <p className="text-xs text-muted-foreground">
              Auto-generated from the name. Edit if you need a different URL.
            </p>
          </div>
          {/* ENG-436 — a test workspace declared at creation never pollutes the launchpad grid,
              so nobody has to notice it and file it away afterwards. */}
          <TestClientSwitch
            id="add-client-is-test"
            checked={isTest}
            onCheckedChange={setIsTest}
            disabled={isSubmitting}
          />
          {inlineError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {inlineError}
            </div>
          )}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          {showRetry ? (
            <Button onClick={handleSubmit} disabled={!canSubmit} className="gap-2">
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Retrying…
                </>
              ) : (
                'Retry'
              )}
            </Button>
          ) : (
            <Button
              onClick={handleSubmit}
              disabled={!canSubmit}
              className="gap-2"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Creating…
                </>
              ) : (
                'Create'
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
