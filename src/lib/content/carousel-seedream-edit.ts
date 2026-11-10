import { z } from 'zod'

const normalizedCoordinate = z.number().int().min(0).max(999)

/** ENG-2012 — one edit may mark up to this many areas, each with its own note. */
export const SEEDREAM_EDIT_MAX_AREAS = 5
/** The stored instruction (and so all notes together) stays within the column's 1,000 characters. */
export const SEEDREAM_EDIT_INSTRUCTION_MAX = 1_000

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

/** One marked spot on the picture: a point or a box. */
export const seedreamAreaSelectionSchema = z.discriminatedUnion('type', [
  seedreamPointSelectionSchema,
  seedreamBoundingBoxSelectionSchema,
])

const seedreamNotedAreaSchema = z.object({
  target: seedreamAreaSelectionSchema,
  note: z.string().trim().min(3).max(SEEDREAM_EDIT_INSTRUCTION_MAX),
}).strict()

/** ENG-2012 — several marked areas, each with its own note, sent as ONE edit. */
export const seedreamAreasSelectionSchema = z.object({
  type: z.literal('areas'),
  areas: z.array(seedreamNotedAreaSchema).min(1).max(SEEDREAM_EDIT_MAX_AREAS),
}).strict().refine(
  (value) => composeSeedreamAreaInstruction(value.areas).length <= SEEDREAM_EDIT_INSTRUCTION_MAX,
  { message: `All notes together must stay within ${SEEDREAM_EDIT_INSTRUCTION_MAX.toLocaleString('en-US')} characters.` },
)

/** ENG-2012 — the instruction applies to the whole picture; no area is marked. */
export const seedreamWholeImageSelectionSchema = z.object({
  type: z.literal('whole'),
}).strict()

export const seedreamEditSelectionSchema = z.discriminatedUnion('type', [
  seedreamPointSelectionSchema,
  seedreamBoundingBoxSelectionSchema,
  seedreamAreasSelectionSchema,
  seedreamWholeImageSelectionSchema,
])

export type SeedreamEditSelection = z.infer<typeof seedreamEditSelectionSchema>
export type SeedreamAreaSelection = z.infer<typeof seedreamAreaSelectionSchema>
export type SeedreamNotedArea = z.infer<typeof seedreamNotedAreaSchema>
export type SeedreamBoundingBoxSelection = z.infer<typeof seedreamBoundingBoxSelectionSchema>

export function formatSeedreamEditSelection(selection: SeedreamAreaSelection): string {
  return selection.type === 'point'
    ? `Image 1 <point>${selection.x} ${selection.y}</point>`
    : `Image 1 <bbox>${selection.x1} ${selection.y1} ${selection.x2} ${selection.y2}</bbox>`
}

/**
 * The stored instruction for a multi-area edit: the notes, numbered to match the areas on the
 * picture. This is what the history and the Library card show; the prompt pairs each note with
 * its own area instead.
 */
export function composeSeedreamAreaInstruction(areas: ReadonlyArray<{ note: string }>): string {
  if (areas.length === 1) return areas[0].note.trim()
  return areas.map((area, index) => `${index + 1}. ${singleLineNote(area.note)}`).join('\n')
}

/** A note's own line breaks would read as extra numbered items, so each note is one line. */
function singleLineNote(note: string): string {
  return note.trim().replace(/\s*[\r\n]+\s*/g, ' ')
}

/**
 * The instruction to store for an edit. A multi-area edit's instruction is derived from its notes
 * (never trusted from the request) so the stored text and the prompt can never disagree.
 */
export function seedreamEditInstruction(selection: SeedreamEditSelection, instruction?: string): string {
  if (selection.type === 'areas') return composeSeedreamAreaInstruction(selection.areas)
  return (instruction ?? '').trim()
}

/** The marked areas of an edit, in order (none for a whole-picture edit). */
export function seedreamEditAreas(selection: SeedreamEditSelection | null): SeedreamAreaSelection[] {
  if (!selection || selection.type === 'whole') return []
  if (selection.type === 'areas') return selection.areas.map((area) => area.target)
  return [selection]
}

export function buildSeedreamCarouselEditPrompt(params: {
  selection: SeedreamEditSelection
  instruction: string
  protectedAreas?: SeedreamBoundingBoxSelection[]
}): string {
  const { selection } = params
  const instruction = seedreamEditInstruction(selection, params.instruction)
  if (!instruction) throw new Error('An edit instruction is required.')
  const protectedAreas = (params.protectedAreas ?? [])
    .map((area) => `Image 1 <bbox>${area.x1} ${area.y1} ${area.x2} ${area.y2}</bbox>`)
  const protectedLine = protectedAreas.length > 0
    ? `As a best effort, preserve the following areas as closely as possible and do not intentionally modify them: ${protectedAreas.join('; ')}.`
    : ''
  const closing = 'Return one flattened edited image. Do not add editor UI, selection markers, coordinates, annotations, or explanatory text.'

  if (selection.type === 'whole') {
    return [
      `Edit Image 1: ${instruction}`,
      'This is an edit of an existing finished carousel slide, not a new composition.',
      'Change only what the instruction asks for.',
      'Keep the original canvas size, crop, aspect ratio, layout, typography, headline, body copy, logos, dates, colors, gradients, and spacing unchanged unless the instruction explicitly changes them.',
      protectedLine,
      closing,
    ].filter(Boolean).join('\n')
  }

  if (selection.type === 'areas' && selection.areas.length > 1) {
    return [
      `Make these ${selection.areas.length} localized edits to Image 1, each only inside its own marked region:`,
      ...selection.areas.map((area, index) => `${index + 1}. ${formatSeedreamEditSelection(area.target)}: ${singleLineNote(area.note)}`),
      'This is a localized edit of an existing finished carousel slide, not a new composition.',
      'Apply every numbered edit. Preserve every pixel outside the marked points and bounding boxes as closely as possible.',
      'Keep the original canvas size, crop, aspect ratio, layout, typography, headline, body copy, logos, dates, colors, gradients, and spacing unchanged unless they are inside a marked region and that region\'s instruction explicitly changes them.',
      protectedLine,
      closing,
    ].filter(Boolean).join('\n')
  }

  const target = formatSeedreamEditSelection(seedreamEditAreas(selection)[0])
  return [
    `Edit ${target}: ${instruction}`,
    'This is a localized edit of an existing finished carousel slide, not a new composition.',
    'Preserve every pixel outside the selected point or bounding box as closely as possible.',
    'Keep the original canvas size, crop, aspect ratio, layout, typography, headline, body copy, logos, dates, colors, gradients, and spacing unchanged unless they are inside the selected region and the instruction explicitly changes them.',
    protectedLine,
    closing,
  ].filter(Boolean).join('\n')
}
