import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { ReelsSurface } from '@/components/reels/ReelsSurface'
import { LowCreditBanner } from '@/components/shared/LowCreditBanner'
import { PRESET_AVATARS } from '@/lib/ai/ai-avatar-models'
import type { ReelRow } from '@/components/reels/ReelList'

export const metadata = {
  title: 'UGC Reels | A47 Media Workbench',
}

export default async function ReelsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const [{ data: reels }, { data: voices }] = await Promise.all([
    supabase
      .from('ugc_reels')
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
      <ReelsSurface
        presets={[...PRESET_AVATARS]}
        voices={(voices ?? []).map(v => ({ slug: v.slug as string, name: v.name as string }))}
        initialReels={(reels ?? []) as ReelRow[]}
      />
    </>
  )
}
