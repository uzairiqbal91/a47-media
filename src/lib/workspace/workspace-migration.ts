/**
 * Data migration utilities for clustering existing content into workspaces.
 *
 * Strategy: One workspace per active (non-archived) lens.
 * - Runs are assigned via lens_version_id → lens_versions.lens_id → workspace
 * - Content outputs inherit workspace from their parent run
 * - Automations are assigned via their lens_id
 * - Brand kits, brand documents, user templates, social connections, ai_video_generations
 *   are assigned to the user's "default" workspace (first created)
 * - Already-migrated rows (client_workspace_id IS NOT NULL) are skipped
 *
 * Idempotent: safe to run multiple times.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { generateSlug } from './workspace-types'

export interface MigrationReport {
  publisherId: string
  workspacesCreated: number
  runsAssigned: number
  contentOutputsAssigned: number
  automationsAssigned: number
  lensesAssigned: number
  brandKitsAssigned: number
  brandDocumentsAssigned: number
  userTemplatesAssigned: number
  socialConnectionsAssigned: number
  aiVideosAssigned: number
  errors: string[]
}

/**
 * Migrate a single publisher's data into workspaces.
 * Creates one workspace per active lens, then assigns existing rows.
 */
export async function migratePublisherToWorkspaces(
  publisherId: string,
  client: SupabaseClient
): Promise<MigrationReport> {
  const report: MigrationReport = {
    publisherId,
    workspacesCreated: 0,
    runsAssigned: 0,
    contentOutputsAssigned: 0,
    automationsAssigned: 0,
    lensesAssigned: 0,
    brandKitsAssigned: 0,
    brandDocumentsAssigned: 0,
    userTemplatesAssigned: 0,
    socialConnectionsAssigned: 0,
    aiVideosAssigned: 0,
    errors: [],
  }

  // 1. Get all active lenses for this publisher
  const { data: lenses, error: lensError } = await client
    .from('lenses')
    .select('id, name')
    .eq('publisher_id', publisherId)
    .is('archived_at', null)
    .order('created_at', { ascending: true })

  if (lensError) {
    report.errors.push(`Failed to fetch lenses: ${lensError.message}`)
    return report
  }

  if (!lenses || lenses.length === 0) {
    report.errors.push('No active lenses found — nothing to migrate')
    return report
  }

  // 2. Create workspaces per lens (skip if already exists for this lens)
  const lensToWorkspace = new Map<string, string>()
  let defaultWorkspaceId: string | null = null

  for (const lens of lenses) {
    // Check if workspace already exists for this lens
    const { data: existing } = await client
      .from('client_workspaces')
      .select('id')
      .eq('lens_id', lens.id)
      .eq('created_by', publisherId)
      .is('archived_at', null)
      .limit(1)
      .single()

    if (existing) {
      lensToWorkspace.set(lens.id, existing.id)
      if (!defaultWorkspaceId) defaultWorkspaceId = existing.id
      continue
    }

    // Create workspace
    const slug = generateSlug(lens.name)
    // Ensure slug uniqueness by appending random suffix if needed
    const { data: slugCheck } = await client
      .from('client_workspaces')
      .select('id')
      .eq('slug', slug)
      .limit(1)
      .single()

    const finalSlug = slugCheck
      ? `${slug}-${Math.random().toString(36).slice(2, 6)}`
      : slug

    const { data: workspace, error: wsError } = await client
      .from('client_workspaces')
      .insert({
        name: lens.name,
        slug: finalSlug,
        lens_id: lens.id,
        created_by: publisherId,
        agent_config: {},
      })
      .select('id')
      .single()

    if (wsError || !workspace) {
      report.errors.push(`Failed to create workspace for lens "${lens.name}": ${wsError?.message}`)
      continue
    }

    lensToWorkspace.set(lens.id, workspace.id)
    if (!defaultWorkspaceId) defaultWorkspaceId = workspace.id
    report.workspacesCreated++
  }

  if (!defaultWorkspaceId) {
    report.errors.push('No workspaces available after creation — cannot assign data')
    return report
  }

  // 3. Assign lenses to their workspaces
  for (const [lensId, workspaceId] of lensToWorkspace) {
    const { data: updated } = await client
      .from('lenses')
      .update({ client_workspace_id: workspaceId })
      .eq('id', lensId)
      .is('client_workspace_id', null)
      .select('id')

    report.lensesAssigned += updated?.length ?? 0
  }

  // 4. Assign runs via their lens_version → lens → workspace
  for (const [lensId, workspaceId] of lensToWorkspace) {
    // Get all lens_version IDs for this lens
    const { data: versions } = await client
      .from('lens_versions')
      .select('id')
      .eq('lens_id', lensId)

    if (!versions || versions.length === 0) continue

    const versionIds = versions.map((v) => v.id)

    // Update runs that use any of these lens versions and don't have a workspace yet
    const { data: _upd } = await client
      .from('runs')
      .update({ client_workspace_id: workspaceId })
      .in('lens_version_id', versionIds)
      .is('client_workspace_id', null)
      .select('id')

    report.runsAssigned += _upd?.length ?? 0
  }

  // 4b. Catch-all: assign runs with NULL lens_version_id to default workspace
  const { data: orphanedRuns } = await client
    .from('runs')
    .update({ client_workspace_id: defaultWorkspaceId })
    .eq('publisher_id', publisherId)
    .is('client_workspace_id', null)
    .select('id')

  report.runsAssigned += orphanedRuns?.length ?? 0

  // 5. Assign content_outputs via their parent run's workspace
  // Use SQL for this cross-table update since Supabase JS doesn't support joins in UPDATE
  const { data: coResult } = await client.rpc('assign_content_outputs_workspace', {
    p_publisher_id: publisherId,
  })
  // Fallback: if RPC doesn't exist, batch by workspace_id
  if (coResult === null) {
    // Group runs by workspace_id, then batch-update content_outputs per workspace
    const { data: migratedRuns } = await client
      .from('runs')
      .select('id, client_workspace_id')
      .eq('publisher_id', publisherId)
      .not('client_workspace_id', 'is', null)

    if (migratedRuns) {
      // Group run IDs by workspace
      const runsByWorkspace = new Map<string, string[]>()
      for (const run of migratedRuns) {
        const wsId = run.client_workspace_id as string
        const ids = runsByWorkspace.get(wsId) || []
        ids.push(run.id)
        runsByWorkspace.set(wsId, ids)
      }

      // Batch update per workspace (1 query per workspace instead of 1 per run)
      for (const [wsId, runIds] of runsByWorkspace) {
        const { data: _upd } = await client
          .from('content_outputs')
          .update({ client_workspace_id: wsId })
          .in('run_id', runIds)
          .is('client_workspace_id', null)
          .select('id')

        report.contentOutputsAssigned += _upd?.length ?? 0
      }
    }
  }

  // 6. Assign automations via their lens_id → workspace
  for (const [lensId, workspaceId] of lensToWorkspace) {
    const { data: _upd } = await client
      .from('automations')
      .update({ client_workspace_id: workspaceId })
      .eq('lens_id', lensId)
      .eq('publisher_id', publisherId)
      .is('client_workspace_id', null)
      .select('id')

    report.automationsAssigned += _upd?.length ?? 0
  }

  // 7. Assign publisher-scoped tables to default workspace
  // (brand_kits, brand_documents, user_templates, social_connections, ai_video_generations)

  const publisherScopedTables = [
    { table: 'brand_kits', reportKey: 'brandKitsAssigned' as const },
    { table: 'brand_documents', reportKey: 'brandDocumentsAssigned' as const },
    { table: 'user_templates', reportKey: 'userTemplatesAssigned' as const },
    { table: 'social_connections', reportKey: 'socialConnectionsAssigned' as const },
    { table: 'ai_video_generations', reportKey: 'aiVideosAssigned' as const },
  ]

  for (const { table, reportKey } of publisherScopedTables) {
    const { data: _upd } = await client
      .from(table)
      .update({ client_workspace_id: defaultWorkspaceId })
      .eq('publisher_id', publisherId)
      .is('client_workspace_id', null)
      .select('id')

    report[reportKey] += _upd?.length ?? 0
  }

  // 8. Assign workspace brand_kit if publisher has one
  const { data: brandKit } = await client
    .from('brand_kits')
    .select('id')
    .eq('publisher_id', publisherId)
    .limit(1)
    .single()

  if (brandKit) {
    await client
      .from('client_workspaces')
      .update({ brand_kit_id: brandKit.id })
      .eq('created_by', publisherId)
      .is('brand_kit_id', null)
  }

  return report
}

/**
 * Migrate ALL publishers. Returns array of reports.
 */
export async function migrateAllPublishers(
  client: SupabaseClient
): Promise<MigrationReport[]> {
  // Get distinct publishers with active lenses
  const { data: publishers } = await client
    .from('lenses')
    .select('publisher_id')
    .is('archived_at', null)

  if (!publishers) return []

  const uniquePublisherIds = Array.from(new Set(publishers.map((p) => p.publisher_id)))
  const reports: MigrationReport[] = []

  for (const publisherId of uniquePublisherIds) {
    const report = await migratePublisherToWorkspaces(publisherId, client)
    reports.push(report)
  }

  return reports
}
