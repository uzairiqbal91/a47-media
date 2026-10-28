import { redirect } from 'next/navigation'
import { MediaLibrary } from '@/components/media-library/MediaLibrary'
import { loadMediaLibraryPage } from '@/lib/media-library/load-page'

export const metadata = {
  title: 'Library | A47 Media Workbench',
}

export default async function LibraryPage() {
  const page = await loadMediaLibraryPage(new URLSearchParams({
    type: 'all',
    favorite: 'false',
    query: '',
    sort: 'newest',
  }))
  if (!page.ok) {
    if (page.status === 401) redirect('/auth/login')
    return <MediaLibrary newDirection />
  }
  return (
    <MediaLibrary
      newDirection
      initialItems={page.items}
      initialNextCursor={page.nextCursor}
    />
  )
}
