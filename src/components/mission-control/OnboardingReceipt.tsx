'use client'

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, Loader2, PenLine, RotateCw } from 'lucide-react'

import { Button } from '@/components/ui/button'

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
    <section
      data-testid="onboarding-receipt"
      className="space-y-5 rounded-xl border border-border bg-card p-6"
    >
      <header className="space-y-1">
        <h2 className="font-display text-lg font-semibold text-foreground">
          {isLive ? `${workspaceName} is live` : `Here is what we know about ${workspaceName}`}
        </h2>
        <p className="font-sans text-sm text-muted-foreground">
          {isLive
            ? 'Everything below is in force. You can change any of it in the Brand Book.'
            : 'Read it over. One click records that you have, and opens the workspace.'}
        </p>
      </header>

      {/* R18/R20 — what the writer will read, without opening a tool. */}
      <dl className="divide-y divide-border rounded-lg border border-border" data-testid="receipt-summary">
        {summary.map((item) => (
          <div key={item.label} className="grid gap-1 px-4 py-3 sm:grid-cols-[10rem_1fr]">
            <dt className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {item.label}
            </dt>
            <dd className="font-sans text-sm text-foreground">{item.value}</dd>
          </div>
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

      <footer className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        {!isLive || outstanding.length > 0 ? (
          <Button onClick={handleApply} disabled={applying} className="gap-2">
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

        {isLive && (
          <Button asChild variant={outstanding.length > 0 ? 'outline' : 'default'} className="gap-2">
            <Link href={`/w/${workspaceId}?prompt=first-piece`}>
              <PenLine className="h-4 w-4" aria-hidden="true" />
              Write my first piece
            </Link>
          </Button>
        )}
      </footer>
    </section>
  )
}
