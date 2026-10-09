'use client'

/**
 * A47 New Direction · Sidebar (Figma 24:396: Active = Home / Create / Library) + shared shell parts
 * (Figma 24:87: Workspace switcher, Credits, Avatar).
 * Goes to: src/components/shell/sidebar.tsx
 * Replaces: src/components/dashboard/DashboardNav.tsx + NavSheetContent.tsx on desktop (≥ 1024).
 *           Keeps using: useCreditBalance (via AppShell), DashboardAccountMenu (via the `account` slot).
 *
 * 216 wide, full height, 1 px right border (sidebar/border), padding 16 / 12, gap 12.
 * Order: logo + « collapse · workspace switcher · Home, Create (+ its tools: Video, Image, Audio, Power),
 * (Explore), Library · divider · credits · account (avatar + name) + settings.
 * Create's tools (Fish, 30 Sep): always open, nested under Create on a guide line from the centre of its
 * tile, icons in line with its label. They replace the separate TOOLS list.
 * Fits a 1280 × 720 screen (about 595 px of page): only the nav list scrolls, so credits and the account
 * stay put, and at 720 px tall or less the gap is 8 and the workspace row 48.
 * Props from Figma: Explore (bool, off), Credits (the weekly usage bar, ENG-1142), Name. Active comes from the route.
 * Staff and allowlisted externals see Mission Control after Library. Named reviewers also see Showcase there. Others do not (see shell-nav.ts).
 * The wide sidebar keeps that name on one line. The narrow rail wraps it (see nav-item.tsx).
 */

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ChevronDown, ChevronsLeft, CircleUserRound, Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { a47IconButton } from '@/components/creation/button-types'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'
import { cn } from '@/lib/utils'
import { NavItem, ToolItem } from './nav-item'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { UsageMeter } from '@/components/usage/UsageMeter'
import {
  SETTINGS_HREF,
  SHELL_TOOLS,
  isCreateNavItem,
  isNavActive,
  isToolActive,
  shellNavItems,
} from './shell-nav'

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
  /** The account menu, e.g. <DashboardAccountMenu trigger={<AccountTrigger name=… />} />. CODE.md › Shell. */
  account?: ReactNode
  /** Defaults to the static "Personal workspace" row. */
  workspace?: ReactNode
  /** « button. Omit to hide it. */
  onCollapse?: () => void
  /** Called on any nav click (close a sheet, etc.). */
  onNavigate?: () => void
  className?: string
}

export function Sidebar({ usage, explore = false, isStaff = false, isExternal = false, showcaseReview = false, account, workspace, onCollapse, onNavigate, className }: SidebarProps) {
  const pathname = usePathname()

  return (
    <nav
      aria-label="Main navigation"
      className={cn(
        'flex h-full w-[216px] shrink-0 flex-col gap-3 overflow-hidden border-r border-sidebar-border bg-sidebar px-3 py-4 [@media(max-height:720px)]:gap-2',
        className,
      )}
    >
      <div className="flex shrink-0 items-center justify-between py-1 pl-2">
        <Link href={DEFAULT_DASHBOARD_ROUTE} aria-label="A47 Media, Home" onClick={onNavigate} className={cn('rounded-control', shellFocusRing)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_SRC} alt="" width={120} height={19} className="block h-[18.89px] w-[120px]" />
        </Link>
        {onCollapse && (
          <Button type="button" size="icon" aria-label="Collapse sidebar" onClick={onCollapse} className={a47IconButton({ style: 'ghost' })}>
            <ChevronsLeft strokeWidth={1.75} aria-hidden="true" />
          </Button>
        )}
      </div>

      {workspace ?? <WorkspaceSwitcher />}

      {/* The only part that scrolls. -mx-1 px-1 pb-1 leaves room for the focus rings. */}
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1">
        <ul role="list" className="flex flex-col gap-2 pt-2">
          {shellNavItems(explore, { isStaff, isExternal }, showcaseReview).map((item) => (
            <li key={item.href}>
              <NavItem {...item} layout="row" active={isNavActive(pathname, item.href)} onNavigate={onNavigate} />
              {isCreateNavItem(item) && (
                // Guide line at x 21–22 (the centre of Create's 44 tile); rows start at 52, so icons sit at 60, in line with "Create".
                <ul role="list" aria-label="Create tools" className="ml-[21px] mt-1 flex flex-col gap-0.5 border-l border-sidebar-border pl-[30px]">
                  {SHELL_TOOLS.map((tool) => (
                    <li key={tool.href}>
                      <ToolItem {...tool} layout="row" current={isToolActive(pathname, tool.href)} onNavigate={onNavigate} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>

      <ShellDivider />

      <UsageBalance usage={usage} align="left" onNavigate={onNavigate} />

      <div className="flex shrink-0 items-center gap-3">
        <div className="flex min-w-0 flex-1">{account}</div>
        <Button asChild size="icon" className={a47IconButton({ style: 'ghost' })}>
          <Link href={SETTINGS_HREF} aria-label="Settings" onClick={onNavigate}>
            <Settings strokeWidth={1.75} aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </nav>
  )
}

export function ShellDivider() {
  return <div aria-hidden="true" className="h-px w-full shrink-0 bg-sidebar-border" />
}

/**
 * Workspace switcher (Figma 24:96). "Only 'Personal workspace' exists for the soft launch (Build note)",
 * so it renders as a static row, not a control.
 * TBC (Fish): the chevron promises a menu that doesn't exist yet. Kept because it's drawn.
 */
export function WorkspaceSwitcher({ label = 'Personal workspace' }: { label?: string }) {
  return (
    <div className="flex h-14 w-full shrink-0 items-center gap-3 rounded-control bg-sidebar-accent px-3 [@media(max-height:720px)]:h-12">
      <CircleUserRound aria-hidden="true" className="size-5 shrink-0 text-foreground" strokeWidth={1.75} />
      <span className="type-label-md min-w-0 flex-1 text-foreground">{label}</span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-foreground" strokeWidth={1.75} />
    </div>
  )
}

/**
 * Usage (Figma 24:110 "Credits", Align = Left / Center). ENG-1142 (b): the weekly usage bar —
 * "40% of this week used", resets-in and extra usage in the Sidebar; bar + % in the Rail. Staff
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
  return (
    <UsageMeter
      usage={usage}
      variant={align === 'center' ? 'compact' : 'panel'}
      align={align}
      onNavigate={onNavigate}
      className={shellFocusRing}
    />
  )
}

export interface AccountTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  name: string
  avatarUrl?: string | null
  /** Sidebar shows the name; the Rail shows the avatar only. */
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
    <button
      ref={ref}
      type="button"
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
      {showName && <span className="type-label-md min-w-0 truncate text-foreground">{name}</span>}
    </button>
  )
})
