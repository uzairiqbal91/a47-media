/**
 * ENG-485 — screen 3 stops spinning forever.
 *
 * `building` is derived on the server as "captured answers exist and no master lens does". That is
 * true while the chain works AND after it has refused to, and only the first reading ever had a
 * screen — so a chain parked on a missing interview section wore the working chain's spinner, with
 * an eight-second poll behind it and no timeout, during a screen-share with the client.
 *
 * These assertions are about which branch wins. The gap has to beat `building`, because `building`
 * is the state that is lying.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const routerMocks = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: routerMocks.refresh, push: routerMocks.push }),
}))

vi.mock('@/components/mission-control/OnboardingInterviewGap', () => ({
  OnboardingInterviewGap: ({ missingSections }: { missingSections: string[] }) => (
    <div data-testid="gap-stub">{missingSections.join(',')}</div>
  ),
  VoiceGuideRetry: ({ testId, lede }: { testId: string; lede: string }) => (
    <div data-testid={testId}>{lede}</div>
  ),
}))
vi.mock('@/components/mission-control/OnboardingTranscriptStep', () => ({
  OnboardingTranscriptStep: () => <div data-testid="transcript-stub" />,
}))

import { OnboardingInterview } from '../OnboardingInterview'

function renderScreen(
  overrides: Partial<React.ComponentProps<typeof OnboardingInterview>> = {},
) {
  render(
    <OnboardingInterview
      workspaceId="w1"
      workspaceName="Torchlight AI"
      questionSections={[{ section: 'Tone & Style', questions: ['How formal?'] }]}
      interviewId="i1"
      initialAnswers={{}}
      hasVoiceGuide={false}
      building={false}
      gapSections={[]}
      voiceGuideStalled={false}
      {...overrides}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('which branch screen 3 shows', () => {
  it('shows the gap instead of the build spinner when a section is missing', () => {
    // The regression this whole unit exists for: `building` is true here, and before ENG-485 that
    // was the only thing the screen could say.
    renderScreen({ building: true, gapSections: ['tone_style'] })

    expect(screen.getByTestId('gap-stub')).toBeTruthy()
    expect(screen.queryByTestId('transcript-building')).toBeNull()
  })

  it('still shows the build spinner when the chain is genuinely working', () => {
    renderScreen({ building: true, gapSections: [] })

    expect(screen.getByTestId('transcript-building')).toBeTruthy()
    expect(screen.queryByTestId('gap-stub')).toBeNull()
  })

  it('shows the transcript box when nothing has been captured yet', () => {
    renderScreen({ building: false, gapSections: [] })

    expect(screen.getByTestId('transcript-stub')).toBeTruthy()
    expect(screen.queryByTestId('gap-stub')).toBeNull()
  })

  it('never shows the gap once a voice guide exists', () => {
    // A completed interview that a later edit blanked a section on is not an onboarding gap; the
    // guide already exists and this screen is history by then.
    renderScreen({ hasVoiceGuide: true, building: true, gapSections: ['tone_style'] })

    expect(screen.queryByTestId('gap-stub')).toBeNull()
  })

  it('passes every missing section through, in order', () => {
    renderScreen({ building: true, gapSections: ['tone_style', 'content_goals'] })

    expect(screen.getByTestId('gap-stub').textContent).toBe('tone_style,content_goals')
  })
})

describe('the poll', () => {
  it('stops polling while a gap is open', () => {
    // Nothing is being made, so a refresh cannot change the answer — it would only re-render the
    // screen under an operator who is typing into it, every eight seconds, indefinitely.
    renderScreen({ building: true, gapSections: ['tone_style'] })

    vi.advanceTimersByTime(60_000)
    expect(routerMocks.refresh).not.toHaveBeenCalled()
  })

  it('keeps polling while the chain is genuinely working', () => {
    renderScreen({ building: true, gapSections: [] })

    vi.advanceTimersByTime(24_000)
    expect(routerMocks.refresh).toHaveBeenCalled()
  })
})


describe('the third reading of `building`: stalled', () => {
  it('offers a restart when the interview is complete and nothing is building', () => {
    // `building` is true for BOTH "the chain is working" and "the chain died", and only the first
    // had a screen. A chain that failed to enqueue, lost its run slot to a concurrent one, or died
    // unwatched leaves exactly this — and the spinner claimed it was fine, forever.
    renderScreen({ building: true, gapSections: [], voiceGuideStalled: true })

    expect(screen.getByTestId('voice-guide-stalled')).toBeTruthy()
    expect(screen.queryByTestId('transcript-building')).toBeNull()
  })

  it('prefers the GAP over the stall — a named missing section is the more useful truth', () => {
    renderScreen({ building: true, gapSections: ['tone_style'], voiceGuideStalled: true })

    expect(screen.getByTestId('gap-stub')).toBeTruthy()
    expect(screen.queryByTestId('voice-guide-stalled')).toBeNull()
  })

  it('never claims a stall once a voice guide exists', () => {
    renderScreen({ hasVoiceGuide: true, building: true, voiceGuideStalled: true })
    expect(screen.queryByTestId('voice-guide-stalled')).toBeNull()
  })

  it('stops polling while stalled — nothing is running to wait for', () => {
    renderScreen({ building: true, gapSections: [], voiceGuideStalled: true })

    vi.advanceTimersByTime(60_000)
    expect(routerMocks.refresh).not.toHaveBeenCalled()
  })
})
