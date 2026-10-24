import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { WriterConstraintsCard } from '@/components/clients/WriterConstraintsCard'
import { RulesReviewNotice } from '@/components/clients/RulesReviewNotice'
import { WorkspaceBrandGuideline } from '@/components/workspace/WorkspaceBrandGuideline'
import { BrandSources } from '@/components/workspace/BrandSources'
import { VideoStylesSection } from './VideoStylesSection'
import type { StyleSetGeneratorAccess } from './style-sets/GeneratorTiles'
import { WatermarkSection } from '@/components/workspace/brand/WatermarkSection'
import { BrandVoiceSection } from '@/components/workspace/brand/BrandVoiceSection'
import { BrandClaimsSection } from '@/components/workspace/brand/BrandClaimsSection'
import { VoiceScreen } from '@/components/workspace/brand/VoiceScreen'
import { KnowledgeScreen } from '@/components/workspace/brand/KnowledgeScreen'
import { UsedByChips } from '@/components/workspace/brand/BrandSetupOverview'
import { brandSetupHref, type BrandScreen as BrandScreenId } from '@/lib/clients/brand-screen-param'
import { BRAND_SECTION_META } from '@/lib/clients/brand-setup-copy'
import type { BrandBookData } from '@/lib/clients/brand-book'
import type { LensReviewGateState } from '@/lib/clients/lens-review-open-findings'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * ENG-481 — one focused Brand Setup screen: Voice, Rules, Identity or Styles (ENG-1332: Look and
 * Sound were split into the brand's ingredients and the looks its pieces are made in).
 *
 * ─── What replaced the Brand Book ───
 *
 * The Book mounted every editor on one page under four chapter headings. Editing the voice meant
 * scrolling past the rulebook, the writing limits, the learned rules and the writer's inputs.
 * Now the overview (`BrandSetupOverview`) says what is set, and this renders ONE section with
 * only its own editors. Which one is in the URL (`brand-screen-param.ts`).
 *
 * ─── The shape, from round 2 of Andre's review ───
 *
 * A back button you cannot miss; the title, one line of help and the used-by chips on one row;
 * then a rail on the left and a 720px reading column. The first cut let every card stretch to the
 * window's width and the whole screen read as a wall of words. Voice and Rules share this shape
 * (`ScreenFrame`); Look is one centred column because its cards are short.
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
 * tools, not facts about the brand. They live on Agent Config now.
 */

export interface BrandScreenProps {
  screen: BrandScreenId
  data: BrandBookData
  /** Staff see editors; a non-staff owner sees the same document, read-only. */
  canEdit: boolean
  currentUserDisplayName: string
  /** Where the lens review stands; read only for the Voice screen. */
  reviewGate: LensReviewGateState | null
  /**
   * ENG-1525 — the knowledge shelf is wider than `canEdit`: the client's OWNER adds to it too
   * (Andre, 21 Oct), and a review-only guest may not even read it (`shelf-access.ts`).
   */
  canUseKnowledge?: boolean
  /** ENG-1544 — the style set generator on Styles: set for staff while its flag is on. */
  generator?: StyleSetGeneratorAccess | null
}

export function BrandScreen({ screen, data, canEdit, currentUserDisplayName, reviewGate, canUseKnowledge = false, generator = null }: BrandScreenProps) {
  const meta = BRAND_SECTION_META[screen]
  return (
    <div className="flex-1 space-y-5 p-4 lg:p-6" data-testid={`brand-screen-${screen}`}>
      {screen === 'styles' ? (
        // ENG-1544 round 2 (Fish, 23 Oct): on Styles the back action sits on its own row and the
        // title under it, no lede; the two columns say what each kind is.
        <div className="space-y-4">
          <Button asChild variant="outline" className="gap-1.5">
            <Link href={brandSetupHref(data.workspaceId)} data-testid="brand-screen-back">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Brand Setup
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="font-display text-3xl font-semibold text-foreground">{meta.title}</h1>
            <div className="ml-auto">
              <UsedByChips section={screen} />
            </div>
          </div>
        </div>
      ) : (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button asChild variant="outline" className="gap-1.5">
          <Link href={brandSetupHref(data.workspaceId)} data-testid="brand-screen-back">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Brand Setup
          </Link>
        </Button>
        <h1 className="font-display text-2xl font-semibold text-foreground">{meta.title}</h1>
        <p className="font-sans text-sm text-muted-foreground">{meta.lede}</p>
        <div className="ml-auto">
          <UsedByChips section={screen} />
        </div>
      </div>
      )}

      {screen === 'voice' && (
        <VoiceScreen
          workspaceId={data.workspaceId}
          live={data.live}
          canEdit={canEdit}
          masterLens={data.masterLens}
          reviewGate={reviewGate}
        />
      )}
      {screen === 'rules' && (
        <RulesScreen data={data} canEdit={canEdit} currentUserDisplayName={currentUserDisplayName} />
      )}
      {/* ENG-1332 — a client reads their brand as a card; staff keep it current. */}
      {!canEdit && (screen === 'identity' || screen === 'styles') && (
        <p className="mx-auto w-full max-w-[960px] font-sans text-sm text-muted-foreground" data-testid="client-brand-note">
          This is how your content looks and sounds. Your account manager keeps it up to date.
        </p>
      )}
      {screen === 'identity' && <IdentityScreen data={data} canEdit={canEdit} />}
      {screen === 'styles' && <StylesScreen data={data} canEdit={canEdit} generator={generator} />}
      {screen === 'knowledge' && <KnowledgeScreen workspaceId={data.workspaceId} canUse={canUseKnowledge} isStaff={canEdit} />}
    </div>
  )
}

/**
 * The rail-and-column frame Voice and Rules share: a 220px rail on the left (a section list, a
 * status block), a 720px reading column beside it. Nothing stretches to the window.
 */
export function ScreenFrame({ rail, children }: { rail: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-7 lg:grid-cols-[220px_minmax(0,720px)]">
      <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">{rail}</aside>
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  )
}

/** A list of anchors in the rail. */
export function RailList({
  heading,
  items,
}: {
  heading: string
  items: ReadonlyArray<{ href: string; label: string }>
}) {
  return (
    <nav aria-label={heading} className="space-y-1">
      <p className="px-3 pb-1 font-sans text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
        {heading}
      </p>
      {items.map((item) => (
        <a
          key={item.href}
          href={item.href}
          className="block rounded-md px-3 py-1.5 font-sans text-[13px] text-foreground/80 hover:bg-accent hover:text-foreground"
        >
          {item.label}
        </a>
      ))}
    </nav>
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
    <ScreenFrame
      rail={
        <>
          <RailList
            heading="On this screen"
            items={[
              { href: '#rulebook', label: 'Rulebook' },
              { href: '#writer-constraints', label: 'Writing limits' },
              { href: '#brand-claims', label: 'Brand claims (advanced)' },
            ]}
          />
          <RulesReviewNotice state={data.rulesReview} className="text-xs" />
          {data.live && data.masterLens && !data.masterLens.isDefinitive && (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 font-sans text-xs text-amber-900">
              A voice draft is waiting for its review. These rules stay as they are, and limits
              agreed now go live with the draft.
            </p>
          )}
        </>
      }
    >
      {/* `WorkspaceBrandGuideline` mounts its own Refresh control (staff only), in the empty state
          and above the editor. The Book mounted a second copy above it, so the same control
          rendered twice on one page. */}
      <div id="rulebook" className="scroll-mt-24">
        <WorkspaceBrandGuideline
          workspaceId={data.workspaceId}
          currentGuidelineVersion={data.guidelineVersion as EditorialGuidelineVersion | null}
          canApprove={canEdit}
          currentUserDisplayName={currentUserDisplayName}
          onboardingStatus={data.live ? 'onboarded' : 'onboarding'}
        />
      </div>

      {/* ENG-1332 — summary first: open only while the limits still need agreeing. */}
      <details id="writer-constraints" className="group scroll-mt-24 rounded-lg border border-border bg-card" open={data.rulesReview.writingRules.kind === 'unconfirmed'}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <span className="font-display text-lg font-semibold text-foreground">Writing limits</span>
          <span className="font-sans text-xs text-muted-foreground">
            {data.rulesReview.writingRules.kind === 'unconfirmed' ? 'Not agreed yet' : data.rulesReview.writingRules.kind === 'unknown' ? 'Could not check' : 'Agreed'} · <span className="font-semibold text-primary group-open:hidden">Open</span><span className="hidden font-semibold text-primary group-open:inline">Close</span>
          </span>
        </summary>
        <div className="border-t border-border p-2">
        <WriterConstraintsCard
          workspaceId={data.workspaceId}
          lensId={data.masterLens?.lensId ?? null}
          currentVersionId={data.masterLens?.versionId ?? null}
          currentVersionNumber={data.masterLens?.versionNumber ?? null}
          state={data.writerConstraints as never}
          applied={data.appliedConstraints}
          canEdit={canEdit}
        />
        </div>
      </details>

      {/* ENG-980 — the brand's approved claims: the only claims a scheduled post may make about it. */}
      {/* ENG-1332 — no brand has claims yet; folded away until a regulated client needs it. */}
      <details id="brand-claims" className="group scroll-mt-24 rounded-lg border border-border bg-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <span className="flex flex-col">
            <span className="font-sans text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Advanced</span>
            <span className="font-display text-lg font-semibold text-foreground">What we can say about ourselves</span>
          </span>
          <span className="font-sans text-xs text-muted-foreground">For regulated clients · <span className="font-semibold text-primary group-open:hidden">Open</span><span className="hidden font-semibold text-primary group-open:inline">Close</span></span>
        </summary>
        <div className="border-t border-border p-4">
          <BrandClaimsSection workspaceId={data.workspaceId} canEdit={canEdit} />
        </div>
      </details>
    </ScreenFrame>
  )
}

/**
 * ENG-1332 — Identity: the brand's ingredients, which every style draws with: the logo, fonts,
 * colours and their look in words (read from the sources, which live on Styles), then the narrator
 * (formerly Sound) and the watermark switch.
 */
function IdentityScreen({ data, canEdit }: { data: BrandBookData; canEdit: boolean }) {
  return (
    <div className="mx-auto w-full max-w-[960px] space-y-4">
      <BrandSources
        workspaceId={data.workspaceId}
        canEdit={canEdit}
        view="identity"
        colorOverrides={data.colorOverrides ?? null}
        stylesHref={canEdit ? `${brandSetupHref(data.workspaceId, 'styles')}#sources` : undefined}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <BrandVoiceSection workspaceId={data.workspaceId} canEdit={canEdit} />
        <WatermarkSection workspaceId={data.workspaceId} canEdit={canEdit} />
      </div>
    </div>
  )
}

/**
 * ENG-1332 — Styles: the looks content is made in, one in use per kind. The old Reel style (and its
 * learned styles) left the page: every video now follows Video styles; a brand's saved reel look is
 * still the fallback when a video style cannot be drawn.
 */
function StylesScreen({ data, canEdit, generator }: { data: BrandBookData; canEdit: boolean; generator: StyleSetGeneratorAccess | null }) {
  // ENG-1544 round 2 (Fish's pick C, 23 Oct): Carousels left, Video right, equal columns, the same
  // tile height in both so the rows line up.
  return (
    <div className="grid w-full max-w-[1064px] gap-6 lg:grid-cols-2" data-testid="styles-columns">
      {/* The carousel styles gallery; the sources and pictures they are learned from open from it. */}
      <BrandSources workspaceId={data.workspaceId} canEdit={canEdit} view="styles" generator={generator} layout="column" />
      {/* ENG-1273 — the looks of every new video: morning and chat reels, video carousels, slideshows. */}
      <VideoStylesSection workspaceId={data.workspaceId} canEdit={canEdit} layout="column" />
    </div>
  )
}
