import { createClient } from '@/lib/supabase/client'

export type ContentOutputPostStatus = 'queued' | 'uploading' | 'completed' | 'failed'
export type ContentOutputPostPlatform = 'youtube' | 'tiktok' | 'facebook' | 'linkedin' | 'x' | 'instagram' | string

export interface ContentOutputPost {
  id: string
  publisher_id: string
  content_output_id: string
  platform: ContentOutputPostPlatform
  method: 'api' | 'manual' | 'copy' | string
  status: ContentOutputPostStatus | string
  external_id: string | null
  url: string | null
  error_message: string | null
  payload: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

export async function fetchContentOutputPosts(contentOutputId: string): Promise<ContentOutputPost[]> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('content_output_posts')
    .select('*')
    .eq('content_output_id', contentOutputId)

  if (error) throw error
  return (data || []) as ContentOutputPost[]
}

export function indexPostsByPlatform(posts: ContentOutputPost[]): Record<string, ContentOutputPost> {
  return posts.reduce((acc, post) => {
    acc[post.platform] = post
    return acc
  }, {} as Record<string, ContentOutputPost>)
}

