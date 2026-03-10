import { redirect } from 'next/navigation'

/**
 * Podcast page has been merged into the audio section of the content wizard.
 * Redirect to library filtered by audio format.
 */
export default function PodcastsPage() {
  redirect('/dashboard/library?format=audio')
}
