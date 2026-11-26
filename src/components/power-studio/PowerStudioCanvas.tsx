'use client'

import { PlainButton } from '@/components/ui/plain-button'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
} from 'react'
import {
  Controls,
  Handle,
  Position,
  ReactFlow,
  ViewportPortal,
  useNodesInitialized,
  useViewport,
  useReactFlow,
  useUpdateNodeInternals,
  useEdges,
  useNodes,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type FinalConnectionState,
  type IsValidConnection,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  AI_IMAGE_MODELS,
  GPT_IMAGE_2_QUALITIES,
  GPT_IMAGE_2_SIZES,
  isGptImageModelId,
  type ImageModelId,
} from '@/lib/ai/ai-image-models'
import { AI_VIDEO_MODELS, type ModelId } from '@/lib/ai/ai-video-models'
import { CLIP_LENGTH_LABEL } from '@/lib/ai/video-length'
import { cn } from '@/lib/utils'
import {
  CATALOG_CATEGORY_LABEL,
  canvasVideoModeChoices,
  catalogByCategory,
  catalogEntriesForAcceptedPorts,
  catalogEntriesThatAcceptPort,
  createDataFromCatalogEntry,
  defaultOptionsForModel,
  findCatalogEntry,
  CYBER_CASTING_CATALOG_ID,
  isCharacterLockData,
  isScaleChartData,
  type CatalogCategory,
  type CatalogEntry,
} from './power-studio-catalog'
import {
  FIRST_FRAME_HANDLE,
  isLongRunning,
  isReferenceHandle,
  isRemoveBgKind,
  isValidPowerConnection,
  NODE_OUTPUT_KIND,
  POWER_NODE_KIND_LABEL,
  prependOutputRun,
  blockHoldsTake,
  takeInUseHas1080p,
  takeInUseIs1080p,
  withFinalTake,
  type PowerFinalTake,
  referenceHandleId,
  REMOVE_BG_MEDIA_HANDLE,
  removeBgKindFor,
  selectOutputRunPatch,
  wiredVideoDurationSec,
  type PowerNodeData,
  type PowerNodeKind,
  type PowerNodeOptionValue,
  type PowerStudioNode,
  type PortKind,
} from './power-studio-graph'
import {
  buildClipboard,
  materializeClipboard,
  type PowerStudioClipboard,
} from './power-studio-clipboard'
import {
  PORT_HEX,
  PORT_TEXT_HEX,
  runRequirementsFor,
  type PortSpec,
} from './power-studio-run-requirements'
import {
  imageRunErrorMessage,
  resolveImageRunRequest,
  resolvePromptForNode,
  imageSubmitKeysFor,
  runImageGenerationUntilSettled,
  uploadImageReference,
  withImageSubmitKeys,
  withoutImageSubmitKeys,
} from './power-studio-run-image'
import { HEIC_ACCEPT, looksLikeHeicFile } from '@/lib/media/heic-shared'
import {
  resolveVideoRunRequest,
  runVideoGeneration,
  pollVideoGenerationIds,
  peekVideoGenerationIds,
  bridgeSeedanceImageReferences,
  copyBoardClipsForReference,
  swapReferenceClipUrls,
  canvasCanEditClip,
  isSeedanceEditRefusal,
  referenceVideoLimitMessage,
  SEEDANCE_EDIT_REFUSAL_TOAST,
  seedanceEditState,
  canvasRatioChip,
  canvasRatioLockedAdaptive,
  canvasSettingChoiceLabel,
  hideCanvasVideoSetting,
  readVideoDurationSecFromFile,
  readVideoDurationSecFromUrl,
  SEEDANCE_25_CANVAS_RESOLUTIONS,
  videoBlockShowsCamera,
  videoRunErrorMessage,
  wiredMediaSources,
} from './power-studio-run-video'
import { estimateRunCredits, estimateSeedance25DraftPreviewCredits } from './power-studio-run-credits'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { requestSignedPreviewUrls } from '@/lib/power-studio/hydrate-previews'
import { CatalogSidebar } from './CatalogSidebar'
import { uploadVideoReferenceFile } from '@/components/ai-videos/VideoReferenceUploader'
import {
  resolvePromptChatTarget,
  formatTargetModelLabel,
  formatTargetDirectionSummary,
} from '@/lib/power-studio/prompt-chat'
import { PowerStudioPromptChat } from './PowerStudioPromptChat'
import { PromptChatSessionProvider } from './power-studio-prompt-chat-session'
import { ImprovePromptButton } from './ImprovePromptButton'
import { RevertPromptButton } from './RevertPromptButton'
import { downloadFile } from '@/components/ai-videos/utils'
import { CameraMoveField } from './CameraMoveField'
import { ScaleChartFields } from './ScaleChartFields'
import { CharacterLockFields } from './CharacterLockFields'
import {
  findScaleChartHint,
  SCALE_CHART_HINT_DISMISSED,
  scaleChartProductOptions,
  wireScaleChart,
} from './power-studio-scale-chart'
import { CHARACTER_LOCK_CATALOG_ID, SCALE_CHART_CATALOG_ID } from '@/lib/studio/scale-chart'
import { CHARACTER_LOCK_QUALITY, CHARACTER_LOCK_SIZE, isCharacterLockAnswered } from '@/lib/studio/character-lock'
import { HISTORY_LIMIT, layoutKey, restoreLayout, type CanvasSnapshot } from './power-studio-history'
import {
  GRID_STEP,
  UNMEASURED_BLOCK,
  findOpenSpot,
  findSpotNear,
  resolveBlockOverlaps,
  settleNewBlocks,
  spotBeside,
} from './power-studio-layout'
import { alignToGuides, type Guide } from './power-studio-guides'
import { applyCameraPhrase, cameraPhrase, stripCameraPhrase } from '@/lib/ai/seedance-prompt-kit'
import { readsAsSeedanceEdit } from '@/lib/power-studio/video-extend'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { formatUsageDollars } from '@/lib/usage/prices'
import { useCostPreview } from '@/components/usage/UsageCostHint'
import { seedanceReferenceVideoHoldSeconds } from '@/lib/ai/ai-video-models'
import { seedanceChargedSeconds } from '@/lib/ai/seedance-draft'
import { isGenjutsuModel } from '@/lib/ai/genjutsu-rules'
import { GENJUTSU_RESTYLE_STYLES } from '@/lib/ai/genjutsu-restyle-styles'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import { GenjutsuStyleGrid } from '@/components/ai-videos/GenjutsuStyleGrid'
import { ProviderMark } from '@/components/shared/ProviderMark'
import { Download, Keyboard, Loader2, Menu, Plus, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { UpscaleBlockControls, UpscaleInspectorFields, upscaleSourceForNode } from './UpscaleBlockControls'
import { ReframeBlockFace, ReframeInspectorFields, reframeModeOf, reframeSourceForNode, reframeSummary } from './ReframeBlockControls'
import {
  RemoveBackgroundBlockControls,
  RemoveBackgroundInspectorFields,
  removeBgSourceForNode,
} from './RemoveBackgroundBlockControls'
import type { UgcAdBrief } from '@/lib/ai/ugc-ad-brief'
import { productSizeFromOptions, withProductSizeOptions, type ProductSize } from '@/lib/studio/product-size'
import {
  UGC_AD_TEMPLATE_ID,
  UGC_SAMPLE_PERSON_URL,
  UGC_SUGGESTED_PROMPT,
} from '@/lib/power-studio/templates/ugc-ad'
import { useMoreUsageLink } from '@/components/usage/use-more-usage-link'

export type { PowerStudioNode }

const patchNodeContext = createContext<(id: string, partial: Partial<PowerNodeData>) => void>(() => {})
const selectNodeContext = createContext<(id: string) => void>(() => {})
const runImageNodeContext = createContext<(id: string) => void>(() => {})
const runVideoNodeContext = createContext<(id: string) => void>(() => {})
const openPortMenuContext = createContext<
  (args: { nodeId: string; handleId: string; clientX: number; clientY: number }) => void
>(() => {})
/** Id of the wire being moved with ⌘/Ctrl + drag (ENG-1488), so its input dot can glow. */
const movingWireContext = createContext<string | null>(null)
const unplugPortContext = createContext<(nodeId: string, handleId: string, type: 'source' | 'target') => void>(
  () => {},
)

/**
 * ENG-1488 — while ⌘ (Mac) / Ctrl (Windows) is held, every wire's input end can be dragged to another input,
 * like Unreal's Ctrl-drag. Raised above the blocks so the drag handle React Flow draws on the wire's end
 * sits over the input dot instead of under it.
 */
const WIRE_MOVE_Z_INDEX = 2000
/** Grab spot radius: a 24 px target, the same as the dot's own hit area. */
const WIRE_GRAB_RADIUS = 12
const MOVING_WIRE_STYLE: CSSProperties = { stroke: 'hsl(var(--primary))', strokeWidth: 3 }

const CANVAS_SHORTCUTS_HINT = [
  '⌘/Ctrl+Z undo · ⇧⌘Z or Ctrl+Y redo',
  '⌘/Ctrl+A select every block',
  '⌘/Ctrl+C copy · ⌘/Ctrl+V paste',
  '⌘/Ctrl+Enter run the selected block',
  'Delete removes the selected blocks',
  'Option/Alt + click a dot unplugs its wires',
  'Hold ⌘/Ctrl and drag an input dot to move its wire',
  'Drag from a dot into space to add a block that fits',
].join('\n')

/** Pixel widths matching NODE_WIDTH, for placing a block before it is measured. */
const NODE_WIDTH_PX: Record<PowerNodeKind, number> = {
  prompt: 256,
  uploadImage: 256,
  uploadVideo: 256,
  imageGen: 288,
  videoGen: 288,
  upscale: 256,
  reframe: 288,
  removeBgImage: 256,
  removeBgVideo: 256,
}

const NODE_WIDTH: Record<PowerNodeKind, string> = {
  prompt: 'w-64',
  uploadImage: 'w-64',
  uploadVideo: 'w-64',
  imageGen: 'w-72',
  videoGen: 'w-72',
  upscale: 'w-64',
  reframe: 'w-72',
  removeBgImage: 'w-64',
  removeBgVideo: 'w-64',
}

const fieldClass =
  'nodrag nopan w-full rounded-control border border-input bg-background px-2.5 py-2 text-sm text-foreground accent-primary'

/**
 * Port dot + its name (ENG-1185, after Weavy).
 * Rest: a hollow ring in the port colour; filled once connected. Names are hidden.
 * Block hover or selected: every name shows at full colour, inputs left of the dot, the output right.
 * Port hover / focus: the dot fills and grows, its name goes semibold + underlined. Cursor is a crosshair.
 * A focused port (keyboard or tap) reveals every name, same as hover.
 * All CSS (`group/node` on the block wrapper, `group/port` around each dot), so no per-port state.
 */
function PortHandle({
  kind,
  type,
  id,
  index = 0,
  count = 1,
  need = 'optional',
  label,
  empty,
  connected = false,
  moving = false,
  onEmptyClick,
  onUnplug,
}: {
  kind: PortKind
  type: 'source' | 'target'
  id: string
  index?: number
  count?: number
  need?: 'required' | 'optional'
  label?: string
  empty?: boolean
  connected?: boolean
  /** Its wire is picked up with ⌘/Ctrl (ENG-1488). */
  moving?: boolean
  onEmptyClick?: (event: ReactMouseEvent) => void
  /** Option/Alt + click removes every wire on this dot (ENG-1494). */
  onUnplug?: () => void
}) {
  const top = count <= 1 ? '50%' : `${((index + 1) / (count + 1)) * 100}%`
  const color = PORT_HEX[kind]
  const style: CSSProperties = {
    ...(type === 'source' ? { right: -5 } : { left: -5 }),
    top,
    borderColor: color,
    ['--port-color' as string]: color,
  }
  const visibleName = label ? `${label}${need === 'required' ? '*' : ''}` : ''
  return (
    // `contents` keeps the dot positioned against the block; the span only scopes hover to this port.
    <span className="group/port contents">
      <Handle
        id={id}
        type={type}
        position={type === 'source' ? Position.Right : Position.Left}
        data-connected={connected || undefined}
        data-moving={moving || undefined}
        className={cn(
          '!h-2.5 !w-2.5 !cursor-crosshair !rounded-full !border-2 !bg-stage-card',
          'transition-[scale,background-color] [transition-duration:120ms] ease-out motion-reduce:transition-none',
          'hover:!bg-[var(--port-color)] hover:[scale:1.2] focus-visible:!bg-[var(--port-color)] focus-visible:[scale:1.2]',
          'data-[connected]:!bg-[var(--port-color)]',
          'data-[moving]:[scale:1.4] data-[moving]:!ring-4 data-[moving]:ring-[color:color-mix(in_srgb,var(--port-color)_45%,transparent)]',
          // 24 × 24 hit area around the 10 px dot. `scale`, not `transform`: React Flow positions the dot with transform.
          "after:absolute after:-inset-[7px] after:content-['']",
        )}
        style={style}
        aria-label={`${type} ${label ?? kind}${need === 'required' ? ' required' : ''}${empty && type === 'target' ? ' empty — click to add' : ''}`}
        tabIndex={0}
        // Option/Alt + press must not start a wire drag or move the block.
        onMouseDownCapture={event => {
          if (event.altKey) event.stopPropagation()
        }}
        onClick={event => {
          if (event.altKey) {
            event.stopPropagation()
            event.preventDefault()
            onUnplug?.()
            return
          }
          if (type !== 'target' || !empty || !onEmptyClick) return
          event.stopPropagation()
          onEmptyClick(event)
        }}
      />
      {visibleName ? (
        <span
          aria-hidden
          data-port-label={visibleName}
          className={cn(
            // Canvas-coloured backing so an edge running under the name never crosses the text.
            'pointer-events-none absolute whitespace-nowrap rounded-sm bg-[hsl(var(--stage))] px-1 py-0.5 text-xs font-medium leading-none opacity-0',
            'transition-opacity [transition-duration:120ms] ease-out motion-reduce:transition-none',
            'group-hover/node:opacity-100 group-focus-within/node:opacity-100 group-data-[selected]/node:opacity-100',
          )}
          style={{
            ...(type === 'source' ? { right: 0 } : { left: 0 }),
            top,
            color: PORT_TEXT_HEX[kind],
            zIndex: 2,
            transform: type === 'source' ? 'translate(calc(100% + 14px), -50%)' : 'translate(calc(-100% - 14px), -50%)',
          }}
        >
          {/* Full colour (≥ 4.5:1). Weight + underline mark the active port. `:has` because `display: contents` does not match :hover. */}
          <span className="decoration-current underline-offset-2 group-has-[:hover]/port:font-semibold group-has-[:hover]/port:underline group-has-[:focus-visible]/port:font-semibold group-has-[:focus-visible]/port:underline">
            {visibleName}
          </span>
        </span>
      ) : null}
    </span>
  )
}

/**
 * Open (and re-fit) at 90–100% zoom: below that, 12 px block text renders under 11 px on screen
 * (66% on a 1440 screen made it 8 px). Bigger canvases open partly off screen; people pan or zoom out.
 */
const FIT_VIEW_OPTIONS = { padding: 0.2, minZoom: 0.9, maxZoom: 1 }

/** Output port name: what the block makes. */
const OUTPUT_PORT_NAME: Record<PortKind, string> = { text: 'Text', image: 'Image', video: 'Video' }

/** A clip on a Reference port, which a Seedance block can edit (ENG-1155). */
function referenceVideoWired(nodeId: string, nodes: PowerStudioNode[], edges: Edge[]): boolean {
  return edges.some(edge => {
    if (edge.target !== nodeId || !isReferenceHandle(edge.targetHandle)) return false
    const source = nodes.find(node => node.id === edge.source)
    return source ? NODE_OUTPUT_KIND[source.data.kind] === 'video' : false
  })
}

function optionChips(data: PowerNodeData, editing: boolean, ratio: string | null): string | null {
  const parts: string[] = []
  if (editing) parts.push('Edit · clip length')
  else if (data.options.duration === -1) parts.push(CLIP_LENGTH_LABEL)
  else if (typeof data.options.duration === 'number') parts.push(`${data.options.duration}s`)
  // ENG-1453 — a 480p block showing its 1080p says so; the option stays 480p for the next Run.
  if (takeInUseIs1080p(data)) parts.push('1080p')
  else if (typeof data.options.resolution === 'string') parts.push(data.options.resolution)
  if (typeof data.options.quality === 'string') parts.push(String(data.options.quality))
  if (typeof data.options.size === 'string' && data.kind !== 'imageGen') parts.push(String(data.options.size))
  if (ratio) parts.push(ratio)
  return parts.length ? parts.join(' · ') : null
}

/** GPT Image and Nano Banana take a shape from the Size menu (default 1:1); Seedream does not. */
function imageModelPicksShape(modelId: string): boolean {
  return isGptImageModelId(modelId) || modelId === 'nano-banana-pro' || modelId === 'nano-banana-flash'
}

function isVideoMediaUrl(url: string): boolean {
  const path = url.split('?')[0]?.split('#')[0]?.toLowerCase() ?? ''
  return path.endsWith('.mp4') || path.endsWith('.mov') || path.endsWith('.webm')
}

function filenameForMedia(kind: 'image' | 'video', url: string, id: string): string {
  const path = (url.split('?')[0] ?? url).split('#')[0] ?? url
  const extMatch = path.match(/\.([a-zA-Z0-9]{2,5})$/)
  const ext = extMatch?.[1]?.toLowerCase()
  const allowed = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'mov', 'webm'])
  const fallback = kind === 'video' ? 'mp4' : 'png'
  const safeExt = ext && allowed.has(ext) ? ext : fallback
  const slug = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8) || 'media'
  return `power-studio-${slug}.${safeExt}`
}

function MediaDownloadButton({
  kind,
  url,
  id,
}: {
  kind: 'image' | 'video'
  url: string
  id: string
}) {
  const [busy, setBusy] = useState(false)

  return (
    <PlainButton
      type="button"
      aria-label={kind === 'video' ? 'Download video' : 'Download image'}
      title="Download"
      disabled={busy}
      className="nodrag nopan absolute right-1 top-1 z-10 flex h-6 w-6 items-center justify-center rounded-control bg-black/60 text-white hover:bg-black/80 disabled:opacity-60"
      onClick={event => {
        event.stopPropagation()
        event.preventDefault()
        if (busy) return
        setBusy(true)
        void downloadFile(url, filenameForMedia(kind, url, id)).finally(() => setBusy(false))
      }}
    >
      {busy ? (
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="h-3 w-3" aria-hidden="true" />
      )}
    </PlainButton>
  )
}

type CanvasTake = { id: string; url: string; label: string; inUse: boolean; runId: string | null; generationId: string | null }

/** Oldest finished clip is Take 1. A new run adds a take. It does not replace one. */
function takesForNode(data: PowerNodeData): CanvasTake[] {
  const runs = data.outputRuns ?? []
  if (runs.length > 0) {
    const ordered = [...runs].reverse()
    const activeId = data.activeOutputRunId ?? runs[0]?.id ?? null
    return ordered.flatMap((run, runIndex) => {
      const versions = run.versions.filter(version => version.url)
      return versions.map((version, versionIndex) => ({
        id: `${run.id}:${version.generationId}`,
        url: version.url,
        label: versions.length > 1 ? `Take ${runIndex + 1}.${versionIndex + 1}` : `Take ${runIndex + 1}`,
        inUse: run.id === activeId && version.generationId === (data.generationId ?? versions[0]?.generationId),
        runId: run.id,
        generationId: version.generationId,
      }))
    })
  }
  const versions = (data.outputVersions ?? []).filter(version => version.url)
  if (versions.length > 0) {
    return versions.map((version, index) => ({
      id: version.generationId,
      url: version.url,
      label: `Take ${index + 1}`,
      inUse: version.generationId === data.generationId || (index === 0 && !data.generationId),
      runId: null,
      generationId: version.generationId,
    }))
  }
  if (data.status === 'done' && data.previewUrl) {
    return [{
      id: 'preview',
      url: data.previewUrl,
      label: 'Take 1',
      inUse: true,
      runId: null,
      generationId: data.generationId,
    }]
  }
  return []
}

function GenerationWait({
  kind,
  startedAt,
  making1080 = false,
}: {
  kind: 'image' | 'video'
  startedAt: string | null
  making1080?: boolean
}) {
  const [now, setNow] = useState(() => Date.now())
  const longRun = isLongRunning(startedAt, now)
  useEffect(() => {
    if (longRun) return
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [longRun, startedAt])
  return (
    <div
      data-media-well={kind}
      aria-label={kind === 'video' ? 'Video generating' : 'Image generating'}
      className="mt-2 flex min-h-48 flex-col items-center justify-center gap-3 rounded-card bg-stage-deep px-4 py-8 text-center"
    >
      <Loader2 className="h-6 w-6 animate-spin text-stage-accent" aria-hidden />
      <p className="text-xs text-stage-muted">
        {longRun
          ? "Still going. It's here and in Library when it's done."
          : making1080
            ? 'Making 1080p… you can keep working'
            : 'Running... you can keep working'}
      </p>
    </div>
  )
}

/** The usual "this is see-through" pattern, light squares over the well's dark base. */
const TRANSPARENCY_CHECKERBOARD = {
  backgroundImage: 'repeating-conic-gradient(hsl(var(--stage-foreground) / 0.16) 0% 25%, transparent 0% 50%)',
  backgroundSize: '16px 16px',
} as const

function MediaWell({
  kind,
  url,
  versions = [],
  layout = 'row',
  onLayoutChange,
  runs = [],
  activeRunId = null,
  onSelectRun,
  transparent = false,
}: {
  kind: 'image' | 'video'
  url: string | null
  versions?: Array<{ generationId: string; url: string }>
  layout?: 'row' | 'square'
  onLayoutChange?: (layout: 'row' | 'square') => void
  runs?: Array<{ id: string; at: string; versions: Array<{ generationId: string; url: string }> }>
  activeRunId?: string | null
  onSelectRun?: (runId: string) => void
  /** ENG-1495 — a cut-out: draw a checkerboard behind it so the see-through parts show. */
  transparent?: boolean
}) {
  const runPickId = useId()
  const items =
    versions.length > 0
      ? versions
      : url
        ? [{ generationId: 'preview', url }]
        : []

  const multi = items.length > 1
  // row (1×2) = stack full-width previews (cube grows downward, same ratio as 1 video).
  // square (2×2) = side-by-side / grid.
  const stacked = multi && layout === 'row'
  const gridClass = !multi ? 'grid-cols-1' : stacked ? 'grid-cols-1' : 'grid-cols-2'
  const mediaMaxH =
    kind === 'image'
      ? multi && !stacked
        ? 'max-h-44'
        : 'max-h-[28rem]'
      : multi && !stacked
        ? 'max-h-52'
        : 'max-h-72'

  const activeIndex = Math.max(
    0,
    runs.findIndex(run => run.id === activeRunId),
  )
  const hasRunHistory = Boolean(onSelectRun && runs.length > 1)
  const showToolbar = hasRunHistory || (multi && onLayoutChange)

  return (
    <div
      data-media-well={kind}
      data-media-layout={multi ? layout : 'single'}
      aria-label={kind === 'video' ? 'Video output' : 'Image'}
      className="mt-2 overflow-hidden rounded-card bg-stage-deep"
      style={transparent && items.length > 0 ? TRANSPARENCY_CHECKERBOARD : undefined}
    >
      {showToolbar ? (
        <div className="nodrag nopan flex flex-wrap items-center justify-end gap-1 border-b border-stage-border bg-stage-card px-2 py-1">
          {hasRunHistory ? (
            <div
              className="mr-auto flex items-center gap-0.5"
              role="group"
              aria-label="Previous runs on this cube"
            >
              <PlainButton
                type="button"
                aria-label="Newer run"
                title="Newer run"
                disabled={activeIndex <= 0}
                className="rounded-control px-1.5 py-0.5 text-xs font-medium text-stage-muted hover:bg-white/10 disabled:opacity-30"
                onClick={event => {
                  event.stopPropagation()
                  const newer = runs[activeIndex - 1]
                  if (newer) onSelectRun?.(newer.id)
                }}
              >
                ‹
              </PlainButton>
              <span className="min-w-[4.5rem] text-center text-xs tabular-nums text-stage-muted">
                Run {activeIndex + 1} of {runs.length}
                {activeIndex === 0 ? ' · latest' : ''}
              </span>
              <PlainButton
                type="button"
                aria-label="Older run"
                title="Older run"
                disabled={activeIndex >= runs.length - 1}
                className="rounded-control px-1.5 py-0.5 text-xs font-medium text-stage-muted hover:bg-white/10 disabled:opacity-30"
                onClick={event => {
                  event.stopPropagation()
                  const older = runs[activeIndex + 1]
                  if (older) onSelectRun?.(older.id)
                }}
              >
                ›
              </PlainButton>
              <label className="sr-only" htmlFor={runPickId}>
                Jump to run
              </label>
              <select
                id={runPickId}
                aria-label="Jump to run"
                className="max-w-[7.5rem] truncate rounded-control border border-stage-border bg-stage-deep px-1 py-0.5 text-xs text-stage-foreground"
                value={activeRunId ?? runs[0]?.id ?? ''}
                onClick={event => event.stopPropagation()}
                onChange={event => {
                  event.stopPropagation()
                  onSelectRun?.(event.target.value)
                }}
              >
                {runs.map((run, index) => {
                  const when = (() => {
                    const t = Date.parse(run.at)
                    if (!Number.isFinite(t)) return `Run ${index + 1}`
                    return new Date(t).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })
                  })()
                  const n = run.versions.length
                  return (
                    <option key={run.id} value={run.id}>
                      {index === 0 ? 'Latest' : when} · {n} clip{n === 1 ? '' : 's'}
                    </option>
                  )
                })}
              </select>
            </div>
          ) : (
            <span className="mr-auto text-xs text-stage-muted">
              {items.length} version{items.length === 1 ? '' : 's'}
            </span>
          )}
          {multi && onLayoutChange ? (
            <>
              {!hasRunHistory ? null : (
                <span className="text-xs text-stage-muted">
                  {items.length} ver.
                </span>
              )}
              <PlainButton
                type="button"
                aria-label="Show versions stacked"
                aria-pressed={layout === 'row'}
                title="Stack: each clip full width, like a single Run"
                className={cn(
                  'rounded-control px-1.5 py-0.5 text-xs font-medium',
                  layout === 'row' ? 'bg-white/15 text-stage-foreground' : 'text-stage-muted hover:bg-white/10',
                )}
                onClick={event => {
                  event.stopPropagation()
                  onLayoutChange('row')
                }}
              >
                1×2
              </PlainButton>
              <PlainButton
                type="button"
                aria-label="Show versions in a square grid"
                aria-pressed={layout === 'square'}
                title="Side by side"
                className={cn(
                  'rounded-control px-1.5 py-0.5 text-xs font-medium',
                  layout === 'square' ? 'bg-white/15 text-stage-foreground' : 'text-stage-muted hover:bg-white/10',
                )}
                onClick={event => {
                  event.stopPropagation()
                  onLayoutChange('square')
                }}
              >
                2×2
              </PlainButton>
            </>
          ) : null}
        </div>
      ) : null}
      {items.length > 0 ? (
        <div className={cn('grid gap-2 p-1', gridClass)}>
          {items.map((item, index) => (
            <div
              key={`${item.generationId}-${index}`}
              className={cn('relative min-w-0 overflow-hidden rounded-control', !transparent && 'bg-black/80')}
            >
              {multi ? (
                <span className="absolute left-1 top-1 z-10 rounded-control bg-black/60 px-1.5 text-xs font-medium text-white">
                  {index + 1}
                </span>
              ) : null}
              <MediaDownloadButton kind={kind} url={item.url} id={item.generationId} />
              {kind === 'image' ? (
                // eslint-disable-next-line @next/next/no-img-element -- canvas preview, including local blob uploads
                <img
                  src={item.url}
                  alt=""
                  className={cn('mx-auto block w-full object-contain', mediaMaxH)}
                />
              ) : (
                <video
                  src={item.url}
                  controls
                  className={cn(
                    'nodrag nopan nowheel mx-auto block w-full object-contain',
                    !transparent && 'bg-black',
                    mediaMaxH,
                  )}
                />
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="aspect-square min-h-48 w-full" />
      )}
    </div>
  )
}

/** Upload-image cube: click or drag-and-drop a still onto the well. */
function UploadImageWell({
  url,
  uploading,
  uploadError,
  onFile,
}: {
  url: string | null
  uploading: boolean
  uploadError: string | null
  onFile: (file: File) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  function takeImageFile(list: FileList | null | undefined): File | null {
    const file = list?.[0]
    if (!file) return null
    if (!file.type.startsWith('image/') && !looksLikeHeicFile(file)) {
      toast.error('Drop an image file (JPEG, PNG, WebP, or HEIC)')
      return null
    }
    return file
  }

  return (
    <div
      data-media-well="image"
      aria-label="Upload image drop zone"
      className={cn(
        'nodrag nopan nowheel mt-2 overflow-hidden rounded-card border-2 border-dashed transition-colors',
        dragging ? 'border-stage-accent bg-stage-accent/10' : 'border-transparent bg-stage-deep',
        uploading && 'pointer-events-none opacity-60',
      )}
      onDragEnter={event => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(true)
      }}
      onDragOver={event => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(true)
      }}
      onDragLeave={event => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(false)
      }}
      onDrop={event => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(false)
        const file = takeImageFile(event.dataTransfer.files)
        if (file) onFile(file)
      }}
    >
      {url && isVideoMediaUrl(url) ? (
        <div className="relative">
          <video
            src={url}
            controls
            playsInline
            preload="metadata"
            className="nodrag nopan nowheel mx-auto block max-h-[28rem] w-[240px] bg-black object-contain"
          />
          <MediaDownloadButton kind="video" url={url} id="upload" />
        </div>
      ) : url ? (
        <div className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element -- canvas preview, including local blob uploads */}
          <img src={url} alt="" className="mx-auto block max-h-[28rem] w-full object-contain" />
          <MediaDownloadButton kind="image" url={url} id="upload" />
        </div>
      ) : (
        <PlainButton
          type="button"
          className="flex aspect-square min-h-48 w-full flex-col items-center justify-center gap-1 px-3 text-center"
          onClick={() => inputRef.current?.click()}
        >
          <span className="text-sm font-medium text-stage-foreground">
            {uploadError ? `Couldn't upload ${uploadError}` : dragging ? 'Drop image' : 'Drop image here'}
          </span>
          <span className="text-xs text-stage-muted">or click to browse</span>
        </PlainButton>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-stage-border bg-stage-card px-2 py-1.5">
        <PlainButton
          type="button"
          className="text-xs text-stage-muted hover:text-stage-foreground"
          onClick={() => inputRef.current?.click()}
        >
          {url ? 'Replace image' : 'Add image'}
        </PlainButton>
        {uploading ? <span className="text-xs text-stage-muted">Uploading…</span> : null}
      </div>
      <input
        ref={inputRef}
        aria-label="Upload image file"
        type="file"
        accept={`image/jpeg,image/png,image/webp,image/*,${HEIC_ACCEPT}`}
        className="sr-only"
        onChange={event => {
          const file = takeImageFile(event.target.files)
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
    </div>
  )
}

/** Upload-video cube: click or drag-and-drop a clip onto the well. */
function UploadVideoWell({
  url,
  uploading,
  uploadError,
  onFile,
}: {
  url: string | null
  uploading: boolean
  uploadError: string | null
  onFile: (file: File) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  function takeVideoFile(list: FileList | null | undefined): File | null {
    const file = list?.[0]
    if (!file) return null
    if (!file.type.startsWith('video/')) {
      toast.error('Drop a video file (MP4 or MOV)')
      return null
    }
    return file
  }

  return (
    <div
      data-media-well="video"
      aria-label="Upload video drop zone"
      className={cn(
        'nodrag nopan nowheel mt-2 overflow-hidden rounded-card border-2 border-dashed transition-colors',
        dragging ? 'border-stage-accent bg-stage-accent/10' : 'border-transparent bg-stage-deep',
        uploading && 'pointer-events-none opacity-60',
      )}
      onDragEnter={event => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(true)
      }}
      onDragOver={event => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(true)
      }}
      onDragLeave={event => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(false)
      }}
      onDrop={event => {
        event.preventDefault()
        event.stopPropagation()
        setDragging(false)
        const file = takeVideoFile(event.dataTransfer.files)
        if (file) onFile(file)
      }}
    >
      {url ? (
        <div className="relative">
          <video
            src={url}
            controls
            className="nodrag nopan nowheel mx-auto block max-h-72 w-full bg-black object-contain"
          />
          <MediaDownloadButton kind="video" url={url} id="upload" />
        </div>
      ) : (
        <PlainButton
          type="button"
          className="flex aspect-square min-h-48 w-full flex-col items-center justify-center gap-1 px-3 text-center"
          onClick={() => inputRef.current?.click()}
        >
          <span className="text-sm font-medium text-stage-foreground">
            {uploadError ? `Couldn't upload ${uploadError}` : dragging ? 'Drop video' : 'Drop video here'}
          </span>
          <span className="text-xs text-stage-muted">or click to browse</span>
        </PlainButton>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-stage-border bg-stage-card px-2 py-1.5">
        <PlainButton
          type="button"
          className="text-xs text-stage-muted hover:text-stage-foreground"
          onClick={() => inputRef.current?.click()}
        >
          {url ? 'Replace video' : 'Add video'}
        </PlainButton>
        {uploading ? <span className="text-xs text-stage-muted">Uploading…</span> : null}
      </div>
      <input
        ref={inputRef}
        aria-label="Upload video file"
        type="file"
        accept="video/mp4,video/quicktime,video/*"
        className="sr-only"
        onChange={event => {
          const file = takeVideoFile(event.target.files)
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
    </div>
  )
}

function providerForNode(data: PowerNodeData): string | null {
  if (data.kind === 'upscale') return 'topaz'
  // Smart crop runs on our own servers; only AI fill goes to Luma.
  if (data.kind === 'reframe') return reframeModeOf(data) === 'ai_fill' ? 'luma' : null
  if (data.modelId && data.modelId in AI_IMAGE_MODELS) {
    return AI_IMAGE_MODELS[data.modelId as ImageModelId].provider
  }
  if (data.modelId && data.modelId in AI_VIDEO_MODELS) {
    return AI_VIDEO_MODELS[data.modelId as ModelId].provider
  }
  return null
}

/** Model / tool name shown inside the box (not the user note above it). */
function faceTitleFor(data: PowerNodeData): string {
  if (data.catalogId) {
    const entry = findCatalogEntry(data.catalogId)
    if (entry?.title) return entry.title
  }
  if (data.modelId && data.modelId in AI_IMAGE_MODELS) {
    return AI_IMAGE_MODELS[data.modelId as ImageModelId].label
  }
  if (data.modelId && data.modelId in AI_VIDEO_MODELS) {
    return AI_VIDEO_MODELS[data.modelId as ModelId].label
  }
  return POWER_NODE_KIND_LABEL[data.kind]
}

/** What kind of block this is, for the Inspector subtitle ("Video block · Done"). */
const BLOCK_KIND_LABEL: Record<PowerNodeKind, string> = {
  prompt: 'Prompt block',
  uploadImage: 'Photo block',
  uploadVideo: 'Clip block',
  imageGen: 'Image block',
  videoGen: 'Video block',
  upscale: 'Topaz block',
  reframe: 'Reframe block',
  removeBgImage: 'Cut-out block',
  removeBgVideo: 'Cut-out block',
}

const STATUS_LABEL: Record<PowerNodeData['status'], string> = {
  idle: 'Ready',
  running: 'Running',
  done: 'Done',
  error: "Didn't work",
}

/** Play a signed link in this session. Autosave strips the token before the project is stored. */
async function signedReviewUrl(publicUrl: string): Promise<string> {
  const signed = (await requestSignedPreviewUrls([publicUrl]))[publicUrl]
  if (!signed) throw new Error('Could not open this video for review')
  return signed
}

function cameraPromptNodeId(
  nodeId: string,
  nodes: Array<{ id: string; data: PowerNodeData }>,
  edges: Edge[],
): string {
  const self = nodes.find(node => node.id === nodeId)
  if (!self || self.data.text.trim()) return nodeId
  const textEdge = edges.find(edge => edge.target === nodeId && edge.targetHandle === 'text')
  return textEdge?.source ?? nodeId
}

function needsPrompt(
  node: { id: string; data: PowerNodeData },
  nodes: Array<{ id: string; data: PowerNodeData }>,
  edges: Edge[],
): boolean {
  if (node.data.status === 'running' || node.data.runProblem) return false
  if (node.data.kind === 'imageGen') {
    const resolved = resolveImageRunRequest(node.id, nodes, edges)
    return !resolved.ok && resolved.error.code === 'no_prompt'
  }
  if (node.data.kind === 'videoGen') {
    const resolved = resolveVideoRunRequest(node.id, nodes, edges)
    return !resolved.ok && resolved.error.code === 'no_prompt'
  }
  return false
}

function NodeFace({ id, data, selected }: NodeProps<PowerStudioNode>) {
  const patchNode = useContext(patchNodeContext)
  const runImageNode = useContext(runImageNodeContext)
  const runVideoNode = useContext(runVideoNodeContext)
  const openPortMenu = useContext(openPortMenuContext)
  const unplugPort = useContext(unplugPortContext)
  const selectNode = useContext(selectNodeContext)
  const movingWireId = useContext(movingWireContext)
  const edges = useEdges()
  const flowNodes = useNodes<PowerStudioNode>()
  const updateNodeInternals = useUpdateNodeInternals()
  const requirements = runRequirementsFor(data)
  const inputs = requirements.inputs
  const output = requirements.output
  useEffect(() => {
    updateNodeInternals(id)
  }, [id, inputs, updateNodeInternals])

  const effectivePrompt =
    data.kind === 'imageGen' || data.kind === 'videoGen'
      ? resolvePromptForNode(id, flowNodes, edges)
      : data.text
  const promptFromWire =
    (data.kind === 'imageGen' || data.kind === 'videoGen') &&
    !data.text.trim() &&
    effectivePrompt.trim().length > 0
      ? effectivePrompt
      : null

  async function applyLocalMediaFile(file: File) {
    const localUrl = URL.createObjectURL(file)
    if (data.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(data.previewUrl)
    patchNode(id, { previewUrl: localUrl, label: file.name, status: 'running' })

    if (data.kind === 'uploadImage') {
      const uploaded = await uploadImageReference(file)
      if (!uploaded.ok) {
        if (localUrl.startsWith('blob:')) URL.revokeObjectURL(localUrl)
        patchNode(id, { previewUrl: null, status: 'error', uploadError: file.name })
        toast.error(uploaded.message)
        return
      }
      // Keep the signed playback URL for the live session; autosave converts to a durable pointer.
      patchNode(id, { previewUrl: uploaded.url, status: 'done', uploadError: null })
      if (localUrl.startsWith('blob:')) URL.revokeObjectURL(localUrl)
      return
    }

    if (data.kind === 'uploadVideo') {
      try {
        const uploaded = await uploadVideoReferenceFile(file, 'video')
        const previewUrl = await signedReviewUrl(uploaded.url)
        patchNode(id, {
          previewUrl,
          status: 'done',
          durationSec: null,
          uploadError: null,
        })
        if (localUrl.startsWith('blob:')) URL.revokeObjectURL(localUrl)
        // Duration is required for Seedance reference_video — measure after the durable URL is set
        // so a slow/failed inspect never leaves the cube stuck on a blob preview.
        void readVideoDurationSecFromFile(file).then(durationSec => {
          if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0) return
          patchNode(id, { durationSec })
        })
      } catch (error) {
        if (localUrl.startsWith('blob:')) URL.revokeObjectURL(localUrl)
        patchNode(id, { previewUrl: null, status: 'error', durationSec: null, uploadError: file.name })
        toast.error(error instanceof Error ? error.message : 'Video upload failed')
      }
      return
    }

    if (localUrl.startsWith('blob:')) URL.revokeObjectURL(localUrl)
    patchNode(id, { status: 'idle' })
  }

  const promptTarget = data.kind === 'prompt' ? resolvePromptChatTarget(id, flowNodes, edges) : null
  const promptDirectionChip = promptTarget
    ? promptTarget.modelId !== 'auto'
      ? `Wired to ${formatTargetModelLabel(promptTarget)}${promptTarget.references.length > 0 ? ` · ${promptTarget.references.length} ref${promptTarget.references.length > 1 ? 's' : ''}` : ''}`
      : 'Not wired · Image'
    : null
  const provider = providerForNode(data)
  const mediaKind =
    data.kind === 'videoGen' || data.kind === 'uploadVideo' || data.kind === 'upscale' || data.kind === 'reframe' || data.kind === 'removeBgVideo'
      ? 'video'
      : data.kind === 'prompt'
        ? null
        : 'image'
  const showRunModel = data.kind === 'imageGen' || data.kind === 'videoGen'
  const runBusy = data.status === 'running'
  const hasWiredVideo = edges.some(edge => {
    if (edge.target !== id) return false
    if (edge.targetHandle === 'video') return true
    if (!isReferenceHandle(edge.targetHandle)) return false
    const source = flowNodes.find(node => node.id === edge.source)
    return source ? NODE_OUTPUT_KIND[(source.data as PowerNodeData).kind] === 'video' : false
  })
  const editing = seedanceEditState(
    data.options,
    effectivePrompt,
    canvasCanEditClip(data.modelId, data.catalogId, data.options, hasWiredVideo),
  ).on
  const sourceSeconds = editing || data.options.extendTask === true || (data.modelId != null && isGenjutsuModel(data.modelId))
    ? wiredVideoDurationSec(id, flowNodes, edges)
    : null
  const creditEstimate = estimateRunCredits(data, { hasWiredVideo, sourceSeconds, editing })
  const ratioChip =
    data.kind === 'videoGen'
      ? canvasRatioChip(data, {
          editing,
          hasStartFrame: edges.some(
            edge => edge.target === id && (edge.targetHandle === FIRST_FRAME_HANDLE || edge.targetHandle === 'image'),
          ),
          hasFirstFrame: edges.some(edge => edge.target === id && edge.targetHandle === FIRST_FRAME_HANDLE),
        })
      : data.kind === 'imageGen' && data.modelId && imageModelPicksShape(data.modelId)
        ? String(data.options.size ?? '1:1')
        : null
  const chips = data.kind === 'reframe' ? reframeSummary(data) : optionChips(data, editing, ratioChip)
  // ENG-1142 (b): "about X% of your week" for a Run above 2% of it.
  const weekPreview = useCostPreview(creditEstimate?.credits)
  const canRunImage = data.kind === 'imageGen'
  const canRunVideo = data.kind === 'videoGen'
  const canRun = canRunImage || canRunVideo
  const missingPrompt = needsPrompt({ id, data }, flowNodes, edges)
  // Unwiring the Prompt must not hide takes that already finished.
  const showPromptPlaceholder = missingPrompt && takesForNode(data).length === 0
  const runVerb =
    data.runProblem === 'failed' || data.status === 'error'
      ? 'Try again'
      : data.status === 'done'
        ? 'Run again'
        : 'Run Model'
  const pendingJobId = data.pendingGenerationIds?.[0] ?? ''
  // ENG-1453 — the job being watched is this take's 1080p, from the canvas or anywhere else.
  const making1080 = runBusy && Boolean(pendingJobId) && (data.finalTakes ?? []).some(take => take.finalId === pendingJobId)
  const statusText = data.uploadError
    ? "Couldn't upload"
    : data.runProblem === 'lost'
      ? 'Lost track'
      : missingPrompt
        ? 'Needs a prompt'
        : making1080
          ? 'Making 1080p…'
          : STATUS_LABEL[data.status]
  useEffect(() => {
    if (!runBusy || data.runStartedAt || data.kind !== 'videoGen' || !pendingJobId) return
    let cancel = false
    void fetch(`/api/v1/ai-videos/${pendingJobId}`)
      .then(response => response.json().catch(() => null))
      .then(row => {
        if (cancel) return
        const created = typeof row?.created_at === 'string' ? row.created_at : new Date().toISOString()
        patchNode(id, { runStartedAt: created })
      })
      .catch(() => {
        if (!cancel) patchNode(id, { runStartedAt: new Date().toISOString() })
      })
    return () => {
      cancel = true
    }
  }, [data.kind, data.runStartedAt, id, patchNode, pendingJobId, runBusy])
  // ENG-1190 — a Character lock nobody has answered yet opens its questions instead of running.
  const lockUnanswered = isCharacterLockData(data) && !isCharacterLockAnswered(data.options)
  const runLabel = runBusy
    ? 'Running…'
    : creditEstimate
      ? `${runVerb} · ${creditEstimate.label}`
      : runVerb

  const faceTitle = faceTitleFor(data)

  return (
    <div className={cn('group/node relative', NODE_WIDTH[data.kind])} data-selected={selected || undefined}>
      {inputs.map((port: PortSpec, index: number) => {
        const wire = edges.find(edge => edge.target === id && edge.targetHandle === port.id)
        const empty = !wire
        return (
          <PortHandle
            key={`in-${port.id}`}
            kind={port.kind}
            type="target"
            id={port.id}
            index={index}
            count={inputs.length}
            need={port.need}
            label={port.label}
            empty={empty}
            connected={!empty}
            moving={Boolean(wire && wire.id === movingWireId)}
            onEmptyClick={event =>
              openPortMenu({
                nodeId: id,
                handleId: port.id,
                clientX: event.clientX,
                clientY: event.clientY,
              })
            }
            onUnplug={() => unplugPort(id, port.id, 'target')}
          />
        )
      })}
      <div className="mb-1 block px-0.5">
        <span className="sr-only">Block title</span>
        <input
          type="text"
          aria-label="Block title"
          value={data.label}
          maxLength={200}
          placeholder="Add a note…"
          title="Title shown above this block"
          className="nodrag nopan w-full truncate border-0 bg-transparent px-0 py-0 text-xs font-medium text-stage-foreground placeholder:text-stage-muted focus:outline-none focus:ring-0"
          onChange={event => patchNode(id, { label: event.target.value.slice(0, 200) })}
          onClick={event => event.stopPropagation()}
          onMouseDown={event => event.stopPropagation()}
          onKeyDown={event => {
            // Keep Enter from submitting any ancestor form / navigating.
            if (event.key === 'Enter') event.preventDefault()
          }}
        />
      </div>
      <div
        className={cn(
          'overflow-hidden rounded-card border bg-stage-card px-3 py-2.5 text-stage-foreground shadow-none',
          'transition-colors [transition-duration:120ms] ease-out motion-reduce:transition-none',
          selected
            ? 'border-stage-accent ring-1 ring-stage-accent/40'
            : 'border-[hsl(var(--stage-border)/var(--node-border-alpha,var(--stage-border-alpha,1)))] group-hover/node:border-[hsl(var(--stage-muted)/0.45)]',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {provider ? <ProviderMark provider={provider} className="h-5 w-5" /> : null}
            <p className="truncate text-sm font-semibold text-stage-foreground">
              {faceTitle}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {data.kind === 'prompt' ? (
              <div className="flex items-center gap-1">
                <RevertPromptButton
                  promptHistory={data.promptHistory}
                  size="sm"
                  onRevert={() => {
                    const history = data.promptHistory ?? []
                    if (history.length === 0) return
                    const prev = history[history.length - 1]
                    const nextHistory = history.slice(0, -1)
                    patchNode(id, { text: prev, promptHistory: nextHistory })
                    toast.success('Reverted to previous prompt')
                  }}
                />
                <ImprovePromptButton
                  nodeId={id}
                  currentPrompt={data.text}
                  target={resolvePromptChatTarget(id, flowNodes, edges)}
                  onSelect={() => selectNode(id)}
                />
              </div>
            ) : null}
            <p className="inline-flex shrink-0 items-center gap-1 text-xs text-stage-muted" title={data.status}>
              {runBusy ? <span className="h-1.5 w-1.5 rounded-full bg-stage-accent" aria-hidden /> : null}
              {statusText}
            </p>
          </div>
        </div>
        {data.kind === 'prompt' && promptDirectionChip ? (
          <p
            className="mt-1 truncate text-xs text-stage-muted"
            title={formatTargetDirectionSummary(promptTarget!)}
          >
            {promptDirectionChip}
          </p>
        ) : chips ? (
          <p className="mt-1 text-xs text-stage-muted">{chips}</p>
        ) : null}
        {data.kind === 'prompt' ? (
          <textarea
            aria-label="Prompt text"
            value={data.text}
            placeholder="Write the prompt in this block"
            onChange={event => patchNode(id, { text: event.target.value })}
            className="nodrag nopan nowheel mt-2 max-h-56 min-h-32 w-full resize-none overflow-auto break-words rounded-control border border-stage-border bg-stage-deep px-2.5 py-2 text-sm leading-snug text-stage-foreground placeholder:text-stage-muted"
          />
        ) : null}
        {data.kind !== 'prompt' && !runBusy && (data.text || promptFromWire) ? (
          <div className="mt-2 max-h-24 overflow-auto break-words text-xs leading-snug text-stage-foreground">
            {promptFromWire ? (
              <p className="mb-0.5 text-xs text-stage-muted">
                From connected Prompt
              </p>
            ) : null}
            <p>{data.text.trim() || promptFromWire}</p>
          </div>
        ) : null}
        {data.kind === 'uploadImage' ? (
          <UploadImageWell
            url={data.previewUrl}
            uploading={data.status === 'running'}
            uploadError={data.uploadError}
            onFile={file => void applyLocalMediaFile(file)}
          />
        ) : data.kind === 'uploadVideo' ? (
          <UploadVideoWell
            url={data.previewUrl}
            uploading={data.status === 'running'}
            uploadError={data.uploadError}
            onFile={file => void applyLocalMediaFile(file)}
          />
        ) : data.kind === 'upscale' ? (
          <>
            {/* Same square well as a video block: empty, then the wait screen, then the clip. */}
            {runBusy ? (
              <GenerationWait kind="video" startedAt={data.runStartedAt} />
            ) : (
              <MediaWell
                kind="video"
                url={data.previewUrl}
                versions={data.outputVersions}
                runs={data.outputRuns}
                activeRunId={data.activeOutputRunId}
                onSelectRun={runId => {
                  const next = selectOutputRunPatch(data.outputRuns, runId)
                  if (next) patchNode(id, next)
                }}
              />
            )}
            <UpscaleBlockControls
              data={data}
              source={upscaleSourceForNode(id, flowNodes, edges)}
              onPatch={partial => patchNode(id, partial)}
            />
          </>
        ) : data.kind === 'reframe' ? (
          (() => {
            // The new shape (or the result) and one Reframe button; the settings and run are in the side panel.
            const wired = reframeSourceForNode(id, flowNodes, edges)
            return (
              <ReframeBlockFace
                data={data}
                source={wired.source}
                sourceUrl={wired.previewUrl}
                sourceDurationSec={wired.durationSec}
                onPatch={partial => patchNode(id, partial)}
                onOpenSettings={() => selectNode(id)}
                wait={<GenerationWait kind="video" startedAt={data.runStartedAt} />}
                well={
                  <MediaWell
                    kind="video"
                    url={data.previewUrl}
                    versions={data.outputVersions}
                    runs={data.outputRuns}
                    activeRunId={data.activeOutputRunId}
                    onSelectRun={runId => {
                      const next = selectOutputRunPatch(data.outputRuns, runId)
                      if (next) patchNode(id, next)
                    }}
                  />
                }
              />
            )
          })()
        ) : isRemoveBgKind(data.kind) ? (
          <>
            {runBusy ? (
              <GenerationWait kind={mediaKind === 'video' ? 'video' : 'image'} startedAt={data.runStartedAt} />
            ) : (
              <MediaWell
                kind={mediaKind === 'video' ? 'video' : 'image'}
                transparent
                url={data.previewUrl}
                versions={data.outputVersions}
                runs={data.outputRuns}
                activeRunId={data.activeOutputRunId}
                onSelectRun={runId => {
                  const next = selectOutputRunPatch(data.outputRuns, runId)
                  if (next) patchNode(id, next)
                }}
              />
            )}
            <RemoveBackgroundBlockControls
              data={data}
              source={removeBgSourceForNode(id, flowNodes, edges)}
              onPatch={partial => patchNode(id, partial)}
            />
          </>
        ) : data.runProblem || showPromptPlaceholder ? (
          <div
            className="mt-2 flex min-h-48 flex-col items-center justify-center px-4 text-center"
            aria-label={data.runProblem === 'lost' ? 'Lost track' : showPromptPlaceholder ? 'Needs a prompt' : "Didn't work"}
          >
            <p className="text-xs text-stage-muted">
              {data.runProblem === 'lost'
                ? 'We lost track of this run. Check Library before you run it again.'
                : showPromptPlaceholder
                  ? 'Connect a Prompt, or type one in the Inspector.'
                  : editing && data.options.editTaskSource === 'seedance'
                    ? 'Seedance read this as an edit. Edit the clip is now on. Try again.'
                    : "Didn't work. Try again."}
            </p>
          </div>
        ) : showRunModel && runBusy && mediaKind ? (
          <GenerationWait kind={mediaKind} startedAt={data.runStartedAt} making1080={making1080} />
        ) : mediaKind ? (
          <MediaWell
            kind={mediaKind}
            url={data.previewUrl}
            versions={data.outputVersions}
            layout={data.outputLayout}
            runs={data.outputRuns}
            activeRunId={data.activeOutputRunId}
            onLayoutChange={
              data.kind === 'videoGen' || data.kind === 'imageGen'
                ? next => patchNode(id, { outputLayout: next })
                : undefined
            }
            onSelectRun={
              data.kind === 'videoGen' || data.kind === 'imageGen'
                ? runId => {
                    const next = selectOutputRunPatch(data.outputRuns, runId)
                    if (next) patchNode(id, next)
                  }
                : undefined
            }
          />
        ) : null}
        {data.runProblem === 'lost' ? (
          <a
            href="/dashboard/library"
            className="nodrag nopan mt-2 flex w-full items-center justify-center rounded-control bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
          >
            Check Library
          </a>
        ) : showRunModel && runBusy ? (
          <div className="mt-2 flex flex-col gap-2">
            {requirements.canAddReferenceSlot ? (
              <PlainButton
                type="button"
                aria-label="Add another input"
                className="nodrag nopan inline-flex w-fit items-center gap-1 rounded-control px-1 py-1 text-xs font-medium text-stage-muted hover:bg-white/10 hover:text-stage-foreground"
                onClick={event => {
                  event.stopPropagation()
                  const next = Math.max(1, data.referenceSlotCount || 1) + 1
                  patchNode(id, { referenceSlotCount: next })
                }}
              >
                <span aria-hidden>+</span>
                Add another input
              </PlainButton>
            ) : null}
            <PlainButton
              type="button"
              disabled
              aria-label={making1080 ? 'Making 1080p' : 'Running'}
              className="nodrag nopan flex w-full items-center justify-between rounded-control bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
            >
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                {making1080 ? 'Making 1080p…' : 'Running...'}
              </span>
              {/* The estimate is for the next 480p Run, not the 1080p being made. */}
              {creditEstimate && !making1080 ? <span>{creditEstimate.label}</span> : null}
            </PlainButton>
          </div>
        ) : showRunModel ? (
          <>
            <div className="mt-2 flex flex-col gap-2">
              {requirements.canAddReferenceSlot ? (
                <PlainButton
                  type="button"
                  aria-label="Add another input"
                  className="nodrag nopan inline-flex items-center gap-1 rounded-control px-1 py-1 text-xs font-medium text-stage-muted hover:bg-white/10 hover:text-stage-foreground"
                  onClick={event => {
                    event.stopPropagation()
                    const next = Math.max(1, data.referenceSlotCount || 1) + 1
                    patchNode(id, { referenceSlotCount: next })
                  }}
                >
                  <span aria-hidden>+</span>
                  Add another input
                </PlainButton>
              ) : null}
              {lockUnanswered ? (
                <PlainButton
                  type="button"
                  className="nodrag nopan flex w-full items-center justify-center rounded-control border border-primary px-3 py-2 text-sm font-medium text-stage-foreground hover:bg-primary/20"
                  onClick={event => {
                    event.stopPropagation()
                    selectNode(id)
                  }}
                >
                  Answer the questions first
                </PlainButton>
              ) : (
              <PlainButton
                type="button"
                aria-label={runLabel}
                title={creditEstimate?.detail}
                className="nodrag nopan flex w-full items-center justify-between gap-2 rounded-control bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
                disabled={runBusy || !canRun || missingPrompt || (data.options.extendTask === true && !creditEstimate)}
                onClick={event => {
                  event.stopPropagation()
                  if (canRunImage) runImageNode(id)
                  else if (canRunVideo) runVideoNode(id)
                }}
              >
                <span>{runBusy ? 'Running…' : runVerb}</span>
                {!runBusy && creditEstimate ? <span className="opacity-90">{creditEstimate.label}</span> : null}
              </PlainButton>
              )}
            </div>
            {weekPreview && !runBusy ? (
              <p data-testid="usage-cost-hint" className="mt-1 text-right text-xs text-stage-muted">
                {weekPreview.charAt(0).toUpperCase() + weekPreview.slice(1)}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
      <PortHandle
        kind={output}
        type="source"
        id={output}
        label={OUTPUT_PORT_NAME[output]}
        connected={edges.some(edge => edge.source === id)}
        onUnplug={() => unplugPort(id, output, 'source')}
      />
    </div>
  )
}

const nodeTypes = {
  prompt: NodeFace,
  uploadImage: NodeFace,
  uploadVideo: NodeFace,
  imageGen: NodeFace,
  videoGen: NodeFace,
  upscale: NodeFace,
  reframe: NodeFace,
  removeBgImage: NodeFace,
  removeBgVideo: NodeFace,
}

let nodeSeq = 0
function nextNodeId(kind: PowerNodeKind, existingIds: Iterable<string>) {
  const taken = new Set(existingIds)
  let id = ''
  do {
    nodeSeq += 1
    id = `${kind}-${nodeSeq}`
  } while (taken.has(id))
  return id
}

function starter(catalogId: string, id: string, position: { x: number; y: number }): PowerStudioNode {
  const entry = findCatalogEntry(catalogId)!
  const data = createDataFromCatalogEntry(entry)
  if (entry.boxKind === 'imageGen' && entry.modelId && isGptImageModelId(entry.modelId)) {
    data.options = { quality: 'medium', size: '1:1' }
  }
  return { id, type: entry.boxKind, position, data }
}

const INITIAL_NODES: PowerStudioNode[] = [
  starter('tool-prompt', 'prompt-1', { x: 40, y: 120 }),
  starter(`image-${DEFAULT_GPT_IMAGE_MODEL}`, 'imageGen-1', { x: 340, y: 80 }),
  starter('video-seedance-2-5-frames', 'videoGen-1', { x: 680, y: 140 }),
]

const INITIAL_EDGES: Edge[] = [
  {
    id: 'e-prompt-image',
    source: 'prompt-1',
    target: 'imageGen-1',
    sourceHandle: 'text',
    targetHandle: 'text',
  },
]

function VideoOptionFields({
  modelId,
  options,
  onChange,
  promote1080,
  hasStartFrame,
  lockRatio,
  editing = false,
}: {
  modelId: string
  options: Record<string, PowerNodeOptionValue>
  onChange: (key: string, value: PowerNodeOptionValue) => void
  promote1080?: { label: string; busy: boolean; onClick: () => void } | null
  hasStartFrame: boolean
  lockRatio: boolean
  /** An edit takes the clip's own length and shape (ENG-1155). */
  editing?: boolean
}) {
  if (!(modelId in AI_VIDEO_MODELS)) return null
  const specs = AI_VIDEO_MODELS[modelId as ModelId].options as Record<
    string,
    {
      label: string
      type: string
      choices?: readonly string[]
      labels?: Record<string, string> | readonly string[]
      min?: number
      max?: number
      step?: number
      default?: PowerNodeOptionValue
      suffix?: string
    }
  >

  return (
    <div className="grid gap-3">
      {Object.entries(specs).map(([key, spec]) => {
        if (key === 'duration' && isGenjutsuModel(modelId)) return null
        if (editing && (key === 'duration' || key === 'ratio')) return null
        if (hideCanvasVideoSetting(modelId, key, spec, hasStartFrame)) return null
        const value = lockRatio && key === 'ratio' ? 'adaptive' : (options[key] ?? spec.default)
        if (spec.type === 'boolean') {
          return (
            <label key={key} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">{spec.label}</span>
              <input
                type="checkbox"
                aria-label={spec.label}
                className="h-4 w-4 accent-primary"
                checked={Boolean(value)}
                onChange={event => onChange(key, event.target.checked)}
              />
            </label>
          )
        }
        if (spec.type === 'range' && typeof spec.min === 'number' && typeof spec.max === 'number') {
          const step = spec.step ?? 1
          const current =
            typeof value === 'number' ? value : Number(spec.default ?? spec.min)
          // Videos quantity is only 1–2 — buttons beat a tiny slider.
          if (key === 'quantity') {
            const choices: number[] = []
            for (let n = spec.min; n <= spec.max + 1e-9; n += step) {
              choices.push(Math.round(n * 1000) / 1000)
            }
            return (
              <div key={key} className="grid gap-1 text-sm">
                <span className="text-muted-foreground">{spec.label}</span>
                <div role="group" aria-label={spec.label} className="flex gap-1.5">
                  {choices.map(n => (
                    <PlainButton
                      key={n}
                      type="button"
                      aria-pressed={current === n}
                      className={cn(
                        'flex-1 rounded-control border px-2 py-1.5 text-sm font-medium transition-colors',
                        current === n
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-background text-muted-foreground hover:bg-muted',
                      )}
                      onClick={() => onChange(key, n)}
                    >
                      {n}
                      {spec.suffix ?? ''}
                    </PlainButton>
                  ))}
                </div>
              </div>
            )
          }
          return (
            <label key={key} className="grid gap-1 text-sm">
              <span className="text-muted-foreground">
                {spec.label}
                {typeof value === 'number' ? ` · ${value}${spec.suffix ?? ''}` : ''}
              </span>
              <input
                type="range"
                aria-label={spec.label}
                className="w-full accent-primary"
                min={spec.min}
                max={spec.max}
                step={step}
                value={current}
                onChange={event => onChange(key, Number(event.target.value))}
              />
            </label>
          )
        }
        if (spec.choices) {
          const choiceLabels = Array.isArray(spec.labels)
            ? null
            : (spec.labels as Record<string, string> | undefined)
          const isSeedance25Resolution = key === 'resolution' && modelId === 'seedance-2-5'
          const choices = isSeedance25Resolution
            ? SEEDANCE_25_CANVAS_RESOLUTIONS.map(item => item.value)
            : [...spec.choices]
          const labelFor = (choice: string, index: number) => {
            if (isSeedance25Resolution) {
              return (
                SEEDANCE_25_CANVAS_RESOLUTIONS.find(item => item.value === choice)?.label ?? choice
              )
            }
            if (lockRatio && key === 'ratio' && choice === 'adaptive') return 'Adaptive'
            return (
              canvasSettingChoiceLabel(key, choice) ??
              choiceLabels?.[choice] ??
              (Array.isArray(spec.labels) ? spec.labels[index] : undefined) ??
              choice
            )
          }
          const selectValue = isSeedance25Resolution
            ? choices.includes(String(value))
              ? String(value)
              : '480p'
            : String(value ?? '')
          return (
            <label key={key} className="grid gap-1 text-sm">
              <span className="text-muted-foreground">{spec.label}</span>
              <select
                aria-label={spec.label}
                className={fieldClass}
                value={lockRatio && key === 'ratio' ? 'adaptive' : selectValue}
                onChange={event => onChange(key, event.target.value)}
                disabled={
                  (lockRatio && key === 'ratio') ||
                  (!isSeedance25Resolution && spec.choices.length <= 1)
                }
              >
                {choices.map((choice, index) => (
                  <option key={choice} value={choice}>
                    {labelFor(choice, index)}
                  </option>
                ))}
              </select>
              {lockRatio && key === 'ratio' ? (
                <span className="text-xs text-muted-foreground">Shape follows the frame.</span>
              ) : null}
              {isSeedance25Resolution ? (
                <span className="text-xs text-muted-foreground">
                  480p is a quick draft. You can turn a finished draft into 1080p later and keep the same take.
                </span>
              ) : null}
              {isSeedance25Resolution && promote1080 ? (
                <PlainButton
                  type="button"
                  className="mt-1 inline-flex items-center justify-center rounded-control border border-input bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  disabled={promote1080.busy}
                  onClick={promote1080.onClick}
                >
                  {promote1080.busy ? 'Starting 1080p…' : promote1080.label}
                </PlainButton>
              ) : null}
            </label>
          )
        }
        return null
      })}
      {modelId === 'genjutsu-restyle' ? (
        <div className="grid gap-1">
          <span className="text-sm text-muted-foreground">Style</span>
          <GenjutsuStyleGrid
            selectedId={typeof options.presetId === 'string' ? options.presetId : GENJUTSU_RESTYLE_STYLES[0].id}
            onSelect={id => onChange('presetId', id)}
          />
        </div>
      ) : null}
      {modelId === 'kling-3-0-motion' ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">Duration</span>
          <span className="text-xs text-muted-foreground">follows the motion video</span>
        </div>
      ) : null}
    </div>
  )
}

function ImageOptionFields({
  modelId,
  options,
  onChange,
}: {
  modelId: string
  options: Record<string, PowerNodeOptionValue>
  onChange: (key: string, value: PowerNodeOptionValue) => void
}) {
  if (!(modelId in AI_IMAGE_MODELS)) return null
  const nano = modelId === 'nano-banana-pro' || modelId === 'nano-banana-flash'
  if (isGptImageModelId(modelId) || nano) {
    return (
      <div className="grid gap-3">
        {isGptImageModelId(modelId) ? (
          <label className="grid gap-1 text-sm">
            <span className="text-muted-foreground">Quality</span>
            <select
              aria-label="Quality"
              className={fieldClass}
              value={String(options.quality ?? 'medium')}
              onChange={event => onChange('quality', event.target.value)}
            >
              {Object.entries(GPT_IMAGE_2_QUALITIES).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Size</span>
          <select
            aria-label="Size"
            className={fieldClass}
            value={String(options.size ?? '1:1')}
            onChange={event => onChange('size', event.target.value)}
          >
            {Object.entries(GPT_IMAGE_2_SIZES).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
    )
  }
  return (
    <p className="text-sm text-muted-foreground">{AI_IMAGE_MODELS[modelId as ImageModelId].description}</p>
  )
}

const PRODUCT_SIZE_FIELDS = [
  { key: 'heightCm', label: 'Height' },
  { key: 'widthCm', label: 'Width' },
  { key: 'depthCm', label: 'Depth' },
] as const

/** ENG-1188 — the product's real size for the Scale chart: read from the page, always editable. */
function ProductSizeFields({
  size,
  missing,
  onChange,
}: {
  size: ProductSize | null
  missing: boolean
  onChange: (size: ProductSize | null) => void
}) {
  const note = missing
    ? 'We could not find the size on that page. Type it in cm.'
    : size?.source === 'text'
      ? 'Read from the page. Check it.'
      : size?.source === 'photo'
        ? 'Read from a size photo on the page. Check it.'
        : size
          ? 'Typed by you.'
          : 'Paste the product page, or type the size in cm.'
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="type-label-sm mb-1.5 text-muted-foreground">Product size (cm)</legend>
      <div className="grid grid-cols-3 gap-2">
        {PRODUCT_SIZE_FIELDS.map(field => (
          <label key={field.key} className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-muted-foreground">{field.label}</span>
            <input
              type="number"
              inputMode="decimal"
              min={0.5}
              max={500}
              step={0.1}
              aria-label={`Product ${field.label.toLowerCase()} in cm`}
              value={size?.[field.key] ?? ''}
              onChange={event => {
                const value = event.target.valueAsNumber
                const next: ProductSize = {
                  heightCm: size?.heightCm ?? null,
                  widthCm: size?.widthCm ?? null,
                  depthCm: size?.depthCm ?? null,
                  source: 'user',
                  [field.key]: Number.isFinite(value) && value > 0 ? value : null,
                }
                onChange(next.heightCm === null && next.widthCm === null && next.depthCm === null ? null : next)
              }}
              className="w-full min-w-0 rounded-control border border-input bg-background px-2.5 py-2 text-sm"
            />
          </label>
        ))}
      </div>
      <p className={missing ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>{note}</p>
    </fieldset>
  )
}

const UPLOAD_PRODUCT_PHOTO_INSTEAD = 'Upload a product photo instead.'

function UgcFillPanel({
  nodes,
  onPatch,
}: {
  nodes: PowerStudioNode[]
  onPatch: (id: string, patch: Partial<PowerNodeData>) => void
}) {
  const personNode = nodes.find(node => node.id === 'uploadImage-person')
  const productNode = nodes.find(node => node.id === 'uploadImage-product')
  const legacyVideo = personNode
    ? undefined
    : (nodes.find(node => node.id === 'uploadVideo-ugc') ??
      nodes.find(node => node.data.kind === 'uploadVideo'))
  const slot1 = personNode ?? productNode
  const slot1Role = personNode || !productNode ? 'person' : 'product'
  const prompt = nodes.find(node => node.id === 'prompt-ugc') ?? nodes.find(node => node.data.kind === 'prompt')
  const [uploading, setUploading] = useState<'person' | 'product' | 'video' | null>(null)
  const [pageUrl, setPageUrl] = useState('')
  const [reading, setReading] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)
  const [sizeMissing, setSizeMissing] = useState(false)

  async function addImage(target: PowerStudioNode | undefined, slot: 'person' | 'product', file: File) {
    if (!target) return
    setUploading(slot)
    const uploaded = await uploadImageReference(file)
    setUploading(null)
    if (!uploaded.ok) {
      onPatch(target.id, { uploadError: file.name, status: 'error', previewUrl: null })
      toast.error(uploaded.message)
      return
    }
    onPatch(target.id, { previewUrl: uploaded.url, status: 'done', uploadError: null })
  }

  async function addVideo(file: File) {
    if (!legacyVideo) return
    setUploading('video')
    try {
      const uploaded = await uploadVideoReferenceFile(file, 'video')
      const previewUrl = await signedReviewUrl(uploaded.url)
      onPatch(legacyVideo.id, { previewUrl, status: 'done', durationSec: null, uploadError: null })
      void readVideoDurationSecFromFile(file).then(durationSec => {
        if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0) return
        onPatch(legacyVideo.id, { durationSec })
      })
    } catch (error) {
      onPatch(legacyVideo.id, { uploadError: file.name, status: 'error', previewUrl: null })
      toast.error(error instanceof Error ? error.message : 'Video upload failed')
    } finally {
      setUploading(null)
    }
  }

  function useSamples() {
    if (legacyVideo) onPatch(legacyVideo.id, { previewUrl: UGC_SAMPLE_PERSON_URL, status: 'done' })
  }

  // ENG-1376 — a link that cannot be read is a new product too: the last product's photo must not stay
  // and be made into this ad. Same rule as a read page with no photo (ENG-1194).
  function failRead(message: string) {
    if (productNode?.data.previewUrl) onPatch(productNode.id, { previewUrl: null, status: 'idle' })
    // The reader's own "blocked" reason already ends with the same advice; never say it twice.
    setPageError(message.includes(UPLOAD_PRODUCT_PHOTO_INSTEAD) ? message : `${message} ${UPLOAD_PRODUCT_PHOTO_INSTEAD}`)
  }

  async function readPage() {
    setReading(true)
    setPageError(null)
    try {
      const response = await fetch('/api/ai-videos/ugc-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: pageUrl.trim() }),
      })
      const body = (await response.json().catch(() => null)) as {
        error?: string
        brief?: UgcAdBrief
        productPhotoUrl?: string | null
        productPhotoError?: string | null
        productSize?: ProductSize | null
      } | null
      if (!response.ok || !body?.brief) {
        failRead(body?.error || 'That page could not be read.')
        return
      }
      const productSize = body.productSize ?? null
      const productName = typeof body.brief.productName === 'string'
        ? body.brief.productName.replace(/\s+/g, ' ').trim().slice(0, 120)
        : ''
      if (productNode) {
        const options = withProductSizeOptions(productNode.data.options, productSize)
        // The Scale chart picks worn vs floor from the name. A backpack with no name stands on the floor.
        if (productName) options.productName = productName
        // ENG-1194 — a link with no photo clears the last product's, so the ad is never made with the wrong item.
        onPatch(productNode.id, body.productPhotoUrl
          ? { previewUrl: body.productPhotoUrl, status: 'done', options }
          : { previewUrl: null, status: 'idle', options })
        setSizeMissing(!productSize)
      }
      if (productName) {
        const chart = nodes.find(node => node.data.catalogId === SCALE_CHART_CATALOG_ID)
        if (chart) onPatch(chart.id, { options: { ...chart.data.options, productName } })
      }
      if (!body.productPhotoUrl) {
        setPageError(body.productPhotoError || 'This page has no product photo we can save. Upload a product photo instead.')
      }
      if (prompt && body.brief.prompt) onPatch(prompt.id, { text: body.brief.prompt })
    } catch {
      failRead('That page could not be read.')
    } finally {
      setReading(false)
    }
  }

  return (
    <div className="flex flex-col gap-5 px-6 py-4">
      <p className="text-sm text-muted-foreground">
        Add these and the canvas fills in. Nothing runs yet.
      </p>
      {legacyVideo ? (
        <PlainButton type="button" className="type-label-sm w-fit text-primary hover:underline" onClick={useSamples}>
          Try it with sample photos →
        </PlainButton>
      ) : null}

      <PhotoSlot
        index="1"
        title={slot1Role === 'person' ? 'Your person' : 'Your product'}
        required
        inputLabel={slot1Role === 'person' ? 'Upload image of the person' : 'Upload image of the product'}
        hint={slot1Role === 'person' ? 'A clear, front-facing photo works best.' : 'A plain background works best.'}
        goesTo="Goes into the UGC clip."
        accept={`image/jpeg,image/png,image/webp,image/*,${HEIC_ACCEPT}`}
        emptyLabel={slot1Role === 'person' ? 'Add a photo of the person' : 'Add a product photo'}
        previewUrl={slot1?.data.previewUrl ?? null}
        uploadError={slot1?.data.uploadError ?? null}
        busy={uploading === slot1Role}
        onFile={file => void addImage(slot1, slot1Role, file)}
      />
      {legacyVideo ? (
        <PhotoSlot
          index="2"
          title="Upload video"
          hint="Drop a clip into the graph."
          goesTo="Goes into the UGC clip."
          accept="video/mp4,video/quicktime,video/*"
          emptyLabel="Drop video here"
          previewUrl={legacyVideo.data.previewUrl ?? null}
          uploadError={legacyVideo.data.uploadError ?? null}
          busy={uploading === 'video'}
          onFile={file => void addVideo(file)}
        />
      ) : (
        <PhotoSlot
          index="2"
          title="Your product"
          required
          inputLabel="Upload image of the product"
          hint="A plain background works best."
          goesTo="Goes into the UGC clip."
          accept={`image/jpeg,image/png,image/webp,image/*,${HEIC_ACCEPT}`}
          emptyLabel="Add a product photo"
          previewUrl={productNode?.data.previewUrl ?? null}
          uploadError={productNode?.data.uploadError ?? null}
          busy={uploading === 'product'}
          onFile={file => void addImage(productNode, 'product', file)}
        />
      )}

      <div className="flex flex-col gap-1.5">
        <span className="type-label-sm text-muted-foreground">Or paste a product page</span>
        <div className="flex gap-2">
          <input
            aria-label="Product page link"
            value={pageUrl}
            onChange={event => setPageUrl(event.target.value)}
            placeholder="Product page link"
            className="min-w-0 flex-1 rounded-control border border-input bg-background px-2.5 py-2 text-sm placeholder:text-placeholder"
          />
          <PlainButton
            type="button"
            className="type-label-sm shrink-0 rounded-control border border-input px-3 hover:bg-muted"
            disabled={reading || !pageUrl.trim()}
            onClick={() => void readPage()}
          >
            {reading ? 'Reading…' : 'Read'}
          </PlainButton>
        </div>
        {pageError ? <p className="text-xs text-destructive">{pageError}</p> : null}
      </div>

      {productNode ? (
        <ProductSizeFields
          size={productSizeFromOptions(productNode.data.options)}
          missing={sizeMissing}
          onChange={size => {
            setSizeMissing(false)
            onPatch(productNode.id, { options: withProductSizeOptions(productNode.data.options, size) })
          }}
        />
      ) : null}

      <div className="flex flex-col gap-1.5">
        <label className="flex flex-col gap-1.5">
          <span className="flex items-center justify-between gap-2">
            <span className="type-label-sm text-foreground">
              <StepNumber n="3" /> What happens
            </span>
            <span className="text-xs text-muted-foreground">Suggested</span>
          </span>
          <textarea
            aria-label="What happens"
            value={prompt?.data.text ?? ''}
            rows={5}
            placeholder={UGC_SUGGESTED_PROMPT}
            onChange={event => {
              if (prompt) onPatch(prompt.id, { text: event.target.value })
            }}
            className="w-full resize-none rounded-control border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-placeholder"
          />
        </label>
        {prompt && !prompt.data.text.trim() ? (
          <PlainButton
            type="button"
            className="type-label-sm w-fit text-primary hover:underline"
            onClick={() => onPatch(prompt.id, { text: UGC_SUGGESTED_PROMPT })}
          >
            Use this suggestion
          </PlainButton>
        ) : (
          <span className="text-xs text-muted-foreground">This is the prompt on the canvas.</span>
        )}
      </div>
    </div>
  )
}

function StepNumber({ n }: { n: string }) {
  return (
    <span
      aria-hidden
      className="mr-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
    >
      {n}
    </span>
  )
}

function PhotoSlot({
  index,
  title,
  required = false,
  hint,
  goesTo,
  accept,
  emptyLabel,
  previewUrl,
  uploadError,
  busy,
  onFile,
  inputLabel,
}: {
  index: string
  title: string
  hint: string
  goesTo: string
  accept: string
  emptyLabel: string
  previewUrl: string | null
  uploadError: string | null
  busy: boolean
  onFile: (file: File) => void
  inputLabel?: string
  required?: boolean
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex items-center justify-between gap-2">
        <span className="type-label-sm text-foreground">
          <StepNumber n={index} />
          {title}
        </span>
        {required ? <span className="text-xs text-muted-foreground">Required</span> : null}
      </p>
      <label className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-card border border-dashed border-input px-3 py-3 text-center hover:bg-muted">
        {previewUrl ? (
          previewUrl.includes('.mp4') ? (
            <video src={previewUrl} muted playsInline className="h-24 w-full rounded-control object-cover" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewUrl} alt="" className="h-24 w-full rounded-control object-cover" />
          )
        ) : (
          <>
            <Upload className="h-4 w-4 text-muted-foreground" aria-hidden />
            <span className="text-sm text-foreground">
              {busy ? 'Adding…' : uploadError ? `Couldn't upload ${uploadError}` : emptyLabel}
            </span>
          </>
        )}
        <input
          type="file"
          accept={accept}
          className="sr-only"
          aria-label={inputLabel ?? title}
          onChange={event => {
            const file = event.target.files?.[0]
            if (file) onFile(file)
            event.target.value = ''
          }}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        {hint} {goesTo}
      </p>
    </div>
  )
}

function ContextMenu({
  point,
  onAdd,
  onClose,
}: {
  point: { x: number; y: number }
  onAdd: (entry: CatalogEntry) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function onDoc(event: MouseEvent) {
      if (!ref.current?.contains(event.target as globalThis.Node)) onClose()
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [onClose])

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Add to canvas"
      className="absolute z-50 max-h-80 w-56 overflow-y-auto rounded-card border border-border bg-background p-1 shadow-md"
      style={{ left: point.x, top: point.y }}
    >
      {(['tools', 'image', 'video'] as CatalogCategory[]).map(cat => (
        <div key={cat} className="mb-1">
          <p className="px-2 py-1 text-xs font-semibold text-muted-foreground">
            {CATALOG_CATEGORY_LABEL[cat]}
          </p>
          {catalogByCategory(cat).map(entry => (
            <PlainButton
              key={entry.id}
              type="button"
              role="menuitem"
              className="w-full rounded px-2 py-1.5 text-left text-sm text-foreground hover:bg-muted"
              onClick={() => {
                onAdd(entry)
                onClose()
              }}
            >
              {entry.title}
            </PlainButton>
          ))}
        </div>
      ))}
    </div>
  )
}

function isPortKind(value: string | null | undefined): value is PortKind {
  return value === 'text' || value === 'image' || value === 'video'
}

function isConnectableHandle(value: string | null | undefined): value is string {
  return isPortKind(value) || isReferenceHandle(value) || value === REMOVE_BG_MEDIA_HANDLE
}

/** Resolve which source kinds the add-source menu should offer for this handle. */
function acceptKindsForHandle(handleId: string, targetData: PowerNodeData | undefined): PortKind[] {
  if (isPortKind(handleId) && handleId === 'text') return ['text']
  if (handleId === 'image') return ['image']
  if (handleId === 'video') return ['video']
  if (handleId === REMOVE_BG_MEDIA_HANDLE) return ['image', 'video']
  if (isReferenceHandle(handleId) && targetData) {
    const port = runRequirementsFor(targetData).inputs.find(item => item.id === handleId)
    if (port) return port.accept
    return targetData.kind === 'imageGen' ? ['image'] : ['image', 'video']
  }
  return isPortKind(handleId) ? [handleId] : ['image']
}

/** ENG-1495 — the same Remove background block as the other media kind, its old cut-outs cleared. */
export function switchRemoveBgKind(node: PowerStudioNode, kind: 'removeBgImage' | 'removeBgVideo'): PowerStudioNode {
  return {
    ...node,
    type: kind,
    data: {
      ...node.data,
      kind,
      status: 'idle',
      previewUrl: null,
      generationId: null,
      outputVersions: [],
      outputRuns: [],
      activeOutputRunId: null,
      runProblem: null,
    },
  }
}

/** Pick the target handle on a new cube when wiring from a source output kind. */
function targetHandleForIncoming(data: PowerNodeData, sourceOut: PortKind): string | null {
  const inputs = runRequirementsFor(data).inputs
  if (sourceOut === 'text') return inputs.find(port => port.id === 'text')?.id ?? null
  const match = inputs.find(port => port.accept.includes(sourceOut))
  return match?.id ?? null
}

/** When a wire is dropped on empty canvas, open the add menu for that handle. */
export function portMenuFromConnectEnd(connectionState: {
  fromHandle: { nodeId: string; id?: string | null; type: 'source' | 'target' } | null
  toHandle: unknown
}): { nodeId: string; handleId: string; mode: 'add-source' | 'add-target' } | null {
  if (connectionState.toHandle || !connectionState.fromHandle) return null
  const handleId = connectionState.fromHandle.id
  if (!isConnectableHandle(handleId)) return null
  return {
    nodeId: connectionState.fromHandle.nodeId,
    handleId,
    mode: connectionState.fromHandle.type === 'target' ? 'add-source' : 'add-target',
  }
}

function clientPointFromEvent(event: MouseEvent | TouchEvent): { x: number; y: number } {
  if ('changedTouches' in event && event.changedTouches[0]) {
    return { x: event.changedTouches[0].clientX, y: event.changedTouches[0].clientY }
  }
  const mouse = event as MouseEvent
  return { x: mouse.clientX, y: mouse.clientY }
}

/** Weave-style picker: Tools / Image / Video, then expand valid options for this wire. */
function PortAddMenu({
  point,
  handleId,
  mode,
  accept,
  onPick,
  onClose,
}: {
  point: { x: number; y: number }
  handleId: string
  mode: 'add-source' | 'add-target'
  accept: PortKind[]
  onPick: (entry: CatalogEntry) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const validEntries = useMemo(() => {
    if (mode === 'add-source') return catalogEntriesForAcceptedPorts(accept)
    // add-target: dragging from a source — filter receivers by that output kind
    const out = accept[0]
    return out ? catalogEntriesThatAcceptPort(out) : []
  }, [mode, accept])
  const byCategory = useMemo(() => {
    const groups: Record<CatalogCategory, CatalogEntry[]> = { tools: [], image: [], video: [] }
    for (const entry of validEntries) groups[entry.category].push(entry)
    return groups
  }, [validEntries])
  const firstWithOptions =
    (['tools', 'image', 'video'] as CatalogCategory[]).find(item => byCategory[item].length > 0) ??
    'tools'
  const [expanded, setExpanded] = useState<CatalogCategory>(firstWithOptions)

  useEffect(() => {
    function onDoc(event: MouseEvent) {
      if (!ref.current?.contains(event.target as globalThis.Node)) onClose()
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [onClose])

  const portLabel = isReferenceHandle(handleId)
    ? 'reference'
    : isPortKind(handleId)
      ? handleId
      : 'port'
  const heading = mode === 'add-source' ? `Add ${portLabel} source` : `Add ${portLabel} receiver`
  const options = byCategory[expanded]

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={heading}
      className="absolute z-50 flex max-h-96 overflow-hidden rounded-card border border-border bg-background shadow-md"
      style={{ left: point.x, top: point.y }}
    >
      <div
        className="flex w-24 shrink-0 flex-col gap-0.5 border-r border-border p-1"
        role="tablist"
        aria-label="Add menu categories"
      >
        {(['tools', 'image', 'video'] as CatalogCategory[]).map(item => {
          const count = byCategory[item].length
          const selected = expanded === item
          return (
            <PlainButton
              key={item}
              type="button"
              role="tab"
              aria-selected={selected}
              disabled={count === 0}
              className={cn(
                'rounded-control px-1.5 py-1.5 text-left text-xs font-medium leading-tight',
                selected ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60',
                count === 0 && 'cursor-not-allowed opacity-40 hover:bg-transparent',
              )}
              onClick={() => {
                if (count > 0) setExpanded(item)
              }}
            >
              <span className="block">{CATALOG_CATEGORY_LABEL[item]}</span>
              <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                {count === 0 ? 'None for this port' : `${count} option${count === 1 ? '' : 's'}`}
              </span>
            </PlainButton>
          )
        })}
      </div>
      <div className="flex w-48 flex-col">
        <div className="border-b border-border px-2 py-1.5">
          <p className="text-xs font-semibold text-foreground">
            {expanded === 'tools' ? 'Tools' : expanded === 'image' ? 'Image models' : 'Video models'}
          </p>
          <p className="text-xs text-muted-foreground">
            {mode === 'add-source'
              ? `Valid ${portLabel} sources`
              : `Blocks that accept ${portLabel}`}
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1" role="listbox" aria-label={`${expanded} options`}>
          {options.length === 0 ? (
            <p className="px-1.5 py-2 text-xs text-muted-foreground">No options in this category</p>
          ) : (
            options.map(entry => (
              <PlainButton
                key={entry.id}
                type="button"
                role="option"
                className="flex w-full flex-col rounded px-1.5 py-1 text-left hover:bg-muted"
                onClick={() => {
                  onPick(entry)
                  onClose()
                }}
              >
                <span className="text-xs leading-snug text-foreground">{entry.title}</span>
                {entry.provider ? (
                  <span className="text-xs text-muted-foreground">{entry.provider}</span>
                ) : entry.subtitle ? (
                  <span className="line-clamp-1 text-xs text-muted-foreground">{entry.subtitle}</span>
                ) : null}
              </PlainButton>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

/** How far a paste starts from the copied blocks before it looks for open space. */
const PASTE_NUDGE = 40

/** Blocks snap to this grid when dragged, so they line up without guides. */
const SNAP_GRID: [number, number] = [GRID_STEP, GRID_STEP]

/** Barely-there dots on the snap points, so the grid blocks line up to is visible without competing with them. */
const STAGE_GRID_DOT_COLOR = 'hsl(var(--stage-foreground) / 0.08)'

function mod(value: number, step: number) {
  return ((value % step) + step) % step
}

/**
 * Faint dots on the 20px snap grid, drawn in screen space so they pan and zoom with the canvas.
 * React Flow's dot background puts a 1px circle on the pattern tile edge and clips it, so an
 * 8% dot vanishes at normal zoom. This circle sits inside the tile, centered on the snap point.
 */
function StageDotGrid() {
  const { x, y, zoom } = useViewport()
  const patternId = `stage-dots-${useId().replace(/:/g, '')}`
  const radius = zoom
  const gap = GRID_STEP * zoom || 1
  const originX = mod(x - radius, gap)
  const originY = mod(y - radius, gap)
  return (
    <svg className="pointer-events-none absolute inset-0 z-0" aria-hidden width="100%" height="100%">
      <pattern
        id={patternId}
        x={originX}
        y={originY}
        width={gap}
        height={gap}
        patternUnits="userSpaceOnUse"
      >
        <circle cx={radius} cy={radius} r={radius} fill={STAGE_GRID_DOT_COLOR} />
      </pattern>
      <rect width="100%" height="100%" fill={`url(#${patternId})`} />
    </svg>
  )
}

/** React Flow paints its zoom buttons from these variables, so set them to the stage tokens. */
const STAGE_CONTROLS_STYLE = {
  '--xy-controls-button-background-color': 'hsl(var(--stage-card))',
  '--xy-controls-button-background-color-hover': 'hsl(var(--stage-deep))',
  '--xy-controls-button-color': 'hsl(var(--stage-foreground))',
  '--xy-controls-button-color-hover': 'hsl(var(--stage-foreground))',
  '--xy-controls-button-border-color': 'hsl(var(--stage-foreground) / 0.12)',
  '--xy-controls-box-shadow': 'none',
} as CSSProperties

/** Once React Flow has measured the blocks, push any that overlap apart and refit the view. */
function TidyOverlapsOnce({
  onMove,
}: {
  onMove: (positions: Map<string, { x: number; y: number }>) => void
}) {
  const api = useReactFlow()
  const initialized = useNodesInitialized()
  const done = useRef(false)
  useEffect(() => {
    if (!initialized || done.current) return
    done.current = true
    const next = resolveBlockOverlaps(api.getNodes())
    if (!next) return
    onMove(next)
    window.requestAnimationFrame(() => void api.fitView(FIT_VIEW_OPTIONS))
  }, [api, initialized, onMove])
  return null
}

/** Alignment guides while a block is dragged, drawn in canvas coordinates; 1px at any zoom. */
function AlignmentGuides({ guides }: { guides: Guide[] }) {
  const { zoom } = useViewport()
  if (guides.length === 0) return null
  const thin = 1 / zoom
  return (
    <ViewportPortal>
      {guides.map(guide => (
        <div key={guide.axis} className="pointer-events-none absolute left-0 top-0" aria-hidden>
          <div
            className="absolute bg-stage-accent"
            style={
              guide.axis === 'x'
                ? { left: guide.at - thin / 2, top: guide.from, width: thin, height: guide.to - guide.from }
                : { top: guide.at - thin / 2, left: guide.from, height: thin, width: guide.to - guide.from }
            }
          />
          <span
            className="absolute whitespace-nowrap rounded-sm bg-stage-accent px-1 text-stage-foreground"
            style={{
              fontSize: 11 / zoom,
              left: guide.axis === 'x' ? guide.at + 4 / zoom : guide.from,
              top: guide.axis === 'x' ? guide.from : guide.at - 18 / zoom,
            }}
          >
            {guide.label}
          </span>
        </div>
      ))}
    </ViewportPortal>
  )
}

type FlowApi = {
  screenToFlowPosition: (p: { x: number; y: number }) => { x: number; y: number }
  centreOn: (p: { x: number; y: number }) => void
}

function FlowPositionCapture({
  flowApiRef,
}: {
  flowApiRef: MutableRefObject<FlowApi | null>
}) {
  const api = useReactFlow()
  useEffect(() => {
    flowApiRef.current = {
      screenToFlowPosition: point => api.screenToFlowPosition(point),
      // Pan without changing the zoom the user picked.
      centreOn: point => void api.setCenter?.(point.x, point.y, { zoom: api.getZoom?.() ?? 1, duration: 300 }),
    }
  }, [api, flowApiRef])
  return null
}

export function PowerStudioCanvas({
  initialNodes,
  initialEdges,
  onGraphChange,
  onVideoJobsStarted,
  templateId = null,
  hideRail = false,
  boardSync = null,
  onRequestRun,
  catalogAdd = null,
  runRequest = null,
}: {
  initialNodes?: PowerStudioNode[]
  initialEdges?: Edge[]
  onGraphChange?: (nodes: PowerStudioNode[], edges: Edge[]) => void
  /** Fired when a video start returns ids after this canvas has gone away, so they are still saved. */
  onVideoJobsStarted?: (nodeId: string, generationIds: string[]) => void
  templateId?: string | null
  /** Extend draws its own fill-in rail, so the catalog rail stays off. */
  hideRail?: boolean
  /** Push clip, prompt, and length into the existing blocks without moving them. */
  boardSync?: {
    token: string
    patches: Array<{ id: string; data: Partial<PowerNodeData> }>
    /** Library clip only. A duration or prompt change must not rewrite the upload. */
    clipToken?: string
    clipPatch?: { id: string; data: Partial<PowerNodeData> } | null
  } | null
  /** When set, Run on a block uses this instead of starting a generation. */
  onRequestRun?: () => void
  /** Add blocks tab: place this catalog entry on the board. */
  catalogAdd?: { token: number; entry: CatalogEntry } | null
  /** Extend's left Run Model. Token 0 does not start a job. */
  runRequest?: { token: number } | null
} = {}) {
  const moreUsage = useMoreUsageLink()
  const [nodes, setNodes] = useState<PowerStudioNode[]>(initialNodes ?? INITIAL_NODES)
  const [edges, setEdges] = useState<Edge[]>(initialEdges ?? INITIAL_EDGES)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [category, setCategory] = useState<CatalogCategory>('image')
  const [fillTab, setFillTab] = useState<'fill' | 'blocks'>('fill')
  /** Wide panel stays open after a rail click, even while a block stays selected. */
  const [railPinnedOpen, setRailPinnedOpen] = useState(false)
  const { balance, refresh: refreshBalance } = useCreditBalance()
  /** ENG-1494 — undo/redo boards. `quiet` marks a change that is not a step of its own. */
  const historyRef = useRef<{
    past: CanvasSnapshot[]
    future: CanvasSnapshot[]
    last: (CanvasSnapshot & { key: string }) | null
    quiet: boolean
  }>({ past: [], future: [], last: null, quiet: false })
  // Automatic tidy-ups after a block lands are part of the step that added it.
  const moveBlocks = useCallback((positions: Map<string, { x: number; y: number }>) => {
    historyRef.current.quiet = true
    setNodes(prev => prev.map(node => {
      const position = positions.get(node.id)
      return position ? { ...node, position } : node
    }))
  }, [])
  // Runs before the tidy-up effect below, so a block's landing move never swallows its own step.
  useEffect(() => {
    const history = historyRef.current
    // A drag is one step, recorded when the block is let go.
    if (nodes.some(node => node.dragging)) return
    const last = history.last
    const key = layoutKey(nodes, edges)
    history.last = { nodes, edges, key }
    if (!last || key === last.key) return
    // `quiet` waits for the layout change it was set for, which may land a render later.
    if (history.quiet) {
      history.quiet = false
      return
    }
    history.past = [...history.past.slice(1 - HISTORY_LIMIT), { nodes: last.nodes, edges: last.edges }]
    history.future = []
  }, [nodes, edges])

  /** Blocks added by hand whose real size is not known yet; once measured, they move clear of others. */
  const unsettledRef = useRef(new Set<string>())
  // ENG-1190 — the Character lock whose questions are open; its panel Run button stays hidden meanwhile.
  const [lockQuestionsOpenId, setLockQuestionsOpenId] = useState<string | null>(null)
  const setLockQuestionsOpenFor = useCallback(
    (id: string) => (open: boolean) =>
      setLockQuestionsOpenId(current => (open ? id : current === id ? null : current)),
    [],
  )
  useEffect(() => {
    if (unsettledRef.current.size === 0) return
    const { moves, settled } = settleNewBlocks(nodes, unsettledRef.current)
    for (const id of settled) unsettledRef.current.delete(id)
    if (moves.size > 0) moveBlocks(moves)
  }, [nodes, moveBlocks])
  const [shortfall, setShortfall] = useState<{ name: string; required: number; draft: number | null } | null>(null)
  const [promoting1080, setPromoting1080] = useState(false)
  const [menu, setMenu] = useState<{ screen: { x: number; y: number }; flow: { x: number; y: number } } | null>(
    null,
  )
  const [portMenu, setPortMenu] = useState<{
    nodeId: string
    handleId: string
    mode: 'add-source' | 'add-target'
    screen: { x: number; y: number }
    flow: { x: number; y: number }
  } | null>(null)
  const clipboardRef = useRef<PowerStudioClipboard | null>(null)
  const videoRunLockRef = useRef(new Set<string>())
  // ENG-1985 — one controller per block whose video status is being checked; aborted when the
  // canvas unmounts or the block is deleted, so no checks outlive the page.
  const videoPollsRef = useRef(new Map<string, AbortController>())
  const mountedRef = useRef(false)
  const flowApiRef = useRef<FlowApi | null>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  /** React Flow fires a pane click after connect-end; keep the add menu open. */
  const ignoreNextPaneClickRef = useRef(false)
  /** ENG-1488 — ⌘ (Mac) / Ctrl (Windows) is down, so wires' input ends can be picked up and moved. */
  const [wireMoveKeyHeld, setWireMoveKeyHeld] = useState(false)
  const [movingWireId, setMovingWireId] = useState<string | null>(null)
  /** React Flow fires connect-end for a wire move too; this keeps the add menu shut, so a missed drop snaps back. */
  const wireMoveActiveRef = useRef(false)

  const selected = useMemo(() => nodes.find(node => node.id === selectedId) ?? null, [nodes, selectedId])
  const selectedCanEdit = selected?.data.kind === 'videoGen'
    && canvasCanEditClip(selected.data.modelId, selected.data.catalogId, selected.data.options, referenceVideoWired(selected.id, nodes, edges))
  const selectedEditing = selected != null && selectedCanEdit
    && seedanceEditState(selected.data.options, resolvePromptForNode(selected.id, nodes, edges), true).on
  const railCollapsed = selectedId != null && !railPinnedOpen
  useEffect(() => {
    setRailPinnedOpen(false)
  }, [selectedId])
  const selectedCatalog = selected?.data.catalogId ? findCatalogEntry(selected.data.catalogId) : undefined
  const selectedRequirements = selected ? runRequirementsFor(selected.data) : null
  /** Only show "To run" when something is still missing. */
  const selectedUnmet = selected
    ? needsPrompt(selected, nodes, edges) ||
      (selected.data.kind === 'prompt' && !selected.data.text.trim()) ||
      (selectedRequirements?.inputs ?? []).some(
        port =>
          port.need === 'required' &&
          !edges.some(edge => edge.target === selected.id && edge.targetHandle === port.id),
      )
    : false

  const kindById = useMemo(() => {
    const map = new Map<string, PowerNodeKind>()
    for (const node of nodes) map.set(node.id, node.data.kind)
    return map
  }, [nodes])

  const selectedIds = useMemo(() => {
    const fromRf = nodes.filter(node => node.selected).map(node => node.id)
    if (fromRf.length > 0) return fromRf
    return selectedId ? [selectedId] : []
  }, [nodes, selectedId])

  const [guides, setGuides] = useState<Guide[]>([])
  const onNodesChange = useCallback((changes: NodeChange<PowerStudioNode>[]) => {
    const moves = changes.filter(change => change.type === 'position')
    const drag = moves.length === 1 && moves[0]?.type === 'position' && moves[0].dragging ? moves[0] : null
    const node = drag?.position ? nodes.find(item => item.id === drag.id) : undefined
    // One block at a time; a multi-block drag keeps the plain grid snap.
    if (drag?.position && node?.measured?.width && node.measured.height) {
      const others = nodes.flatMap(other =>
        other.id !== node.id && other.measured?.width && other.measured.height
          ? [{ x: other.position.x, y: other.position.y, w: other.measured.width, h: other.measured.height }]
          : [],
      )
      const aligned = alignToGuides(
        { ...drag.position, w: node.measured.width, h: node.measured.height },
        others,
      )
      setGuides(aligned.guides)
      const snapped = changes.map(change =>
        change === drag ? { ...drag, position: { x: aligned.x, y: aligned.y } } : change,
      )
      setNodes(prev => applyNodeChanges(snapped, prev))
      return
    }
    if (moves.length > 0) setGuides([])
    setNodes(prev => applyNodeChanges(changes, prev))
  }, [nodes])

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    setEdges(prev => applyEdgeChanges(changes, prev))
  }, [])

  function stepHistory(direction: 'undo' | 'redo') {
    const history = historyRef.current
    const from = direction === 'undo' ? history.past : history.future
    const target = from.at(-1)
    if (!target) return
    const current = { nodes, edges }
    const next = restoreLayout(target, current)
    if (direction === 'undo') {
      history.past = from.slice(0, -1)
      history.future = [...history.future, current]
    } else {
      history.future = from.slice(0, -1)
      history.past = [...history.past, current]
    }
    history.quiet = layoutKey(next.nodes, next.edges) !== layoutKey(nodes, edges)
    setNodes(next.nodes)
    setEdges(next.edges)
    if (selectedId && !next.nodes.some(node => node.id === selectedId)) setSelectedId(null)
    const targetIds = new Set(target.nodes.map(node => node.id))
    if (next.nodes.some(node => !targetIds.has(node.id))) {
      toast.message('Blocks with a run or a take stay on the board.')
    }
  }

  const unplugPort = useCallback((nodeId: string, handleId: string, type: 'source' | 'target') => {
    setEdges(prev =>
      prev.filter(edge =>
        type === 'source'
          ? edge.source !== nodeId
          : !(edge.target === nodeId && edge.targetHandle === handleId),
      ),
    )
  }, [])

  const onGraphChangeRef = useRef(onGraphChange)
  onGraphChangeRef.current = onGraphChange
  useEffect(() => {
    onGraphChangeRef.current?.(nodes, edges)
  }, [nodes, edges])

  const boardSyncToken = useRef<string | null>(null)
  const clipSyncToken = useRef<string | null>(null)
  useEffect(() => {
    if (!boardSync) return
    const settingsChanged = boardSync.token !== boardSyncToken.current
    const clipChanged = (boardSync.clipToken ?? '') !== (clipSyncToken.current ?? '')
    if (!settingsChanged && !clipChanged) return
    boardSyncToken.current = boardSync.token
    clipSyncToken.current = boardSync.clipToken ?? ''
    const patches = [
      ...(settingsChanged ? boardSync.patches : []),
      ...(clipChanged && boardSync.clipPatch ? [boardSync.clipPatch] : []),
    ]
    if (patches.length === 0) return
    setNodes(prev => {
      let changed = false
      const next = prev.map(node => {
        const patch = patches.find(item => item.id === node.id)
        if (!patch) return node
        const options = patch.data.options
          ? { ...node.data.options, ...patch.data.options }
          : node.data.options
        const data = { ...node.data, ...patch.data, options }
        if (JSON.stringify(node.data) === JSON.stringify(data)) return node
        changed = true
        return { ...node, data }
      })
      return changed ? next : prev
    })
  }, [boardSync])

  const isValidConnection = useCallback<IsValidConnection>(
    connection => {
      const sourceId = connection.source
      const targetId = connection.target
      if (!sourceId || !targetId) return false
      const sourceKind = kindById.get(sourceId)
      const targetKind = kindById.get(targetId)
      if (
        !isValidPowerConnection({
          sourceId,
          targetId,
          sourceKind,
          targetKind,
          targetHandle: connection.targetHandle,
        })
      ) {
        return false
      }
      const target = nodes.find(node => node.id === targetId)
      const source = nodes.find(node => node.id === sourceId)
      if (!target || !source || !connection.targetHandle) return false
      const out = NODE_OUTPUT_KIND[source.data.kind]
      const port = runRequirementsFor(target.data).inputs.find(item => item.id === connection.targetHandle)
      if (port) return port.accept.includes(out)
      return true
    },
    [kindById, nodes],
  )

  function wiredReferenceVideoCount(
    targetId: string,
    replacingHandle: string | null | undefined,
    movingEdgeId?: string,
  ): number {
    return edges.filter(edge => {
      if (edge.target !== targetId || !isReferenceHandle(edge.targetHandle)) return false
      if (replacingHandle && edge.targetHandle === replacingHandle) return false
      if (edge.id === movingEdgeId) return false
      const source = nodes.find(node => node.id === edge.source)
      return Boolean(source && NODE_OUTPUT_KIND[source.data.kind] === 'video')
    }).length
  }

  /** Plugs a wire into an input, replacing that input's wire. `movingEdgeId` is unplugged too (ENG-1488 move). */
  const connectWire = useCallback(
    (connection: Connection, movingEdgeId?: string) => {
      if (!isValidConnection(connection)) return
      const target = nodes.find(node => node.id === connection.target)
      const source = nodes.find(node => node.id === connection.source)
      if (
        target &&
        source &&
        NODE_OUTPUT_KIND[source.data.kind] === 'video' &&
        isReferenceHandle(connection.targetHandle)
      ) {
        const message = referenceVideoLimitMessage(
          target.data.modelId,
          wiredReferenceVideoCount(connection.target ?? '', connection.targetHandle, movingEdgeId),
        )
        if (message) {
          toast.error(message)
          return
        }
      }
      if (target && source && !matchRemoveBgTarget(target, NODE_OUTPUT_KIND[source.data.kind])) return
      setEdges(prev => {
        const withoutSameHandle = prev.filter(
          edge =>
            edge.id !== movingEdgeId &&
            !(edge.target === connection.target && edge.targetHandle === connection.targetHandle),
        )
        return addEdge(
          {
            ...connection,
            id: `e-${connection.source}-${connection.target}-${connection.targetHandle ?? 'in'}`,
          },
          withoutSameHandle,
        )
      })
    },
    [edges, isValidConnection, nodes],
  )

  /**
   * ENG-1495 — a Remove background block becomes the photo or video kind of what is wired in. Its old
   * output was the other media, so its outgoing wires go. False while a run is in flight.
   */
  function matchRemoveBgTarget(target: PowerStudioNode, out: PortKind): boolean {
    const kind = isRemoveBgKind(target.data.kind) ? removeBgKindFor(out) : null
    if (!kind || kind === target.data.kind) return true
    if (target.data.status === 'running') {
      toast.error('Wait for this cut-out to finish before wiring in a different kind of media')
      return false
    }
    setNodes(prev => prev.map(node => (node.id === target.id ? switchRemoveBgKind(node, kind) : node)))
    setEdges(prev => prev.filter(edge => edge.source !== target.id))
    return true
  }

  const onConnect = useCallback((connection: Connection) => connectWire(connection), [connectWire])

  const onReconnect = useCallback(
    (oldEdge: Edge, connection: Connection) => {
      if (connection.target === oldEdge.target && connection.targetHandle === oldEdge.targetHandle) return
      connectWire(connection, oldEdge.id)
    },
    [connectWire],
  )

  const patchNode = useCallback((id: string, partial: Partial<PowerNodeData>) => {
    setNodes(prev =>
      prev.map(node => (node.id === id ? { ...node, data: { ...node.data, ...partial } } : node)),
    )
  }, [])

  const onSelectionChange = useCallback((selection: { nodes: Array<{ id: string }> }) => {
    setSelectedId(selection.nodes.length === 1 ? selection.nodes[0]!.id : null)
  }, [])

  function createNodeFromEntry(
    entry: CatalogEntry,
    position: { x: number; y: number },
    existingIds: string[],
  ): PowerStudioNode {
    const id = nextNodeId(entry.boxKind, existingIds)
    const data = createDataFromCatalogEntry(entry)
    if (entry.id === CHARACTER_LOCK_CATALOG_ID) {
      data.options = { quality: CHARACTER_LOCK_QUALITY, size: CHARACTER_LOCK_SIZE }
    } else if (entry.boxKind === 'imageGen' && entry.modelId && isGptImageModelId(entry.modelId)) {
      data.options = { quality: 'medium', size: '1:1' }
    }
    const spot = findSpotNear(nodes, position, { ...UNMEASURED_BLOCK, width: NODE_WIDTH_PX[entry.boxKind] })
    return { id, type: entry.boxKind, position: spot, data, selected: true }
  }

  function placeNewNode(node: PowerStudioNode) {
    unsettledRef.current.add(node.id)
    setNodes(prev => [...prev.map(n => ({ ...n, selected: false })), node])
  }

  /** The part of the board on screen, in board coordinates; null before the canvas has a size. */
  function visibleBoardRect(): { x: number; y: number; width: number; height: number } | null {
    const bounds = paneRef.current?.getBoundingClientRect()
    const api = flowApiRef.current
    if (!bounds || !api || bounds.width === 0 || bounds.height === 0) return null
    const topLeft = api.screenToFlowPosition({ x: bounds.left, y: bounds.top })
    const bottomRight = api.screenToFlowPosition({ x: bounds.right, y: bounds.bottom })
    return { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y }
  }

  function addCatalogEntry(entry: CatalogEntry, position?: { x: number; y: number }) {
    const size = { ...UNMEASURED_BLOCK, width: NODE_WIDTH_PX[entry.boxKind] }
    const view = visibleBoardRect()
    // Beside the block you're working on, so the wire is short; with nothing selected, in the middle
    // of what you're looking at; with no canvas size yet, below the board.
    const beside = nodes.find(node => node.id === selectedId)
    const slot = Math.max(0, nodes.length - INITIAL_NODES.length)
    const bottom = nodes.reduce((max, node) => Math.max(max, node.position.y), 0)
    const pos =
      position ??
      (beside
        ? spotBeside(beside)
        : view
          ? { x: view.x + (view.width - size.width) / 2, y: view.y + (view.height - size.height) / 2 }
          : { x: 40 + (slot % 4) * 240, y: Math.max(360, bottom + 200) })
    const node = createNodeFromEntry(
      entry,
      pos,
      nodes.map(n => n.id),
    )
    if (entry.id === CHARACTER_LOCK_CATALOG_ID) {
      addCharacterLockWithCasting(node)
      return
    }
    placeNewNode(node)
    setSelectedId(node.id)
    // If open space was only found off screen, bring the new block into view.
    const onScreen =
      view != null &&
      node.position.x >= view.x &&
      node.position.y >= view.y &&
      node.position.x + size.width <= view.x + view.width &&
      node.position.y + size.height <= view.y + view.height
    if (view && !onScreen) {
      flowApiRef.current?.centreOn({ x: node.position.x + size.width / 2, y: node.position.y + size.height / 2 })
    }
  }

  /**
   * ENG-1190 — a Character lock comes with a Cyber casting block to its right, the sheet already
   * wired into its first reference. Casting never runs on its own: the user checks the sheet first.
   */
  function addCharacterLockWithCasting(lock: PowerStudioNode) {
    const castingEntry = findCatalogEntry(CYBER_CASTING_CATALOG_ID)
    if (!castingEntry) {
      placeNewNode(lock)
      setSelectedId(lock.id)
      return
    }
    const casting = {
      ...createNodeFromEntry(castingEntry, { x: lock.position.x + 340, y: lock.position.y }, [...nodes.map(n => n.id), lock.id]),
      selected: false,
    }
    const handle = referenceHandleId(1)
    unsettledRef.current.add(lock.id)
    unsettledRef.current.add(casting.id)
    setNodes(prev => [...prev.map(n => ({ ...n, selected: false })), lock, casting])
    setEdges(prev => [
      ...prev,
      { id: `e-${lock.id}-${casting.id}-${handle}`, source: lock.id, target: casting.id, sourceHandle: 'image', targetHandle: handle },
    ])
    setSelectedId(lock.id)
  }

  const catalogAddSeen = useRef(0)
  useEffect(() => {
    if (!catalogAdd || catalogAdd.token === catalogAddSeen.current) return
    catalogAddSeen.current = catalogAdd.token
    addCatalogEntry(catalogAdd.entry)
  }, [catalogAdd])

  const scaleChartHint = findScaleChartHint(nodes, edges)

  /** ENG-1191 — the hint's button: put a Scale chart between the product photo and the video. */
  function addScaleChartFromHint() {
    const entry = findCatalogEntry(SCALE_CHART_CATALOG_ID)
    const hint = scaleChartHint
    const product = hint ? nodes.find(node => node.id === hint.productId) : null
    const video = hint ? nodes.find(node => node.id === hint.videoId) : null
    if (!entry || !hint || !product || !video) return
    const position = { x: (product.position.x + video.position.x) / 2, y: product.position.y }
    const node = createNodeFromEntry(entry, position, nodes.map(n => n.id))
    const productName = product.data.options.productName
    if (typeof productName === 'string' && productName.trim()) node.data.options = { productName }
    const wired = wireScaleChart(hint, node.id, [...nodes, node], edges)
    placeNewNode(node)
    setEdges(wired.edges)
    patchNode(video.id, { referenceSlotCount: wired.videoSlotCount })
    setSelectedId(node.id)
  }

  function dismissScaleChartHint() {
    const product = scaleChartHint ? nodes.find(node => node.id === scaleChartHint.productId) : null
    if (!product) return
    patchNode(product.id, { options: { ...product.data.options, [SCALE_CHART_HINT_DISMISSED]: true } })
  }

  function addPortSource(
    entry: CatalogEntry,
    targetId: string,
    handleId: string,
    flowPosition?: { x: number; y: number },
  ) {
    const target = nodes.find(node => node.id === targetId)
    if (!target) return
    const position = flowPosition ?? {
      x: target.position.x - 300,
      y: target.position.y + (isReferenceHandle(handleId) ? 40 : handleId === 'video' ? 80 : 0),
    }
    const node = createNodeFromEntry(
      entry,
      position,
      nodes.map(n => n.id),
    )
    if (
      !isValidPowerConnection({
        sourceId: node.id,
        targetId,
        sourceKind: node.data.kind,
        targetKind: target.data.kind,
        targetHandle: handleId,
      })
    ) {
      toast.error('That option cannot wire into this input')
      return
    }
    const port = runRequirementsFor(target.data).inputs.find(item => item.id === handleId)
    const out = NODE_OUTPUT_KIND[node.data.kind]
    if (port && !port.accept.includes(out)) {
      toast.error('That option cannot wire into this input')
      return
    }
    if (out === 'video' && isReferenceHandle(handleId)) {
      const message = referenceVideoLimitMessage(
        target.data.modelId,
        wiredReferenceVideoCount(targetId, handleId),
      )
      if (message) {
        toast.error(message)
        return
      }
    }
    if (!matchRemoveBgTarget(target, out)) return
    placeNewNode(node)
    setEdges(prev => [
      ...prev.filter(edge => !(edge.target === targetId && edge.targetHandle === handleId)),
      {
        id: `e-${node.id}-${targetId}-${handleId}`,
        source: node.id,
        target: targetId,
        sourceHandle: NODE_OUTPUT_KIND[node.data.kind],
        targetHandle: handleId,
      },
    ])
    setSelectedId(node.id)
  }

  function addPortTarget(
    entry: CatalogEntry,
    sourceId: string,
    sourceOut: PortKind,
    flowPosition?: { x: number; y: number },
  ) {
    const source = nodes.find(node => node.id === sourceId)
    if (!source) return
    const position = flowPosition ?? {
      x: source.position.x + 300,
      y: source.position.y,
    }
    const created = createNodeFromEntry(
      entry,
      position,
      nodes.map(n => n.id),
    )
    const removeBgKind = isRemoveBgKind(created.data.kind) ? removeBgKindFor(sourceOut) : null
    const node = removeBgKind ? switchRemoveBgKind(created, removeBgKind) : created
    const targetHandle = targetHandleForIncoming(node.data, sourceOut)
    if (
      !targetHandle ||
      !isValidPowerConnection({
        sourceId,
        targetId: node.id,
        sourceKind: source.data.kind,
        targetKind: node.data.kind,
        targetHandle,
      })
    ) {
      toast.error('That option cannot accept this wire')
      return
    }
    placeNewNode(node)
    setEdges(prev => [
      ...prev,
      {
        id: `e-${sourceId}-${node.id}-${targetHandle}`,
        source: sourceId,
        target: node.id,
        sourceHandle: sourceOut,
        targetHandle,
      },
    ])
    setSelectedId(node.id)
  }

  function copySelected() {
    const clip = buildClipboard(nodes, edges, selectedIds)
    if (!clip) {
      toast.error('Select a cube to copy')
      return
    }
    clipboardRef.current = clip
    toast.success(clip.nodes.length === 1 ? 'Cube copied' : `${clip.nodes.length} cubes copied`)
  }

  /** Move the pasted group as one block to the nearest open spot below-right of the copy. */
  function pasteOffset(clip: PowerStudioClipboard) {
    const boxes = clip.nodes.map(item => {
      const source = nodes.find(node => node.id === item.key)
      return {
        x: item.position.x,
        y: item.position.y,
        w: source?.measured?.width ?? NODE_WIDTH_PX[item.type],
        h: source?.measured?.height ?? UNMEASURED_BLOCK.height,
      }
    })
    const left = Math.min(...boxes.map(box => box.x))
    const top = Math.min(...boxes.map(box => box.y))
    const width = Math.max(...boxes.map(box => box.x + box.w)) - left
    const height = Math.max(...boxes.map(box => box.y + box.h)) - top
    const spot = findOpenSpot(nodes, { x: left + PASTE_NUDGE, y: top + PASTE_NUDGE }, { width, height })
    return { x: spot.x - left, y: spot.y - top }
  }

  function pasteClipboard() {
    const clip = clipboardRef.current
    if (!clip) {
      toast.error('Nothing to paste')
      return
    }
    const { nodes: pastedNodes, edges: pastedEdges } = materializeClipboard(
      clip,
      nodes.map(node => node.id),
      (kind, taken) => nextNodeId(kind, taken),
      pasteOffset(clip),
    )
    setNodes(prev => [...prev.map(node => ({ ...node, selected: false })), ...pastedNodes])
    setEdges(prev => [...prev, ...pastedEdges])
    setSelectedId(pastedNodes[0]?.id ?? null)
  }

  function selectAll() {
    setNodes(prev => prev.map(node => (node.selected ? node : { ...node, selected: true })))
    setSelectedId(nodes.length === 1 ? nodes[0]!.id : null)
  }

  /** ⌘/Ctrl+Enter — same gates as the block's Run button; the server still checks credits. */
  function runSelected() {
    if (selectedIds.length !== 1) return
    const node = nodes.find(item => item.id === selectedIds[0])
    if (!node || (node.data.kind !== 'imageGen' && node.data.kind !== 'videoGen')) return
    if (node.data.status === 'running' || node.data.runProblem === 'lost') return
    if (isCharacterLockData(node.data) && !isCharacterLockAnswered(node.data.options)) return
    if (needsPrompt(node, nodes, edges)) {
      toast.error('Add a prompt first')
      return
    }
    // Extend has no price until the wired clip's length is known; its Run button waits too.
    if (node.data.options.extendTask === true && !((wiredVideoDurationSec(node.id, nodes, edges) ?? 0) > 0)) return
    if (onRequestRun) onRequestRun()
    else if (node.data.kind === 'imageGen') void runImageNode(node.id)
    else void runVideoNode(node.id)
  }

  function deleteSelected() {
    const ids = new Set(selectedIds)
    if (ids.size === 0) return
    setNodes(prev => prev.filter(node => !ids.has(node.id)))
    setEdges(prev => prev.filter(edge => !ids.has(edge.source) && !ids.has(edge.target)))
    setSelectedId(null)
  }

  /**
   * ENG-1453 — put a take's 1080p on its block, wherever the 1080p was started. A finished one
   * becomes the newest take; one still being made is watched like a Run. The 480p stays as the
   * earlier take, and the block's own resolution stays 480p, so Run again makes a new draft.
   */
  const attachFinalTake = useCallback(async (nodeId: string, take: PowerFinalTake) => {
    const peeked = await peekVideoGenerationIds([take.finalId]).catch(() => null)
    setNodes(prev =>
      prev.map(node => {
        if (node.id !== nodeId) return node
        const finalTakes = withFinalTake(node.data.finalTakes, take)
        // A Run started meanwhile, or the 1080p is already a take here: only remember the pair.
        if (node.data.status === 'running' || blockHoldsTake(node.data, take.finalId)) {
          return { ...node, data: { ...node.data, finalTakes } }
        }
        if (peeked?.state === 'completed') {
          const { runs, activeRunId } = prependOutputRun(node.data.outputRuns ?? [], peeked.versions)
          return {
            ...node,
            data: {
              ...node.data,
              finalTakes,
              status: 'done',
              previewUrl: peeked.versions[0]?.url ?? node.data.previewUrl,
              generationId: peeked.versions[0]?.generationId ?? take.finalId,
              outputVersions: peeked.versions,
              outputRuns: runs,
              activeOutputRunId: activeRunId,
              runProblem: null,
            },
          }
        }
        if (peeked?.state === 'pending') {
          // runStartedAt is read from the job, so the wait screen counts from when it really started.
          return {
            ...node,
            data: { ...node.data, finalTakes, status: 'running', pendingGenerationIds: [take.finalId], runStartedAt: null, runProblem: null },
          }
        }
        return node
      }),
    )
  }, [])

  // ENG-1453 — ask once per take whether it has a 1080p made outside this canvas (Library, AI Videos).
  const finalLookupSeenRef = useRef(new Set<string>())
  useEffect(() => {
    for (const node of nodes) {
      const { data } = node
      if (data.kind !== 'videoGen' || data.modelId !== 'seedance-2-5' || data.status !== 'done') continue
      if (data.options.resolution !== '480p' || !data.generationId || takeInUseHas1080p(data)) continue
      const takeId = data.generationId
      if (finalLookupSeenRef.current.has(takeId)) continue
      finalLookupSeenRef.current.add(takeId)
      const nodeId = node.id
      void (async () => {
        try {
          const res = await fetch(`/api/v1/ai-videos/${encodeURIComponent(takeId)}/promote`)
          if (!res.ok) return
          const body = (await res.json().catch(() => null)) as { previewId?: unknown; final?: { id?: unknown } | null } | null
          const previewId = typeof body?.previewId === 'string' ? body.previewId : null
          const finalId = typeof body?.final?.id === 'string' ? body.final.id : null
          if (!previewId || !finalId) return
          await attachFinalTake(nodeId, { previewId, finalId })
        } catch {
          // The block keeps its 480p and the convert button; pressing it finds the 1080p too.
        }
      })()
    }
  }, [attachFinalTake, nodes])

  async function promoteSelectedTo1080p() {
    if (!selected || promoting1080) return
    const generationId = selected.data.generationId
    if (!generationId || selected.data.modelId !== 'seedance-2-5') return
    setPromoting1080(true)
    try {
      const res = await fetch(`/api/v1/ai-videos/${generationId}/promote`, { method: 'POST' })
      const body = (await res.json().catch(() => null)) as {
        error?: string
        id?: string
        required?: number
        already?: boolean
        status?: string
      } | null
      if (res.status === 402) {
        noteCreditShortfall(selected, body?.required)
        return
      }
      if (!res.ok) {
        toast.error(body?.error || 'Could not start the 1080p video.')
        return
      }
      const nextId = typeof body?.id === 'string' ? body.id : null
      if (!nextId) return
      const take = { previewId: generationId, finalId: nextId }
      if (body?.already) {
        // Nothing was charged. Show the 1080p that already exists instead of only saying so.
        toast.message(body.status === 'completed' ? 'This take already has a 1080p.' : 'This take is already being made at 1080p.')
        const run = selected.data.outputRuns.find(item => item.versions.some(version => version.generationId === nextId))
        if (run) {
          patchNode(selected.id, {
            ...selectOutputRunPatch(selected.data.outputRuns, run.id),
            finalTakes: withFinalTake(selected.data.finalTakes, take),
          })
        } else {
          await attachFinalTake(selected.id, take)
        }
        return
      }
      patchNode(selected.id, {
        finalTakes: withFinalTake(selected.data.finalTakes, take),
        status: 'running',
        pendingGenerationIds: [nextId],
        runStartedAt: new Date().toISOString(),
        runProblem: null,
      })
    } catch {
      toast.error('Could not start the 1080p video.')
    } finally {
      setPromoting1080(false)
    }
  }

  function patchSelectedOption(key: string, value: PowerNodeOptionValue) {
    if (!selectedId || !selected) return
    patchNode(selectedId, { options: { ...selected.data.options, [key]: value } })
  }

  function switchVideoMode(modelId: string, mode: string) {
    if (!selectedId) return
    patchNode(selectedId, {
      modelId,
      mode,
      options: defaultOptionsForModel(modelId),
    })
  }

  const noteCreditShortfall = useCallback((node: PowerStudioNode, required: number | undefined) => {
    const estimate = estimateRunCredits(node.data)
    const need = required ?? estimate?.credits
    if (need == null) return
    const draftEstimate =
      node.data.modelId === 'seedance-2-5' && node.data.options.resolution !== '480p'
        ? estimateSeedance25DraftPreviewCredits(node.data)
        : null
    const draft = draftEstimate && draftEstimate.credits < need ? draftEstimate.credits : null
    setShortfall({ name: node.data.label.trim() || 'This clip', required: need, draft })
  }, [])

  const runImageNode = useCallback(
    async (nodeId: string) => {
      const target = nodes.find(node => node.id === nodeId)
      if (!target || target.data.kind !== 'imageGen') return
      if (target.data.status === 'running') return

      const resolved = resolveImageRunRequest(nodeId, nodes, edges)
      if (!resolved.ok) {
        toast.error(imageRunErrorMessage(resolved.error))
        return
      }

      // ENG-1984: the submit keys are saved on the block first. A run that is still being made, or
      // whose answer was lost, keeps them, so Run again replays it instead of charging twice.
      const submitKeys = imageSubmitKeysFor(target.data.options, resolved.request)
      const keyedOptions = withImageSubmitKeys(target.data.options, submitKeys, resolved.request)
      patchNode(nodeId, {
        status: 'running',
        runStartedAt: new Date().toISOString(),
        runProblem: null,
        options: keyedOptions,
      })
      let result: Awaited<ReturnType<typeof runImageGenerationUntilSettled>>
      try {
        result = await runImageGenerationUntilSettled(resolved.request, submitKeys)
      } catch {
        result = { ok: false, message: 'Lost contact while making this image.', code: 'unreachable' }
      }
      if (!result.ok) {
        if (result.code === 'insufficient_credits') {
          patchNode(nodeId, { status: 'idle', runStartedAt: null, runProblem: null, options: withoutImageSubmitKeys(keyedOptions) })
          noteCreditShortfall(target, result.required)
          return
        }
        if (result.code === 'processing' || result.code === 'unreachable') {
          // Not failed: keep the keys. Run again asks for the same picture and is not charged.
          patchNode(nodeId, { status: target.data.outputVersions.length > 0 ? 'done' : 'idle', runStartedAt: null, runProblem: null })
          toast.message('This image is still on its way', {
            description: 'Press Run again to pick it up. You will not be charged twice. It will also appear in your library.',
          })
          return
        }
        patchNode(nodeId, { status: 'error', runStartedAt: null, runProblem: 'failed', options: withoutImageSubmitKeys(keyedOptions) })
        toast.error(result.message)
        return
      }
      const versions = result.images.map(image => ({ generationId: image.generationId, url: image.url }))
      const { runs, activeRunId } = prependOutputRun(target.data.outputRuns ?? [], versions)
      const drawn = resolved.request.scaleChart
      patchNode(nodeId, {
        status: 'done',
        previewUrl: result.imageUrl,
        generationId: result.generationId,
        outputVersions: versions,
        outputRuns: runs,
        activeOutputRunId: activeRunId,
        runStartedAt: null,
        // ENG-1191 — keep what the chart drew on the block, so the video's reference line matches it.
        options: drawn
          ? { ...withProductSizeOptions(withoutImageSubmitKeys(keyedOptions), drawn.size), productName: drawn.productName }
          : withoutImageSubmitKeys(keyedOptions),
      })
      toast.success('Image ready', {
        description: 'This take is in Library too.',
        action: { label: 'View in Library', onClick: () => window.location.assign('/dashboard/library') },
      })
      void refreshBalance()
    },
    [edges, nodes, noteCreditShortfall, patchNode, refreshBalance],
  )

  const runVideoNode = useCallback(
    async (nodeId: string) => {
      const target = nodes.find(node => node.id === nodeId)
      if (!target || target.data.kind !== 'videoGen') return
      if (target.data.status === 'running' || videoRunLockRef.current.has(nodeId)) return
      videoRunLockRef.current.add(nodeId)
      // Set once the start reply has job ids. A throw after that must not mark the block idle.
      let submitted = false

      // Lock the cube immediately so bridge/duration prep cannot be double-clicked into
      // multiple charged Runs.
      patchNode(nodeId, {
        status: 'running',
        runStartedAt: new Date().toISOString(),
        runProblem: null,
      })

      try {
      // Seedance needs durationSec on every reference_video. Older uploads may lack it —
      // probe the stored URL and patch the source cube before resolve.
      let workingNodes = nodes.map(node =>
        node.id === nodeId ? { ...node, data: { ...node.data, status: 'running' as const } } : node,
      )
      const clipCopies = await copyBoardClipsForReference(nodeId, workingNodes, edges)
      if (!clipCopies.ok) {
        patchNode(nodeId, { status: 'idle', runStartedAt: null })
        toast.error(clipCopies.message)
        return
      }
      const durationPatches = new Map<string, number>()
      for (const source of wiredMediaSources(nodeId, workingNodes, edges, 'video')) {
        // A board clip is measured on every Run from its fresh uploads copy: its block may have
        // made a new take since, and an expired board link can't block it.
        const copy = clipCopies.copies.get(source.url)
        if (source.durationSec != null && !copy) continue
        const url = copy?.url ?? source.url
        if (url.startsWith('blob:')) continue
        const measured = (await readVideoDurationSecFromUrl(url)) ?? copy?.durationSec ?? null
        if (measured == null) continue
        durationPatches.set(source.sourceId, measured)
        patchNode(source.sourceId, { durationSec: measured })
      }
      if (durationPatches.size > 0) {
        workingNodes = workingNodes.map(node => {
          const next = durationPatches.get(node.id)
          if (next == null) return node
          return { ...node, data: { ...node.data, durationSec: next } }
        })
      }

      const resolved = resolveVideoRunRequest(nodeId, workingNodes, edges)
      if (!resolved.ok) {
        patchNode(nodeId, { status: 'idle', runStartedAt: null })
        toast.error(videoRunErrorMessage(resolved.error))
        return
      }

      const imageSources = wiredMediaSources(nodeId, workingNodes, edges, 'image')
      const bridged = await bridgeSeedanceImageReferences(
        swapReferenceClipUrls(resolved.request, clipCopies.copies),
        imageSources,
      )
      if (!bridged.ok) {
        patchNode(nodeId, { status: 'idle', runStartedAt: null })
        toast.error(bridged.message)
        return
      }

      const poll = new AbortController()
      videoPollsRef.current.get(nodeId)?.abort()
      videoPollsRef.current.set(nodeId, poll)
      const result = await runVideoGeneration(bridged.request, {
        signal: poll.signal,
        onStarted: generationIds => {
          submitted = true
          if (!mountedRef.current) {
            // The canvas is gone, so a state update would not reach autosave.
            onVideoJobsStarted?.(nodeId, generationIds)
            return
          }
          // Persist job ids before polling so a refresh can resume / attach finished clips.
          patchNode(nodeId, {
            status: 'running',
            pendingGenerationIds: generationIds,
          })
        },
      })
      if (videoPollsRef.current.get(nodeId) === poll) videoPollsRef.current.delete(nodeId)
      // Left the canvas or deleted the block: the job ids are saved, so coming back picks it up.
      if (!mountedRef.current || poll.signal.aborted || (!result.ok && result.code === 'aborted')) return
      if (!result.ok) {
        if (result.code === 'insufficient_credits') {
          patchNode(nodeId, { status: 'idle', pendingGenerationIds: [], runStartedAt: null, runProblem: null })
          noteCreditShortfall(target, result.required)
          return
        }
        if (result.code === 'lost') {
          patchNode(nodeId, {
            status: 'error',
            pendingGenerationIds: [],
            runStartedAt: null,
            runProblem: 'lost',
          })
          return
        }
        // Seedance read the prompt as an edit: turn Edit on so Try again sends the clip's length.
        const refusedAsEdit = isSeedanceEditRefusal(result.message)
        patchNode(nodeId, {
          status: target.data.outputVersions.length > 0 ? 'done' : 'error',
          pendingGenerationIds: [],
          runStartedAt: null,
          runProblem: target.data.outputVersions.length > 0 ? null : 'failed',
          ...(refusedAsEdit ? { options: { ...target.data.options, editTask: true, editTaskSource: 'seedance' } } : {}),
        })
        toast.error(refusedAsEdit ? SEEDANCE_EDIT_REFUSAL_TOAST : result.message)
        return
      }
      const versions = result.versions
      const layout =
        versions.length > 2 ? 'square' : versions.length === 2 ? 'row' : target.data.outputLayout
      const { runs, activeRunId } = prependOutputRun(target.data.outputRuns ?? [], versions)
      patchNode(nodeId, {
        status: 'done',
        previewUrl: versions[0]?.url ?? result.videoUrl,
        generationId: versions[0]?.generationId ?? result.generationId,
        outputVersions: versions,
        outputLayout: layout,
        outputRuns: runs,
        activeOutputRunId: activeRunId,
        pendingGenerationIds: [],
        runStartedAt: null,
      })
      toast.success(
        bridged.request.draftPreview
          ? versions.length > 1
            ? `${versions.length}× 480p drafts ready`
            : '480p draft ready'
          : versions.length > 1
            ? `${versions.length} videos ready`
            : 'Video ready',
        {
          description: 'This take is in Library too.',
          action: { label: 'View in Library', onClick: () => window.location.assign('/dashboard/library') },
        },
      )
      void refreshBalance()
      } catch {
        if (submitted) {
          // The job was sent and charged. Leave it running with its ids. A reload resumes it.
          return
        }
        // Preparing the run broke before any job was sent, so nothing was charged.
        patchNode(nodeId, { status: 'idle', runStartedAt: null })
        toast.error('Could not start this video. Try again.')
      } finally {
        videoRunLockRef.current.delete(nodeId)
      }
    },
    [edges, nodes, noteCreditShortfall, onVideoJobsStarted, patchNode],
  )

  /** After refresh: finish polling any job ids saved in pendingGenerationIds. */
  const resumePendingKeysRef = useRef(new Set<string>())
  useEffect(() => {
    for (const node of nodes) {
      if (node.data.kind !== 'videoGen') continue
      if (node.data.status !== 'running') continue
      const pending = (node.data.pendingGenerationIds ?? []).filter(Boolean)
      if (pending.length === 0) continue
      const key = `${node.id}:${pending.join(',')}`
      if (resumePendingKeysRef.current.has(key)) continue
      if (videoRunLockRef.current.has(node.id)) continue
      resumePendingKeysRef.current.add(key)
      videoRunLockRef.current.add(node.id)
      const nodeId = node.id
      const priorRuns = node.data.outputRuns ?? []
      const priorLayout = node.data.outputLayout
      const poll = new AbortController()
      videoPollsRef.current.get(nodeId)?.abort()
      videoPollsRef.current.set(nodeId, poll)
      void (async () => {
        try {
          const result = await pollVideoGenerationIds(pending, { signal: poll.signal })
          if (!mountedRef.current || poll.signal.aborted || (!result.ok && result.code === 'aborted')) return
          if (!result.ok) {
            const keepDone =
              result.code !== 'lost' && (priorRuns.length > 0 || (node.data.outputVersions?.length ?? 0) > 0)
            const refusedAsEdit = result.code !== 'lost' && isSeedanceEditRefusal(result.message)
            patchNode(nodeId, {
              status: keepDone ? 'done' : 'error',
              pendingGenerationIds: [],
              runStartedAt: null,
              runProblem: keepDone ? null : result.code === 'lost' ? 'lost' : 'failed',
              ...(refusedAsEdit ? { options: { ...node.data.options, editTask: true, editTaskSource: 'seedance' } } : {}),
            })
            if (result.code !== 'lost') toast.error(refusedAsEdit ? SEEDANCE_EDIT_REFUSAL_TOAST : result.message)
            return
          }
          const versions = result.versions
          const layout =
            versions.length > 2 ? 'square' : versions.length === 2 ? 'row' : priorLayout
          const { runs, activeRunId } = prependOutputRun(priorRuns, versions)
          patchNode(nodeId, {
            status: 'done',
            previewUrl: versions[0]?.url ?? result.videoUrl,
            generationId: versions[0]?.generationId ?? result.generationId,
            outputVersions: versions,
            outputLayout: layout,
            outputRuns: runs,
            activeOutputRunId: activeRunId,
            pendingGenerationIds: [],
            runStartedAt: null,
          })
          const made1080 = (node.data.finalTakes ?? []).some(take => pending.includes(take.finalId))
          toast.success(made1080 ? '1080p ready' : versions.length > 1 ? `${versions.length} videos ready` : 'Video ready', {
            description: 'This take is in Library too.',
            action: { label: 'View in Library', onClick: () => window.location.assign('/dashboard/library') },
          })
          void refreshBalance()
        } catch {
          // ENG-1984: the check itself broke, not the job. Keep the ids and let a later pass resume.
          resumePendingKeysRef.current.delete(key)
        } finally {
          if (videoPollsRef.current.get(nodeId) === poll) videoPollsRef.current.delete(nodeId)
          videoRunLockRef.current.delete(nodeId)
        }
      })()
    }
  }, [nodes, patchNode])

  // A deleted block stops its checks. Forgetting its resume key lets Undo pick the job up again.
  useEffect(() => {
    const ids = new Set(nodes.map(node => node.id))
    for (const [nodeId, poll] of videoPollsRef.current) {
      if (ids.has(nodeId)) continue
      poll.abort()
      videoPollsRef.current.delete(nodeId)
      videoRunLockRef.current.delete(nodeId)
      for (const key of resumePendingKeysRef.current) {
        if (key.startsWith(`${nodeId}:`)) resumePendingKeysRef.current.delete(key)
      }
    }
  }, [nodes])

  // Leaving the canvas stops every check. A remount resumes each running block exactly once.
  useEffect(() => {
    mountedRef.current = true
    const polls = videoPollsRef.current
    return () => {
      mountedRef.current = false
      for (const poll of polls.values()) poll.abort()
      polls.clear()
    }
  }, [])

  const runRequestSeen = useRef(0)
  const runVideoNodeRef = useRef(runVideoNode)
  runVideoNodeRef.current = runVideoNode
  useEffect(() => {
    if (!runRequest || runRequest.token === runRequestSeen.current) return
    runRequestSeen.current = runRequest.token
    void runVideoNodeRef.current('video-1')
  }, [runRequest])

  const shortcutsRef = useRef({ copySelected, pasteClipboard, selectAll, runSelected, stepHistory })
  shortcutsRef.current = { copySelected, pasteClipboard, selectAll, runSelected, stepHistory }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Typing wins: a text box keeps its own select-all, undo, and Enter.
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]')) {
        return
      }
      const mod = event.metaKey || event.ctrlKey
      if (!mod) return
      const shortcuts = shortcutsRef.current
      const key = event.key.toLowerCase()
      if (key === 'c') {
        event.preventDefault()
        shortcuts.copySelected()
      } else if (key === 'v') {
        event.preventDefault()
        shortcuts.pasteClipboard()
      } else if (key === 'a') {
        event.preventDefault()
        shortcuts.selectAll()
      } else if (key === 'enter') {
        event.preventDefault()
        shortcuts.runSelected()
      } else if (key === 'z') {
        event.preventDefault()
        shortcuts.stepHistory(event.shiftKey ? 'redo' : 'undo')
      } else if (key === 'y' && event.ctrlKey) {
        event.preventDefault()
        shortcuts.stepHistory('redo')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    // ⌘ on Mac: there Ctrl+click is a right-click.
    const moveKey = /Mac/.test(navigator.userAgent) ? 'Meta' : 'Control'
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === moveKey) setWireMoveKeyHeld(true)
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key === moveKey) setWireMoveKeyHeld(false)
    }
    function release() {
      setWireMoveKeyHeld(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', release)
    }
  }, [])

  useEffect(() => {
    if (!movingWireId) return
    // A press that never drags ends without a reconnect-end, so drop the highlight on release.
    function release() {
      if (!wireMoveActiveRef.current) setMovingWireId(null)
    }
    window.addEventListener('pointerup', release)
    return () => window.removeEventListener('pointerup', release)
  }, [movingWireId])

  const flowEdges = useMemo(() => {
    if (!wireMoveKeyHeld && !movingWireId) return edges
    return edges.map(edge => ({
      ...edge,
      reconnectable: 'target' as const,
      zIndex: WIRE_MOVE_Z_INDEX,
      ...(edge.id === movingWireId ? { style: { ...edge.style, ...MOVING_WIRE_STYLE } } : {}),
    }))
  }, [edges, movingWireId, wireMoveKeyHeld])

  const onReconnectStart = useCallback((_event: unknown, edge: Edge) => {
    wireMoveActiveRef.current = true
    setMovingWireId(edge.id)
  }, [])

  const onReconnectEnd = useCallback(() => {
    wireMoveActiveRef.current = false
    setMovingWireId(null)
  }, [])

  function openPortMenuFromHandle(args: {
    nodeId: string
    handleId: string
    clientX: number
    clientY: number
  }) {
    const bounds = paneRef.current?.getBoundingClientRect()
    const screen = {
      x: args.clientX - (bounds?.left ?? 0),
      y: args.clientY - (bounds?.top ?? 0),
    }
    const flow =
      flowApiRef.current?.screenToFlowPosition({
        x: args.clientX,
        y: args.clientY,
      }) ?? { x: screen.x, y: screen.y }
    setMenu(null)
    setPortMenu({
      nodeId: args.nodeId,
      handleId: args.handleId,
      mode: 'add-source',
      screen,
      flow,
    })
  }

  const onConnectEnd = useCallback((event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
    if (wireMoveActiveRef.current) return
    const intent = portMenuFromConnectEnd(connectionState)
    if (!intent) return
    const client = clientPointFromEvent(event)
    const bounds = paneRef.current?.getBoundingClientRect()
    const screen = {
      x: client.x - (bounds?.left ?? 0),
      y: client.y - (bounds?.top ?? 0),
    }
    const flow =
      flowApiRef.current?.screenToFlowPosition({ x: client.x, y: client.y }) ?? {
        x: screen.x,
        y: screen.y,
      }
    setMenu(null)
    ignoreNextPaneClickRef.current = true
    setPortMenu({
      nodeId: intent.nodeId,
      handleId: intent.handleId,
      mode: intent.mode,
      screen,
      flow,
    })
  }, [])

  return (
    <PromptChatSessionProvider>
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
      {hideRail ? null : railCollapsed ? (
        <aside
          className="order-3 flex w-full shrink-0 flex-row items-center gap-4 border-border bg-background px-3 py-2 lg:order-none lg:w-16 lg:flex-col lg:gap-3 lg:border-r lg:px-1 lg:py-3"
          aria-label="Canvas rail"
        >
          {templateId === UGC_AD_TEMPLATE_ID ? (
            <PlainButton
              type="button"
              className="flex flex-col items-center gap-1 text-center text-xs font-medium leading-4 text-foreground"
              onClick={() => {
                setFillTab('fill')
                setRailPinnedOpen(true)
              }}
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
              Fill in
            </PlainButton>
          ) : null}
          <PlainButton
            type="button"
            className="flex flex-col items-center gap-1 text-center text-xs font-medium leading-4 text-foreground"
            onClick={() => {
              setFillTab('blocks')
              setRailPinnedOpen(true)
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Blocks
          </PlainButton>
        </aside>
      ) : templateId === UGC_AD_TEMPLATE_ID ? (
        <aside className="order-3 flex max-h-52 w-full shrink-0 flex-col overflow-y-auto border-border bg-card lg:order-none lg:max-h-none lg:min-h-0 lg:w-[312px] lg:border-r" aria-label="Fill in">
          <div className="flex gap-6 border-b border-border px-6 pt-4">
            <PlainButton
              type="button"
              aria-pressed={fillTab === 'fill'}
              className={cn(
                'type-label-sm -mb-px border-b-2 pb-2',
                fillTab === 'fill' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground',
              )}
              onClick={() => setFillTab('fill')}
            >
              Fill in
            </PlainButton>
            <PlainButton
              type="button"
              aria-pressed={fillTab === 'blocks'}
              className={cn(
                'type-label-sm -mb-px border-b-2 pb-2',
                fillTab === 'blocks' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground',
              )}
              onClick={() => setFillTab('blocks')}
            >
              Add blocks
            </PlainButton>
          </div>
          {fillTab === 'fill' ? (
            <UgcFillPanel nodes={nodes} onPatch={patchNode} />
          ) : (
            <CatalogSidebar
              bare
              category={category}
              onCategoryChange={setCategory}
              onAdd={entry => addCatalogEntry(entry)}
            />
          )}
        </aside>
      ) : (
        <CatalogSidebar category={category} onCategoryChange={setCategory} onAdd={entry => addCatalogEntry(entry)} />
      )}

      <div className="relative order-1 flex min-h-0 min-w-0 flex-1 flex-col lg:order-none">
        {shortfall ? (
          <div
            className="m-3 rounded-card border border-border bg-card px-3 py-2 text-sm text-foreground"
            aria-label="Not enough usage left"
          >
            <p className="font-medium">Not enough usage left</p>
            <p className="text-muted-foreground">
              {shortfall.name} needs {formatUsageDollars(shortfall.required)}.{' '}
              <a href={moreUsage.href} className="underline">
                {moreUsage.label}
              </a>
              {shortfall.draft != null ? `, or switch to 480p for ${formatUsageDollars(shortfall.draft)}` : ''}.
            </p>
          </div>
        ) : null}
        {scaleChartHint && !onRequestRun ? (
          <div
            className="m-3 flex flex-wrap items-center gap-2 rounded-card border border-border bg-card px-3 py-2 text-sm text-foreground"
            aria-label="Scale chart hint"
          >
            <p className="min-w-0 flex-1">
              Keep the {(() => {
                const name = nodes.find(node => node.id === scaleChartHint.productId)?.data.options.productName
                return typeof name === 'string' && name.trim() ? name.trim() : 'product'
              })()} its real size?{' '}
              <span className="text-muted-foreground">A Scale chart shows the video how big it is next to the person.</span>
            </p>
            <PlainButton
              type="button"
              className="rounded-control bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              onClick={addScaleChartFromHint}
            >
              Add Scale chart
            </PlainButton>
            <PlainButton
              type="button"
              className="rounded-control px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
              onClick={dismissScaleChartHint}
            >
              Not now
            </PlainButton>
          </div>
        ) : null}
        <div
          ref={paneRef}
          className="theme-creator theme-a47 isolate bg-stage text-stage-foreground relative min-h-[22rem] min-w-0 flex-1 overflow-hidden lg:min-h-0"
          onPointerDownCapture={event => {
            // ENG-1488 — light up the picked wire and its input dot on press, before any drag.
            const target = event.target
            if (!(target instanceof Element) || !target.closest('.react-flow__edgeupdater-target')) return
            setMovingWireId(target.closest('.react-flow__edge')?.getAttribute('data-id') ?? null)
          }}
        >
          <selectNodeContext.Provider value={setSelectedId}>
            <patchNodeContext.Provider value={patchNode}>
              <runImageNodeContext.Provider value={onRequestRun ? () => onRequestRun() : id => void runImageNode(id)}>
              <runVideoNodeContext.Provider value={onRequestRun ? () => onRequestRun() : id => void runVideoNode(id)}>
                <openPortMenuContext.Provider value={openPortMenuFromHandle}>
                <movingWireContext.Provider value={movingWireId}>
                <unplugPortContext.Provider value={unplugPort}>
                  <ReactFlow
                    nodes={nodes}
                    edges={flowEdges}
                    nodeTypes={nodeTypes}
                    onNodesChange={onNodesChange}
                    onEdgesChange={onEdgesChange}
                    onConnect={onConnect}
                    onConnectEnd={onConnectEnd}
                    edgesReconnectable={false}
                    onReconnect={onReconnect}
                    onReconnectStart={onReconnectStart}
                    onReconnectEnd={onReconnectEnd}
                    connectionLineStyle={movingWireId ? MOVING_WIRE_STYLE : undefined}
                    isValidConnection={isValidConnection}
                    onNodeClick={(_, node) => {
                      setSelectedId(node.id)
                      setRailPinnedOpen(false)
                      setMenu(null)
                      setPortMenu(null)
                    }}
                    onPaneClick={() => {
                      if (ignoreNextPaneClickRef.current) {
                        ignoreNextPaneClickRef.current = false
                        return
                      }
                      setSelectedId(null)
                      setMenu(null)
                      setPortMenu(null)
                    }}
                    onSelectionChange={onSelectionChange}
                    onPaneContextMenu={(event: ReactMouseEvent | MouseEvent) => {
                      event.preventDefault()
                      setPortMenu(null)
                      const bounds = paneRef.current?.getBoundingClientRect()
                      const screen = {
                        x: event.clientX - (bounds?.left ?? 0),
                        y: event.clientY - (bounds?.top ?? 0),
                      }
                      const flow =
                        flowApiRef.current?.screenToFlowPosition({
                          x: event.clientX,
                          y: event.clientY,
                        }) ?? { x: screen.x, y: screen.y }
                      setMenu({ screen, flow })
                    }}
                    fitView
                    fitViewOptions={FIT_VIEW_OPTIONS}
                    proOptions={{ hideAttribution: true }}
                    deleteKeyCode={['Backspace', 'Delete']}
                    multiSelectionKeyCode="Shift"
                    nodesDraggable
                    elementsSelectable
                    snapToGrid
                    snapGrid={SNAP_GRID}
                    // A hovered or selected block sits above its neighbours so its port names are never covered.
                    // ENG-1488: React Flow draws a wire's grab spot one radius outside the input dot; shift it
                    // (radius + half the 10 px dot) so pressing the dot itself picks the wire up.
                    reconnectRadius={WIRE_GRAB_RADIUS}
                    className="[&_.react-flow\_\_node:hover]:!z-[1000] [&_.react-flow\_\_node.selected]:!z-[999] [&_.react-flow\_\_edgeupdater-target]:[transform:translateX(17px)]"
                  >
                    <StageDotGrid />
                    <Controls
                      showInteractive={false}
                      className="!m-4 overflow-hidden rounded-control border border-stage-border"
                      style={STAGE_CONTROLS_STYLE}
                    />
                    <FlowPositionCapture flowApiRef={flowApiRef} />
                    <AlignmentGuides guides={guides} />
                    <TidyOverlapsOnce onMove={moveBlocks} />
                  </ReactFlow>
                </unplugPortContext.Provider>
                </movingWireContext.Provider>
                </openPortMenuContext.Provider>
              </runVideoNodeContext.Provider>
            </runImageNodeContext.Provider>
          </patchNodeContext.Provider>
        </selectNodeContext.Provider>
          {menu ? (
            <ContextMenu
              point={menu.screen}
              onClose={() => setMenu(null)}
              onAdd={entry => addCatalogEntry(entry, menu.flow)}
            />
          ) : null}
          {portMenu ? (
            <PortAddMenu
              point={portMenu.screen}
              handleId={portMenu.handleId}
              mode={portMenu.mode}
              accept={
                portMenu.mode === 'add-source'
                  ? acceptKindsForHandle(
                      portMenu.handleId,
                      nodes.find(node => node.id === portMenu.nodeId)?.data,
                    )
                  : isPortKind(portMenu.handleId)
                    ? [portMenu.handleId]
                    : ['image']
              }
              onClose={() => setPortMenu(null)}
              onPick={entry => {
                if (portMenu.mode === 'add-source') {
                  addPortSource(entry, portMenu.nodeId, portMenu.handleId, portMenu.flow)
                } else if (isPortKind(portMenu.handleId)) {
                  addPortTarget(entry, portMenu.nodeId, portMenu.handleId, portMenu.flow)
                }
              }}
            />
          ) : null}
          <PlainButton
            type="button"
            aria-label="Canvas shortcuts"
            title={CANVAS_SHORTCUTS_HINT}
            className="absolute bottom-4 right-4 z-10 hidden h-9 w-9 items-center justify-center rounded-control border border-stage-border bg-stage-card text-stage-muted hover:text-stage-foreground lg:flex"
          >
            <Keyboard className="h-4 w-4" aria-hidden />
          </PlainButton>
        </div>
      </div>

      <aside
        className={cn(
          'order-2 flex w-full shrink-0 flex-col gap-4 border-border bg-card px-6 py-5 lg:order-none lg:min-h-0 lg:w-80 lg:overflow-y-auto lg:overscroll-y-contain lg:border-l',
          !selected && 'lg:hidden',
        )}
        aria-label="Node inspector"
      >
        {selected ? (
          <div className="grid gap-4">
            <div>
              <h2 className="type-heading-sm text-foreground">{faceTitleFor(selected.data)}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {selected.data.kind === 'reframe' && reframeModeOf(selected.data) === 'crop_follow' ? 'Smart crop block' : BLOCK_KIND_LABEL[selected.data.kind]} · {selected.data.status === 'running' ? 'Running' : selected.data.status === 'done' ? 'Done' : selected.data.status === 'error' ? "Didn't work" : 'Ready'}
              </p>
            </div>
            {(() => {
              const takes = takesForNode(selected.data)
              if (takes.length === 0) return null
              const mediaKind = selected.data.kind === 'videoGen' || selected.data.kind === 'uploadVideo' || selected.data.kind === 'upscale' || selected.data.kind === 'reframe' || selected.data.kind === 'removeBgVideo' ? 'video' : 'image'
              return (
                <div className="grid gap-2" aria-label="Takes">
                  <p className="text-sm text-muted-foreground">Takes</p>
                  <div className="flex gap-2 overflow-x-auto">
                    {takes.map(take => (
                      <PlainButton
                        key={take.id}
                        type="button"
                        aria-pressed={take.inUse}
                        className={cn(
                          'w-24 shrink-0 overflow-hidden rounded-control border text-left',
                          take.inUse ? 'border-primary' : 'border-border',
                        )}
                        onClick={() => {
                          if (!take.runId) {
                            if (take.generationId) {
                              patchNode(selected.id, {
                                previewUrl: take.url,
                                generationId: take.generationId,
                              })
                            }
                            return
                          }
                          const patch = selectOutputRunPatch(selected.data.outputRuns, take.runId)
                          if (!patch) return
                          patchNode(selected.id, {
                            ...patch,
                            previewUrl: take.url,
                            generationId: take.generationId,
                          })
                        }}
                      >
                        {mediaKind === 'video' ? (
                          <video src={take.url} muted playsInline className="aspect-video w-full object-cover" />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={take.url} alt="" className="aspect-video w-full object-cover" />
                        )}
                        <span className="block px-1.5 py-1 text-xs text-foreground">
                          {take.label}
                          {take.inUse ? ' · in use' : ''}
                        </span>
                      </PlainButton>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    A new run adds a take. It never replaces one.
                  </p>
                </div>
              )
            })()}
            {selectedRequirements && selectedUnmet ? (
              <div className="rounded-card border border-border bg-muted/40 px-3 py-2 text-sm" aria-label="Run needs">
                <p className="text-xs font-semibold text-foreground">To run</p>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
                  {selectedRequirements.summary.map(line => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                {selectedRequirements.inputs.length > 0 ? (
                  <p className="mt-2 flex flex-wrap gap-2 text-xs">
                    {selectedRequirements.inputs.map(port => (
                      <span key={port.id} className="inline-flex items-center gap-1">
                        <span
                          className="inline-block h-2 w-2 rounded-full"
                          style={{ backgroundColor: PORT_HEX[port.kind] }}
                        />
                        {port.label}
                        {port.need === 'required' ? ' (required)' : ' (optional)'}
                      </span>
                    ))}
                  </p>
                ) : null}
              </div>
            ) : null}
            {(selected.data.kind === 'prompt' ||
              (selected.data.kind === 'imageGen' && !isScaleChartData(selected.data) && !isCharacterLockData(selected.data)) ||
              selected.data.kind === 'videoGen') && (
              <div className="grid gap-1 text-sm">
                {(() => {
                  const wired =
                    selected.data.kind === 'imageGen' || selected.data.kind === 'videoGen'
                      ? resolvePromptForNode(selected.id, nodes, edges)
                      : selected.data.text
                  const fromWire =
                    (selected.data.kind === 'imageGen' || selected.data.kind === 'videoGen') &&
                    !selected.data.text.trim() &&
                    wired.trim().length > 0
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground truncate">
                          {fromWire ? 'Text (from connected Prompt)' : 'Text'}
                          {selected.data.kind === 'prompt' ? (() => {
                            const t = resolvePromptChatTarget(selected.id, nodes, edges)
                            return (
                              <span className="ml-1.5 text-xs font-normal text-muted-foreground/80">
                                ({t.modelId !== 'auto' ? formatTargetModelLabel(t) : 'Image'})
                              </span>
                            )
                          })() : null}
                        </span>
                        {selected.data.kind === 'prompt' ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <RevertPromptButton
                              promptHistory={selected.data.promptHistory}
                              size="sm"
                              onRevert={() => {
                                const history = selected.data.promptHistory ?? []
                                if (history.length === 0) return
                                const prev = history[history.length - 1]
                                const nextHistory = history.slice(0, -1)
                                patchNode(selected.id, { text: prev, promptHistory: nextHistory })
                                toast.success('Reverted to previous prompt')
                              }}
                            />
                            <ImprovePromptButton
                              nodeId={selected.id}
                              currentPrompt={selected.data.text}
                              target={resolvePromptChatTarget(selected.id, nodes, edges)}
                            />
                          </div>
                        ) : null}
                      </div>
                      {fromWire ? (
                        <p
                          aria-label="Connected prompt text"
                          className="max-h-40 min-h-20 overflow-auto whitespace-pre-wrap rounded-control bg-muted px-3 py-2 text-sm leading-snug text-foreground"
                        >
                          {wired}
                        </p>
                      ) : null}
                      <label className="grid gap-1">
                        <span className="sr-only">Node text</span>
                        <textarea
                          aria-label="Node text"
                          className={cn(fieldClass, 'min-h-28')}
                          value={selected.data.text}
                          placeholder={
                            fromWire
                              ? 'Optional. Leave empty to use the connected Prompt.'
                              : undefined
                          }
                          onChange={event => patchNode(selected.id, { text: event.target.value })}
                        />
                      </label>
                      {fromWire ? (
                        <p className="text-xs text-muted-foreground">
                          Run uses the connected Prompt until you type an override here.
                        </p>
                      ) : null}
                    </>
                  )
                })()}
              </div>
            )}
            {selected.data.kind === 'prompt' ? (
              <PowerStudioPromptChat
                nodeId={selected.id}
                currentPrompt={selected.data.text}
                target={resolvePromptChatTarget(selected.id, nodes, edges)}
                onApplyPrompt={text => {
                  const current = selected.data.text.trim()
                  const history = selected.data.promptHistory ?? []
                  const nextHistory =
                    current && current !== text
                      ? [...history, selected.data.text].slice(-10)
                      : history
                  patchNode(selected.id, { text, promptHistory: nextHistory })
                  toast.success('Prompt updated')
                }}
              />
            ) : null}
            {selected.data.kind === 'videoGen' &&
            canvasVideoModeChoices(selectedCatalog?.videoModes, selected.data.modelId).length > 1 ? (
              <label className="grid gap-1 text-sm">
                <span className="text-muted-foreground">Mode</span>
                <select
                  aria-label="Video mode"
                  className={fieldClass}
                  value={selected.data.modelId ?? ''}
                  onChange={event => {
                    const mode = canvasVideoModeChoices(
                      selectedCatalog?.videoModes,
                      selected.data.modelId,
                    ).find(item => item.modelId === event.target.value)
                    if (mode) switchVideoMode(mode.modelId, mode.mode)
                  }}
                >
                  {canvasVideoModeChoices(selectedCatalog?.videoModes, selected.data.modelId).map(mode => (
                    <option key={mode.modelId} value={mode.modelId}>
                      {mode.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {selected.data.kind === 'upscale' ? (
              <UpscaleInspectorFields
                data={selected.data}
                fieldClassName={fieldClass}
                onPatch={partial => patchNode(selected.id, partial)}
              />
            ) : null}
            {isRemoveBgKind(selected.data.kind) ? (
              <RemoveBackgroundInspectorFields
                data={selected.data}
                fieldClassName={fieldClass}
                onPatch={partial => patchNode(selected.id, partial)}
              />
            ) : null}
            {selected.data.kind === 'videoGen' && videoBlockShowsCamera(selected.data.modelId) ? (
              <CameraMoveField
                mode={selected.data.options.cameraMode === 'move' ? 'move' : 'static'}
                moveKey={
                  selected.data.options.cameraMode === 'move' &&
                  typeof selected.data.options.cameraMove === 'string'
                    ? selected.data.options.cameraMove
                    : null
                }
                onStatic={() => {
                  const next: Record<string, PowerNodeOptionValue> = {
                    ...selected.data.options,
                    cameraMode: 'static',
                  }
                  delete next.cameraMove
                  const targetId = cameraPromptNodeId(selected.id, nodes, edges)
                  const target = nodes.find(node => node.id === targetId)
                  const text = stripCameraPhrase(target?.data.text ?? '')
                  if (targetId === selected.id) patchNode(selected.id, { text, options: next })
                  else {
                    patchNode(targetId, { text })
                    patchNode(selected.id, { options: next })
                  }
                }}
                onPick={key => {
                  const phrase = cameraPhrase(key)
                  const targetId = cameraPromptNodeId(selected.id, nodes, edges)
                  const target = nodes.find(node => node.id === targetId)
                  const text = phrase ? applyCameraPhrase(target?.data.text ?? '', phrase) : (target?.data.text ?? '')
                  const options = { ...selected.data.options, cameraMode: 'move', cameraMove: key }
                  if (targetId === selected.id) patchNode(selected.id, { text, options })
                  else {
                    patchNode(targetId, { text })
                    patchNode(selected.id, { options })
                  }
                }}
              />
            ) : null}
            {(() => {
              if (!selectedCanEdit) return null
              const prompt = resolvePromptForNode(selected.id, nodes, edges)
              const edit = seedanceEditState(selected.data.options, prompt, true)
              const clipSeconds = wiredVideoDurationSec(selected.id, nodes, edges)
              const follows = `Length and shape follow the clip${clipSeconds != null ? ` (${Math.round(clipSeconds * 10) / 10} s)` : ''}.`
              const note = edit.on
                ? edit.why === 'prompt'
                  ? `On because your prompt starts with "Edit". ${follows}`
                  : edit.why === 'seedance'
                    ? `On because Seedance read your prompt as an edit. ${follows}`
                    : `Changes the wired clip. ${follows}`
                : readsAsSeedanceEdit(prompt)
                  ? 'Off. Your prompt starts with "Edit", so Seedance will treat it as an edit. Turn this on, or reword the prompt.'
                  : 'Off: the clip is a reference for a new video.'
              const decided = edit.why === 'user' || edit.why === 'seedance'
              return (
                <div className="grid gap-1 text-sm">
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Edit the clip</span>
                    <input
                      type="checkbox"
                      aria-label="Edit the clip"
                      className="h-4 w-4 accent-primary"
                      checked={edit.on}
                      onChange={event =>
                        patchNode(selected.id, {
                          options: { ...selected.data.options, editTask: event.target.checked, editTaskSource: 'user' },
                        })
                      }
                    />
                  </label>
                  <span className="text-xs text-muted-foreground">{note}</span>
                  {decided ? (
                    <PlainButton
                      type="button"
                      className="w-fit text-xs font-medium text-primary hover:underline"
                      onClick={() => {
                        const next = { ...selected.data.options }
                        delete next.editTask
                        delete next.editTaskSource
                        patchNode(selected.id, { options: next })
                      }}
                    >
                      Let the prompt decide
                    </PlainButton>
                  ) : null}
                </div>
              )
            })()}
            {selected.data.kind === 'videoGen' && selected.data.modelId ? (
              <VideoOptionFields
                modelId={selected.data.modelId}
                options={selected.data.options}
                onChange={patchSelectedOption}
                editing={selectedEditing}
                hasStartFrame={edges.some(
                  edge =>
                    edge.target === selected.id &&
                    (edge.targetHandle === FIRST_FRAME_HANDLE || edge.targetHandle === 'image'),
                )}
                lockRatio={canvasRatioLockedAdaptive(
                  selected.data.modelId,
                  selected.data.catalogId,
                  edges.some(
                    edge => edge.target === selected.id && edge.targetHandle === FIRST_FRAME_HANDLE,
                  ),
                )}
                promote1080={(() => {
                  const draftDone =
                    selected.data.modelId === 'seedance-2-5' &&
                    selected.data.status === 'done' &&
                    selected.data.options.resolution === '480p' &&
                    !takeInUseHas1080p(selected.data) &&
                    Boolean(selected.data.generationId)
                  if (!draftDone) return null
                  const wired = edges.some(edge => {
                    if (edge.target !== selected.id) return false
                    if (edge.targetHandle === 'video') return true
                    if (!isReferenceHandle(edge.targetHandle)) return false
                    const source = nodes.find(node => node.id === edge.source)
                    return source ? NODE_OUTPUT_KIND[source.data.kind] === 'video' : false
                  })
                  const duration = selectedEditing
                    ? seedanceChargedSeconds(undefined, { duration: -1 })
                    : seedanceChargedSeconds(undefined, { duration: selected.data.options.duration })
                  const credits = calculateSeedance25ReservationCredits(
                    duration,
                    wired ? 'with-reference-video' : 'without-reference-video',
                    wired ? seedanceReferenceVideoHoldSeconds('seedance-2-5') : 0,
                    '1080p',
                  )
                  return {
                    label: `Convert this to 1080p · ${formatUsageDollars(credits)}`,
                    busy: promoting1080,
                    onClick: () => void promoteSelectedTo1080p(),
                  }
                })()}
              />
            ) : null}
            {isScaleChartData(selected.data) ? (
              <ScaleChartFields
                options={selected.data.options}
                productOptions={scaleChartProductOptions(selected.id, nodes, edges)}
                onChange={next => patchNode(selected.id, { options: next })}
              />
            ) : isCharacterLockData(selected.data) ? (
              <CharacterLockFields
                key={selected.id}
                options={selected.data.options}
                onChange={next => patchNode(selected.id, { options: next })}
                onRun={() => void runImageNode(selected.id)}
                onEditingChange={setLockQuestionsOpenFor(selected.id)}
                runLabel={estimateRunCredits(selected.data)?.label ?? ''}
                running={selected.data.status === 'running'}
              />
            ) : selected.data.kind === 'imageGen' && selected.data.modelId ? (
              <ImageOptionFields
                modelId={selected.data.modelId}
                options={selected.data.options}
                onChange={patchSelectedOption}
              />
            ) : null}
            {(() => {
              const hasWiredVideo = edges.some(edge => {
                if (edge.target !== selected.id) return false
                if (edge.targetHandle === 'video') return true
                if (!isReferenceHandle(edge.targetHandle)) return false
                const source = nodes.find(node => node.id === edge.source)
                return source ? NODE_OUTPUT_KIND[source.data.kind] === 'video' : false
              })
              const sourceSeconds = selectedEditing || selected.data.options.extendTask === true
                || (selected.data.modelId != null && isGenjutsuModel(selected.data.modelId))
                ? wiredVideoDurationSec(selected.id, nodes, edges)
                : null
              const credits = estimateRunCredits(selected.data, { hasWiredVideo, sourceSeconds, editing: selectedEditing })
              if (!credits) return null
              const isImage = selected.data.kind === 'imageGen'
              const isVideo = selected.data.kind === 'videoGen'
              const busy = selected.data.status === 'running'
              const missingPrompt = needsPrompt({ id: selected.id, data: selected.data }, nodes, edges)
              const lost = selected.data.runProblem === 'lost'
              const runVerb =
                selected.data.runProblem === 'failed' || selected.data.status === 'error'
                  ? 'Try again'
                  : selected.data.status === 'done'
                    ? 'Run again'
                    : 'Run Model'
              return (
                <div className="grid gap-2 border-t border-border pt-4">
                  <p className="flex items-baseline justify-between text-sm text-muted-foreground">
                    <span>{busy ? 'Holding' : 'Costs'}</span>
                    <span className="font-medium text-foreground">{credits.label}</span>
                  </p>
                  <p className="text-xs text-muted-foreground" aria-label="Run credit cost">
                    {credits.detail}
                  </p>
                  {isCharacterLockData(selected.data) && lockQuestionsOpenId === selected.id ? null : lost ? (
                    <a
                      href="/dashboard/library"
                      className="inline-flex min-h-12 items-center justify-center rounded-control bg-primary px-4 text-base font-medium text-primary-foreground"
                    >
                      Check Library
                    </a>
                  ) : (
                  <PlainButton
                    type="button"
                    aria-label={busy ? 'Running' : `${runVerb} · ${credits.label}`}
                    className="inline-flex min-h-12 items-center justify-between gap-2 rounded-control bg-primary px-4 text-base font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
                    disabled={busy || missingPrompt || (!isImage && !isVideo)}
                    onClick={() => {
                      if (isImage) void runImageNode(selected.id)
                      else if (isVideo) void runVideoNode(selected.id)
                    }}
                  >
                    <span className="inline-flex items-center gap-2">
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                      {busy ? 'Running…' : runVerb}
                    </span>
                    <span className="text-sm opacity-90">{credits.label}</span>
                  </PlainButton>
                  )}
                </div>
              )
            })()}
            {selected.data.kind === 'reframe' ? (
              (() => {
                // Where a video block has its settings, cost line and Run button.
                const wired = reframeSourceForNode(selected.id, nodes, edges)
                return (
                  <ReframeInspectorFields
                    key={selected.id}
                    data={selected.data}
                    source={wired.source}
                    sourceDurationSec={wired.durationSec}
                    fieldClassName={fieldClass}
                    onPatch={partial => patchNode(selected.id, partial)}
                  />
                )
              })()
            ) : null}
            <details className="group text-sm">
              <summary className="cursor-pointer text-muted-foreground hover:text-foreground">More settings</summary>
              <label className="mt-3 grid gap-1 text-sm">
                <span className="text-muted-foreground">Title</span>
                <input
                  aria-label="Block title"
                  className={fieldClass}
                  value={selected.data.label}
                  maxLength={200}
                  placeholder="Add a note…"
                  onChange={event => patchNode(selected.id, { label: event.target.value.slice(0, 200) })}
                />
                <span className="text-xs text-muted-foreground">Shown above the block on the canvas.</span>
              </label>
            </details>
            <PlainButton
              type="button"
              className="w-fit text-sm font-medium text-destructive hover:underline"
              onClick={deleteSelected}
            >
              Delete block
            </PlainButton>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Select a block to see its settings.</p>
        )}
      </aside>
    </div>
    </PromptChatSessionProvider>
  )
}
