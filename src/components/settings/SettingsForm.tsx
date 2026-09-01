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
    label: 'Credits',
    description: 'Your available credits and purchase options.',
  },
  {
    value: 'usage',
    icon: ChartNoAxesColumnIncreasing,
    label: 'Usage',
    description: 'Your credit activity and balance changes.',
  },
] as const

type Section = (typeof SECTIONS)[number]['value']

function resolveSection(tab: string | null): Section {
  if (tab === 'billing') return 'credits'
  const found = SECTIONS.find((item) => item.value === tab)
  return found?.value ?? 'profile'
}

export function SettingsForm({ user, publisher }: SettingsFormProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const section = resolveSection(searchParams.get('tab'))
  const chooseSection = (value: string) => router.replace(`/dashboard/settings?tab=${value}`, { scroll: false })
  const active = SECTIONS.find((item) => item.value === section) ?? SECTIONS[0]

  return (
    <div className="space-y-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start lg:gap-10 lg:space-y-0">
      <aside className="lg:sticky lg:top-0">
        <div className="relative lg:hidden">
          <label className="sr-only" htmlFor="settings-section">
            Settings section
          </label>
          <select
            id="settings-section"
            aria-label="Settings section"
            value={section}
            onChange={(event) => chooseSection(event.target.value)}
            className="min-h-14 w-full appearance-none rounded-lg border border-border bg-card px-4 pr-11 text-base font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {SECTIONS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          <active.icon
            className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-primary"
            aria-hidden="true"
          />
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

      <section aria-labelledby="settings-section-heading" className="min-w-0">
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
        {section === 'security' && <AccountSecurityTab user={user} />}
        {section === 'credits' && <BillingTab />}
        {section === 'usage' && <UsageTab />}
      </section>
    </div>
  )
}
