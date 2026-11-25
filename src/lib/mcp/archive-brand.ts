/**
 * ENG-2110 — `archive_brand`: "remove Kettle & Co" in chat.
 *
 * Archives a brand made in chat (`origin = 'chat'`), after the person confirms. Archiving hides it from
 * their brands and Mission Control and frees one of a customer's 5 brand slots (`create_brand_workspace`
 * counts only unarchived brands). Nothing is deleted: its ads, posts and voice are kept, and its
 * automations are paused by the archive trigger. Agency client workspaces are archived in Mission Control,
 * never from chat. The caller must own the brand or be staff (`resolveWorkspaceActor`), never an invited
 * review-only client.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { archiveWorkspace } from '@/lib/clients/archive-workspace'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { checkGuestWorkspace } from '@/lib/workspace/guest-own-account'

export type ArchiveBrandInput = { workspaceId: string; confirm?: boolean }
export type ArchiveBrandOutcome = { ok: boolean; text: string; isError?: boolean }

export type ArchiveBrandDeps = {
  resolveActor?: typeof resolveWorkspaceActor
  archive?: typeof archiveWorkspace
}

const NOT_YOURS = 'That is not a brand you can archive. Nothing was changed.'
const RETRY = 'The brand could not be read just now. Try again. Nothing was changed.'

export function archiveQuestionText(name: string): string {
  return [
    `Archiving ${name} removes it from your brands and frees one of your brand slots.`,
    'Its ads, posts and voice are kept, and its automations stop. Nothing is deleted.',
    'If they say yes, call archive_brand again with confirm: true.',
  ].join(' ')
}

export async function archiveBrand(
  service: SupabaseClient,
  publisherId: string,
  input: ArchiveBrandInput,
  deps: ArchiveBrandDeps = {},
): Promise<ArchiveBrandOutcome> {
  const actor = await (deps.resolveActor ?? resolveWorkspaceActor)(input.workspaceId, publisherId, service)
  if (!actor.ok) {
    return actor.reason === 'infra_error' ? { ok: false, text: RETRY, isError: true } : { ok: false, text: NOT_YOURS }
  }
  if (actor.via !== 'owner' && actor.via !== 'staff') return { ok: false, text: NOT_YOURS }
  const workspace = actor.workspace
  if (workspace.is_personal === true || workspace.origin !== 'chat') {
    return { ok: false, text: `${workspace.name} was not made in chat, so it is archived in Mission Control, not here. Nothing was changed.` }
  }

  // ENG-2365: owning the row is not enough for a guest. Read here, beside the write: it may have changed since the call began.
  const guest = await checkGuestWorkspace(service, publisherId, workspace.id)
  if (guest === 'unknown') return { ok: false, text: RETRY, isError: true }
  if (guest === 'refused') return { ok: false, text: NOT_YOURS }

  if (input.confirm !== true) return { ok: true, text: archiveQuestionText(workspace.name) }

  let result: Awaited<ReturnType<typeof archiveWorkspace>>
  try {
    result = await (deps.archive ?? archiveWorkspace)(service, { workspaceId: workspace.id, actorUserId: publisherId })
  } catch (error) {
    console.error('[mcp/archive-brand] archive failed', error instanceof Error ? error.message : 'unknown')
    return { ok: false, isError: true, text: 'The brand could not be archived just now. Try again. Nothing was changed.' }
  }
  switch (result.status) {
    case 'ok':
      return { ok: true, text: `${workspace.name} is archived. Its ads, posts and voice are kept, and a brand slot is free.` }
    case 'already_archived':
      return { ok: true, text: `${workspace.name} was already archived.` }
    case 'not_found':
      return { ok: false, text: NOT_YOURS }
  }
}
