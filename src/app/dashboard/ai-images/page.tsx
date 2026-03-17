import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AiImageStudio } from '@/components/ai-images/AiImageStudio'
import { MAX_DAILY_GENERATIONS } from '@/lib/ai/ai-image-models'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

export const metadata = {
  title: 'AI Images | A47 Media Workbench',
}

export default async function AiImagesPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  // Parallelize list + rate limit count
  const [imagesResult, countResult] = await Promise.all([
    supabase
      .from('ai_image_generations')
      .select('*')
      .eq('publisher_id', user.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('ai_image_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', user.id)
      .gte('created_at', oneDayAgo),
  ])

  const remaining = MAX_DAILY_GENERATIONS - (countResult.count ?? 0)

  return (
    <div className="flex-1 overflow-auto">
      <AiImageStudio
        initialImages={(imagesResult.data ?? []) as AiImageGeneration[]}
        initialRemaining={remaining}
      />
    </div>
  )
}
