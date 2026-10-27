/**
 * Thin HTTP client for a self-hosted Postiz Public API.
 *
 * Auth is `Authorization: <apiKey>` with no Bearer prefix (Postiz Public API).
 * Base URL is `POSTIZ_BASE_URL` (e.g. `https://postiz.example.com/api/public/v1`).
 *
 * HTTP only — no Postiz source is vendored (AGPL-3.0).
 * Docs: https://docs.postiz.com/public-api/introduction
 */

import { assertPostizSelfHosted, postizApiKey, postizBaseUrl } from '@/lib/social/social-vendor'
import type { SocialPlatform } from '@/lib/social/post-helpers'

function getBaseUrl(): string {
  const base = postizBaseUrl()
  assertPostizSelfHosted(base)
  return base
}

function getApiKey(): string {
  const key = postizApiKey()
  if (!key) throw new Error('POSTIZ_API_KEY is not configured')
  return key
}

function isNonRetryable(status: number): boolean {
  return status >= 400 && status < 500 && status !== 429
}

export interface PostizError {
  status: number
  message: string
  isAuthError: boolean
}

export function extractPostizError(error: unknown): PostizError | null {
  return (error as { postizError?: PostizError } | null)?.postizError ?? null
}

export function isPostizTokenError(error: unknown): boolean {
  const err = extractPostizError(error)
  if (!err) return false
  const message = err.message.toLowerCase()
  return (
    err.isAuthError
    || message.includes('token expired')
    || message.includes('token revoked')
    || message.includes('reconnect')
  )
}

async function request<T>(
  method: string,
  path: string,
  body?: object,
  timeoutMs = 30_000,
  retry = true,
): Promise<T> {
  const maxRetries = retry ? 3 : 1
  let lastError: Error | null = null

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const headers: Record<string, string> = {
        Authorization: getApiKey(),
      }
      if (body) headers['Content-Type'] = 'application/json'

      const response = await fetch(`${getBaseUrl()}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        const message =
          (errorData as Record<string, unknown>).message
          || (errorData as Record<string, unknown>).error
          || `HTTP ${response.status}`
        const postizError: PostizError = {
          status: response.status,
          message: String(message),
          isAuthError: response.status === 401 || response.status === 403,
        }
        throw Object.assign(new Error(`Postiz API error: ${postizError.message}`), { postizError })
      }

      if (response.status === 204) return {} as T
      const text = await response.text()
      if (!text) return {} as T
      return JSON.parse(text) as T
    } catch (error) {
      lastError = error as Error
      const postizErr = (error as { postizError?: PostizError }).postizError
      if (postizErr && isNonRetryable(postizErr.status)) throw error
      if (attempt < maxRetries - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)))
      }
    }
  }

  throw lastError || new Error('Postiz API request failed')
}

export type PostizProviderIdentifier =
  | 'instagram'
  | 'instagram-standalone'
  | 'facebook'
  | 'youtube'
  | 'tiktok'
  | 'linkedin'
  | 'linkedin-page'
  | 'x'

export interface PostizIntegration {
  id: string
  name?: string
  identifier: string
  picture?: string
  disabled?: boolean
  profile?: string
  customer?: { id: string; name: string } | null
}

export interface PostizConnectUrl {
  url: string
}

export interface PostizMediaFile {
  id: string
  path: string
  name?: string
  status?: 'ready' | 'processing' | string
}

export type PostizPostState = 'QUEUE' | 'PUBLISHED' | 'ERROR' | 'DRAFT' | string

export interface PostizPost {
  id: string
  content?: string
  publishDate?: string
  releaseURL?: string | null
  state?: PostizPostState
  error?: string | null
  integration?: { id?: string; providerIdentifier?: string; name?: string }
}

export interface CreatePostizPostParams {
  integrationId: string
  providerType: string
  content: string
  images: Array<{ id: string; path: string; thumbnailTimestamp?: number }>
  settings: Record<string, unknown>
}

/** Newsroom platform → Postiz path segment for GET /social/{integration}. */
export const POSTIZ_CONNECT_IDENTIFIER: Record<SocialPlatform, string> = {
  instagram: 'instagram',
  facebook: 'facebook',
  youtube: 'youtube',
  tiktok: 'tiktok',
  linkedin: 'linkedin-page',
  x: 'x',
}

export function newsroomPlatformFromPostiz(identifier: string): SocialPlatform | null {
  const map: Record<string, SocialPlatform> = {
    instagram: 'instagram',
    'instagram-standalone': 'instagram',
    facebook: 'facebook',
    youtube: 'youtube',
    tiktok: 'tiktok',
    linkedin: 'linkedin',
    'linkedin-page': 'linkedin',
    x: 'x',
    twitter: 'x',
  }
  return map[identifier.toLowerCase()] ?? null
}

export function postizMatchesPlatform(identifier: string, platform: string): boolean {
  return newsroomPlatformFromPostiz(identifier) === platform
}

export async function getConnectUrl(platform: SocialPlatform, refreshId?: string): Promise<PostizConnectUrl> {
  const integration = POSTIZ_CONNECT_IDENTIFIER[platform]
  const query = refreshId ? `?refresh=${encodeURIComponent(refreshId)}` : ''
  return request<PostizConnectUrl>('GET', `/social/${integration}${query}`)
}

export async function listIntegrations(groupId?: string): Promise<PostizIntegration[]> {
  const query = groupId ? `?group=${encodeURIComponent(groupId)}` : ''
  const result = await request<PostizIntegration[] | { integrations?: PostizIntegration[] }>(
    'GET',
    `/integrations${query}`,
  )
  return Array.isArray(result) ? result : result.integrations ?? []
}

export async function findIntegration(integrationId: string): Promise<PostizIntegration | null> {
  const integrations = await listIntegrations()
  return integrations.find((row) => row.id === integrationId) ?? null
}

export async function deleteIntegration(integrationId: string): Promise<void> {
  await request<unknown>('DELETE', `/integrations/${encodeURIComponent(integrationId)}`)
}

export async function uploadFromUrl(url: string): Promise<PostizMediaFile> {
  return request<PostizMediaFile>('POST', '/upload-from-url', { url }, 60_000, false)
}

export async function createPost(
  params: CreatePostizPostParams,
  options?: { retry?: boolean },
): Promise<{ postId: string }> {
  const body = {
    type: 'now',
    date: new Date().toISOString(),
    shortLink: false,
    tags: [],
    posts: [
      {
        integration: { id: params.integrationId },
        value: [{ content: params.content, image: params.images }],
        settings: { __type: params.providerType, ...params.settings },
      },
    ],
  }
  const result = await request<
    Array<{ postId?: string; id?: string }> | { posts?: Array<{ postId?: string; id?: string }> }
  >('POST', '/posts', body, 60_000, options?.retry ?? false)

  const rows = Array.isArray(result) ? result : result.posts ?? []
  const postId = rows[0]?.postId ?? rows[0]?.id
  if (!postId) {
    // A 200 with no id means the post may already exist. This is indeterminate:
    // do not attach a Postiz error, or the publisher will mark the row failed
    // and a retry can create a second live post.
    throw new Error('Postiz created a post but returned no id')
  }
  return { postId }
}

export async function listPosts(startDate: Date, endDate: Date): Promise<PostizPost[]> {
  const params = new URLSearchParams({
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
  })
  const result = await request<PostizPost[] | { posts?: PostizPost[] }>('GET', `/posts?${params.toString()}`)
  return Array.isArray(result) ? result : result.posts ?? []
}

/** Postiz has no GET-by-id; list a window and pick the row. */
export async function getPost(postId: string, windowMs = 24 * 60 * 60 * 1000): Promise<PostizPost | null> {
  const end = new Date()
  const start = new Date(end.getTime() - windowMs)
  const posts = await listPosts(start, end)
  return posts.find((post) => post.id === postId) ?? null
}

/**
 * Calendar delete only. Does not remove the live Instagram / TikTok / YouTube /
 * Facebook / LinkedIn / X post (same product gap as Post for Me / ENG-147).
 */
export async function deletePost(postId: string): Promise<void> {
  await request<unknown>('DELETE', `/posts/${encodeURIComponent(postId)}`)
}
