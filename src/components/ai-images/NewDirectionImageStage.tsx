'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Tabs } from '@/components/ui/tabs'
import { STARTER_COVER_RATIO, StarterRow, StudioEmptyState } from '@/components/creation/studio-empty-state'
import { TemplateCard } from '@/components/creation/template-card'
import { CreationCard } from '@/components/creation/creation-card'
import { imageDownloadName, useBlobDownload } from '@/components/creation/use-blob-download'
import { TemplateMasonry } from '@/components/creation/template-masonry'
import { TemplatePreviewDialog } from '@/components/creation/template-preview-dialog'
import { StageGrid, StageHeader, StagePanel, type StageTab } from '@/components/creation/stage-header'
import { a47Button } from '@/components/creation/button-types'
import type { CreationResultSort, CreationResultView } from '@/components/creation/CreationResultsToolbar'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { inspirationCatalog, type ImageInspirationItem } from '@/lib/dashboard/inspiration-catalog'

const STARTER_TEMPLATES = inspirationCatalog.filter(
  (item): item is ImageInspirationItem => item.type === 'image',
).slice(0, 3)

const LIBRARY_TEMPLATES = inspirationCatalog.filter(
  (item): item is ImageInspirationItem => item.type === 'image',
).slice(0, 8)

function cardState(image: AiImageGeneration, selectedId: string | null): 'default' | 'selected' | 'generating' | 'failed' {
  if (image.status === 'failed') return 'failed'
  if (image.status === 'pending' || image.status === 'processing') return 'generating'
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
  const count = images.filter((image) => image.status === 'completed' || image.status === 'pending' || image.status === 'processing').length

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
        ) : (
          <StageGrid label="Creations" compact={view === 'grid'} className={view === 'list' ? 'grid-cols-1' : undefined}>
            {creations.map((image) => (
              <CreationCard
                key={image.id}
                id={`image:${image.id}`}
                state={cardState(image, selectedId)}
                title={cardTitle(image)}
                meta={[image.model, image.size].filter(Boolean).join(' · ') || 'Image'}
                src={image.image_url}
                progress={image.status === 'processing' || image.status === 'pending' ? 0.35 : null}
                onOpen={() => onOpen(image)}
                onRetry={() => onRetry(image)}
                download={image.status === 'completed' && image.image_url ? {
                  busy: busyKeys.has(image.id),
                  onDownload: () => void download(image.id, image.image_url!, imageDownloadName(image.id, image.image_url!)),
                } : undefined}
                paused={paused || Boolean(preview)}
                variant={view}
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
    </Tabs>
  )
}
