import { sleep } from 'workflow'
import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/service'
import { continueSeedreamCanvaSlide, startSeedreamCanvaSlide } from '@/lib/content/run-seedream-canva-slide'

const inputSchema = z.strictObject({
  variantId: z.string().uuid(),
  position: z.number().int().positive(),
  runToken: z.string().uuid(),
  action: z.enum(['prepare', 'fix', 'regenerate', 'scan']),
})

/** 15 minutes of checks. A slower job keeps running; "Try again" later picks up the same paid job. */
const MAX_CHECKS = 90

async function startSeedreamCanvaSlideStep(input: z.infer<typeof inputSchema>): Promise<boolean> {
  'use step'
  const client = await createServiceClient()
  return await startSeedreamCanvaSlide({ client, ...input })
}

// Paid Seedream work is queued with stable request keys, but the GPT Image 2 scan is not; never retry the step.
startSeedreamCanvaSlideStep.maxRetries = 0

async function checkSeedreamCanvaSlideStep(input: z.infer<typeof inputSchema>): Promise<boolean> {
  'use step'
  const client = await createServiceClient()
  return await continueSeedreamCanvaSlide({
    client,
    variantId: input.variantId,
    position: input.position,
    runToken: input.runToken,
  })
}

checkSeedreamCanvaSlideStep.maxRetries = 0

export async function seedreamCanvaSlideWorkflow(input: z.infer<typeof inputSchema>) {
  'use workflow'
  const parsed = inputSchema.parse(input)
  let waiting = await startSeedreamCanvaSlideStep(parsed)
  for (let check = 0; waiting && check < MAX_CHECKS; check += 1) {
    await sleep('10s')
    waiting = await checkSeedreamCanvaSlideStep(parsed)
  }
}
