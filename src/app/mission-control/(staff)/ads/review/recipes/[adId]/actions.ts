'use server'

import { revalidatePath } from 'next/cache'
import { createServiceClient } from '@/lib/supabase/server'
import { loadRecipeReviews } from '@/lib/ads/ad-library-recipe-data'
import { currentLines, editedLines, parseRecipeReviewForm } from '@/lib/ads/ad-library-recipe-review'
import type { SaveRecipeReviewState } from '@/components/mission-control/ads/RecipeReviewForm'
import { requireStaff } from '../../../require-staff'

const TRY_AGAIN = 'The review could not be saved. Try again in a minute.'

/**
 * ENG-1942 — save one Keep / Fix / Drop review of a recipe. A server action is a public endpoint,
 * so it re-runs the `is_staff` gate itself before any service-role read or write. The reviewer is
 * the logged-in user, and the recipe version (`updated_at`) and current lines come from the
 * database, never the form.
 *
 * Append only: every save is a new row, never an update. Lines may change only with Fix, so a Keep
 * always approves lines someone has already seen. A save is refused when another review landed
 * since this page loaded, so nobody keeps lines they haven't seen. No lesson is made (v1).
 */
export async function saveRecipeReview(_prev: SaveRecipeReviewState, formData: FormData): Promise<SaveRecipeReviewState> {
  const { userId } = await requireStaff('mission-control/ads/review/recipes/save')

  const parsed = parseRecipeReviewForm(formData)
  if (!parsed.ok) return { status: 'error', message: parsed.error }
  const { adItemId, verdict, comment, basedOn } = parsed.value

  const service = await createServiceClient()
  const { data: breakdown, error: breakdownError } = await service
    .from('ad_breakdowns')
    .select('ad_item_id, recipe, updated_at')
    .eq('ad_item_id', adItemId)
    .maybeSingle()
  if (breakdownError) {
    console.error('[mission-control/ads/review/recipes] recipe read failed:', breakdownError)
    return { status: 'error', message: TRY_AGAIN }
  }
  if (!breakdown) return { status: 'error', message: 'This recipe could not be found.' }

  const { reviews, available } = await loadRecipeReviews(service, adItemId)
  if (!available) return { status: 'error', message: 'Recipe reviews are not set up on this database yet.' }
  const latest = reviews[0] ?? null
  if ((latest?.id ?? '') !== basedOn) {
    return { status: 'error', message: 'Someone saved a review since you opened this page. Reload to see it, then try again.' }
  }

  const recipe = (breakdown.recipe ?? {}) as Record<string, unknown>
  const edit = editedLines(currentLines(recipe, latest), formData)
  if ('error' in edit) return { status: 'error', message: edit.error }
  if (edit.changed && verdict !== 'fix') {
    return { status: 'error', message: 'To change lines, choose Fix. Then press Keep to approve them.' }
  }

  const { error } = await service.from('ad_recipe_reviews').insert({
    ad_item_id: breakdown.ad_item_id,
    verdict,
    comment,
    lines: edit.lines,
    recipe_updated_at: breakdown.updated_at,
    reviewer_id: userId,
  })
  if (error) {
    console.error('[mission-control/ads/review/recipes] review save failed:', error)
    return { status: 'error', message: TRY_AGAIN }
  }

  revalidatePath(`/mission-control/ads/review/recipes/${adItemId}`)
  revalidatePath('/mission-control/ads/review/recipes')
  revalidatePath(`/mission-control/ads/${adItemId}`)
  return { status: 'saved', verdict }
}
