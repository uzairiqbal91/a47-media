import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { isFixedNothingNewReason, NOTHING_NEW_REASON, taskFoundNothingNew } from '@/lib/agent/automation-finish-line'
import { failedAdGenerationNote } from '@/lib/automation/ad-video-failed'
import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { isEvergreenBeat } from '@/lib/automation/evergreen-beat'
import { isVariety } from '@/lib/automation/variety'
import { currentRunNote, isSlotNote, missedSlotNote, settleSlotNoteOnClaim, type SlotRow } from '@/lib/automation/slot-note'
import { notifyAutomationOutcome } from '@/lib/automation/notify'
import { ownerMayRun } from '@/lib/automation/owner-may-run'
import { runWorkspaceAgentTurn, type AgentTurnOutcome } from '@/lib/automation/agent-runner'
import { readStartedBy, startedByLabel } from '@/lib/automation/started-by'
import { readDraftIdForAgentTask } from '@/lib/automation/finish-notify'
import {
  automationPageUrl,
  makesLabel,
  outputFromBody,
  quoteAdAutomation,
  quoteStoryAutomation,
  readAutomationOutput,
  resolveAdPage,
  resultUrlFor,
  type AdAutomationQuote,
  type AutomationOutput,
} from '@/lib/automation/output-type'
import {
  AD_UNPRICED_MESSAGE,
  assessAdUsage,
  executeAdAutomation,
  OWNER_CANNOT_GENERATE_MESSAGE,
  refuseAdAutomation,
  waitForVideoSlot,
} from '@/lib/automation/run-ad'
import { executeStoryAutomation } from '@/lib/automation/run-story'
import { reelModeRefusal } from '@/lib/mcp/reel-mode'
import { mcpToolActorForPublisher } from '@/lib/mcp/tool-access'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { createServiceClient } from '@/lib/supabase/server'
import {
  noteWorkspaceOutOfUsageSafely,
  resolveWorkspaceBilling,
  staffMayRunOnA47,
  workspaceCanPay,
} from '@/lib/usage/workspace-billing'
import {
  CLIENT_OUT_OF_USAGE_QUESTION,
  CUSTOMER_BRAND_OUT_OF_USAGE_NOTICE,
  OUT_OF_USAGE_NOTICE,
} from '@/lib/agent/client/chat-send-errors'
import {
  findWorkspaceMasterLensId,
  HOUSE_LENS_UNREADABLE_MESSAGE,
  NO_HOUSE_LENS_MESSAGE,
} from '@/lib/lens/approved-lens'

/**
 * Create, list, edit, pause, delete and run-now for one automation.
 * The website routes and the staff MCP tools both call this module, so the rules stay in one place.
 */

/**
 * ENG-2094: a post run writes from the workspace's House Lens, so a workspace with none is refused
 * before any agent turn or spend, with the fix named. A failed read is a retryable 503, never "none".
 * Ad runs don't use the lens and are never asked.
 */
export async function houseLensRefusal(client: SupabaseClient, workspaceId: string): Promise<Response | null> {
  const lens = await findWorkspaceMasterLensId(client, workspaceId)
  if (!lens.ok) {
    return NextResponse.json({ error: HOUSE_LENS_UNREADABLE_MESSAGE, reason: 'house_lens_unreadable' }, { status: 503 })
  }
  if (!lens.lensId) {
    return NextResponse.json({ error: NO_HOUSE_LENS_MESSAGE, reason: 'no_house_lens' }, { status: 400 })
  }
  return null
}

/** Same cap as the agent chat message. The instruction is the message each run sends. */
export const MAX_INSTRUCTION_LENGTH = 10000

/** One client workspace, not one person. Two staff cannot stack two budgets. */
export const MAX_AUTOMATIONS_PER_CLIENT = 10

export const DEFAULT_AUTOMATION_NAME = 'Untitled automation'
export const DEFAULT_SCHEDULE_TIME = '09:00:00'
/** Monday to Friday. The create dialog starts a weekly automation here. */
export const DEFAULT_WEEKDAYS = [1, 2, 3, 4, 5] as const

export const UTC_TIMEZONE_NOTE = 'Timezone UTC was used.'

const AUTOMATION_WITH_RELATIONS = `
  *,
  format_specs (
    id,
    format,
    spec_name
  ),
  lenses (
    id,
    name
  )
`

const SCHEDULE_TYPES = ['hourly', 'daily', 'weekly'] as const
type ScheduleType = (typeof SCHEDULE_TYPES)[number]

const TWO_MINUTES_MS = 2 * 60 * 1000

export type AutomationSummary = {
  id: string
  name: string
  status: string
  output_type: 'post' | 'ad' | 'story'
  makes: string
  schedule: {
    type: string
    time: string | null
    days: number[] | null
    timezone: string
  }
  last_run_at: string | null
  run_count: number
  automation_url: string | null
  product_url?: string
  confirmed_run_cents?: number | null
}

type Row = Record<string, unknown>

export function automationSummary(row: Row): AutomationSummary {
  const days = Array.isArray(row.schedule_days)
    ? row.schedule_days.filter((day): day is number => typeof day === 'number')
    : null
  const output = readAutomationOutput(row)
  const id = String(row.id ?? '')
  const workspaceId = typeof row.client_workspace_id === 'string' ? row.client_workspace_id : ''
  return {
    id,
    name: typeof row.name === 'string' ? row.name : '',
    status: typeof row.status === 'string' ? row.status : '',
    output_type: output.type,
    makes: makesLabel(output),
    schedule: {
      type: typeof row.schedule_type === 'string' ? row.schedule_type : '',
      time: typeof row.schedule_time === 'string' ? row.schedule_time : null,
      days,
      timezone: typeof row.timezone === 'string' && row.timezone ? row.timezone : 'UTC',
    },
    last_run_at: typeof row.last_run_at === 'string' ? row.last_run_at : null,
    run_count: typeof row.run_count === 'number' ? row.run_count : 0,
    automation_url: automationPageUrl(workspaceId, id),
    ...(output.type === 'ad'
      ? { product_url: output.productUrl, confirmed_run_cents: output.confirmedRunCents }
      : output.type === 'story'
        ? { confirmed_run_cents: output.confirmedRunCents }
        : {}),
  }
}

function isIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value })
    return true
  } catch {
    return false
  }
}

async function readWorkspaceTimezone(
  client: SupabaseClient,
  workspaceId: string,
): Promise<string | null> {
  try {
    const routine = await client
      .from('editorial_routines')
      .select('timezone')
      .eq('client_workspace_id', workspaceId)
      .limit(1)
      .maybeSingle()
    const routineZone = (routine.data as { timezone?: unknown } | null)?.timezone
    if (typeof routineZone === 'string' && routineZone.trim()) return routineZone.trim()

    const workspace = await client
      .from('client_workspaces')
      .select('created_by')
      .eq('id', workspaceId)
      .maybeSingle()
    const ownerId = (workspace.data as { created_by?: unknown } | null)?.created_by
    if (typeof ownerId !== 'string') return null
    const publisher = await client
      .from('publishers')
      .select('timezone')
      .eq('id', ownerId)
      .maybeSingle()
    const zone = (publisher.data as { timezone?: unknown } | null)?.timezone
    return typeof zone === 'string' && zone.trim() ? zone.trim() : null
  } catch (error) {
    console.error('[automation] workspace timezone read failed', error)
    return null
  }
}

/**
 * Input, then the workspace (its routine zone, then the owner's zone), then UTC.
 * `usedUtcFallback` is true only when neither the input nor the workspace supplied a real zone.
 */
export async function resolveAutomationTimezone(
  client: SupabaseClient,
  workspaceId: string,
  requested: unknown,
): Promise<{ timezone: string; usedUtcFallback: boolean }> {
  const raw = typeof requested === 'string' ? requested.trim() : ''
  if (raw && isIanaTimezone(raw)) return { timezone: raw, usedUtcFallback: false }
  const workspaceZone = await readWorkspaceTimezone(client, workspaceId)
  if (workspaceZone && isIanaTimezone(workspaceZone)) {
    return { timezone: workspaceZone, usedUtcFallback: false }
  }
  return { timezone: 'UTC', usedUtcFallback: true }
}

function normalizeScheduleTime(value: string | null | undefined): string {
  const raw = (value ?? '').trim()
  if (!raw) return DEFAULT_SCHEDULE_TIME
  if (/^\d{2}:\d{2}$/.test(raw)) return `${raw}:00`
  return raw
}

/** Fills the create dialog's defaults. The website still sends every field itself. */
export function buildMcpCreateBody(input: {
  workspaceId: string
  instruction: string
  name?: string | null
  scheduleType?: ScheduleType | null
  scheduleTime?: string | null
  scheduleDays?: number[] | null
  timezone: string
  evergreenBeat?: boolean | null
  /** ENG-2396: generate a fresh idea/episode on each run instead of repeating the same concept. */
  variety?: boolean | null
  outputType?: 'post' | 'ad' | 'story' | null
  productUrl?: string | null
  template?: string | null
  style?: string | null
  durationSec?: number | null
  /** ENG-2158: `reel` makes an organic Reel each run. Staff only. */
  adMode?: 'ad' | 'reel' | null
  confirmSpend?: boolean | null
}): Record<string, unknown> {
  const scheduleType = input.scheduleType ?? 'daily'
  const name = input.name?.trim() ? input.name.trim() : DEFAULT_AUTOMATION_NAME
  return {
    name,
    instruction: input.instruction,
    schedule_type: scheduleType,
    schedule_time: scheduleType === 'hourly' ? null : normalizeScheduleTime(input.scheduleTime),
    schedule_days: scheduleType === 'weekly'
      ? (input.scheduleDays ?? [...DEFAULT_WEEKDAYS])
      : null,
    timezone: input.timezone,
    evergreen_beat: input.evergreenBeat === true,
    variety: input.variety === true,
    client_workspace_id: input.workspaceId,
    ...(input.outputType ? { output_type: input.outputType } : {}),
    ...(input.outputType === 'ad'
      ? {
          product_url: input.productUrl ?? null,
          template: input.template ?? null,
          style: input.style ?? null,
          duration_sec: input.durationSec ?? null,
          ...(input.adMode ? { ad_mode: input.adMode } : {}),
          confirm_spend: input.confirmSpend === true,
        }
      : {}),
    ...(input.outputType === 'story'
      ? {
          template: input.template ?? null,
          style: input.style ?? null,
          duration_sec: input.durationSec ?? null,
          confirm_spend: input.confirmSpend === true,
        }
      : {}),
  }
}

async function requireGenerate(userId: string): Promise<Response | null> {
  return assertCanGenerate(await createServiceClient(), userId)
}

type ResolvedAdPage = { url: string; fromWebsite: boolean }

function adPageRefusal(reason: 'missing' | 'unread', missing: string): Response {
  if (reason === 'unread') {
    return NextResponse.json(
      { error: 'The brand page could not be read just now. Try again. Nothing was charged.' },
      { status: 503 },
    )
  }
  return NextResponse.json({ error: missing }, { status: 400 })
}

function adConfirmBody(quote: AdAutomationQuote, page: ResolvedAdPage) {
  const line = page.fromWebsite
    ? `This ${quote.noun} uses ${quote.usageDollars} each run, from ${page.url}. Say yes to continue.`
    : quote.line
  return { needs_confirm: true, line, usage_cents: quote.usageCents, product_url: page.url }
}

/**
 * ENG-2158: Reel mode is staff only, as on make_ad. The owner is who the automation runs as, so it is
 * the owner who must be staff. A failed lookup counts as a customer (reelModeRefusal fails closed).
 */
async function reelAutomationRefusal(output: AutomationOutput, ownerUserId: string): Promise<Response | null> {
  if (output.type !== 'ad' || output.mode !== 'reel') return null
  const service = await createServiceClient()
  const refused = await reelModeRefusal(ownerUserId, 'reel', (id) => mcpToolActorForPublisher(id, service))
  return refused ? NextResponse.json({ error: refused, reason: 'reel_staff_only' }, { status: 403 }) : null
}

/**
 * ENG-2158: the saved criteria with `ad_mode` matching the output: `reel` on a Reel, gone otherwise.
 * Every other key (the instruction, evergreen_beat) is kept. Unchanged criteria come back as the same value.
 */
export function criteriaWithAdMode(criteria: unknown, output: AutomationOutput): unknown {
  const record = criteria && typeof criteria === 'object' && !Array.isArray(criteria)
    ? criteria as Record<string, unknown>
    : null
  if (output.type === 'ad' && output.mode === 'reel') {
    return record?.ad_mode === 'reel' ? criteria : { ...(record ?? {}), ad_mode: 'reel' }
  }
  if (!record || !Object.prototype.hasOwnProperty.call(record, 'ad_mode')) return criteria
  const { ad_mode: _dropped, ...rest } = record
  return rest
}

function instructionText(criteria: unknown): string {
  if (!criteria || typeof criteria !== 'object') return ''
  const instruction = (criteria as { instruction?: unknown }).instruction
  return typeof instruction === 'string' ? instruction.trim() : ''
}

function oneRecord<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

export async function listAutomations(input: {
  userId: string
  userClient: SupabaseClient
  workspaceId: string | null
}): Promise<Response> {
  const { userId, userClient, workspaceId } = input
  let query
  if (workspaceId) {
    const actor = await resolveWorkspaceActor(workspaceId, userId)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    query = actor.client
      .from('automations')
      .select(AUTOMATION_WITH_RELATIONS)
      .eq('client_workspace_id', workspaceId)
  } else {
    query = userClient
      .from('automations')
      .select(AUTOMATION_WITH_RELATIONS)
      .eq('publisher_id', userId)
  }

  const { data: automations, error } = await query.order('created_at', { ascending: false })
  if (error) {
    console.error('Error fetching automations:', error)
    return NextResponse.json({ error: 'Failed to fetch automations' }, { status: 500 })
  }
  return NextResponse.json({ success: true, automations: automations || [] })
}

export async function getAutomation(input: {
  userId: string
  automationId: string
  workspaceId?: string
}): Promise<Response> {
  const auth = await authorizeAutomationById(input.automationId, input.userId)
  if (!auth.ok) return auth.response
  if (input.workspaceId && auth.workspaceId !== input.workspaceId) {
    return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
  }

  const { data: automation, error } = await auth.client
    .from('automations')
    .select(AUTOMATION_WITH_RELATIONS)
    .eq('id', input.automationId)
    .single()

  if (error || !automation) {
    return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
  }
  return NextResponse.json({ success: true, automation })
}

export async function createAutomation(input: {
  userId: string
  body: Record<string, unknown>
  /** MCP may create a paused row. The website leaves this unset and the row is active. */
  status?: 'active' | 'paused'
}): Promise<Response> {
  const { userId, body } = input

  if (!body.name || !(body.name as string).trim()) {
    return NextResponse.json({ error: 'Name is required' }, { status: 400 })
  }

  if (!body.schedule_type || !SCHEDULE_TYPES.includes(body.schedule_type as ScheduleType)) {
    return NextResponse.json({ error: 'Invalid schedule type' }, { status: 400 })
  }

  if ((body.schedule_type === 'daily' || body.schedule_type === 'weekly') && !body.schedule_time) {
    return NextResponse.json({ error: 'Schedule time is required for daily/weekly automations' }, { status: 400 })
  }

  if (body.schedule_type === 'weekly') {
    if (!Array.isArray(body.schedule_days) || body.schedule_days.length === 0) {
      return NextResponse.json({ error: 'At least one day must be selected for weekly automations' }, { status: 400 })
    }
    const validDays = body.schedule_days.every(
      (day) => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6,
    )
    if (!validDays) {
      return NextResponse.json({ error: 'Invalid day values in schedule_days' }, { status: 400 })
    }
  }

  const parsedOutput = outputFromBody(body)
  if (!parsedOutput.ok) {
    return NextResponse.json({ error: parsedOutput.error }, { status: 400 })
  }

  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
  if (parsedOutput.output.type === 'post' && !instruction) {
    return NextResponse.json({ error: 'An instruction is required' }, { status: 400 })
  }
  if (instruction.length > MAX_INSTRUCTION_LENGTH) {
    return NextResponse.json(
      { error: `Instruction must be ${MAX_INSTRUCTION_LENGTH.toLocaleString()} characters or less` },
      { status: 400 },
    )
  }

  if (!body.client_workspace_id) {
    return NextResponse.json({ error: 'A client workspace is required' }, { status: 400 })
  }

  const actor = await resolveWorkspaceActor(
    String(body.client_workspace_id),
    userId,
    undefined,
    { requireOnboarded: true },
  )
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const capabilityDenial = await requireGenerate(userId)
  if (capabilityDenial) return capabilityDenial

  const reelDenial = await reelAutomationRefusal(parsedOutput.output, userId)
  if (reelDenial) return reelDenial

  const clientWorkspaceId = actor.workspaceId
  // ENG-2377: only the server writes automations. The access, generate, count and spend checks in this
  // function are the gate; the insert below is the service client's. The count is the whole workspace's,
  // whoever made each one, and a count that cannot be read creates nothing.
  const service = actor.client
  const { count, error: countError } = await service
    .from('automations')
    .select('*', { count: 'exact', head: true })
    .eq('client_workspace_id', clientWorkspaceId)
  if (countError) {
    console.error('Error counting automations:', countError)
    return NextResponse.json({ error: 'Your automations could not be read just now. Try again.' }, { status: 503 })
  }

  if ((count || 0) >= MAX_AUTOMATIONS_PER_CLIENT) {
    return NextResponse.json({
      error: `This client already has the maximum of ${MAX_AUTOMATIONS_PER_CLIENT} automations. Delete one first.`,
    }, { status: 400 })
  }

  let confirmedRunCents: number | null = null
  if (parsedOutput.output.type === 'ad') {
    const page = await resolveAdPage(await createServiceClient(), clientWorkspaceId, parsedOutput.output.productUrl)
    if (!page.ok) return adPageRefusal(page.reason, 'A product link is required.')
    const quote = quoteAdAutomation(parsedOutput.output)
    if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: 400 })
    if (body.confirm_spend !== true) {
      return NextResponse.json(adConfirmBody(quote, page))
    }
    confirmedRunCents = quote.usageCents
  }
  if (parsedOutput.output.type === 'story') {
    if (!instruction) {
      return NextResponse.json(
        { error: 'A series theme instruction is required for a story video.' },
        { status: 400 },
      )
    }
    const quote = quoteStoryAutomation(parsedOutput.output)
    if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: 400 })
    if (body.confirm_spend !== true) {
      return NextResponse.json({ needs_confirm: true, line: quote.line, usage_cents: quote.usageCents })
    }
    confirmedRunCents = quote.usageCents
  }

  const savingAd = parsedOutput.output.type === 'ad' ? parsedOutput.output : null
  const savingStory = parsedOutput.output.type === 'story' ? parsedOutput.output : null
  // Story videos always get variety on by default.
  const varietyOn = body.variety === true || parsedOutput.output.type === 'story'
  const { data: automation, error } = await service
    .from('automations')
    .insert({
      publisher_id: userId,
      client_workspace_id: clientWorkspaceId,
      name: (body.name as string).trim(),
      status: input.status === 'paused' ? 'paused' : 'active',
      schedule_type: body.schedule_type,
      schedule_time: body.schedule_time || null,
      schedule_days: body.schedule_type === 'weekly' ? body.schedule_days : null,
      timezone: body.timezone || 'UTC',
      selection_criteria: {
        ...(instruction ? { instruction } : {}),
        ...(body.evergreen_beat === true ? { evergreen_beat: true } : {}),
        ...(varietyOn ? { variety: true } : {}),
        ...(savingAd?.mode === 'reel' ? { ad_mode: 'reel' } : {}),
      },
      format_spec_id: null,
      lens_id: null,
      output_type: parsedOutput.output.type,
      ad_product_url: savingAd?.productUrl || null,
      ad_template: savingAd?.template ?? savingStory?.template ?? null,
      ad_style: savingAd?.style ?? savingStory?.style ?? null,
      ad_duration_sec: savingAd?.durationSec ?? savingStory?.durationSec ?? null,
      confirmed_run_cents: confirmedRunCents,
    })
    .select(AUTOMATION_WITH_RELATIONS)
    .single()

  if (error) {
    console.error('Error creating automation:', error)
    if ((error as { code?: string }).code === '23502') {
      return NextResponse.json(
        { error: 'The automations engine is not fully cut over yet (a database migration is pending). Please try again shortly.' },
        { status: 503 },
      )
    }
    return NextResponse.json({ error: 'Failed to create automation' }, { status: 500 })
  }

  return NextResponse.json({ success: true, automation })
}

export async function updateAutomation(input: {
  userId: string
  userClient: SupabaseClient
  automationId: string
  body: Record<string, unknown>
  workspaceId?: string
}): Promise<Response> {
  const { userId, userClient, automationId, body } = input
  const auth = await authorizeAutomationById(automationId, userId)
  if (!auth.ok) return auth.response
  if (input.workspaceId && auth.workspaceId !== input.workspaceId) {
    return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
  }

  const capabilityDenial = await requireGenerate(userId)
  if (capabilityDenial) return capabilityDenial

  const { client } = auth
  const { data: currentRow, error: currentError } = await client
    .from('automations')
    .select('selection_criteria, output_type, ad_product_url, ad_template, ad_style, ad_duration_sec, confirmed_run_cents, last_result_id, status')
    .eq('id', automationId)
    .single()
  if (currentError || !currentRow) {
    return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
  }
  const currentOutput = readAutomationOutput(currentRow as Row)
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() }

  if (body.name !== undefined) {
    if (!(body.name as string).trim()) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 })
    }
    updates.name = (body.name as string).trim()
  }

  if (body.schedule_type !== undefined) {
    if (!SCHEDULE_TYPES.includes(body.schedule_type as ScheduleType)) {
      return NextResponse.json({ error: 'Invalid schedule type' }, { status: 400 })
    }
    updates.schedule_type = body.schedule_type
  }

  if (body.schedule_time !== undefined) updates.schedule_time = body.schedule_time
  if (body.schedule_days !== undefined) {
    if (body.schedule_days !== null) {
      if (
        !Array.isArray(body.schedule_days)
        || !body.schedule_days.every(
          (day) => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6,
        )
      ) {
        return NextResponse.json({ error: 'Invalid day values in schedule_days' }, { status: 400 })
      }
    }
    updates.schedule_days = body.schedule_days
  }

  if (body.timezone !== undefined) updates.timezone = body.timezone

  if (body.instruction !== undefined || body.evergreen_beat !== undefined || body.variety !== undefined) {
    const existing = (currentRow as Row).selection_criteria
    const criteria = existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {}
    if (body.instruction !== undefined) {
      const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
      if (!instruction) {
        return NextResponse.json({ error: 'An instruction is required' }, { status: 400 })
      }
      if (instruction.length > MAX_INSTRUCTION_LENGTH) {
        return NextResponse.json(
          { error: `Instruction must be ${MAX_INSTRUCTION_LENGTH.toLocaleString()} characters or less` },
          { status: 400 },
        )
      }
      criteria.instruction = instruction
    }
    if (body.evergreen_beat !== undefined) {
      if (body.evergreen_beat === true) criteria.evergreen_beat = true
      else delete criteria.evergreen_beat
    }
    if (body.variety !== undefined) {
      if (body.variety === true) criteria.variety = true
      else delete criteria.variety
    }
    // Drop legacy story_mode flag if present (story is now an output type).
    delete criteria.story_mode
    updates.selection_criteria = criteria
  }

  if (body.selection_criteria !== undefined) {
    const criteria = body.selection_criteria as { topic_description?: unknown } | null
    if (
      criteria?.topic_description
      && typeof criteria.topic_description === 'string'
      && criteria.topic_description.length > 500
    ) {
      return NextResponse.json({ error: 'Topic description must be 500 characters or less' }, { status: 400 })
    }
    updates.selection_criteria = body.selection_criteria
  }

  if (body.format_spec_id !== undefined) {
    const { data: formatSpec } = await userClient
      .from('format_specs')
      .select('id')
      .eq('id', body.format_spec_id as string)
      .single()
    if (!formatSpec) {
      return NextResponse.json({ error: 'Invalid format specification' }, { status: 400 })
    }
    updates.format_spec_id = body.format_spec_id
  }

  if (body.lens_id !== undefined) {
    const { data: lens } = await userClient
      .from('lenses')
      .select('id')
      .eq('id', body.lens_id as string)
      .eq('publisher_id', userId)
      .is('archived_at', null)
      .single()
    if (!lens) {
      return NextResponse.json({ error: 'Invalid or archived House Lens' }, { status: 400 })
    }
    updates.lens_id = body.lens_id
  }

  const parsedOutput = outputFromBody(body, currentOutput)
  if (!parsedOutput.ok) return NextResponse.json({ error: parsedOutput.error }, { status: 400 })
  if (parsedOutput.changed) {
    const reelDenial = await reelAutomationRefusal(parsedOutput.output, auth.ownerUserId)
    if (reelDenial) return reelDenial
    if (parsedOutput.output.type === 'ad') {
      const page = await resolveAdPage(client, auth.workspaceId ?? '', parsedOutput.output.productUrl)
      if (!page.ok) return adPageRefusal(page.reason, 'A product link is required.')
      const quote = quoteAdAutomation(parsedOutput.output)
      if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: 400 })
      if (body.confirm_spend !== true) {
        return NextResponse.json(adConfirmBody(quote, page))
      }
      updates.output_type = 'ad'
      updates.ad_product_url = parsedOutput.output.productUrl || null
      updates.ad_template = parsedOutput.output.template
      updates.ad_style = parsedOutput.output.style
      updates.ad_duration_sec = parsedOutput.output.durationSec
      updates.confirmed_run_cents = quote.usageCents
    } else if (parsedOutput.output.type === 'story') {
      const quote = quoteStoryAutomation(parsedOutput.output)
      if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: 400 })
      if (body.confirm_spend !== true) {
        return NextResponse.json({ needs_confirm: true, line: quote.line, usage_cents: quote.usageCents })
      }
      updates.output_type = 'story'
      updates.ad_product_url = null
      updates.ad_template = parsedOutput.output.template
      updates.ad_style = parsedOutput.output.style
      updates.ad_duration_sec = parsedOutput.output.durationSec
      updates.confirmed_run_cents = quote.usageCents
      // Story videos always keep variety on.
      const criteriaBase = updates.selection_criteria !== undefined
        ? updates.selection_criteria
        : (currentRow as Row).selection_criteria
      const criteria = criteriaBase && typeof criteriaBase === 'object' && !Array.isArray(criteriaBase)
        ? { ...(criteriaBase as Record<string, unknown>) }
        : {}
      criteria.variety = true
      delete criteria.story_mode
      delete criteria.ad_mode
      updates.selection_criteria = criteria
    } else {
      updates.output_type = 'post'
      updates.ad_product_url = null
      updates.ad_template = null
      updates.ad_style = null
      updates.ad_duration_sec = null
      updates.confirmed_run_cents = null
    }
  }

  // ENG-2158: the mode lives in selection_criteria. A body that rewrites the criteria (the website edit
  // does) without saying the mode keeps the saved one; a switch to an ad or a post takes it out.
  const savedOutput = parsedOutput.changed ? parsedOutput.output : currentOutput
  const criteriaBase = updates.selection_criteria !== undefined
    ? updates.selection_criteria
    : (currentRow as Row).selection_criteria
  const criteria = criteriaWithAdMode(criteriaBase, savedOutput)
  if (criteria !== criteriaBase) updates.selection_criteria = criteria

  const { data: automation, error } = await client
    .from('automations')
    .update(updates)
    .eq('id', automationId)
    .select(AUTOMATION_WITH_RELATIONS)
    .single()

  if (error) {
    console.error('Error updating automation:', error)
    return NextResponse.json({ error: 'Failed to update automation' }, { status: 500 })
  }
  return NextResponse.json({ success: true, automation })
}

function activationRefusal(existing: Row): Response | null {
  const workspaceRecord = oneRecord(
    existing.client_workspaces as { archived_at: string | null } | { archived_at: string | null }[] | null,
  )
  if (workspaceRecord?.archived_at) {
    return NextResponse.json(
      { error: 'Cannot activate: this client workspace has been archived. Unarchive the client first.' },
      { status: 400 },
    )
  }

  const output = readAutomationOutput(existing)
  if (output.type === 'ad') return null
  if (output.type === 'story') {
    const instruction = instructionText(existing.selection_criteria)
    if (!instruction) {
      return NextResponse.json(
        { error: 'Cannot activate: add a series theme instruction before enabling this story video.' },
        { status: 400 },
      )
    }
    return null
  }

  const instruction = instructionText(existing.selection_criteria)
  const hasLegacyPipeline = Boolean(existing.format_spec_id && existing.lens_id)
  if (!instruction && !hasLegacyPipeline) {
    return NextResponse.json(
      { error: 'Cannot activate: add an instruction for this automation before enabling it.' },
      { status: 400 },
    )
  }

  if (!instruction && hasLegacyPipeline) {
    const lensRecord = oneRecord(
      existing.lenses as { archived_at: string | null } | { archived_at: string | null }[] | null,
    )
    if (lensRecord?.archived_at) {
      return NextResponse.json(
        { error: 'Cannot activate: the selected House Lens has been archived. Edit this automation to choose a different lens.' },
        { status: 400 },
      )
    }
  }
  return null
}

export async function setAutomationStatus(input: {
  userId: string
  automationId: string
  /** Omit to flip, which is what the website pause button does. */
  status?: 'active' | 'paused'
  workspaceId?: string
  /** Required before an ad is turned on. The reply is the per-run price until this is true. */
  confirmSpend?: boolean
}): Promise<Response> {
  const auth = await authorizeAutomationById(input.automationId, input.userId)
  if (!auth.ok) return auth.response
  if (input.workspaceId && auth.workspaceId !== input.workspaceId) {
    return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
  }

  const capabilityDenial = await requireGenerate(input.userId)
  if (capabilityDenial) return capabilityDenial

  const { client } = auth
  const { data: existing, error: fetchError } = await client
    .from('automations')
    .select('status, selection_criteria, format_spec_id, lens_id, lenses (archived_at), client_workspaces (archived_at), output_type, ad_product_url, ad_template, ad_style, ad_duration_sec, confirmed_run_cents')
    .eq('id', input.automationId)
    .single()

  if (fetchError || !existing) {
    return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
  }

  const current = (existing as Row).status === 'active' ? 'active' : 'paused'
  const next = input.status ?? (current === 'active' ? 'paused' : 'active')
  let confirmedRunCents: number | null = null
  if (next === 'active') {
    const output = readAutomationOutput(existing as Row)
    let page: ResolvedAdPage | null = null
    // Story videos don't need a product page
    if (output.type === 'ad') {
      const resolved = await resolveAdPage(client, auth.workspaceId ?? '', output.productUrl)
      if (!resolved.ok) {
        return adPageRefusal(resolved.reason, 'Cannot activate: add a product link before turning this ad on.')
      }
      page = resolved
    }
    const refusal = activationRefusal(existing as Row)
    if (refusal) return refusal
    if (output.type === 'post' && auth.workspaceId) {
      const noLens = await houseLensRefusal(client, auth.workspaceId)
      if (noLens) return noLens
    }
    // Both ads and story videos require spend confirmation
    if (output.type === 'ad' || output.type === 'story') {
      const quote = output.type === 'story' ? quoteStoryAutomation(output) : quoteAdAutomation(output)
      if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: 400 })
      if (input.confirmSpend !== true) {
        if (output.type === 'story') {
          return NextResponse.json({ needs_confirm: true, line: quote.line, usage_cents: quote.usageCents })
        }
        if (page) {
          return NextResponse.json(adConfirmBody(quote, page))
        }
      }
      confirmedRunCents = quote.usageCents
    }
  }

  const { data: automation, error } = await client
    .from('automations')
    .update({
      status: next,
      updated_at: new Date().toISOString(),
      ...(confirmedRunCents != null ? { confirmed_run_cents: confirmedRunCents } : {}),
    })
    .eq('id', input.automationId)
    .select(`
      *,
      format_specs (
        id,
        format,
        spec_name
      )
    `)
    .single()

  if (error) {
    console.error('Error toggling automation:', error)
    return NextResponse.json({ error: 'Failed to toggle automation' }, { status: 500 })
  }
  // ENG-2243: pausing ends a run waiting for a video slot, and either way the last-run note is old news.
  // Its own write, best effort, so a database without these columns still toggles.
  const { error: clearError } = await client
    .from('automations')
    .update({ last_run_note: null, ad_wait_started_at: null, ad_wait_next_at: null })
    .eq('id', input.automationId)
  if (clearError) console.error('[automation] last-run note was not cleared', input.automationId, clearError.message)
  else Object.assign(automation as object, { last_run_note: null, ad_wait_started_at: null, ad_wait_next_at: null })
  return NextResponse.json({ success: true, automation })
}

export async function deleteAutomation(input: {
  userId: string
  automationId: string
  workspaceId?: string
}): Promise<Response> {
  const auth = await authorizeAutomationById(input.automationId, input.userId)
  if (!auth.ok) return auth.response
  if (input.workspaceId && auth.workspaceId !== input.workspaceId) {
    return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
  }

  const capabilityDenial = await requireGenerate(input.userId)
  if (capabilityDenial) return capabilityDenial

  const { error } = await auth.client.from('automations').delete().eq('id', input.automationId)
  if (error) {
    console.error('Error deleting automation:', error)
    return NextResponse.json({ error: 'Failed to delete automation' }, { status: 500 })
  }
  return NextResponse.json({ success: true })
}

export type PreparedAutomationRun =
  | { ok: false; response: Response }
  | {
      ok: true
      execute: () => Promise<{
        taskId: string | null
        generationId?: string | null
        error: string | null
        /** ENG-2243: an ad run waiting for a free video slot. Not an error: it starts by itself. */
        waiting?: string
      }>
    }

async function claimAutomation(
  serviceClient: SupabaseClient,
  automationId: string,
  /** ENG-2243: an ad counts its run only once it starts, since it may wait for a video slot first. */
  options: { countRun: boolean } = { countRun: true },
): Promise<{ ok: true; claimedAt: string; runCount: number } | { ok: false; response: Response }> {
  const claimedAt = new Date().toISOString()
  const twoMinutesAgo = new Date(Date.now() - TWO_MINUTES_MS)
  const { data: fresh } = await serviceClient
    .from('automations')
    .select('*')
    .eq('id', automationId)
    .single()
  if (fresh?.last_run_at && new Date(fresh.last_run_at) > twoMinutesAgo) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'This automation just ran within the last 2 minutes. Please wait before running again.' },
        { status: 409 },
      ),
    }
  }

  const observedLastRun = fresh?.last_run_at ?? null
  let claimQuery = serviceClient
    .from('automations')
    .update({ last_run_at: claimedAt, ...(options.countRun ? { run_count: (fresh?.run_count ?? 0) + 1 } : {}) })
    .eq('id', automationId)
  claimQuery = observedLastRun === null
    ? claimQuery.is('last_run_at', null)
    : claimQuery.eq('last_run_at', observedLastRun)
  const { data: claimedRows } = await claimQuery.select('id')
  if (!claimedRows || claimedRows.length === 0) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'This automation just started running. Please wait before running again.' },
        { status: 409 },
      ),
    }
  }
  // ENG-2438: a Run now that covers a waiting slot settles its note too.
  if (fresh) await settleSlotNoteOnClaim(serviceClient, fresh as SlotRow, new Date(claimedAt))
  return { ok: true, claimedAt, runCount: fresh?.run_count ?? 0 }
}

function taskIdOf(outcome: AgentTurnOutcome): string | null {
  if (outcome.ok) return outcome.taskId
  if (outcome.reason === 'task_needs_attention') return outcome.taskId ?? null
  return null
}

/**
 * Authorize, check usage, and claim the row. The caller starts the turn.
 * The website does that in `after` so the page returns immediately. MCP waits for the task id.
 */
export async function prepareAutomationRun(input: {
  userId: string
  automationId: string
  runOnA47?: boolean
  workspaceId?: string
  /** Required on every manual ad run. A matching stored price is not a yes. */
  confirmSpend?: boolean
  /** ENG-2451: how this run was started, kept on its task. The website's button is Run now. */
  startedVia?: 'run_now' | 'mcp'
}): Promise<PreparedAutomationRun> {
  const auth = await authorizeAutomationById(input.automationId, input.userId, { requireOnboarded: true })
  if (!auth.ok) return { ok: false, response: auth.response }
  if (input.workspaceId && auth.workspaceId !== input.workspaceId) {
    return { ok: false, response: NextResponse.json({ error: 'Automation not found' }, { status: 404 }) }
  }

  const capabilityDenial = await requireGenerate(input.userId)
  if (capabilityDenial) return { ok: false, response: capabilityDenial }

  const { client: serviceClient, ownerUserId, workspaceId } = auth
  if (!workspaceId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'This automation is not attached to a client workspace and cannot run in the new engine.' },
        { status: 400 },
      ),
    }
  }

  // ENG-2377: the run is the owner's, whoever presses the button, as on the schedule.
  if (ownerUserId !== input.userId) {
    const allowed = await ownerMayRun(serviceClient, ownerUserId, workspaceId)
    if (allowed !== 'yes') {
      return {
        ok: false,
        response: allowed === 'review_only'
          ? NextResponse.json({ error: OWNER_CANNOT_GENERATE_MESSAGE, reason: 'owner_review_only' }, { status: 403 })
          : NextResponse.json(
              { error: 'access_check_unavailable', message: ACCESS_CHECK_UNAVAILABLE_MESSAGE },
              { status: 503, headers: { 'Retry-After': '5' } },
            ),
      }
    }
  }

  const { data: automation } = await serviceClient
    .from('automations')
    .select('name, selection_criteria, output_type, ad_product_url, ad_template, ad_style, ad_duration_sec, confirmed_run_cents')
    .eq('id', input.automationId)
    .single()

  const output = readAutomationOutput(automation as Row | null)
  const instruction = instructionText(automation?.selection_criteria)
  const automationName = (automation?.name as string | undefined) ?? 'Automation'
  const criteria = automation?.selection_criteria

  if (output.type === 'ad') {
    const resolved = await resolveAdPage(serviceClient, workspaceId, output.productUrl)
    if (!resolved.ok) {
      return {
        ok: false,
        response: adPageRefusal(resolved.reason, 'This automation has no product link. Edit it before running.'),
      }
    }
    const adOutput = { ...output, productUrl: resolved.url }
    if (input.confirmSpend !== true) {
      const quote = quoteAdAutomation(adOutput)
      if (!quote.ok) {
        return { ok: false, response: NextResponse.json({ error: quote.error }, { status: 400 }) }
      }
      return {
        ok: false,
        response: NextResponse.json(adConfirmBody(quote, resolved)),
      }
    }
    const usage = await assessAdUsage(serviceClient, {
      workspaceId,
      ownerUserId,
      cents: output.confirmedRunCents,
    })
    if (!usage.ok) {
      await refuseAdAutomation(serviceClient, {
        automationId: input.automationId,
        ownerUserId,
        name: automationName,
        decision: usage,
      })
      return {
        ok: false,
        response: NextResponse.json(
          { error: usage.message, reason: usage.kind },
          { status: usage.kind === 'out_of_usage' ? 402 : 400 },
        ),
      }
    }
    const confirmedRunCents = output.confirmedRunCents ?? null
    if (confirmedRunCents == null) {
      return {
        ok: false,
        response: NextResponse.json({ error: AD_UNPRICED_MESSAGE, reason: 'unpriced' }, { status: 400 }),
      }
    }
    const claimed = await claimAutomation(serviceClient, input.automationId, { countRun: false })
    if (!claimed.ok) return claimed
    const publisherId = usage.publisherId
    return {
      ok: true,
      execute: async () => {
        try {
          const result = await executeAdAutomation(serviceClient, {
            automationId: input.automationId,
            ownerUserId,
            workspaceId,
            name: automationName,
            publisherId,
            claimedAt: claimed.claimedAt,
            fields: { ...adOutput, confirmedRunCents },
            billing: usage.billing,
          })
          if (!result.ok && result.videoLimit) {
            // ENG-2243: Run now waits for a free video slot too. The card shows it; the cron retries it.
            const wait = await waitForVideoSlot(serviceClient, {
              automationId: input.automationId,
              ownerUserId,
              name: automationName,
              claimedAt: result.claimedAt,
            })
            return wait.waiting
              ? { taskId: null, generationId: null, error: null, waiting: wait.message }
              : { taskId: null, generationId: null, error: wait.message }
          }
          if (!result.ok) return { taskId: null, generationId: null, error: result.message }
          // Counted on start, like the cron. A run that waits is counted when the cron starts it.
          const { error: countError } = await serviceClient
            .from('automations')
            .update({ run_count: claimed.runCount + 1 })
            .eq('id', input.automationId)
          if (countError) console.error('[RunNow] run count was not saved', input.automationId, countError.message)
          return { taskId: null, generationId: result.generationId, error: null }
        } catch (err) {
          console.error('[RunNow] Ad run failed:', err)
          return { taskId: null, generationId: null, error: 'Failed to start automation run' }
        }
      },
    }
  }

  if (output.type === 'story') {
    if (!instruction) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: 'This story video has no series theme. Edit it to add one before running.' },
          { status: 400 },
        ),
      }
    }
    if (input.confirmSpend !== true) {
      const quote = quoteStoryAutomation(output)
      if (!quote.ok) {
        return { ok: false, response: NextResponse.json({ error: quote.error }, { status: 400 }) }
      }
      return {
        ok: false,
        response: NextResponse.json({ needs_confirm: true, line: quote.line, usage_cents: quote.usageCents }),
      }
    }
    const usage = await assessAdUsage(serviceClient, {
      workspaceId,
      ownerUserId,
      cents: output.confirmedRunCents,
    })
    if (!usage.ok) {
      await refuseAdAutomation(serviceClient, {
        automationId: input.automationId,
        ownerUserId,
        name: automationName,
        decision: usage,
      })
      return {
        ok: false,
        response: NextResponse.json(
          { error: usage.message, reason: usage.kind },
          { status: usage.kind === 'out_of_usage' ? 402 : 400 },
        ),
      }
    }
    const confirmedRunCents = output.confirmedRunCents ?? null
    if (confirmedRunCents == null) {
      return {
        ok: false,
        response: NextResponse.json({ error: AD_UNPRICED_MESSAGE, reason: 'unpriced' }, { status: 400 }),
      }
    }
    const claimed = await claimAutomation(serviceClient, input.automationId, { countRun: false })
    if (!claimed.ok) return claimed
    return {
      ok: true,
      execute: async () => {
        try {
          const result = await executeStoryAutomation(serviceClient, {
            automationId: input.automationId,
            ownerUserId,
            workspaceId,
            name: automationName,
            publisherId: usage.publisherId,
            claimedAt: claimed.claimedAt,
            fields: { ...output, instruction, confirmedRunCents },
            billing: usage.billing,
          })
          if (!result.ok && result.videoLimit) {
            const wait = await waitForVideoSlot(serviceClient, {
              automationId: input.automationId,
              ownerUserId,
              name: automationName,
              claimedAt: result.claimedAt,
            })
            return wait.waiting
              ? { taskId: null, generationId: null, error: null, waiting: wait.message }
              : { taskId: null, generationId: null, error: wait.message }
          }
          if (!result.ok) return { taskId: null, generationId: null, error: result.message }
          const { error: countError } = await serviceClient
            .from('automations')
            .update({ run_count: claimed.runCount + 1 })
            .eq('id', input.automationId)
          if (countError) console.error('[RunNow] run count was not saved', input.automationId, countError.message)
          return { taskId: null, generationId: result.generationId, error: null }
        } catch (err) {
          console.error('[RunNow] Story run failed:', err)
          return { taskId: null, generationId: null, error: 'Failed to start automation run' }
        }
      },
    }
  }

  if (!instruction) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'This automation has no instruction. Edit it to add one before running.' },
        { status: 400 },
      ),
    }
  }

  const noLens = await houseLensRefusal(serviceClient, workspaceId)
  if (noLens) return { ok: false, response: noLens }

  let runOnA47ConfirmedBy: string | undefined
  try {
    const billing = await resolveWorkspaceBilling(serviceClient, { workspaceId, actorUserId: input.userId })
    if (billing.paidBy === 'client' && !(await workspaceCanPay(serviceClient, billing))) {
      await noteWorkspaceOutOfUsageSafely(serviceClient, billing)
      // ENG-2107: staff are offered "Run on A47" except in a customer's own brand.
      const mayRunOnA47 = staffMayRunOnA47(billing)
      if (!(mayRunOnA47 && input.runOnA47 === true)) {
        return {
          ok: false,
          response: NextResponse.json(
            {
              error: mayRunOnA47
                ? CLIENT_OUT_OF_USAGE_QUESTION
                : billing.actorIsStaff ? CUSTOMER_BRAND_OUT_OF_USAGE_NOTICE : OUT_OF_USAGE_NOTICE,
              reason: 'client_out_of_usage',
              canRunOnA47: mayRunOnA47,
            },
            { status: 402 },
          ),
        }
      }
      runOnA47ConfirmedBy = input.userId
    }
  } catch (billingError) {
    console.error('[RunNow] billing check failed — running', billingError)
  }

  const claimed = await claimAutomation(serviceClient, input.automationId)
  if (!claimed.ok) return claimed

  const automationId = input.automationId
  return {
    ok: true,
    execute: async () => {
      try {
        const outcome = await runWorkspaceAgentTurn({
          workspaceId,
          ownerUserId,
          instruction,
          serviceClient,
          automationId,
          startedBy: { via: input.startedVia ?? 'run_now', userId: input.userId },
          ...(runOnA47ConfirmedBy ? { runOnA47ConfirmedBy } : {}),
          evergreenBeat: isEvergreenBeat(criteria),
          variety: isVariety(criteria),
        })
        await notifyAutomationOutcome(serviceClient, {
          automationId,
          ownerUserId,
          automationName,
          outcome,
        })
        if (!outcome.ok) return { taskId: taskIdOf(outcome), error: outcome.message }
        return { taskId: outcome.taskId, error: null }
      } catch (err) {
        console.error('[RunNow] Background run failed:', err)
        return { taskId: null, error: 'Failed to start automation run' }
      }
    },
  }
}

export type AutomationRunView = AutomationSummary & {
  result_url: string | null
  task: {
    id: string
    status: string
    error_code: string | null
    draft_id: string | null
    /** ENG-2451: "Scheduled", "Run now by …" or "MCP run_automation by …". Absent on runs before it was kept. */
    started_by?: string
  } | null
  /** ENG-2094: set when a post run finished without saving a draft, so "completed" is never read as success. */
  note?: string
  /** ENG-2438: the last scheduled slot that never started, and why when the cron said. */
  missed_run?: { due_at: string; note: string }
  /** ENG-2438: why the current or last scheduled run is waiting or started late. */
  schedule_note?: string
}

/** ENG-2094: what get_automation_result says for a post run that finished with nothing saved. */
export const NO_DRAFT_SAVED_NOTE = 'The last run finished, but no draft was saved. The workspace bell says why. Fix that, then run it again.'
/** ENG-2185: the error code of a post run that finished with nothing saved, in place of a bare "completed". */
export const NO_DRAFT_ERROR_CODE = 'no_draft'

export function noDraftNote(output: { type: string }, taskStatus: string | undefined, draftId: string | null): string | undefined {
  return output.type === 'post' && taskStatus === 'completed' && !draftId ? NO_DRAFT_SAVED_NOTE : undefined
}

/**
 * ENG-2185: the note with the run's own reason, as the workspace bell gave it ("…ran but did not produce a draft:
 * <reason>"), so a chat that cannot open the bell still reads why. A bell with no reason keeps the old note.
 * A nothing-new run has nothing to fix, so its note ends on what would help instead. With no reason in the bell it
 * says what the search found, not "why": a run cut off later may have ended for something else.
 */
export function noDraftNoteWithReason(bellMessage: string | null | undefined, nothingNew = false): string {
  const after = bellMessage?.match(/did not produce a draft:\s*([\s\S]+)$/)?.[1]?.trim()
  const widen = 'Run it again later, or give it a wider topic or time window.'
  if (!after) return nothingNew ? `The last run finished, but no draft was saved. ${NOTHING_NEW_REASON} ${widen}` : NO_DRAFT_SAVED_NOTE
  const next = !nothingNew
    ? 'Fix that, then run it again.'
    : isFixedNothingNewReason(after) ? widen : 'Run it again later, or change its instruction.'
  // A bell cut short ends on "…": no full stop after it.
  return `The last run finished, but no draft was saved. Why: ${after}${/[.!?…]$/.test(after) ? '' : '.'} ${next}`
}

/** ENG-2185: the bell message the run left (`automation_failed`, this automation, since the run began); null if none. */
async function noDraftBellMessage(client: SupabaseClient, automationId: string, sinceIso: string | undefined): Promise<string | null> {
  let query = client
    .from('notifications')
    .select('message, created_at')
    .eq('related_automation_id', automationId)
    .eq('type', 'automation_failed')
    .order('created_at', { ascending: false })
    .limit(1)
  if (sinceIso) query = query.gte('created_at', sinceIso)
  const { data, error } = await query.maybeSingle()
  if (error || !data) return null
  return typeof (data as { message?: unknown }).message === 'string' ? (data as { message: string }).message : null
}

export async function readAutomationResult(input: {
  userId: string
  automationId: string
  workspaceId: string
}): Promise<Response> {
  const loaded = await getAutomation({
    userId: input.userId,
    automationId: input.automationId,
    workspaceId: input.workspaceId,
  })
  if (loaded.status !== 200) return loaded
  const body = await loaded.json() as { automation?: Row }
  const automation = body.automation
  if (!automation) {
    return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
  }

  const auth = await authorizeAutomationById(input.automationId, input.userId)
  if (!auth.ok) return auth.response

  const { data: task } = await auth.client
    .from('agent_tasks')
    .select('id, status, last_error_code, created_at, output, started_by:input->startedBy')
    .eq('workspace_id', input.workspaceId)
    .eq('trigger_type', 'automation')
    .eq('input->>automationId', input.automationId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const taskRow = task as { id?: string; status?: string; last_error_code?: string | null; created_at?: string; output?: unknown; started_by?: unknown } | null
  const output = readAutomationOutput(automation)
  // Only for the run being reported: an ad run makes no task, and a later claim may have skipped its turn.
  const lastRunAt = typeof automation.last_run_at === 'string' ? Date.parse(automation.last_run_at) : NaN
  const taskIsLastRun = output.type === 'post'
    && (Number.isNaN(lastRunAt) || Date.parse(taskRow?.created_at ?? '') >= lastRunAt)
  const startedBy = taskIsLastRun ? readStartedBy(taskRow?.started_by) : null
  const startedByText = startedBy ? await startedByLabel(auth.client, startedBy) : null
  // ENG-2094: a failed draft lookup is not "no draft"; only an answered lookup may say none was saved.
  const draftRead = taskRow?.id ? await readDraftIdForAgentTask(auth.client, taskRow.id) : { ok: true as const, draftId: null }
  const draftId = draftRead.ok ? draftRead.draftId : null
  const failedNote = output.type === 'ad'
    ? await failedAdGenerationNote(auth.client, output.lastResultId)
    : null
  const noDraft = draftRead.ok ? noDraftNote(output, taskRow?.status, draftId) : undefined
  // ENG-2185: the bell's reason in the note itself, and an error code, so "completed" is never read as success.
  const noDraftReason = noDraft
    ? noDraftNoteWithReason(
      await noDraftBellMessage(auth.client, input.automationId, taskRow?.created_at).catch(() => null),
      taskRow ? taskFoundNothingNew(taskRow) : false,
    )
    : undefined
  const note = failedNote ?? noDraftReason
  const missedRun = missedSlotNote(automation as SlotRow)
  const currentNote = currentRunNote(automation as SlotRow)
  const scheduleNote = isSlotNote(currentNote) ? currentNote : null
  const result: AutomationRunView = {
    ...automationSummary(automation),
    ...(note ? { note } : {}),
    ...(missedRun ? { missed_run: missedRun } : {}),
    ...(scheduleNote ? { schedule_note: scheduleNote } : {}),
    result_url: failedNote ? null : resultUrlFor(input.workspaceId, output, draftId),
    task: taskRow?.id
      ? {
          id: taskRow.id,
          status: typeof taskRow.status === 'string' ? taskRow.status : '',
          error_code: typeof taskRow.last_error_code === 'string' ? taskRow.last_error_code : noDraft ? NO_DRAFT_ERROR_CODE : null,
          draft_id: draftId,
          ...(startedByText ? { started_by: startedByText } : {}),
        }
      : null,
  }
  return NextResponse.json({ success: true, result })
}
