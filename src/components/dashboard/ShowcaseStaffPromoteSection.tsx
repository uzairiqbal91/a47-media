'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { StaffCompletedGeneration } from '@/lib/dashboard/showcase-manual-promote'
import { suggestShowcaseTitle } from '@/lib/dashboard/showcase-intake'
import { aspectRatioLabel } from '@/lib/media/aspect-ratio-label'
import { promoteToShowcaseAction, queueForShowcaseReviewAction } from '@/app/dashboard/showcase-review/actions'
import { modelDisplayTitle } from '@/components/dashboard/CreatorNewDirectionHome'

export function ShowcaseStaffPromoteSection({
  generations,
  onQueued,
}: {
  generations: StaffCompletedGeneration[]
  onQueued?: () => void
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [activeTab, setActiveTab] = useState<'my-generations' | 'manual-upload'>('my-generations')
  const [promotingId, setPromotingId] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<{ text: string; error?: boolean } | null>(null)

  // Manual upload form state
  const [manualModel, setManualModel] = useState('seedance-2-5')
  const [manualTitle, setManualTitle] = useState('')
  const [manualPrompt, setManualPrompt] = useState('')
  const [manualVideoUrl, setManualVideoUrl] = useState('')
  const [manualVideoFile, setManualVideoFile] = useState<File | null>(null)
  const [manualRefUrl, setManualRefUrl] = useState('')
  const [manualRefFile, setManualRefFile] = useState<File | null>(null)
  const [manualRatio, setManualRatio] = useState('16:9')
  const [manualDuration, setManualDuration] = useState('5')
  const [manualAudio, setManualAudio] = useState(true)

  const handlePromoteGeneration = (gen: StaffCompletedGeneration, customTitle: string) => {
    setPromotingId(gen.id)
    setStatusMessage(null)
    startTransition(async () => {
      try {
        const formData = new FormData()
        formData.set('generationId', gen.id)
        formData.set('modelKey', gen.model)
        formData.set('title', customTitle.trim() || suggestShowcaseTitle(gen.prompt, null, gen.model))
        formData.set('prompt', gen.prompt)
        if (gen.aspectRatio) formData.set('aspectRatio', gen.aspectRatio)
        if (gen.duration) formData.set('duration', String(gen.duration))
        formData.set('generateAudio', gen.generateAudio ? 'true' : 'false')
        if (gen.referenceImageUrl) formData.set('referenceImageUrl', gen.referenceImageUrl)

        const result = await promoteToShowcaseAction(formData)
        if (!result.ok) throw new Error(result.error)
        setStatusMessage({ text: `Published "${customTitle.trim() || 'Showcase Item'}" to showcase successfully!` })
        router.refresh()
      } catch (err) {
        setStatusMessage({
          text: err instanceof Error ? err.message : 'Failed to promote video',
          error: true,
        })
      } finally {
        setPromotingId(null)
      }
    })
  }

  const handleQueueForReview = (gen: StaffCompletedGeneration, customTitle: string) => {
    setPromotingId(gen.id)
    setStatusMessage(null)
    startTransition(async () => {
      try {
        const formData = new FormData()
        formData.set('generationId', gen.id)
        formData.set('title', customTitle.trim() || suggestShowcaseTitle(gen.prompt, null, gen.model))

        const res = await queueForShowcaseReviewAction(formData)
        setStatusMessage({
          text: res.status === 'held'
            ? `Queued "${res.title}" for 1080p showcase review (ready below)!`
            : `Queued "${res.title}" for 1080p generation in Showcase Review!`,
        })
        router.refresh()
        onQueued?.()
      } catch (err) {
        setStatusMessage({
          text: err instanceof Error ? err.message : 'Failed to queue for review',
          error: true,
        })
      } finally {
        setPromotingId(null)
      }
    })
  }

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!manualVideoFile && !manualVideoUrl.trim()) {
      setStatusMessage({ text: 'Please provide either a video file or a video URL', error: true })
      return
    }
    if (!manualPrompt.trim()) {
      setStatusMessage({ text: 'Please enter a prompt describing the video', error: true })
      return
    }

    setPromotingId('manual')
    setStatusMessage(null)
    startTransition(async () => {
      try {
        const formData = new FormData()
        formData.set('modelKey', manualModel)
        formData.set('title', manualTitle.trim() || suggestShowcaseTitle(manualPrompt))
        formData.set('prompt', manualPrompt.trim())
        formData.set('aspectRatio', manualRatio)
        formData.set('duration', manualDuration)
        formData.set('generateAudio', manualAudio ? 'true' : 'false')

        if (manualVideoFile) {
          formData.set('videoFile', manualVideoFile)
        } else if (manualVideoUrl.trim()) {
          formData.set('videoUrl', manualVideoUrl.trim())
        }

        if (manualRefFile) {
          formData.set('referenceImageFile', manualRefFile)
        } else if (manualRefUrl.trim()) {
          formData.set('referenceImageUrl', manualRefUrl.trim())
        }

        const result = await promoteToShowcaseAction(formData)
        if (!result.ok) throw new Error(result.error)
        setStatusMessage({ text: 'Manual video burned with A47 logo and published to showcase!' })
        // Clear manual inputs
        setManualTitle('')
        setManualPrompt('')
        setManualVideoUrl('')
        setManualVideoFile(null)
        setManualRefUrl('')
        setManualRefFile(null)
        router.refresh()
      } catch (err) {
        setStatusMessage({
          text: err instanceof Error ? err.message : 'Failed to publish video',
          error: true,
        })
      } finally {
        setPromotingId(null)
      }
    })
  }

  return (
    <section className="mb-10 rounded-2xl border border-border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Staff Showcase Pipeline</h2>
          <p className="text-sm text-muted-foreground">
            Promote your finished creations or upload videos directly. The A47 Media logo is automatically applied in the top-right corner.
          </p>
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          className={`mt-4 rounded-xl px-4 py-3 text-sm font-medium ${
            statusMessage.error
              ? 'border border-destructive/30 bg-destructive/10 text-destructive'
              : 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as any)} className="mt-6">
        <TabsList className="grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="my-generations">From Your Generations ({generations.length})</TabsTrigger>
          <TabsTrigger value="manual-upload">Manual Video Upload</TabsTrigger>
        </TabsList>

        <TabsContent value="my-generations" className="mt-6">
          {generations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              No completed generations found for your account. You can create one in Video Studio or use the Manual Video Upload tab.
            </div>
          ) : (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {generations.map((gen) => {
                const suggestedTitle = suggestShowcaseTitle(gen.prompt, null, gen.model)
                return (
                  <GenerationCard
                    key={gen.id}
                    gen={gen}
                    defaultTitle={suggestedTitle}
                    isPromoting={promotingId === gen.id}
                    disabled={isPending}
                    onPromote={(title) => handlePromoteGeneration(gen, title)}
                    onQueueForReview={(title) => handleQueueForReview(gen, title)}
                  />
                )
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="manual-upload" className="mt-6">
          <form onSubmit={handleManualSubmit} className="max-w-2xl space-y-4 rounded-xl border border-border bg-background p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Model Lockup</label>
                <select
                  value={manualModel}
                  onChange={(e) => setManualModel(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="seedance-2-5">Seedance 2.5 (Uses Seedance 2.5 lockup)</option>
                  <option value="genjutsu-motion-transfer">Genjutsu (Uses standard A47 logo)</option>
                  <option value="seedance-2-0">Seedance 2.0 (Uses standard A47 logo)</option>
                  <option value="kling-3-0">Kling 3.0 (Uses standard A47 logo)</option>
                  <option value="gemini-omni-flash">Gemini Omni Flash (Uses standard A47 logo)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Title</label>
                <Input
                  placeholder="e.g. Neon Cyberpunk Alley"
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                  className="mt-1"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Prompt Used</label>
              <Textarea
                placeholder="The scene description and camera directions…"
                value={manualPrompt}
                onChange={(e) => setManualPrompt(e.target.value)}
                rows={3}
                className="mt-1"
                required
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Upload Video File</label>
                <input
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm"
                  onChange={(e) => setManualVideoFile(e.target.files?.[0] ?? null)}
                  className="mt-1 block w-full text-xs text-muted-foreground file:mr-2 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-semibold"
                />
              </div>

              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Or Paste Video URL</label>
                <Input
                  type="url"
                  placeholder="https://..."
                  value={manualVideoUrl}
                  onChange={(e) => setManualVideoUrl(e.target.value)}
                  className="mt-1"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Reference Image File (Asset Used)</label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => setManualRefFile(e.target.files?.[0] ?? null)}
                  className="mt-1 block w-full text-xs text-muted-foreground file:mr-2 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-semibold"
                />
              </div>

              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Or Reference Image URL</label>
                <Input
                  type="url"
                  placeholder="https://..."
                  value={manualRefUrl}
                  onChange={(e) => setManualRefUrl(e.target.value)}
                  className="mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Aspect Ratio</label>
                <select
                  value={manualRatio}
                  onChange={(e) => setManualRatio(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-border bg-card px-2 py-1.5 text-xs focus:outline-none"
                >
                  <option value="16:9">16:9 (Landscape)</option>
                  <option value="9:16">9:16 (Vertical)</option>
                  <option value="1:1">1:1 (Square)</option>
                  <option value="4:3">4:3</option>
                  <option value="3:4">3:4</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Duration (s)</label>
                <Input
                  type="number"
                  min="3"
                  max="30"
                  value={manualDuration}
                  onChange={(e) => setManualDuration(e.target.value)}
                  className="mt-1 text-xs"
                />
              </div>

              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Audio</label>
                <select
                  value={manualAudio ? 'true' : 'false'}
                  onChange={(e) => setManualAudio(e.target.value === 'true')}
                  className="mt-1 w-full rounded-lg border border-border bg-card px-2 py-1.5 text-xs focus:outline-none"
                >
                  <option value="true">Audio On</option>
                  <option value="false">Audio Off</option>
                </select>
              </div>
            </div>

            <div className="pt-2">
              <Button type="submit" disabled={isPending} className="w-full sm:w-auto">
                {promotingId === 'manual' ? 'Burning Logo & Publishing…' : 'Burn Logo & Publish to Showcase'}
              </Button>
            </div>
          </form>
        </TabsContent>
      </Tabs>
    </section>
  )
}

function GenerationCard({
  gen,
  defaultTitle,
  isPromoting,
  disabled,
  onPromote,
  onQueueForReview,
}: {
  gen: StaffCompletedGeneration
  defaultTitle: string
  isPromoting: boolean
  disabled: boolean
  onPromote: (title: string) => void
  onQueueForReview: (title: string) => void
}) {
  const [title, setTitle] = useState(defaultTitle)
  const [shownRatio, setShownRatio] = useState<string | null>(null)
  const is1080p = gen.resolution?.toLowerCase() === '1080p'
  // ENG-1350: label the shape the video really has; "adaptive" or a missing setting says nothing useful.
  const savedRatio = gen.aspectRatio && gen.aspectRatio !== 'adaptive' ? gen.aspectRatio : null
  const ratioLabel = shownRatio ?? savedRatio

  return (
    <div className="flex flex-col justify-between overflow-hidden rounded-xl border border-border bg-background shadow-xs transition hover:border-foreground/20">
      <div className="p-4 space-y-3">
        {gen.videoUrl ? (
          // ENG-1350: show the whole video in its own shape (no 16:9 crop), capped so tall videos don't stretch the row.
          <div className="flex items-center justify-center overflow-hidden rounded-lg bg-black">
            <video
              src={gen.videoUrl}
              controls
              playsInline
              preload="metadata"
              onLoadedMetadata={(event) =>
                setShownRatio(aspectRatioLabel(event.currentTarget.videoWidth, event.currentTarget.videoHeight))
              }
              className="block max-h-80 w-auto max-w-full object-contain"
            />
          </div>
        ) : (
          <div className="flex h-40 items-center justify-center rounded-lg bg-muted text-xs text-muted-foreground">
            No video playback
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="text-xs font-medium">
            {modelDisplayTitle(gen.model)}
          </Badge>
          <Badge variant={is1080p ? 'default' : 'outline'} className="text-[10px] font-mono">
            {gen.resolution || '720p'}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {[`${gen.duration}s`, ratioLabel, gen.generateAudio ? 'sound on' : 'sound off'].filter(Boolean).join(' · ')}
          </span>
        </div>

        {gen.referenceImageUrl && (
          <div className="flex items-center gap-2 rounded-lg bg-muted/60 p-2 text-xs">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={gen.referenceImageUrl}
              alt="Asset reference"
              className="h-10 w-10 shrink-0 rounded-md object-cover bg-black"
            />
            <span className="truncate text-muted-foreground">Character asset attached</span>
          </div>
        )}

        <div>
          <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Showcase Title</label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title on Showcase"
            className="mt-0.5 text-xs font-medium"
          />
        </div>

        <div>
          <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Prompt</label>
          <p className="line-clamp-3 text-xs text-muted-foreground" title={gen.prompt}>
            {gen.prompt}
          </p>
        </div>
      </div>

      <div className="space-y-1.5 border-t border-border bg-muted/30 p-3">
        <Button
          type="button"
          size="sm"
          disabled={disabled}
          onClick={() => onQueueForReview(title)}
          className="w-full text-xs font-medium"
        >
          {isPromoting
            ? 'Queueing…'
            : is1080p
              ? 'Send to Review (1080p Ready)'
              : 'Send to Review (Generate 1080p)'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => onPromote(title)}
          className="w-full text-[11px] text-muted-foreground hover:text-foreground"
        >
          Direct Burn & Publish
        </Button>
      </div>
    </div>
  )
}
