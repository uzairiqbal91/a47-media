import { SettingsDialog } from './SettingsDialog'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'
import { NewDirectionSettingsPage, ReloadIntoSettingsPage } from './NewDirectionSettings'

interface SettingsRouteContentProps {
  closeMode: 'back' | 'dashboard'
}

export async function SettingsRouteContent({ closeMode }: SettingsRouteContentProps) {
  const newDirection = isCreatorNewDirectionEnabled()
  // New look: Settings is a page. The intercepted (modal) route loads that page instead of a dialog.
  if (newDirection && closeMode === 'back') return <ReloadIntoSettingsPage />

  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const service = await createServiceClient()
  const [{ data: publisher, error }, { data: hasPassword, error: passwordStatusError }] = await Promise.all([
    supabase
      .from('publishers')
      .select('*')
      .eq('id', user.id)
      .single(),
    service.rpc('current_user_has_password', { p_user_id: user.id }),
  ])

  if (error || !publisher) {
    console.error('[settings] failed to read publisher', {
      userId: user.id,
      error: error?.message,
    })
    throw new Error('Unable to load publisher settings')
  }

  const passwordStatus = typeof hasPassword === 'boolean' && !passwordStatusError ? hasPassword : null
  if (passwordStatus === null) {
    console.warn('[settings] password status is unavailable', {
      userId: user.id,
      error: passwordStatusError?.message ?? 'RPC did not return a boolean',
    })
  }

  if (newDirection) {
    return <NewDirectionSettingsPage user={user} publisher={publisher} hasPassword={passwordStatus}
      preferredMode={(publisher as { preferred_creation_mode?: string | null }).preferred_creation_mode ?? null} />
  }
  return <SettingsDialog user={user} publisher={publisher} hasPassword={passwordStatus} closeMode={closeMode} />
}
