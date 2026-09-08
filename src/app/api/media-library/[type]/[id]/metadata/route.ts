import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { mediaTypes, type MediaType } from '@/lib/media-library/types'
const tables: Record<MediaType, string> = { image: 'ai_image_generations', video: 'ai_video_generations', voice: 'ai_voice_generations' }
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ type: string; id: string }> }) {
  const { type, id } = await params
  if (!mediaTypes.includes(type as MediaType) || !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid media type or id' }, { status: 400 })
  const body = await request.json().catch(() => null); const displayName = body?.displayName; const isFavorite = body?.isFavorite
  if ((displayName !== undefined && (typeof displayName !== 'string' || !displayName.trim() || displayName.trim().length > 120)) || (isFavorite !== undefined && typeof isFavorite !== 'boolean') || (displayName === undefined && isFavorite === undefined)) return NextResponse.json({ error: 'Invalid metadata' }, { status: 400 })
  const supabase = await createClient(); const { data: { user } } = await supabase.auth.getUser(); if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: generation } = await (supabase.from(tables[type as MediaType] as never) as any).select('id').eq('id', id).eq('publisher_id', user.id).maybeSingle()
  if (!generation) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const values: Record<string, unknown> = { publisher_id: user.id, media_type: type, generation_id: id }
  if (displayName !== undefined) values.display_name = displayName.trim(); if (isFavorite !== undefined) values.is_favorite = isFavorite
  const { data, error } = await (supabase.from('media_asset_metadata' as never) as any).upsert(values, { onConflict: 'publisher_id,media_type,generation_id' }).select('display_name,is_favorite').single()
  if (error) return NextResponse.json({ error: 'Failed to save metadata' }, { status: 500 })
  return NextResponse.json({ metadata: { displayName: data.display_name, isFavorite: data.is_favorite } })
}
