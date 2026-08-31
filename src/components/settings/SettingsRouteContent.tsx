import { SettingsDialog } from './SettingsDialog'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'

interface SettingsRouteContentProps {
  closeMode: 'back' | 'dashboard'
}

export async function SettingsRouteContent({ closeMode }: SettingsRouteContentProps) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const { data: publisher, error } = await supabase
    .from('publishers')
    .select('*')
    .eq('id', user.id)
    .single()

  if (error || !publisher) {
    console.error('[settings] failed to read publisher', {
      userId: user.id,
      error: error?.message,
    })
    throw new Error('Unable to load publisher settings')
  }

  return <SettingsDialog user={user} publisher={publisher} closeMode={closeMode} />
}
