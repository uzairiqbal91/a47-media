'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Tabs } from '@/components/ui/tabs'
import { STARTER_COVER_RATIO, StarterRow, StudioEmptyState } from '@/components/creation/studio-empty-state'
import { TemplateCard } from '@/components/creation/template-card'
import { CreationCard, LiveRegion, useAnnouncer } from '@/components/creation/creation-card'
import { useGenerationFinish } from '@/components/creation/generating-tile'
import { estimateGenerationSeconds } from '@/lib/studio/generation-estimate'
import { imageDownloadName, useBlobDownload } from '@/components/creation/use-blob-download'
import { CreationRow, StageList } from '@/components/creation/creation-row'
import { TemplateMasonry } from '@/components/creation/template-masonry'
import { TemplatePreviewDialog } from '@/components/creation/template-preview-dialog'
import { StageGrid, StageHeader, StagePanel, type StageTab } from '@/components/creation/stage-header'
import { a47Button } from '@/components/creation/button-types'
import type { CreationResultSort, CreationResultView } from '@/components/creation/CreationResultsToolbar'
import { imageModelDisplay, type AiImageGeneration } from '@/lib/ai/ai-image-models'
import { inspirationCatalog, type ImageInspirationItem } from '@/lib/dashboard/inspiration-catalog'

const STARTER_TEMPLATES = inspirationCatalog.filter(
  (item): item is ImageInspirationItem => item.type === 'image',
).slice(0, 3)

const LIBRARY_TEMPLATES = inspirationCatalog.filter(
  (item): item is ImageInspirationItem => item.type === 'image',
).slice(0, 8)

const isGenerating = (image: AiImageGeneration) => image.status === 'pending' || image.status === 'processing'
const isReady = (image: AiImageGeneration) => image.status === 'completed'

function cardState(image: AiImageGeneration, selectedId: string | null): 'default' | 'selected' | 'generating' | 'failed' {
  if (image.status === 'failed') return 'failed'
  if (isGenerating(image)) return 'generating'
  if (image.id === selectedId) return 'selected'
  return 'default'
}

function cardTitle(image: AiImageGeneration): string {
  const name = image.display_name?.trim()
  if (name) return name
  const prompt = image.prompt?.trim()
  return prompt || 'Untitled image'
}

export function NewDirectionImageStage({
  images,
  sort,
  view,
  onSortChange,
  onViewChange,
  selectedId,
  onOpen,
  onRetry,
  onUseTemplate,
  paused = false,
}: {
  images: AiImageGeneration[]
  sort: CreationResultSort
  view: CreationResultView
  onSortChange: (sort: CreationResultSort) => void
  onViewChange: (view: CreationResultView) => void
  selectedId: string | null
  onOpen: (image: AiImageGeneration) => void
  onRetry: (image: AiImageGeneration) => void
  onUseTemplate: (prompt: string) => void
  paused?: boolean
}) {
  const [tab, setTab] = useState<StageTab>('creations')
  const { download, busyKeys } = useBlobDownload()
  const [preview, setPreview] = useState<ImageInspirationItem | null>(null)
  const applyTemplate = (item: ImageInspirationItem) => {
    onUseTemplate(item.prompt)
    setPreview(null)
    setTab('creations')
  }
  const creations = images
  const count = images.filter((image) => isReady(image) || isGenerating(image)).length
  const { message, announce } = useAnnouncer()
  const isFinishing = useGenerationFinish(images, isGenerating, isReady, cardTitle, announce)
  // One submit adds its placeholders with one created_at: "1 of 4 · about 20 s".
  const batches = new Map<string, string[]>()
  for (const image of images) if (isGenerating(image)) batches.set(image.created_at, [...(batches.get(image.created_at) ?? []), image.id])
  const batchLead = (image: AiImageGeneration) => {
    const batch = batches.get(image.created_at) ?? []
    return batch.length > 1 ? `${batch.indexOf(image.id) + 1} of ${batch.length}` : undefined
  }

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as StageTab)} className="flex min-h-0 flex-1 flex-col">
      <StageHeader
        tab={tab}
        count={count}
        noun="image"
        sort={sort}
        onSortChange={onSortChange}
        view={view}
        onViewChange={onViewChange}
      />
      <StagePanel value="creations">
        {creations.length === 0 ? (
          <StudioEmptyState
            studio="image"
            title="Image Studio"
            subtitle="Start with an idea, or make one your own."
            action={
              <Button type="button" className={a47Button({ type: 'outlinePill' })} onClick={() => setTab('templates')}>
                Browse all templates
              </Button>
            }
          >
            <StarterRow label="Starter templates">
              {STARTER_TEMPLATES.map((item) => (
                <TemplateCard
                  key={item.id}
                  kind="starter"
                  title={item.title}
                  detail={item.prompt}
                  coverSrc={item.previewSrc}
                  templateId={item.id}
                  aspectRatio={STARTER_COVER_RATIO}
                  paused={paused || Boolean(preview)}
                  onOpen={() => setPreview(item)}
                  onRecreate={() => applyTemplate(item)}
                />
              ))}
            </StarterRow>
          </StudioEmptyState>
        ) : view === 'list' ? (
          // ENG-1311: compact rows, no thumbnails. Failed images stay out of the list, as in Video Studio.
          <StageList label="Creations">
            {creations.filter((image) => image.status !== 'failed').map((image) => (
              <CreationRow
                key={image.id}
                id={`image:${image.id}`}
                kind="image"
                title={cardTitle(image)}
                detail={[imageModelDisplay(image.model)?.label, image.size].filter(Boolean).join(' · ') || 'Image'}
                createdAt={image.created_at}
                selected={image.id === selectedId}
                onOpen={() => onOpen(image)}
                generating={isGenerating(image) || isFinishing(image.id) ? { startedAt: image.created_at, estimateSeconds: estimateGenerationSeconds({ kind: 'image', model: image.model }) } : undefined}
                finishing={isFinishing(image.id)}
                download={image.status === 'completed' && image.image_url ? {
                  busy: busyKeys.has(image.id),
                  onDownload: () => void download(image.id, image.image_url!, imageDownloadName(image.id, image.image_url!)),
                } : undefined}
              />
            ))}
          </StageList>
        ) : (
          <StageGrid label="Creations" compact>
            {creations.map((image) => (
              <CreationCard
                key={image.id}
                id={`image:${image.id}`}
                state={isFinishing(image.id) ? 'generating' : cardState(image, selectedId)}
                title={cardTitle(image)}
                meta={[image.model, image.size].filter(Boolean).join(' · ') || 'Image'}
                src={image.thumbnail_url ?? image.image_url}
                fallbackSrc={image.image_url}
                startedAt={image.created_at}
                estimateSeconds={estimateGenerationSeconds({ kind: 'image', model: image.model })}
                finishing={isFinishing(image.id)}
                lead={batchLead(image)}
                onOpen={() => onOpen(image)}
                onRetry={() => onRetry(image)}
                download={image.status === 'completed' && image.image_url ? {
                  busy: busyKeys.has(image.id),
                  onDownload: () => void download(image.id, image.image_url!, imageDownloadName(image.id, image.image_url!)),
                } : undefined}
                paused={paused || Boolean(preview)}
              />
            ))}
          </StageGrid>
        )}
      </StagePanel>
      <StagePanel value="templates">
        <TemplateMasonry label="Template library" ratios={LIBRARY_TEMPLATES.map(item => item.width / item.height)}>
          {LIBRARY_TEMPLATES.map((item) => (
            <TemplateCard
              key={item.id}
              kind="library"
              title={item.title}
              coverSrc={item.previewSrc}
              templateId={item.id}
              aspectRatio={item.width / item.height}
              paused={paused || Boolean(preview)}
              onOpen={() => setPreview(item)}
              onRecreate={() => applyTemplate(item)}
            />
          ))}
        </TemplateMasonry>
      </StagePanel>
      {preview && (
        <TemplatePreviewDialog
          mediaLabel="Image viewer"
          open
          onOpenChange={open => { if (!open) setPreview(null) }}
          templateId={preview.id}
          eyebrow="Image template"
          title={preview.title}
          meta="Image template"
          prompt={preview.prompt}
          backdropSrc={preview.previewSrc}
          media={(
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.previewSrc} alt={preview.alt} className="max-h-full max-w-full rounded-card object-contain" />
          )}
          onUse={() => applyTemplate(preview)}
        />
      )}
      <LiveRegion message={message} />
    </Tabs>
  )
}
