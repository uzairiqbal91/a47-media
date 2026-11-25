import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import {
  PHOTO_EXPIRED_ERROR,
  PHOTO_SAVE_ERROR,
  finishChatPhotoUpload,
  prepareChatPhotoUpload,
  readRequestToken,
  readUploadToken,
} from '@/lib/mcp/chat-photo'
import { chatPhotoExpiredPage, chatPhotoUploadPage } from '@/lib/mcp/chat-photo-page'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'

const prepareBody = z.object({
  action: z.literal('prepare'),
  token: z.string().min(20).max(4000),
  contentType: z.string().max(100),
  fileSize: z.number().finite(),
})

const finishBody = z.object({
  action: z.literal('finish'),
  token: z.string().min(20).max(4000),
})

function html(body: string, status: number): NextResponse {
  return new NextResponse(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  })
}

function json(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

function secret(): string | null {
  const value = process.env.SUPABASE_SERVICE_ROLE_KEY
  return value && value.length >= 16 ? value : null
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const key = secret()
  const token = request.nextUrl.searchParams.get('token') ?? ''
  const drop = key ? readRequestToken(token, key) : null
  if (!drop) return html(chatPhotoExpiredPage(), 401)
  return html(chatPhotoUploadPage(token), 200)
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const key = secret()
  if (!key) return json({ message: PHOTO_SAVE_ERROR }, 500)
  const body: unknown = await request.json().catch(() => null)
  const prepare = prepareBody.safeParse(body)
  if (prepare.success) {
    const drop = readRequestToken(prepare.data.token, key)
    if (!drop) return json({ message: PHOTO_EXPIRED_ERROR }, 401)
    const denied = await forbidExternalUser(drop.publisherId, 'own_account')
    if (denied) return denied
    const ready = await prepareChatPhotoUpload(drop.publisherId, {
      contentType: prepare.data.contentType,
      fileSize: prepare.data.fileSize,
      photoId: drop.photoId,
    })
    if (!ready.ok) return json({ message: ready.message }, 400)
    return json({ signedUrl: ready.signedUrl, token: ready.token, contentType: ready.contentType }, 200)
  }
  const finish = finishBody.safeParse(body)
  if (!finish.success) return json({ message: PHOTO_SAVE_ERROR }, 400)
  const upload = readUploadToken(finish.data.token, key)
  if (!upload) return json({ message: PHOTO_EXPIRED_ERROR }, 400)
  const denied = await forbidExternalUser(upload.publisherId, 'own_account')
  if (denied) return denied
  const saved = await finishChatPhotoUpload(upload.publisherId, finish.data.token)
  if (!saved.ok) return json({ message: saved.message }, 400)
  return json({ saved: true }, 200)
}
