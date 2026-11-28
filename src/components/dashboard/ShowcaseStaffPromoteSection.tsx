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
import { ShowcaseUseCaseSelect } from '@/components/dashboard/ShowcaseUseCaseSelect'
import type { ShowcaseUseCase } from '@/lib/dashboard/showcase-use-cases'
import {
  SHOWCASE_UPLOAD_ACCEPT,
  showcaseUploadContentType,
  showcaseUploadProblem,
} from '@/lib/dashboard/showcase-upload'
import { createClient as createBrowserClient } from '@/lib/supabase/client'
import { withUploadType } from '@/lib/storage/typed-file'

/**
 * ENG-1316: send the file straight to storage. A server action's body caps at about 4.5 MB on
 * Vercel, so the file never goes through one. Returns the storage path for the publish action.
 */
async function uploadShowcaseVideo(file: File): Promise<string> {
  const contentType = showcaseUploadContentType(file)
  const problem = showcaseUploadProblem({ contentType, bytes: file.size })
  if (problem) throw new Error(problem)
  const res = await fetch('/api/showcase/uploads', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ contentType, bytes: file.size }),
    signal: AbortSignal.timeout(60_000),
  })
  const slot = (await res.json().catch(() => null)) as { bucket?: string; path?: string; token?: string; error?: string } | null
  if (!res.ok || !slot?.bucket || !slot.path || !slot.token) {
    throw new Error(slot?.error || `The upload couldn’t start (${res.status}). Try again.`)
  }
  const { error } = await createBrowserClient()
    .storage.from(slot.bucket)
    .uploadToSignedUrl(slot.path, slot.token, withUploadType(file, contentType))
  if (error) throw new Error(`The upload stopped: ${error.message}. Try again.`)
  return slot.path
}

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
  const [manualUseCase, setManualUseCase] = useState<ShowcaseUseCase | null>(null)
  const [fileProblem, setFileProblem] = useState<string | null>(null)
  // The file already sent for this pick, so a retry after a failed publish doesn't upload it twice.
  const [uploaded, setUploaded] = useState<{ file: File; path: string } | null>(null)
  const [stage, setStage] = useState<'idle' | 'uploading' | 'publishing'>('idle')

  const handlePromoteGeneration = (gen: StaffCompletedGeneration, customTitle: string, useCase: ShowcaseUseCase | null) => {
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
        if (useCase) formData.set('useCase', useCase)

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

  const handleQueueForReview = (gen: StaffCompletedGeneration, customTitle: string, useCase: ShowcaseUseCase | null) => {
    setPromotingId(gen.id)
    setStatusMessage(null)
    startTransition(async () => {
      try {
        const formData = new FormData()
        formData.set('generationId', gen.id)
        formData.set('title', customTitle.trim() || suggestShowcaseTitle(gen.prompt, null, gen.model))
        if (useCase) formData.set('useCase', useCase)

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
    if (manualVideoFile) {
      const problem = showcaseUploadProblem({ contentType: showcaseUploadContentType(manualVideoFile), bytes: manualVideoFile.size })
      if (problem) {
        setStatusMessage({ text: problem, error: true })
        return
      }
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
        if (manualUseCase) formData.set('useCase', manualUseCase)

        if (manualVideoFile) {
          let path = uploaded?.file === manualVideoFile ? uploaded.path : null
          if (!path) {
            setStage('uploading')
            path = await uploadShowcaseVideo(manualVideoFile)
            setUploaded({ file: manualVideoFile, path })
          }
          formData.set('uploadedVideoPath', path)
        } else if (manualVideoUrl.trim()) {
          formData.set('videoUrl', manualVideoUrl.trim())
        }

        if (manualRefFile) {
          formData.set('referenceImageFile', manualRefFile)
        } else if (manualRefUrl.trim()) {
          formData.set('referenceImageUrl', manualRefUrl.trim())
        }

        setStage('publishing')
        const result = await promoteToShowcaseAction(formData)
        if (!result.ok) {
          // The server refused the upload itself and removed it, so the next try sends the file again.
          if (/upload|MB|MP4/.test(result.error)) setUploaded(null)
          throw new Error(result.error)
        }
        setUploaded(null)
        setStatusMessage({ text: 'Manual video burned with A47 logo and published to showcase!' })
        // Clear manual inputs
        setManualTitle('')
        setManualPrompt('')
        setManualVideoUrl('')
        setManualVideoFile(null)
        setManualRefUrl('')
        setManualRefFile(null)
        setManualUseCase(null)
        router.refresh()
      } catch (err) {
        setStatusMessage({
          text: err instanceof Error ? err.message : 'Failed to publish video',
          error: true,
        })
      } finally {
        setPromotingId(null)
        setStage('idle')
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
              : 'border border-success/30 bg-success/10 text-success'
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
                    onPromote={(title, useCase) => handlePromoteGeneration(gen, title, useCase)}
                    onQueueForReview={(title, useCase) => handleQueueForReview(gen, title, useCase)}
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

            <ShowcaseUseCaseSelect
              id="manual-use-case"
              value={manualUseCase}
              onChange={setManualUseCase}
              className="sm:max-w-[calc(50%-0.5rem)]"
            />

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
                <label htmlFor="manual-video-file" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Upload Video File</label>
                <input
                  id="manual-video-file"
                  type="file"
                  accept={SHOWCASE_UPLOAD_ACCEPT}
                  aria-describedby="manual-video-file-hint"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null
                    setManualVideoFile(file)
                    setUploaded(null)
                    setFileProblem(file ? showcaseUploadProblem({ contentType: showcaseUploadContentType(file), bytes: file.size }) : null)
                  }}
                  className="mt-1 block w-full text-xs text-muted-foreground file:mr-2 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-semibold"
                />
                <p id="manual-video-file-hint" className={`mt-1 text-xs ${fileProblem ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {fileProblem ?? 'MP4 or MOV, up to 50 MB.'}
                </p>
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
              <Button type="submit" disabled={isPending || Boolean(fileProblem)} className="w-full sm:w-auto">
                {stage === 'uploading'
                  ? 'Uploading video…'
                  : promotingId === 'manual' ? 'Burning Logo & Publishing…' : 'Burn Logo & Publish to Showcase'}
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
  onPromote: (title: string, useCase: ShowcaseUseCase | null) => void
  onQueueForReview: (title: string, useCase: ShowcaseUseCase | null) => void
}) {
  const [title, setTitle] = useState(defaultTitle)
  const [useCase, setUseCase] = useState<ShowcaseUseCase | null>(null)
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
          <Badge variant={is1080p ? 'default' : 'outline'} className="type-micro font-mono">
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
          <label className="type-micro uppercase text-muted-foreground">Showcase Title</label>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title on Showcase"
            className="mt-0.5 text-xs font-medium"
          />
        </div>

        <ShowcaseUseCaseSelect
          id={`use-case-gen-${gen.id}`}
          value={useCase}
          onChange={setUseCase}
          labelClassName="type-micro uppercase text-muted-foreground"
        />

        <div>
          <label className="type-micro uppercase text-muted-foreground">Prompt</label>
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
          onClick={() => onQueueForReview(title, useCase)}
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
          onClick={() => onPromote(title, useCase)}
          className="w-full type-micro text-muted-foreground hover:text-foreground"
        >
          Direct Burn & Publish
        </Button>
      </div>
    </div>
  )
}
