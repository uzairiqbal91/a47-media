import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { VideoStudio } from '@/components/video/VideoStudio'
import type { VideoRecord } from '@/types/video'

export default async function VideoPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch recent articles with privacy filter
  const { data: articles } = await supabase
    .from('news')
    .select('news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", source_type, publisher_id')
    .or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
    .order('date', { ascending: false })
    .limit(100)

  // Fetch user's videos
  const { data: videos } = await supabase
    .from('videos')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <VideoStudio
        articles={articles || []}
        videos={(videos || []) as VideoRecord[]}
      />
    </div>
  )
}
