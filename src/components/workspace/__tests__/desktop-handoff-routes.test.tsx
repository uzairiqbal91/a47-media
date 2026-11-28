/**
 * ENG-439 U13 (R20, R21) — what a phone gets on the five wide-screen surfaces.
 *
 * The product owner chose visible-but-marked over hiding these routes: a page a colleague mentioned
 * that simply is not there reads as broken, where a page that explains itself reads as considered.
 * The workspace's overflow control labels each one "Desktop" BEFORE it is tapped; this is what the
 * tap lands on.
 *
 * Two behaviours are asserted here and one is asserted at the source below: that each surface has
 * its OWN reason. Five copies of one apologetic sentence would satisfy every render assertion and
 * tell the reader nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DesktopOnly } from '../DesktopOnly'
import { DesktopHandoffNote } from '../DesktopHandoffNote'
import { setPhone } from './fixtures/viewport'

// ENG-481 — Agent Config now hosts the engine room (what the writer read, learned rules, voice
// guide history). Each panel fetches its own route on mount and expects its own shape; the `{}`
// every stubbed fetch below answers is not that shape. They are not what this file tests.
vi.mock('@/components/clients/WriterInputsPanel', () => ({
  WriterInputsPanel: () => <div data-testid="writer-inputs-panel" />,
}))
vi.mock('@/components/workspace/LearningRulesPanel', () => ({
  LearningRulesSection: () => <div data-testid="learning-rules" />,
}))
vi.mock('@/components/clients/LensVersionHistoryList', () => ({
  LensVersionHistoryList: () => <div data-testid="lens-history" />,
}))


const wideSurfaceMounted = vi.fn()
function WideSurface() {
  wideSurfaceMounted()
  return <div data-testid="wide-surface">the real thing</div>
}

beforeEach(() => {
  vi.clearAllMocks()
  setPhone(true)
})
afterEach(() => setPhone(false))

function renderGate() {
  return render(
    <DesktopOnly
      title="Brand Setup needs a bigger screen"
      body="Colours and fonts are edited side by side."
      resumeHref="/w/ws-1/brand"
    >
      <WideSurface />
    </DesktopOnly>,
  )
}

describe('a phone gets the wall, not the surface (R20)', () => {
  it('explains itself instead of rendering a squeezed page', () => {
    renderGate()
    expect(screen.getByText('Brand Setup needs a bigger screen')).toBeInTheDocument()
    expect(screen.queryByTestId('wide-surface')).toBeNull()
  })

  it('does not MOUNT the wide surface at all', () => {
    // Not merely hidden: a mounted-but-hidden surface still runs its effects and pulls its chunk.
    // `wideSurfaceMounted` records every mount that ever happened, including a transient one, which
    // is what catches a gate written on `isPhone` alone — that reads false for the first render.
    renderGate()
    expect(wideSurfaceMounted).not.toHaveBeenCalled()
  })

  it('offers a way to carry on at a desk', () => {
    renderGate()
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument()
  })
})

describe('a desktop gets the surface, untouched (R5)', () => {
  it('renders the real page and no wall', () => {
    setPhone(false)
    renderGate()
    expect(screen.getByTestId('wide-surface')).toBeInTheDocument()
    expect(screen.queryByText(/needs a bigger screen/)).toBeNull()
  })
})

describe('the onboarding board is a NOTE, not a wall (R21)', () => {
  it('keeps its content and adds the hand-off beside it', () => {
    render(
      <DesktopHandoffNote>Open this on a computer to edit it.</DesktopHandoffNote>,
    )
    expect(screen.getByText(/open this on a computer/i)).toBeInTheDocument()
  })

  it('says nothing on a desktop', () => {
    setPhone(false)
    const { container } = render(
      <DesktopHandoffNote>Open this on a computer to edit it.</DesktopHandoffNote>,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

// ─── Every surface says its OWN reason ─────────────────────────────────────────────────────────

const ROUTES = [
  ['Brand Setup', 'src/app/w/[workspaceId]/brand/page.tsx'],
  ['Automations', 'src/app/w/[workspaceId]/automations/page.tsx'],
  ['Connectors', 'src/app/w/[workspaceId]/connectors/page.tsx'],
  ['Agent Config', 'src/app/w/[workspaceId]/config/page.tsx'],
  ['the storyboard editor', 'src/app/w/[workspaceId]/video/[id]/page.tsx'],
] as const

describe('each of the five surfaces is wired, with its own words', () => {
  const sources = ROUTES.map(([name, path]) => [name, readFileSync(resolve(process.cwd(), path), 'utf8')] as const)

  it.each(sources.map(([name]) => name))('%s renders a hand-off below lg', (name) => {
    const source = sources.find(([n]) => n === name)![1]
    expect(source).toMatch(/DesktopOnly|DesktopHandoffScreen/)
    // Not the exact verb: "Automations need" and "Connectors need" are plural subjects and
    // correctly conjugated. The assertion is that a hand-off TITLE exists, not that five surfaces
    // share one grammatical shape.
    expect(source).toMatch(/a bigger screen/)
  })

  it('gives each surface a DIFFERENT body, not one sentence copied five times', () => {
    // The requirement is that the reader learns why THIS page needs the width. A shared apology
    // passes every render assertion above and tells them nothing.
    const bodies = sources.map(([, source]) => {
      const match = source.match(/body="([^"]+)"/)
      return match?.[1] ?? ''
    })
    expect(bodies.every((b) => b.length > 40)).toBe(true)
    expect(new Set(bodies).size).toBe(ROUTES.length)
  })

  it('sends "carry on at my desk" back to the same route, not the workspace root', () => {
    // The id comes from `params` on the server pages and from `useWorkspace()` on the client ones,
    // so the assertion is about the SHAPE of the link — a route below the workspace, never its root.
    for (const [name, source] of sources) {
      expect(source, name).toMatch(/resumeHref=\{`\/w\/\$\{workspace(Id|\.id)\}\/[a-z$]/)
    }
  })
})

// ─── The gap that let a broken wall ship green ─────────────────────────────────────────────────
//
// The source-text check above cannot see WHERE in a component the gate sits. On automations/page.tsx
// the gate was pasted inside `if (loading) { … }`, so a phone got the wall while the fetch was in
// flight and the full desktop page the moment it resolved — and every assertion above stayed green.
// These render the two client-gated routes with their data ALREADY RESOLVED, which is the state the
// bug lived in.

vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', name: 'Acme', agent_config: null },
    isStaffViewer: true,
    stats: null,
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

describe('the client-gated routes stay walled AFTER their data loads', () => {
  /**
   * A fetch that NEVER settles is the whole test.
   *
   * Both arrangements of the gate end up showing the wall, so no end-state assertion can tell them
   * apart. The difference is only visible while the page is loading: with the gate before
   * `if (loading)` the wall is shown straight away; with it after, a phone watches a spinner until
   * the request comes back — which on a dead connection is forever, and is exactly the bug.
   *
   * An earlier version waited for `.animate-spin` to disappear instead. No spinner renders in the
   * phone branch under either arrangement, so that wait resolved immediately and the test caught
   * the mutant only through an implementation detail of RTL's own async drain.
   */
  function neverSettles() {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
  }
  function settles() {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/automations')) {
        return new Response(JSON.stringify({ automations: [] }), { status: 200 })
      }
      return new Response(JSON.stringify({}), { status: 200 })
    }))
  }
  afterEach(() => vi.unstubAllGlobals())

  it('Automations walls a phone WITHOUT waiting for its data', async () => {
    neverSettles()
    setPhone(true)
    const { default: AutomationsPage } = await import('@/app/w/[workspaceId]/automations/page')
    render(<AutomationsPage />)

    await waitFor(() => expect(screen.getByText(/bigger screen/i)).toBeInTheDocument())
    // The page's own control, by the label it actually carries. An earlier version of this
    // assertion named a "New Automation" button that does not exist anywhere in the route.
    expect(
      screen.queryByRole('button', { name: /create automation/i }),
      'the desktop page leaked past the wall',
    ).toBeNull()
  })

  it('Agent Config walls a phone, showing none of the desktop form', async () => {
    // No `neverSettles()` here, unlike Automations above: this route has no `loading` state and no
    // mount fetch at all, so there is no load ordering to prove and a never-settling fetch would be
    // inert scaffolding that reads like coverage.
    setPhone(true)
    const { default: ConfigPage } = await import('@/app/w/[workspaceId]/config/page')
    render(<ConfigPage />)

    await waitFor(() => expect(screen.getByText(/bigger screen/i)).toBeInTheDocument())
    expect(screen.queryByRole('textbox'), 'the desktop form leaked past the wall').toBeNull()
  })

  it('neither returns a bare null while the viewport is still unresolved', () => {
    // The page column carries `empty:hidden`. A gate that returns nothing during the unresolved pass
    // collapses the column and ships a blank body to a desktop viewer until the effect lands.
    for (const path of [
      'src/app/w/[workspaceId]/automations/page.tsx',
      'src/app/w/[workspaceId]/config/page.tsx',
    ]) {
      const html = readFileSync(resolve(process.cwd(), path), 'utf8')
      expect(html).not.toMatch(/if \(!viewport\.isResolved\) return null/)
      expect(html).toMatch(/isResolved\) return <div className="hidden lg:block/)
    }
  })

  it('both render their real page on a desktop', async () => {
    // Asserting only that the wall is ABSENT passes for a page that renders nothing at all — which
    // is what the `return null` gate above did. Name what each page is supposed to show.
    settles()
    setPhone(false)
    const { default: AutomationsPage } = await import('@/app/w/[workspaceId]/automations/page')
    const { unmount } = render(<AutomationsPage />)
    // The empty state and the header each carry one; both are the real page, which is the point.
    expect((await screen.findAllByRole('button', { name: /create automation/i })).length).toBeGreaterThan(0)
    expect(screen.queryByText(/bigger screen/i)).toBeNull()
    unmount()

    const { default: ConfigPage } = await import('@/app/w/[workspaceId]/config/page')
    render(<ConfigPage />)
    // ENG-1144 — staff also see the "Who pays" account search, a second textbox.
    expect((await screen.findAllByRole('textbox')).length).toBeGreaterThan(0)
    expect(screen.queryByText(/bigger screen/i)).toBeNull()
  })
})
