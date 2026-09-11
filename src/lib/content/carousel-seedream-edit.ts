import { z } from 'zod'

const normalizedCoordinate = z.number().int().min(0).max(999)

export const seedreamPointSelectionSchema = z.object({
  type: z.literal('point'),
  x: normalizedCoordinate,
  y: normalizedCoordinate,
}).strict()

export const seedreamBoundingBoxSelectionSchema = z.object({
  type: z.literal('bbox'),
  x1: normalizedCoordinate,
  y1: normalizedCoordinate,
  x2: normalizedCoordinate,
  y2: normalizedCoordinate,
}).strict().refine(
  (value) => value.x1 < value.x2 && value.y1 < value.y2,
  { message: 'Bounding box must have positive width and height.' },
)

export const seedreamEditSelectionSchema = z.discriminatedUnion('type', [
  seedreamPointSelectionSchema,
  seedreamBoundingBoxSelectionSchema,
])

export type SeedreamEditSelection = z.infer<typeof seedreamEditSelectionSchema>
export type SeedreamBoundingBoxSelection = z.infer<typeof seedreamBoundingBoxSelectionSchema>

export function formatSeedreamEditSelection(selection: SeedreamEditSelection): string {
  return selection.type === 'point'
    ? `Image 1 <point>${selection.x} ${selection.y}</point>`
    : `Image 1 <bbox>${selection.x1} ${selection.y1} ${selection.x2} ${selection.y2}</bbox>`
}

export function buildSeedreamCarouselEditPrompt(params: {
  selection: SeedreamEditSelection
  instruction: string
  protectedAreas?: SeedreamBoundingBoxSelection[]
}): string {
  const instruction = params.instruction.trim()
  if (!instruction) throw new Error('An edit instruction is required.')
  const target = formatSeedreamEditSelection(params.selection)
  const protectedAreas = (params.protectedAreas ?? [])
    .map((area) => `Image 1 <bbox>${area.x1} ${area.y1} ${area.x2} ${area.y2}</bbox>`)

  return [
    `Edit ${target}: ${instruction}`,
    'This is a localized edit of an existing finished carousel slide, not a new composition.',
    'Preserve every pixel outside the selected point or bounding box as closely as possible.',
    'Keep the original canvas size, crop, aspect ratio, layout, typography, headline, body copy, logos, dates, colors, gradients, and spacing unchanged unless they are inside the selected region and the instruction explicitly changes them.',
    protectedAreas.length > 0
      ? `As a best effort, preserve the following areas as closely as possible and do not intentionally modify them: ${protectedAreas.join('; ')}.`
      : '',
    'Return one flattened edited image. Do not add editor UI, selection markers, coordinates, annotations, or explanatory text.',
  ].filter(Boolean).join('\n')
}
