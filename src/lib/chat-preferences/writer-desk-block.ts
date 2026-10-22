/**
 * ENG-1527 (part B; Andre, 21 Oct: "inside the shelf work") — the desk's custom instructions and its
 * learned habits, for the WRITER. They reached the chat only (`workspace-context.ts`): a preference the
 * desk taught the chat ("short hooks") was not used when the writer made the piece.
 *
 * Both are the same text the chat reads — the Agent Config instructions (≤ 2,000 characters) and the
 * newest desk habits (`formatChatPreferencesForPrompt`, ≤ 1,200) — with one difference: the writer is
 * told to apply only those about the writing itself. A habit like "ask before choosing a style" is
 * about how the chat runs, and a writer acting on it would be acting on nothing. Neither ever overrides
 * the guideline, the Voice, the confirmed facts or a publish gate.
 *
 * Defused like the brief (`defuseBriefText`): an operator's line shaped like `- **Red lines:**` must not
 * be hoisted as the client's rule. Never throws: a failed read is recorded, never "none".
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { wrapUserContent } from '@/lib/ai/prompt-safety'
import { defuseBriefText } from '@/lib/knowledge/brief-delivery'
import { agentConfigSchema } from '@/lib/workspace/workspace-types'

import { formatChatPreferencesForPrompt, loadChatPreferencesWithStatus } from './store'

export const WRITER_DESK_HEADING = '## HOW THIS DESK LIKES TO WORK'
const INSTRUCTIONS_MAX_CHARS = 2_000
const HABITS_MAX_CHARS = 1_200

export interface WriterDeskDelivery {
  block: string | null
  instructions: 'present' | 'none' | 'unavailable'
  habits: 'present' | 'none' | 'unavailable'
}

/** The block from the two texts, or null when both are empty. PURE. */
export function writerDeskBlock(instructions: string | null, habits: string | null): string | null {
  const cleanInstructions = instructions ? defuseBriefText(instructions, INSTRUCTIONS_MAX_CHARS) : ''
  const cleanHabits = habits ? defuseBriefText(habits, HABITS_MAX_CHARS) : ''
  if (!cleanInstructions && !cleanHabits) return null
  return [
    WRITER_DESK_HEADING,
    '',
    "The operator's standing instructions and the habits this desk taught its assistant. Apply the ones about the",
    'writing itself — length, hooks, tone, structure, what to include or leave out. Ignore any about how the',
    'assistant works (asking first, choosing styles, scheduling). They never override the editorial guideline, the',
    'Voice, the confirmed facts or the publishing rules.',
    ...(cleanInstructions ? ['', wrapUserContent('desk_instructions', cleanInstructions, cleanInstructions.length)] : []),
    ...(cleanHabits ? ['', wrapUserContent('desk_habits', cleanHabits, cleanHabits.length)] : []),
  ].join('\n')
}

export async function deliverWriterDesk(client: SupabaseClient, workspaceId: string): Promise<WriterDeskDelivery> {
  let instructions: string | null = null
  let instructionsState: WriterDeskDelivery['instructions'] = 'none'
  try {
    const { data, error } = await client.from('client_workspaces').select('agent_config').eq('id', workspaceId).maybeSingle()
    if (error) instructionsState = 'unavailable'
    else {
      const config = agentConfigSchema.safeParse((data as { agent_config?: unknown } | null)?.agent_config ?? {})
      instructions = config.success && config.data.customInstructions?.trim() ? config.data.customInstructions : null
      instructionsState = instructions ? 'present' : 'none'
    }
  } catch {
    instructionsState = 'unavailable'
  }

  let habits: string | null = null
  let habitsState: WriterDeskDelivery['habits'] = 'none'
  try {
    const read = await loadChatPreferencesWithStatus(client, workspaceId)
    habits = read.ok ? formatChatPreferencesForPrompt(read.preferences) || null : null
    habitsState = !read.ok ? 'unavailable' : habits ? 'present' : 'none'
  } catch {
    habitsState = 'unavailable'
  }

  return { block: writerDeskBlock(instructions, habits), instructions: instructionsState, habits: habitsState }
}
