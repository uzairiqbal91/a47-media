import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ articleId: string }> }
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { articleId } = await params

  const { data, error } = await supabase
    .from('saved_articles')
    .select('id')
    .eq('user_id', user.id)
    .eq('article_id', articleId)
    .maybeSingle()

  if (error) {
    console.error('[saved-articles] GET error:', error)
    return NextResponse.json({ error: 'Failed to check saved status' }, { status: 500 })
  }

  return NextResponse.json({ saved: !!data })
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ articleId: string }> }
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { articleId } = await params

  const { error } = await supabase
    .from('saved_articles')
    .delete()
    .eq('user_id', user.id)
    .eq('article_id', articleId)

  if (error) {
    console.error('[saved-articles] DELETE error:', error)
    return NextResponse.json({ error: 'Failed to unsave article' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
