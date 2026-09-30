import { MediaLibrary } from '@/components/media-library/MediaLibrary'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'

export const metadata = {
  title: 'Library | A47 Media Workbench',
}

export default function LibraryPage() {
  return isCreatorNewDirectionEnabled() ? <MediaLibrary newDirection /> : <MediaLibrary />
}
