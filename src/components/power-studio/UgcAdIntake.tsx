'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  promptFromDraft,
  buildCharacterSheetPrompt,
  type UgcAdBrief,
} from '@/lib/ai/ugc-ad-brief'
import type { UgcAdSlice } from '@/lib/ai/ugc-ad-prompt'
import {
  UGC_AD_TEMPLATE_ID,
  createProjectFromUgcSnapshot,
} from '@/lib/power-studio/templates'
import type { ProductSize } from '@/lib/studio/product-size'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

async function readError(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  return body?.error || fallback
}

/**
 * Product-link intake for Power Studio UGC.
 * Free page read → reason + editable script → open a pre-wired canvas project.
 */
export function UgcAdIntake({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const [pageUrl, setPageUrl] = useState('')
  const [brief, setBrief] = useState<UgcAdBrief | null>(null)
  const [productPhotoUrl, setProductPhotoUrl] = useState<string | null>(null)
  const [productPhotoError, setProductPhotoError] = useState<string | null>(null)
  const [productSize, setProductSize] = useState<ProductSize | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function reset() {
    setPageUrl('')
    setBrief(null)
    setProductPhotoUrl(null)
    setProductPhotoError(null)
    setBusy(null)
    setError(null)
  }

  function handleOpenChange(next: boolean) {
    if (!next) reset()
    onOpenChange(next)
  }

  function updateLine(index: number, line: string) {
    setBrief(current => {
      if (!current) return current
      const slices = current.slices.map((slice, sliceIndex) =>
        sliceIndex === index ? { ...slice, line } : slice,
      )
      const next = { ...current, slices }
      return { ...next, prompt: promptFromDraft(next), characterPrompt: buildCharacterSheetPrompt(next) }
    })
  }

  async function readPage() {
    setBusy('Reading the page')
    setError(null)
    setBrief(null)
    setProductPhotoUrl(null)
    setProductPhotoError(null)
    setProductSize(null)
    try {
      const response = await fetch('/api/ai-videos/ugc-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: pageUrl.trim() }),
      })
      if (!response.ok) throw new Error(await readError(response, 'That page could not be read.'))
      const body = (await response.json()) as {
        brief: UgcAdBrief
        productPhotoUrl: string | null
        productPhotoError: string | null
        productSize?: ProductSize | null
      }
      setBrief(body.brief)
      setProductSize(body.productSize ?? null)
      setProductPhotoUrl(body.productPhotoUrl)
      setProductPhotoError(body.productPhotoError)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That page could not be read.')
    } finally {
      setBusy(null)
    }
  }

  async function openCanvas() {
    if (!brief) return
    if (!productPhotoUrl) {
      setError(productPhotoError || 'Save a product photo from the page before opening the canvas.')
      return
    }
    setBusy('Opening Power Studio')
    setError(null)
    try {
      const graphState = createProjectFromUgcSnapshot({
        promptText: brief.prompt,
        durationSec: brief.durationSec,
        productPreviewUrl: productPhotoUrl,
        productSize,
        productName: brief.productName,
      })
      const response = await fetch('/api/power-studio/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: UGC_AD_TEMPLATE_ID,
          name: brief.productName?.trim() ? `UGC — ${brief.productName.trim().slice(0, 80)}` : 'UGC Ad',
          graphState,
        }),
      })
      if (!response.ok) throw new Error(await readError(response, 'Could not open Power Studio.'))
      const body = (await response.json()) as { project?: { id?: string } }
      const id = body.project?.id
      if (!id) throw new Error('Could not open Power Studio.')
      handleOpenChange(false)
      router.push(`/dashboard/power-studio/${id}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not open Power Studio.')
    } finally {
      setBusy(null)
    }
  }

  const linesReady = Boolean(brief) && !brief!.slices.some(slice => !slice.line.trim())

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="theme-creator theme-a47 max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>UGC Ad from a product link</DialogTitle>
          <DialogDescription>
            Reading the page is free. We pick one reason someone needs the product and draft a short
            phone script. Then you open the canvas to add a person photo and run Seedance.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 text-sm">
          <div className="flex gap-2">
            <input
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
              placeholder="Product page link"
              value={pageUrl}
              onChange={event => setPageUrl(event.target.value)}
              aria-label="Product page link"
              disabled={Boolean(busy)}
            />
            <button
              type="button"
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground hover:bg-muted disabled:opacity-50"
              disabled={Boolean(busy) || !pageUrl.trim()}
              onClick={() => void readPage()}
            >
              Read the page
            </button>
          </div>

          {busy ? <p className="text-muted-foreground">{busy}…</p> : null}
          {error ? (
            <p className="text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          {brief ? (
            <div className="grid gap-2 rounded-md border border-border p-3">
              <p>
                <span className="font-medium">Why someone needs it. </span>
                {brief.reason}
              </p>
              <p className="text-muted-foreground">
                {brief.character.age}, {brief.character.skin}, {brief.character.hair},{' '}
                {brief.character.outfit}. {brief.character.note}
              </p>
              {brief.slices.map((slice: UgcAdSlice, index) => (
                <input
                  key={`${slice.startSec}-${slice.endSec}`}
                  className="rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
                  aria-label={`Line ${index + 1}`}
                  value={slice.line}
                  disabled={Boolean(busy)}
                  onChange={event => updateLine(index, event.target.value)}
                />
              ))}
              {productPhotoError ? (
                <p role="status" className="text-destructive">
                  {productPhotoError}
                </p>
              ) : null}
              {productPhotoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- signed studio URL; not in next/image remotePatterns
                <img
                  src={productPhotoUrl}
                  alt="Product from the page"
                  className="max-h-40 rounded-md border border-border object-contain"
                />
              ) : (
                <p className="text-xs text-muted-foreground">
                  Waiting for a product photo from the page. Open canvas needs that image attached.
                </p>
              )}
              <button
                type="button"
                className="justify-self-start rounded-md border border-border bg-foreground px-3 py-1.5 text-background hover:opacity-90 disabled:opacity-50"
                disabled={Boolean(busy) || !linesReady || !productPhotoUrl}
                onClick={() => void openCanvas()}
              >
                Open canvas
              </button>
              <p className="text-xs text-muted-foreground">
                Opens a pre-wired board with this script and product photo. Upload a person / character
                still into the empty slot, then Run Seedance.
              </p>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
