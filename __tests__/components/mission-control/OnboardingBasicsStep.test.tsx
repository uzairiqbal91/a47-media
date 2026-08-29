/**
 * ENG-404 U2 — the Basics step as the permanent settings surface (R1, R2, R4, R16, R26).
 *
 * The rules under test are the ones a form can quietly break: English must not be removable, the
 * main language must never sit outside the menu, and a workspace with no language set must stay
 * that way rather than being nudged into English on first render.
 *
 * The Radix `Select` used for the main language does not open under jsdom's pointer model, so the
 * main-language assertions read the component's own state through the submitted request body
 * rather than by clicking through the listbox — the behaviour under test (which value is SENT) is
 * the same one production depends on.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

import { OnboardingBasicsStep } from '@/components/mission-control/OnboardingBasicsStep'

const WS = 'workspace-1'

function lastBasicsBody(): Record<string, unknown> | null {
  const calls = vi.mocked(global.fetch).mock.calls
  for (let i = calls.length - 1; i >= 0; i--) {
    const [url, init] = calls[i] as [string, RequestInit | undefined]
    if (String(url).includes('/onboarding-basics') && init?.body) {
      return JSON.parse(String(init.body)) as Record<string, unknown>
    }
  }
  return null
}

function renderStep(overrides: Partial<React.ComponentProps<typeof OnboardingBasicsStep>> = {}) {
  return render(
    <OnboardingBasicsStep
      workspaceId={WS}
      initialContentLanguage={null}
      initialContentLanguages={null}
      initialWebsiteUrl={null}
      initialRegulated={false}
      initialJurisdiction={null}
      initialRegulator={null}
      {...overrides}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = vi.fn(async () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  ) as unknown as typeof fetch
})

describe('OnboardingBasicsStep — languages', () => {
  it('a never-set workspace renders as unset, not as English', () => {
    renderStep()
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(screen.getByText(/No language set/i)).toBeInTheDocument()
  })

  it('English cannot be deselected once the menu exists (R2)', () => {
    renderStep({ initialContentLanguage: 'ms', initialContentLanguages: ['ms', 'en'] })
    const english = screen.getByRole('button', { name: 'English' })
    expect(english).toHaveAttribute('aria-pressed', 'true')
    expect(english).toBeDisabled()
    fireEvent.click(english)
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('selecting the first language pins English on alongside it (R2)', async () => {
    renderStep()
    fireEvent.click(screen.getByRole('button', { name: 'Malay' }))
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Malay' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: /Save basics/i }))
    await waitFor(() => expect(lastBasicsBody()).not.toBeNull())
    // Covers AE1's setup: a Malay-main client stores main 'ms' with menu {ms, en}.
    expect(lastBasicsBody()).toMatchObject({
      content_language: 'ms',
      content_languages: ['en', 'ms'],
    })
  })

  it('removing the language that is MAIN reassigns main to English, never out of the menu (R4)', async () => {
    renderStep({ initialContentLanguage: 'ms', initialContentLanguages: ['ms', 'en'] })
    fireEvent.click(screen.getByRole('button', { name: 'Malay' }))
    fireEvent.click(screen.getByRole('button', { name: /Save basics/i }))
    await waitFor(() => expect(lastBasicsBody()).not.toBeNull())
    expect(lastBasicsBody()).toMatchObject({
      content_language: 'en',
      content_languages: ['en'],
    })
  })

  it('Clear returns the workspace to the unset state — menu and main both null (R4)', async () => {
    renderStep({ initialContentLanguage: 'ms', initialContentLanguages: ['ms', 'en'] })
    fireEvent.click(screen.getByRole('button', { name: /Clear/i }))
    expect(screen.getByText(/No language set/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Save basics/i }))
    await waitFor(() => expect(lastBasicsBody()).not.toBeNull())
    expect(lastBasicsBody()).toMatchObject({ content_language: null, content_languages: null })
  })

  it('seeds the menu from the main language for a row saved before the menu column existed', () => {
    renderStep({ initialContentLanguage: 'ar', initialContentLanguages: null })
    expect(screen.getByRole('button', { name: 'Arabic' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('OnboardingBasicsStep — website (R16)', () => {
  it('sends the typed website with the save', async () => {
    renderStep({ initialContentLanguage: 'en', initialContentLanguages: ['en'] })
    fireEvent.change(screen.getByLabelText('Website'), {
      target: { value: 'https://client.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Save basics/i }))
    await waitFor(() => expect(lastBasicsBody()).not.toBeNull())
    expect(lastBasicsBody()).toMatchObject({ website_url: 'https://client.example' })
  })

  it('an empty website box clears the stored value', async () => {
    renderStep({ initialWebsiteUrl: 'https://old.example', initialContentLanguage: 'en' })
    fireEvent.change(screen.getByLabelText('Website'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /Save basics/i }))
    await waitFor(() => expect(lastBasicsBody()).not.toBeNull())
    expect(lastBasicsBody()).toMatchObject({ website_url: null })
  })

  it('scanning for colours starts the brand-kit website ingest (the colours ingest still fires)', async () => {
    vi.mocked(global.fetch).mockImplementation(async (url: RequestInfo | URL) => {
      const u = String(url)
      if (u.endsWith('/brand-kit')) {
        return new Response(JSON.stringify({ brandKit: { id: 'kit-1' } }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true, ingestRunId: 'run-1' }), { status: 200 })
    })
    renderStep({ initialWebsiteUrl: 'https://client.example' })
    fireEvent.click(screen.getByRole('button', { name: /Scan for colours/i }))
    await waitFor(() => {
      const calls = vi.mocked(global.fetch).mock.calls.map((c) => String(c[0]))
      expect(calls).toContain('/api/brand-kits/kit-1/ingest')
    })
    const ingest = vi
      .mocked(global.fetch)
      .mock.calls.find((c) => String(c[0]).includes('/ingest'))
    expect(JSON.parse(String((ingest?.[1] as RequestInit).body))).toMatchObject({
      sourceType: 'website',
      sourceRef: 'https://client.example',
    })
  })

  it('the website scan is browser-free — it never reconciles an actor run', async () => {
    // Re-homed from BrandSources-manage.test.tsx when the field moved here. The website ingest is
    // synchronous server-side; calling the Apify reconcile endpoint for it would be a wasted round
    // trip that also makes a completed run look pending.
    vi.mocked(global.fetch).mockImplementation(async (url: RequestInfo | URL) => {
      if (String(url).endsWith('/brand-kit')) {
        return new Response(JSON.stringify({ brandKit: { id: 'kit-1' } }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true, ingestRunId: 'run-web' }), { status: 200 })
    })
    renderStep({ initialWebsiteUrl: 'https://client.example' })
    fireEvent.click(screen.getByRole('button', { name: /Scan for colours/i }))
    await waitFor(() => {
      const calls = vi.mocked(global.fetch).mock.calls.map((c) => String(c[0]))
      expect(calls).toContain('/api/brand-kits/kit-1/ingest')
    })
    const calls = vi.mocked(global.fetch).mock.calls.map((c) => String(c[0]))
    expect(calls.some((u) => u.includes('/ingest-runs/reconcile'))).toBe(false)
  })

  it('the scan button is disabled with no website typed', () => {
    renderStep()
    expect(screen.getByRole('button', { name: /Scan for colours/i })).toBeDisabled()
  })
})
