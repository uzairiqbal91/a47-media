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

  const { data: publisher } = await supabase
    .from('publishers')
    .select('*')
    .eq('id', user.id)
    .single()

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl lg:text-4xl font-bold text-foreground mb-2 font-display tracking-tight">
          Settings
        </h1>
        <p className="text-sm text-muted-foreground font-sans">
          Manage your account settings and billing
        </p>
      </div>

      <SettingsForm
        user={user}
        publisher={publisher}
      />
    </div>
  )
}
