'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

/**
 * ENG-980 PR 3 — Brand Setup › Rules › "What we can say about ourselves".
 *
 * The brand's approved claims, one per line ("We make the best coffee in Dubai."). A scheduled run may
 * use only these claims about the brand; the chat labels them "Brand claim" for the team and the
 * publish check does not fact-check them against the news. A claim about a competitor, health, money
 * or the law stays checked even here. Saved through the brand-kit route, which validates the list.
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

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/w/${workspaceId}/brand-kit`)
        if (!cancelled && res.ok) {
          const data = await res.json()
          setText(toLines(data?.brandKit?.brand_claims))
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
