import { z } from 'zod'

export const PREVIEW_AGENT_TOOL_NAMES = [
  'preview_get_status', 'preview_get_brand', 'preview_list_content', 'preview_get_calendar',
  'preview_list_operations', 'preview_save_content', 'preview_move_content', 'preview_set_automation', 'preview_set_connector',
] as const
export type PreviewAgentToolName = typeof PREVIEW_AGENT_TOOL_NAMES[number]
const empty = z.strictObject({})
const id = z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const status = z.enum(['brief', 'draft', 'needs_edits', 'ready_for_review'])
const platform = z.enum(['linkedin', 'instagram'])
const schemas = {
  preview_get_status: empty, preview_get_brand: empty, preview_list_content: empty, preview_get_calendar: empty, preview_list_operations: empty,
  preview_save_content: z.strictObject({ id, title: z.string().trim().min(1).max(300), body: z.string().max(20000), channel: platform, status }),
  preview_move_content: z.strictObject({ contentId: id, status }),
  preview_set_automation: z.strictObject({ automationId: id, enabled: z.boolean() }),
  preview_set_connector: z.strictObject({ platform, connected: z.boolean(), accountName: z.string().max(200).nullable() }),
} as const
const descriptions: Record<PreviewAgentToolName, string> = {
  preview_get_status: 'Read the current client status and counts.',
  preview_get_brand: 'Read the immutable client voice and audience.',
  preview_list_content: 'List this client’s saved content.',
  preview_get_calendar: 'Read this client’s scheduled content calendar.',
  preview_list_operations: 'List this client’s automations and connector account choices.',
  preview_save_content: 'Create or replace a draft with a client-prefixed content ID. Only pre-approval statuses are allowed.',
  preview_move_content: 'Move existing content to a pre-approval status.',
  preview_set_automation: 'Set an existing automation’s enabled state.',
  preview_set_connector: 'Set a connector state using only an account from its supplied catalogue; disconnect with accountName null.',
}
export const PREVIEW_AGENT_TOOL_REGISTRATIONS = PREVIEW_AGENT_TOOL_NAMES.map((name) => ({ name, description: descriptions[name], inputSchema: schemas[name], jsonSchema: z.toJSONSchema(schemas[name]) }))
