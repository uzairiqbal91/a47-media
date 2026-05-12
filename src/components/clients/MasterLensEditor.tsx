'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Save, AlertCircle, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import { validateMasterLensStructure } from '@/lib/clients/master-lens-validator'

/**
 * Master Lens markdown editor (U11) — Textarea + live `<GuideRenderer>`
 * preview side-by-side. Save persists the raw markdown via U7's in-place
 * save route, which re-validates structure server-side and inherits the
 * Definitive flag from the current version per origin Key Decision.
 *
 * Validation note: the same structural validator the server runs is imported
 * here for an inline warning — the validator is a pure regex helper with no
 * Node-only deps, so client and server stay in lockstep. The server remains
 * the authority — Save is allowed even when the local warning shows missing
 * components, and a 500 + `missing[]` will surface the same gaps as a toast.
 */
export interface MasterLensEditorProps {
  workspaceId: string
  lensId: string
  initialMd: string
  initialVersion: number
  onSaved: (next: { versionNumber: number; masterLensMd: string }) => void
}

export function MasterLensEditor({
  workspaceId,
  lensId,
  initialMd,
  initialVersion,
  onSaved,
}: MasterLensEditorProps) {
  const [value, setValue] = useState(initialMd)
  // Track the current expected_version locally so a successful save followed
  // by another edit uses the latest server version (avoids spurious 409).
  const [expectedVersion, setExpectedVersion] = useState(initialVersion)
  const [savedSnapshot, setSavedSnapshot] = useState(initialMd)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dirty = value !== savedSnapshot
  const canSave = dirty && !isSaving

  const validation = useMemo(
    () => validateMasterLensStructure(value),
    [value]
  )

  async function handleSave() {
    setIsSaving(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/master-lens/${lensId}/save`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            master_lens_md: value,
            expected_version: expectedVersion,
          }),
        }
      )

      if (res.status === 409) {
        toast.error('Another staff member has edited. Reload to see latest.', {
          action: {
            label: 'Reload',
            onClick: () => {
              if (typeof window !== 'undefined') window.location.reload()
            },
          },
        })
        return
      }

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string
          missing?: string[]
        }
        if (body?.missing && body.missing.length > 0) {
          const detail = body.missing.join(', ')
          toast.error(`Save failed — missing components: ${detail}`)
          setError(`Server rejected save — missing: ${detail}`)
          return
        }
        const msg = body?.error ?? `Save failed (${res.status})`
        setError(msg)
        toast.error(msg)
        return
      }

      const body = (await res.json()) as {
        version_number: number
        master_lens_md: string
      }
      setExpectedVersion(body.version_number)
      setSavedSnapshot(body.master_lens_md)
      setValue(body.master_lens_md)
      toast.success(`Saved as v${body.version_number}`)
      onSaved({
        versionNumber: body.version_number,
        masterLensMd: body.master_lens_md,
      })
    } catch (err) {
      const msg = (err as Error).message || 'Save failed'
      setError(msg)
      toast.error(msg)
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-[60%_40%] gap-4">
        <div className="space-y-2">
          <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground font-sans">
            Edit
          </label>
          <Textarea
            value={value}
            onChange={e => setValue(e.target.value)}
            className="min-h-[600px] font-mono text-sm"
            disabled={isSaving}
            aria-label="Master lens markdown editor"
          />
        </div>
        <div className="space-y-2">
          <div className="sticky top-0 z-10 -mt-1 pb-1 bg-card">
            <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground font-sans">
              Live preview
            </label>
          </div>
          <div className="rounded-xl border border-border bg-card p-4 min-h-[600px] max-h-[600px] overflow-y-auto">
            {value.trim().length > 0 ? (
              <GuideRenderer markdown={value} />
            ) : (
              <p className="text-sm italic text-muted-foreground">
                Start typing to see a preview.
              </p>
            )}
          </div>
        </div>
      </div>

      {!validation.valid && (
        <div
          className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 flex items-start gap-3"
          role="status"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="flex-1 text-sm">
            <p className="font-semibold text-amber-700">
              Structure incomplete
            </p>
            <p className="text-amber-700/80 mt-0.5">
              The server will reject this save. Missing components:
            </p>
            <ul className="list-disc pl-5 mt-1 text-amber-700/80">
              {validation.missing.map(item => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 flex items-start gap-3">
          <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <div className="flex-1 text-sm">
            <p className="font-semibold text-destructive">Save failed</p>
            <p className="text-destructive/80 mt-0.5">{error}</p>
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-3">
        <span className="text-xs text-muted-foreground font-sans">
          {dirty ? 'Unsaved changes' : 'No changes since last save'}
        </span>
        <Button onClick={handleSave} disabled={!canSave} className="gap-2">
          {isSaving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Saving…
            </>
          ) : (
            <>
              <Save className="w-4 h-4" /> Save changes
            </>
          )}
        </Button>
      </div>
    </div>
  )
}
