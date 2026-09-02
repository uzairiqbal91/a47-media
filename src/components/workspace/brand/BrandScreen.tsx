import Link from 'next/link'

import { ChapterHeader } from '@/components/mission-control/journey-chrome'
import { WriterConstraintsCard } from '@/components/clients/WriterConstraintsCard'
import { RulesReviewNotice } from '@/components/clients/RulesReviewNotice'
import { WorkspaceBrandGuideline } from '@/components/workspace/WorkspaceBrandGuideline'
import { BrandSources } from '@/components/workspace/BrandSources'
import { VideoConfigSection } from '@/components/workspace/brand/VideoConfigSection'
import { WatermarkSection } from '@/components/workspace/brand/WatermarkSection'
import { WorkspaceClonedVoices } from '@/components/workspace/brand/WorkspaceClonedVoices'
import { VoiceScreen } from '@/components/workspace/brand/VoiceScreen'
import { UsedByChips } from '@/components/workspace/brand/BrandSetupOverview'
import { brandSetupHref, type BrandScreen as BrandScreenId } from '@/lib/clients/brand-screen-param'
import { BRAND_SECTION_META, SOUND_NOT_READ_BY_WRITER } from '@/lib/clients/brand-setup-copy'
import type { BrandBookData } from '@/lib/clients/brand-book'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * ENG-481 — one focused Brand Setup screen: Voice, Rules, Look or Sound.
 *
 * ─── What replaced the Brand Book ───
 *
 * The Book mounted every editor on one page under four chapter headings. Editing the voice meant
 * scrolling past the rulebook, the writing limits, the learned rules and the writer's inputs.
 * Now the overview (`BrandSetupOverview`) says what is set, and this renders ONE section with
 * only its own editors. Which one is in the URL (`brand-screen-param.ts`).
 *
 * ─── The editors are the same components onboarding mounts ───
 *
 * R22 still holds: `MasterLensCards`, `LensReviewCard`, `WorkspaceBrandGuideline`,
 * `WriterConstraintsCard` and `RulesReviewNotice` are the onboarding screens' editors, not
 * re-implementations. Two editors for one document is two ways for it to be saved differently.
 *
 * ─── What left this page ───
 *
 * Lens version history, learned rules and the "what the writer is reading" panel are staff
 * tools, not facts about the brand. They live on Agent Config now. The Brand Sources scraper
 * controls stay on Look but sit behind "Add a source".
 */

export interface BrandScreenProps {
  screen: BrandScreenId
  data: BrandBookData
  /** Staff see editors; a non-staff owner sees the same document, read-only. */
  canEdit: boolean
  currentUserDisplayName: string
}

export function BrandScreen({ screen, data, canEdit, currentUserDisplayName }: BrandScreenProps) {
  const meta = BRAND_SECTION_META[screen]
  return (
    <div className="flex-1 space-y-6 p-6" data-testid={`brand-screen-${screen}`}>
      <nav aria-label="Breadcrumb" className="font-sans text-xs text-muted-foreground">
        <Link href={brandSetupHref(data.workspaceId)} className="text-primary hover:text-primary/80">
          Brand Setup
        </Link>
        <span aria-hidden="true"> · </span>
        <span>{meta.title}</span>
      </nav>

      <ChapterHeader
        title={meta.title}
        lede={meta.lede}
        actions={<UsedByChips section={screen} />}
      />

      {screen === 'voice' && (
        <VoiceScreen
          workspaceId={data.workspaceId}
          live={data.live}
          canEdit={canEdit}
          masterLens={data.masterLens}
        />
      )}
      {screen === 'rules' && (
        <RulesScreen data={data} canEdit={canEdit} currentUserDisplayName={currentUserDisplayName} />
      )}
      {screen === 'look' && <LookScreen data={data} />}
      {screen === 'sound' && <SoundScreen data={data} />}
    </div>
  )
}

function RulesScreen({
  data,
  canEdit,
  currentUserDisplayName,
}: {
  data: BrandBookData
  canEdit: boolean
  currentUserDisplayName: string
}) {
  return (
    <div className="space-y-6">
      <RulesReviewNotice state={data.rulesReview} />

      {/* `WorkspaceBrandGuideline` mounts its own Refresh control (staff only), in the empty state
          and above the editor. The Book mounted a second copy above it, so the same control
          rendered twice on one page. */}
      <WorkspaceBrandGuideline
        workspaceId={data.workspaceId}
        currentGuidelineVersion={data.guidelineVersion as EditorialGuidelineVersion | null}
        canApprove={canEdit}
        currentUserDisplayName={currentUserDisplayName}
        onboardingStatus={data.live ? 'onboarded' : 'onboarding'}
      />

      {/* The anchor is kept for a future deep link — `?screen=rules#writer-constraints`. Nothing
          links to it today. */}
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
    </div>
  )
}

function LookScreen({ data }: { data: BrandBookData }) {
  return (
    <div className="space-y-6">
      <LookFacts data={data} />
      <WatermarkSection workspaceId={data.workspaceId} />
      <BrandSources workspaceId={data.workspaceId} />
    </div>
  )
}

function SoundScreen({ data }: { data: BrandBookData }) {
  return (
    <div className="space-y-6">
      {/* KTD10 — stated, not implied. Saying so here is cheaper than an operator discovering it
          from a piece that ignored these settings. */}
      <p className="font-sans text-xs text-muted-foreground">{SOUND_NOT_READ_BY_WRITER}</p>
      <VideoConfigSection workspaceId={data.workspaceId} />
      <WorkspaceClonedVoices workspaceId={data.workspaceId} />
    </div>
  )
}

/** What the website and Instagram reads found. Read-only; the editors sit in Brand Sources. */
function LookFacts({ data }: { data: BrandBookData }) {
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
      <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center font-sans text-sm text-muted-foreground">
        Nothing read yet. Add their website or Instagram under Brand Sources below and we will read it.
      </p>
    )
  }

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4">
      {visual?.palette && visual.palette.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {visual.palette.map((hex) => (
            <div key={hex} className="flex items-center gap-1.5">
              <span className="h-6 w-6 rounded border border-border" style={{ backgroundColor: hex }} />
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
