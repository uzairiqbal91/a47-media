import { revalidatePath, revalidateTag } from 'next/cache'

/**
 * ENG-1316 Part B. Kept apart from the card-file code so the review actions can clear the cache
 * without importing anything that shells out to ffmpeg.
 */
/** Home's card list is cached under this tag. Publish, unpublish and the backfill clear it. */
export const SHOWCASE_CARDS_TAG = 'showcase-cards'

/** Clear Home's cached card list and the Home page. Every publish, unpublish or label change calls this. */
export function revalidateShowcaseHome(): void {
  revalidatePath('/dashboard')
  try {
    revalidateTag(SHOWCASE_CARDS_TAG, { expire: 0 })
  } catch (error) {
    // Outside a request (a script, a test) there is no cache to clear.
    console.warn('[showcase] card cache not cleared', error instanceof Error ? error.message : error)
  }
}
