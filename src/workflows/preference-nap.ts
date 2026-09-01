import { z } from 'zod'

import { runPreferenceNap } from '@/lib/chat-preferences/run-nap'
import { CHAT_PREFERENCE_NAP_KINDS } from '@/lib/chat-preferences/types'

const preferenceNapInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  actorUserId: z.string().uuid(),
  userMessage: z.string().min(1).max(10_000),
  conversationId: z.string().uuid().nullable(),
  kind: z.enum(CHAT_PREFERENCE_NAP_KINDS).optional(),
})

export type PreferenceNapWorkflowInput = z.infer<typeof preferenceNapInputSchema>

async function runPreferenceNapFromStep(input: PreferenceNapWorkflowInput): Promise<void> {
  'use step'
  await runPreferenceNap(input)
}

/** ENG-320 · Durable nap. Talking agent does not write preferences. */
export async function preferenceNapWorkflow(input: PreferenceNapWorkflowInput): Promise<void> {
  'use workflow'
  const parsed = preferenceNapInputSchema.parse(input)
  await runPreferenceNapFromStep(parsed)
}
