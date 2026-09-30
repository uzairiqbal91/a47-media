'use client'

import { useState } from 'react'
import {
  FRONT_FULL_BODY_CROP,
  promptFromDraft,
  buildCharacterSheetPrompt,
  ugcVideoRequest,
  type UgcAdBrief,
} from '@/lib/ai/ugc-ad-brief'
import type { UgcAdSlice } from '@/lib/ai/ugc-ad-prompt'

type VideoRow = { id?: string; status?: string; video_url?: string | null; error_message?: string | null }

const VOICE_POLL_ATTEMPTS = 90
const VOICE_POLL_MS = 2_000
const VOICE_CHECK = 'This voice needs a check before another one is made.'
const VIDEO_IN_FLIGHT = new Set(['pending', 'processing', 'downloading'])

async function readError(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: string } | null
  return body?.error || fallback
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Could not open the character sheet'))
    image.src = url
  })
}

async function cropFrontFullBody(image: HTMLImageElement): Promise<Blob> {
  const crop = FRONT_FULL_BODY_CROP
  const sx = Math.round(image.naturalWidth * crop.x)
  const sy = Math.round(image.naturalHeight * crop.y)
  const sw = Math.round(image.naturalWidth * crop.width)
  const sh = Math.round(image.naturalHeight * crop.height)
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not crop the character sheet')
  context.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Could not crop the character sheet')
  return blob
}

async function pollJson<T>(url: string, ready: (body: T) => boolean, failed: (body: T) => string | null): Promise<T> {
  for (let attempt = 0; attempt < VOICE_POLL_ATTEMPTS; attempt += 1) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(await readError(response, 'That step failed.'))
    const body = await response.json() as T
    const failure = failed(body)
    if (failure) throw new Error(failure)
    if (ready(body)) return body
    if (attempt < VOICE_POLL_ATTEMPTS - 1) {
      await new Promise(resolve => setTimeout(resolve, VOICE_POLL_MS))
    }
  }
  throw new Error('That step is still running. Refresh and check your videos before trying again.')
}

/**
 * Product-link UGC ad. Each paid step waits for a yes.
 * A refresh clears the form. That is acceptable for this flow.
 */
export function UgcAdPanel({
  soundSceneEnabled = false,
  videos = [],
  onVideoStarted,
}: {
  soundSceneEnabled?: boolean
  videos?: VideoRow[]
  onVideoStarted?: (video: { id: string; prompt: string }) => void
}) {
  const [pageUrl, setPageUrl] = useState('')
  const [brief, setBrief] = useState<UgcAdBrief | null>(null)
  const [productPhotoUrl, setProductPhotoUrl] = useState<string | null>(null)
  const [productPhotoError, setProductPhotoError] = useState<string | null>(null)
  const [boardUrl, setBoardUrl] = useState<string | null>(null)
  const [characterUrl, setCharacterUrl] = useState<string | null>(null)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [sound, setSound] = useState(false)
  const [voiceGenerationId, setVoiceGenerationId] = useState<string | null>(null)
  const [voiceNeedsCheck, setVoiceNeedsCheck] = useState(false)
  const [pendingVideoId, setPendingVideoId] = useState<string | null>(null)
  const [promoting, setPromoting] = useState(false)
  const [confirm720, setConfirm720] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const voiceOn = soundSceneEnabled && sound
  const trackedVideo = videos.find(item => item.id === pendingVideoId) ?? null
  const videoInFlight = pendingVideoId !== null && (
    !trackedVideo || VIDEO_IN_FLIGHT.has(trackedVideo.status ?? 'pending')
  )
  const videoError = trackedVideo?.status === 'failed'
    ? (trackedVideo.error_message || 'The video failed. The character and voice were not refunded.')
    : null

  function updateLine(index: number, line: string) {
    setBrief(current => {
      if (!current) return current
      const slices = current.slices.map((slice, sliceIndex) => sliceIndex === index ? { ...slice, line } : slice)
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
    setBoardUrl(null)
    setCharacterUrl(null)
    setAudioUrl(null)
    setVoiceGenerationId(null)
    setVoiceNeedsCheck(false)
    setPendingVideoId(null)
    setPromoting(false)
    try {
      const response = await fetch('/api/ai-videos/ugc-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: pageUrl.trim() }),
      })
      if (!response.ok) throw new Error(await readError(response, 'That page could not be read.'))
      const body = await response.json() as { brief: UgcAdBrief; productPhotoUrl: string | null; productPhotoError: string | null }
      setBrief(body.brief)
      setProductPhotoUrl(body.productPhotoUrl)
      setProductPhotoError(body.productPhotoError)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That page could not be read.')
    } finally {
      setBusy(null)
    }
  }

  async function drawCharacter() {
    if (!brief) return
    setBusy('Drawing the character')
    setError(null)
    try {
      const response = await fetch('/api/ai-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: brief.characterPrompt,
          model: 'gpt-image-2.5-sunburst',
          quality: 'medium',
          gpt_size: '16:9',
          count: 1,
        }),
      })
      if (!response.ok) throw new Error(await readError(response, 'The character sheet failed.'))
      const body = await response.json() as { images?: Array<{ status?: string; image_url?: string; error_message?: string }> }
      const image = body.images?.find(item => item.status === 'completed' && item.image_url)
      if (!image?.image_url) throw new Error(body.images?.[0]?.error_message || 'The character sheet failed.')
      setBoardUrl(image.image_url)
      const cropped = await cropFrontFullBody(await loadImage(image.image_url))
      const form = new FormData()
      form.append('file', new File([cropped], 'character.png', { type: 'image/png' }))
      const uploaded = await fetch('/api/ai-videos/upload-frame', { method: 'POST', body: form })
      if (!uploaded.ok) throw new Error(await readError(uploaded, 'The character still could not be saved. The video was not started.'))
      const saved = await uploaded.json() as { url?: string }
      if (!saved.url) throw new Error('The character still could not be saved. The video was not started.')
      setCharacterUrl(saved.url)
    } catch (caught) {
      setCharacterUrl(null)
      setError(caught instanceof Error ? caught.message : 'The character sheet failed.')
    } finally {
      setBusy(null)
    }
  }

  async function makeVoice() {
    if (!brief || !soundSceneEnabled || voiceNeedsCheck) return
    setBusy('Making the voice')
    setError(null)
    const generationId = voiceGenerationId ?? crypto.randomUUID()
    setVoiceGenerationId(generationId)
    try {
      const spoken = brief.slices.map(slice => slice.line).join(' ')
      const duration = Math.min(15, Math.max(5, brief.durationSec))
      const response = await fetch('/api/audio-scenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generationId,
          sourceMode: 'text',
          promptParts: [{ type: 'text', text: spoken }],
          references: [],
          imageAssetId: null,
          requestedDurationSeconds: duration,
          config: { speechRate: 0, loudness: 0, pitch: 0, format: 'mp3', sampleRate: 44100 },
        }),
      })
      if (!response.ok) throw new Error(await readError(response, 'The voice failed.'))
      const created = await response.json() as { generation?: { id?: string } }
      const id = created.generation?.id
      if (!id) throw new Error('The voice failed.')
      const done = await pollJson<{ generation: { status: string; outputUrl: string | null; errorMessage: string | null } }>(
        `/api/audio-scenes/${id}`,
        body => body.generation.status === 'completed' && Boolean(body.generation.outputUrl),
        body => {
          if (body.generation.status === 'indeterminate') return VOICE_CHECK
          return body.generation.status === 'failed' ? (body.generation.errorMessage || 'The voice failed.') : null
        },
      )
      const file = await fetch(done.generation.outputUrl!)
      if (!file.ok) throw new Error('The voice file could not be saved.')
      const form = new FormData()
      form.append('file', new File([await file.blob()], 'voice.mp3', { type: 'audio/mpeg' }))
      const uploaded = await fetch('/api/ai-videos/upload-audio', { method: 'POST', body: form })
      if (!uploaded.ok) throw new Error(await readError(uploaded, 'The voice file could not be saved.'))
      const saved = await uploaded.json() as { url?: string }
      if (!saved.url) throw new Error('The voice file could not be saved.')
      setAudioUrl(saved.url)
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'The voice failed.'
      if (message === VOICE_CHECK) setVoiceNeedsCheck(true)
      setError(message)
    } finally {
      setBusy(null)
    }
  }

  async function startVideo(draft: boolean) {
    if (!brief || !characterUrl || !productPhotoUrl) return
    setBusy(draft ? 'Starting the 480p draft' : 'Starting a new 720p video')
    setError(null)
    setConfirm720(false)
    try {
      const response = await fetch('/api/ai-videos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ugcVideoRequest({
          prompt: brief.prompt,
          durationSec: brief.durationSec,
          characterUrl,
          productUrl: productPhotoUrl,
          ...(voiceOn && audioUrl ? { audioUrl } : {}),
          draft,
        })),
      })
      if (!response.ok) throw new Error(await readError(response, 'The video could not be started.'))
      const created = await response.json() as { ids?: string[]; id?: string }
      const id = created.ids?.[0] || created.id
      if (!id) throw new Error('The video could not be started.')
      setPendingVideoId(id)
      setPromoting(false)
      onVideoStarted?.({ id, prompt: brief.prompt })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The video could not be started.')
    } finally {
      setBusy(null)
    }
  }

  async function keep1080() {
    if (!pendingVideoId) return
    setBusy('Keeping this take at 1080p')
    setError(null)
    try {
      const response = await fetch(`/api/ai-videos/${pendingVideoId}/promote`, { method: 'POST' })
      if (!response.ok) throw new Error(await readError(response, 'This take could not be made 1080p.'))
      await response.json()
      setPromoting(true)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'This take could not be made 1080p.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <section id="ugc-ad" className="mb-4 scroll-mt-24 rounded-md border border-dashed border-neutral-300 px-3 py-3 text-sm dark:border-neutral-700">
      <h2 className="font-medium">UGC ad from a product link</h2>
      <p className="mt-1 text-neutral-600 dark:text-neutral-400">
        Reading the page is free. The character, the voice, and the video each wait for a yes.
      </p>
      <div className="mt-2 flex gap-2">
        <input
          className="min-w-0 flex-1 rounded border px-2 py-1"
          placeholder="Product page link"
          value={pageUrl}
          onChange={event => setPageUrl(event.target.value)}
          aria-label="Product page link"
        />
        <button type="button" className="rounded border px-2 py-1" disabled={Boolean(busy) || !pageUrl.trim()} onClick={readPage}>
          Read the page
        </button>
      </div>
      {busy && <p className="mt-2">{busy}…</p>}
      {(error || videoError) && <p className="mt-2 text-red-700 dark:text-red-400" role="alert">{error || videoError}</p>}
      {brief && (
        <div className="mt-3 grid gap-2">
          <p><span className="font-medium">Why someone needs it. </span>{brief.reason}</p>
          {brief.slices.map((slice: UgcAdSlice, index) => (
            <input
              key={`${slice.startSec}-${slice.endSec}`}
              className="rounded border px-2 py-1"
              aria-label={`Line ${index + 1}`}
              value={slice.line}
              onChange={event => updateLine(index, event.target.value)}
            />
          ))}
          <p className="text-neutral-600 dark:text-neutral-400">
            {brief.character.age}, {brief.character.skin}, {brief.character.hair}, {brief.character.outfit}. {brief.character.note}
          </p>
          {productPhotoError && <p role="status">{productPhotoError}</p>}
          <button type="button" className="justify-self-start rounded border px-2 py-1" disabled={Boolean(busy) || !productPhotoUrl || brief.slices.some(slice => !slice.line.trim())} onClick={drawCharacter}>
            Draw the character
          </button>
          {boardUrl && <img src={boardUrl} alt="Character sheet" className="max-h-48 rounded border" />}
          {characterUrl && <p>The clean front view is saved for the video. The product photo stays a separate picture.</p>}
        </div>
      )}
      {characterUrl && productPhotoUrl && (
        <div className="mt-3 grid gap-2">
          {soundSceneEnabled && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={sound} onChange={event => setSound(event.target.checked)} />
              Add a voice for this line
            </label>
          )}
          {voiceOn && !audioUrl && (
            <button type="button" className="justify-self-start rounded border px-2 py-1" disabled={Boolean(busy) || voiceNeedsCheck} onClick={makeVoice}>
              Make the voice
            </button>
          )}
          {voiceOn && audioUrl && <p>Voice saved. The video will use that file and will not invent a second voice.</p>}
          <button
            type="button"
            className="justify-self-start rounded border px-2 py-1"
            disabled={Boolean(busy) || videoInFlight || (voiceOn && !audioUrl)}
            onClick={() => startVideo(true)}
          >
            Make the 480p draft
          </button>
        </div>
      )}
      {trackedVideo?.status === 'completed' && trackedVideo.video_url && !promoting && (
        <div className="mt-3 grid gap-2">
          <video src={trackedVideo.video_url} controls className="max-h-64 rounded border" />
          <button type="button" className="justify-self-start rounded border px-2 py-1" disabled={Boolean(busy) || videoInFlight} onClick={keep1080}>
            Keep this exact take at 1080p
          </button>
          {!confirm720 ? (
            <button type="button" className="justify-self-start rounded border px-2 py-1" disabled={Boolean(busy) || videoInFlight} onClick={() => setConfirm720(true)}>
              Make a new 720p version
            </button>
          ) : (
            <div className="grid gap-2">
              <p>A new 720p version can change the motion. It is not the same take.</p>
              <button type="button" className="justify-self-start rounded border px-2 py-1" disabled={Boolean(busy) || videoInFlight} onClick={() => startVideo(false)}>
                Start the new 720p video
              </button>
            </div>
          )}
        </div>
      )}
      {promoting && <p className="mt-2">The 1080p version is started. It keeps this take.</p>}
    </section>
  )
}
