'use server'

import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { ABUSE_WATCH_HREF, canOpenAbuseWatch } from '@/lib/abuse-watch/reviewers'
import { ABUSE_WATCH_PLAY_TTL_SECONDS, abuseWatchMediaObject } from '@/lib/abuse-watch/load'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_NOTE = 2000

export type AbuseWatchActionResult = { ok: true } | { ok: false; error: string }
export type AbuseWatchPlayResult = { ok: true; url: string; kind: 'video' | 'image' } | { ok: false; error: string }

/** Rechecked on every call: the page hiding a button is not the gate. */
async function reviewerId(): Promise<string | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return user && canOpenAbuseWatch(user) ? user.id : null
}

/** Adds a tag row. Observation only: nothing reads tags to ban, block, limit or refund. */
export async function tagAbuseWatchAccount(formData: FormData): Promise<AbuseWatchActionResult> {
  const actorId = await reviewerId()
  if (!actorId) return { ok: false, error: 'Only Abuse watch reviewers can tag accounts.' }

  const publisherId = formData.get('publisherId')
  const status = formData.get('status')
  const rawNote = formData.get('note')
  if (typeof publisherId !== 'string' || !UUID.test(publisherId)) return { ok: false, error: 'Unknown account.' }
  if (status !== 'suspected' && status !== 'cleared') return { ok: false, error: 'Pick suspected or cleared.' }
  const note = typeof rawNote === 'string' && rawNote.trim() ? rawNote.trim() : null
  if (note && note.length > MAX_NOTE) return { ok: false, error: `Keep the note under ${MAX_NOTE} characters.` }

  const service = await createServiceClient()
  const { error } = await service
    .from('abuse_watch_tags')
    .insert({ publisher_id: publisherId, status, note, tagged_by: actorId })
  if (error) return { ok: false, error: `Could not save the tag: ${error.message}` }

  revalidatePath(ABUSE_WATCH_HREF)
  return { ok: true }
}

/** A 10-minute private link to one generation's stored video or image. */
export async function abuseWatchPlayLink(kind: 'video' | 'image', id: string): Promise<AbuseWatchPlayResult> {
  if (!(await reviewerId())) return { ok: false, error: 'Only Abuse watch reviewers can play generations.' }
  if ((kind !== 'video' && kind !== 'image') || typeof id !== 'string' || !UUID.test(id)) {
    return { ok: false, error: 'Unknown generation.' }
  }

  const service = await createServiceClient()
  const { data, error } = kind === 'video'
    ? await service.from('ai_video_generations').select('video_url').eq('id', id).maybeSingle()
    : await service.from('ai_image_generations').select('image_url, storage_path').eq('id', id).maybeSingle()
  if (error) return { ok: false, error: `Could not read the generation: ${error.message}` }
  const object = data ? abuseWatchMediaObject(kind, data) : null
  if (!object) return { ok: false, error: 'No stored file for this generation.' }

  const { data: signed, error: signError } = await service.storage
    .from(object.bucket)
    .createSignedUrl(object.path, ABUSE_WATCH_PLAY_TTL_SECONDS)
  if (signError || !signed?.signedUrl) return { ok: false, error: 'Could not make a play link.' }
  return { ok: true, url: signed.signedUrl, kind }
}
