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

/**
 * Two hours of checks, at ten seconds apart.
 *
 * This counts queue time, not work time. Layer jobs run a few at a time across the whole platform,
 * so a slide in a thirteen-slide carousel — or any slide while several workspaces are preparing at
 * once — can sit queued far longer than it takes to layer. The old fifteen-minute budget expired on
 * slides that were still waiting their turn, and the operator had to press "Try again" on work that
 * had never started. The check itself is cheap: it reads one row and stamps a heartbeat.
 *
 * It stays bounded so a job that dies without a final status cannot leave a slide checking forever;
 * a slide that outlives this still keeps its paid layer job, and "Try again" picks the same one up.
 */
const MAX_CHECKS = 720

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
