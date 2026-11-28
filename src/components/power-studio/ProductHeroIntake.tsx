'use client'

import { PlainButton } from '@/components/ui/plain-button'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  applyProductHeroEdits,
  PRODUCT_HERO_MOVES,
  starterProductHeroPlan,
  type ProductHeroMove,
  type ProductHeroPlan,
  type ProductHeroRatio,
} from '@/lib/ai/product-hero-brief'
import { uploadImageReference } from '@/components/power-studio/power-studio-run-image'
import { HEIC_ACCEPT } from '@/lib/media/heic-shared'
import {
  PRODUCT_HERO_TEMPLATE_ID,
  createProjectFromProductHeroSnapshot,
} from '@/lib/power-studio/templates'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

const MOVE_LABELS: Record<ProductHeroMove, string> = {
  'slow push-in': 'Push-in',
  'slow orbit': 'Orbit',
  'locked macro': 'Locked',
}

type PlanResponse = ProductHeroPlan & {
  productPhotoUrl?: string | null
  productPhotoError?: string | null
  error?: string
}

async function readError(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  return body?.error || fallback
}

/**
 * Product-link intake for Power Studio product hero (ENG-824).
 * Free page read → editable shot plan → open a pre-wired canvas project.
 */
export function ProductHeroIntake({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const [pageUrl, setPageUrl] = useState('')
  const [plan, setPlan] = useState<ProductHeroPlan | null>(null)
  const [productPhotoUrl, setProductPhotoUrl] = useState<string | null>(null)
  const [productPhotoError, setProductPhotoError] = useState<string | null>(null)
  const [manual, setManual] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function reset() {
    setPageUrl('')
    setPlan(null)
    setProductPhotoUrl(null)
    setProductPhotoError(null)
    setManual(false)
    setBusy(null)
    setError(null)
  }

  function handleOpenChange(next: boolean) {
    if (!next) reset()
    onOpenChange(next)
  }

  function edit(next: Parameters<typeof applyProductHeroEdits>[1]) {
    setPlan(current => (current ? applyProductHeroEdits(current, next) : current))
  }

  function startManual() {
    setManual(true)
    setPlan(current => current ?? starterProductHeroPlan())
    setProductPhotoError(null)
  }

  function pageNeedsManual(message: string) {
    return /could not be opened|could not be read|upload a screenshot/i.test(message)
  }

  async function readPage() {
    const trimmed = pageUrl.trim()
    if (!/^https?:\/\//i.test(trimmed)) {
      setError('Paste one product URL.')
      setPlan(null)
      return
    }
    setBusy('Reading the page')
    setError(null)
    setPlan(null)
    setManual(false)
    setProductPhotoUrl(null)
    setProductPhotoError(null)
    try {
      const response = await fetch('/api/ai-videos/product-hero-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      })
      const body = (await response.json().catch(() => ({}))) as PlanResponse
      if (!response.ok) {
        const message = body.error || 'This page could not be opened.'
        setError(message)
        if (pageNeedsManual(message)) startManual()
        return
      }
      const { productPhotoUrl: photoUrl, productPhotoError: photoError, error: _err, ...shotPlan } =
        body
      setPlan(shotPlan)
      setProductPhotoUrl(typeof photoUrl === 'string' ? photoUrl : null)
      setProductPhotoError(typeof photoError === 'string' ? photoError : null)
    } catch {
      setError('This page could not be opened.')
      startManual()
    } finally {
      setBusy(null)
    }
  }

  async function uploadPhoto(file: File) {
    setBusy('Uploading the photo')
    setError(null)
    const uploaded = await uploadImageReference(file)
    setBusy(null)
    if (!uploaded.ok) {
      setError(uploaded.message)
      return
    }
    setProductPhotoUrl(uploaded.url)
    setProductPhotoError(null)
  }

  async function openCanvas() {
    if (!plan) return
    if (!productPhotoUrl) {
      setError(productPhotoError || 'Save a product photo from the page before opening the canvas.')
      return
    }
    setBusy('Opening Power Studio')
    setError(null)
    try {
      const graphState = createProjectFromProductHeroSnapshot({
        promptText: plan.prompt,
        durationSec: plan.durationSeconds,
        ratio: plan.ratio,
        productPreviewUrl: productPhotoUrl,
      })
      const response = await fetch('/api/power-studio/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: PRODUCT_HERO_TEMPLATE_ID,
          name: plan.productName?.trim()
            ? `Hero — ${plan.productName.trim().slice(0, 80)}`
            : 'Product Hero',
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

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent kind="form" className="theme-a47 max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Product hero from a product link</DialogTitle>
          <DialogDescription>
            Reading the page is free. We draft one pack-shot plan (surface, light, one camera move).
            Then you open the canvas and Run Seedance — product only, no talking person.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 text-sm">
          <form
            className="flex gap-2"
            onSubmit={event => {
              event.preventDefault()
              void readPage()
            }}
          >
            <input
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
              placeholder="https://"
              value={pageUrl}
              onChange={event => setPageUrl(event.target.value)}
              aria-label="Product URL"
              inputMode="url"
              disabled={Boolean(busy)}
            />
            <PlainButton
              type="submit"
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground hover:bg-muted disabled:opacity-50"
              disabled={Boolean(busy) || !pageUrl.trim()}
            >
              Read the page
            </PlainButton>
          </form>
          {!plan ? (
            <PlainButton
              type="button"
              className="w-fit text-xs font-medium text-primary disabled:opacity-50"
              disabled={Boolean(busy)}
              onClick={startManual}
            >
              Upload a photo instead
            </PlainButton>
          ) : null}

          {busy ? <p className="text-muted-foreground">{busy}…</p> : null}
          {error ? (
            <p className="text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          {plan ? (
            <div className="grid gap-3 rounded-md border border-border p-3" aria-label="Shot plan">
              {manual ? (
                <p className="text-xs text-muted-foreground">
                  Upload a product photo and use this template. Nothing runs until you open the canvas
                  and press Run.
                </p>
              ) : null}
              {manual ? (
                <label className="block text-xs text-muted-foreground">
                  Product name
                  <input
                    aria-label="Product name"
                    value={plan.productName}
                    disabled={Boolean(busy)}
                    onChange={event => edit({ productName: event.target.value })}
                    className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                  />
                </label>
              ) : (
                <p className="font-medium">{plan.productName}</p>
              )}
              <label className="block text-xs text-muted-foreground">
                Surface
                <input
                  aria-label="Surface"
                  value={plan.surface}
                  disabled={Boolean(busy)}
                  onChange={event => edit({ surface: event.target.value })}
                  className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                />
              </label>
              <label className="block text-xs text-muted-foreground">
                Light
                <input
                  aria-label="Light"
                  value={plan.light}
                  disabled={Boolean(busy)}
                  onChange={event => edit({ light: event.target.value })}
                  className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                />
              </label>
              <div>
                <p className="text-xs text-muted-foreground">Camera move</p>
                <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Camera move">
                  {PRODUCT_HERO_MOVES.map(move => (
                    <PlainButton
                      key={move}
                      type="button"
                      aria-pressed={plan.cameraMove === move}
                      disabled={Boolean(busy)}
                      onClick={() => edit({ cameraMove: move })}
                      className={cn(
                        'rounded-md px-2 py-1 text-xs font-medium',
                        plan.cameraMove === move
                          ? 'bg-primary/10 text-primary'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {MOVE_LABELS[move]}
                    </PlainButton>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div role="group" aria-label="Shape">
                  {(['9:16', '1:1'] as ProductHeroRatio[]).map(ratio => (
                    <PlainButton
                      key={ratio}
                      type="button"
                      aria-pressed={plan.ratio === ratio}
                      disabled={Boolean(busy)}
                      onClick={() => edit({ ratio })}
                      className={cn(
                        'rounded-md px-2 py-1 text-xs font-medium',
                        plan.ratio === ratio
                          ? 'bg-primary/10 text-primary'
                          : 'text-muted-foreground',
                      )}
                    >
                      {ratio === '9:16' ? 'Vertical' : 'Square'}
                    </PlainButton>
                  ))}
                </div>
                <PlainButton
                  type="button"
                  role="switch"
                  aria-checked={plan.hand}
                  aria-label="Hand"
                  disabled={Boolean(busy)}
                  onClick={() => edit({ hand: !plan.hand })}
                  className={cn(
                    'text-xs font-medium',
                    plan.hand ? 'text-primary' : 'text-muted-foreground',
                  )}
                >
                  {plan.hand ? 'Hand places it' : 'No hand'}
                </PlainButton>
              </div>
              {productPhotoError ? (
                <p role="status" className="text-destructive">
                  {productPhotoError}
                </p>
              ) : null}
              {productPhotoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- signed studio URL
                <img
                  src={productPhotoUrl}
                  alt="Product from the page"
                  className="max-h-40 rounded-md border border-border object-contain"
                />
              ) : (
                <label className="grid gap-1 text-xs text-muted-foreground">
                  Upload a product photo
                  <input
                    aria-label="Upload product photo"
                    type="file"
                    accept={`image/jpeg,image/png,image/webp,image/*,${HEIC_ACCEPT}`}
                    disabled={Boolean(busy)}
                    onChange={event => {
                      const file = event.target.files?.[0]
                      if (file) void uploadPhoto(file)
                    }}
                    className="text-sm text-foreground"
                  />
                </label>
              )}
              <label className="block text-xs text-muted-foreground">
                Prompt
                <textarea
                  aria-label="Product hero prompt"
                  value={plan.prompt}
                  rows={6}
                  disabled={Boolean(busy)}
                  onChange={event =>
                    setPlan(current => (current ? { ...current, prompt: event.target.value } : current))
                  }
                  className="mt-1 w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                />
              </label>
              <PlainButton
                type="button"
                className="justify-self-start rounded-md border border-border bg-foreground px-3 py-1.5 text-background hover:opacity-90 disabled:opacity-50"
                disabled={Boolean(busy) || !productPhotoUrl}
                onClick={() => void openCanvas()}
              >
                Open canvas
              </PlainButton>
              <p className="text-xs text-muted-foreground">
                Nothing has been charged yet. Run Seedance on the board when you are ready.
              </p>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
