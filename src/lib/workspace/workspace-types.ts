import { z } from 'zod'

// ─── Agent Config (stored as JSONB on client_workspaces) ───

export const agentConfigSchema = z.object({
  autoApproveEnabled: z.boolean().default(false),
  autoApproveThreshold: z.number().min(0).max(100).default(90),
  reviewThreshold: z.number().min(0).max(100).default(70),
  preferredFormats: z
    .array(z.enum(['carousel', 'video', 'text', 'audio', 'infographic']))
    .default([]),
  maxDailyTokenBudget: z.number().default(100000),
  enabledTools: z.array(z.string()).default([]),
  customInstructions: z.string().max(2000).optional(),
})

export type AgentConfig = z.infer<typeof agentConfigSchema>

// ─── Workspace Row (matches DB schema) ───

export interface WorkspaceRow {
  id: string
  name: string
  slug: string
  lens_id: string | null
  brand_kit_id: string | null
  agent_config: AgentConfig
  created_by: string
  created_at: string
  updated_at: string
  archived_at: string | null
  // ─── New (Clients section, U2) ───
  am_user_id: string | null
  editorial_owner_name: string | null
  interview_date: string | null
  primary_beats: string[]
  next_refresh_due: string | null
  updated_by: string | null
  version: number
  // Draft writing samples for SampleStep — persisted so the AM does not
  // lose pasted content on page reload (2026-05-12).
  sample_inputs: string[]
}

// ─── API Input Types ───

export interface CreateWorkspaceInput {
  name: string
  slug: string
  lens_id?: string
  brand_kit_id?: string
  agent_config?: Partial<AgentConfig>
}

export interface UpdateWorkspaceInput {
  name?: string
  slug?: string
  lens_id?: string | null
  brand_kit_id?: string | null
  agent_config?: Partial<AgentConfig>
}

// ─── Workspace with Relations (for detail views) ───

export interface WorkspaceWithRelations extends WorkspaceRow {
  lenses?: { id: string; name: string; description: string | null } | null
  brand_kits?: { id: string; name: string } | null
}

// ─── Workspace Content Stats (materialized stats table) ───

export interface WorkspaceContentStats {
  workspace_id: string
  draft_count: number
  pending_review_count: number
  approved_count: number
  published_count: number
  updated_at: string
}

// ─── Review Status ───

export const REVIEW_STATUSES = [
  'draft',
  'pending_review',
  'approved',
  'rejected',
  'published',
] as const

export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

// ─── Slug Validation ───

export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 60)
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(slug)
}
