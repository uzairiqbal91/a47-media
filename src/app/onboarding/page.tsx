import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { CreatorOnboarding } from '@/components/onboarding/CreatorOnboarding'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'

export default async function OnboardingPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const soundSceneEnabled = getAudioSceneFeature().soundScene
  return isCreatorNewDirectionEnabled()
    ? <CreatorOnboarding soundSceneEnabled={soundSceneEnabled} newDirection />
    : <CreatorOnboarding soundSceneEnabled={soundSceneEnabled} />
}
