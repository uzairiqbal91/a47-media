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
  input: { kind: 'video' | 'image'; prompt: string; token: string },
  call: ContinueCaller,
): Promise<{ text: string; item: ContinueItem | null }> {
  const name = input.kind === 'image' ? 'start_image' : 'start_video'
  const args: Record<string, unknown> = { prompt: input.prompt, photoToken: input.token }
  let result = await call(name, args)
  if (input.kind === 'video' && result.isError) {
    const cents = Number(/confirmedUsageCents:\s*(\d+)/.exec(result.text)?.[1])
    if (Number.isInteger(cents) && cents > 0) result = await call(name, { ...args, confirmedUsageCents: cents })
  }
  return { text: result.text, item: result.item }
}
