'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

/**
 * ENG-980 PR 3 — Brand Setup › Rules › "What we can say about ourselves".
 *
 * The brand's approved claims, one per line ("We make the best coffee in Dubai."). A scheduled run may
 * use only these claims about the brand; the chat labels them "Brand claim" for the team and the
 * publish check does not fact-check them against the news. A claim about a competitor, health, money
 * or the law stays checked even here. Saved through the brand-kit route, which validates the list.
 *
 * "Always check brand claims (regulated client)" (`brand_claims_always_checked`, Andre's decision 2):
 * nothing about the brand is labelled or skipped — every claim needs a source or a person's approval.
 * Staff switch it (the route refuses anyone else); the client sees it read-only.
 */

const MAX_CLAIMS = 30
const MAX_CHARS = 300

function toLines(raw: unknown): string {
  return Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === 'string').join('\n') : ''
}

export function BrandClaimsSection({ workspaceId, canEdit }: { workspaceId: string; canEdit: boolean }) {
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  // A list that could not be read is never saved over: the box would replace it with what was typed.
  const [loadFailed, setLoadFailed] = useState(false)
  const [alwaysChecked, setAlwaysChecked] = useState(false)
  const [savingAlwaysChecked, setSavingAlwaysChecked] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/w/${workspaceId}/brand-kit`)
        if (!cancelled && res.ok) {
          const data = await res.json()
          setText(toLines(data?.brandKit?.brand_claims))
          setAlwaysChecked(data?.brandKit?.brand_claims_always_checked === true)
        } else if (!cancelled) {
          setLoadFailed(true)
        }
      } catch (err) {
        console.error('[BrandClaimsSection] load error:', err)
        if (!cancelled) setLoadFailed(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  const claims = text.split('\n').map((line) => line.trim()).filter(Boolean)
  const tooLong = claims.find((claim) => claim.length > MAX_CHARS)
  const tooMany = claims.length > MAX_CLAIMS
  const editable = canEdit && !loadFailed
  const canSave = editable && dirty && !saving && !tooLong && !tooMany

  async function save() {
    setSaving(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand_claims: claims }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.error || 'Failed to save the claims')
      }
      const data = await res.json()
      setText(toLines(data?.brandKit?.brand_claims))
      setDirty(false)
      toast.success('Claims saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save the claims')
    } finally {
      setSaving(false)
    }
  }

  async function saveAlwaysChecked(next: boolean) {
    setSavingAlwaysChecked(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand_claims_always_checked: next }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.error || 'Failed to save the setting')
      }
      const data = await res.json()
      setAlwaysChecked(data?.brandKit?.brand_claims_always_checked === true)
      toast.success(next ? 'Every brand claim will be checked' : 'Brand claims follow the normal rules')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save the setting')
    } finally {
      setSavingAlwaysChecked(false)
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-black/10 bg-background p-5" data-testid="brand-claims-section">
      <div className="space-y-1">
        <h2 className="font-display text-lg font-semibold text-foreground">What we can say about ourselves</h2>
        <p className="font-sans text-[13px] text-muted-foreground">
          One claim per line, one sentence each, written as the brand says it, for example &ldquo;We make the best coffee in Dubai.&rdquo;
          Scheduled posts may use only these claims about the brand. They are not fact-checked against the news and
          are labelled &ldquo;Brand claim&rdquo; for your team, never on the post. Claims about a competitor, health,
          money or the law are still checked.
        </p>
      </div>
      {/* A setting that could not be read is not shown as Off. */}
      {!loading && !loadFailed && (
        <label className="flex items-start gap-3 rounded-lg border border-black/10 p-3" data-testid="brand-claims-always-checked">
          <Switch
            checked={alwaysChecked}
            onCheckedChange={(next) => void saveAlwaysChecked(next)}
            disabled={!editable || savingAlwaysChecked}
            aria-label="Always check brand claims (regulated client)"
          />
          <span className="space-y-0.5">
            <span className="block font-sans text-[13px] font-medium text-foreground">Always check brand claims (regulated client)</span>
            <span className="block font-sans text-[12px] text-muted-foreground">
              {alwaysChecked
                ? 'On: nothing the brand says about itself is labelled or skipped, even from this list. Every claim needs a source or a person\u2019s approval.'
                : 'Off: the brand\u2019s own opinions and the claims on this list are labelled for your team instead of fact-checked.'}
              {!canEdit && ' Only A47 staff can change this.'}
            </span>
          </span>
        </label>
      )}
      {loading ? (
        <p className="flex items-center gap-2 font-sans text-[13px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…
        </p>
      ) : (
        <>
          <Textarea
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setDirty(true)
            }}
            readOnly={!editable}
            rows={Math.min(12, Math.max(4, claims.length + 1))}
            placeholder="We make the best coffee in Dubai."
            aria-label="What we can say about ourselves"
          />
          {loadFailed && (
            <p className="font-sans text-[12px] text-destructive">The saved claims could not be loaded. Reload the page before editing them.</p>
          )}
          {(tooLong || tooMany) && (
            <p className="font-sans text-[12px] text-destructive">
              {tooMany ? `At most ${MAX_CLAIMS} claims.` : `Each claim must be at most ${MAX_CHARS} characters.`}
            </p>
          )}
          {editable && (
            <div className="flex justify-end">
              <Button onClick={save} disabled={!canSave}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
                Save claims
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
