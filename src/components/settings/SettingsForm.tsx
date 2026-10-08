'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { BillingTab } from './BillingTab'
import { UsageTab } from './UsageTab'
import { ProfileTab } from './ProfileTab'
import { AccountSecurityTab } from './AccountSecurityTab'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'
import { ChartNoAxesColumnIncreasing, CreditCard, LockKeyhole, UserRound, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SettingsFormProps {
  user: User
  publisher: Publisher | null
  hasPassword: boolean | null
}

type SettingsSection = {
  value: 'profile' | 'security' | 'credits' | 'usage'
  icon: LucideIcon
  label: string
  description: string
}

const SECTIONS: readonly SettingsSection[] = [
  {
    value: 'profile',
    icon: UserRound,
    label: 'Profile',
    description: 'Your public creator profile.',
  },
  {
    value: 'security',
    icon: LockKeyhole,
    label: 'Security',
    description: 'Your sign-in identity and password.',
  },
  {
    value: 'credits',
    icon: CreditCard,
    label: 'Plan & usage',
    description: 'Your weekly usage, plan and extra usage.',
  },
  {
    value: 'usage',
    icon: ChartNoAxesColumnIncreasing,
    label: 'Usage',
    description: 'This week’s usage and every amount in and out.',
  },
] as const

type Section = (typeof SECTIONS)[number]['value']

function resolveSection(tab: string | null): Section {
  if (tab === 'billing') return 'credits'
  const found = SECTIONS.find((item) => item.value === tab)
  return found?.value ?? 'profile'
}

export function SettingsForm({ user, publisher, hasPassword }: SettingsFormProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const section = resolveSection(searchParams.get('tab'))
  const chooseSection = (value: string) => router.replace(`/dashboard/settings?tab=${value}`, { scroll: false })
  const active = SECTIONS.find((item) => item.value === section) ?? SECTIONS[0]

  return (
    <div className="space-y-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start lg:gap-10 lg:space-y-0">
      <aside className="lg:sticky lg:top-0">
        <div
          aria-label="Settings sections"
          className="-mx-4 overflow-x-auto overscroll-x-contain border-b border-border touch-pan-x lg:hidden"
          role="tablist"
        >
          <div className="flex min-w-max gap-1 px-4">
            {SECTIONS.map((item) => {
              const Icon = item.icon
              const selected = item.value === section

              return (
                <button
                  key={item.value}
                  id={`settings-tab-${item.value}`}
                  type="button"
                  role="tab"
                  aria-controls="settings-section-panel"
                  aria-selected={selected}
                  onClick={() => chooseSection(item.value)}
                  className={cn(
                    'flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                    selected
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {item.label}
                </button>
              )
            })}
          </div>
        </div>

        <nav aria-label="Settings sections" className="hidden gap-1 lg:flex lg:flex-col">
          {SECTIONS.map((item) => {
            const Icon = item.icon
            const selected = item.value === section

            return (
              <button
                key={item.value}
                type="button"
                onClick={() => chooseSection(item.value)}
                aria-current={selected ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 shrink-0 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground',
                  selected
                    ? 'bg-primary/10 text-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className={cn('h-4 w-4', selected && 'text-primary')} aria-hidden="true" />
                {item.label}
              </button>
            )
          })}
        </nav>
      </aside>

      <section
        id="settings-section-panel"
        aria-labelledby={`settings-tab-${section}`}
        className="min-w-0"
        role="tabpanel"
      >
        <header className="mb-7">
          <h2
            id="settings-section-heading"
            className="font-display text-2xl font-medium text-foreground"
          >
            {active.label}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{active.description}</p>
        </header>

        {section === 'profile' && <ProfileTab user={user} publisher={publisher} />}
        {section === 'security' && <AccountSecurityTab user={user} hasPassword={hasPassword} />}
        {section === 'credits' && <BillingTab />}
        {section === 'usage' && <UsageTab />}
      </section>
    </div>
  )
}
