import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AvatarStudio } from '@/components/ai-avatars/AvatarStudio'
import { LowCreditBanner } from '@/components/shared/LowCreditBanner'
import { PRESET_AVATARS, type AiAvatarGeneration } from '@/lib/ai/ai-avatar-models'

export const metadata = {
  title: 'AI Avatars | A47 Media Workbench',
}

export default async function AiAvatarsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const [{ data: avatars }, { data: voices }] = await Promise.all([
    supabase
      .from('ai_avatar_generations')
      .select('*')
      .eq('publisher_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('video_voices')
      .select('slug, name, is_default')
      .eq('status', 'active')
      .or(`created_by.is.null,created_by.eq.${user.id}`)
      .order('is_default', { ascending: false })
      .order('name', { ascending: true }),
  ])

  return (
    <>
      <LowCreditBanner />
      <AvatarStudio
        presets={[...PRESET_AVATARS]}
        voices={(voices ?? []).map(v => ({ slug: v.slug as string, name: v.name as string }))}
        initialAvatars={(avatars ?? []) as AiAvatarGeneration[]}
      />
    </>
  )
}
