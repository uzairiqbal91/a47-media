import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { generateEditorialGuidelineDraft } from '@/lib/clients/editorial-guideline-seeder'
import { buildBrandResearchForWorkspace } from '@/lib/clients/build-brand-research'
import {
  upsertEditorialGuideline,
  insertGuidelineVersion,
} from '@/lib/clients/editorial-guideline-persistence'
import { writeAuditLog } from '@/lib/clients/audit-log'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import { getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'

/**
 * POST /api/clients/[workspaceId]/editorial-guideline/generate
 *
 * Runs the Config Seeder over the workspace's Definitive Master Lens,
 * sample inputs, lens onboarding interview, and client metadata. Persists
 * the seeder output as a new draft `editorial_guideline_versions` row.
 *
 * Server-side defense-in-depth (R1): the workspace must have a Master Lens
 * with `is_current=true AND is_definitive=true`. The UI hides the button when
 * this isn't true, but a direct caller would otherwise bypass the gate.
 *
 * `maxDuration = 300` because the Config Seeder can sit at 60-90s on a
 * full-input run; 300 is the Vercel ceiling and gives headroom.
 *
 * 201 → `{ guideline_id, version_id, version_number, json_payload }`
 * 400 → `{ error: 'no_definitive_master_lens' }` — gate failed
 * 401 → unauthenticated
 * 403 → not staff, or workspace missing / archived
 * 409 → `{ error: 'generate_in_progress' }` — another generate is currently
 *       running for this workspace (B4 / rel-003 advisory lock). The AM
 *       should wait for the in-flight run to complete (or fail) before
 *       retrying. Most often happens on a double-click of the button.
 * 422 → `{ error: 'validation_error', details: { missing, extra,
 *       type_mismatches } }` — Config Seeder output failed schema validation
 *       (permanent — do NOT retry; per B3 / api-010, 5xx implies retry-after
 *       semantics, which is wrong for permanent validation failures)
 * 500 → `{ error: 'ai_error', detail }` — transient AI/network failure, OR
 *       persistence failure
 */

export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  // ─── Auth ───
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // ─── Staff cross-access ───
  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const workspace = session.workspace as {
    name: string
    am_user_id: string | null
    editorial_owner_name: string | null
    interview_date: string | null
    primary_beats: string[] | null
    lens_id: string | null
  }

  // ─── R1 defense-in-depth: Definitive Master Lens required ───
  if (!workspace.lens_id) {
    return NextResponse.json(
      { error: 'no_definitive_master_lens' },
      { status: 400 },
    )
  }

  const { data: masterVersion } = await session.client
    .from('lens_versions')
    .select('id, json_payload, lens_type, is_current, is_definitive')
    .eq('lens_id', workspace.lens_id)
    .eq('lens_type', 'master')
    .eq('is_current', true)
    .eq('is_definitive', true)
    .maybeSingle()

  if (!masterVersion) {
    return NextResponse.json(
      { error: 'no_definitive_master_lens' },
      { status: 400 },
    )
  }

  const masterLensMd = getMasterLensMarkdown(
    masterVersion as { lens_type?: string | null; json_payload?: unknown },
  )
  if (!masterLensMd) {
    return NextResponse.json(
      { error: 'no_definitive_master_lens' },
      { status: 400 },
    )
  }

  // ─── Context: sample_inputs (not in staff client's select; fetch separately) ───
  const { data: workspaceRow } = await session.client
    .from('client_workspaces')
    .select('sample_inputs')
    .eq('id', workspaceId)
    .maybeSingle()
  const sampleInputs = (workspaceRow as { sample_inputs: unknown } | null)
    ?.sample_inputs ?? []

  // ─── Context: lens onboarding interview row ───
  const { data: interviewRow } = await session.client
    .from('client_interviews')
    .select('transcript, captured_answers')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const interview = (interviewRow as {
    transcript: string | null
    captured_answers: Record<string, unknown> | null
  } | null) ?? { transcript: null, captured_answers: null }

  // ─── Context: client metadata ───
  const clientMetadata = {
    name: workspace.name,
    am_user_id: workspace.am_user_id,
    editorial_owner_name: workspace.editorial_owner_name,
    interview_date: workspace.interview_date,
    primary_beats: workspace.primary_beats ?? [],
  }

  // ─── In-flight lock (B4 / rel-003): serialise concurrent generates per
  //      workspace. The lock is keyed on (workspaceId, op) — separate ops
  //      on the same workspace don't contend. A double-click here returns
  //      409 `{error: 'generate_in_progress'}` without touching the LLM.
  //      The lock is released by withAdvisoryLock's finally even on
  //      throw, so a partial LLM failure doesn't strand the lock.
  const lockKey = hashLockKey(`${workspaceId}:editorial_guideline:generate`)
  // Brand research from the scrape (Stage 2b): the stored visual identity + provenance. When
  // present, the seeder drafts §16–§19 from it; when absent, it drafts from samples + interview
  // exactly as before. `undefined` if no scrape has been read yet — never a hard dependency.
  const research = await buildBrandResearchForWorkspace(session.client, workspaceId)

  const locked = await withAdvisoryLock(session.client, lockKey, async () => {
    // ─── Run the orchestrator ───
    const result = await generateEditorialGuidelineDraft(session.client, {
      workspaceId,
      masterLensMarkdown: masterLensMd,
      sampleInputs,
      lensInterview: {
        transcript: interview.transcript,
        answers: interview.captured_answers,
      },
      clientMetadata,
      createdByUserId: user.id,
      research,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    if (result.status === 'ai_error') {
      return NextResponse.json(
        { error: 'ai_error', detail: result.message },
        { status: 500 },
      )
    }
    if (result.status === 'validation_error') {
      // B3 / api-010: permanent schema-validation failures return 422
      // (Unprocessable Entity). 5xx implies retry-after semantics, which is
      // wrong here — the Config Seeder produced a payload that will never
      // satisfy the spec without prompt + spec changes upstream.
      return NextResponse.json(
        {
          error: 'validation_error',
          details: {
            missing: result.missing,
            extra: result.extra,
            type_mismatches: result.typeMismatches,
          },
        },
        { status: 422 },
      )
    }

    // ─── Persist: upsert parent + insert version ───
    let guidelineId: string
    let versionRow
    try {
      const upsert = await upsertEditorialGuideline(session.client, {
        workspaceId,
        createdByUserId: user.id,
      })
      guidelineId = upsert.id

      versionRow = await insertGuidelineVersion(session.client, {
        guidelineId,
        jsonPayload: result.payload as unknown as Record<string, unknown>,
        createdByUserId: user.id,
      })
    } catch (err) {
      return NextResponse.json(
        {
          error: 'Failed to persist editorial guideline version',
          detail: (err as Error).message,
        },
        { status: 500 },
      )
    }

    // ─── Audit row (best-effort) ───
    await writeAuditLog(session.client, {
      workspaceId,
      field: 'editorial_guideline_generated',
      oldValue: null,
      newValue: {
        version_id: versionRow.id,
        version_number: versionRow.version_number,
      },
      changedByUserId: user.id,
    })

    return NextResponse.json(
      {
        guideline_id: guidelineId,
        version_id: versionRow.id,
        version_number: versionRow.version_number,
        json_payload: versionRow.json_payload,
      },
      { status: 201 },
    )
  })

  if (!locked.acquired) {
    return NextResponse.json(
      { error: 'generate_in_progress' },
      { status: 409 },
    )
  }
  return locked.result
}
