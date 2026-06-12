import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AiImageStudio } from '@/components/ai-images/AiImageStudio'
import { LowCreditBanner } from '@/components/shared/LowCreditBanner'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

export const metadata = {
  title: 'AI Images | A47 Media Workbench',
}

export default async function AiImagesPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const { data: images } = await supabase
    .from('ai_image_generations')
    .select('*')
    .eq('publisher_id', user.id)
    .is('deleted_at', null)
    .is('source', null) // Story Studio keyframes/references live in their own project view
    .order('created_at', { ascending: false })
    .limit(50)

  return (
    <div className="flex-1 overflow-auto">
      <LowCreditBanner />
      <AiImageStudio
        initialImages={(images ?? []) as AiImageGeneration[]}
      />
    </div>
  )
}
