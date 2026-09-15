import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { CreatorOnboarding } from '@/components/onboarding/CreatorOnboarding'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'

export default async function OnboardingPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  return <CreatorOnboarding soundSceneEnabled={getAudioSceneFeature(user.id).soundScene} />
}
