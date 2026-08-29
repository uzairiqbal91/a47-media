/**
 * ENG-421 U5 (R1, R2, R3, R28) — the intake screen's refusals and its one submit.
 *
 * Three properties, and two of them are refusals:
 *
 *  - AE1: the three-sample bar does not bend, and the message names what is missing.
 *  - R28: a regulated client with nobody appointed to approve their work cannot be submitted at
 *    all. The silent version of this gap produced 19 unpublishable articles for a live client;
 *    "blocking notice, never only a console warning" is the requirement's own wording.
 *  - R3: no fonts, colours or logo panels reach this screen. That data is stored silently and
 *    surfaces later in the Brand Book.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))
vi.mock('@/components/compliance/JurisdictionPairPicker', () => ({
  JurisdictionPairPicker: ({ onChange }: { onChange: (v: unknown) => void }) => (
    <button type="button" data-testid="pick-jurisdiction" onClick={() => onChange({ jurisdictionKey: 'AE-DFSA', countryName: 'UAE', regulatorName: 'DFSA' })}>
      pick
    </button>
  ),
}))
vi.mock('@/components/workspace/ensure-brand-kit', () => ({
  ensureBrandKitId: vi.fn(async () => 'kit-1'),
}))

import { OnboardingIntake } from '@/components/mission-control/OnboardingIntake'
import { MIN_SAMPLE_CHARS } from '@/lib/clients/onboarding-intake'

const WS = '11111111-1111-4111-8111-111111111111'
const LONG = 'a'.repeat(MIN_SAMPLE_CHARS + 10)

const baseProps = {
  workspaceId: WS,
  workspaceName: 'south asian desk',
  initialContentLanguage: 'en',
  initialContentLanguages: ['en'],
  initialWebsiteUrl: null,
  initialInstagramHandle: null,
  initialRegulated: false,
  initialJurisdiction: null,
  approverCount: 0,
}

function fillSamples(count: number) {
  for (let i = 0; i < count; i += 1) {
    fireEvent.change(screen.getByLabelText(`Writing sample ${i + 1}`), {
      target: { value: LONG },
    })
  }
}

const submitButton = () => screen.getByRole('button', { name: /start building/i })

beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = vi.fn(async () =>
    new Response(JSON.stringify({ ok: true, chain_started: true }), { status: 200 }),
  ) as unknown as typeof fetch
})

describe('AE1 — the three-sample bar does not bend', () => {
  it('blocks submission with two samples, and says what is missing', () => {
    render(<OnboardingIntake {...baseProps} />)
    fillSamples(2)

    expect(submitButton()).toBeDisabled()
    expect(screen.getByTestId('intake-blockers').textContent).toContain('3 pieces of the client')
    expect(screen.getByTestId('intake-blockers').textContent).toContain('You have 2 so far')
  })

  it('does not count a sample that is under the character bar', () => {
    render(<OnboardingIntake {...baseProps} />)
    fillSamples(2)
    fireEvent.change(screen.getByLabelText('Writing sample 3'), { target: { value: 'too short' } })

    expect(submitButton()).toBeDisabled()
    expect(screen.getByTestId('intake-blockers').textContent).toContain('You have 2 so far')
  })

  it('submits once three samples clear the bar', async () => {
    render(<OnboardingIntake {...baseProps} />)
    fillSamples(3)

    expect(screen.queryByTestId('intake-blockers')).not.toBeInTheDocument()
    fireEvent.click(submitButton())

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        `/api/clients/${WS}/onboarding/intake`,
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })
})

describe('R28 — regulated with nobody to approve the work', () => {
  it('blocks submission and names the missing approver', () => {
    render(<OnboardingIntake {...baseProps} approverCount={0} />)
    fillSamples(3)
    fireEvent.click(screen.getByLabelText(/this client is regulated/i))
    fireEvent.click(screen.getByTestId('pick-jurisdiction'))

    expect(submitButton()).toBeDisabled()
    const notice = screen.getByTestId('intake-blockers').textContent ?? ''
    expect(notice).toContain('nobody is appointed to approve their work')
    expect(notice).toContain('Appoint a compliance approver')
  })

  it('allows submission once an approver exists', () => {
    render(<OnboardingIntake {...baseProps} approverCount={1} />)
    fillSamples(3)
    fireEvent.click(screen.getByLabelText(/this client is regulated/i))
    fireEvent.click(screen.getByTestId('pick-jurisdiction'))

    expect(submitButton()).toBeEnabled()
    expect(screen.queryByTestId('intake-blockers')).not.toBeInTheDocument()
  })

  it('shows no compliance notice at all when the client is not regulated', () => {
    render(<OnboardingIntake {...baseProps} approverCount={0} />)
    fillSamples(3)

    expect(screen.queryByTestId('intake-blockers')).not.toBeInTheDocument()
    expect(submitButton()).toBeEnabled()
  })

  it('renders a refusal the SERVER raised that the screen could not know about', async () => {
    // An approver revoked between page load and submit. Without this the operator gets a generic
    // error toast for the one failure they can actually fix.
    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: 'intake_blocked',
          blockers: [
            { code: 'regulated_without_approver', message: 'Appoint a compliance approver first.' },
          ],
        }),
        { status: 400 },
      ),
    ) as unknown as typeof fetch

    render(<OnboardingIntake {...baseProps} approverCount={1} />)
    fillSamples(3)
    fireEvent.click(submitButton())

    await waitFor(() => {
      expect(screen.getByTestId('intake-blockers').textContent).toContain(
        'Appoint a compliance approver first.',
      )
    })
  })
})

describe('R2 — one submit fires every robot', () => {
  it('reads the website and the Instagram account it was given', async () => {
    render(
      <OnboardingIntake
        {...baseProps}
        initialWebsiteUrl="clientwebsite.com"
        initialInstagramHandle="@client"
      />,
    )
    fillSamples(3)
    fireEvent.click(submitButton())

    await waitFor(() => {
      const calls = (global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      const ingestBodies = calls
        .filter((c) => String(c[0]).includes('/ingest'))
        .map((c) => JSON.parse((c[1] as { body: string }).body))
      expect(ingestBodies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ sourceType: 'website' }),
          expect.objectContaining({ sourceType: 'instagram' }),
        ]),
      )
    })
  })

  it('kicks NO read for a source left blank — that row is not-applicable, not a doomed fetch', async () => {
    render(<OnboardingIntake {...baseProps} />)
    fillSamples(3)
    fireEvent.click(submitButton())

    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    const calls = (global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
    expect(calls.filter((c) => String(c[0]).includes('/ingest'))).toHaveLength(0)
  })
})

describe('R3 — the extraction detail is not on this screen', () => {
  it('renders no colour swatches, font previews or logo images', () => {
    // The assertion is about PANELS, not vocabulary: the website field's helper legitimately says
    // what the read is for ("their colours, typefaces and logo"), which is the operator's reason to
    // fill it in. What R3 removes is the review surface — swatches to approve, a logo to look at —
    // because that data is stored silently and surfaces later in the Brand Book's Look chapter.
    const { container } = render(<OnboardingIntake {...baseProps} />)

    expect(container.querySelectorAll('img')).toHaveLength(0)
    // A swatch is an element carrying a colour value. Nothing on this screen renders one.
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{6}/i)
    expect(container.innerHTML).not.toMatch(/backgroundColor/i)
  })

  it('shows nothing about what the reads FOUND — only that they will happen', () => {
    render(<OnboardingIntake {...baseProps} initialWebsiteUrl="clientwebsite.com" />)

    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/extracted|detected|we found|palette/i)
  })
})
