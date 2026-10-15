'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { Loader2, RefreshCw } from 'lucide-react'
import { retryShowcaseGenerationAction } from '@/app/dashboard/showcase-review/actions'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { calculateShowcaseCreditCost } from '@/lib/dashboard/showcase-intake'

interface Props {
  id: string
  title: string
  prompt: string
  modelKey?: string | null
  referenceImageUrl?: string | null
  sourceVideoUrl?: string | null
  currentResolution?: string | null
  currentDuration?: number | null
  currentAspectRatio?: string | null
  buttonText?: string
  buttonClassName?: string
}

export function ShowcaseRunAgainDialog({
  id,
  title: initialTitle,
  prompt: initialPrompt,
  modelKey = 'genjutsu-motion-transfer',
  referenceImageUrl,
  sourceVideoUrl,
  currentResolution,
  currentDuration,
  currentAspectRatio,
  buttonText = 'Run Again',
  buttonClassName = 'rounded-full bg-muted px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer',
}: Props) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState(initialTitle)
  const [prompt, setPrompt] = useState(initialPrompt)
  const [resolution, setResolution] = useState<'1080p' | '720p'>('1080p')

  const { balance, refresh: refreshCredits } = useCreditBalance()

  const seedanceFinal = !modelKey?.includes('genjutsu')
  const cost1080 = calculateShowcaseCreditCost(modelKey, currentDuration, '1080p')
  const cost720 = calculateShowcaseCreditCost(modelKey, currentDuration, '720p')
  const cost = seedanceFinal || resolution === '1080p' ? cost1080 : cost720
  const hasEnoughCredits = balance !== null ? balance >= cost : true

  const handleRun = () => {
    setError(null)
    startTransition(async () => {
      try {
        const formData = new FormData()
        formData.set('id', id)
        formData.set('title', title)
        formData.set('prompt', prompt)
        formData.set('resolution', resolution)
        await retryShowcaseGenerationAction(formData)
        await refreshCredits()
        setOpen(false)
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to retry generation')
      }
    })
  }

  const modelLabel = modelKey?.includes('genjutsu')
    ? 'Genjutsu Motion Transfer'
    : modelKey?.includes('seedance')
      ? 'Seedance 2.5'
      : modelKey || 'AI Video'

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className={buttonClassName}>
          <span className="flex items-center gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{buttonText}</span>
          </span>
        </button>
      </DialogTrigger>

      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <DialogTitle className="text-base font-semibold">Re-run Showcase Generation</DialogTitle>
            <Badge variant="secondary" className="text-xs font-mono">
              {modelLabel}
            </Badge>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            Review the prompt, target resolution, and attached assets before running the generation again.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Current Settings Banner */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 p-2.5 text-xs text-muted-foreground">
            <span className="font-semibold uppercase tracking-wider text-foreground text-[10px]">Current Post:</span>
            <span className="rounded bg-background px-2 py-0.5 font-medium text-foreground">
              {currentResolution ?? '480p'}
            </span>
            {currentDuration ? (
              <span className="rounded bg-background px-2 py-0.5 font-medium text-foreground">
                {currentDuration}s
              </span>
            ) : null}
            {currentAspectRatio ? (
              <span className="rounded bg-background px-2 py-0.5 font-medium text-foreground">
                {currentAspectRatio}
              </span>
            ) : null}
            <span className="rounded bg-background px-2 py-0.5 font-medium text-foreground">
              {modelLabel}
            </span>
            {balance !== null ? (
              <span className="ml-auto rounded bg-background px-2 py-0.5 font-mono font-medium text-foreground">
                Balance: {balance.toLocaleString()} cr
              </span>
            ) : null}
          </div>

          {error ? (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-2.5 text-xs text-destructive">
              {error}
            </div>
          ) : null}

          {/* Reference Assets Preview */}
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/20 p-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Attached Character Image
              </p>
              {referenceImageUrl ? (
                <div className="relative aspect-square w-full max-w-[140px] overflow-hidden rounded-lg bg-black">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={referenceImageUrl}
                    alt="Character reference"
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 py-0.5 text-[9px] font-medium text-white">
                    Attached
                  </span>
                </div>
              ) : (
                <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-border text-[11px] text-muted-foreground">
                  No reference image
                </div>
              )}
            </div>

            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Driving Source Video
              </p>
              {sourceVideoUrl ? (
                <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
                  <video
                    src={sourceVideoUrl}
                    controls
                    className="h-full w-full object-contain"
                  />
                </div>
              ) : (
                <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-border text-[11px] text-muted-foreground">
                  No source video
                </div>
              )}
            </div>
          </div>

          {/* Title */}
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Showcase Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="e.g. Dancer Motion Transfer"
            />
          </div>

          {/* Resolution Selector & Credit Pricing */}
          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Target Resolution &amp; Pricing
              </label>
              <span className="text-[11px] font-mono text-muted-foreground">
                Cost: <strong className="text-foreground">{cost} credits</strong>
              </span>
            </div>
            <div className={`mt-1.5 grid gap-2 ${seedanceFinal ? 'grid-cols-1' : 'grid-cols-2'}`}>
              <button
                type="button"
                onClick={() => setResolution('1080p')}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg border p-2.5 text-xs font-medium transition-colors cursor-pointer ${
                  seedanceFinal || resolution === '1080p'
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                <span className="font-semibold">1080p HD (Master Render)</span>
                <span className={`text-[11px] font-mono ${seedanceFinal || resolution === '1080p' ? 'text-background/80' : 'text-muted-foreground'}`}>
                  {cost1080} credits
                </span>
              </button>
              {seedanceFinal ? null : (
                <button
                  type="button"
                  onClick={() => setResolution('720p')}
                  className={`flex flex-col items-center justify-center gap-0.5 rounded-lg border p-2.5 text-xs font-medium transition-colors cursor-pointer ${
                    resolution === '720p'
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span className="font-semibold">720p (Fast Draft)</span>
                  <span className={`text-[11px] font-mono ${resolution === '720p' ? 'text-background/80' : 'text-muted-foreground'}`}>
                    {cost720} credits
                  </span>
                </button>
              )}
            </div>
            {seedanceFinal ? (
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Seedance finishes at 1080p. The price is for {currentDuration ?? 5}s, the length this run makes.
              </p>
            ) : null}
            {!hasEnoughCredits && balance !== null ? (
              <p className="mt-1.5 text-[11px] text-destructive">
                Insufficient credits: you have {balance.toLocaleString()} credits, but {cost} credits are required.
              </p>
            ) : null}
          </div>

          {/* Prompt */}
          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Prompt Instruction
              </label>
              <button
                type="button"
                onClick={() =>
                  setPrompt(
                    'Replace the dancer with the woman in the image provided, woman with long brown hair, white top, no sunglasses'
                  )
                }
                className="text-[11px] text-muted-foreground underline hover:text-foreground cursor-pointer"
              >
                Use Recommended Prompt
              </button>
            </div>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-xs font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="Describe what the AI should transfer…"
            />
            <p className="mt-1 text-[11px] text-muted-foreground leading-relaxed">
              💡 <strong>Tip for face/character transfer:</strong> Avoid saying <em>&quot;keep everything the same&quot;</em> as the AI may retain the original dancer&apos;s sunglasses and afro. Explicitly describe the character from the photo.
            </p>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <button
            type="button"
            disabled={isPending}
            onClick={() => setOpen(false)}
            className="rounded-full bg-muted px-4 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isPending || !hasEnoughCredits}
            onClick={handleRun}
            className="flex items-center justify-center gap-1.5 rounded-full bg-foreground px-5 py-2 text-xs font-medium text-background hover:bg-foreground/90 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Starting {seedanceFinal ? '1080p' : resolution} Run…</span>
              </>
            ) : (
              <span>Start {seedanceFinal ? '1080p' : resolution} Run ({cost} credits)</span>
            )}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
