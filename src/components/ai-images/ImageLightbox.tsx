'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Layers3, Loader2, Pencil, RefreshCw, SquarePlay } from 'lucide-react'
import { toast } from 'sonner'
import {
  SeedreamTargetedEditDialog,
  type SeedreamTargetedEditJob,
  type SeedreamTargetedEditRequest,
} from '@/components/image-edit/SeedreamTargetedEditDialog'
import { LibraryImagePreview } from '@/components/media-library/LibraryImagePreview'
import { Button } from '@/components/ui/button'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { normalizeImage } from '@/lib/media-library/normalize'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { LayerDecompositionPanel } from './LayerDecompositionPanel'
import { PreviewDialog } from '@/components/creation/preview-dialog'

interface Props {
  images: AiImageGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => Promise<void>
  onCreateVariation: (image: AiImageGeneration) => void
  onRegenerate: (image: AiImageGeneration) => void
  onAnimate: (image: AiImageGeneration) => void
  onUpdate: (image: AiImageGeneration, update: { title?: string; isFavorite?: boolean }) => Promise<void>
  onEditReady: (sourceImageId: string) => Promise<void>
  /** New Direction preview. Default keeps LibraryImagePreview. */
  appearance?: 'live' | 'new-direction'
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

function editStatusCopy(edit: SavedImageEdit) {
  if (edit.status === 'ready') {
    return {
      tone: 'success' as const,
      title: 'Edited result ready',
      message: 'A new image is saved in your library. The source image remains unchanged.',
    }
  }
  if (edit.status === 'provider_unknown') {
    return {
      tone: 'warning' as const,
      title: 'Provider outcome needs review',
      message: 'BytePlus may have accepted the request. The one-credit reservation remains held and the edit will not retry automatically.',
    }
  }
  if (edit.status === 'failed' || edit.status === 'expired') {
    const policyBlock = /SensitiveContentDetected|PolicyViolation|copyright|content (?:safety|policy)|moderation/i.test(edit.error_message ?? '')
    return {
      tone: 'danger' as const,
      title: policyBlock ? 'BytePlus blocked this edit' : 'Targeted edit failed',
      message: policyBlock
        ? 'The source or result was flagged by BytePlus’s content or copyright policy. The source was not changed and the credit reservation was returned.'
        : 'No edited result was saved. The source was not changed and the credit reservation was returned.',
    }
  }
  return {
    tone: 'working' as const,
    title: edit.status === 'persistence_incomplete' ? 'Saving the edited result…' : 'Creating the edited result…',
    message: 'This continues in the background. You can close the viewer and return later.',
  }
}

export function ImageLightbox({
  images,
  currentIndex,
  onClose,
  onDelete,
  onCreateVariation,
  onRegenerate,
  onAnimate,
  onUpdate,
  onEditReady,
  appearance = 'live',
}: Props) {
  const [index, setIndex] = useState(currentIndex)
  const [showLayers, setShowLayers] = useState(false)
  const [showEditor, setShowEditor] = useState(false)
  const [showExistingEdit, setShowExistingEdit] = useState(false)
  const [savedEdit, setSavedEdit] = useState<SavedImageEdit | null>(null)
  const [libraryRefreshPending, setLibraryRefreshPending] = useState(false)
  const notifiedReadyEdits = useRef(new Set<string>())
  const activeEditId = useRef<string | null>(null)
  const image = images[index]
  const items = useMemo(() => images.map((candidate) => normalizeImage(
    candidate as unknown as Record<string, unknown>,
    {
      display_name: candidate.display_name ?? null,
      is_favorite: candidate.is_favorite === true,
    },
  )), [images])
  const item = items[index]

  useEffect(() => {
    setIndex(currentIndex)
    setShowLayers(false)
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

  if (!image?.image_url || !item) return null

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

  if (appearance === 'new-direction') {
    const title = image.display_name?.trim() || image.prompt?.trim() || 'Untitled image'
    return (
      <>
        <PreviewDialog
          open
          onOpenChange={(open) => { if (!open) onClose() }}
          itemKey={`image:${image.id}`}
          noun="image"
          title={title}
          status={`Image · ${image.status === 'completed' ? 'Completed' : image.status}`}
          src={image.image_url}
          alt={title}
          index={index}
          total={images.length}
          onPrevious={index > 0 ? () => setIndex(index - 1) : undefined}
          onNext={index < images.length - 1 ? () => setIndex(index + 1) : undefined}
          prompt={image.prompt}
          settings={[
            { label: 'Model', value: image.model || '—' },
            { label: 'Size', value: image.size || '—' },
          ]}
          primaryAction={{ label: 'Create variation', icon: Pencil, onSelect: () => onCreateVariation(image) }}
          secondaryActions={[
            { label: 'Regenerate', icon: RefreshCw, onSelect: () => onRegenerate(image) },
            { label: 'Download', icon: Download, onSelect: () => { if (image.image_url) window.open(image.image_url, '_blank', 'noopener') } },
            { label: 'Animate in Video', icon: SquarePlay, onSelect: () => onAnimate(image) },
          ]}
          toolActions={[
            { label: editActionLabel, icon: Pencil, onSelect: () => { setShowExistingEdit(Boolean(savedEdit)); setShowEditor(true) } },
            { label: showLayers ? 'Hide layers' : 'Split into layers', icon: Layers3, onSelect: () => setShowLayers((value) => !value) },
          ]}
          favourite={image.is_favorite === true}
          onFavouriteChange={(next) => { void onUpdate(image, { isFavorite: next }) }}
          details={showLayers ? (
            <LayerDecompositionPanel
              key={image.id}
              startEndpoint={`/api/v1/ai-images/${image.id}/decompositions`}
            />
          ) : null}
          onDelete={() => onDelete(image.id)}
        />
        <SeedreamTargetedEditDialog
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
        />
      </>
    )
  }

  return (
    <>
      <LibraryImagePreview
      open
      item={item}
      items={items}
      onOpenChange={(open) => { if (!open) onClose() }}
      onOpenItem={(nextItem: MediaLibraryItem) => {
        const nextIndex = items.findIndex(candidate => candidate.id === nextItem.id)
        if (nextIndex >= 0) {
          setIndex(nextIndex)
          setShowLayers(false)
          setShowEditor(false)
        }
      }}
      onUpdate={(_item, update) => onUpdate(image, update)}
      onDelete={() => onDelete(image.id)}
      onRegenerate={() => onRegenerate(image)}
      onCreate={(_item, mode) => {
        if (mode === 'video') onAnimate(image)
        else onCreateVariation(image)
      }}
      additionalSecondaryActions={image.status === 'completed' ? [
        {
          label: editActionLabel,
          icon: savedEdit && ACTIVE_EDIT_STATUSES.has(savedEdit.status) ? Loader2 : Pencil,
          onSelect: () => {
            setShowExistingEdit(Boolean(savedEdit))
            setShowEditor(true)
          },
        },
        {
          label: showLayers ? 'Hide layers' : 'Split into layers',
          icon: Layers3,
          onSelect: () => setShowLayers(value => !value),
        },
      ] : []}
      detailsContent={image.status === 'completed' && (savedEdit || showLayers) ? (
        <div className="space-y-3">
          {savedEdit && (() => {
            const copy = editStatusCopy(savedEdit)
            const terminal = savedEdit.status === 'ready' || savedEdit.status === 'failed' || savedEdit.status === 'expired'
            return (
              <div className={`rounded-xl border p-3 text-sm leading-relaxed ${
                copy.tone === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : copy.tone === 'danger'
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : copy.tone === 'warning'
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : 'border-border bg-muted/40 text-foreground'
              }`}>
                <div className="flex items-start gap-2">
                  {copy.tone === 'working' && <Loader2 className="mt-0.5 h-4 w-4 flex-shrink-0 animate-spin" />}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{copy.title}</p>
                    <p className="mt-0.5 opacity-80">{copy.message}</p>
                    <p className="mt-1 truncate opacity-65">“{savedEdit.instruction}”</p>
                    {savedEdit.status === 'ready' && libraryRefreshPending && (
                      <p className="mt-1 opacity-65">The result is ready to view here. The library list is still refreshing.</p>
                    )}
                  </div>
                </div>
                {savedEdit.status === 'ready' && resultImageUrl && (
                  <Button
                    size="sm"
                    className="mt-3"
                    onClick={() => {
                      setShowExistingEdit(true)
                      setShowEditor(true)
                    }}
                  >
                    View edited result
                  </Button>
                )}
                {terminal && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-3 bg-background"
                    onClick={() => {
                      setShowExistingEdit(false)
                      setShowEditor(true)
                    }}
                  >
                    <Pencil className="h-4 w-4" /> Create another edit
                  </Button>
                )}
              </div>
            )
          })()}
          {showLayers && (
            <LayerDecompositionPanel
              key={image.id}
              startEndpoint={`/api/v1/ai-images/${image.id}/decompositions`}
            />
          )}
        </div>
      ) : null}
      />
      <SeedreamTargetedEditDialog
        open={showEditor}
        title="Edit image with Seedream 5.0 Pro"
        sourceUrl={image.image_url}
        sourceAlt={image.display_name ?? image.prompt ?? 'AI image'}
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
      />
    </>
  )
}
