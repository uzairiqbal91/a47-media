export const PICK_CONTEXT ='The card started it from the chosen picture. Do not start another. Do not show an id.'
export const PICK_MESSAGE = 'Continue. The card already started it from the chosen picture. Do not show an id.'
export const VIDEO_DEFAULTS = 'Kling 3.0, 3 seconds, 16:9.'
export const IMAGE_DEFAULTS = 'Usual picture.'

export const SAVE_CONTEXT = 'The dropped photo is saved in the library. Nothing was generated or charged. Do not start anything. Do not show an id.'
export const SAVE_MESSAGE = 'The photo is saved in the library. Nothing was generated. Do not show an id.'
export const SAVED_NOTE = 'Saved in your library. Nothing was generated.'

/** ENG-2136: save only keeps the dropped photo in the library (drop mode only). */
export type PickerKind = 'video' | 'image' | 'save'
export type PickerMode = 'drop' | 'pick'

/** ENG-2136: which brand a video from this card is for, as start_video takes it. ENG-2202: a picture's too, as start_image takes it. Empty for a save. */
export type BrandArgs = { workspaceId: string } | { library: true } | Record<string, never>

export type Opening = {
  mode: PickerMode
  prompt: string
  kind: PickerKind
  token: string
  imageCost: string
  brand: BrandArgs
}

export function brandArgs(data: Record<string, unknown>): BrandArgs {
  if (typeof data.workspaceId === 'string' && data.workspaceId) return { workspaceId: data.workspaceId }
  if (data.library === true) return { library: true }
  return {}
}

export function autoContinues(mode: PickerMode): boolean {
  return mode === 'drop'
}

export function readOpening(data: Record<string, unknown> | null): Opening | null {
  if (!data || typeof data.prompt !== 'string') return null
  if (data.kind !== 'video' && data.kind !== 'image' && data.kind !== 'save') return null
  const imageCost = typeof data.imageCost === 'string' ? data.imageCost : ''
  const brand = brandArgs(data)
  if (data.mode === 'pick') {
    if (data.kind === 'save') return null
    return {
      mode: 'pick',
      prompt: data.prompt,
      kind: data.kind,
      token: typeof data.token === 'string' ? data.token : '',
      imageCost,
      brand,
    }
  }
  if (typeof data.token !== 'string') return null
  return { mode: 'drop', prompt: data.prompt, kind: data.kind, token: data.token, imageCost, brand }
}

export function quoteCents(text: string): number | null {
  const cents = Number(/confirmedUsageCents:\s*(\d+)/.exec(text)?.[1])
  if (!Number.isInteger(cents) || cents <= 0) return null
  return cents
}

export function costLine(text: string): string {
  const match = /This would use (\$\d+(?:\.\d+)?)/.exec(text)
  return match ? `This would use ${match[1]}.` : ''
}

export function retryCents(text: string, previous: number | null): number | null {
  const next = quoteCents(text)
  if (next == null || next === previous) return null
  return next
}

export function estimateArgs(input: {
  prompt: string
  imageId: string
  photoToken: string
  dropped: boolean
}): Record<string, unknown> | null {
  const prompt = input.prompt.trim()
  if (!prompt) return null
  if (input.imageId && !input.dropped) {
    return { prompt, references: [{ id: input.imageId, role: 'first_frame' }] }
  }
  if (input.dropped && input.photoToken) return { prompt, photoToken: input.photoToken }
  return null
}

export function generateArgs(input: {
  kind: PickerKind
  prompt: string
  cents: number | null
  imageId: string
  photoToken: string
  dropped: boolean
  brand?: BrandArgs
}): Record<string, unknown> | null {
  const prompt = input.prompt.trim()
  if (!prompt) return null
  if (input.kind === 'save') return null
  const fromLibrary = Boolean(input.imageId) && !input.dropped
  const fromDrop = input.dropped && Boolean(input.photoToken)
  if (!fromLibrary && !fromDrop) return null
  if (input.kind === 'video') {
    if (input.cents == null) return null
    if (fromLibrary) {
      return {
        ...input.brand,
        prompt,
        confirmedUsageCents: input.cents,
        references: [{ id: input.imageId, role: 'first_frame' }],
        // ENG-1983 finding 2: no key here. The server keys a picture start by the picture plus the
        // filled-in request, so this card and a later start_video for the same picture and prompt match.
      }
    }
    return { ...input.brand, prompt, confirmedUsageCents: input.cents, photoToken: input.photoToken }
  }
  if (fromLibrary) return { ...input.brand, prompt, references: [{ id: input.imageId }] }
  return { ...input.brand, prompt, photoToken: input.photoToken }
}
