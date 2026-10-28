'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Pencil, RefreshCw, Sparkles, SquarePlay } from 'lucide-react'
import { toast } from 'sonner'
import {
  SeedreamTargetedEditDialog,
  type SeedreamTargetedEditJob,
  type SeedreamTargetedEditRequest,
} from '@/components/image-edit/SeedreamTargetedEditDialog'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { PreviewDialog } from '@/components/creation/preview-dialog'
import { downloadFile } from '@/components/ai-videos/utils'

interface Props {
  images: AiImageGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => Promise<void>
  onCreateVariation: (image: AiImageGeneration) => void
  /** Opens the studio with this image's saved settings (ENG-1309: moved here from the card). */
  onRecreate?: (image: AiImageGeneration) => void
  onRegenerate: (image: AiImageGeneration) => void
  onAnimate: (image: AiImageGeneration) => void
  onUpdate: (image: AiImageGeneration, update: { title?: string; isFavorite?: boolean }) => Promise<void>
  onEditReady: (sourceImageId: string) => Promise<void>
}

type SavedImageEdit = {
  id: string
  status: 'queued' | 'processing' | 'provider_unknown' | 'persisting' | 'ready' | 'persistence_incomplete' | 'failed' | 'expired'
  instruction: string
  selection: SeedreamTargetedEditJob['selection']
  protected_areas: SeedreamTargetedEditJob['protectedAreas']
  result_image_generation_id: string | null
  result_image?: Pick<AiImageGeneration, 'id' | 'image_url'> | null
  error_message: string | null
  created_at: string
  completed_at: string | null
}

const ACTIVE_EDIT_STATUSES = new Set<SavedImageEdit['status']>([
  'queued',
  'processing',
  'persisting',
  'persistence_incomplete',
])

const BLOCKING_EDIT_STATUSES = new Set<SavedImageEdit['status']>([
  ...ACTIVE_EDIT_STATUSES,
  'provider_unknown',
])

export function ImageLightbox({
  images,
  currentIndex,
  onClose,
  onDelete,
  onCreateVariation,
  onRecreate,
  onRegenerate,
  onAnimate,
  onUpdate,
  onEditReady,
}: Props) {
  const [index, setIndex] = useState(currentIndex)
  const [showEditor, setShowEditor] = useState(false)
  const [showExistingEdit, setShowExistingEdit] = useState(false)
  const [savedEdit, setSavedEdit] = useState<SavedImageEdit | null>(null)
  const [libraryRefreshPending, setLibraryRefreshPending] = useState(false)
  const notifiedReadyEdits = useRef(new Set<string>())
  const activeEditId = useRef<string | null>(null)
  const image = images[index]

  useEffect(() => {
    setIndex(currentIndex)
    setShowEditor(false)
    setShowExistingEdit(false)
    setLibraryRefreshPending(false)
  }, [currentIndex])

  const loadSavedEdit = useCallback(async () => {
    if (!image?.id) return
    try {
      const response = await fetch(`/api/v1/ai-images/${image.id}/edits`)
      if (!response.ok) return
      const body = await response.json().catch(() => ({})) as { edit?: SavedImageEdit | null }
      const nextEdit = body.edit ?? null
      setSavedEdit(nextEdit)
      if (nextEdit && ACTIVE_EDIT_STATUSES.has(nextEdit.status)) activeEditId.current = nextEdit.id
      if (
        nextEdit?.status === 'ready'
        && activeEditId.current === nextEdit.id
        && !notifiedReadyEdits.current.has(nextEdit.id)
      ) {
        try {
          await onEditReady(image.id)
          activeEditId.current = null
          notifiedReadyEdits.current.add(nextEdit.id)
          setLibraryRefreshPending(false)
        } catch {
          setLibraryRefreshPending(true)
        }
      }
    } catch {
      // The edit history is supplementary to the library preview. A transient read failure must
      // not close the image, break download/delete, or strand the operator in the viewer.
    }
  }, [image?.id, onEditReady])

  useEffect(() => {
    setSavedEdit(null)
    activeEditId.current = null
    void loadSavedEdit()
  }, [loadSavedEdit])

  useEffect(() => {
    const refreshPending = savedEdit?.status === 'ready'
      && activeEditId.current === savedEdit.id
      && !notifiedReadyEdits.current.has(savedEdit.id)
    if (!savedEdit || (!ACTIVE_EDIT_STATUSES.has(savedEdit.status) && !refreshPending)) return
    const timer = window.setInterval(() => void loadSavedEdit(), 4_000)
    return () => window.clearInterval(timer)
  }, [loadSavedEdit, savedEdit])

  const queueEdit = async (request: SeedreamTargetedEditRequest) => {
    const response = await fetch(`/api/v1/ai-images/${image.id}/edits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
    const body = await response.json().catch(() => ({})) as { error?: string; edit?: SavedImageEdit }
    if (!response.ok) throw new Error(body.error ?? 'The edit could not be queued.')
    if (!body.edit) throw new Error('The server did not return a durable edit record.')
    activeEditId.current = body.edit.id
    setSavedEdit(body.edit)
    setShowExistingEdit(true)
    setLibraryRefreshPending(false)
    toast.success('Seedream edit queued. You can leave this viewer while it runs.')
  }

  if (!image) return null

  const hasFile = Boolean(image.image_url)
  const resultImageUrl = savedEdit?.result_image?.image_url
    ?? (savedEdit?.result_image_generation_id
      ? images.find((candidate) => candidate.id === savedEdit.result_image_generation_id)?.image_url
      : null)
  const editActionLabel = savedEdit?.status === 'provider_unknown'
    ? 'Edit needs review'
    : savedEdit?.status === 'ready'
      ? 'View edited result'
      : savedEdit && BLOCKING_EDIT_STATUSES.has(savedEdit.status)
        ? 'Editing image'
        : 'Edit image'

  const title = image.display_name?.trim() || image.prompt?.trim() || 'Untitled image'
  const statusWord = image.status === 'completed' ? 'Completed' : image.status === 'failed' ? 'Didn’t work' : 'Generating'
  return (
    <>
      <PreviewDialog
        open
        onOpenChange={(open) => { if (!open) onClose() }}
        itemKey={`image:${image.id}`}
        noun="image"
        title={title}
        status={`Image · ${statusWord}`}
        src={image.image_url}
        alt={title}
        mediaFallback={<span className="type-body-sm text-stage-muted">Generating…</span>}
        index={index}
        total={images.length}
        onPrevious={index > 0 ? () => setIndex(index - 1) : undefined}
        onNext={index < images.length - 1 ? () => setIndex(index + 1) : undefined}
        previousLabel="Previous creation"
        nextLabel="Next creation"
        closeLabel="Close image preview"
        prompt={image.prompt}
        settings={[
          { label: 'Model', value: image.model || '—' },
          { label: 'Size', value: image.size || '—' },
        ]}
        primaryAction={hasFile ? { label: 'Create variation', icon: Pencil, onSelect: () => onCreateVariation(image) } : null}
        secondaryActions={hasFile ? [
          { label: 'Regenerate', icon: RefreshCw, onSelect: () => onRegenerate(image) },
          { label: 'Download', icon: Download, onSelect: () => { if (image.image_url) void downloadFile(image.image_url, `ai-image-${image.id.slice(0, 8)}.png`) } },
          { label: 'Animate in Video', icon: SquarePlay, onSelect: () => onAnimate(image) },
          ...(onRecreate && image.status === 'completed' ? [{ label: 'Recreate', icon: Sparkles, onSelect: () => onRecreate(image) }] : []),
        ] : []}
        toolActions={hasFile ? [
          { label: editActionLabel, icon: Pencil, onSelect: () => { setShowExistingEdit(Boolean(savedEdit)); setShowEditor(true) } },
        ] : []}
        favourite={image.is_favorite === true}
        onFavouriteChange={(next) => { void onUpdate(image, { isFavorite: next }) }}
        onDelete={image.status === 'completed' ? () => onDelete(image.id) : undefined}
      />
      {image.image_url && <SeedreamTargetedEditDialog
        open={showEditor}
        title="Edit image with Seedream 5.0 Pro"
        sourceUrl={image.image_url}
        sourceAlt={title}
        job={showExistingEdit && savedEdit ? {
          id: savedEdit.id,
          status: savedEdit.status,
          instruction: savedEdit.instruction,
          selection: savedEdit.selection,
          protectedAreas: savedEdit.protected_areas,
          resultUrl: resultImageUrl,
          errorMessage: savedEdit.error_message,
        } : null}
        onOpenChange={setShowEditor}
        onSubmit={queueEdit}
        onStartNew={() => setShowExistingEdit(false)}
        onUseResult={(() => {
          if (!showExistingEdit || savedEdit?.status !== 'ready' || !savedEdit.result_image_generation_id) return undefined
          const resultIndex = images.findIndex((candidate) => candidate.id === savedEdit.result_image_generation_id)
          if (resultIndex < 0) return undefined
          return () => {
            setIndex(resultIndex)
            setShowEditor(false)
          }
        })()}
        resultActionLabel="Open edited image"
      />}
    </>
  )
}
