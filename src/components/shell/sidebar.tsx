'use client'

/**
 * A47 New Direction · Sidebar (Figma 24:396: one component, Open = true 216 / false 72, × Active) + the
 * shared shell parts (Figma 24:87: Workspace switcher, Credits, Avatar).
 * Goes to: src/components/shell/sidebar.tsx
 * Replaces: src/components/dashboard/DashboardNav.tsx + NavSheetContent.tsx on desktop (≥ 1024), and
 *           since 21 Oct 2026 the separate Rail (rail.tsx): one nav carries both states.
 *           Keeps using: useCreditBalance (via AppShell), DashboardAccountMenu (via the `account` slot).
 *
 * Open (216): padding 16 / 12, gap 12. Logo lockup + the panel-left « · workspace switcher (name on two lines,
 * inside the nav) · Home, Video, Image, Audio, Power, (Explore), Library, (Showcase), (Mission Control) · divider ·
 * weekly usage · account (avatar + name) + settings. Every row is the same 48 / 44 / 16 px nav row (Fish, 23 Oct:
 * no Create row; the four studios are full rows, the current one rust).
 * Closed (72, Fish signed the Lovart-style collapse 21 Oct): the same tiles at the same x (icons never
 * move), labels off (names as tooltips), the lockup clipped to its A47 glyphs on the tile column, the workspace
 * row a 44 square, the compact usage bar, the avatar.
 * The closed logo cell is the expand button: on hover / focus it shows the panel-left icon.
 * Hover: a non-active tile goes one step darker, open or closed (globals.css › Block 4).
 * Motion (globals.css › Block 4, design system D8): width on --motion-slow / --ease-out (320 ms, Fish 23 Oct),
 * labels fade on --motion-fast and are clipped by the moving edge; reduced motion snaps the width.
 * Fits a 1280 × 720 screen: only the nav list scrolls, so credits and the account stay put, and at
 * 720 px tall or less the gap is 8 and the workspace row 48.
 * Props from Figma: Open, Active (from the route), Explore (off), Mission Control (staff and allowlisted
 * externals), Name. Named reviewers also see Showcase after Library (see shell-nav.ts).
 */

import { forwardRef, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ChevronDown, CircleUserRound, PanelLeft, Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'
import { cn } from '@/lib/utils'
import { NavItem } from './nav-item'
import { ProductSwitcher, PRODUCTS, type ShellProduct } from './product-switcher'
import { MISSION_CONTROL_HREF } from '@/lib/dashboard/nav-items'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { UsageMeter } from '@/components/usage/UsageMeter'
import { PLANS_HREF, wantsPlans } from '@/lib/billing/upgrade'
import { SETTINGS_HREF, SHELL_TOOLS, isNavActive, isToolActive, shellNavItems, type ShellNavRole } from './shell-nav'
import { PlainButton } from '@/components/ui/plain-button'

/** Official two-tone lockup (A47 brand coral + Media charcoal), white backgrounds only. CODE.md › Assets. */
export const LOGO_SRC = '/brand/a47-media-horizontal-two-tone.svg'

export const shellFocusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar'

export interface SidebarProps {
  /** From useCreditBalance().usage (ENG-1142). null = loading ("—"). */
  usage: UsageSnapshot | null
  /** Figma "Explore" boolean. Off until the thin-Explore call (README open question 1). */
  explore?: boolean
  /** Staff and allowlisted externals get a Mission Control row. */
  isStaff?: boolean
  isExternal?: boolean
  /** Named showcase reviewers. Adds Showcase after Library. */
  showcaseReview?: boolean
  /** ENG-2142: the Mission Control role the server read; the Brands row needs it known. */
  capabilityKind?: ShellNavRole['capabilityKind']
  /** The account menu, e.g. <DashboardAccountMenu trigger={<AccountTrigger name=… />} />. CODE.md › Shell. */
  account?: ReactNode
  /** Called on any nav click (close a sheet, etc.). */
  onNavigate?: () => void
  /** Figma "Open". false = the 72 px rail. */
  open?: boolean
  /** « when open, the logo cell when closed. Omit to hide both (the nav can't be toggled). */
  onToggle?: (open: boolean) => void
  /** AppShell's variant. At 1024–1279 the app variant shows the closed nav whatever `open` says (globals.css › Block 4). */
  variant?: 'app' | 'studio'
  /**
   * ENG-1486 — extra rows under the nav items, inside the scrolling list (Mission Control's Studio,
   * Clients and Add client). Gets the resolved open state, so the rows can fade their labels and show
   * tooltips exactly as the built-in items do.
   */
  renderExtra?: (ctx: { open: boolean; onNavigate?: () => void }) => ReactNode
  /**
   * ENG-1486 — for people with both products, the workspace row becomes a Creator Suite / Mission
   * Control switcher. `mission-control` also hides the creator nav items (the extra rows are the list);
   * `creator` drops the Mission Control item, which the switcher now covers. Unset: today's row.
   */
  product?: ShellProduct
  /** The switcher's second line: "5 clients", "Personal workspace". */
  productSubtitle?: string
  /** Transitions run only while true. AppShell turns it on once the stored state has painted, so a page load never animates. */
  animate?: boolean
  className?: string
}

/** True when the row's label (`.shell-nav-label`, globals.css Block 4) ends in its ellipsis. */
export function isLabelCutOff(row: Element | null): boolean {
  const label = row?.querySelector<HTMLElement>('.shell-nav-label')
  return Boolean(label && label.scrollWidth > label.clientWidth)
}

/**
 * Closed: the name is a tooltip to the right, as the Rail's tools always were.
 * Open (ENG-2224): the same tooltip, but only on a row whose label is cut off ("Website showc…"), on
 * hover or keyboard focus. A label that fits shows nothing extra.
 */
export function Named({ open, label, children }: { open: boolean; label: string; children: ReactNode }) {
  // Typed as Radix's trigger (a button); asChild hands it whatever element the row renders.
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [shown, setShown] = useState(false)
  // A tooltip left over from the other state would point at the wrong thing once the width moves.
  useEffect(() => setShown(false), [open])
  return (
    <Tooltip open={shown} onOpenChange={(next) => setShown(next && (!open || isLabelCutOff(triggerRef.current)))}>
      <TooltipTrigger asChild ref={triggerRef}>{children}</TooltipTrigger>
      <TooltipContent side="right" kind="product">{label}</TooltipContent>
    </Tooltip>
  )
}

/** App variant below 1280 is drawn closed (globals.css). Tooltips and the toggle follow that, not `open`. */
const NARROW_NAV_QUERY = '(max-width: 1279.98px)'

function subscribeNarrowNav(onStoreChange: () => void) {
  const media = window.matchMedia(NARROW_NAV_QUERY)
  media.addEventListener('change', onStoreChange)
  return () => media.removeEventListener('change', onStoreChange)
}

function useNarrowNav() {
  return useSyncExternalStore(subscribeNarrowNav, () => window.matchMedia(NARROW_NAV_QUERY).matches, () => false)
}

/** The 120 × 19 lockup in a clip that is 46 wide (the A47 glyphs) when closed and 120 when open. */
function Lockup() {
  return (
    <span className="shell-nav-lockup">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={LOGO_SRC} alt="" width={120} height={19} />
    </span>
  )
}

export function Sidebar({
  usage,
  explore = false,
  isStaff = false,
  isExternal = false,
  showcaseReview = false,
  capabilityKind,
  account,
  onNavigate,
  open = true,
  onToggle,
  variant = 'app',
  animate = false,
  className,
  renderExtra,
  product,
  productSubtitle,
}: SidebarProps) {
  const pathname = usePathname()
  const navRef = useRef<HTMLElement>(null)
  const wasOpen = useRef(open)
  const pendingFocus = useRef(false)
  const narrow = useNarrowNav()
  // At 1024-1279 the app nav is closed in CSS whatever `open` says, and it cannot expand.
  const widthLocked = variant === 'app' && narrow
  const labelsOpen = open && !widthLocked

  // The expand control unmounts when the nav opens, so focus would drop to the document before this
  // effect ran. The click handler arms the move while the control is still focused.
  useEffect(() => {
    if (wasOpen.current === open) return
    wasOpen.current = open
    if (!pendingFocus.current) return
    pendingFocus.current = false
    const nav = navRef.current
    if (!nav) return
    nav.querySelector<HTMLElement>(open ? '[data-shell-collapse]' : '[data-shell-expand]')?.focus({ preventScroll: true })
  }, [open])

  const toggleTo = (next: boolean) => {
    if (!onToggle) return
    if (navRef.current?.contains(document.activeElement)) pendingFocus.current = true
    onToggle(next)
  }

  return (
    <TooltipProvider delayDuration={150}>
      <nav
        ref={navRef}
        aria-label="Main navigation"
        data-open={open}
        data-variant={variant}
        data-animate={animate || undefined}
        className={cn('shell-nav border-r border-sidebar-border bg-sidebar', className)}
      >
        <div className="shell-nav-head">
          {!labelsOpen && onToggle && !widthLocked ? (
            <Named open={false} label="Expand sidebar">
              <PlainButton
                data-shell-expand
                aria-label="Expand sidebar"
                onClick={() => toggleTo(true)}
                className={cn('shell-nav-logo shell-nav-logo-button rounded-control', shellFocusRing)}
              >
                <Lockup />
                <span aria-hidden="true" className="shell-nav-swap rounded-control bg-sidebar-accent text-sidebar-foreground">
                  <PanelLeft className="size-5" strokeWidth={1.75} />
                </span>
              </PlainButton>
            </Named>
          ) : (
            <Named open={labelsOpen} label="A47 Media, Home">
              <Link href={product ? PRODUCTS[product].href : DEFAULT_DASHBOARD_ROUTE} aria-label="A47 Media, Home" onClick={onNavigate} className={cn('shell-nav-logo rounded-control', shellFocusRing)}>
                <Lockup />
              </Link>
            </Named>
          )}
          {onToggle && !widthLocked && (
            <div className="shell-nav-collapse shell-nav-reveal" inert={labelsOpen ? undefined : true}>
              <Button type="button" size="icon" data-shell-collapse aria-label="Collapse sidebar" onClick={() => toggleTo(false)} kind="icon-ghost">
                <PanelLeft strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>

        {product ? (
          <ProductSwitcher current={product} subtitle={productSubtitle} open={labelsOpen} onNavigate={onNavigate} />
        ) : (
          <Named open={labelsOpen} label="Personal workspace">
            <WorkspaceSwitcher />
          </Named>
        )}

        {/* The only part that scrolls. -mx-1 px-1 pb-1 leaves room for the focus rings. */}
        <div className="shell-nav-list">
          <ul role="list" className="shell-nav-items">
            {navItemsFor(product, explore, { isStaff, isExternal, capabilityKind }, showcaseReview).map((item) => {
              // A studio row is current on its own studio only; every other row uses the dashboard route match.
              const studio = SHELL_TOOLS.some((tool) => tool.href === item.href)
              const active = studio ? isToolActive(pathname, item.href) : isNavActive(pathname, item.href)
              return (
                <li key={item.href}>
                  <Named open={labelsOpen} label={item.label}>
                    <NavItem {...item} active={active} onNavigate={onNavigate} />
                  </Named>
                </li>
              )
            })}
          </ul>
          {renderExtra?.({ open: labelsOpen, onNavigate })}
        </div>

        <ShellDivider />

        {/* Both meters live in one cell and cross-fade; the compact one sits under the tile column. */}
        <div className="shell-nav-usage">
          <div className="shell-nav-usage-panel" inert={labelsOpen ? undefined : true}>
            <UsageBalance usage={usage} align="left" onNavigate={onNavigate} />
          </div>
          <div className="shell-nav-usage-compact" inert={labelsOpen ? true : undefined}>
            <UsageBalance usage={usage} align="center" onNavigate={onNavigate} />
          </div>
        </div>

        <div className="shell-nav-account">
          {account}
          <div className="shell-nav-settings shell-nav-reveal" inert={labelsOpen ? undefined : true}>
            <Button asChild size="icon" kind="icon-ghost">
              <Link href={SETTINGS_HREF} aria-label="Settings" onClick={onNavigate}>
                <Settings strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      </nav>
    </TooltipProvider>
  )
}

/** The built-in items for a product. Mission Control has none (its rows come through `renderExtra`). */
function navItemsFor(
  product: ShellProduct | undefined,
  explore: boolean,
  role: ShellNavRole,
  showcaseReview: boolean,
) {
  if (product === 'mission-control') return []
  const items = shellNavItems(explore, role, showcaseReview)
  return product === 'creator' ? items.filter((item) => item.href !== MISSION_CONTROL_HREF) : items
}

export function ShellDivider() {
  return <div aria-hidden="true" className="h-px w-full shrink-0 bg-sidebar-border" />
}

/**
 * Workspace switcher (Figma 24:96). "Only 'Personal workspace' exists for the soft launch (Build note)",
 * so it renders as a static row, not a control. Closed, it is a 44 square around its icon (globals.css).
 * TBC (Fish): the chevron promises a menu that doesn't exist yet. Kept because it's drawn.
 */
export const WorkspaceSwitcher = forwardRef<HTMLDivElement, { label?: string }>(function WorkspaceSwitcher({ label = 'Personal workspace', ...props }, ref) {
  return (
    <div ref={ref} {...props} className="shell-nav-ws rounded-control bg-sidebar-accent text-foreground">
      <CircleUserRound aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
      <span className="shell-nav-reveal shell-nav-ws-label type-label-md">{label}</span>
      <ChevronDown aria-hidden="true" className="shell-nav-reveal size-4 shrink-0" strokeWidth={1.75} />
    </div>
  )
})

/**
 * Usage (Figma 24:110 "Credits", Align = Left / Center). ENG-1142 (b): the weekly usage bar —
 * "40% of this week used", resets-in and extra usage when open; bar + % when closed. Staff
 * read "Staff — unlimited". Links to billing.
 */
export function UsageBalance({
  usage,
  align = 'left',
  onNavigate,
}: {
  usage: UsageSnapshot | null
  align?: 'left' | 'center'
  onNavigate?: () => void
}) {
  const meter = (
    <UsageMeter
      usage={usage}
      variant={align === 'center' ? 'compact' : 'panel'}
      align={align}
      onNavigate={onNavigate}
      className={shellFocusRing}
    />
  )
  // ENG-2251: free users always see a quiet way to the plans (Editor picked), not only "% used".
  if (align === 'center' || !wantsPlans(usage)) return meter
  return (
    <div className="flex w-full flex-col items-start gap-1">
      {meter}
      <Link
        href={PLANS_HREF}
        onClick={onNavigate}
        data-testid="upgrade-link"
        className={cn('rounded-control px-1 text-sm font-semibold text-primary hover:text-primary/80', shellFocusRing)}
      >
        Upgrade
      </Link>
    </div>
  )
}

export interface AccountTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  name: string
  avatarUrl?: string | null
  /** The name beside the avatar. The Sidebar fades it out when closed (globals.css); pass false to drop it. */
  showName?: boolean
}

/**
 * Avatar (Figma 24:112) as the account-menu trigger: 40 round, sidebar/accent, first initial in title/md.
 * forwardRef + prop spread so Radix <DropdownMenuTrigger asChild> can drive it.
 */
export const AccountTrigger = forwardRef<HTMLButtonElement, AccountTriggerProps>(function AccountTrigger(
  { name, avatarUrl, showName = true, className, ...props },
  ref,
) {
  const initial = name.trim().charAt(0).toUpperCase() || '?'
  return (
    <PlainButton
      ref={ref}
      aria-label={`Open account menu for ${name}`}
      className={cn('a47-press flex min-w-0 items-center gap-3 rounded-pill text-left', showName && 'flex-1', shellFocusRing, className)}
      {...props}
    >
      <span className="type-title-md flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-pill bg-sidebar-accent text-foreground">
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={avatarUrl} alt="" className="size-full object-cover" />
        ) : (
          initial
        )}
      </span>
      {showName && <span className="shell-nav-reveal type-label-md min-w-0 truncate text-foreground">{name}</span>}
    </PlainButton>
  )
})
