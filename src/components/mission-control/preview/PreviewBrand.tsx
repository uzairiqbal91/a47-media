'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { PreviewClientSlug } from '@/lib/mission-control/preview/types'
import { usePreviewSession } from './PreviewSessionProvider'

export function PreviewBrand({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  return <BrandForm key={clientSlug} clientSlug={clientSlug} />
}

function BrandForm({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const { state, commitPatch } = usePreviewSession()
  const brand = state.brandDrafts[clientSlug]
  const [saved, setSaved] = useState(false)

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-foreground">Brand</h2>
        <p className="mt-2 text-sm text-muted-foreground">Shape the voice and audience for {state.clients[clientSlug].name}.</p>
        <p className="mt-2 text-sm text-muted-foreground">This setup is a visual draft for your session. The preview agent uses the original sample brand.</p>
      </div>
      <form key={JSON.stringify(brand)} className="space-y-5 rounded-2xl border border-border bg-card p-5 sm:p-6" onChange={() => setSaved(false)} onSubmit={async (event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const voice = String(fields.get('voice') ?? '').trim()
        const audience = String(fields.get('audience') ?? '').trim()
        if (!voice || !audience) return
        await commitPatch({ type: 'brandDraft.saved', clientSlug, brand: { voice, audience } })
        setSaved(true)
      }}>
        <div className="space-y-2">
          <label htmlFor="preview-brand-voice" className="text-sm font-medium">Voice</label>
          <Textarea id="preview-brand-voice" name="voice" defaultValue={brand.voice} rows={4} required />
        </div>
        <div className="space-y-2">
          <label htmlFor="preview-brand-audience" className="text-sm font-medium">Audience</label>
          <Textarea id="preview-brand-audience" name="audience" defaultValue={brand.audience} rows={4} required />
        </div>
        <Button type="submit" className="min-h-11">Save brand setup</Button>
        <p role="status" className="text-sm text-muted-foreground">{saved ? 'Brand setup saved for this session.' : ''}</p>
      </form>
    </div>
  )
}
