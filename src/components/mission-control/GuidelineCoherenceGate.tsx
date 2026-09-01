'use client'

import { useCallback, useState } from 'react'
import { AlertTriangle, Loader2, ShieldCheck } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Eyebrow } from '@/components/mission-control/journey-chrome'
import type {
  CoherenceVerdict,
  GuidelineContradiction,
} from '@/lib/clients/guideline-lens-coherence'

/**
 * ENG-477 — the editorial guideline is checked against the voice guide, and a conflict blocks.
 *
 * Andre: *"Before they can save it, whatever is being inputted over here in the editorial guideline
 * would be checked against the master house lens itself for any form of contradiction... the point
 * is that the editorial guidelines and house lenses need to be coherent with each other."* He chose
 * blocking over a warning.
 *
 * ─── Why blocking is the right call here specifically ───
 *
 * Both documents reach the writer, and the writer cannot arbitrate between them. A conflict does
 * not produce an error — it produces articles that are subtly wrong in a way nobody can point at,
 * because the rule that lost is invisible. Save time is the only cheap moment to catch it.
 *
 * ─── It names the conflict and refuses to resolve it ───
 *
 * Each finding shows what each document says and why they cannot both hold. It proposes no wording,
 * because which of the client's own rules survives is the operator's decision — a model that
 * resolves the conflict by rewriting one side has made that choice for them.
 *
 * ─── "Could not check" is not "clean", and neither is it a block ───
 *
 * A provider outage that made the guideline unsaveable would strand every onboarding behind a
 * service the operator cannot influence. So an unavailable check lets the save through and SAYS it
 * did not run, rather than either blocking or quietly claiming a pass.
 *
 * ─── The block can be overridden, because the judge is fallible ───
 *
 * Observed on the end-to-end run (2026-09-02), on a real client: the check refused a save and the
 * finding it gave read, in full, *"This is NOT a contradiction - both documents say the same thing
 * with identical wording."* The model had put a non-finding in the findings array. The operator was
 * blocked, told to "change either document so they agree", and given nothing to change.
 *
 * The prompt now forbids that explicitly. It will still happen sometimes, because the judge is a
 * model — and a blocking gate with a fallible judge and no way past it is a dead end, which is the
 * one failure this whole flow has been rebuilt to remove.
 *
 * So the override exists, and its shape carries the intent Andre chose ("blocking over a warning"):
 * fixing the conflict is the primary action and stays first, the override is secondary, and it
 * names what the operator is asserting rather than offering a bare "continue". It is not a dismiss
 * — it saves, which is what the primary button would have done.
 */

export interface GuidelineCoherenceGateProps {
  workspaceId: string
  /** The guideline as it currently stands on screen — unsaved text, not the stored version. */
  guidelineText: string
  /** Runs only once the check has cleared, or has honestly failed to run. */
  onCleared: () => void | Promise<void>
  /** Disabled while the surrounding editor is busy. */
  disabled?: boolean
}

export function GuidelineCoherenceGate({
  workspaceId,
  guidelineText,
  onCleared,
  disabled = false,
}: GuidelineCoherenceGateProps) {
  const [checking, setChecking] = useState(false)
  const [verdict, setVerdict] = useState<CoherenceVerdict | null>(null)

  const check = useCallback(async () => {
    setChecking(true)
    setVerdict(null)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/guideline-coherence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guideline_text: guidelineText }),
      })
      const body = (await res.json().catch(() => null)) as CoherenceVerdict | null
      const result: CoherenceVerdict = body ?? { status: 'unavailable' }
      setVerdict(result)

      // `unavailable` proceeds. See the docblock: this blocks on a VERDICT, never on its own
      // inability to reach one.
      if (result.status !== 'contradicts') await onCleared()
    } catch {
      setVerdict({ status: 'unavailable' })
      await onCleared()
    } finally {
      setChecking(false)
    }
  }, [workspaceId, guidelineText, onCleared])

  return (
    <section className="space-y-4 border-t border-editorial-rule pt-6">
      <div className="space-y-1.5">
        <Eyebrow>Before this is saved</Eyebrow>
        <p className="max-w-prose font-sans text-sm leading-relaxed text-editorial-muted">
          These rules are checked against their voice guide. The writer reads both and cannot choose
          between them, so anywhere they disagree it gets something wrong.
        </p>
      </div>

      <Button
        onClick={() => void check()}
        disabled={checking || disabled || !guidelineText.trim()}
        className="gap-2"
      >
        {checking ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        )}
        {checking ? 'Checking against their voice guide…' : 'Check and save these rules'}
      </Button>

      {verdict?.status === 'clean' && (
        <p className="font-sans text-sm text-emerald-700" data-testid="coherence-clean">
          These rules agree with their voice guide. Saved.
        </p>
      )}

      {verdict?.status === 'unavailable' && (
        <p className="font-sans text-sm text-editorial-muted" data-testid="coherence-unavailable">
          We could not run the check just now, so these rules were saved unchecked. Worth a second
          look before this client goes live.
        </p>
      )}

      {verdict?.status === 'contradicts' && (
        <div className="space-y-4" data-testid="coherence-contradicts">
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
              aria-hidden="true"
            />
            <p className="max-w-prose font-sans text-sm leading-relaxed text-editorial-ink">
              {/* Singular and plural each read correctly. It used to say "One rule here contradict". */}
              Not saved.{' '}
              {verdict.contradictions.length === 1
                ? 'One rule here contradicts their voice guide.'
                : `${verdict.contradictions.length} rules here contradict their voice guide.`}{' '}
              Change either document so they agree, then check again.
            </p>
          </div>

          <ul className="space-y-5">
            {verdict.contradictions.map((c, i) => (
              <Contradiction key={`${c.voiceGuideSays}-${i}`} contradiction={c} />
            ))}
          </ul>

          {/*
            The way past a check that is wrong. Secondary by design — see the header: fixing the
            conflict is the primary action, and this names what the operator is asserting.
          */}
          <div className="border-t border-editorial-rule pt-4">
            <button
              type="button"
              onClick={() => void onCleared()}
              disabled={disabled}
              className="font-sans text-sm font-semibold text-editorial-rust underline underline-offset-4 hover:text-editorial-rust-hover disabled:cursor-not-allowed disabled:text-editorial-muted"
              data-testid="coherence-override"
            >
              These do not conflict — save anyway
            </button>
            <p className="mt-1.5 max-w-prose font-sans text-sm text-editorial-muted">
              Use this when the check is wrong. The rules save exactly as they are.
            </p>
          </div>
        </div>
      )}
    </section>
  )
}

/**
 * One conflict, with both sides shown.
 *
 * Both quotes are given equal weight on purpose: the fix may belong in either document, and
 * presenting the voice guide as the authority would push every resolution one way.
 */
function Contradiction({ contradiction }: { contradiction: GuidelineContradiction }) {
  return (
    <li className="border-l-2 border-amber-700 pl-4">
      <p className="mb-2 max-w-prose font-sans text-sm text-editorial-ink">{contradiction.why}</p>
      <dl className="space-y-1.5">
        <div className="grid gap-1 sm:grid-cols-[9rem_1fr] sm:gap-4">
          <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-editorial-muted">
            Voice guide
          </dt>
          <dd className="font-sans text-[13px] leading-relaxed text-editorial-ink">
            {contradiction.voiceGuideSays}
          </dd>
        </div>
        <div className="grid gap-1 sm:grid-cols-[9rem_1fr] sm:gap-4">
          <dt className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-editorial-muted">
            These rules
          </dt>
          <dd className="font-sans text-[13px] leading-relaxed text-editorial-ink">
            {contradiction.guidelineSays}
          </dd>
        </div>
      </dl>
    </li>
  )
}
