'use client'

/**
 * ENG-538 (ENG-529 U7) — "Set up my newsroom": six steps, then a review you can edit.
 *
 * ── The default path is seven taps ──
 * Next, Next, Next, Next, Next, Review, Save. Every step opens already answered — tier-1 feeds ticked, all
 * four topic limits on, three pieces a day, 08:30 / 11:00 / 13:00-17:00-21:00 in the publisher's own
 * timezone — so a client who agrees with the defaults types nothing. That is the bar: this replaces
 * a blank automation-instruction textarea whose wording decides what gets made.
 *
 * ── Why the review is a screen and not a confirm dialog ──
 * HubSpot's wizard ends on a review-and-edit step, and the reason applies with more force here than
 * it does to a CRM import: the thing being confirmed is an unattended process with an Instagram
 * account. Each sentence carries the step that owns it, so "Change" is a jump back into the flow
 * rather than a restart, and the sentences come from `buildRoutineReview` over the same draft the
 * save serialises — the review cannot describe one routine while the save writes another.
 *
 * ── Partial saves are shown, not rounded up ──
 * The save writes four things (routine, beats, feeds, the brand-book mirror) with no transaction
 * across them. A feed that would not answer or a brand book held by another editor does not fail the
 * interview, and the confirmation screen names each one rather than showing a tick. Saving again is
 * always safe — the routine is a patch, the feeds are a delta, the mirror is remove-then-add.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, ArrowLeft, ArrowRight, Check, Loader2, Pencil } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DeleteRoutineSection } from '@/components/editorial/DeleteRoutineSection'
import { useViewport } from '@/hooks/useIsPhoneViewport'
import { cn } from '@/lib/utils'
import {
  buildRoutineReview,
  ROUTINE_SETUP_STEP_TITLES,
  slotShortfall,
  type RoutineSetupStep,
} from '@/lib/editorial/routine-review'
import {
  draftForStartOver,
  draftFromContext,
  draftToRequestBody,
  draftToReviewInput,
  followPieces,
  followRecommendation,
  restoreRoutineDraft,
  routineDraftIsDirty,
  routineDraftStorageKey,
  serializeRoutineDraft,
  type RoutineDraft,
} from '@/lib/editorial/routine-draft'
import type { RoutineSetupContext } from '@/lib/editorial/routine-setup'
import type {
  FeedChange,
  GuidelineMirrorOutcome,
  PrimaryBeatsOutcome,
} from '@/lib/editorial/routine-setup'

import {
  StepBeat,
  StepFormats,
  StepOffLimits,
  StepReading,
  StepWatchlist,
  StepWhen,
} from './RoutineSetupSteps'
import { RoutineChangeHistory } from './RoutineChangeHistory'

/**
 * ENG-1025 — step 2 ("What to read") is no longer shown: the watch list leads the morning and the
 * publication feeds run in the background as its safety net. The draft still carries the feeds the
 * workspace already reads (and a new workspace's recommended set), so a save keeps them exactly as
 * they were — removing the screen must not switch anyone's feeds off.
 */
const STEPS: RoutineSetupStep[] = [1, 3, 4, 5, 6]
const LAST_STEP = STEPS[STEPS.length - 1]

/**
 * ENG-639 — the browser's copy of the unsaved draft. Every access is wrapped: a private window, a
 * full quota or blocked site data throws, and a setup screen must open either way.
 */
function readStoredDraft(workspaceId: string): unknown {
  try {
    const raw = window.localStorage.getItem(routineDraftStorageKey(workspaceId))
    return raw ? (JSON.parse(raw) as unknown) : null
  } catch {
    return null
  }
}
function writeStoredDraft(workspaceId: string, stored: unknown): void {
  try {
    window.localStorage.setItem(routineDraftStorageKey(workspaceId), JSON.stringify(stored))
  } catch {
    // Nothing to do: the answers are still on screen, they just will not survive leaving.
  }
}
function clearStoredDraft(workspaceId: string): void {
  try {
    window.localStorage.removeItem(routineDraftStorageKey(workspaceId))
  } catch {
    // See `writeStoredDraft`.
  }
}

interface SaveOutcome {
  feedChanges: FeedChange[]
  guideline: GuidelineMirrorOutcome
  primaryBeats: PrimaryBeatsOutcome
  isEdit: boolean
}

export function RoutineSetupFlow({
  workspaceId,
  workspaceName,
}: {
  workspaceId: string
  /** ENG-1059 — what the delete confirm asks the client to type. No name, no delete control. */
  workspaceName?: string
}) {
  const router = useRouter()
  const viewport = useViewport()

  const [context, setContext] = useState<RoutineSetupContext | null>(null)
  const [draft, setDraft] = useState<RoutineDraft | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [step, setStep] = useState<RoutineSetupStep | 'review'>(1)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  /**
   * ENG-560 — this session began with "start setup again".
   *
   * Sticky until the save lands: the reset happens on the review step but the client then walks
   * back through the questions, and a flag cleared on the first edit would report an ordinary save.
   */
  const [wasReset, setWasReset] = useState(false)
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [saved, setSaved] = useState<SaveOutcome | null>(null)
  /**
   * ENG-639 — the page opened with answers from an earlier visit. Shown once so the client knows why
   * fields they never touched today are filled in, and that none of it is saved yet.
   */
  const [resumed, setResumed] = useState(false)

  /**
   * The reload keeps the client's unsaved answers.
   *
   * Adding a publication on step 2 goes through the feeds route and then reloads the context so the
   * new row appears in the list. Rebuilding the draft from that fresh context would discard every
   * answer given so far — four steps of work lost to adding one feed. So the draft is only built
   * when there is none, and a reload merges the new feed into the answers instead.
   */
  const loadContext = useCallback(
    async (signal?: AbortSignal): Promise<RoutineSetupContext | null> => {
      const res = await fetch(`/api/w/${workspaceId}/routine`, { signal })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? 'Could not load your newsroom settings.')
      }
      return (await res.json()) as RoutineSetupContext
    },
    [workspaceId],
  )

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false
    void (async () => {
      try {
        const next = await loadContext(controller.signal)
        if (cancelled || !next) return
        setContext(next)
        // ENG-639 — pick up the unsaved answers from an earlier visit, when there are any and they
        // were drafted against THIS routine. See `restoreRoutineDraft` for what is dropped.
        const baseline = draftFromContext(next)
        const restored = restoreRoutineDraft(readStoredDraft(workspaceId), next, baseline, new Date())
        setDraft(restored ?? baseline)
        setResumed(restored !== null && routineDraftIsDirty(restored, baseline))
      } catch (err) {
        if (cancelled || controller.signal.aborted) return
        setLoadError(err instanceof Error ? err.message : 'Could not load your newsroom settings.')
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [loadContext, workspaceId])

  /**
   * ENG-639 — every change is written to the browser as it happens. Until 2026-09-14 the whole draft
   * lived in this component and one navigation, reload or closed tab lost every answer, silently.
   * Cleared by a successful Save (the answers are real now) and by "start setup again".
   *
   * Nothing stored here is live. The routine, the plan and the first card come from the Save alone.
   */
  useEffect(() => {
    if (!draft || !context || saved) return
    const baseline = draftFromContext(context)
    if (routineDraftIsDirty(draft, baseline)) {
      writeStoredDraft(workspaceId, serializeRoutineDraft(draft, context, new Date()))
    } else {
      clearStoredDraft(workspaceId)
    }
  }, [context, draft, saved, workspaceId])

  // ENG-610 — a change to the beat chips or the region re-runs the recommendation, and the ticks on
  // step 2 follow it (see `followRecommendation`). ENG-645 — more pieces a day grows the posting
  // times to match (see `followPieces`). Every other field is a plain merge.
  const patch = useCallback(
    (next: Partial<RoutineDraft>) => {
      setDraft((current) => {
        if (!current) return current
        const merged = { ...current, ...next }
        return followPieces(current, context ? followRecommendation(current, merged, context) : merged)
      })
    },
    [context],
  )

  /**
   * Add a publication through the EXISTING feeds route.
   *
   * The URL is client-typed, so it goes to the route that already owns probing one: `safeFetch` with
   * a connect-time IP check, a plain-English refusal, and its own rate limit. The setup save never
   * fetches an address from a request body — its only outbound calls are to the shipped suggestion
   * allowlist.
   */
  const addFeed = useCallback(
    async (input: { name: string; feedUrl: string; tier: string; jurisdiction?: string }) => {
      const res = await fetch(`/api/w/${workspaceId}/feeds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // ENG-552 item 8 — the client's own answer, not a hardcoded `tier1`.
        //
        // `tier` drives the G2 source-strength gate and `jurisdiction` is a POOL BOUNDARY:
        // feed-build selects on `.eq('jurisdiction', feedJurisdictionTag(code))`, so a wire stored
        // as UAE puts world news into every workspace's idea-card pool. Both were sent as "a UAE
        // paper of record" whatever the client pasted.
        //
        // `jurisdiction` is omitted unless the client said GLOBAL: the server then derives it from
        // this workspace's own jurisdiction, so a non-AE client's local paper is not tagged with a
        // pool their own feed-build never reads.
        body: JSON.stringify({
          name: input.name,
          feedUrl: input.feedUrl,
          tier: input.tier,
          ...(input.jurisdiction ? { jurisdiction: input.jurisdiction } : {}),
        }),
      })
      const body = (await res.json().catch(() => null)) as
        | {
            feed?: { id: string; feed_url?: string }
            error?: string
            discoveredFrom?: string | null
            discoveredTitle?: string | null
          }
        | null
      if (!res.ok || !body?.feed) {
        return { ok: false as const, error: body?.error }
      }

      const addedId = body.feed.id
      try {
        const next = await loadContext()
        if (next) {
          setContext(next)
          // Tick the new feed rather than rebuilding the draft: rebuilding would throw away every
          // answer given so far.
          setDraft((current) =>
            current && !current.customFeedIds.includes(addedId)
              ? { ...current, customFeedIds: [...current.customFeedIds, addedId] }
              : current,
          )
        }
      } catch {
        // The feed IS added; only our picture of it is stale. Telling the client the add failed
        // would be the false half of that, and they would add it again and get "already on
        // your list".
      }
      // ENG-559 review — carried back so the step can SAY the substitution happened. A feed stored
      // under the client's own chosen name, reached by following a link they never typed, must not
      // be silent: economymiddleeast.com advertises only its web-stories feed.
      return {
        ok: true as const,
        discoveredFrom: body.discoveredFrom ?? null,
        discoveredTitle: body.discoveredTitle ?? null,
        feedUrl: body.feed.feed_url ?? null,
      }
    },
    [loadContext, workspaceId],
  )

  const review = useMemo(
    () => (context && draft ? buildRoutineReview(draftToReviewInput(draft, context)) : []),
    [context, draft],
  )
  // ENG-645 — the one rule the Save button enforces itself: a piece with no posting time would be
  // made and never posted. The review lists the same sentence; the route refuses with it too.
  const shortfall = draft ? slotShortfall(draft.maxPieces, draft.slotTimes) : null

  const save = useCallback(async () => {
    if (!draft) return
    setSaving(true)
    setSaveError(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/routine`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftToRequestBody(draft, { wasReset })),
      })
      const body = (await res.json().catch(() => null)) as
        | {
            error?: string
            feedChanges?: FeedChange[]
            guideline?: GuidelineMirrorOutcome
            primaryBeats?: PrimaryBeatsOutcome
          }
        | null
      if (!res.ok) {
        setSaveError(body?.error ?? 'Could not save your newsroom settings.')
        return
      }
      // The answers are saved; the browser copy would only resurrect them over a later edit.
      clearStoredDraft(workspaceId)
      setSaved({
        feedChanges: body?.feedChanges ?? [],
        guideline: body?.guideline ?? { status: 'no_guideline' },
        primaryBeats: body?.primaryBeats ?? 'unchanged',
        isEdit: context?.routine !== null && context?.routine !== undefined,
      })
    } catch {
      setSaveError('Could not reach the server. Try again in a moment.')
    } finally {
      setSaving(false)
    }
    // `wasReset` is a real dependency: without it the closure keeps the `false` captured when the
    // callback was first created, and a reset would be saved as an ordinary edit with no marker.
  }, [context, draft, wasReset, workspaceId])

  // ENG-439 U13 — gated on `isResolved`, not `isPhone`: `isPhone` reads false for the first client
  // render. A desktop-only SPACER rather than `null`, because `<main>` carries `empty:hidden` and
  // returning nothing collapses the whole column for a desktop viewer until the effect lands.
  if (!viewport.isResolved) return <div className="hidden lg:block min-h-[40vh]" aria-hidden />

  if (loadError) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <div className="flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-destructive">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="text-sm">{loadError}</p>
        </div>
      </div>
    )
  }

  if (!context || !draft) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8" aria-live="polite">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Reading what we already know about your newsroom…</span>
        </p>
      </div>
    )
  }

  if (saved) {
    return (
      <SavedScreen
        outcome={saved}
        workspaceId={workspaceId}
        onGoToToday={() => router.push(`/w/${workspaceId}/today`)}
      />
    )
  }

  const stepIndex = step === 'review' ? STEPS.length : STEPS.indexOf(step)
  /**
   * ENG-596 review — DERIVED, not a literal. The last-step boundary was written as `step === 6` in
   * three places while `STEPS` was the declared list. Adding a seventh (U7 is already planned)
   * without touching all three would make it unreachable — Next on 6 jumps to review and Back from
   * review lands on 6 — and TypeScript stays green, because 7 is a valid `RoutineSetupStep`.
   */
  const isLastStep = step !== 'review' && stepIndex === STEPS.length - 1
  const progress = step === 'review' ? 100 : Math.round((stepIndex / STEPS.length) * 100)

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 lg:py-8">
      <header className="mb-6">
        <h1 className="font-display text-2xl font-bold text-foreground lg:text-3xl">
          {context.routine ? 'Your daily routine' : 'Set up my newsroom'}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {context.routine
            ? 'Change any of it. Saving updates the routine you already have.'
            : 'Five short questions. Everything is already answered — change what is wrong.'}
        </p>
      </header>

      {/* Grammarly's progress bar: the point of it is that a client can see the end from the start. */}
      <div className="mb-6">
        <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {step === 'review'
              ? 'Review'
              : `Step ${stepIndex + 1} of ${STEPS.length} · ${ROUTINE_SETUP_STEP_TITLES[step]}`}
          </span>
          {/* ENG-596 review — the NEXT step, not the current one. `STEPS[stepIndex]` is by
              construction the step already printed on the left, so every desktop viewport showed
              the same title twice. */}
          {!viewport.isPhone && step !== 'review' && (
            <span>
              {stepIndex + 1 < STEPS.length
                ? `Next: ${ROUTINE_SETUP_STEP_TITLES[STEPS[stepIndex + 1]]}`
                : 'Next: review'}
            </span>
          )}
        </div>
        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Setup progress"
        >
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
        </div>
      </div>

      {resumed && (
        <p
          className="mb-4 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[13px] text-muted-foreground"
          data-testid="routine-setup-resumed"
        >
          Picked up where you left off. Nothing is saved until you press Save at the end.{' '}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            onClick={() => setResumed(false)}
          >
            Got it
          </button>
        </p>
      )}

      {step !== 'review' && (
        <>
          <h2 className="mb-4 font-display text-xl font-semibold text-foreground">
            {ROUTINE_SETUP_STEP_TITLES[step]}
          </h2>
          {step === 1 && <StepBeat workspaceId={workspaceId} draft={draft} patch={patch} context={context} />}
          {step === 2 && (
            <StepReading
              workspaceId={workspaceId}
              draft={draft}
              patch={patch}
              context={context}
              onAddFeed={addFeed}
            />
          )}
          {step === 3 && (
            <StepWatchlist workspaceId={workspaceId} draft={draft} patch={patch} context={context} />
          )}
          {step === 4 && (
            <StepOffLimits workspaceId={workspaceId} draft={draft} patch={patch} context={context} />
          )}
          {step === 5 && (
            <StepFormats workspaceId={workspaceId} draft={draft} patch={patch} context={context} />
          )}
          {step === 6 && <StepWhen workspaceId={workspaceId} draft={draft} patch={patch} context={context} />}

          <div className="mt-8 flex items-center justify-between gap-3 border-t border-border pt-5">
            <Button
              type="button"
              variant="ghost"
              disabled={step === 1}
              onClick={() => setStep(STEPS[Math.max(0, stepIndex - 1)])}
            >
              <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
              Back
            </Button>
            <Button
              type="button"
              onClick={() => setStep(isLastStep ? 'review' : STEPS[stepIndex + 1])}
            >
              {isLastStep ? 'Review' : 'Next'}
              <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </>
      )}

      {step === 'review' && (
        <>
          <h2 className="mb-1 font-display text-xl font-semibold text-foreground">
            Here is what I will do
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Change anything that is wrong before you save.
          </p>

          <ul className="grid gap-2">
            {review.map((sentence) => (
              <li
                key={sentence.id}
                className={cn(
                  'flex items-start justify-between gap-3 rounded-lg border p-4',
                  sentence.tone === 'warn'
                    ? 'border-destructive/30 bg-destructive/5'
                    : 'border-border bg-card',
                )}
              >
                <p className="min-w-0 flex-1 text-sm leading-relaxed text-foreground">
                  {sentence.text}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  onClick={() => setStep(sentence.step)}
                >
                  <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Change
                </Button>
              </li>
            ))}
          </ul>

          {/* ENG-560 — start the interview again, for a client whose answers have gone stale
              enough that editing them one at a time is the wrong shape of work. */}
          {context.routine && (
            <div className="mt-6 rounded-lg border border-border bg-muted/30 p-4">
              {confirmingReset ? (
                <>
                  <p className="text-sm font-semibold text-foreground">
                    Start the setup again?
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                    Every answer goes back to its default and you walk through the five questions
                    from the top. Your Instagram permissions and any publication you added yourself
                    are kept — you can still remove them on their own steps. Nothing is saved until
                    you press Save at the end.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => {
                        clearStoredDraft(workspaceId)
                        setResumed(false)
                        setDraft(draftForStartOver(context))
                        setWasReset(true)
                        setConfirmingReset(false)
                        setStep(1)
                      }}
                    >
                      Yes, start again
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setConfirmingReset(false)}>
                      Keep my answers
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-[13px] leading-relaxed text-muted-foreground">
                    Want to answer everything again from the start?
                  </p>
                  <Button type="button" variant="outline" onClick={() => setConfirmingReset(true)}>
                    Start setup again
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* ENG-560 — on the review step, where the decision to save is actually made. */}
          {context.routine && <RoutineChangeHistory entries={context.history ?? []} />}

          {saveError && (
            <div className="mt-5 flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-destructive">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <p className="text-sm">{saveError}</p>
            </div>
          )}

          <div className="mt-8 flex items-center justify-between gap-3 border-t border-border pt-5">
            <Button type="button" variant="ghost" onClick={() => setStep(LAST_STEP)}>
              <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
              Back
            </Button>
            <Button
              type="button"
              disabled={saving || shortfall !== null}
              title={shortfall?.sentence}
              onClick={() => void save()}
            >
              {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
              {context.routine ? 'Save changes' : 'Save and start'}
            </Button>
          </div>
        </>
      )}

      {/* ENG-1059 — on every step, at the foot of the page, only once there is a routine to delete. */}
      {context.routine && workspaceName && (
        <DeleteRoutineSection
          workspaceId={workspaceId}
          workspaceName={workspaceName}
          onDeleted={() => {
            clearStoredDraft(workspaceId)
            router.push(`/w/${workspaceId}/today`)
            router.refresh()
          }}
        />
      )}
    </div>
  )
}

/**
 * What actually happened, per part.
 *
 * A tick would be a lie in the three states this names — a feed that would not answer, a brand book
 * held by another editor, no brand book at all — and each of them is something the client can act
 * on. None of them is a reason to have failed the save.
 */
/**
 * ENG-603 (U9) — the first card, made the moment setup is saved.
 *
 * Andre, 2026-09-10: *"when the user clicks save and start, a today's card should be generated
 * regardless of what time it is. This is so that the user can see something happening right away
 * after onboarding."*
 *
 * Before this, a client who finished setup at 3pm saw nothing until tomorrow — the product looked
 * inert at the exact moment they were deciding whether it works.
 *
 * ── It calls the SAME route the "plan today now" button does ──
 *
 * `POST /today/run-now`, which calls the same `runMorningPlan` the cron calls, on the same routine,
 * with the same claim. Not a second "onboarding mode": a manual path that differs from the
 * scheduled one is a path that passes here and fails at 08:30, which is the bug that route's own
 * docblock exists to prevent. So there is no new server code in this unit at all.
 *
 * ── Tomorrow is untouched ──
 *
 * The run claims TODAY's `plan_date` and stamps `last_morning_run_date` to today. Tomorrow is a
 * different date, so the cron runs normally. And if setup happens to finish minutes before the
 * scheduled window, the 08:30 cron reports `already_planned` and spends nothing — the client has
 * their card either way, which is the outcome that matters.
 *
 * ── A 409 is SUCCESS here ──
 *
 * "Today already has a plan" means the card exists, which is exactly what this is for. Only a
 * client re-running setup on a day that already ran can see it, and showing them an error for a
 * card they already have would be a false alarm.
 */
function useFirstCard(workspaceId: string, { enabled }: { enabled: boolean }) {
  const [state, setState] = useState<'idle' | 'running' | 'ready' | 'failed'>(
    enabled ? 'running' : 'idle',
  )
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false

    void (async () => {
      setState('running')
      setError(null)
      try {
        const start = (runOnA47: boolean) => fetch(`/api/w/${workspaceId}/today/run-now`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(runOnA47 ? { runOnA47: true } : {}),
        })
        let res = await start(false)
        if (cancelled) return
        // ENG-1144 — out of usage: nothing ran. Staff may run it on A47; anyone else is told why.
        if (res.status === 402) {
          const refusal = (await res.json().catch(() => null)) as { error?: string; canRunOnA47?: boolean } | null
          if (!(refusal?.canRunOnA47 && window.confirm(refusal.error ?? 'Run anyway on A47?'))) {
            setError(refusal?.error ?? 'There is not enough usage left this week to make the first card.')
            setState('failed')
            return
          }
          res = await start(true)
          if (cancelled) return
        }
        // 409 — today already has a plan. The card exists; that is the goal, not a failure.
        if (res.ok || res.status === 409) {
          setState('ready')
          return
        }
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? 'The first card could not be made.')
        setState('failed')
      } catch {
        if (cancelled) return
        // ⚠ A dead spinner is the failure this whole unit is about. A network drop must land on
        // the retry screen, never leave the client watching a progress line forever.
        setError('Could not reach the server while making your first card.')
        setState('failed')
      }
    })()

    return () => {
      cancelled = true
    }
  }, [workspaceId, enabled, attempt])

  return { state, error, retry: () => setAttempt((n) => n + 1) }
}

function SavedScreen({
  outcome,
  workspaceId,
  onGoToToday,
}: {
  outcome: SaveOutcome
  workspaceId: string
  onGoToToday: () => void
}) {
  const failedFeeds = outcome.feedChanges.filter(
    (change): change is Extract<FeedChange, { action: 'failed' }> => change.action === 'failed',
  )
  const addedFeeds = outcome.feedChanges.filter((change) => change.action === 'added')
  const firstCard = useFirstCard(workspaceId, { enabled: !outcome.isEdit })

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <div className="mb-6 flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground">
            {outcome.isEdit ? 'Routine updated' : 'Your newsroom is set up'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {outcome.isEdit
              ? 'The next morning card will use these settings.'
              : firstCard.state === 'ready'
                ? 'Your first card is ready. From tomorrow it arrives at your card time.'
                : firstCard.state === 'failed'
                  ? 'Your settings are saved. The first card did not get made — you can try again below.'
                  : 'Making your first card now. From tomorrow it arrives at your card time.'}
          </p>
        </div>
      </div>

      <ul className="mb-6 grid gap-2 text-sm">
        {addedFeeds.length > 0 && (
          <li className="rounded-lg border border-border bg-card p-4">
            Added {addedFeeds.map((change) => change.name).join(', ')} to what I read.
          </li>
        )}
        {failedFeeds.map((change) => (
          <li
            key={change.name}
            className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive"
          >
            <span className="font-medium">{change.name}</span> could not be added — {change.reason}{' '}
            You can add it again from the routine settings.
          </li>
        ))}
        {outcome.guideline.status === 'no_guideline' && (
          <li className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive">
            This workspace has no brand book, so your off-limits rules are kept on the routine only.
            The planner applies them; the writer will not see them until a brand book exists.
          </li>
        )}
        {outcome.guideline.status === 'failed' && (
          <li className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive">
            Your off-limits rules are saved on the routine, but the brand book was busy and did not
            take them. Save again in a moment and they will go in.
          </li>
        )}
        {outcome.primaryBeats === 'failed' && (
          <li className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive">
            Your routine is saved, but the topics you added to your beat were not. Open the routine
            settings and save again to add them.
          </li>
        )}
        {outcome.guideline.status === 'mirrored' && (
          <li className="rounded-lg border border-border bg-card p-4">
            Your brand book now carries {outcome.guideline.lines}{' '}
            {outcome.guideline.lines === 1 ? 'off-limits line' : 'off-limits lines'} from this
            routine, so the writer sees them too.
          </li>
        )}
      </ul>

      {/* ENG-603 — the first card's own state, between the save notes and the exit.
          ⚠ The button is never hidden behind it. A client whose first card fails still has a saved
          routine and a working Today page, and trapping them on this screen would make a recoverable
          hiccup look like a failed setup. */}
      {!outcome.isEdit && firstCard.state === 'running' && (
        <div className="mb-6 flex items-start gap-3 rounded-lg border border-border bg-card p-4">
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 text-sm">
            <p className="font-medium text-foreground">Reading your sources and choosing today’s stories…</p>
            {/* A real number, because "a dead spinner" is the thing this replaces. The run is
                measured at 40–90 seconds. */}
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              This takes about a minute. You can leave this page — the card will be on Today either way.
            </p>
          </div>
        </div>
      )}

      {!outcome.isEdit && firstCard.state === 'failed' && (
        <div className="mb-6 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          <p className="font-medium">Your first card could not be made.</p>
          <p className="mt-1 text-xs leading-relaxed">
            {firstCard.error} Your routine is saved either way, and tomorrow’s card will run as
            normal at your card time.
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-3"
            onClick={firstCard.retry}
          >
            Try again
          </Button>
        </div>
      )}

      <Button type="button" onClick={onGoToToday}>
        {!outcome.isEdit && firstCard.state === 'ready' ? 'See your first card' : 'Go to Today'}
        <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  )
}
