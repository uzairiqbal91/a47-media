'use client'

import { Suspense, useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { CalendarDays, CircleUserRound, Clapperboard, Inbox, Link2, Palette, type LucideIcon } from 'lucide-react'
import { Wordmark } from '@/components/landing/LandingMarks'
import { Skeleton } from '@/components/ui/skeleton'
import { fraunces } from '@/app/fonts'
import { cn } from '@/lib/utils'
import { clientViewRedirect } from '@/lib/workspace/client-view'
import { ClientViewProvider } from './ClientViewProvider'
import { WorkspacePage } from '../WorkspacePage'

/**
 * ENG-1073 — the shell an invited client sees inside a Mission Control workspace. Four pages, no chat,
 * no staff tabs, no workspace switcher. Staff and owners never render this (see the `/w` layout).
 */

interface NavItem {
  segment: 'approvals' | 'calendar' | 'ads' | 'brand' | 'channels'
  label: string
  icon: LucideIcon
}

/** ENG-2116: Ads is a customer's own-brand page; invited agency reviewers do not get it. */
const OWN_BRAND_ONLY: ReadonlySet<NavItem['segment']> = new Set(['ads'])

/** The pages this viewer gets: Ads only on a customer's own brand. */
function navFor(ownBrand: boolean): NavItem[] {
  return NAV.filter((item) => ownBrand || !OWN_BRAND_ONLY.has(item.segment))
}

const NAV: NavItem[] = [
  { segment: 'approvals', label: 'Approvals', icon: Inbox },
  { segment: 'calendar', label: 'Calendar', icon: CalendarDays },
  { segment: 'ads', label: 'Ads', icon: Clapperboard },
  { segment: 'brand', label: 'Brand', icon: Palette },
  { segment: 'channels', label: 'Channels', icon: Link2 },
]

interface ClientWorkspaceShellProps {
  workspaceId: string
  workspaceName: string
  viewerName: string | null
  pendingCount: number
  waitingForLive: boolean
  canReview: boolean
  /** ENG-2108: a customer on a brand they created themselves (not an invited agency client). */
  ownBrand?: boolean
  children: ReactNode
}

function useActiveSegment(workspaceId: string): NavItem['segment'] | null {
  const pathname = usePathname() ?? ''
  const searchParams = useSearchParams()
  const segment = pathname.slice(`/w/${workspaceId}`.length).split('/').filter(Boolean)[0]
  // A post opened from the calendar keeps Calendar lit, so Back and the nav agree.
  if (segment === 'approvals' && pathname.split('/').length > 4 && searchParams?.get('from') === 'calendar') return 'calendar'
  return NAV.find((item) => item.segment === segment)?.segment ?? null
}

function Badge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null
  return (
    <span
      className={cn(
        'inline-flex min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold leading-6 text-primary-foreground',
        className,
      )}
      aria-label={`${count} waiting`}
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

function SidebarNav({ workspaceId, pendingCount, ownBrand }: { workspaceId: string; pendingCount: number; ownBrand: boolean }) {
  const active = useActiveSegment(workspaceId)
  return (
    <nav aria-label="Main" className="flex flex-col gap-1.5">
      {navFor(ownBrand).map(({ segment, label, icon: Icon }) => {
        const isActive = active === segment
        return (
          <Link
            key={segment}
            href={`/w/${workspaceId}/${segment}`}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'group flex min-h-[52px] items-center gap-4 rounded-card p-1 text-base font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span
              className={cn(
                'grid size-11 place-items-center rounded-card transition-colors',
                isActive ? 'bg-primary text-primary-foreground' : 'bg-muted text-primary group-hover:bg-border',
              )}
            >
              <Icon className="size-[22px]" aria-hidden />
            </span>
            <span className="flex-1">{label}</span>
            {segment === 'approvals' ? <Badge count={pendingCount} className="mr-1.5" /> : null}
          </Link>
        )
      })}
    </nav>
  )
}

function TabBar({ workspaceId, pendingCount, ownBrand }: { workspaceId: string; pendingCount: number; ownBrand: boolean }) {
  const active = useActiveSegment(workspaceId)
  const items = navFor(ownBrand)
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card lg:hidden safe-bottom-inset"
    >
      <div className="grid h-16" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map(({ segment, label, icon: Icon }) => {
          const isActive = active === segment
          return (
            <Link
              key={segment}
              href={`/w/${workspaceId}/${segment}`}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex flex-col items-center justify-center gap-1 type-label-sm',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                isActive ? 'text-primary' : 'text-muted-foreground',
              )}
            >
              <span className="relative grid size-7 place-items-center">
                <Icon className="size-6" aria-hidden />
                {segment === 'approvals' && pendingCount > 0 ? (
                  <Badge
                    count={pendingCount}
                    className="absolute -right-3 -top-2 min-w-5 border-2 border-card type-micro"
                  />
                ) : null}
              </span>
              {label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

function WorkspaceLabel({ name, compact = false }: { name: string; compact?: boolean }) {
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2.5 bg-muted font-medium text-foreground',
        compact ? 'h-11 rounded-full px-3 type-body-md' : 'h-[52px] rounded-card px-3.5',
      )}
    >
      <CircleUserRound className="size-5 shrink-0" aria-hidden />
      <span className="truncate">{name}</span>
    </div>
  )
}

function initialOf(name: string | null): string {
  return (name?.trim()[0] ?? '?').toUpperCase()
}

/** Sends a client away from any page outside the client view (chat, today, automations, config…). */
function ClientRouteGate({ workspaceId, children }: { workspaceId: string; children: ReactNode }) {
  const pathname = usePathname() ?? ''
  const searchParams = useSearchParams()
  const router = useRouter()
  const search = searchParams?.toString() ? `?${searchParams.toString()}` : ''
  const target = clientViewRedirect(pathname, workspaceId, search)

  useEffect(() => {
    if (target) router.replace(target)
  }, [router, target])

  if (target) return <PageSkeleton />
  return <>{children}</>
}

function PageSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-28 w-full" />
    </div>
  )
}

export function ClientWorkspaceShell({
  workspaceId,
  workspaceName,
  viewerName,
  pendingCount,
  waitingForLive,
  canReview,
  ownBrand = false,
  children,
}: ClientWorkspaceShellProps) {
  return (
    <ClientViewProvider workspaceId={workspaceId} workspaceName={workspaceName} canReview={canReview} ownBrand={ownBrand}>
      <div className={cn('theme-creator theme-a47 flex h-dvh w-full overflow-hidden bg-background text-foreground', fraunces.variable)}>
        <aside
          aria-label={workspaceName}
          className="hidden w-[248px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-border p-4 lg:flex"
        >
          <Link
            href={`/w/${workspaceId}/approvals`}
            aria-label="A47 Media, Approvals"
            className="block w-[120px] px-1 pt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Wordmark decorative />
          </Link>
          <WorkspaceLabel name={workspaceName} />
          <Suspense fallback={null}>
            <SidebarNav workspaceId={workspaceId} pendingCount={pendingCount} ownBrand={ownBrand} />
          </Suspense>
          <div className="flex-1" />
          {ownBrand ? (
            <div className="rounded-card bg-muted p-3 type-label-sm text-muted-foreground">
              <p className="mb-0.5 text-sm font-semibold text-foreground">Make it in chat</p>
              Ask A47 in Claude or ChatGPT to make posts and ads for {workspaceName}. Review them here.
              <Link href="/dashboard/brands" className="mt-2 block font-semibold text-foreground underline-offset-4 hover:underline">
                All your brands
              </Link>
            </div>
          ) : (
            <div className="rounded-card bg-muted p-3 type-label-sm text-muted-foreground">
              <p className="mb-0.5 text-sm font-semibold text-foreground">Your editor-in-chief</p>
              Writes and schedules {workspaceName}&rsquo;s posts. You approve each one.
            </div>
          )}
          <div className="flex items-center gap-3 border-t border-border pt-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted font-semibold" aria-hidden>
              {initialOf(viewerName)}
            </span>
            <div className="min-w-0">
              <p className="truncate font-semibold">{viewerName ?? 'You'}</p>
              <p className="truncate type-label-sm text-muted-foreground">{workspaceName}</p>
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-3 border-b border-border bg-card px-4 py-2.5 lg:hidden">
            <Link href={`/w/${workspaceId}/approvals`} aria-label="A47 Media, Approvals" className="block w-[96px] shrink-0">
              <Wordmark decorative />
            </Link>
            <div className="min-w-0 flex-1">
              <WorkspaceLabel name={workspaceName} compact />
            </div>
            {ownBrand && (
              <Link href="/dashboard/brands" className="shrink-0 text-sm font-semibold text-foreground underline-offset-4 hover:underline">
                All brands
              </Link>
            )}
            <span
              className="grid size-11 shrink-0 place-items-center rounded-full bg-muted font-semibold"
              aria-label={viewerName ?? 'You'}
            >
              {initialOf(viewerName)}
            </span>
          </header>

          <main id="main" className="min-h-0 flex-1 overflow-y-auto mobile-nav-clearance">
            <WorkspacePage>
              {waitingForLive ? (
                ownBrand ? (
                  <div className="max-w-lg space-y-3">
                    <h1 className="type-heading-sm text-foreground">Set up {workspaceName}&rsquo;s voice first</h1>
                    <p className="text-sm text-muted-foreground">
                      In Claude or ChatGPT, ask A47 to set up {workspaceName}&rsquo;s brand voice and approve the draft. This page opens
                      once the voice is approved.
                    </p>
                    <Link href="/dashboard/brands" className="inline-block text-sm font-semibold text-foreground underline-offset-4 hover:underline">
                      All your brands
                    </Link>
                  </div>
                ) : (
                  <div className="max-w-lg space-y-3">
                    <h1 className="type-heading-sm text-foreground">A47 is still setting this up</h1>
                    <p className="text-sm text-muted-foreground">
                      You will be able to approve posts here once it is live. Nothing to do yet.
                    </p>
                  </div>
                )
              ) : (
                <Suspense fallback={<PageSkeleton />}>
                  <ClientRouteGate workspaceId={workspaceId}>{children}</ClientRouteGate>
                </Suspense>
              )}
            </WorkspacePage>
          </main>
        </div>

        {/* Outside the flex row: a fixed tab bar must not become a flex item (same rule as MobileTabBar). */}
        <Suspense fallback={null}>
          <TabBar workspaceId={workspaceId} pendingCount={pendingCount} ownBrand={ownBrand} />
        </Suspense>
      </div>
    </ClientViewProvider>
  )
}
