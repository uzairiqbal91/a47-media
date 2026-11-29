'use server'

import { revalidatePath } from 'next/cache'
import { createServiceClient } from '@/lib/supabase/server'
import { approveUniversalLesson, closeUniversalLesson } from '@/lib/learning/universal-ad-lessons'
import { requireStaff } from '../../require-staff'

export type UniversalLessonFormState = { status: 'idle' } | { status: 'saved'; message: string } | { status: 'error'; message: string }

const HREF = '/mission-control/ads/review/universal'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function seenAt(form: FormData): string | undefined {
  const value = String(form.get('seenAt') ?? '')
  return value && !Number.isNaN(Date.parse(value)) ? value : undefined
}

function lessonId(form: FormData): string | null {
  const id = String(form.get('id') ?? '')
  return UUID.test(id) ? id : null
}

/**
 * ENG-2100 — approve a pending universal lesson, or save an edit of an approved one. A server action
 * is a public endpoint: it re-runs the staff gate, and the approver is the signed-in account as the
 * server reads it. Only Andre passes (`canApproveUniversalLessons`, checked by email); the form only
 * names the lesson and its text.
 */
export async function approveUniversalLessonAction(_prev: UniversalLessonFormState, form: FormData): Promise<UniversalLessonFormState> {
  const staff = await requireStaff('mission-control/ads/review/universal/approve')
  const id = lessonId(form)
  if (!id) return { status: 'error', message: 'This lesson could not be found.' }
  const service = await createServiceClient()
  const result = await approveUniversalLesson(service, {
    id,
    text: String(form.get('text') ?? ''),
    seenAt: seenAt(form),
    approver: { id: staff.userId, email: staff.email, email_confirmed_at: staff.emailConfirmedAt },
  })
  if (!result.ok) return { status: 'error', message: result.error }
  revalidatePath(HREF)
  return { status: 'saved', message: 'Approved. Every brand’s next video ad uses it.' }
}

/** ENG-2100 — undo an approved lesson, or dismiss a pending one. Any staff member. */
export async function closeUniversalLessonAction(_prev: UniversalLessonFormState, form: FormData): Promise<UniversalLessonFormState> {
  const staff = await requireStaff('mission-control/ads/review/universal/close')
  const id = lessonId(form)
  const from = form.get('from') === 'approved' ? 'approved' : form.get('from') === 'pending' ? 'pending' : null
  if (!id || !from) return { status: 'error', message: 'This lesson could not be found.' }
  const service = await createServiceClient()
  const result = await closeUniversalLesson(service, { id, by: staff.userId, from, seenAt: seenAt(form) })
  if (!result.ok) return { status: 'error', message: result.error }
  revalidatePath(HREF)
  return { status: 'saved', message: from === 'approved' ? 'Undone. No ad uses it any more.' : 'Dismissed.' }
}
