/**
 * ENG-436 U6/U7 — the Mission Control and workspace shells' mobile chrome, asserted at the source.
 *
 * Both layouts are async Server Components that call Supabase before they render, so rendering them
 * here would test the mocks. And `jsdom` has no CSS engine, so it cannot see that `hidden lg:flex`
 * hides anything. What is left is structural, and each property below has a documented failure mode
 * behind it — the same reasoning as `dashboard-layout-mobile-chrome.test.ts`, which these mirror.
 *
 * The one that matters most: the tab bar must sit OUTSIDE the `flex h-screen` row. A static or
 * sticky sibling of `<main>` becomes a horizontal flex item there and eats a whole column — a bug
 * this repo has already shipped once
 * (docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md). It renders fine in every unit
 * test and is a blank column on a phone.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function read(path: string): string {
  return readFileSync(resolve(process.cwd(), path), 'utf8')
}

// ENG-1486: the staff layout has no <main> of its own. Its scroll region is the creator shell's
// (`MissionControlFrame` → `AppShell`), which reserves the bar unless told the page does.
// ENG-507: the workspace layout's scroll region is a plain box, the page column, not a second
// `<main>` inside the shell's. The class names it; the padding stays on that same scrolling element.
const WORKSPACE_PAGE_COLUMN = /<div className="workspace-page-column\b[^"]*\boverflow-y-auto\b[^"]*\bmobile-nav-clearance\b/
const LAYOUTS = [
  ['Mission Control staff', 'src/app/mission-control/(staff)/layout.tsx', 'shell'],
  ['Mission Control preview', 'src/app/mission-control/preview/layout.tsx', 'main'],
  ['workspace', 'src/app/w/[workspaceId]/layout.tsx', 'page-column'],
] as const

describe.each(LAYOUTS)('%s layout — mobile chrome wiring', (_name, path, scrollRegion) => {
  const source = read(path)

  it('mounts the tab bar after the column that holds <main>, not inside it', () => {
    // Tag order only — deliberately named for what it checks. It does NOT prove the bar is out of
    // flex flow: the bar is a DOM descendant of the `flex h-screen` row in all three shells, and
    // `position: fixed` is the property that actually removes it. That property is asserted on
    // MobileTabBar itself, below, because it is the one place a regression could land.
    const columnEnd = scrollRegion === 'main'
      ? source.indexOf('</div>', source.indexOf('<main'))
      : scrollRegion === 'page-column'
        ? source.indexOf('</div>', source.indexOf('<div className="workspace-page-column'))
        : source.indexOf('</MissionControlFrame>')
    const tabBarAt = source.indexOf('<MobileTabBar')

    expect(columnEnd).toBeGreaterThan(-1)
    expect(tabBarAt).toBeGreaterThan(-1)
    expect(tabBarAt).toBeGreaterThan(columnEnd)
  })

  it('reserves the bar\'s height on the scroll region', () => {
    if (scrollRegion === 'main') {
      expect(source).toMatch(/<main[^>]*mobile-nav-clearance/)
    } else if (scrollRegion === 'page-column') {
      expect(source).toMatch(WORKSPACE_PAGE_COLUMN)
    } else {
      expect(source).toContain('<MissionControlFrame')
      expect(source).not.toMatch(/mobileNavClearance=\{false\}/)
      expect(read('src/components/shell/app-shell.tsx')).toMatch(/mobileNavClearance && 'mobile-nav-clearance'/)
    }
  })

  it('mounts the shared toaster rather than a hand-configured one', () => {
    // The seven props moved into `AppToaster` (ENG-436) because three shells were carrying
    // hand-copies of them. The props themselves are asserted once, on that component, below.
    expect(source).toMatch(/<AppToaster\s*\/>/)
    expect(source).not.toMatch(/<Toaster/)
  })

  it('tells the bar whether the viewer is staff, so Mission Control is pinned for them', () => {
    expect(source).toMatch(/<MobileTabBar\s+isStaff=\{/)
  })
})

describe('WorkspaceSidebar — hidden below the desktop breakpoint', () => {
  const source = read('src/components/workspace/WorkspaceSidebar.tsx')

  it('carries `hidden lg:flex` on its root, and no bare `flex` competing with it', () => {
    // `hidden lg:flex`, not `lg:flex` appended to `flex`: two display utilities on one element leave
    // the winner to source order in the stylesheet, which is not a rule anyone can read.
    const aside = source.slice(source.indexOf('<aside'), source.indexOf('>', source.indexOf('<aside')))
    expect(aside).toContain('hidden lg:flex')
    expect(aside).not.toMatch(/className="[^"]*\bflex\b[^"]*hidden/)
  })
})

describe('MissionControlHeader — fits a phone', () => {
  const source = read('src/components/mission-control/MissionControlHeader.tsx')

  it('uses phone padding below lg', () => {
    expect(source).toMatch(/px-4 lg:px-8/)
  })

  it('hides the subtitle below sm and lets the title truncate', () => {
    expect(source).toMatch(/hidden sm:block/)
    expect(source).toMatch(/<h1[^>]*truncate/)
    // `min-w-0` on the flex child, or `truncate` is a no-op and the usage bar is pushed off.
    expect(source).toMatch(/min-w-0/)
  })

  it('keeps the usage bar and the notification bell at every width', () => {
    // They are the header's only two live signals; hiding them on a phone would make the header
    // decorative. Neither may acquire an `sm:`/`lg:`-gated wrapper.
    expect(source).toContain('<NotificationBell')
    expect(source).toMatch(/<UsageMeter usage=\{usage\} variant="inline" \/>/)
  })
})

describe('WorkspaceTabs — the release-1 scrolling strip is gone (R1 supersedes R22)', () => {
  const source = read('src/components/workspace/WorkspaceTabs.tsx')

  it('no longer scrolls a six-tab strip sideways on a phone', () => {
    // Release 1 shipped `overflow-x-auto whitespace-nowrap` as a declared stopgap: it kept the
    // no-horizontal-page-scroll rule honest, but buried both primary destinations among six small
    // targets. ENG-439 U2 replaces it with a two-option pill, so the phone treatment has nothing
    // left to scroll. Asserting its ABSENCE is what stops the stopgap being reinstated alongside
    // the pill, leaving two navigations on one screen.
    expect(source).not.toMatch(/overflow-x-auto/)
    expect(source).not.toMatch(/whitespace-nowrap/)
  })

  it('still gives every control a 44px touch target', () => {
    expect(source).toMatch(/min-h-\[44px\]/)
  })

  it('renders one treatment per breakpoint, never both at once', () => {
    // `hidden lg:flex` for the strip and `lg:hidden` for the pill. Two display utilities on one
    // element would leave the winner to stylesheet source order, which is not a rule anyone can
    // read — the same reasoning `WorkspaceSidebar` follows below.
    expect(source).toMatch(/hidden lg:flex/)
    expect(source).toMatch(/lg:hidden/)
  })

  // The pill's behaviour — routes, the count, the overflow label, the one-source-of-truth wiring —
  // is asserted by rendering it, in src/components/workspace/__tests__/WorkspaceTabs-phone.test.tsx.
})

describe('ChatPanelWrapper — release 2 took the mount decision (R12 supersedes R22)', () => {
  const source = read('src/components/workspace/ChatPanelWrapper.tsx')

  it('keeps the desktop panel mounted across tabs, hidden by CSS', () => {
    expect(source).toMatch(/isOnChatTab \?\s*'relative flex-shrink-0 hidden lg:block'/)
  })

  it('branches on the viewport HOOK, not on a `lg:` class alone', () => {
    // The phone-layout contract and useIsPhoneViewport's own header: a class only hides the panel, and a hidden
    // chat still mounts, still fetches its conversation list, and still polls. Release 1 shipped the
    // class deliberately and deferred this; release 2 is where it changes.
    expect(source).toMatch(/useViewport\(\)/)
    expect(source).toMatch(/isResolved/)
  })

  it('waits for isResolved before mounting either branch', () => {
    // `isPhone` alone reads false for the first client render — long enough to mount the very
    // component R12 excludes and fire its fetches. The behaviour is asserted by rendering it in
    // src/components/workspace/__tests__/phone-chat-route.test.tsx; this pins the guard's presence
    // at the source, because its absence is silent.
    expect(source).toMatch(/if \(!isResolved\)/)
  })
})

describe('AppToaster — the toast config all three bottom-bar shells share', () => {
  const source = read('src/components/shell/AppToaster.tsx')

  it('overrides the z-index with the style prop, not a class', () => {
    // `sonner` hardcodes `999999999` in its own stylesheet; no class can beat that specificity.
    expect(source).toMatch(/style=\{\{\s*zIndex:\s*60\s*\}\}/)
  })

  it('sets BOTH offset and mobileOffset from one CSS variable', () => {
    // `sonner` switches between the two props at 600px, but the phone treatment runs to 1023px, so
    // a value in only one of them leaves a 768px tablet's toasts under the tab bar.
    expect(source).toMatch(/\boffset=\{\{\s*bottom:\s*'var\(--toaster-offset-bottom\)'\s*\}\}/)
    expect(source).toMatch(/mobileOffset=\{\{\s*bottom:\s*'var\(--toaster-offset-bottom\)'\s*\}\}/)
  })

  it('is used by every shell that has a bottom tab bar', () => {
    // The extraction is only worth anything if nobody keeps a private copy.
    for (const layout of [
      'src/app/dashboard/layout.tsx',
      'src/app/mission-control/(staff)/layout.tsx',
      'src/app/mission-control/preview/layout.tsx',
      'src/app/w/[workspaceId]/layout.tsx',
    ]) {
      expect(read(layout), layout).toMatch(/<AppToaster\s*\/>/)
    }
  })
})

describe('Mission Control preview — isolated creator shell', () => {
  it('uses creator chrome without live workspace loaders or dashboard redirect guards', () => {
    const source = read('src/app/mission-control/preview/layout.tsx')
    expect(source).toMatch(/className="theme-creator flex h-dvh/)
    expect(source).toContain('<DashboardNav ')
    expect(source).toContain('<DashboardHeader ')
    expect(source).not.toMatch(/WorkspaceSidebar|MissionControlHeader|listStaffClientWorkspaces|DashboardRouteGuard/)
    expect(source).not.toMatch(/createServiceClient|getCreditsWithAutoInit|\.upsert\(|\.insert\(/)
  })

  it('keeps both credit consumers and mobile chrome inside the credit provider', () => {
    const source = read('src/app/mission-control/preview/layout.tsx')
    const providerStart = source.indexOf('<CreditBalanceSnapshotProvider ')
    const providerEnd = source.indexOf('</CreditBalanceSnapshotProvider>')
    expect(source.indexOf('<CreditBalanceErrorBoundary>')).toBeLessThan(providerStart)
    for (const component of ['<DashboardNav ', '<DashboardHeader ', '<MobileTabBar ', '<AppToaster ']) {
      expect(source.indexOf(component)).toBeGreaterThan(providerStart)
      expect(source.indexOf(component)).toBeLessThan(providerEnd)
    }
  })
})

describe('MobileTabBar — the property that keeps it out of flex flow', () => {
  const source = read('src/components/dashboard/MobileTabBar.tsx')

  it('is `fixed` and pinned to the bottom edge', () => {
    // This is THE guard against the blank-column bug
    // (docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md): a static or sticky
    // sibling inside the shells' `flex h-screen` row becomes a horizontal flex item and eats a whole
    // column. Nothing asserted this before — the layout tests checked tag order, which the bug does
    // not change. One shared component now serves three shells, so losing `fixed` breaks all three.
    const nav = source.slice(source.indexOf('<nav'), source.indexOf('>', source.indexOf('className="fixed')) + 1)
    expect(nav).toContain('fixed')
    expect(nav).toContain('inset-x-0')
    expect(nav).toContain('bottom-0')
  })

  it('is hidden from the desktop breakpoint up, where the sidebar takes over', () => {
    // The two must never render together because they share the same z-index rung.
    expect(source).toMatch(/lg:hidden/)
  })
})

describe('workspace shell — sizes to the VISIBLE viewport (ENG-439 U1 / R23)', () => {
  const source = read('src/app/w/[workspaceId]/layout.tsx')

  it('measures in `dvh`, not `vh`', () => {
    // `100vh` on mobile Safari measures the viewport with the URL bar COLLAPSED — taller than what
    // is actually on screen — so the bottom of the feed sat underneath the browser chrome with no
    // way to scroll to it. `h-dvh` measures what the viewer can see.
    // Scoped to `className`, not the whole file: the layout's own comment explains why `h-screen`
    // is wrong here, and a test that forbids the string outright forbids documenting the decision.
    // `className={cn('…')}` as well as `className="…"`: the shell's root merges in the Fraunces variable.
    expect(source).not.toMatch(/className=\{?(?:cn\()?['"][^'"]*\bh-screen\b/)
    expect(source).toMatch(/className=\{?(?:cn\()?['"][^'"]*\bh-dvh\b/)
  })

  it('clears the tab bar with padding on the scroll region, and NOT by shortening the shell', () => {
    // The bar is `position: fixed`, so it occupies no space in flow. `mobile-nav-clearance` on the
    // page column (the scroll region; ENG-507 made it a plain box, not a `<main>`) is what keeps the
    // last card off it. Subtracting `--mobile-tab-bar-h` from the SHELL as well would double-count
    // and leave a dead band exactly one bar tall at the bottom of every workspace screen — the
    // opposite of the overflow R23 exists to remove.
    expect(source).toMatch(WORKSPACE_PAGE_COLUMN)
    expect(source).not.toMatch(/className="[^"]*--mobile-tab-bar-h/)
    // ENG-507 — and no second `<main>` inside the shell's: the shell's own holds the tabs, the chat and
    // this column. A JSX tag starts its line; the comments that name `<main>` do not.
    expect(source).not.toMatch(/^\s*<main\b/m)
  })

  it('does not let the shell reserve the bar a second time (ENG-1486)', () => {
    // The shell's own <main> wraps this layout's page column and the phone chat column, which each
    // clear the bar already. Both reserving it is the same dead band as subtracting it from the shell.
    expect(source).toContain('<MissionControlFrame')
    expect(source).toMatch(/mobileNavClearance=\{false\}/)
  })
})

describe('globals.css — rung 4, the pinned decision bar (ENG-439 U1 / R13, KTD6)', () => {
  const css = read('src/app/globals.css')

  it('declares the rung', () => {
    expect(css).toContain('.above-mobile-nav-flush')
  })

  it('sits FLUSH above the tab bar, without rung 1’s 1rem gap', () => {
    // A full-width bar, not a floating control: a gap under it would show the feed sliding past
    // underneath. Rung 1's occupants (the Create button, the help bubble) are not mounted on
    // `/w/*`, so nothing collides at this rung.
    const at = css.indexOf('.above-mobile-nav-flush')
    const body = css.slice(at, css.indexOf('}', at))
    expect(body).toMatch(/calc\(\s*var\(--mobile-tab-bar-h\)\s*\+\s*var\(--safe-bottom\)\s*\)/)
    expect(body).not.toContain('1rem')
  })

  it('is a distinct declaration from rung 1, not a rename of it', () => {
    expect(css).toContain('.above-mobile-nav {')
    expect(css).toContain('.above-mobile-nav-flush {')
  })

  it('is actually CONSUMED by the bar, not just declared and documented', () => {
    // It was declared and asserted in this file — while
    // no component ever applied it. Four reviewers found it.
    //
    // The first version of this assertion read the file for the bare string, which the component's
    // own DOCBLOCK contains — so it stayed green with the class stripped from the className. Match
    // inside a className string instead; prose cannot satisfy that. The DOM proof that the class
    // reaches a rendered element lives in `phone-decision-bar.test.tsx`.
    const bar = read('src/components/workspace/PhoneDecisionBar.tsx')
    expect(bar, 'the rung is documented but never applied').toMatch(
      /className="[^"]*above-mobile-nav-flush/,
    )
    expect(bar, 'a rung is a `fixed` position; in flow it inherits every ancestor’s padding').toMatch(/fixed inset-x-0/)
  })

  it('gives the scroll region under it a matching clearance', () => {
    expect(css).toContain('.phone-decision-bar-clearance')
    // Same trap: ContentDetailPanel names the class in a comment right above the code that applies
    // it, so a bare substring read proves nothing. It is applied from a `cn()` argument, not a
    // literal className, hence the quoted-string match rather than a className one.
    expect(
      read('src/components/workspace/ContentDetailPanel.tsx'),
      'the clearance is described but never applied',
    ).toMatch(/'phone-decision-bar-clearance[^']*'/)
  })
})
