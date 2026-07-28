import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { SettingsForm } from '@/components/settings/SettingsForm'

export default async function SettingsPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch all settings data in parallel (credit balance comes from CreditBalanceProvider at the layout level)
  const [
    publisherResult,
    preferencesResult,
    lensesResult,
    formatsResult,
    socialResult,
  ] = await Promise.all([
    supabase.from('publishers').select('*').eq('id', user.id).single(),
    supabase.from('user_preferences').select('*').eq('publisher_id', user.id).single(),
    supabase.from('lenses').select('id, name, publisher_id, created_at').eq('publisher_id', user.id).is('archived_at', null),
    supabase.from('format_specs').select('id, format, spec_name, is_active').eq('is_active', true),
    // Personal scope only — per-client (ENG-89) bindings carry a non-NULL
    // client_workspace_id and belong to the workspace Connectors tab, not here.
    supabase
      .from('social_connections')
      .select('id, platform, connected, connected_at, platform_username, platform_user_id')
      .eq('publisher_id', user.id)
      .is('client_workspace_id', null),
  ])

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl lg:text-4xl font-bold text-foreground mb-2 font-display tracking-tight">
          Settings
        </h1>
        <p className="text-sm text-muted-foreground font-sans">
          Manage your account settings, preferences, and billing
        </p>
      </div>

      <SettingsForm
        user={user}
        publisher={publisherResult.data}
        preferences={preferencesResult.data}
        lenses={lensesResult.data || []}
        formats={formatsResult.data || []}
        socialConnections={socialResult.data || []}
        isStaff={publisherResult.data?.is_staff ?? false}
      />
    </div>
  )
}
