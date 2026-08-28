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

const LAYOUTS = [
  ['Mission Control', 'src/app/mission-control/layout.tsx'],
  ['workspace', 'src/app/w/[workspaceId]/layout.tsx'],
] as const

describe.each(LAYOUTS)('%s layout — mobile chrome wiring', (_name, path) => {
  const source = read(path)

  it('mounts the tab bar after the column that holds <main>, not inside it', () => {
    // Tag order only — deliberately named for what it checks. It does NOT prove the bar is out of
    // flex flow: the bar is a DOM descendant of the `flex h-screen` row in all three shells, and
    // `position: fixed` is the property that actually removes it. That property is asserted on
    // MobileTabBar itself, below, because it is the one place a regression could land.
    const columnEnd = source.indexOf('</div>', source.indexOf('<main'))
    const tabBarAt = source.indexOf('<MobileTabBar')

    expect(tabBarAt).toBeGreaterThan(-1)
    expect(tabBarAt).toBeGreaterThan(columnEnd)
  })

  it('reserves the bar\'s height on the scroll region', () => {
    expect(source).toMatch(/<main[^>]*mobile-nav-clearance/)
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
    // `min-w-0` on the flex child, or `truncate` is a no-op and the credits pill is pushed off.
    expect(source).toMatch(/min-w-0/)
  })

  it('keeps the credits pill and the notification bell at every width', () => {
    // They are the header's only two live signals; hiding them on a phone would make the header
    // decorative. Neither may acquire an `sm:`/`lg:`-gated wrapper.
    expect(source).toContain('<NotificationBell')
    expect(source).toMatch(/Credits loading/)
  })
})

describe('WorkspaceTabs — the strip scrolls, not the page (R22)', () => {
  const source = read('src/components/workspace/WorkspaceTabs.tsx')

  it('scrolls sideways inside its own container', () => {
    expect(source).toMatch(/overflow-x-auto/)
    expect(source).toMatch(/whitespace-nowrap/)
  })

  it('keeps each tab at its natural width so the strip scrolls instead of squeezing', () => {
    expect(source).toMatch(/shrink-0/)
  })

  it('gives every tab a 44px touch target', () => {
    expect(source).toMatch(/min-h-\[44px\]/)
  })
})

describe('ChatPanelWrapper — hidden below lg, still mounted (R22)', () => {
  const source = read('src/components/workspace/ChatPanelWrapper.tsx')

  it('hides the visible state below lg', () => {
    expect(source).toMatch(/isOnChatTab \?\s*'relative flex-shrink-0 hidden lg:block'/)
  })

  it('still renders <ChatPanel/> unconditionally — hiding is CSS, not unmounting', () => {
    // Release 2 owns the mount decision. Unmounting here would silently change what every phone
    // visit loads, which is a bigger change than the stopgap is allowed to make.
    const render = source.slice(source.indexOf('return ('))
    expect(render).toContain('<ChatPanel />')
    expect(render).not.toMatch(/\{isOnChatTab && <ChatPanel/)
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
      'src/app/mission-control/layout.tsx',
      'src/app/w/[workspaceId]/layout.tsx',
    ]) {
      expect(read(layout), layout).toMatch(/<AppToaster\s*\/>/)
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
    // The two must never render together (DESIGN.md §7.4 gives them the same z-index rung).
    expect(source).toMatch(/lg:hidden/)
  })
})
