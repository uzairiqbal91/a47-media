'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { BillingTab } from './BillingTab'
import { PreferencesTab } from './PreferencesTab'
import { IntegrationsTab } from './IntegrationsTab'
import { ProfileTab } from './ProfileTab'
import { AccountSecurityTab } from './AccountSecurityTab'
import type { User } from '@supabase/supabase-js'
import type { Publisher, UserPreferences, SocialConnection } from '@/types/database'
import { Bell, CreditCard, LockKeyhole, Share2, UserRound, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SettingsFormProps { user: User; publisher: Publisher | null; preferences: UserPreferences | null; lenses: { id: string; name: string; publisher_id: string; created_at: string }[]; formats: { id: string; format: string; spec_name: string; is_active: boolean }[]; socialConnections: SocialConnection[]; isStaff: boolean }

type SettingsSection = { value: 'profile' | 'security' | 'preferences' | 'credits' | 'integrations'; icon: LucideIcon; label: string; staffOnly?: boolean }
const SECTIONS: readonly SettingsSection[] = [
  { value: 'profile', icon: UserRound, label: 'Profile' },
  { value: 'security', icon: LockKeyhole, label: 'Security' },
  { value: 'preferences', icon: Bell, label: 'Preferences' },
  { value: 'credits', icon: CreditCard, label: 'Credits' },
  { value: 'integrations', icon: Share2, label: 'Integrations', staffOnly: true },
] as const
type Section = (typeof SECTIONS)[number]['value']

function resolveSection(tab: string | null, isStaff: boolean): Section {
  if (tab === 'billing') return 'credits'
  const found = SECTIONS.find((item) => item.value === tab)
  if (!found || (found.staffOnly && !isStaff)) return 'profile'
  return found.value
}

export function SettingsForm({ user, publisher, preferences, lenses, formats, socialConnections, isStaff }: SettingsFormProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const visibleSections = SECTIONS.filter((item) => !item.staffOnly || isStaff)
  const section = resolveSection(searchParams.get('tab'), isStaff)
  const chooseSection = (value: string) => router.replace(`/dashboard/settings?tab=${value}`, { scroll: false })
  const active = visibleSections.find((item) => item.value === section) ?? visibleSections[0]

  return <div className="space-y-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start lg:gap-10 lg:space-y-0">
    <aside className="lg:sticky lg:top-0">
      <div className="relative lg:hidden"><label className="sr-only" htmlFor="settings-section">Settings section</label><select id="settings-section" aria-label="Settings section" value={section} onChange={(event) => chooseSection(event.target.value)} className="min-h-14 w-full appearance-none rounded-lg border border-border bg-card px-4 pr-11 text-base font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{visibleSections.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select><active.icon className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-primary" aria-hidden="true" /></div>
      <nav aria-label="Settings sections" className="mt-4 flex gap-1 overflow-x-auto border-b border-border pb-2 lg:mt-0 lg:flex-col lg:overflow-visible lg:border-b-0 lg:pb-0">{visibleSections.map((item) => { const Icon = item.icon; const selected = item.value === section; return <button key={item.value} type="button" onClick={() => chooseSection(item.value)} aria-current={selected ? 'page' : undefined} className={cn('flex min-h-11 shrink-0 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', selected ? 'bg-accent text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}><Icon className="h-4 w-4" aria-hidden="true" />{item.label}</button> })}</nav>
    </aside>
    <section aria-labelledby="settings-section-heading" className="min-w-0"><header className="mb-6 border-b border-border pb-5"><h2 id="settings-section-heading" className="font-display text-2xl font-medium text-foreground">{active.label}</h2><p className="mt-1 text-sm text-muted-foreground">{section === 'profile' ? 'Your public creator profile and defaults.' : section === 'security' ? 'Your sign-in identity and password.' : section === 'preferences' ? 'How A47 should notify and assist you.' : section === 'credits' ? 'Your available credits and purchase history.' : 'Accounts connected for publishing.'}</p></header>{section === 'profile' && <ProfileTab user={user} publisher={publisher} />}{section === 'security' && <AccountSecurityTab user={user} />}{section === 'preferences' && <PreferencesTab user={user} preferences={preferences} publisher={publisher} lenses={lenses} formats={formats} />}{section === 'credits' && <BillingTab />}{section === 'integrations' && isStaff && <IntegrationsTab user={user} publisher_id={publisher?.id ?? user.id} socialConnections={socialConnections} />}</section>
  </div>
}
