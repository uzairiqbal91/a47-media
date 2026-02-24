import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data, error } = await supabase
    .from('saved_articles')
    .select(`
      id,
      article_id,
      saved_at,
      news!saved_articles_article_id_fkey (
        news_id,
        title,
        summary,
        category,
        image_scrape_url,
        date,
        created_at,
        trending_velocity,
        "Geo region"
      )
    `)
    .eq('user_id', user.id)
    .order('saved_at', { ascending: false })

  if (error) {
    console.error('[saved-articles] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch saved articles' }, { status: 500 })
  }

  return NextResponse.json(data)
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { articleId } = await request.json()

  if (!articleId) {
    return NextResponse.json({ error: 'articleId is required' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('saved_articles')
    .insert({ user_id: user.id, article_id: articleId })
    .select()
    .single()

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ error: 'Article already saved' }, { status: 409 })
    }
    console.error('[saved-articles] POST error:', error)
    return NextResponse.json({ error: 'Failed to save article' }, { status: 500 })
  }

  return NextResponse.json(data)
}
