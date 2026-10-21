import Link from 'next/link'
import { ChevronRight, Printer, ShieldCheck } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { OnboardingBasicsStep } from '@/components/mission-control/OnboardingBasicsStep'
import { CONTENT_LANGUAGE_NAMES } from '@/lib/i18n/content-languages'
import { brandSetupHref, type BrandScreen } from '@/lib/clients/brand-screen-param'
import { BRAND_SECTION_META, BRAND_SECTION_USED_BY } from '@/lib/clients/brand-setup-copy'
import type { BrandBookData } from '@/lib/clients/brand-book'
import type {
  BrandSectionState,
  BrandSectionStatus,
  BrandSetupStatus,
} from '@/lib/clients/brand-setup-status'
import { cn } from '@/lib/utils'
import { ChangeDirectionAction } from '@/components/workspace/brand/ChangeDirectionAction'
import { UndoDirectionChange } from '@/components/workspace/brand/UndoDirectionChange'
import type { UndoableReonboarding } from '@/lib/clients/reonboarding-history'

/**
 * ENG-481 — the Brand Setup overview: what is set, what needs a look, what is missing.
 *
 * ─── What this page is for, and who opens it ───
 *
 * The single place that shows everything saved about a client's brand — how they write (Voice),
 * what the writer is held to (Rules), its ingredients (Identity: logo, colours, fonts, narrator) and the
 * looks its carousels and videos are made in (Styles, ENG-1332) — and
 * which outputs each part steers. Read first, edit second. Staff open it; every sentence is
 * written so a client could read it over a screen-share with nobody explaining it.
 *
 * ─── Four cards, one meter, no editors ───
 *
 * Every card is a link to its own screen (`BrandScreen`). Nothing on this page saves anything, so
 * it renders on a phone; the editors behind each card are the desktop-only part. The one editor
 * the header carries — languages, website, regulated status — is hidden below `lg` for the same
 * reason.
 *
 * The status on each card comes from `deriveBrandSetupStatus`, which reads the same state the
 * screens render, so a pill here and a notice one click deeper never disagree.
 */

export interface BrandSetupOverviewProps {
  data: BrandBookData
  status: BrandSetupStatus
  /** Staff may edit the basics; a non-staff owner reads. */
  canEdit: boolean
  /**
   * ENG-564 — the last direction change that can still be undone, or null.
   *
   * Resolved on the server alongside the versions the cards render, so the Undo offered here and
   * the version numbers beside it can never disagree.
   */
  lastChange?: UndoableReonboarding | null
  /**
   * ENG-1525 — what the knowledge shelf holds. `private` for a review-only guest (they may not read
   * it); null when the count could not be read. Optional and outside the meter: the shelf is extra
   * knowledge, not a part of the brand that is "missing" until filled.
   */
  knowledge?: KnowledgeShelfCount | 'private' | null
}

export interface KnowledgeShelfCount {
  items: number
  switchedOn: number
}

export function BrandSetupOverview({
  data,
  status,
  canEdit,
  lastChange = null,
  knowledge,
}: BrandSetupOverviewProps) {
  return (
    <div className="flex-1 space-y-6 p-4 lg:p-6">
      <IdentityHeader data={data} canEdit={canEdit} lastChange={lastChange} />
      <Meter status={status} />
      <div className="grid gap-4 lg:grid-cols-2">
        {status.sections.map((section) => (
          <SectionCard
            key={section.id}
            section={section}
            href={brandSetupHref(data.workspaceId, section.id)}
            palette={section.id === 'identity' ? (data.visualIdentity?.palette ?? []) : []}
          />
        ))}
        {knowledge !== undefined && knowledge !== 'private' && (
          <KnowledgeCard count={knowledge} href={brandSetupHref(data.workspaceId, 'knowledge')} />
        )}
      </div>
    </div>
  )
}

/** Which outputs read this section. Static copy; see `BRAND_SECTION_USED_BY`. */
export function UsedByChips({ section }: { section: BrandScreen }) {
  if (BRAND_SECTION_USED_BY[section].length === 0) {
    return <span className="font-sans text-[11px] text-muted-foreground">Not used by the writers yet</span>
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 font-sans text-[11px] text-muted-foreground">
      <span>Used by</span>
      {BRAND_SECTION_USED_BY[section].map((label) => (
        <span key={label} className="rounded-full border border-border px-2 py-0.5">
          {label}
        </span>
      ))}
    </div>
  )
}

/** The one-line answer, first. `role="status"` so a screen reader hears it on load. */
function Meter({ status }: { status: BrandSetupStatus }) {
  const attention = status.sections.filter((s) => s.state === 'attention')
  const unset = status.sections.filter((s) => s.state === 'unset')
  const rest: string[] = []
  if (attention.length > 0) {
    rest.push(
      `${attention.map((s) => BRAND_SECTION_META[s.id].title).join(' and ')} need${attention.length === 1 ? 's' : ''} a check.`,
    )
  }
  if (unset.length > 0) {
    rest.push(`${unset.map((s) => BRAND_SECTION_META[s.id].title).join(' and ')} not set.`)
  }

  return (
    <div
      role="status"
      data-testid="brand-setup-meter"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-4 py-3"
    >
      <div className="flex gap-1" aria-hidden="true">
        {status.sections.map((s) => (
          <span key={s.id} className={cn('h-1.5 w-5 rounded-full', DOT_CLASS[s.state])} />
        ))}
      </div>
      <span className="font-sans text-sm font-medium text-foreground">
        {status.setCount} of {status.sections.length} set.
      </span>
      {rest.length > 0 && (
        <span className="font-sans text-sm text-muted-foreground">{rest.join(' ')}</span>
      )}
    </div>
  )
}

function SectionCard({
  section,
  href,
  palette,
}: {
  section: BrandSectionStatus
  href: string
  palette: string[]
}) {
  const meta = BRAND_SECTION_META[section.id]
  return (
    <Link
      href={href}
      data-testid={`brand-setup-card-${section.id}`}
      className="flex min-h-[44px] flex-col gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="font-display text-lg font-semibold text-foreground">{meta.title}</h2>
          <p className="font-sans text-xs text-muted-foreground">{meta.lede}</p>
        </div>
        <StatusPill state={section.state} id={section.id} />
      </div>

      <div className="space-y-1.5 rounded-md border border-dashed border-border px-3 py-2.5">
        {palette.length > 0 && (
          <div className="flex gap-1.5 pb-1" aria-hidden="true">
            {palette.slice(0, 6).map((hex) => (
              <span key={hex} className="h-5 w-5 rounded border border-border" style={{ backgroundColor: hex }} />
            ))}
          </div>
        )}
        <p className="font-sans text-sm font-medium text-foreground">{section.headline}</p>
        {section.detail && (
          <p className="font-sans text-xs text-muted-foreground">{section.detail}</p>
        )}
      </div>

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
        <UsedByChips section={section.id} />
        <span className="inline-flex items-center gap-0.5 font-sans text-[13px] font-semibold text-primary">
          {section.state === 'unset' ? 'Set up' : 'Open'}
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
    </Link>
  )
}

/** ENG-1525 — the knowledge shelf's card: the same shape as a section card, a count instead of a state. */
function KnowledgeCard({ count, href }: { count: KnowledgeShelfCount | null; href: string }) {
  const meta = BRAND_SECTION_META.knowledge
  const headline =
    count === null
      ? 'Could not check.'
      : count.items === 0
        ? 'Nothing added yet.'
        : `${count.items} item${count.items === 1 ? '' : 's'} on the shelf.`
  const detail =
    count === null
      ? 'Open it to see what is there.'
      : count.items === 0
        ? 'Add their deck, notes, ideas and past posts.'
        : count.switchedOn === count.items
          ? 'All switched on.'
          : `${count.switchedOn} switched on, ${count.items - count.switchedOn} off.`
  return (
    <Link
      href={href}
      data-testid="brand-setup-card-knowledge"
      className="flex min-h-[44px] flex-col gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:p-5"
    >
      <div className="space-y-0.5">
        <h2 className="font-display text-lg font-semibold text-foreground">{meta.title}</h2>
        <p className="font-sans text-xs text-muted-foreground">{meta.lede}</p>
      </div>
      <div className="space-y-1.5 rounded-md border border-dashed border-border px-3 py-2.5">
        <p className="font-sans text-sm font-medium text-foreground">{headline}</p>
        <p className="font-sans text-xs text-muted-foreground">{detail}</p>
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
        <UsedByChips section="knowledge" />
        <span className="inline-flex items-center gap-0.5 font-sans text-[13px] font-semibold text-primary">
          {count?.items ? 'Open' : 'Add'}
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
    </Link>
  )
}

const PILL_LABEL: Record<BrandSectionState, string> = {
  set: 'Set',
  attention: 'Needs a check',
  unset: 'Not set',
  unknown: 'Could not check',
}

const PILL_CLASS: Record<BrandSectionState, string> = {
  set: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  attention: 'bg-amber-50 text-amber-900 border-amber-300',
  unset: 'bg-muted text-muted-foreground border-border',
  unknown: 'bg-muted text-muted-foreground border-border',
}

const DOT_CLASS: Record<BrandSectionState, string> = {
  set: 'bg-emerald-600',
  attention: 'bg-amber-400',
  unset: 'bg-border',
  unknown: 'bg-border',
}

function StatusPill({ state, id }: { state: BrandSectionState; id: BrandSectionStatus['id'] }) {
  return (
    <span
      data-testid={`brand-setup-pill-${id}`}
      data-state={state}
      className={cn(
        'shrink-0 rounded-full border px-2.5 py-0.5 font-sans text-[11px] font-medium',
        PILL_CLASS[state],
      )}
    >
      {PILL_LABEL[state]}
    </span>
  )
}

function IdentityHeader({
  data,
  canEdit,
  lastChange,
}: {
  data: BrandBookData
  canEdit: boolean
  lastChange: UndoableReonboarding | null
}) {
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

        <div className="flex flex-wrap items-center gap-2">
          {/* ENG-562 — staff only, and only once the workspace is LIVE. An onboarding workspace has
              the seven-screen sequence itself in front of it, which is not finished yet; the route
              refuses one anyway (422), and offering a button that always fails is worse than not
              offering it. Same `canEdit` gate the basics editor uses, so a non-staff owner reading
              their own brand document never sees it. */}
          {canEdit && data.live && <ChangeDirectionAction data={data} />}

          {/* KD8 / R25 — a real Download-PDF button. It opens the print route, which is a designed
              document rather than a screenshot of this page. */}
          <Button asChild variant="outline" className="gap-2 print:hidden">
            <a href={`/w/${data.workspaceId}/brand/print?print=1`} target="_blank" rel="noreferrer">
              <Printer className="h-4 w-4" aria-hidden="true" />
              Download PDF
            </a>
          </Button>
        </div>
      </div>

      {/* ENG-564 — staff only, and only while there is something to put back. Under the header
          rather than beside the button: undoing is rarer than changing, and an operator who is not
          looking for it should not have to read past it. */}
      {canEdit && data.live && lastChange && (
        <UndoDirectionChange workspaceId={data.workspaceId} change={lastChange} />
      )}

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
          website change never requires the onboarding page again (KD9). Desktop only: it is the
          one editor on this page, and it posts. */}
      {canEdit && data.live && (
        <details className="hidden rounded-lg border border-border bg-card p-4 lg:block" data-testid="basics-editor">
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
