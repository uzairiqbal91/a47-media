'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BillingTab } from './BillingTab'
import { PreferencesTab } from './PreferencesTab'
import { IntegrationsTab } from './IntegrationsTab'
import { ProfileTab } from './ProfileTab'
import type { User } from '@supabase/supabase-js'
import type { Publisher, UserPreferences, SocialConnection } from '@/types/database'
import {
  CreditCard,
  Bell,
  Share2,
  User as UserIcon,
} from 'lucide-react'

interface SettingsFormProps {
  user: User
  publisher: Publisher | null
  preferences: UserPreferences | null
  lenses: { id: string; name: string; publisher_id: string; created_at: string }[]
  formats: { id: string; format: string; spec_name: string; is_active: boolean }[]
  socialConnections: SocialConnection[]
  /**
   * Gates the Integrations (social-account OAuth for publishing) tab. Keyed on `is_staff`
   * (dashboard-consolidation, Jul 2026): publishing to social accounts is a staff/client
   * concern; public creators use the download-oriented Studio tools and no longer see it.
   * This gate is UI-only — the OAuth/publish endpoints still gate on ownership + compliance,
   * which is safe because public creators have no bound `content_outputs`.
   */
  isStaff: boolean
}

const TABS = [
  { value: 'billing', icon: CreditCard, label: 'Billing' },
  { value: 'preferences', icon: Bell, label: 'Preferences' },
  { value: 'integrations', icon: Share2, label: 'Integrations' },
  { value: 'profile', icon: UserIcon, label: 'Profile' },
]

export function SettingsForm({
  user,
  publisher,
  preferences,
  lenses,
  formats,
  socialConnections,
  isStaff,
}: SettingsFormProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const visibleTabs = isStaff ? TABS : TABS.filter(t => t.value !== 'integrations')
  const defaultTab = searchParams.get('tab') || 'billing'

  const handleTabChange = (value: string) => {
    router.replace(`/dashboard/settings?tab=${value}`, { scroll: false })
  }

  return (
    <div className="space-y-6">
      <Tabs defaultValue={defaultTab} onValueChange={handleTabChange} className="space-y-6">
        <TabsList className={`bg-muted p-1 rounded-lg w-full grid h-auto ${visibleTabs.length === 4 ? 'grid-cols-4' : 'grid-cols-3'}`}>
          {visibleTabs.map(tab => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className="font-sans font-semibold px-2 py-2.5 rounded-md data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm flex items-center justify-center gap-2 transition-all"
            >
              <tab.icon className="h-4 w-4" />
              <span className="hidden sm:inline">{tab.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="billing">
          <BillingTab />
        </TabsContent>

        <TabsContent value="preferences">
          <PreferencesTab
            user={user}
            preferences={preferences}
            publisher={publisher}
            lenses={lenses}
            formats={formats}
          />
        </TabsContent>

        {isStaff && (
          <TabsContent value="integrations">
            <IntegrationsTab
              user={user}
              publisher_id={publisher?.id ?? user.id}
              socialConnections={socialConnections}
            />
          </TabsContent>
        )}

        <TabsContent value="profile">
          <ProfileTab
            user={user}
            publisher={publisher}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
