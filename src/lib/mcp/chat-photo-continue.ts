export const CONTINUE_CONTEXT = 'The dropped photo is saved and the generation already started in the card. Do not start another. Do not show an id.'
export const CONTINUE_MESSAGE = 'Continue. The card already started it. Do not show an id.'
export const CONTINUE_WAITING = 'The photo for this drop is saved. Pass its photoToken to start_video or start_image. Do not use another picture. Do not show an id.'

export type ContinueItem = {
  id: string
  type: string
  status: string
  title?: string
  src?: string
  stuck?: boolean
}

export type ContinueCall = {
  isError?: boolean
  text: string
  item: ContinueItem | null
}

export type ContinueCaller = (name: string, args: Record<string, unknown>) => Promise<ContinueCall>

export async function continueDroppedPhoto(
  input: { kind: 'video' | 'image'; prompt: string; token: string; brand?: Record<string, unknown> },
  call: ContinueCaller,
): Promise<{ text: string; item: ContinueItem | null }> {
  const name = input.kind === 'image' ? 'start_image' : 'start_video'
  // ENG-2136: a video keeps the brand chosen when the card opened, on the retry with the price too.
  // ENG-2202: a picture keeps it as well.
  const brand = input.brand ?? {}
  const args: Record<string, unknown> = { ...brand, prompt: input.prompt, photoToken: input.token }
  let result = await call(name, args)
  // ENG-2120: a quote is a normal answer now, so retry on the quote itself (no item yet, a confirmedUsageCents
  // line), never on the error flag. A started video has an item and no quote line, so it never repeats.
  if (input.kind === 'video' && !result.item && /confirmedUsageCents:\s*\d+/.test(result.text)) {
    const cents = Number(/confirmedUsageCents:\s*(\d+)/.exec(result.text)?.[1])
    if (Number.isInteger(cents) && cents > 0) result = await call(name, { ...args, confirmedUsageCents: cents })
  }
  return { text: result.text, item: result.item }
}
