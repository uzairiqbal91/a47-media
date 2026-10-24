'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
// From the import-free module on purpose: reaching these through `reonboarding.ts` or
// `master-lens-generator.ts` would pull the Supabase server client and the OpenRouter caller into
// the browser bundle, which only `npm run build` would catch.
import {
  DIRECTION_NOTE_MAX_CHARS,
  REONBOARDING_PARTS,
  type ReonboardingPart,
} from '@/lib/clients/reonboarding-parts'

/**
 * ENG-562 — "This client has changed direction". Staff only, on a live workspace.
 *
 * ─── Why it lives on Brand Setup rather than in the onboarding wizard ───
 *
 * Onboarding is done once and its page says so (KD9). This is not a second onboarding; it is a
 * replacement of documents that already exist, and those documents already have a home — the four
 * cards this dialog opens over. Putting it here also means the "what they have now" the operator
 * needs in order to choose is already on the screen behind the dialog, instead of being summarised
 * a second time somewhere else and free to disagree.
 *
 * ─── Two steps, and the second one is the confirmation ───
 *
 * Step 1 picks the parts and how to rebuild them. Step 2 says, in full sentences, exactly what is
 * about to be replaced AND what is being left alone — the second half matters more than the first,
 * because "I only ticked the voice" is a belief the operator is holding, and this is the only
 * place the system either confirms or corrects it.
 */

type PartCopy = {
  id: ReonboardingPart
  label: string
  what: string
}

const PART_COPY: Record<ReonboardingPart, PartCopy> = {
  voice: { id: 'voice', label: 'Brand voice guide', what: 'how this client sounds' },
  rules: { id: 'rules', label: 'Editorial rules', what: 'what they cover, red lines, writing limits' },
  look: { id: 'look', label: 'Brand kit', what: 'logo, colours and fonts, re-read from their site' },
}

export interface ChangeDirectionDialogProps {
  workspaceId: string
  clientName: string
  /** One line per part describing what the client has TODAY, so the choice is informed. */
  currentState: Record<ReonboardingPart, string>
  open: boolean
  onOpenChange: (open: boolean) => void
}

type Mode = 'quick' | 'interview'

export function ChangeDirectionDialog({
  workspaceId,
  clientName,
  currentState,
  open,
  onOpenChange,
}: ChangeDirectionDialogProps) {
  const router = useRouter()
  const [step, setStep] = useState<'choose' | 'confirm'>('choose')
  const [parts, setParts] = useState<Set<ReonboardingPart>>(new Set())
  const [mode, setMode] = useState<Mode>('quick')
  const [note, setNote] = useState('')
  const [applying, setApplying] = useState(false)

  const chosen = useMemo(() => REONBOARDING_PARTS.filter((p) => parts.has(p)), [parts])
  const untouched = useMemo(() => REONBOARDING_PARTS.filter((p) => !parts.has(p)), [parts])

  // The voice is the only part the note actually steers, so the box is only required when it is
  // being rebuilt. Ticking "rules" alone rebuilds them from the voice guide that is already live.
  const noteRequired = mode === 'quick' && parts.has('voice')
  const noteTooLong = note.trim().length > DIRECTION_NOTE_MAX_CHARS
  const canContinue =
    chosen.length > 0 && !noteTooLong && (!noteRequired || note.trim().length > 0)

  function reset() {
    setStep('choose')
    setParts(new Set())
    setMode('quick')
    setNote('')
  }

  function toggle(part: ReonboardingPart) {
    setParts((prev) => {
      const next = new Set(prev)
      if (next.has(part)) next.delete(part)
      else next.add(part)
      return next
    })
  }

  async function handleApply() {
    setApplying(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/reonboard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parts: chosen,
          mode,
          ...(mode === 'quick' && note.trim() ? { directionNote: note.trim() } : {}),
        }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        detail?: string
        status?: 'applied' | 'partial' | 'failed'
        outcomes?: { part: ReonboardingPart; status: string; detail?: string }[]
        brandKitKick?: {
          brandKitId: string
          website: string | null
          instagram: string | null
        } | null
      }
      if (!res.ok) {
        throw new Error(body.detail ?? body.error ?? `The change could not be applied (${res.status})`)
      }

      // The brand-kit re-read is kicked HERE, from the browser, exactly as the onboarding intake
      // and the board's retry button kick it. `/api/brand-kits/[id]/ingest` owns the per-source
      // lease, the run rows and the SSRF-checked fetch; a second server-side implementation would
      // be a second copy of all three. Both sources go out together — the route's lease is keyed
      // per source, so they no longer contend (ENG-477).
      const kickFailures: string[] = []
      if (body.brandKitKick) {
        const { brandKitId, website, instagram } = body.brandKitKick
        const kicked = await Promise.all([
          website ? kickIngest(brandKitId, 'website', website) : null,
          instagram ? kickIngest(brandKitId, 'instagram', instagram) : null,
        ])
        if (website && kicked[0] === false) kickFailures.push('their website')
        if (instagram && kicked[1] === false) kickFailures.push('their Instagram')
      }

      // A PARTIAL result is reported as a warning with the specific part named, never as a plain
      // success. Some parts landing and some not is exactly the state an operator has to know
      // about — a green toast over it is how a client keeps the old rules for a month.
      const failed = (body.outcomes ?? []).filter((o) => o.status === 'failed')
      if (kickFailures.length > 0) {
        // The voice and rules may well have landed; what did not is the re-read. Saying so names
        // the part rather than colouring the whole change as failed.
        toast.warning(
          `The new direction is live, but we could not start re-reading ${kickFailures.join(' or ')}. Try reading the brand sources again from Brand Setup.`,
        )
      } else if (body.status === 'applied') {
        toast.success(`${clientName}'s new direction is live.`)
      } else if (body.status === 'partial') {
        toast.warning(
          `Partly done — ${failed.map((f) => PART_COPY[f.part].label.toLowerCase()).join(' and ')} did not rebuild: ${failed[0]?.detail ?? 'no reason given'}`,
        )
      } else {
        toast.error(failed[0]?.detail ?? 'Nothing was changed.')
      }

      onOpenChange(false)
      reset()
      // Re-run the server component so the cards show the new versions. Not an optimistic update:
      // a rebuild that failed must not leave a screen claiming it worked.
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setApplying(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="theme-creator theme-a47 max-w-lg" role="alertdialog">
        {step === 'choose' ? (
          <>
            <DialogHeader>
              <DialogTitle>{clientName} has changed direction</DialogTitle>
              <DialogDescription>
                Pick what to rebuild. Anything you leave unticked is not touched at all, and none of
                their existing work is changed or deleted.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              {REONBOARDING_PARTS.map((part) => (
                <label
                  key={part}
                  htmlFor={`reonboard-${part}`}
                  className="flex items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted/40 cursor-pointer"
                >
                  <input
                    id={`reonboard-${part}`}
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 rounded border-input accent-primary"
                    checked={parts.has(part)}
                    onChange={() => toggle(part)}
                  />
                  <div className="flex-1">
                    <p className="font-sans text-sm font-semibold text-foreground">
                      {PART_COPY[part].label}
                    </p>
                    <p className="font-sans text-xs text-muted-foreground">{PART_COPY[part].what}</p>
                    <p className="mt-1 font-sans text-xs text-muted-foreground">
                      Now: {currentState[part]}
                    </p>
                  </div>
                </label>
              ))}
            </div>

            <fieldset className="space-y-2">
              <legend className="font-sans text-sm font-medium text-foreground">
                How should we rebuild it?
              </legend>
              <label
                htmlFor="reonboard-mode-quick"
                className="flex items-start gap-3 rounded-lg border border-border p-3 cursor-pointer hover:bg-muted/40"
              >
                <input
                  id="reonboard-mode-quick"
                  type="radio"
                  name="reonboard-mode"
                  className="mt-0.5 h-4 w-4 accent-primary"
                  checked={mode === 'quick'}
                  onChange={() => setMode('quick')}
                />
                <div className="flex-1">
                  <p className="font-sans text-sm font-semibold text-foreground">
                    Describe what is changing
                  </p>
                  <p className="font-sans text-xs text-muted-foreground">
                    A few sentences. Everything we already know about them still counts — this says
                    which way to bend it. Takes a couple of minutes.
                  </p>
                </div>
              </label>
              <label
                htmlFor="reonboard-mode-interview"
                className="flex items-start gap-3 rounded-lg border border-border p-3 cursor-pointer hover:bg-muted/40"
              >
                <input
                  id="reonboard-mode-interview"
                  type="radio"
                  name="reonboard-mode"
                  className="mt-0.5 h-4 w-4 accent-primary"
                  checked={mode === 'interview'}
                  onChange={() => setMode('interview')}
                />
                <div className="flex-1">
                  <p className="font-sans text-sm font-semibold text-foreground">
                    I have re-run the interview
                  </p>
                  <p className="font-sans text-xs text-muted-foreground">
                    Rebuild from their latest interview answers instead of a note.{' '}
                    <a
                      href={`/mission-control/onboard/${workspaceId}?step=interview`}
                      className="underline underline-offset-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      Re-run the interview first
                    </a>
                    , then come back here.
                  </p>
                </div>
              </label>
            </fieldset>

            {mode === 'quick' && (
              <div className="space-y-1">
                <label
                  htmlFor="reonboard-note"
                  className="font-sans text-sm font-medium text-foreground"
                >
                  What is changing?{' '}
                  {!noteRequired && <span className="text-muted-foreground">(optional)</span>}
                </label>
                <textarea
                  id="reonboard-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={4}
                  className="w-full rounded-lg border border-input bg-background p-3 font-sans text-sm"
                  placeholder="They are moving from consumer skincare to clinical dermatology. Warmer and less playful; no more emoji; they want to sound like a doctor you trust."
                />
                <p
                  className={`text-right font-sans text-xs ${noteTooLong ? 'text-destructive' : 'text-muted-foreground'}`}
                >
                  {note.trim().length} / {DIRECTION_NOTE_MAX_CHARS}
                </p>
              </div>
            )}

            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button disabled={!canContinue} onClick={() => setStep('confirm')}>
                Review the change
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Ready to change {clientName}&apos;s direction?</DialogTitle>
              <DialogDescription>
                Read this back before you apply it. Nothing is deleted — every version being
                replaced is kept.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <div className="rounded-lg border border-border p-3">
                <p className="font-sans text-sm font-semibold text-foreground">
                  Being replaced
                </p>
                <ul className="mt-1 space-y-1">
                  {chosen.map((part) => (
                    <li key={part} className="font-sans text-sm text-muted-foreground">
                      {PART_COPY[part].label} — replacing {currentState[part]}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-lg border border-border p-3">
                <p className="font-sans text-sm font-semibold text-foreground">Left alone</p>
                <ul className="mt-1 space-y-1">
                  {untouched.length === 0 ? (
                    <li className="font-sans text-sm text-muted-foreground">
                      Nothing — you picked all three.
                    </li>
                  ) : (
                    untouched.map((part) => (
                      <li key={part} className="font-sans text-sm text-muted-foreground">
                        {PART_COPY[part].label} — untouched, still {currentState[part]}
                      </li>
                    ))
                  )}
                  <li className="font-sans text-sm text-muted-foreground">
                    Their daily routine, their feeds, and every piece of content they already have.
                  </li>
                </ul>
              </div>

              <p className="font-sans text-xs text-muted-foreground">
                Work already under way finishes on the old direction — today&apos;s card and any
                drafts in progress are not interrupted. Only work starting after this uses the new
                one.
                {chosen.includes('look') && (
                  <>
                    {' '}
                    The brand kit is re-read from their website in the background, so the new
                    colours and logo appear a few minutes after you apply.
                  </>
                )}
              </p>
            </div>

            <DialogFooter>
              <Button variant="ghost" disabled={applying} onClick={() => setStep('choose')}>
                Back
              </Button>
              <Button disabled={applying} onClick={handleApply}>
                {applying && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {applying ? 'Rebuilding…' : 'Apply the new direction'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * Kick one source read. Mirrors `OnboardingIntake`'s helper of the same name and contract: a
 * refusal and a network drop both answer `false`, because to an operator they are the same fact —
 * this source did not start, start it again.
 */
async function kickIngest(
  kitId: string,
  sourceType: 'website' | 'instagram',
  sourceRef: string,
): Promise<boolean> {
  try {
    const res = await fetch(`/api/brand-kits/${kitId}/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceType, sourceRef }),
    })
    return res.ok
  } catch {
    return false
  }
}
