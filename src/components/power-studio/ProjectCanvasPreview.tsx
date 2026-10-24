'use client'

import { useEffect, useRef, useState } from 'react'
import type {
  ProjectPreviewEdge,
  ProjectPreviewNode,
  ProjectPreviewNodeKind,
} from '@/lib/power-studio/project-list-insights'

/** Block sizes on the real canvas (PowerStudioCanvas NODE_WIDTH_PX), so the thumbnail keeps its proportions. */
const NODE_SIZE: Record<ProjectPreviewNodeKind, { w: number; h: number }> = {
  prompt: { w: 256, h: 168 },
  uploadImage: { w: 256, h: 236 },
  uploadVideo: { w: 256, h: 212 },
  imageGen: { w: 288, h: 268 },
  videoGen: { w: 288, h: 228 },
  upscale: { w: 256, h: 228 },
  reframe: { w: 256, h: 228 },
  removeBgImage: { w: 256, h: 228 },
  removeBgVideo: { w: 256, h: 228 },
  unknown: { w: 256, h: 200 },
}
const PAD = 40
/** Small boards still read as a board, not one giant block. */
const MIN_W = 720
const MIN_H = 480

type Board = {
  width: number
  height: number
  nodes: Array<ProjectPreviewNode & { left: number; top: number; w: number; h: number }>
}

function layoutBoard(nodes: ProjectPreviewNode[]): Board | null {
  if (nodes.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const size = NODE_SIZE[node.kind]
    minX = Math.min(minX, node.x)
    minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x + size.w)
    maxY = Math.max(maxY, node.y + size.h)
  }
  const width = Math.max(maxX - minX + PAD * 2, MIN_W)
  const height = Math.max(maxY - minY + PAD * 2, MIN_H)
  // Centre the blocks when the minimum size adds room.
  const offsetX = (width - (maxX - minX)) / 2 - minX
  const offsetY = (height - (maxY - minY)) / 2 - minY
  return {
    width,
    height,
    nodes: nodes.map(node => ({
      ...node,
      ...NODE_SIZE[node.kind],
      left: node.x + offsetX,
      top: node.y + offsetY,
    })),
  }
}

/** Ask for a frame just past the start, so a paused clip shows a picture instead of black. */
function firstFrame(url: string) {
  return url.includes('#') ? url : `${url}#t=0.1`
}

/** True once the element comes within a screen of the viewport. Stays true. */
function useNearViewport<T extends Element>() {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element || near) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setNear(true)
      },
      { rootMargin: '100% 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [near])
  return [ref, near] as const
}

function Media({ node, load }: { node: ProjectPreviewNode; load: boolean }) {
  if (!node.previewUrl || !load) return <span className="block size-full bg-stage-deep" />
  if (node.previewKind === 'video') {
    return (
      <video
        src={firstFrame(node.previewUrl)}
        muted
        playsInline
        preload="metadata"
        tabIndex={-1}
        className="size-full bg-black object-cover"
      />
    )
  }
  // eslint-disable-next-line @next/next/no-img-element -- signed CDN thumbs
  return <img src={node.previewUrl} alt="" loading="lazy" decoding="async" className="size-full bg-black object-cover" />
}

/**
 * The project's canvas, drawn small: its blocks where they sit on the board, the wires
 * between them, and each block's latest output. Built from the saved graph, not a screenshot.
 */
export function ProjectCanvasPreview({
  nodes,
  edges,
  cubeCount,
}: {
  nodes: ProjectPreviewNode[]
  edges: ProjectPreviewEdge[]
  cubeCount: number
}) {
  const board = layoutBoard(nodes)
  // Up to 50 cards with several blocks each: fetch a card's media only when it is close to view.
  const [boardRef, near] = useNearViewport<HTMLDivElement>()

  if (!board) {
    return (
      <div aria-hidden className="flex size-full items-center justify-center bg-stage-card">
        <span className="rounded-control border border-dashed border-stage-border px-2 py-1 text-xs text-stage-muted">
          {cubeCount === 0 ? 'Empty canvas' : `${cubeCount} blocks`}
        </span>
      </div>
    )
  }

  const { width, height } = board
  const ratio = width / height
  /** Canvas pixels → a share of the drawn board's width, so text and corners scale with it. */
  const px = (value: number) => `${(value / width) * 100}cqw`
  const byId = new Map(board.nodes.map(node => [node.id, node]))

  return (
    <div
      ref={boardRef}
      aria-hidden
      data-testid="project-canvas-preview"
      className="flex size-full items-center justify-center bg-stage [container-type:size] [background-image:radial-gradient(hsl(var(--stage-foreground)/0.09)_1px,transparent_1px)] [background-size:12px_12px]"
    >
      <div
        className="relative [container-type:inline-size]"
        style={{ aspectRatio: `${width} / ${height}`, width: `min(100cqw, calc(100cqh * ${ratio}))` }}
      >
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
          {edges.map(edge => {
            const source = byId.get(edge.source)
            const target = byId.get(edge.target)
            if (!source || !target) return null
            // Ports sit halfway down the block body, under the title line.
            const x1 = source.left + source.w
            const y1 = source.top + source.h / 2 + 8
            const x2 = target.left
            const y2 = target.top + target.h / 2 + 8
            const mid = (x1 + x2) / 2
            return (
              <path
                key={edge.id}
                d={`M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="hsl(var(--stage-accent) / 0.7)"
                strokeWidth={1.5}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            )
          })}
        </svg>
        {board.nodes.map(node => (
          <div
            key={node.id}
            className="absolute flex flex-col"
            style={{
              left: `${(node.left / width) * 100}%`,
              top: `${(node.top / height) * 100}%`,
              width: `${(node.w / width) * 100}%`,
              height: `${(node.h / height) * 100}%`,
              gap: px(4),
            }}
          >
            <p className="truncate font-medium text-stage-foreground" style={{ fontSize: px(12), lineHeight: 1.3 }}>
              {node.label}
            </p>
            <div
              className="flex min-h-0 flex-1 flex-col overflow-hidden border border-stage-border bg-stage-card"
              style={{ borderRadius: px(8), padding: px(10), gap: px(8) }}
            >
              {node.kind === 'prompt' ? (
                <p
                  className="line-clamp-5 text-stage-muted"
                  style={{ fontSize: px(13), lineHeight: 1.45 }}
                >
                  {node.text || 'Write a prompt'}
                </p>
              ) : (
                <div className="min-h-0 flex-1 overflow-hidden" style={{ borderRadius: px(6) }}>
                  <Media node={node} load={near} />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
