/**
 * ENG-367 U2 — the guideline section tells every viewer the truth, in their own terms.
 *
 * This file is the FIRST real pin on this section's copy. Before it, the only thing holding these
 * strings was the R29 causal-claim scan in
 * `__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`, which walks all of `src/` looking for
 * one specific dishonest claim — it would have passed just as happily over "Edited since approval —
 * re-approve to update the agent", a string that spoke our vocabulary to a client and blamed them
 * for an edit only staff can make.
 *
 * The scenarios are driven through the REAL component and the REAL hook, with only the three child
 * panels stubbed. Asserting on the exported constants alone would prove the strings exist, not that
 * the right reader is shown the right one — and the actor fork is the whole point.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { EditorialGuidelineVersion } from '@/types/database'
import {
  GUIDELINE_ACCOUNT_MANAGER,
  GUIDELINE_APPROVAL_NOTE,
  GUIDELINE_DRAFT_CLIENT,
  GUIDELINE_DRAFT_STAFF,
  GUIDELINE_EDITS_PENDING,
  GUIDELINE_EDITS_PENDING_STAFF,
  IMMEDIATE_SECTIONS_NOTE,
  CUSTOM_INSTRUCTIONS_SCOPE_NOTE,
} from '@/lib/clients/brand-setup-copy'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('@/components/clients/EditorialGuidelineEditor', () => ({
  EditorialGuidelineEditor: () => <div data-testid="editor" />,
  postEditorialGuidelineSave: vi.fn(),
}))
vi.mock('@/components/clients/EditorialGuidelineApproveDialog', () => ({
  EditorialGuidelineApproveDialog: () => <div data-testid="approve-dialog" />,
}))
vi.mock('@/components/clients/GuidelineRefreshControl', () => ({
  GuidelineRefreshControl: () => <div data-testid="brand-research" />,
}))
vi.mock('@/lib/clients/editorial-guideline-markers', () => ({
  summarizeGuidelineMarkers: () => ({ confirmed: 0, inferred: 0, total: 0 }),
}))

import { WorkspaceBrandGuideline } from '../WorkspaceBrandGuideline'

const WS = 'ws-1'

function makeVersion(over: Partial<EditorialGuidelineVersion> = {}): EditorialGuidelineVersion {
  return {
    id: 'v-1',
    editorial_guideline_id: 'g-1',
    version_number: 2,
    json_payload: {} as EditorialGuidelineVersion['json_payload'],
    rendered_markdown: '## §4 rules',
    rendered_generation_markdown: '## §4 rules',
    is_current: true,
    is_approved: true,
    approved_by: 'staff-1',
    approved_at: '2026-08-10T09:37:22.000Z',
    approved_by_name: 'Amna Soomro',
    // Approved AND unedited is the default: version === version_at_approval.
    version_at_approval: 44,
    version: 44,
    created_by: 'staff-1',
    created_at: '2026-08-04T09:17:48.000Z',
    updated_at: '2026-08-16T21:35:40.000Z',
    archived_at: null,
    ...over,
  } as EditorialGuidelineVersion
}

/** Edits pending re-approval — the shipped detection, unchanged by this plan (KTD1). */
const PENDING = makeVersion({ version: 45, version_at_approval: 44 })
/** Never approved — a draft the writer is not being given at all. */
const DRAFT = makeVersion({ is_approved: false, approved_at: null, approved_by_name: null, version_at_approval: null })

function renderSection(opts: {
  version: EditorialGuidelineVersion | null
  canApprove: boolean
  onboardingStatus?: 'onboarding' | 'onboarded'
}) {
  return render(
    <WorkspaceBrandGuideline
      workspaceId={WS}
      currentGuidelineVersion={opts.version}
      canApprove={opts.canApprove}
      currentUserDisplayName="Viewer"
      onboardingStatus={opts.onboardingStatus ?? 'onboarded'}
    />,
  )
}

/** Every Mission Control href is a hard redirect to /dashboard for a non-staff caller (defect #2). */
function missionControlLinks(container: HTMLElement): Element[] {
  return Array.from(container.querySelectorAll('a[href]')).filter((a) =>
    (a.getAttribute('href') ?? '').includes('/mission-control'),
  )
}

describe('the always-visible scoping line (R1 · R2 · KTD2)', () => {
  it('renders in EVERY state, including approved-and-nothing-pending', () => {
    for (const [label, version] of [
      ['approved, unedited', makeVersion()],
      ['edits pending', PENDING],
      ['never approved', DRAFT],
    ] as const) {
      const { unmount } = renderSection({ version, canApprove: false })
      expect(screen.getByText(new RegExp(escapeRe(GUIDELINE_APPROVAL_NOTE)), { exact: false }), label).toBeInTheDocument()
      unmount()
    }
  })

  it('says the surrounding sections do NOT wait for approval', () => {
    renderSection({ version: makeVersion(), canApprove: false })
    expect(document.body.textContent ?? '').toContain(IMMEDIATE_SECTIONS_NOTE)
    // The scoping claim is the load-bearing half: it must name the sections it exempts, or a reader
    // generalises the approval gate across the whole page — the original confusion.
    for (const section of ['brand colours', 'watermark', 'video', 'cloned voice', 'brand sources']) {
      expect(IMMEDIATE_SECTIONS_NOTE.toLowerCase()).toContain(section)
    }
  })

  it('enumerates those sections instead of speaking for the whole page', () => {
    // A universal is what a first draft reaches for, and two things on this tab falsify it:
    // "Learned rules" has its OWN approval step, and the Voice lens also shapes the words in a
    // story. Naming five verified sections is the difference between a scoping line and a new
    // dishonesty of the same shape as the one this ticket exists to remove.
    expect(IMMEDIATE_SECTIONS_NOTE).not.toMatch(/everything else|every other|all other|nothing else/i)
    expect(IMMEDIATE_SECTIONS_NOTE).not.toMatch(/anything that changes the words/i)
  })
})

describe('edits pending re-approval (R3 · R4 · KTD3 · KTD4)', () => {
  it('staff see the second-person badge and the Re-approve button', () => {
    renderSection({ version: PENDING, canApprove: true })
    expect(screen.getByText(GUIDELINE_EDITS_PENDING_STAFF)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /re-approve current edits/i })).toBeInTheDocument()
    // The staff variant is the ONLY place second person appears (KTD4).
    expect(GUIDELINE_EDITS_PENDING_STAFF).toMatch(/\byou\b/i)
    expect(GUIDELINE_EDITS_PENDING).not.toMatch(/\byou\b/i)
  })

  it('non-staff see attribution-neutral wording, the account manager, and no link out', () => {
    const { container } = renderSection({ version: PENDING, canApprove: false })

    expect(screen.getByText(GUIDELINE_EDITS_PENDING)).toBeInTheDocument()
    expect(screen.getByText(GUIDELINE_ACCOUNT_MANAGER)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument()
    expect(missionControlLinks(container)).toHaveLength(0)

    // Attribution-neutral means the DOCUMENT has changes, not that the reader left them — the
    // editor is staff-only, so "you edited this" was never true for this viewer.
    expect(GUIDELINE_EDITS_PENDING).not.toMatch(/\byou(r)?\b/i)
    expect(GUIDELINE_EDITS_PENDING).not.toMatch(/edited since/i)
  })

  it('names BOTH surfaces the approval feeds, in the state where it matters', () => {
    // The pending state is when a reader most needs to know what is being held back. The scoping
    // line carries it, which is only true because that line renders unconditionally.
    renderSection({ version: PENDING, canApprove: false })
    const body = document.body.textContent ?? ''
    expect(body).toContain('article writer')
    expect(body).toContain('chat assistant')
  })
})

describe('approved and unedited, non-staff (R3)', () => {
  it('shows the scoping line and nothing else — no pending state, no approval nag', () => {
    const { container } = renderSection({ version: makeVersion(), canApprove: false })

    expect(screen.getByText(new RegExp(escapeRe(GUIDELINE_APPROVAL_NOTE)), { exact: false })).toBeInTheDocument()
    expect(screen.queryByText(GUIDELINE_EDITS_PENDING)).not.toBeInTheDocument()
    expect(screen.queryByText(GUIDELINE_EDITS_PENDING_STAFF)).not.toBeInTheDocument()
    // A standing "your account manager approves changes" over a settled document is a nag about a
    // decision nobody has to make. It appears only when something is actually waiting.
    expect(screen.queryByText(GUIDELINE_ACCOUNT_MANAGER)).not.toBeInTheDocument()
    expect(missionControlLinks(container)).toHaveLength(0)
    // The approved badge itself is untouched by this plan.
    expect(screen.getByText(/Approved by Amna Soomro/)).toBeInTheDocument()
  })
})

describe('never approved (R4 · KTD4 — the severity split holds)', () => {
  it('forks the in-block draft line and gives non-staff no approve CTA', () => {
    const { container, unmount } = renderSection({ version: DRAFT, canApprove: false })
    expect(screen.getByText(GUIDELINE_DRAFT_CLIENT)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument()
    expect(missionControlLinks(container)).toHaveLength(0)
    unmount()

    renderSection({ version: DRAFT, canApprove: true })
    expect(screen.getByText(new RegExp(escapeRe(GUIDELINE_DRAFT_STAFF)), { exact: false })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /approve & feed the agent/i })).toBeInTheDocument()
  })

  it('keeps the Master Lens aside staff-only — it is our vocabulary, not the client’s', () => {
    const { unmount } = renderSection({ version: DRAFT, canApprove: false, onboardingStatus: 'onboarding' })
    expect(document.body.textContent ?? '').not.toContain('Master Lens')
    unmount()

    renderSection({ version: DRAFT, canApprove: true, onboardingStatus: 'onboarding' })
    expect(document.body.textContent ?? '').toContain('Master Lens')
  })
})

describe('the existing empty states are unchanged (R33 · defect #2)', () => {
  it('ENG-421 R26: the empty state links NOWHERE — the action that fixes it is on this page', () => {
    // It used to link to `/mission-control/onboard/[id]`, which for a live client is a page they
    // are done with, and which hard-redirects a non-staff OWNER to `/dashboard` — ejecting them
    // from their own workspace. Refresh, in the same chapter, is what builds these rules.
    const { container, unmount } = renderSection({ version: null, canApprove: false })
    expect(screen.getByText(/No rules yet/)).toBeInTheDocument()
    expect(screen.getByText(/Your account manager builds these/)).toBeInTheDocument()
    expect(missionControlLinks(container)).toHaveLength(0)
    // The scoping line belongs to a section that HAS rules; the empty state is untouched.
    expect(screen.queryByText(new RegExp(escapeRe(GUIDELINE_APPROVAL_NOTE)))).not.toBeInTheDocument()
    unmount()

    const staff = renderSection({ version: null, canApprove: true })
    expect(missionControlLinks(staff.container)).toHaveLength(0)
    expect(screen.getByText(/Refresh builds them/)).toBeInTheDocument()
    // ENG-481: the Refresh the sentence points at is mounted HERE, in the empty state. It used to
    // be the Brand Book's own mount above this component, which the Book no longer provides.
    expect(screen.getByTestId('brand-research')).toBeInTheDocument()
    staff.unmount()

    // Non-staff get the sentence about their account manager and no control.
    renderSection({ version: null, canApprove: false })
    expect(screen.queryByTestId('brand-research')).not.toBeInTheDocument()
  })
})

describe('copy honesty (R2 · R7 · KTD2)', () => {
  const ALL = {
    GUIDELINE_APPROVAL_NOTE,
    IMMEDIATE_SECTIONS_NOTE,
    GUIDELINE_EDITS_PENDING,
    GUIDELINE_EDITS_PENDING_STAFF,
    GUIDELINE_ACCOUNT_MANAGER,
    GUIDELINE_DRAFT_CLIENT,
    GUIDELINE_DRAFT_STAFF,
    CUSTOM_INSTRUCTIONS_SCOPE_NOTE,
  }

  it('no string promises the output will obey the guideline', () => {
    // A red line is honoured 4 times in 7. Promising compliance refiles
    // this ticket after the first miss, which is why the copy says the guideline is HANDED to the
    // writer. "Given to", not "will follow".
    for (const [name, text] of Object.entries(ALL)) {
      expect(text, name).not.toMatch(/\bwill (follow|reflect|obey|comply|match|apply)\b/i)
      expect(text, name).not.toMatch(/\b(always|guaranteed to|ensures?) (follow|reflect|obey)\b/i)
    }
    expect(GUIDELINE_APPROVAL_NOTE).toMatch(/handed to/i)
  })

  it('passes the R29 causal-claim predicate the repo-wide scan applies', () => {
    // Same three regexes as the `R29` describe block in
    // `__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`. Duplicated deliberately: that scan
    // walks files, so it would only catch a bad string AFTER it was written into one. This catches
    // it at the constant, and goes red in the same run if the shared predicate is ever loosened here
    // without being loosened there.
    const CAUSAL = /approv\w*/i
    const GUIDELINE = /guideline/i
    const GO_LIVE = /unlock|onboard(ed|ing)?|before generating|before publishing|goes? live|completes onboarding/i
    for (const [name, text] of Object.entries(ALL)) {
      expect(CAUSAL.test(text) && GUIDELINE.test(text) && GO_LIVE.test(text), name).toBe(false)
    }
    // Non-vacuous: the predicate still fires on the sentence R29 exists to forbid. Assembled from
    // pieces so that no single line of THIS file trips the repo-wide walk — a file whose whole job
    // is keeping the copy clean should not have to be added to that scan's allowlist to do it.
    const offender = [
      'Approve its editorial ',
      'guideline in Mission Control ',
      'before generating, publishing, or automating.',
    ].join('')
    expect(CAUSAL.test(offender) && GUIDELINE.test(offender) && GO_LIVE.test(offender)).toBe(true)
  })

  it('speaks the reader’s vocabulary, and shares it with the Custom Instructions sentence', () => {
    // ENG-367 names ours explicitly: "lens", "version", "assembly". "The agent" is ours too — the
    // reader has an article writer and a chat assistant, not an agent.
    for (const [name, text] of Object.entries(ALL)) {
      expect(text, name).not.toMatch(/\blens\b|\bversion\b|\bassembly\b|\bsnapshot\b/i)
      expect(text, name).not.toMatch(/\bthe agent\b/i)
    }
    // U3's sentence and the guideline note describe the same split to the same reader, so they name
    // the same two actors. Drift here is how two screens start contradicting each other.
    expect(GUIDELINE_APPROVAL_NOTE).toContain('chat assistant')
    expect(CUSTOM_INSTRUCTIONS_SCOPE_NOTE).toContain('chat assistant')
    expect(GUIDELINE_APPROVAL_NOTE).toContain('article writer')
    expect(CUSTOM_INSTRUCTIONS_SCOPE_NOTE).toContain('Editorial Guideline')
  })
})

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
