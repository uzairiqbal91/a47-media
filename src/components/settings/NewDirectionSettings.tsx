'use client'

/**
 * A47 New Direction · Settings as a light page in the app shell (Figma S1–S7, Fish 26 Sep).
 * Goes to: src/components/settings/NewDirectionSettings.tsx
 * Rendered by SettingsRouteContent for /dashboard/settings when the flag is on.
 *
 * Same sections and URL contract as SettingsForm (`?tab=profile|security|credits|usage`, `billing` →
 * credits), plus Preferences (new) and API & MCP (`?tab=api`, ApiKeysTab, Fish 30 Sep). Left: Settings nav (aria-current); phone: a scrolling row. Right: the
 * section title + line, then the tab. Profile, Security and Usage keep their own components (they take
 * the A47 tokens from this wrapper); Plan & credits uses BillingTab's new look (S4–S6).
 */

import { useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import type { User } from '@supabase/supabase-js'
import { ChartNoAxesColumnIncreasing, CreditCard, KeyRound, LockKeyhole, SlidersHorizontal, UserRound, type LucideIcon } from 'lucide-react'
import type { Publisher } from '@/types/database'
import { cn } from '@/lib/utils'
import { ProfileTab } from './ProfileTab'
import { AccountSecurityTab } from './AccountSecurityTab'
import { BillingTab } from './BillingTab'
import { UsageTab } from './UsageTab'
import { PreferencesTab } from './PreferencesTab'
import { ApiKeysTab } from './ApiKeysTab'

type Section = 'profile' | 'security' | 'preferences' | 'credits' | 'usage' | 'api'

const SECTIONS: ReadonlyArray<{ value: Section; label: string; description: string; icon: LucideIcon }> = [
  { value: 'profile', label: 'Profile', description: 'How you appear in A47.', icon: UserRound },
  { value: 'security', label: 'Account & security', description: 'How you sign in, and your password.', icon: LockKeyhole },
  { value: 'preferences', label: 'Preferences', description: 'Choose how A47 works for you.', icon: SlidersHorizontal },
  { value: 'credits', label: 'Plan & credits', description: 'Your balance, packs and where credits go.', icon: CreditCard },
  { value: 'usage', label: 'Usage', description: 'Every credit in and out.', icon: ChartNoAxesColumnIncreasing },
  { value: 'api', label: 'API & MCP', description: 'Use A47 from Claude, Cursor or Codex.', icon: KeyRound },
]

function resolveSection(tab: string | null): Section {
  if (tab === 'billing') return 'credits'
  return SECTIONS.find((item) => item.value === tab)?.value ?? 'profile'
}

export function NewDirectionSettingsPage({ user, publisher, hasPassword, preferredMode = null }: {
  user: User
  publisher: Publisher
  hasPassword: boolean | null
  /** publishers.preferred_creation_mode (not on the hand-written Publisher type). */
  preferredMode?: string | null
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const section = resolveSection(searchParams.get('tab'))
  const active = SECTIONS.find((item) => item.value === section) ?? SECTIONS[0]
  const choose = (value: Section) => router.replace(`/dashboard/settings?tab=${value}`, { scroll: false })

  return (
    <div className="theme-creator theme-a47 min-h-full bg-background">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-2 py-6 lg:px-6 lg:py-10">
        <h1 className="type-display-lg text-foreground">Settings</h1>
        <div className="grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-12">
          <nav aria-label="Settings sections" className="-mx-2 overflow-x-auto px-2 lg:mx-0 lg:overflow-visible lg:px-0">
            <ul role="list" className="flex min-w-max gap-1 lg:min-w-0 lg:flex-col">
              {SECTIONS.map((item) => {
                const Icon = item.icon
                const current = item.value === section
                return (
                  <li key={item.value}>
                    <button
                      type="button"
                      onClick={() => choose(item.value)}
                      aria-current={current ? 'page' : undefined}
                      className={cn(
                        'a47-press type-label-md flex h-11 w-full items-center gap-3 rounded-control px-3 text-left',
                        current ? 'bg-accent text-primary' : 'text-muted-foreground hover-fine:bg-muted hover-fine:text-foreground',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      )}
                    >
                      <Icon aria-hidden="true" className="size-[18px] shrink-0" strokeWidth={1.75} />
                      {item.label}
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>
          <section aria-labelledby="settings-section-heading" className="min-w-0">
            <header className="mb-8">
              <h2 id="settings-section-heading" className="type-heading-md text-foreground">{active.label}</h2>
              <p className="type-body-md mt-1 text-muted-foreground">{active.description}</p>
            </header>
            {section === 'profile' && <ProfileTab user={user} publisher={publisher} />}
            {section === 'security' && <AccountSecurityTab user={user} hasPassword={hasPassword} />}
            {section === 'preferences' && <PreferencesTab initialMode={preferredMode} />}
            {section === 'credits' && <BillingTab appearance="new-direction" />}
            {section === 'usage' && <UsageTab />}
            {section === 'api' && <ApiKeysTab />}
          </section>
        </div>
      </div>
    </div>
  )
}

/**
 * The intercepted /dashboard/settings route (@modal) with the flag on. Settings is a page in the new look,
 * not a dialog, so a soft navigation from anywhere (account menu, credits link, Help links to ?tab=…) is
 * turned into a full load of the same URL, which renders NewDirectionSettingsPage.
 */
export function ReloadIntoSettingsPage() {
  useEffect(() => {
    window.location.replace(window.location.href)
  }, [])
  return null
}
