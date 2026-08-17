import { redirect } from 'next/navigation'
import { MediaLibrary } from '@/components/media-library/MediaLibrary'
import { createClient } from '@/lib/supabase/server'

export const metadata = {
  title: 'Library | A47 Media Workbench',
}

export default async function LibraryPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  return <MediaLibrary />
}
