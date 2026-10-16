'use client'

/**
 * A47 New Direction · the Video Studio stage (Figma V01, V02, V04a on `05 · Screens · Video Studio`). ENG-871.
 * Modelled on src/components/ai-images/NewDirectionImageStage.tsx.
 *
 * Creations
 *   empty      Studio intro "Video Studio" (Fish's collage) + 3 Starter templates + "Browse all templates" (V01).
 *   otherwise  Creation cards: the clip's first frame, never playing. Pending jobs = the Generating card (V04a).
 *              Opening one uses today's VideoPreviewDialog (the caller owns it).
 * Template Library (V02)
 *   "Video templates" + one line, a search over title and prompt, then Library template cards.
 *   V02's category chips (All · UGC · Short story · Product showcase) aren't built: the catalog has no
 *   categories yet (Build note). ENG-960 supplies the real Video Studio list (UGC ad, Product hero,
 *   Fashion, Food, Lifestyle, Cinematic) — separate from Home's inspiration videos.
 * A template card opens the Template preview (V03); the caller owns that dialog too.
 */

import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs } from '@/components/ui/tabs'
import { STARTER_COVER_RATIO, StarterRow, StudioEmptyState } from '@/components/creation/studio-empty-state'
import { TemplateCard } from '@/components/creation/template-card'
import { CreationCard, LiveRegion, useAnnouncer } from '@/components/creation/creation-card'
import { useGenerationFinish } from '@/components/creation/generating-tile'
import { estimateGenerationSeconds, videoClipSeconds } from '@/lib/studio/generation-estimate'
import { useBlobDownload, videoDownloadName } from '@/components/creation/use-blob-download'
import { CreationRow, StageList } from '@/components/creation/creation-row'
import { TemplateMasonry } from '@/components/creation/template-masonry'
import { StageGrid, StageHeader, StagePanel, type StageTab } from '@/components/creation/stage-header'
import { a47Button } from '@/components/creation/button-types'
import type { CreationResultSort, CreationResultView } from '@/components/creation/CreationResultsToolbar'
import { videoModelDisplay, type AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { videoStillFromOptions } from '@/lib/ai/video-still'
import type { VideoInspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { VIDEO_STUDIO_TEMPLATES } from '@/lib/dashboard/video-studio-templates'

/** ENG-960: Video Studio owns this list. Home still uses inspirationCatalog videos. */
export const VIDEO_TEMPLATES = VIDEO_STUDIO_TEMPLATES

const IN_PROGRESS = new Set(['pending', 'processing', 'downloading'])
const isGenerating = (video: AiVideoGeneration) => IN_PROGRESS.has(video.status)
const isReady = (video: AiVideoGeneration) => video.status === 'completed'

function cardState(video: AiVideoGeneration, selectedId: string | null): 'default' | 'selected' | 'generating' | 'failed' | 'cancelled' {
  if (video.status === 'failed') return 'failed'
  if (video.status === 'cancelled') return 'cancelled'
  if (IN_PROGRESS.has(video.status)) return 'generating'
  if (video.id === selectedId) return 'selected'
  return 'default'
}

function cardTitle(video: AiVideoGeneration): string {
  return video.display_name?.trim() || video.prompt?.trim() || 'Untitled video'
}

/** "Seedance 2.0 · 5 s · 1080p", or "Cancelled · Credits returned" (the list never shows failed rows). */
export function videoCardMeta(video: AiVideoGeneration): string {
  if (video.status === 'cancelled') return video.credits_refunded ? 'Cancelled · Credits returned' : 'Cancelled'
  const seconds = video.duration_sec ?? (typeof video.options?.duration === 'number' ? video.options.duration : null)
  const resolution = typeof video.options?.resolution === 'string' ? video.options.resolution : null
  return [
    videoModelDisplay(video.model)?.label ?? video.model,
    seconds ? `${Math.round(seconds)} s` : null,
    resolution,
  ].filter(Boolean).join(' · ')
}

export function NewDirectionVideoStage({
  videos,
  count,
  sort,
  view,
  onSortChange,
  onViewChange,
  selectedId,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onOpen,
  onPreviewTemplate,
  onRecreateTemplate,
  paused = false,
}: {
  videos: AiVideoGeneration[]
  /** Creations badge: today's total from the server, as the old toolbar showed. */
  count: number
  sort: CreationResultSort
  view: CreationResultView
  onSortChange: (sort: CreationResultSort) => void
  onViewChange: (view: CreationResultView) => void
  selectedId: string | null
  hasMore: boolean
  isLoadingMore: boolean
  onLoadMore: () => void
  onOpen: (video: AiVideoGeneration) => void
  onPreviewTemplate: (template: VideoInspirationItem) => void
  onRecreateTemplate?: (template: VideoInspirationItem) => void
  paused?: boolean
}) {
  const [tab, setTab] = useState<StageTab>('creations')
  const [query, setQuery] = useState('')
  const { download, busyKeys } = useBlobDownload()
  const creations = videos.filter((video) => video.status !== 'failed')
  const { message, announce } = useAnnouncer()
  const isFinishing = useGenerationFinish(videos, isGenerating, isReady, cardTitle, announce)

  const templates = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return VIDEO_TEMPLATES
    return VIDEO_TEMPLATES.filter((item) => `${item.title} ${item.prompt} ${item.alt}`.toLowerCase().includes(needle))
  }, [query])

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as StageTab)} className="flex min-h-0 flex-1 flex-col">
      <StageHeader
        tab={tab}
        count={count}
        noun="video"
        sort={sort}
        onSortChange={onSortChange}
        view={view}
        onViewChange={onViewChange}
      />
      <StagePanel value="creations">
        {creations.length === 0 ? (
          <StudioEmptyState
            studio="video"
            title="Video Studio"
            subtitle="Start with an idea, or make one your own."
            action={
              <Button type="button" className={a47Button({ type: 'outlinePill' })} onClick={() => setTab('templates')}>
                Browse all templates
              </Button>
            }
          >
            <StarterRow label="Starter templates">
              {VIDEO_TEMPLATES.slice(0, 3).map((item) => (
                <TemplateCard
                  key={item.id}
                  kind="starter"
                  templateId={item.id}
                  title={item.title}
                  detail={item.alt}
                  coverSrc={item.posterSrc}
                  videoSrc={item.previewSrc}
                  aspectRatio={STARTER_COVER_RATIO}
                  paused={paused}
                  onRecreate={onRecreateTemplate ? () => onRecreateTemplate(item) : undefined}
                  onOpen={() => onPreviewTemplate(item)}
                />
              ))}
            </StarterRow>
          </StudioEmptyState>
        ) : (
          <div className="flex w-full min-w-0 flex-col items-center gap-6">
            {view === 'list' ? (
              // ENG-1311: compact rows, no thumbnails or video files loading.
              <StageList label="Creations">
                {creations.map((video) => (
                  <CreationRow
                    key={video.id}
                    id={`video:${video.id}`}
                    kind="video"
                    title={cardTitle(video)}
                    detail={videoCardMeta(video)}
                    createdAt={video.created_at}
                    selected={video.id === selectedId}
                    onOpen={() => onOpen(video)}
                    generating={isGenerating(video) || isFinishing(video.id) ? { startedAt: video.created_at, estimateSeconds: estimateGenerationSeconds({ kind: 'video', model: video.model, clipSeconds: videoClipSeconds(video.options, video.duration_sec) }) } : undefined}
                    finishing={isFinishing(video.id)}
                    download={video.status === 'completed' && video.video_url ? {
                      busy: busyKeys.has(video.id),
                      onDownload: () => void download(video.id, video.video_url!, videoDownloadName(video.id)),
                    } : undefined}
                  />
                ))}
              </StageList>
            ) : (
            <StageGrid label="Creations" compact className="w-full">
              {creations.map((video) => (
                <CreationCard
                  key={video.id}
                  id={`video:${video.id}`}
                  kind="video"
                  state={isFinishing(video.id) ? 'generating' : cardState(video, selectedId)}
                  title={cardTitle(video)}
                  meta={IN_PROGRESS.has(video.status) ? 'Generating…' : videoCardMeta(video)}
                  src={videoStillFromOptions(video.options)}
                  videoSrc={video.video_url}
                  startedAt={video.created_at}
                  estimateSeconds={estimateGenerationSeconds({ kind: 'video', model: video.model, clipSeconds: videoClipSeconds(video.options, video.duration_sec) })}
                  finishing={isFinishing(video.id)}
                  refunded={video.credits_refunded === true}
                  onOpen={() => onOpen(video)}
                  download={video.status === 'completed' && video.video_url ? {
                    busy: busyKeys.has(video.id),
                    onDownload: () => void download(video.id, video.video_url!, videoDownloadName(video.id)),
                  } : undefined}
                  paused={paused}
                />
              ))}
            </StageGrid>
            )}
            {hasMore && (
              <Button type="button" disabled={isLoadingMore} className={a47Button({ type: 'outlinePill' })} onClick={onLoadMore}>
                {isLoadingMore ? 'Loading…' : 'Load more videos'}
              </Button>
            )}
          </div>
        )}
      </StagePanel>
      <StagePanel value="templates">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h2 className="type-heading-md text-stage-foreground">Video templates</h2>
            <p className="type-body-md text-stage-muted">Find a starting point for your next video.</p>
          </div>
          <label className="flex h-11 w-full max-w-md items-center gap-2 rounded-pill border border-stage-input px-4 text-stage-muted focus-within:ring-2 focus-within:ring-stage-accent">
            <Search aria-hidden="true" className="size-[18px] shrink-0" strokeWidth={1.75} />
            <span className="sr-only">Search video templates</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search video templates"
              className="type-body-md min-w-0 flex-1 bg-transparent text-stage-foreground placeholder:text-stage-muted focus:outline-none"
            />
          </label>
          {templates.length === 0 ? (
            <p role="status" className="type-body-md text-stage-muted">No templates match “{query.trim()}”.</p>
          ) : (
            <TemplateMasonry label="Template library" ratios={templates.map(item => item.width / item.height)}>
              {templates.map((item) => (
                <TemplateCard
                  key={item.id}
                  kind="library"
                  templateId={item.id}
                  title={item.title}
                  coverSrc={item.posterSrc}
                  videoSrc={item.previewSrc}
                  aspectRatio={item.width / item.height}
                  paused={paused}
                  onRecreate={onRecreateTemplate ? () => onRecreateTemplate(item) : undefined}
                  onOpen={() => onPreviewTemplate(item)}
                />
              ))}
            </TemplateMasonry>
          )}
        </div>
      </StagePanel>
      <LiveRegion message={message} />
    </Tabs>
  )
}
