import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  migratePublisherToWorkspaces,
  migrateAllPublishers,
} from '@/lib/workspace/workspace-migration'

export const maxDuration = 120

/**
 * POST /api/workspaces/migrate
 *
 * Triggers data migration to cluster existing content into workspaces.
 *
 * Body:
 *   - { mode: 'self' }     — migrate current user's data only
 *   - { mode: 'all' }      — migrate all publishers (admin only, requires service client)
 *   - { mode: 'dry-run' }  — report what would be migrated without making changes
 *
 * Idempotent: safe to call multiple times.
 *
 * ─── Staff gate (B5 / sec-04) ───
 *
 * Every mode requires `is_staff(auth.uid()) = true`. The check sits ABOVE
 * the mode branching so the `dry-run` branch — which uses
 * `createServiceClient()` to count rows across 9 platform tables — can no
 * longer be used by any signed-in user to enumerate platform dataset size.
 * The `mode: 'all'` branch keeps its stricter `ADMIN_USER_IDS` allowlist on
 * top of the staff gate.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // ─── Staff gate (B5 / sec-04) ───
  // Hoisted above mode branching so `dry-run` is also gated. Previously
  // `dry-run` skipped this and used a service client to count rows across
  // 9 platform tables — every signed-in user could probe dataset size.
  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
  if (staffError || !isStaff) {
    return NextResponse.json({ error: 'Staff access required' }, { status: 403 })
  }

  const body = await req.json()
  const mode = body.mode || 'self'

  if (mode === 'self') {
    const serviceClient = await createServiceClient()
    const report = await migratePublisherToWorkspaces(user.id, serviceClient)
    return NextResponse.json({ report })
  }

  if (mode === 'all') {
    // Admin-only: stricter than `is_staff`. Restrict to allowlisted user IDs.
    const adminIds = (process.env.ADMIN_USER_IDS || '').split(',').filter(Boolean)
    if (!adminIds.includes(user.id)) {
      return NextResponse.json({ error: 'Forbidden: admin access required' }, { status: 403 })
    }
    const serviceClient = await createServiceClient()
    const reports = await migrateAllPublishers(serviceClient)

    const summary = {
      totalPublishers: reports.length,
      totalWorkspacesCreated: reports.reduce((a, r) => a + r.workspacesCreated, 0),
      totalRunsAssigned: reports.reduce((a, r) => a + r.runsAssigned, 0),
      totalContentOutputsAssigned: reports.reduce((a, r) => a + r.contentOutputsAssigned, 0),
      totalErrors: reports.reduce((a, r) => a + r.errors.length, 0),
      publishersWithErrors: reports.filter((r) => r.errors.length > 0).map((r) => ({
        publisherId: r.publisherId,
        errors: r.errors,
      })),
    }

    return NextResponse.json({ summary, reports })
  }

  if (mode === 'dry-run') {
    // Just report current state
    const serviceClient = await createServiceClient()

    const tables = [
      'runs', 'content_outputs', 'lenses', 'brand_kits', 'automations',
      'social_connections', 'ai_video_generations', 'brand_documents', 'user_templates',
    ]

    const counts: Record<string, { total: number; migrated: number; remaining: number }> = {}

    for (const table of tables) {
      const { count: total } = await serviceClient
        .from(table)
        .select('*', { count: 'exact', head: true })

      const { count: migrated } = await serviceClient
        .from(table)
        .select('*', { count: 'exact', head: true })
        .not('client_workspace_id', 'is', null)

      counts[table] = {
        total: total ?? 0,
        migrated: migrated ?? 0,
        remaining: (total ?? 0) - (migrated ?? 0),
      }
    }

    const { count: workspaceCount } = await serviceClient
      .from('client_workspaces')
      .select('*', { count: 'exact', head: true })
      .eq('workspace_kind', 'standard')
      .is('archived_at', null)

    return NextResponse.json({
      workspaces: workspaceCount ?? 0,
      tables: counts,
      readyForCutover: Object.values(counts).every((c) => c.remaining === 0),
    })
  }

  return NextResponse.json({ error: 'Invalid mode. Use: self, all, or dry-run' }, { status: 400 })
}
