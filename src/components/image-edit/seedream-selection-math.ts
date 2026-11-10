import type {
  SeedreamBoundingBoxSelection,
  SeedreamAreaSelection,
} from '@/lib/content/carousel-seedream-edit'

export type Point = { x: number; y: number }
export type Rect = { left: number; top: number; width: number; height: number }

export function containedImageRect(input: {
  viewportWidth: number
  viewportHeight: number
  imageWidth: number
  imageHeight: number
  zoom?: number
  pan?: Point
}): Rect {
  const { viewportWidth, viewportHeight, imageWidth, imageHeight } = input
  if ([viewportWidth, viewportHeight, imageWidth, imageHeight].some(value => !Number.isFinite(value) || value <= 0)) {
    return { left: 0, top: 0, width: 0, height: 0 }
  }
  const zoom = Math.min(Math.max(input.zoom ?? 1, 1), 4)
  const scale = Math.min(viewportWidth / imageWidth, viewportHeight / imageHeight)
  const width = imageWidth * scale * zoom
  const height = imageHeight * scale * zoom
  return {
    left: (viewportWidth - width) / 2 + (input.pan?.x ?? 0),
    top: (viewportHeight - height) / 2 + (input.pan?.y ?? 0),
    width,
    height,
  }
}

function normalized(value: number): number {
  return Math.min(999, Math.max(0, Math.round(value * 999)))
}

export function pointInsideRect(point: Point, rect: Rect): boolean {
  return point.x >= rect.left
    && point.y >= rect.top
    && point.x <= rect.left + rect.width
    && point.y <= rect.top + rect.height
}

export function normalizePoint(point: Point, rect: Rect): Point | null {
  if (rect.width <= 0 || rect.height <= 0 || !pointInsideRect(point, rect)) return null
  return {
    x: normalized((point.x - rect.left) / rect.width),
    y: normalized((point.y - rect.top) / rect.height),
  }
}

export function normalizeBox(
  start: Point,
  end: Point,
  rect: Rect,
  minimumScreenPixels = 6,
): SeedreamBoundingBoxSelection | null {
  if (rect.width <= 0 || rect.height <= 0) return null
  const left = Math.max(rect.left, Math.min(start.x, end.x))
  const top = Math.max(rect.top, Math.min(start.y, end.y))
  const right = Math.min(rect.left + rect.width, Math.max(start.x, end.x))
  const bottom = Math.min(rect.top + rect.height, Math.max(start.y, end.y))
  if (right - left < minimumScreenPixels || bottom - top < minimumScreenPixels) return null
  return {
    type: 'bbox',
    x1: normalized((left - rect.left) / rect.width),
    y1: normalized((top - rect.top) / rect.height),
    x2: normalized((right - rect.left) / rect.width),
    y2: normalized((bottom - rect.top) / rect.height),
  }
}

export function selectionStyle(selection: SeedreamAreaSelection): Record<string, string> {
  if (selection.type === 'point') {
    return { left: `${selection.x / 9.99}%`, top: `${selection.y / 9.99}%` }
  }
  return {
    left: `${selection.x1 / 9.99}%`,
    top: `${selection.y1 / 9.99}%`,
    width: `${(selection.x2 - selection.x1) / 9.99}%`,
    height: `${(selection.y2 - selection.y1) / 9.99}%`,
  }
}
