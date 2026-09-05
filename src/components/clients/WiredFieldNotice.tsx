'use client'

import { ArrowRight, CircleSlash, Eye, type LucideIcon } from 'lucide-react'
import { isConfirmedMarker } from '@/lib/brand/guideline-source-minimum'
import { WIRED_FIELD_EVIDENCE } from '@/lib/clients/editorial-guideline-schema'
import { cn } from '@/lib/utils'
import type { StatusMarker } from '@/lib/clients/editorial-guideline-types'

/**
 * Tells a reviewer what confirming THIS field actually does (ENG-466).
 *
 * ─── The gap this closes ───
 *
 * `WIRED_FIELD_EVIDENCE` has recorded which fields are read downstream since ENG-404, and until
 * now **nothing outside its own test file read it.** So a reviewer opening the editor saw twenty
 * fields that all looked identical, with no way to tell the ones that change what the product does
 * from the ones that are notes.
 *
 * That is not hypothetical. ENG-339 shipped a field whose confirmation reorders which sources get
 * cited, and measured on production 2026-08-31: **12 of 13 populated lists still say `INFERRED`,
 * because nobody was ever given a reason to confirm one.** A field nobody reads gets no
 * confirmations, and a field with no confirmations is indistinguishable, from inside the code, from
 * one the client declined to answer.
 *
 * ─── Why "wired" and "in effect" are rendered as different states ───
 *
 * Two of the four `via` kinds are gated on the field's own marker: `research_ranking` and
 * `confirmed_facts` read a confirmed value and skip an inferred one. For those, a populated field
 * is doing **nothing at all** until a person confirms it — which is exactly the state the reviewer
 * cannot otherwise see, and exactly the one worth interrupting them about.
 *
 * `isConfirmedMarker` is imported rather than re-derived, so this notice and the code that performs
 * the read can never disagree about what counts as confirmed. A UI that said "in effect" while the
 * ranker skipped the value would be worse than saying nothing.
 *
 * ─── What this must never become ───
 *
 * It says what a field DOES, never whether its content is right. The seeder pre-fills these lists,
 * and every inferred tier-1 list on production carries a template line naming Reuters, AP, AFP and
 * Bloomberg as "always tier-1" — so a notice that nudged toward confirming would help an AM
 * rubber-stamp the global masthead tier list ENG-335 R8/KD3 bans. The copy therefore describes the
 * consequence and stops. Reviewing the value is the human's job.
 *
 * DESIGN.md §16: icon + text carry the meaning, never colour alone.
 */
export interface WiredFieldNoticeProps {
  fieldKey: string
  marker: StatusMarker
  className?: string
}

/** The `via` kinds whose read is gated on the field's own marker. */
const MARKER_GATED = new Set(['research_ranking', 'confirmed_facts'])

interface NoticeSpec {
  icon: LucideIcon
  text: string
}

/**
 * Copy per `via`, in the two states. Exported so the tests assert the rendered words rather than a
 * paraphrase of them — the failure this component exists to prevent is a reviewer being told the
 * wrong thing, which a test against a paraphrase would not catch.
 */
export const WIRED_FIELD_NOTICE_COPY: Readonly<
  Record<string, { inEffect: NoticeSpec; notYet?: NoticeSpec }>
> = {
  generation_view: {
    inEffect: { icon: ArrowRight, text: 'Reaches the writer on every run.' },
  },
  human_review: {
    inEffect: { icon: Eye, text: 'Appears in the guideline document people read. The writer never sees it.' },
  },
  confirmed_facts: {
    inEffect: { icon: ArrowRight, text: 'Reaches the writer as a confirmed fact.' },
    notYet: {
      icon: CircleSlash,
      text: 'Not reaching the writer yet — an unconfirmed fact is skipped. Confirming it switches it on.',
    },
  },
  research_ranking: {
    inEffect: { icon: ArrowRight, text: 'Changes which sources get cited in research.' },
    notYet: {
      icon: CircleSlash,
      text: 'Not changing anything yet — an unconfirmed list is ignored. Confirming it switches it on.',
    },
  },
}

export function WiredFieldNotice({ fieldKey, marker, className }: WiredFieldNoticeProps) {
  const evidence = WIRED_FIELD_EVIDENCE[fieldKey]
  if (!evidence) return null

  const copy = WIRED_FIELD_NOTICE_COPY[evidence.via]
  if (!copy) return null

  const gated = MARKER_GATED.has(evidence.via)
  const inEffect = !gated || isConfirmedMarker(marker)
  const spec = inEffect ? copy.inEffect : (copy.notYet ?? copy.inEffect)
  const Icon = spec.icon

  return (
    <p
      className={cn(
        'mt-1 flex items-start gap-1.5 text-xs',
        inEffect ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-500',
        className,
      )}
      data-testid={`wired-field-notice-${fieldKey}`}
      data-in-effect={inEffect ? 'true' : 'false'}
    >
      <Icon className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{spec.text}</span>
    </p>
  )
}
