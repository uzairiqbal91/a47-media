/**
 * GET / PUT / DELETE /api/w/[workspaceId]/routine — ENG-538 (ENG-529 U7), DELETE ENG-1059.
 *
 * The daily editorial routine's settings: everything the "Set up my newsroom" interview shows, and
 * the single save it performs. DELETE removes the routine and everything it owns so the client can
 * start afresh (see the handler).
 *
 * ── Authorization ──
 * `resolveWorkspaceActor` — creator OR staff, the one workspace predicate. NOT
 * `createStaffWorkspaceSession`: this is a client-facing surface and the staff-only helper on a
 * client-facing route is how a feature ships that its own users cannot reach.
 *
 * The GET is a READ and is therefore not gated on go-live, per the O6 gate's own contract: a
 * workspace that has not gone live must not be DRIVEN, and reading its settings drives nothing. The
 * PUT creates a routine that an unattended cron will act on, which is exactly what that gate is
 * about, so it carries `requireOnboarded` and re-verifies the human actor on the way in.
 *
 * ── Why PUT is rate limited ──
 * A save can add up to thirteen feeds, and adding a feed is one or more server-side fetches. The addresses are from
 * a shipped allowlist rather than the request body, so this is not an open amplifier — but a loop of
 * saves is still six outbound requests each, and the cap costs a legitimate client nothing.
 *
 * 200 → the setup context (GET) or the save's per-part result (PUT)
 * 400 → malformed body
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff, or (PUT) the workspace is not live yet
 * 409 → the routine is archived, which is terminal
 * 422 → the answers are not a routine the clock can run
 * 429 → over the per-user cap
 * 500 → a read or a write failed
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { loadRoutineSetupContext, saveRoutineSetup, type RoutineSetupAnswers } from '@/lib/editorial/routine-setup'
import { deleteRoutineForWorkspace } from '@/lib/editorial/routine-store'
import { PRIMARY_BEATS_MAX } from '@/lib/editorial/primary-beats'
import {
  DEADLINE_SILENCE_ACTIONS,
  ianaTimezoneSchema,
  MAX_PIECES_PER_DAY,
  offLimitsSchema,
  timeOfDaySchema,
  WATCHED_ACCOUNT_PLATFORMS,
  WATCHED_ACCOUNTS_MAX,
} from '@/lib/editorial/types'
import { AUDIENCE_LABEL_MAX_CHARS, AUDIENCE_REGIONS } from '@/lib/editorial/brand-audience'
import { slotShortfall } from '@/lib/editorial/routine-review'
import { BANNED_BEAT_MAX_CHARS, BANNED_BEATS_MAX, OFF_LIMITS_EXTRA_MAX_CHARS } from '@/lib/editorial/off-limits'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
/**
 * The suggestion list is THIRTEEN after ENG-559, `applyFeedDelta` probes them sequentially, and
 * each probe may now follow a page's advertised feed — so the worst case is 13 x 20 s of network,
 * not the 6 x 10 s this was sized for, before the routine write and the guideline save.
 *
 * 300 is the platform ceiling for this plan. A client who ticks every suggestion while publishers
 * are slow used to hit the 120 s limit mid-save: some feeds inserted, the interview reported as
 * failed, and no way to tell which half happened.
 */
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

/** Ten saves a minute per person. Far above finishing an interview, far below a loop. */
const SAVE_MAX_PER_WINDOW = 10
const SAVE_WINDOW_MS = 60_000

/**
 * One cleared footage account, as the CLIENT may send it.
 *
 * Deliberately narrower than `clearedFootageAccountSchema`: `added_by` and `added_at` are the §8
 * licence record — who claimed we have permission and when — and are stamped server-side from the
 * verified actor. A body that could set them is a record that proves nothing. `.strict()`, so an
 * attempt to send one is a 400 rather than a field that quietly does nothing.
 *
 * `permission_note` is REQUIRED. The playbook's hard limit is "never use a clip without a recorded
 * licence or permission", and an account on this list with no note recorded is precisely the state
 * that limit exists to prevent.
 */
const footageAccountInputSchema = z
  .object({
    handle: z.string().trim().min(1).max(200),
    /**
     * ENG-598 — which platform the handle lives on. Optional and defaulted, so a client that
     * predates U4 saves exactly as before.
     *
     * Client-supplied and that is correct: unlike `added_by`, this is not a claim about who
     * authorised something, it is the client telling us where to look. Getting it wrong costs them
     * a reader that finds nothing, not a permission they never granted — and the handle was checked
     * against this same platform before it could join the list.
     */
    platform: z.enum(WATCHED_ACCOUNT_PLATFORMS).default('instagram'),
    /**
     * ENG-557 — we may read their posts for story ideas. No permission is needed and none is
     * claimed, so this carries no note.
     */
    read_for_ideas: z.boolean().default(true),
    /** ENG-557 — we may cut their video into a reel. THIS is the claim `permission_note` records. */
    clips_allowed: z.boolean().default(true),
    /**
     * Optional at the field level and REQUIRED by the refinement below when `clips_allowed` is set.
     *
     * It was unconditionally required, which was correct while the list meant one thing. Now an
     * account watched only for ideas would be forced to carry a licence note for a licence nobody
     * is claiming — and a note written to satisfy a form is exactly what makes the §8 record
     * worthless for the accounts that do need one.
     */
    permission_note: z.string().trim().max(2000).optional(),
    /**
     * ENG-1034 — repost this account's videos. The team turns it off after a takedown.
     *
     * NO default: absent means "this save did not touch the switch", and the stored value stands.
     * A default of true would let a tab opened before a takedown switch the account back on with an
     * unrelated save. The form sends it only for a switch the person actually flipped.
     */
    repost_videos: z.boolean().optional(),
  })
  .strict()
  .refine((entry) => !entry.clips_allowed || Boolean(entry.permission_note?.trim()), {
    message:
      'Record how you got permission before allowing an account\'s clips to be used.',
    path: ['permission_note'],
  })
  .refine((entry) => entry.read_for_ideas || entry.clips_allowed, {
    message: 'Remove the account instead of switching both of its permissions off.',
    path: ['handle'],
  })

/**
 * The interview's answers.
 *
 * Every routine field is REQUIRED here even though `routinePatchSchema` is a partial: this body is
 * a completed interview, not a settings nudge, and the review page the client just read named every
 * one of these values. A missing field would silently keep whatever was stored while the review
 * screen said otherwise.
 */
const bodySchema = z
  .object({
    timezone: ianaTimezoneSchema,
    morning_time: timeOfDaySchema,
    deadline_time: timeOfDaySchema,
    // ENG-645 — one ceiling, `MAX_PIECES_PER_DAY`, for the pieces and for the posting times (one
    // slot per piece). The rule that there are at least as many slots as pieces is a sentence
    // below, not a schema shape.
    slot_times: z.array(timeOfDaySchema).min(1).max(MAX_PIECES_PER_DAY),
    max_pieces: z.number().int().min(1).max(MAX_PIECES_PER_DAY),
    weekend_max_pieces: z.number().int().min(0).max(MAX_PIECES_PER_DAY),
    // ENG-641 — step 1's "Your audience". Optional on the wire so a client that never opened the
    // edit sends nothing and the routine keeps reading the inference; `null` clears a saved answer.
    audience_label: z.string().trim().min(1).max(AUDIENCE_LABEL_MAX_CHARS).nullish(),
    audience_region: z.enum(AUDIENCE_REGIONS).nullish(),
    publish_enabled: z.boolean(),
    // ENG-1007 — optional on the wire: a page loaded before this field existed sends nothing, and
    // absence must mean "unchanged", never "back to post it".
    deadline_silence_action: z.enum(DEADLINE_SILENCE_ACTIONS).optional(),
    prefer_clip_reel: z.boolean(),
    // All four classes, always. `offLimitsSchema` defaults a missing one to TRUE (off limits), so a
    // truncated body fails toward covering less rather than toward covering a war.
    off_limits: offLimitsSchema,
    off_limits_extra: z.string().trim().max(OFF_LIMITS_EXTRA_MAX_CHARS).nullish(),
    // ENG-644 — the brand book's own lines as step 4 leaves them. Optional: an older client that
    // never showed the list must not empty it.
    banned_beats: z.array(z.string().trim().max(BANNED_BEAT_MAX_CHARS)).max(BANNED_BEATS_MAX).optional(),
    cleared_footage_accounts: z.array(footageAccountInputSchema).max(WATCHED_ACCOUNTS_MAX),
    primary_beats: z.array(z.string()).max(PRIMARY_BEATS_MAX),
    /** The suggestions that should be ON. Matched against the shipped allowlist, never fetched raw. */
    suggestion_feed_urls: z.array(z.string().trim().min(1).max(2000)).max(50),
    /** Ids of this workspace's own added feeds that should be ON. */
    custom_feed_ids: z.array(z.string().uuid()).max(100),
    /**
     * ENG-560 — this save is the end of a "start setup again", not an ordinary edit.
     *
     * Optional and defaulted, so an older client that does not send it saves exactly as before. It
     * only ever adds a marker ROW to the history; it changes no setting and grants no permission,
     * which is why a client-supplied value is acceptable here at all.
     */
    was_reset: z.boolean().optional().default(false),
  })
  .strict()

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  try {
    // `actor.client` is the SERVICE client. `editorial_routines` and `workspace_feed_sources` are
    // both `REVOKE ALL … FROM anon, authenticated`, so a browser session client raises Postgres
    // 42501 here rather than returning an empty setup.
    const context = await loadRoutineSetupContext(actor.client, workspaceId)
    return NextResponse.json(context)
  } catch (err) {
    console.error('[routine] load failed', err)
    // Never an empty context: "we could not read your settings" and "you have no routine" send the
    // client to two different screens, and the second one offers to create a routine that exists.
    return NextResponse.json({ error: 'Could not load your newsroom settings.' }, { status: 500 })
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Some of those answers are missing or out of range.', issues: parsed.error.issues },
      { status: 400 },
    )
  }
  const body = parsed.data

  // The clock's one cross-field rule, checked here so it reads as a form error the client can fix
  // rather than a 23514 from Postgres surfacing as a 500. The store re-checks it and so does the
  // database; this is the copy that produces a sentence.
  if (!isLaterInDay(body.morning_time, body.deadline_time)) {
    return NextResponse.json(
      { error: 'The answer-by time has to be later in the day than the morning card time.' },
      { status: 422 },
    )
  }

  // ENG-645 — a piece past the last posting time is made, charged and never posted. The review
  // screen and the Save button say this with the same words; a client cannot normally reach here.
  const shortfall = slotShortfall(body.max_pieces, body.slot_times)
  if (shortfall) {
    return NextResponse.json({ error: shortfall.sentence }, { status: 422 })
  }

  const limit = checkRateLimit(`workspace-routine-save:${user.id}`, SAVE_MAX_PER_WINDOW, SAVE_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many saves at once — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  // The display name labels the guideline's confirmation stamp. Its read is allowed to fail — the
  // user id is the record, the name is a nicety.
  const { data: profile } = await actor.client
    .from('publishers')
    .select('id, name, display_name')
    .eq('id', actor.actorUserId)
    .maybeSingle()
  const profileRow = profile as { name?: string | null; display_name?: string | null } | null

  const routine: RoutineSetupAnswers = {
    timezone: body.timezone,
    morning_time: body.morning_time,
    deadline_time: body.deadline_time,
    slot_times: body.slot_times,
    max_pieces: body.max_pieces,
    weekend_max_pieces: body.weekend_max_pieces,
    ...(body.audience_label !== undefined ? { audience_label: body.audience_label } : {}),
    ...(body.audience_region !== undefined ? { audience_region: body.audience_region } : {}),
    publish_enabled: body.publish_enabled,
    ...(body.deadline_silence_action !== undefined
      ? { deadline_silence_action: body.deadline_silence_action }
      : {}),
    // A PATCH of the one preference this screen owns. `format_preferences` is shallow-merged by the
    // store, so a slide-count set elsewhere survives a save from here.
    format_preferences: { prefer_clip_reel: body.prefer_clip_reel },
    off_limits: body.off_limits,
    cleared_footage_accounts: body.cleared_footage_accounts.map((account) => ({
      // ENG-598 — carried from the body instead of hardcoded. This `'instagram' as const` was the
      // last place a TikTok row would have been flattened back to Instagram on the way to storage.
      platform: account.platform,
      handle: account.handle,
      permission_note: account.permission_note,
      // ENG-557 — carried explicitly. `added_by`/`added_at` are still stamped server-side from the
      // verified actor by `stampClearedFootageAccounts`; these two are the client's own answer and
      // are the only fields on this row a client is entitled to set.
      read_for_ideas: account.read_for_ideas,
      clips_allowed: account.clips_allowed,
      // ENG-1034 — the client's own switch; who flipped it is stamped server-side.
      repost_videos: account.repost_videos,
    })),
  }

  try {
    const result = await saveRoutineSetup(actor.client, {
      workspaceId,
      actorUserId: actor.actorUserId,
      actorDisplayName: profileRow?.display_name?.trim() || profileRow?.name?.trim() || null,
      routine,
      primaryBeats: body.primary_beats,
      offLimitsExtra: body.off_limits_extra ?? null,
      bannedBeats: body.banned_beats,
      suggestionFeedUrls: body.suggestion_feed_urls,
      customFeedIds: body.custom_feed_ids,
      wasReset: body.was_reset,
    })

    if (!result.ok) {
      // Archived is terminal by design (`setRoutineStatus` CASes on it). Saying "try again" would
      // be false, so the message says what actually has to happen.
      return NextResponse.json(
        {
          error:
            'This workspace’s routine was archived and cannot be restarted. Ask us to set up a new one.',
          code: result.reason,
        },
        { status: 409 },
      )
    }

    return NextResponse.json({
      routine: result.routine,
      feedChanges: result.feedChanges,
      guideline: result.guideline,
      primaryBeats: result.primaryBeats,
    })
  } catch (err) {
    console.error('[routine] save failed', err)
    return NextResponse.json({ error: 'Could not save your newsroom settings.' }, { status: 500 })
  }
}

/**
 * The delete's body: the workspace name exactly as the client typed it into the confirm box.
 *
 * The page will not enable the button until the name matches; this is the same check on the server,
 * so a stray request (a retried fetch, a script) cannot wipe a workspace's history without it.
 */
const deleteBodySchema = z.object({ confirm_name: z.string().max(500) }).strict()

/**
 * ENG-1059 — delete the morning editorial so the client can start afresh (Andre, 5 Oct 2026).
 *
 * Deletes the routine and everything that cascades from it: settings, watch list, every past card,
 * routine runs, routine events and weekly reviews. Pieces already made stay in the Content Library;
 * the workspace's own publications and brand guideline are not the routine's and are kept.
 *
 * Creator or staff (`resolveWorkspaceActor`), never an external reviewer (`forbidIfExternal`).
 * Not gated on go-live: deleting starts nothing.
 *
 * 200 → deleted
 * 400 → malformed body, or the typed name does not match
 * 401 / 403 → not signed in / not allowed
 * 404 → this workspace has no morning editorial
 * 409 → a piece is being made or posted right now
 * 500 → the delete failed
 */
export async function DELETE(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const parsed = deleteBodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Type the workspace name to confirm.' }, { status: 400 })
  }
  if (parsed.data.confirm_name.trim() !== actor.workspace.name.trim()) {
    return NextResponse.json(
      { error: 'That is not this workspace’s name, so nothing was deleted.' },
      { status: 400 },
    )
  }

  try {
    const result = await deleteRoutineForWorkspace(actor.client, workspaceId)
    if (result === 'not_found') {
      return NextResponse.json({ error: 'This workspace has no morning editorial.' }, { status: 404 })
    }
    if (result === 'piece_in_flight') {
      return NextResponse.json(
        {
          error:
            'A piece from your morning card is being made or posted right now. Try again in a few minutes, once it has finished.',
          code: result,
        },
        { status: 409 },
      )
    }
    console.info('[routine] deleted', { workspaceId, actorUserId: actor.actorUserId, via: actor.via })
    return NextResponse.json({ deleted: true })
  } catch (err) {
    console.error('[routine] delete failed', err)
    return NextResponse.json({ error: 'Could not delete your morning editorial.' }, { status: 500 })
  }
}

/** `HH:MM[:SS]` compared as minutes past midnight. Both strings already passed `timeOfDaySchema`. */
function isLaterInDay(morning: string, deadline: string): boolean {
  const toMinutes = (value: string) => {
    const [h, m] = value.split(':')
    return Number.parseInt(h, 10) * 60 + Number.parseInt(m, 10)
  }
  return toMinutes(deadline) > toMinutes(morning)
}
