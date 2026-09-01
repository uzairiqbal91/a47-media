import Link from 'next/link'
import { AlertTriangle } from 'lucide-react'

import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import {
  CHAPTER_BODY_CLASS,
  ChapterHeader,
  FactRow,
} from '@/components/mission-control/journey-chrome'
import { WriterInputsPanel } from '@/components/clients/WriterInputsPanel'
import { chapterHref } from '@/lib/clients/onboarding-step-param'
import type { ReceiptSummaryItem } from '@/components/mission-control/OnboardingReceipt'

/**
 * ENG-477 screen 6 — everything we know, read-only.
 *
 * Andre: *"the verdict page, which will show cases of the house lens, the editorial guideline, and
 * the writing constraints. From there... they cannot edit anything. It's read-only."*
 *
 * ─── Read-only is the design, and the way back is a link ───
 *
 * The old page let the same documents be edited from two places, which is what made it confusing —
 * an operator could change a lens here and in the Brand Book and have no idea which they had
 * touched. So each section states what it says and offers "change this", pointing at the ONE screen
 * that owns it. Read-only stays true, and every fix has a single home.
 *
 * ─── No decision on this screen ───
 *
 * Go-live used to happen here. It has moved to the last screen, where it is the same click that
 * writes the first article — so this screen has nothing to approve, and offers no button that could
 * be mistaken for approval. It exists to be read before the one decision that follows it.
 *
 * ─── It can still refuse to release ───
 *
 * Read-only is not the same as always-finished. Andre, fourth run-through: *"the editorial rule has
 * not been written, and the writing limits have not even been confirmed yet. But yet I could still
 * go over to the next article."* This is the last screen before the client goes live, so it names
 * what is missing and holds the way forward until it is not.
 *
 * ─── "What the writer reads" lives here ───
 *
 * Andre, sixth run-through: *"for the receipt page which is what the writer reads, it should be on
 * the verdict screen."* It used to sit at the bottom of the guideline screen, which is where those
 * rules are still being WRITTEN — a summary of what the writer will read is a report on unfinished
 * work there. Here it is the same claim this whole screen makes, from the writer's side rather than
 * the operator's, on the last screen before the client goes live.
 *
 * ─── The voice guide opens; the others do not ───
 *
 * Andre: *"the voice guide should at least show the first part, which is the summary card in this
 * section here, and the rest could be collapsed."* So the voice guide's section starts open on its
 * FIRST section — the summary of how they sound, which is the thing worth reading aloud — with the
 * remaining sections behind a second disclosure inside it. The rules and the limits stay collapsed:
 * their one-line summaries are enough to tell whether they need opening.
 */

export interface OnboardingVerdictProps {
  workspaceId: string
  workspaceName: string
  /** The plain-English summary the receipt already composes. */
  summary: ReceiptSummaryItem[]
  /** Their voice guide, rendered. Null only if something upstream failed. */
  voiceGuideMarkdown: string | null
  /** The editorial guideline, rendered as prose. */
  guidelineMarkdown: string | null
  /** The confirmed writing limits, already turned into sentences. */
  constraintLines: string[]
  /**
   * Why the flow will not move on from here, from `deriveChapters`. Null when it will.
   *
   * Passed in rather than re-derived from the props below. Two places deciding whether a client may
   * go live is how they end up disagreeing — and the disagreement would show as a screen that says
   * everything is fine beside a Next that does nothing.
   */
  blockedReason: string | null
}

export function OnboardingVerdict({
  workspaceId,
  workspaceName,
  summary,
  voiceGuideMarkdown,
  guidelineMarkdown,
  constraintLines,
  blockedReason,
}: OnboardingVerdictProps) {
  const voice = splitFirstSection(voiceGuideMarkdown)

  return (
    <div className={CHAPTER_BODY_CLASS}>
      <ChapterHeader
        kicker="The verdict"
        title={`Here is what we know about ${workspaceName}.`}
        lede="Everything the writer will read. Nothing on this page can be edited — each part links back to where it is changed."
      />

      {blockedReason && (
        <div
          className="flex gap-3 border-l-2 border-editorial-rust bg-white px-4 py-3.5"
          role="alert"
          data-testid="verdict-blocked"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-editorial-rust" aria-hidden="true" />
          <div>
            <p className="font-sans text-sm font-semibold text-editorial-ink">
              {workspaceName} is not ready to go live.
            </p>
            <p className="mt-1 max-w-prose font-sans text-sm text-editorial-muted">{blockedReason}</p>
          </div>
        </div>
      )}

      <dl data-testid="verdict-summary" className="border-t border-editorial-rule">
        {summary.map((item) => (
          <FactRow key={item.label} label={item.label}>
            {item.value}
          </FactRow>
        ))}
      </dl>

      <VerdictSection
        title="Their voice guide"
        summary={summarise(voiceGuideMarkdown, 'Not built yet.')}
        changeHref={chapterHref('voice')}
        changeLabel="Change their voice guide"
        defaultOpen
      >
        {voice ? (
          <div className="max-w-prose" data-testid="verdict-voice-summary">
            <GuideRenderer markdown={voice.first} />
            {voice.rest && (
              <details className="mt-5 border-t border-editorial-rule pt-4">
                <summary className="cursor-pointer font-sans text-sm text-editorial-rust hover:text-editorial-rust-hover">
                  Read the rest of their voice guide
                </summary>
                <div className="mt-5">
                  <GuideRenderer markdown={voice.rest} />
                </div>
              </details>
            )}
          </div>
        ) : (
          <Missing what="voice guide" />
        )}
      </VerdictSection>

      <VerdictSection
        title="Their editorial rules"
        summary={summarise(guidelineMarkdown, 'Not written yet.')}
        changeHref={chapterHref('guideline')}
        changeLabel="Change their rules"
      >
        {guidelineMarkdown ? (
          <div className="max-w-prose">
            <GuideRenderer markdown={guidelineMarkdown} />
          </div>
        ) : (
          <Missing what="editorial guideline" />
        )}
      </VerdictSection>

      <VerdictSection
        title="Their writing limits"
        summary={
          constraintLines.length > 0 ? constraintLines.join(' · ') : 'None confirmed yet.'
        }
        changeHref={chapterHref('guideline')}
        changeLabel="Change their limits"
      >
        {constraintLines.length > 0 ? (
          <ul className="max-w-prose space-y-1.5">
            {constraintLines.map((line) => (
              <li key={line} className="font-sans text-[15px] leading-relaxed text-editorial-ink">
                {line}
              </li>
            ))}
          </ul>
        ) : (
          <Missing what="writing limits" />
        )}
      </VerdictSection>

      {/*
        R20 — the same three documents, as the WRITER will actually receive them.
        Deliberately below the three sections rather than instead of them: those say what each
        document contains, and this says what reaches the model. An operator checking a client
        before go-live wants both, and the second is only meaningful after reading the first.
      */}
      <WriterInputsPanel workspaceId={workspaceId} />
    </div>
  )
}

/**
 * One collapsed section, with a one-line summary of what is inside.
 *
 * ENG-477, from the third run-through: *"On the verdict page, put this whole thing into an
 * accordion... I know it's just one super long page."* Three full documents stacked is not a page
 * anyone reads; it is a page people scroll past, which is the opposite of what a final check is for.
 *
 * The summary line is what makes collapsing safe rather than merely shorter: each heading says what
 * is inside it, so an operator can tell at a glance whether they need to open it. A bare list of
 * three headings would hide the same information behind three more clicks.
 *
 * `<details>` rather than a custom disclosure — keyboard, screen readers and find-in-page all work
 * on it for free, and this is the last screen before a client goes live.
 */
function VerdictSection({
  title,
  summary,
  changeHref,
  changeLabel,
  defaultOpen = false,
  children,
}: {
  title: string
  summary: string
  changeHref: string
  changeLabel: string
  /** Open on arrival. Only the voice guide sets it — see the header. */
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  return (
    <details open={defaultOpen} className="group border-t border-editorial-rule py-4">
      <summary className="cursor-pointer list-none marker:content-none">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-medium leading-tight text-editorial-ink">
              {title}
            </h2>
            <p className="mt-1 max-w-prose font-sans text-sm leading-relaxed text-editorial-muted">
              {summary}
            </p>
          </div>
          <span className="shrink-0 font-sans text-sm text-editorial-rust">
            <span className="group-open:hidden">Read it</span>
            <span className="hidden group-open:inline">Hide it</span>
          </span>
        </div>
      </summary>

      <div className="mt-5">
        {children}
        {/* The way back. Named after what it changes rather than "edit", so it is obvious which
            screen it opens and what will be different when you get there. */}
        <p className="mt-5">
          <Link
            href={changeHref}
            className="font-sans text-sm text-editorial-rust hover:text-editorial-rust-hover"
          >
            {changeLabel}
          </Link>
        </p>
      </div>
    </details>
  )
}

/**
 * A document split at its second top-level heading: the first section, and everything after it.
 *
 * The lens documents are written as `# Section` blocks, and the first is the one that reads as a
 * summary of how the client sounds. Splitting on the SECOND heading rather than taking N lines
 * keeps the split on a real boundary — a line count would cut a section in half on any client whose
 * first section runs long.
 *
 * A document with only one section returns no rest, and the inner disclosure is not rendered at all
 * rather than opening onto nothing.
 */
function splitFirstSection(markdown: string | null): { first: string; rest: string | null } | null {
  if (!markdown) return null
  const trimmed = markdown.trim()
  if (!trimmed) return null

  const lines = trimmed.split('\n')
  // Skip index 0: the document's own first heading is not a boundary within it.
  const secondHeading = lines.findIndex(
    (line, index) => index > 0 && /^#\s/.test(line.trim()),
  )
  if (secondHeading < 0) return { first: trimmed, rest: null }

  const first = lines.slice(0, secondHeading).join('\n').trim()
  const rest = lines.slice(secondHeading).join('\n').trim()
  // A leading heading with nothing under it is not a summary — fall back to the whole document
  // rather than opening on a bare title.
  if (!first) return { first: trimmed, rest: null }
  return { first, rest: rest || null }
}

/** A one-line description of a document, for the collapsed heading. */
function summarise(markdown: string | null, fallback: string): string {
  if (!markdown) return fallback
  const firstProse = markdown
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('#') && !line.startsWith('|') && !line.startsWith('>'))
  if (!firstProse) return fallback
  return firstProse.length > 140 ? `${firstProse.slice(0, 137)}…` : firstProse
}

/**
 * A document that should exist and does not.
 *
 * Said plainly rather than rendered as an empty section: a blank space here reads as "there is
 * nothing to say about this", when the truth is that something upstream did not finish.
 */
function Missing({ what }: { what: string }) {
  return (
    <p className="max-w-prose font-sans text-sm text-editorial-muted">
      There is no {what} yet. Go back and finish that step — the writer needs it.
    </p>
  )
}
