'use client'

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, Loader2, PenLine, RotateCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ChapterHeader, FactRow } from '@/components/mission-control/journey-chrome'
import { firstPieceHref } from '@/components/workspace/first-piece-param'
import { FirstTopicPicker } from '@/components/mission-control/FirstTopicPicker'

/**
 * ENG-421 U7 (R18, R19, R20; KTD6) — the receipt.
 *
 * ─── What it is ───
 *
 * When every board row is finished, the board becomes this: a plain-English summary of everything
 * A47 now knows about the client, readable without opening a single tool (R18). It is the answer to
 * "what did I just set up?", written for the person who is about to be responsible for it.
 *
 * ─── Two actions, and only one of them is a decision ───
 *
 *   "Looks right — apply"     records that a person reviewed the rules and the writing limits, and
 *                             takes the workspace live. This is the ONLY thing that stamps
 *                             `onboarded_at` — no generation step does (R19, R29).
 *   "Write my first piece"    hands off to the workspace chat.
 *
 * ─── Partial success is a first-class outcome (AE6b) ───
 *
 * The apply is three writes. A regeneration finishing between this screen rendering and the click
 * makes the third return stale — so each part reports its own state in the board's own language,
 * and the operator reads "2 of 3 done, 1 to retry" rather than one generic error over a click that
 * mostly worked. A retry completes the rest and duplicates nothing.
 */

export interface ReceiptSummaryItem {
  label: string
  /** One line, in plain English. Never a version number or an id. */
  value: string
}

type PartState = 'done' | 'failed' | 'retryable'

interface ReceiptPart {
  state: PartState
  detail: string | null
}

interface ReceiptParts {
  promote: ReceiptPart
  writing_limits: ReceiptPart
  rules_review: ReceiptPart
}

const PART_LABEL: Record<keyof ReceiptParts, string> = {
  promote: 'Voice guide applied, workspace opened',
  writing_limits: 'Writing limits recorded as checked',
  rules_review: 'Rules recorded as reviewed',
}

export interface OnboardingReceiptProps {
  workspaceId: string
  workspaceName: string
  /** What A47 now knows, one line each (R18). Composed on the server. */
  summary: ReceiptSummaryItem[]
  /** Already live — the receipt is then a record rather than a decision. */
  live: boolean
}

export function OnboardingReceipt({
  workspaceId,
  workspaceName,
  summary,
  live,
}: OnboardingReceiptProps) {
  const router = useRouter()
  const [applying, setApplying] = useState(false)
  const [parts, setParts] = useState<ReceiptParts | null>(null)
  const [isLive, setIsLive] = useState(live)

  const handleApply = useCallback(async () => {
    setApplying(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/onboarding/receipt`, { method: 'POST' })
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        live?: boolean
        parts?: ReceiptParts
        error?: string
      }
      if (!res.ok) {
        toast.error(
          body.error === 'nothing_to_apply'
            ? 'There is no voice guide to apply yet.'
            : (body.error ?? 'Could not apply.'),
        )
        return
      }
      setParts(body.parts ?? null)
      setIsLive(Boolean(body.live))
      if (body.ok) {
        toast.success(`${workspaceName} is live.`)
      } else {
        // Deliberately not an error toast: most of it worked, and the per-part list below says
        // which. An error toast over a mostly-successful click teaches operators to distrust it.
        toast.info('Some of it landed. The list below says what is left.')
      }
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not apply.')
    } finally {
      setApplying(false)
    }
  }, [workspaceId, workspaceName, router])

  const outstanding = parts
    ? (Object.entries(parts) as Array<[keyof ReceiptParts, ReceiptPart]>).filter(
        ([, p]) => p.state !== 'done',
      )
    : []

  return (
    // ENG-477 U5 — the verdict chapter, in the editorial register (KD11). This is the surface the
    // measurements pointed at: 26 minutes between the chain finishing and apply being clicked, on
    // the cleaner of the two real onboardings. It is now the FIRST thing on the screen rather than
    // the last, and it is set to be read rather than scanned — a real measure, real type, and the
    // summary carrying the weight instead of a bordered card competing with seven others.
    <section data-testid="onboarding-receipt" className="space-y-8">
      <ChapterHeader
        kicker={isLive ? 'Live' : 'The verdict'}
        title={
          isLive
            ? `${workspaceName} is live.`
            : `Here is what we know about ${workspaceName}.`
        }
        lede={
          isLive
            ? 'Everything below is in force. You can change any of it in the Brand Book.'
            : 'Read it over. One click records that you have, and opens the workspace.'
        }
      />

      {/* R18/R20 — what the writer will read, without opening a tool. */}
      <dl data-testid="receipt-summary" className="border-t border-editorial-rule">
        {summary.map((item) => (
          <FactRow key={item.label} label={item.label}>
            {item.value}
          </FactRow>
        ))}
      </dl>

      {parts && (
        <ul className="space-y-2" data-testid="receipt-parts">
          {(Object.entries(parts) as Array<[keyof ReceiptParts, ReceiptPart]>).map(([key, part]) => (
            <li key={key} className="flex items-start gap-2.5">
              {part.state === 'done' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              )}
              <div>
                <p className="font-sans text-sm text-foreground">
                  {PART_LABEL[key]}
                  {/* R30: the state is TEXT, never colour alone. */}
                  <span className="ml-2 font-sans text-xs text-muted-foreground">
                    {part.state === 'done' ? 'Done' : part.state === 'failed' ? 'Failed' : 'To retry'}
                  </span>
                </p>
                {part.detail && (
                  <p className="font-sans text-xs text-muted-foreground">{part.detail}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/*
        ENG-477 U6 — the topic pick sits on the verdict screen, BEFORE the apply click (Andre,
        2026-09-01). Its source check runs while the operator reads the summary above, so the
        article starts the instant the workspace goes live rather than a minute after it.

        Rendered only while there is still a decision to make: once live, the picker's job is done
        and the workspace itself is where the writing happens.
      */}
      {!isLive && <FirstTopicPicker workspaceId={workspaceId} />}

      <footer className="flex flex-wrap items-center gap-4 border-t border-editorial-rule pt-6">
        {!isLive || outstanding.length > 0 ? (
          <Button onClick={handleApply} disabled={applying} size="lg" className="gap-2">
            {applying ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : outstanding.length > 0 ? (
              <RotateCw className="h-4 w-4" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            )}
            {applying
              ? 'Applying…'
              : outstanding.length > 0
                ? 'Finish the rest'
                : 'Looks right — apply'}
          </Button>
        ) : null}

        {/*
          ENG-477 U5 — once live, the next screen is the first article, and the page routes there
          on its own: `deriveChapters` turns the proof chapter active the moment `live` flips, and
          `router.refresh()` above re-runs that derivation. So this is a fallback for an operator
          who navigated away and came back, not the main path.

          The href goes through FIRST_PIECE_PARAM rather than a literal. The literal is what broke:
          `?prompt=first-piece` was written here and read nowhere, so the button had never once
          done anything. One module owns the spelling now, and a test asserts a reader exists.
        */}
        {isLive && (
          <Button asChild variant="outline" className="gap-2">
            <Link href={firstPieceHref(workspaceId)}>
              <PenLine className="h-4 w-4" aria-hidden="true" />
              Write my first piece
            </Link>
          </Button>
        )}

        {!isLive && (
          <p className="font-sans text-sm text-editorial-muted">
            This opens the workspace and writes their first article.
          </p>
        )}
      </footer>
    </section>
  )
}
