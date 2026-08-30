import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { CreatorOnboarding } from '@/components/onboarding/CreatorOnboarding'

export default async function OnboardingPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  return <CreatorOnboarding />
}
