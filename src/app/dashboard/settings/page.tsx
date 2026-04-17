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

  // Fetch all settings data in parallel
  const [
    publisherResult,
    preferencesResult,
    lensesResult,
    formatsResult,
    socialResult,
    creditsResult,
  ] = await Promise.all([
    supabase.from('publishers').select('*').eq('id', user.id).single(),
    supabase.from('user_preferences').select('*').eq('publisher_id', user.id).single(),
    supabase.from('lenses').select('id, name, publisher_id, created_at').eq('publisher_id', user.id).is('archived_at', null),
    supabase.from('format_specs').select('id, format, spec_name, is_active').eq('is_active', true),
    supabase.from('social_connections').select('*').eq('publisher_id', user.id),
    supabase.from('credits').select('*').eq('publisher_id', user.id).single(),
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
        creditBalance={creditsResult.data?.balance ?? null}
        isUnlocked={publisherResult.data?.full_platform_access ?? false}
      />
    </div>
  )
}
