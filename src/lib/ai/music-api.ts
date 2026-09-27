import 'server-only'
import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { Database } from '@/types/database'
import { getMusicFeature } from './music-feature'
import { serializePublicMusic } from './music-model'

export type MusicRow = Database['public']['Tables']['music_generations']['Row']

export class MusicRequestError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

export function musicResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export function musicError(error: unknown) {
  return error instanceof MusicRequestError
    ? musicResponse({ error: error.message }, error.status)
    : musicResponse({ error: 'Could not process Music. Please try again.' }, 500)
}

export async function musicActor(requireFeature = false) {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) throw new MusicRequestError('Unauthorized', 401)
  if (requireFeature && !getMusicFeature(user.id)) throw new MusicRequestError('Not found', 404)
  return user
}

export async function publicMusic(service: Awaited<ReturnType<typeof createServiceClient>>,
  userId: string, row: MusicRow) {
  if (row.publisher_id !== userId) throw new MusicRequestError('Not found', 404)
  const expectedPath = `${userId}/music/${row.id}/output.mp3`
  let outputUrl: string | null = null
  if (row.status === 'completed' && row.output_path === expectedPath) {
    const { data, error } = await service.storage.from('audio-scenes').createSignedUrl(expectedPath, 900)
    if (!error) outputUrl = data?.signedUrl ?? null
  }
  return serializePublicMusic(row, outputUrl)
}
