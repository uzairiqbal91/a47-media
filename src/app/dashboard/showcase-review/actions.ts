'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { canOpenShowcaseReview } from '@/lib/dashboard/showcase-reviewers'
import { reviewShowcasePost } from '@/lib/dashboard/showcase-intake-store'

async function staffActorId(): Promise<string> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Sign in required')
  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })
  if (!canOpenShowcaseReview({ email: user.email, isStaff: isStaff === true })) {
    throw new Error('Staff only')
  }
  return user.id
}

export async function decideShowcasePost(formData: FormData) {
  const actorId = await staffActorId()
  const id = formData.get('id')
  const decision = formData.get('decision')
  if (typeof id !== 'string' || (decision !== 'published' && decision !== 'rejected')) {
    throw new Error('Invalid review')
  }
  await reviewShowcasePost(id, decision, actorId)
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard')
}
