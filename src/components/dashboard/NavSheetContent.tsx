'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
import { Button } from '@/components/ui/button'
import {
  Home,
  Plus,
  Eye,
  LayoutTemplate,
  Wand2,
  HelpCircle,
  Sparkles,
  ImageIcon,
  Clapperboard,
  Film,
  Settings,
  UsersRound,
  UserSquare,
} from 'lucide-react'
import { ALLOWED_ROUTES_FOR_GATED_USERS } from '@/lib/constants/feature-gating'
import { useAdHocCreateHref } from '@/components/dashboard/AdHocCreateProvider'

export const navItems = [
  { label: 'Dashboard', href: '/dashboard', icon: Home },
  { label: 'Create', href: '/dashboard/create', icon: Plus },
  { label: 'House Lens', href: '/dashboard/lens', icon: Eye },
  { label: 'Templates', href: '/dashboard/templates', icon: LayoutTemplate },
  { label: 'Automations', href: '/dashboard/automations', icon: Wand2 },
  { label: 'AI Videos', href: '/dashboard/ai-videos', icon: Sparkles },
  { label: 'AI Avatars', href: '/dashboard/ai-avatars', icon: UserSquare },
  { label: 'AI Images', href: '/dashboard/ai-images', icon: ImageIcon },
  { label: 'Story Studio', href: '/dashboard/story-studio', icon: Clapperboard },
  { label: 'Reels', href: '/dashboard/reels', icon: Film },
  { label: 'Settings', href: '/dashboard/settings', icon: Settings },
]

/** Staff-only nav entries — appended to the visible list when `isStaff` is true. */
const staffOnlyNavItems = [
  { label: 'Clients', href: '/dashboard/clients', icon: UsersRound },
]

function isRouteActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  if (href === '/dashboard') return pathname === '/dashboard'
  return pathname.startsWith(href)
}

interface NavSheetContentProps {
  onClose?: () => void
  /** When true, shows labels. When false, shows icon-only (collapsed sidebar). */
  showLabels?: boolean
  /** When true, shows all nav items. When false, shows only allowed routes for gated users. */
  isUnlocked?: boolean
  /** When true, appends staff-only entries (e.g. Clients CRM). Hidden otherwise. */
  isStaff?: boolean
}

/**
 * Shared nav content used by both the desktop sidebar and mobile Sheet.
 *
 * Visibility:
 *   - Gated users (full_platform_access=false) only see routes in `ALLOWED_ROUTES_FOR_GATED_USERS`
 *   - Unlocked publishers see `navItems`
 *   - Staff (`isStaff=true`) see `navItems` PLUS `staffOnlyNavItems` (Clients CRM, etc.)
 *
 * The staff Clients entry is intentionally NOT added to `ALLOWED_ROUTES_FOR_GATED_USERS`
 * — staff that are also gated would be a misconfiguration, and the page-level redirect
 * in `/dashboard/clients/page.tsx` is the defence-in-depth gate.
 */
export function NavSheetContent({
  onClose,
  showLabels = true,
  isUnlocked = false,
  isStaff = false,
}: NavSheetContentProps) {
  const pathname = usePathname()
  // Staff "Create" lands in their personal-workspace agentic chat; non-staff fall back to /dashboard
  // (the wizard was retired — #370). The '/dashboard/create' below is a sentinel that redirects.
  const createHref = useAdHocCreateHref('/dashboard')

  const visibleItems = isUnlocked
    ? [...navItems, ...(isStaff ? staffOnlyNavItems : [])]
    : navItems.filter(item => ALLOWED_ROUTES_FOR_GATED_USERS.includes(item.href))

  // Logo links to ai-videos for gated users, dashboard for unlocked
  const logoHref = isUnlocked ? '/dashboard' : '/dashboard/ai-videos'

  return (
    <nav
      role="navigation"
      aria-label="Main navigation"
      className="flex flex-col h-full w-full"
    >
      {/* Logo Header */}
      <div className={cn(
        'flex items-center border-b border-sidebar-border min-h-[73px]',
        showLabels ? 'px-6 py-5' : 'px-6 py-5'
      )}>
        {showLabels ? (
          <Link href={logoHref} className="flex items-center gap-3" onClick={onClose}>
            <A47Logo variant="icon" className="text-sidebar-foreground flex-shrink-0" />
            <div className="overflow-hidden">
              <h1 className="text-sidebar-foreground font-display text-lg font-bold leading-tight whitespace-nowrap">
                Media Workbench
              </h1>
              <p className="text-white/70 text-xs font-sans whitespace-nowrap">
                Content Studio
              </p>
            </div>
          </Link>
        ) : (
          <Link href={logoHref} className="flex justify-center w-full">
            <A47Logo variant="icon" className="text-sidebar-foreground" />
          </Link>
        )}
      </div>

      {/* Nav Items */}
      <div className="flex-1 px-4 py-6 space-y-2">
        {visibleItems.map((item) => {
          const active = isRouteActive(pathname, item.href)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href === '/dashboard/create' ? createHref : item.href}
              onClick={onClose}
              className={cn(
                'w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-all font-medium text-sm',
                active
                  ? 'bg-primary text-white'
                  : 'text-white/70 hover:bg-white/10 hover:text-sidebar-foreground',
                showLabels ? 'justify-start' : 'justify-center'
              )}
              title={!showLabels ? item.label : undefined}
            >
              <Icon className="h-5 w-5 flex-shrink-0" />
              {showLabels && (
                <span className="whitespace-nowrap">{item.label}</span>
              )}
            </Link>
          )
        })}
      </div>

      {/* Need Help Card — expanded: full card, collapsed: icon only */}
      {showLabels ? (
        <div className="px-4 py-4 border-t border-sidebar-border">
          <div className="bg-white/10 rounded-lg p-4">
            <p className="text-sidebar-foreground text-sm font-semibold mb-1">
              Need Help?
            </p>
            <p className="text-white/70 text-xs mb-3">
              Check our documentation
            </p>
            <Link
              href="/dashboard/help"
              onClick={onClose}
            >
              <Button
                size="sm"
                className="w-full bg-primary hover:bg-primary/85 text-white font-semibold"
              >
                View Docs
              </Button>
            </Link>
          </div>
        </div>
      ) : (
        <div className="px-4 py-4 border-t border-sidebar-border flex justify-center">
          <Link
            href="/dashboard/help"
            className="w-10 h-10 rounded-lg flex items-center justify-center text-white/70 hover:bg-white/10 hover:text-sidebar-foreground transition-colors"
            title="Help & Docs"
          >
            <HelpCircle className="h-5 w-5" />
          </Link>
        </div>
      )}
    </nav>
  )
}
