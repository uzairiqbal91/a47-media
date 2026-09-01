'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { BookOpen, Eye, Mic, Music4, Printer, ShieldCheck } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import { MasterLensCards } from '@/components/clients/MasterLensCards'
import { LensReviewCard } from '@/components/clients/LensReviewCard'
import { LensVersionHistoryList } from '@/components/clients/LensVersionHistoryList'
import { WriterConstraintsCard } from '@/components/clients/WriterConstraintsCard'
import { WriterInputsPanel } from '@/components/clients/WriterInputsPanel'
import { RulesReviewNotice } from '@/components/clients/RulesReviewNotice'
import { GuidelineRefreshControl } from '@/components/clients/GuidelineRefreshControl'
import { LearningRulesSection } from '@/components/workspace/LearningRulesPanel'
import { WorkspaceBrandGuideline } from '@/components/workspace/WorkspaceBrandGuideline'
import { BrandSources } from '@/components/workspace/BrandSources'
import { VideoConfigSection } from '@/components/workspace/brand/VideoConfigSection'
import { WatermarkSection } from '@/components/workspace/brand/WatermarkSection'
import { WorkspaceClonedVoices } from '@/components/workspace/brand/WorkspaceClonedVoices'
import { OnboardingBasicsStep } from '@/components/mission-control/OnboardingBasicsStep'
import { CONTENT_LANGUAGE_NAMES } from '@/lib/i18n/content-languages'
import type { BrandBookData } from '@/lib/clients/brand-book'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * ENG-421 U8 (R21–R27) — the Brand Book.
 *
 * ─── What it replaced ───
 *
 * A Brand tab that read as a settings page: voice, guideline, learned rules, visual identity,
 * video, watermark, voices, sources, one after another, separated by rules. Nothing said which of
 * them steered a story and which steered a picture, and the two surfaces called "Brand Setup" —
 * this one and the staff onboarding page — had no lifecycle boundary between them.
 *
 * ─── Four chapters, and the boundary is what they steer ───
 *
 *   Voice           how they write, and the client's sign-off on it
 *   Rules           what the writer must and must not do, and the limits it works inside
 *   Look            colours, typefaces, logo, and the sources they came from
 *   Sound & Video   narration and moving pictures — DISPLAY-ONLY for the agent (KTD10)
 *
 * The chapters are also what makes the PDF natural (KD8): a document with chapters exports as a
 * document. A flat settings page exports as a screenshot.
 *
 * ─── Editing here is the only place editing happens ───
 *
 * R22: no post-live adjustment ever requires the onboarding page. The editors mounted below are
 * the SAME components onboarding uses — not re-implementations — because two editors for one
 * document is two ways for it to be saved differently.
 */

export interface BrandBookProps {
  data: BrandBookData
  /** Staff see editors; a non-staff owner sees the same document, read-only. */
  canEdit: boolean
  currentUserDisplayName: string
}

export function BrandBook({ data, canEdit, currentUserDisplayName }: BrandBookProps) {
  const router = useRouter()
  /**
   * ENG-477 — the review is offered after an edit, here as in onboarding.
   *
   * Both surfaces mount the same card and must behave the same way; a live client whose Brand Book
   * showed a permanent review invitation while onboarding did not would just be the old bug with a
   * smaller audience.
   */
  const [editedThisSession, setEditedThisSession] = useState(false)

  return (
    <div className="flex-1 space-y-10 p-6">
      <IdentityHeader data={data} canEdit={canEdit} />

      <Chapter
        id="voice"
        title="Voice"
        Icon={Mic}
        lede="How this client writes. Everything the writer produces is written in it."
      >
        {data.masterLens ? (
          <>
            {canEdit ? (
              <MasterLensCards
                workspaceId={data.workspaceId}
                lensId={data.masterLens.lensId}
                initialMd={data.masterLens.markdown}
                initialVersion={data.masterLens.versionNumber}
                isDefinitive={data.masterLens.isDefinitive}
                onSaved={() => {
                  setEditedThisSession(true)
                  router.refresh()
                }}
              />
            ) : (
              <div className="rounded-lg border border-border bg-card p-4">
                <GuideRenderer markdown={data.masterLens.markdown} />
              </div>
            )}

            {/*
              R24: a lens save on a live workspace goes live ON SAVE — the workflow promotes the
              saved version, rebuilds the rules from it, and runs the review. There is no separate
              promote step to forget.
            */}
            <p className="font-sans text-xs text-muted-foreground">
              {data.live
                ? 'Saving a section here reaches the writer straight away, and rebuilds the rules underneath it.'
                : 'Saving a section here rebuilds the rules underneath it. Nothing reaches the writer until this client goes live.'}
            </p>

            {/*
              ENG-477 — the client sign-off card is removed here too, on Andre's instruction:
              "not needed at all. It's not recorded. It doesn't change anything."

              R23 argued it belonged HERE rather than in onboarding, because a client blessing the
              voice is a different fact from staff checking the AI's work, and rarely happens on
              the day onboarding finishes. That distinction is real — but nothing downstream ever
              read the answer, so recording it changed nothing and asking cost an operator a
              decision on a call. Removed from both surfaces rather than moved again.
            */}

            <LensReviewCard
              workspaceId={data.workspaceId}
              revealed={editedThisSession}
              onApplied={() => router.refresh()}
            />

            {/*
              Version history, kept rather than retired with the wizard that used to host it.
              A brand document whose voice can be edited needs a record of what it said before —
              and this is the only surface that offers the per-version download.
            */}
            <LensVersionHistoryList workspaceId={data.workspaceId} lensType="master" />
          </>
        ) : (
          <EmptyChapter>
            There is no voice guide yet. It is built from the interview during onboarding.
          </EmptyChapter>
        )}
      </Chapter>

      {/*
        `id="writer-constraints"` is load-bearing: the roster's nudges deep-link to it, and moving
        the card without the anchor would leave three live links pointing at nothing.
      */}
      <Chapter
        id="rules"
        title="Rules"
        Icon={BookOpen}
        lede="What the writer must and must not do, and the limits it works inside."
      >
        <RulesReviewNotice state={data.rulesReview} />

        <GuidelineRefreshControl
          workspaceId={data.workspaceId}
          onCompleted={() => router.refresh()}
        />

        <WorkspaceBrandGuideline
          workspaceId={data.workspaceId}
          currentGuidelineVersion={data.guidelineVersion as EditorialGuidelineVersion | null}
          canApprove={canEdit}
          currentUserDisplayName={currentUserDisplayName}
          onboardingStatus={data.live ? 'onboarded' : 'onboarding'}
        />

        <div id="writer-constraints" className="scroll-mt-24">
          <WriterConstraintsCard
            workspaceId={data.workspaceId}
            lensId={data.masterLens?.lensId ?? null}
            currentVersionId={data.masterLens?.versionId ?? null}
            currentVersionNumber={data.masterLens?.versionNumber ?? null}
            state={data.writerConstraints as never}
            applied={data.appliedConstraints}
          />
        </div>

        <LearningRulesSection workspaceId={data.workspaceId} />

        {/* R20 — "what the writer reads" lives here after onboarding, carrying U3's rebuilding
            state so the panel never claims an edit is live mid-rebuild. */}
        <WriterInputsPanel workspaceId={data.workspaceId} />
      </Chapter>

      <Chapter
        id="look"
        title="Look"
        Icon={Eye}
        lede="Their colours, typefaces and logo — and where we read them from."
      >
        <LookChapter data={data} />
        <BrandSources workspaceId={data.workspaceId} />
      </Chapter>

      <Chapter
        id="sound-and-video"
        title="Sound & Video"
        Icon={Music4}
        lede="Narration and moving pictures."
      >
        {/* KTD10 — stated, not implied. The chat assistant can describe these settings but does
            not read them when it writes; saying so here is cheaper than an operator discovering it
            from a piece that ignored them. */}
        <p className="font-sans text-xs text-muted-foreground">
          These shape video and narration only. The writer does not read them, and the chat
          assistant can tell you what they say but does not use them to write.
        </p>
        <VideoConfigSection workspaceId={data.workspaceId} />
        <WatermarkSection workspaceId={data.workspaceId} />
        <WorkspaceClonedVoices workspaceId={data.workspaceId} />
      </Chapter>
    </div>
  )
}

function IdentityHeader({ data, canEdit }: { data: BrandBookData; canEdit: boolean }) {
  const languages = (data.contentLanguages ?? []).map(
    (code) => CONTENT_LANGUAGE_NAMES[code] ?? code,
  )

  return (
    <header className="space-y-4 border-b border-border pb-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          {/* AE7 — the logo the website read persisted. `alt` is empty on purpose: the client's
              name is right beside it, and a screen reader announcing it twice is noise. */}
          {data.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.logoUrl}
              alt=""
              data-testid="brand-book-logo"
              className="h-12 w-12 rounded border border-border object-contain"
            />
          )}
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-semibold text-foreground">
              {data.workspaceName}
            </h1>
            <div className="flex flex-wrap items-center gap-2 font-sans text-xs text-muted-foreground">
              {languages.length > 0 ? (
                <span>{languages.join(' · ')}</span>
              ) : (
                <span>No languages set</span>
              )}
              {data.regulated && (
                <span className="inline-flex items-center gap-1 rounded-sm border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-900">
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  Regulated · {data.regulatorName ?? data.jurisdiction}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* KD8 / R25 — a real Download-PDF button. It opens the print route, which is a designed
            document rather than a screenshot of this page. */}
        <Button asChild variant="outline" className="gap-2 print:hidden">
          <a href={`/w/${data.workspaceId}/brand/print?print=1`} target="_blank" rel="noreferrer">
            <Printer className="h-4 w-4" aria-hidden="true" />
            Download PDF
          </a>
        </Button>
      </div>

      {data.regulated && data.approverCount === 0 && (
        // The same gap R28 blocks at intake, restated wherever it can still be true. A regulated
        // client with no approver cannot publish anything, and the only symptom is a per-piece
        // error that reads like a one-off.
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 font-sans text-sm text-amber-900"
        >
          Nobody is appointed to approve this client&apos;s work, so nothing written for them can be
          published. Appoint a compliance approver.
        </p>
      )}

      {/* R21 — the intake's Basics fields live here after go-live, editable, so a language or
          website change never requires the onboarding page again (KD9). */}
      {canEdit && data.live && (
        <details className="rounded-lg border border-border bg-card p-4">
          <summary className="cursor-pointer font-sans text-sm font-medium text-foreground">
            Languages, website and regulated status
          </summary>
          <div className="pt-4">
            <OnboardingBasicsStep
              workspaceId={data.workspaceId}
              initialContentLanguage={data.contentLanguage}
              initialContentLanguages={data.contentLanguages}
              initialWebsiteUrl={data.websiteUrl}
              initialRegulated={data.regulated}
              initialJurisdiction={data.jurisdiction}
              initialRegulator={data.regulatorName}
            />
          </div>
        </details>
      )}
    </header>
  )
}

function LookChapter({ data }: { data: BrandBookData }) {
  const visual = data.visualIdentity
  const hasAnything =
    Boolean(data.logoUrl) ||
    Boolean(
      visual &&
        (visual.palette?.length ||
          visual.typography ||
          visual.mood ||
          visual.composition ||
          visual.photography_style ||
          visual.subjects?.length ||
          visual.website_signal?.fonts?.length),
    )

  if (!hasAnything) {
    return (
      <EmptyChapter>
        Nothing read yet. Add their website or Instagram in Brand Sources below and we will read it.
      </EmptyChapter>
    )
  }

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4">
      {visual?.palette && visual.palette.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {visual.palette.map((hex) => (
            <div key={hex} className="flex items-center gap-1.5">
              <span
                className="h-6 w-6 rounded border border-border"
                style={{ backgroundColor: hex }}
              />
              <span className="font-mono text-xs text-muted-foreground">{hex}</span>
            </div>
          ))}
        </div>
      )}
      <dl className="grid gap-4 sm:grid-cols-2">
        <Fact label="Typefaces" value={visual?.website_signal?.fonts?.join(', ') ?? ''} />
        <Fact label="Type character" value={visual?.typography ?? ''} />
        <Fact label="Mood" value={visual?.mood ?? ''} />
        <Fact label="Composition" value={visual?.composition ?? ''} />
        <Fact label="Photography" value={visual?.photography_style ?? ''} />
        <Fact label="Recurring subjects" value={(visual?.subjects ?? []).join(', ')} />
      </dl>
    </div>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  if (!value.trim()) return null
  return (
    <div className="space-y-0.5">
      <dt className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className="font-sans text-sm text-foreground">{value}</dd>
    </div>
  )
}

function Chapter({
  id,
  title,
  Icon,
  lede,
  children,
}: {
  id: string
  title: string
  Icon: typeof Mic
  lede: string
  children: React.ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-24 space-y-4">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-foreground">
          <Icon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          {title}
        </h2>
        <p className="font-sans text-sm text-muted-foreground">{lede}</p>
      </div>
      {children}
    </section>
  )
}

/**
 * A chapter with nothing in it yet.
 *
 * Always a SENTENCE, never a blank section: a chapter that renders nothing looks like a chapter
 * that failed to load, and the reader cannot tell which. The same rule governs the print export.
 */
function EmptyChapter({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center font-sans text-sm text-muted-foreground">
      {children}
    </p>
  )
}
