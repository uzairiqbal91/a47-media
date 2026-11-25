/**
 * WordPress publishing client, ported from NewsroomOS
 * (`src/server/publishing/wordpress-service.ts` + `connector-service.ts`).
 *
 * WordPress is neither an OAuth platform nor a Post-for-Me platform: it uses a
 * site URL + username + Application Password with HTTP Basic auth against the
 * REST API (`/wp-json/wp/v2/...`), with an XML-RPC fallback for hosts that block
 * Application Passwords on REST. Server-only — credentials never reach the browser.
 */

import { safeFetch, assertUrlSafeToFetch } from '@/lib/net/safe-fetch'
import { linkifyCitations } from '@/lib/content/citation-links'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import { downloadMcImage, storedPictureObject } from '@/lib/storage/stored-picture-fetch'
import sharp from 'sharp'

const WORDPRESS_READ_TIMEOUT_MS = 30_000
const WORDPRESS_WRITE_TIMEOUT_MS = 60_000
const WORDPRESS_MEDIA_TIMEOUT_MS = 120_000

export type WordPressCredentials = {
  /** Bare host, e.g. "example.com" or "blog.example.com" (scheme/trailing slash stripped). */
  siteId: string
  /** WordPress username. */
  username: string
  /** WordPress Application Password. */
  appPassword: string
}

/** A featured image ready to upload to the WordPress media library. */
export type WordPressFeaturedImage = {
  /** Raw image bytes. */
  bytes: Uint8Array
  /** Filename WordPress stores the attachment under, e.g. "story-hero.jpg". */
  filename: string
  /** MIME type, e.g. "image/jpeg" / "image/png" / "image/webp". */
  contentType: string
  altText?: string
  caption?: string
}

export type WordPressPublishInput = {
  siteId: string
  username: string
  appPassword: string
  title: string
  /** Markdown body — converted to HTML before publishing. */
  contentMarkdown: string
  postStatus?: 'draft' | 'publish'
  excerpt?: string
  category?: string
  tags?: string[]
  /** REST post type route (default "posts"). */
  postType?: string
  authorId?: number | null
  /** Featured image to upload and set as the post thumbnail. */
  featuredImage?: WordPressFeaturedImage | null
  /**
   * Also insert the image inline at the top of the body. Needed for themes that
   * don't render the featured image on single posts. Off by default to avoid a
   * double image on themes that DO render it.
   */
  inlineFeaturedImage?: boolean
  /**
   * Stable per-publish key (the content_output id). Derives a slug unique to THIS
   * output so idempotent recovery finds this post's prior attempt — never a different
   * story that slugifies the same (every non-Latin title → "post" under buildSeoSlug).
   */
  idempotencyKey?: string
}

export type WordPressPublishResult = {
  wordpressPostId: number | string | null
  wordpressLink: string | null
  status: 'draft' | 'publish'
  mode: 'wordpress_rest' | 'wordpress_rest_recovered' | 'wordpress_xmlrpc'
  /** Media library ID of the uploaded featured image, when one was attached. */
  featuredMediaId?: number | string | null
  /** Populated when the featured image upload was attempted but failed (non-fatal). */
  mediaUploadError?: string | null
}

// ---------------------------------------------------------------------------
// Markdown → HTML
// ---------------------------------------------------------------------------

function stripLeadingH1(markdown: string): string {
  // WordPress renders the post title separately; drop a leading "# Title" so it
  // doesn't appear twice on the published page.
  // Require "# " (hash + space) so only a real H1 heading is stripped — not a body line
  // that merely starts with "#" (e.g. a leading "#hashtag").
  return markdown.replace(/^\s*#\s+[^\n]*\n?/, '').trimStart()
}

export function markdownToHtml(markdown: string): string {
  // Citations first: in-text markers (⁽¹⁾) and the appended `Sources:` list are plain text in the
  // stored markdown — which is deliberate, since the publish route dedupes the footnote by exact
  // string and the claim check hashes the body it judged. Linking them HERE keeps those bytes
  // intact while the published post carries real anchors, so a crawler can see which outlet backs
  // which claim instead of a paragraph of unlinked URLs.
  const lines = stripLeadingH1(linkifyCitations(markdown)).split('\n')
  const html: string[] = []
  // Which list we are inside, if any — the sources footnote is an ORDERED list and used to fall
  // through to <p>, which is what turned the numbered citations into loose paragraphs.
  let listTag: 'ul' | 'ol' | null = null

  // Escape ambient text FIRST, then apply markdown formatting. The generated tags
  // (<strong>/<em>/<code>/<a>) are intentional; anything else the source contained
  // (`<`, `>`, `&`, `"`) is neutralised, which both blocks HTML injection into the
  // published post and stops the browser from dropping text it mis-parses as a tag.
  const inlineFormat = (text: string) =>
    escapeHtml(text)
      // Images before links: `![alt](url)` contains `[alt](url)`, so the link rule would otherwise
      // eat it. Alt may be empty (the in-body pipeline emits `![](url)`), hence `[^\]]*`.
      .replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, '<img src="$2" alt="$1" style="max-width:100%;height:auto;" />')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`(.+?)`/g, '<code>$1</code>')

  const closeList = () => {
    if (listTag) { html.push(`</${listTag}>`); listTag = null }
  }
  const openList = (tag: 'ul' | 'ol', start?: number) => {
    if (listTag === tag) return
    closeList()
    html.push(tag === 'ol' && start && start !== 1 ? `<ol start="${start}">` : `<${tag}>`)
    listTag = tag
  }

  for (const raw of lines) {
    const line = raw.trimEnd()

    const heading = line.match(/^(#{1,6})\s+(.*)/)
    if (heading) {
      closeList()
      const level = heading[1].length
      html.push(`<h${level}>${inlineFormat(heading[2])}</h${level}>`)
      continue
    }

    // A thematic break — the rule the sources footnote opens with. It used to render as a literal
    // "---" paragraph above the citations.
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      closeList()
      html.push('<hr />')
      continue
    }

    // A line that is only an image (the in-body pipeline emits `![](url)` on its own line): render a
    // full-width <figure> block rather than trapping the raw markdown inside a <p> (which showed the
    // URL as literal text). Empty alt is allowed.
    const image = line.trimStart().match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)$/)
    if (image) {
      closeList()
      html.push(
        `<figure style="margin:1.5rem 0;"><img src="${escapeXml(image[2])}" alt="${escapeXml(image[1] || 'Story image')}" style="display:block;width:100%;height:auto;max-width:100%;" /></figure>`,
      )
      continue
    }

    const listItem = line.match(/^[-*]\s+(.*)/)
    if (listItem) {
      openList('ul')
      html.push(`<li>${inlineFormat(listItem[1])}</li>`)
      continue
    }

    // Ordered list — `1. …`. The numbers come from <ol>, not from the text, so a footnote that
    // starts at 1 keeps its numbering even when WordPress's theme restyles the list.
    const orderedItem = line.match(/^(\d{1,3})[.)]\s+(.*)/)
    if (orderedItem) {
      openList('ol', Number(orderedItem[1]))
      html.push(`<li>${inlineFormat(orderedItem[2])}</li>`)
      continue
    }

    closeList()

    if (line.trim() === '') {
      html.push('')
      continue
    }

    html.push(`<p>${inlineFormat(line)}</p>`)
  }

  closeList()

  return html.join('\n')
}

export function buildSeoSlug(value: string, maximumCharacters = 55): string {
  const words = value
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)

  const selected: string[] = []
  for (const word of words) {
    const candidate = [...selected, word].join('-')
    if (candidate.length > maximumCharacters) break
    selected.push(word)
  }

  return (selected.length > 0 ? selected.join('-') : words[0]?.slice(0, maximumCharacters) ?? 'post').replace(/-+$/g, '')
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeSiteId(siteId: string): string {
  return siteId.replace(/^https?:\/\//, '').replace(/\/+$/, '').trim()
}

function basicAuthHeader(username: string, appPassword: string): string {
  return `Basic ${Buffer.from(`${username}:${appPassword}`).toString('base64')}`
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function sanitizeFilename(filename: string): string {
  return filename.replace(/[^A-Za-z0-9._-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'a47-image.jpg'
}

/** Escape HTML metacharacters in body text so raw markup in AI-generated content can't
 *  inject into the published post — and so a literal `&`/`<`/`>` isn't parsed as a tag
 *  and silently dropped on the REST path. */
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Plain-text metadata (title/excerpt/category/tag): strip HTML tags, collapse
 *  whitespace, and cap length. WordPress may store these verbatim (an Administrator
 *  application password has unfiltered_html), so tags must never survive into them. */
function sanitizePlainText(value: string, maxLength: number): string {
  return value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

/** SSRF guard: reject a WordPress host that resolves to a private/internal/metadata
 *  address before issuing any request to it (mirrors the hero-image download guard). */
async function assertWordPressHostAllowed(domain: string): Promise<void> {
  try {
    await assertUrlSafeToFetch(`https://${domain}`)
  } catch {
    throw new Error(
      'That WordPress site URL is not allowed — enter a public site address, not a private or internal host.',
    )
  }
}

/** Insert the featured image as a <figure> at the top of the HTML body (idempotent). */
function prependFeaturedImageHtml(contentHtml: string, image: WordPressFeaturedImage, imageUrl: string | null): string {
  if (!imageUrl || contentHtml.includes('a47-featured-image')) return contentHtml
  const caption = image.caption?.trim()
  const figure = [
    `<figure class="a47-featured-image" style="margin:0 0 1.5rem 0;">`,
    `<img src="${escapeXml(imageUrl)}" alt="${escapeXml(image.altText ?? 'Story image')}" style="display:block;width:100%;height:auto;max-width:100%;" />`,
    caption ? `<figcaption>${escapeXml(caption)}</figcaption>` : '',
    `</figure>`,
  ]
    .filter(Boolean)
    .join('')
  return `${figure}\n${contentHtml}`
}

// ---------------------------------------------------------------------------
// Connection test
// ---------------------------------------------------------------------------

export type WordPressTestResult =
  | { success: true; message: string; displayName?: string }
  | { success: false; message: string }

/**
 * Verify credentials against the site. Tries REST `users/me` first (Application
 * Passwords only work over REST), then XML-RPC `wp.getUsersBlogs`.
 */
export async function testWordPressConnection(creds: WordPressCredentials): Promise<WordPressTestResult> {
  const domain = normalizeSiteId(creds.siteId)
  if (!domain) return { success: false, message: 'A site URL is required.' }
  if (!creds.username || !creds.appPassword) {
    return { success: false, message: 'Both a username and an application password are required.' }
  }

  // SSRF guard: the host is user-supplied. Block private/internal/metadata targets
  // before issuing any request (the fetches below also run through safeFetch).
  try {
    await assertUrlSafeToFetch(`https://${domain}`)
  } catch {
    return {
      success: false,
      message: 'That site URL is not allowed. Enter a public WordPress site (not a private or internal address).',
    }
  }

  // REST first. A 200 alone is NOT proof — a CDN, cache, or security plugin can
  // return a 200 HTML page for /wp-json. We only trust it if the body is a real
  // WordPress user object carrying a numeric id, which the endpoint returns ONLY
  // for the authenticated current user (context=edit is 401 when anonymous).
  let restAuthFailed: string | null = null
  try {
    const response = await safeFetch(`https://${domain}/wp-json/wp/v2/users/me?context=edit`, {
      headers: { Authorization: basicAuthHeader(creds.username, creds.appPassword) },
      signal: AbortSignal.timeout(WORDPRESS_READ_TIMEOUT_MS),
    })
    if (response.ok) {
      const user = await response.json().catch(() => null)
      const userId = user && typeof user === 'object' ? (user as { id?: unknown }).id : undefined
      if (typeof userId === 'number' && userId > 0) {
        const name = (user as { name?: unknown }).name
        const displayName = typeof name === 'string' && name.trim() ? name : creds.username
        return { success: true, message: `Connected to ${domain} as "${displayName}".`, displayName }
      }
      // 200 without a real user object → the REST route is being intercepted.
      // Don't trust it; try XML-RPC, then report a clear failure.
    } else if (response.status === 401 || response.status === 403) {
      // Credentials rejected by REST. Record it, but still try XML-RPC in case the
      // host only blocks Application Passwords on REST (a real NewsroomOS case).
      const body = await response.json().catch(() => ({}))
      restAuthFailed =
        typeof body?.message === 'string'
          ? body.message
          : 'Authentication failed — check the username and application password.'
    }
    // Other statuses (404 etc.) → REST unavailable; fall through to XML-RPC.
  } catch {
    // Network/timeout — fall through to XML-RPC.
  }

  // XML-RPC fallback. Only a genuine <methodResponse> carrying blog data proves
  // authentication. A disabled xmlrpc.php that returns a 200 HTML page (or a WAF
  // challenge) has neither <fault> nor <methodResponse> — that must NOT pass.
  try {
    const xmlBody = `<?xml version="1.0"?>
<methodCall>
  <methodName>wp.getUsersBlogs</methodName>
  <params>
    <param><value><string>${escapeXml(creds.username)}</string></value></param>
    <param><value><string>${escapeXml(creds.appPassword)}</string></value></param>
  </params>
</methodCall>`
    const response = await safeFetch(`https://${domain}/xmlrpc.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      body: xmlBody,
      signal: AbortSignal.timeout(WORDPRESS_READ_TIMEOUT_MS),
    })
    const text = await response.text()
    const isXmlRpc = text.includes('<methodResponse>')
    const hasFault = text.includes('<fault>')
    // getUsersBlogs returns an array of blog structs; require a recognizable marker.
    const hasBlogData = /<name>\s*(blogid|isAdmin|xmlrpc)\s*<\/name>/i.test(text)

    if (response.ok && isXmlRpc && !hasFault && hasBlogData) {
      return { success: true, message: `Connected to ${domain} via XML-RPC.` }
    }

    if (isXmlRpc && hasFault) {
      const fault =
        text.match(/<name>faultString<\/name>\s*<value><string>([^<]+)<\/string>/)?.[1] ??
        text.match(/<string>([^<]+)<\/string>/)?.[1]
      return { success: false, message: fault ? `Connection failed: ${fault}` : 'Authentication was rejected by WordPress.' }
    }

    // REST said the credentials were wrong and XML-RPC couldn't confirm either →
    // surface the credential error, which is the actionable one.
    if (restAuthFailed) return { success: false, message: restAuthFailed }

    return {
      success: false,
      message: `Could not verify credentials on ${domain}. The REST API and XML-RPC are both unavailable or blocked (permalinks set to Plain, a security plugin, or a host firewall). This site cannot accept API publishing as configured.`,
    }
  } catch (error) {
    if (restAuthFailed) return { success: false, message: restAuthFailed }
    return {
      success: false,
      message: `Could not reach ${domain}: ${error instanceof Error ? error.message : 'unknown error'}.`,
    }
  }
}

// ---------------------------------------------------------------------------
// Term (category / tag) resolution
// ---------------------------------------------------------------------------

async function findWordPressTerm(domain: string, auth: string, route: string, name: string) {
  const wpSlug = name.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').trim()
  const nameLower = name.toLowerCase()
  const match = (term: any) => String(term?.name).toLowerCase() === nameLower || String(term?.slug).toLowerCase() === wpSlug

  const res = await safeFetch(`https://${domain}/wp-json/wp/v2/${route}?search=${encodeURIComponent(name)}&per_page=20`, {
    headers: { Authorization: auth },
    signal: AbortSignal.timeout(WORDPRESS_READ_TIMEOUT_MS),
  }).catch(() => null)
  if (res?.ok) {
    const terms = await res.json().catch(() => [])
    if (Array.isArray(terms)) {
      const found = terms.find(match)
      if (found) return found
    }
  }
  return null
}

async function createWordPressTerm(domain: string, auth: string, route: string, name: string) {
  const res = await safeFetch(`https://${domain}/wp-json/wp/v2/${route}`, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
    signal: AbortSignal.timeout(WORDPRESS_WRITE_TIMEOUT_MS),
  })
  const result = await res.json().catch(() => ({}))
  if (res.ok) return result
  if (result?.code === 'term_exists' && result?.data?.term_id) return { id: result.data.term_id }
  return null
}

async function resolveTermId(domain: string, auth: string, route: string, name: string): Promise<number | null> {
  try {
    const found = await findWordPressTerm(domain, auth, route, name)
    if (found?.id) return Number(found.id)
    const created = await createWordPressTerm(domain, auth, route, name)
    if (created?.id) return Number(created.id)
  } catch {
    // Non-fatal — publish without the term.
  }
  return null
}

async function findPostBySlug(domain: string, auth: string, postType: string, slug: string) {
  if (!slug) return null
  const res = await safeFetch(
    `https://${domain}/wp-json/wp/v2/${postType}?slug=${encodeURIComponent(slug)}&status=any&context=edit&per_page=1`,
    { headers: { Authorization: auth }, signal: AbortSignal.timeout(WORDPRESS_READ_TIMEOUT_MS) },
  ).catch(() => null)
  if (!res?.ok) return null
  const rows = await res.json().catch(() => [])
  return Array.isArray(rows) && rows[0] && typeof rows[0] === 'object'
    ? (rows[0] as { id?: number; link?: string; featured_media?: number; status?: string })
    : null
}

// ---------------------------------------------------------------------------
// Featured image / media upload
// ---------------------------------------------------------------------------

/** Upload an image to the WP media library over REST. Returns the attachment id + URL. */
async function uploadWordPressMedia(
  domain: string,
  auth: string,
  image: WordPressFeaturedImage,
  /** Caller-supplied bound; the in-body rehost passes its REMAINING budget so one slow image
   *  cannot consume the whole publish. */
  timeoutMs = WORDPRESS_MEDIA_TIMEOUT_MS,
): Promise<{ id: number; url: string | null }> {
  const endpoint = `https://${domain}/wp-json/wp/v2/media`
  const filename = sanitizeFilename(image.filename)
  const response = await safeFetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: auth,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Type': image.contentType || 'image/jpeg',
    },
    signal: AbortSignal.timeout(timeoutMs),
    body: Buffer.from(image.bytes),
  })
  const result = (await response.json().catch(() => ({}))) as Record<string, unknown>

  if (!response.ok) {
    const message = typeof result?.message === 'string' ? result.message : `Media upload returned HTTP ${response.status}.`
    throw new Error(message)
  }

  const mediaId = Number(result?.id)
  if (!Number.isInteger(mediaId) || mediaId <= 0) {
    throw new Error('WordPress media upload succeeded but returned no media ID.')
  }

  // Best-effort alt text / caption — non-fatal.
  const updatePayload: Record<string, unknown> = {}
  if (image.altText) updatePayload.alt_text = image.altText
  if (image.caption) updatePayload.caption = image.caption
  if (Object.keys(updatePayload).length > 0) {
    await safeFetch(`${endpoint}/${mediaId}`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      // Bounded by the caller's remaining budget too — this second POST is part of the same upload,
      // so letting it run the full write timeout would spend budget the caller already accounted for.
      signal: AbortSignal.timeout(Math.min(WORDPRESS_WRITE_TIMEOUT_MS, timeoutMs)),
      body: JSON.stringify(updatePayload),
    }).catch(() => null)
  }

  return { id: mediaId, url: typeof result?.source_url === 'string' ? result.source_url : null }
}

/** Upload an image over XML-RPC (`wp.uploadFile`) for hosts that block REST media writes. */
async function uploadWordPressMediaWithXmlRpc(
  domain: string,
  username: string,
  appPassword: string,
  image: WordPressFeaturedImage,
  /** Caller-supplied bound; the in-body rehost passes its REMAINING budget. */
  timeoutMs = WORDPRESS_MEDIA_TIMEOUT_MS,
): Promise<{ id: string; url: string | null }> {
  const filename = sanitizeFilename(image.filename)
  const xmlBody = `<?xml version="1.0"?>
<methodCall>
  <methodName>wp.uploadFile</methodName>
  <params>
    <param><value><int>1</int></value></param>
    <param><value><string>${escapeXml(username)}</string></value></param>
    <param><value><string>${escapeXml(appPassword)}</string></value></param>
    <param><value><struct>
      <member><name>name</name><value><string>${escapeXml(filename)}</string></value></member>
      <member><name>type</name><value><string>${escapeXml(image.contentType || 'image/jpeg')}</string></value></member>
      <member><name>bits</name><value><base64>${Buffer.from(image.bytes).toString('base64')}</base64></value></member>
      <member><name>overwrite</name><value><boolean>0</boolean></value></member>
    </struct></value></param>
  </params>
</methodCall>`

  const response = await safeFetch(`https://${domain}/xmlrpc.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml' },
    body: xmlBody,
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await response.text()

  if (!response.ok || text.includes('<fault>')) {
    const fault =
      text.match(/<name>faultString<\/name>\s*<value><string>([^<]+)<\/string>/)?.[1] ??
      text.match(/<string>([^<]+)<\/string>/)?.[1] ??
      `XML-RPC media upload returned HTTP ${response.status}.`
    throw new Error(fault)
  }

  const id =
    text.match(/<name>id<\/name>\s*<value>\s*<string>(\d+)<\/string>\s*<\/value>/)?.[1] ??
    text.match(/<name>id<\/name>\s*<value>\s*<int>(\d+)<\/int>\s*<\/value>/)?.[1] ??
    text.match(/<name>attachment_id<\/name>\s*<value>\s*<string>(\d+)<\/string>\s*<\/value>/)?.[1] ??
    text.match(/<name>attachment_id<\/name>\s*<value>\s*<int>(\d+)<\/int>\s*<\/value>/)?.[1] ??
    null
  const url = text.match(/<name>url<\/name>\s*<value>\s*<string>([^<]+)<\/string>\s*<\/value>/)?.[1] ?? null

  if (!id) throw new Error('WordPress XML-RPC media upload succeeded but returned no media ID.')
  return { id, url }
}

// ---------------------------------------------------------------------------
// In-body image rehosting
// ---------------------------------------------------------------------------

/** The configured Supabase storage host, read per call (tests set the env without a module reload). */
function supabaseStorageHost(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Is this an image WE host (our Supabase storage), i.e. one this pipeline actually produced?
 *
 * Rehosting copies bytes into the CLIENT'S live media library under the client's credentials, so it
 * is restricted to our own storage origin. A body can carry an arbitrary `![](url)` — an operator
 * edit, or a source-derived string — and uploading that into a customer's WordPress would make us a
 * fetch-and-store proxy for any third-party URL. Anything else stays hotlinked, which is the
 * strictly safer default.
 */
function isOwnStorageUrl(raw: string): boolean {
  const host = supabaseStorageHost()
  if (!host) return false
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    return u.hostname.toLowerCase() === host
  } catch {
    return false
  }
}

/**
 * Ceiling for a rehosted in-body image. Deliberately NOT `MAX_IMAGE_SIZE` (the 5 MB generic
 * download cap): in-body images are the same full-resolution 2880x2160 watermarked PNGs as the hero,
 * which measure ~10 MB, so a 5 MB bound rejects every real image and silently turns rehosting off.
 * Matches `MAX_WP_IMAGE_SIZE` in `src/lib/social/wordpress/featured-image.ts`, whose comment
 * records the same measurement for the featured image.
 */
const MAX_REHOST_IMAGE_SIZE = 30 * 1024 * 1024
/** Downscale target before upload — same as the featured-image path, so XML-RPC/base64 hosts with a
 *  tight `post_max_size` can accept it. */
const REHOST_MAX_WIDTH = 1600
const REHOST_JPEG_QUALITY = 82
/**
 * Total wall-clock allowance for uploading ALL of a post's pictures (in-body and featured), leaving
 * the rest of the 300s route budget for reading our pictures, term lookups and the post create.
 */
const REHOST_TOTAL_BUDGET_MS = 120_000
/** Don't start an image with less than this left — a near-zero slice only produces a timeout. */
const MIN_REHOST_IMAGE_MS = 10_000
/**
 * When sharp cannot process the download we fall back to the original bytes — but only if they are
 * small enough to actually upload. A 30 MB original base64'd over XML-RPC will be refused by most
 * hosts' `post_max_size`, so past this size we degrade to the hotlinked URL instead.
 */
const MAX_REHOST_FALLBACK_SIZE = 8 * 1024 * 1024

/**
 * ENG-588 — an in-body Mission Control picture (`A47` / `hero-images`) that could not be copied into
 * the client's media library. Unlike any other image, it must never stay hotlinked: those buckets are
 * going private, and the stored link would then be a broken picture in the client's live post. So the
 * publish fails with this error instead, before the post is created. `stage` says whose side failed:
 * only a WordPress `upload` failure is worth the XML-RPC fallback; our own `read` (or the spent
 * `budget`) would fail the same way there.
 */
export class InBodyPictureRehostError extends Error {
  constructor(
    message: string,
    readonly stage: 'read' | 'upload' | 'budget',
  ) {
    super(message)
    this.name = 'InBodyPictureRehostError'
  }
}

/** The image's bytes: a stored Mission Control picture through the service client (never its public
 *  link, which dies when the buckets go private), anything else over safeFetch, which re-runs the
 *  SSRF guard on every redirect hop. Null on any failure, or when a stored object is not a picture. */
async function downloadForRehost(url: string, timeoutMs: number): Promise<{ original: Buffer; contentType: string; stored: boolean } | null> {
  const object = storedPictureObject(url)
  if (object) {
    const downloaded = await downloadMcImage(object, { timeoutMs, maxBytes: MAX_REHOST_IMAGE_SIZE })
    if (!downloaded || !downloaded.mime.startsWith('image/')) return null
    return { original: downloaded.bytes, contentType: downloaded.mime, stored: true }
  }
  const res = await safeFetch(url, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) return null
  const contentType = (res.headers.get('content-type') || '').split(';')[0].trim() || 'image/png'
  if (!contentType.startsWith('image/')) return null
  // Bound the download. A declared Content-Length is a cheap early reject, but a server can lie
  // about it (or omit it), so the buffered length is re-checked — the authoritative bound.
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_REHOST_IMAGE_SIZE) return null
  const original = Buffer.from(await res.arrayBuffer())
  if (original.length === 0 || original.length > MAX_REHOST_IMAGE_SIZE) return null
  return { original, contentType, stored: false }
}

/** Download one of our images so it can be re-uploaded into the WP media library. Returns null on
 *  any failure (bad status, non-image, empty or oversized body); the caller decides what that means. */
async function fetchImageForRehost(url: string, timeoutMs = WORDPRESS_MEDIA_TIMEOUT_MS): Promise<WordPressFeaturedImage | null> {
  try {
    const downloaded = await downloadForRehost(url, timeoutMs)
    if (!downloaded) return null
    const { original, contentType, stored } = downloaded

    const tail = url.split('?')[0].split('/').filter(Boolean).pop() || 'body-image.png'
    // Downscale + recompress exactly as the featured-image path does. Falls back to the original
    // bytes when sharp can't process the input (an unusual format), matching that sibling.
    try {
      const jpeg = await sharp(original)
        .rotate()
        .resize({ width: REHOST_MAX_WIDTH, withoutEnlargement: true })
        .jpeg({ quality: REHOST_JPEG_QUALITY, mozjpeg: true })
        .toBuffer()
      return {
        bytes: new Uint8Array(jpeg),
        filename: sanitizeFilename(tail.replace(/\.[a-z0-9]+$/i, '') + '.jpg'),
        contentType: 'image/jpeg',
        altText: 'Story image',
      }
    } catch {
      // Our pipeline only stores pictures sharp can read: a stored object it cannot is not one.
      if (stored || original.length > MAX_REHOST_FALLBACK_SIZE) return null
      return { bytes: new Uint8Array(original), filename: sanitizeFilename(tail), contentType, altText: 'Story image' }
    }
  } catch {
    return null
  }
}

/** The in-body image URLs a rehost copies: images WE host, never one already on the client's site. */
function rehostCandidates(html: string, domain: string): string[] {
  const wpHost = (() => {
    try {
      return new URL(`https://${domain}`).hostname.toLowerCase()
    } catch {
      return domain.toLowerCase()
    }
  })()
  /** Already on the client's own site? Compare parsed hostnames — a substring test on the bare domain
   *  both misses `sub.example.com` and wrongly skips `example.com.attacker.net`. */
  const isOnWpHost = (raw: string): boolean => {
    try {
      const host = new URL(raw).hostname.toLowerCase()
      return host === wpHost || host.endsWith(`.${wpHost}`)
    } catch {
      return false
    }
  }

  const urls = new Set<string>()
  const re = /<img\b[^>]*?\ssrc="([^"]+)"/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const raw = m[1].replace(/&amp;/g, '&')
    // Only images WE host, and never one already on the client's site (e.g. an inlined featured image).
    if (isOwnStorageUrl(raw) && !isOnWpHost(raw)) urls.add(raw)
  }
  return Array.from(urls)
}

/**
 * ENG-2375 — every picture of ours the publish will read out of this article, found the way the publish finds
 * them, so the route can check whose they are before anything is downloaded.
 */
export function articlePictureUrls(contentMarkdown: string): string[] {
  // As `publishToWordPress` renders it. No site to leave out: every picture of ours is checked.
  return rehostCandidates(markdownToHtml(durableDisplayLinks(contentMarkdown)), '')
}

/** Rewrite the `src` ATTRIBUTE only, in both the raw and HTML-escaped (`&amp;`) spellings that can
 *  appear in the markup. A bare global string replace also rewrote the URL where it appeared as
 *  ordinary article text or in an `href`, silently editing prose the author wrote. */
function rewriteImageSrc(html: string, url: string, hostedUrl: string): string {
  let out = html
  for (const spelling of Array.from(new Set([url, url.replace(/&/g, '&amp;')]))) {
    out = out.split(`src="${spelling}"`).join(`src="${escapeXml(hostedUrl)}"`)
  }
  return out
}

/** Total time for reading every in-body Mission Control picture up front, before anything uploads. */
const READ_AHEAD_BUDGET_MS = 60_000

/**
 * ENG-588 — read and shrink every in-body Mission Control picture BEFORE anything is uploaded to the
 * client's site, so a picture we cannot read fails the publish with nothing left behind in their
 * media library (no featured picture orphaned by each retry), and an XML-RPC fallback never reads
 * it twice. Throws {@link InBodyPictureRehostError} (`read` or `budget`).
 */
async function readMissionControlPictures(html: string, domain: string): Promise<Map<string, WordPressFeaturedImage>> {
  const prepared = new Map<string, WordPressFeaturedImage>()
  const urls = rehostCandidates(html, domain)
  const deadline = Date.now() + READ_AHEAD_BUDGET_MS
  for (const [i, url] of urls.entries()) {
    if (!storedPictureObject(url)) continue
    const which = `article picture ${i + 1} of ${urls.length}`
    const remaining = deadline - Date.now()
    if (remaining < MIN_REHOST_IMAGE_MS) {
      throw new InBodyPictureRehostError(`WordPress post not created: ran out of time reading ${which} from our storage. Try again.`, 'budget')
    }
    const image = await fetchImageForRehost(url, Math.min(WORDPRESS_MEDIA_TIMEOUT_MS, remaining))
    if (!image) throw new InBodyPictureRehostError(`WordPress post not created: ${which} could not be read from our storage. Try again.`, 'read')
    prepared.set(url, image)
  }
  return prepared
}

/**
 * Rehost every off-site in-body `<img>` into the WordPress media library so the published post is
 * self-contained rather than hotlinking our CDN. Each distinct external image URL is downloaded,
 * uploaded via `upload`, and its every occurrence in the HTML rewritten to the returned WP URL.
 *
 * A Mission Control picture (`A47` / `hero-images`) that can't be read, uploaded or reached in time
 * throws {@link InBodyPictureRehostError}: left hotlinked it would be a broken picture in the
 * client's live post once those buckets go private (ENG-588), and dropping it silently would publish
 * an article that differs from the approved one. Any other image of ours that fails keeps its
 * original URL — non-fatal, as before.
 */
export async function rehostInBodyImages(
  html: string,
  domain: string,
  upload: (image: WordPressFeaturedImage, timeoutMs: number) => Promise<string | null>,
  /**
   * Shared epoch-ms deadline for ALL rehosting in this publish. Passed in by `publishToWordPress` so
   * the REST attempt and its XML-RPC fallback spend ONE allowance between them rather than a fresh
   * budget each. Defaults to a full budget from now for direct callers.
   */
  deadline = Date.now() + REHOST_TOTAL_BUDGET_MS,
  options: {
    /** Pictures already read and shrunk (`readMissionControlPictures`): uploaded without a download. */
    prepared?: ReadonlyMap<string, WordPressFeaturedImage>
    /** Pictures this publish already put in the site's media library (URL → its WordPress link),
     *  reused rather than uploaded twice, and filled in by every upload here. */
    hosted?: Map<string, string>
  } = {},
): Promise<string> {
  const urls = rehostCandidates(html, domain)
  if (urls.length === 0) return html

  // Aggregate deadline across ALL images. Each one is individually bounded at up to
  // 2 x WORDPRESS_MEDIA_TIMEOUT_MS (download + upload), and there can be up to 7 in a story, which
  // far exceeds the route's own 300s ceiling — whose comment says it exists precisely so a slow host
  // cannot get the function killed mid-publish and strand the `try_claim_post_upload` row at
  // 'uploading'. Rehosting is a nice-to-have, so it yields: once the budget is spent the remaining
  // images keep their original URLs (hotlinked, exactly the pre-feature behaviour) and the post
  // still publishes.
  //
  // The remaining budget is threaded INTO each call, not merely checked before it. Checking the
  // clock between awaits bounds when work STARTS, not how long it runs — an image begun just under
  // the deadline could still burn its own full 240s and blow the very ceiling this protects.
  let out = html
  let skipped = 0
  for (const [i, url] of urls.entries()) {
    const already = options.hosted?.get(url)
    if (already) {
      out = rewriteImageSrc(out, url, already)
      continue
    }
    // A Mission Control picture may never stay hotlinked (see the doc comment): its failures throw.
    const mustRehost = storedPictureObject(url) !== null
    const which = `article picture ${i + 1} of ${urls.length}`
    const remaining = deadline - Date.now()
    // Don't start an image we cannot plausibly finish; a near-zero slice just fails as a timeout.
    if (remaining < MIN_REHOST_IMAGE_MS) {
      if (mustRehost) throw new InBodyPictureRehostError(`WordPress post not created: ran out of time copying ${which} into the site's media library. Try again.`, 'budget')
      skipped++
      continue
    }
    const slice = Math.min(WORDPRESS_MEDIA_TIMEOUT_MS, remaining)
    const image = options.prepared?.get(url) ?? await fetchImageForRehost(url, slice)
    if (!image) {
      if (mustRehost) throw new InBodyPictureRehostError(`WordPress post not created: ${which} could not be read from our storage. Try again.`, 'read')
      continue
    }
    // The download may itself have consumed the rest of the window. Don't start an upload we cannot
    // finish — a sub-floor POST just burns the connection and fails as a timeout.
    const uploadRemaining = deadline - Date.now()
    if (uploadRemaining < MIN_REHOST_IMAGE_MS) {
      if (mustRehost) throw new InBodyPictureRehostError(`WordPress post not created: ran out of time copying ${which} into the site's media library. Try again.`, 'budget')
      skipped++
      continue
    }
    let hostedUrl: string | null = null
    let uploadError: string | null = null
    try {
      hostedUrl = await upload(image, Math.min(WORDPRESS_MEDIA_TIMEOUT_MS, uploadRemaining))
    } catch (error) {
      uploadError = (error instanceof Error ? error.message : String(error)).slice(0, 200)
      console.warn('[wordpress] in-body image upload failed.', { domain, error: uploadError })
    }
    if (!hostedUrl) {
      if (mustRehost) {
        throw new InBodyPictureRehostError(
          uploadError
            ? `WordPress post not created: the site did not accept ${which} (${uploadError}).`
            : `WordPress post not created: the site took ${which} but returned no link for it.`,
          'upload',
        )
      }
      continue
    }
    options.hosted?.set(url, hostedUrl)
    out = rewriteImageSrc(out, url, hostedUrl)
  }
  if (skipped > 0) {
    console.warn('[wordpress] in-body image rehost budget spent; leaving remaining images hotlinked.', {
      domain,
      skipped,
      total: urls.length,
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Publish
// ---------------------------------------------------------------------------

export async function publishToWordPress(input: WordPressPublishInput): Promise<WordPressPublishResult> {
  const domain = normalizeSiteId(input.siteId)
  if (!domain) throw new Error('WordPress site URL is missing.')
  if (!input.username || !input.appPassword) {
    throw new Error('WordPress username and application password are required.')
  }

  // SSRF guard: the site host is client-controlled. Reject private/internal/metadata
  // targets up front (each fetch below also runs through safeFetch, re-validating
  // every redirect hop).
  await assertWordPressHostAllowed(domain)

  // Plain-text metadata can be stored verbatim by WordPress (an admin app-password has
  // unfiltered_html), so strip any HTML from title/excerpt/category/tags. The body is
  // handled by markdownToHtml, which escapes ambient text.
  const sanitized: WordPressPublishInput = {
    ...input,
    siteId: domain,
    title: sanitizePlainText(input.title || 'Untitled', 300),
    excerpt: input.excerpt ? sanitizePlainText(input.excerpt, 500) : input.excerpt,
    category: input.category ? sanitizePlainText(input.category, 100) : input.category,
    tags: input.tags?.map((t) => sanitizePlainText(t, 80)).filter(Boolean),
  }

  // ENG-588 — a signed `A47` / `hero-images` link must never reach the client's site (it dies within
  // the hour). The body is built from stored rows, so there should be none; this is the backstop.
  // A stored link that remains is a Mission Control picture, which the rehost copies or refuses.
  sanitized.contentMarkdown = durableDisplayLinks(sanitized.contentMarkdown)

  const postStatus = sanitized.postStatus === 'publish' ? 'publish' : 'draft'
  // Our in-body pictures are read before anything reaches the site: a read failure uploads nothing.
  const media: PublishMedia = {
    prepared: await readMissionControlPictures(markdownToHtml(sanitized.contentMarkdown || ''), domain),
    hostedInBody: new Map(),
    featured: null,
    deadline: null,
  }
  try {
    return await publishWithRest({ ...sanitized, siteId: domain, postStatus, media })
  } catch (restError) {
    // The shared upload budget is spent (or our own picture could not be read): XML-RPC would fail
    // the same way. Media REST already uploaded is in `media` and is reused there, never re-uploaded.
    if (restError instanceof InBodyPictureRehostError && restError.stage !== 'upload') throw restError
    const restMsg = restError instanceof Error ? restError.message : 'Unknown REST error'
    console.warn('[wordpress] REST publish failed; falling back to XML-RPC.', { domain, error: restMsg })
    return await publishWithXmlRpc({ ...sanitized, siteId: domain, postStatus, restError: restMsg, media })
  }
}

/**
 * What one publish shares between its REST attempt and the XML-RPC fallback, so the fallback never
 * re-reads our pictures or re-uploads what REST already put in the site's media library (ENG-588).
 */
type PublishMedia = {
  /** In-body Mission Control pictures, read and shrunk before anything was uploaded. */
  prepared: ReadonlyMap<string, WordPressFeaturedImage>
  /** In-body image URL → its copy in the site's media library. */
  hostedInBody: Map<string, string>
  /** The featured picture's attachment, once uploaded. */
  featured: { id: number | string; url: string | null } | null
  /**
   * ONE upload allowance (epoch ms) for the whole publish, in-body and featured pictures alike. Set at
   * the first upload, after our reads and the slug lookup, and shared with the XML-RPC fallback:
   * two full budgets back to back would blow the route's 300s ceiling on their own.
   */
  deadline: number | null
}

function uploadDeadline(media: PublishMedia): number {
  media.deadline ??= Date.now() + REHOST_TOTAL_BUDGET_MS
  return media.deadline
}

/**
 * Upload the featured picture within the shared allowance, or reuse the one already uploaded.
 * Non-fatal: returns why it is missing. Runs AFTER the in-body pictures, so a publish that fails on
 * one of those leaves no featured picture behind in the site's media library.
 */
async function placeFeaturedImage(
  media: PublishMedia,
  image: WordPressFeaturedImage | null | undefined,
  upload: (image: WordPressFeaturedImage, timeoutMs: number) => Promise<{ id: number | string; url: string | null }>,
  fallbackMessage: string,
): Promise<string | null> {
  if (!image || media.featured) return null
  const remaining = uploadDeadline(media) - Date.now()
  if (remaining < MIN_REHOST_IMAGE_MS) return 'Ran out of time uploading the featured picture.'
  try {
    media.featured = await upload(image, Math.min(WORDPRESS_MEDIA_TIMEOUT_MS, remaining))
    return null
  } catch (error) {
    return error instanceof Error ? error.message : fallbackMessage
  }
}

async function publishWithRest(
  input: WordPressPublishInput & { siteId: string; postStatus: 'draft' | 'publish'; media: PublishMedia },
): Promise<WordPressPublishResult> {
  const domain = input.siteId
  const auth = basicAuthHeader(input.username, input.appPassword)
  const postType = input.postType?.trim() || 'posts'
  const endpoint = `https://${domain}/wp-json/wp/v2/${postType}`
  const title = input.title || 'Untitled'
  let content = markdownToHtml(input.contentMarkdown || '')
  // Per-output-unique slug: append a short stable suffix from the idempotency key so
  // recovery matches only THIS output's prior post — never a different story that
  // slugifies the same (every non-Latin title collapses to "post" under buildSeoSlug).
  const baseSlug = buildSeoSlug(title)
  const slug = input.idempotencyKey
    ? `${baseSlug}-${input.idempotencyKey.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase()}`
    : baseSlug

  // Recover idempotently by slug BEFORE uploading media or creating a post — a
  // timed-out create may have succeeded server-side, and re-running must not
  // upload a duplicate image or create a duplicate post.
  const existing = await findPostBySlug(domain, auth, postType, slug).catch(() => null)
  if (existing?.id) {
    // The recovered post may sit at a different status than requested (e.g. a prior
    // attempt left a draft, now re-published as 'publish'). Reconcile it so we never
    // report "published" while the post is actually still a draft.
    let recoveredLink = existing.link ?? null
    if (existing.status && existing.status !== input.postStatus) {
      try {
        const patch = await safeFetch(`${endpoint}/${existing.id}`, {
          method: 'POST',
          headers: { Authorization: auth, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(WORDPRESS_WRITE_TIMEOUT_MS),
          body: JSON.stringify({ status: input.postStatus }),
        })
        const patched = (await patch.json().catch(() => ({}))) as { link?: string }
        if (patch.ok && typeof patched.link === 'string') recoveredLink = patched.link
      } catch {
        // Non-fatal — return the recovered post as-is.
      }
    }
    return {
      wordpressPostId: existing.id,
      wordpressLink: recoveredLink,
      status: input.postStatus,
      mode: 'wordpress_rest_recovered',
      featuredMediaId: existing.featured_media ?? null,
    }
  }

  // Rehost the in-body article images (the ceil(words/200) images) from our CDN into the WP media
  // library so the post is self-contained. Runs after the slug-recovery early-return, so a retry
  // that recovers an existing post never re-uploads them, and BEFORE the featured picture, so a
  // publish refused here leaves no featured picture behind.
  const { media } = input
  content = await rehostInBodyImages(
    content,
    domain,
    async (img, timeoutMs) => {
      const up = await uploadWordPressMedia(domain, auth, img, timeoutMs)
      return up.url
    },
    uploadDeadline(media),
    { prepared: media.prepared, hosted: media.hostedInBody },
  )

  // Upload the featured image so we can set featured_media on create. A failed
  // upload is non-fatal — the post still publishes without the image.
  const mediaUploadError = await placeFeaturedImage(
    media,
    input.featuredImage,
    (img, timeoutMs) => uploadWordPressMedia(domain, auth, img, timeoutMs),
    'Media upload failed.',
  )
  if (mediaUploadError) {
    console.warn('[wordpress] featured image upload failed; publishing without it.', { domain, error: mediaUploadError })
  }
  const featuredMediaId = media.featured?.id ?? null
  if (input.featuredImage && input.inlineFeaturedImage && media.featured?.url) {
    content = prependFeaturedImageHtml(content, input.featuredImage, media.featured.url)
  }

  const categoryIds: number[] = []
  if (input.category && input.category.trim() && input.category !== 'Uncategorized') {
    const id = await resolveTermId(domain, auth, 'categories', input.category.trim())
    if (id) categoryIds.push(id)
  }

  const tagIds: number[] = []
  for (const tag of Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))).slice(0, 8)) {
    const id = await resolveTermId(domain, auth, 'tags', tag)
    if (id) tagIds.push(id)
  }

  const response = await safeFetch(endpoint, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(WORDPRESS_WRITE_TIMEOUT_MS),
    body: JSON.stringify({
      title,
      content,
      status: input.postStatus,
      slug,
      excerpt: input.excerpt || undefined,
      // Set the featured image unless it was inlined into the body (which would
      // double it on themes that render the featured image at the top).
      ...(featuredMediaId && !input.inlineFeaturedImage ? { featured_media: featuredMediaId } : {}),
      ...(input.authorId ? { author: input.authorId } : {}),
      ...(categoryIds.length > 0 ? { categories: categoryIds } : {}),
      ...(tagIds.length > 0 ? { tags: tagIds } : {}),
    }),
  })
  const rawText = await response.text()
  let result: Record<string, unknown> = {}
  try {
    result = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {}
  } catch {
    result = {}
  }

  if (!response.ok) {
    // A WordPress REST error is JSON with { code, message }. If the body is not
    // that (e.g. an HTML 404/403 page), the create is being blocked upstream —
    // a security plugin, a host firewall, or a WordPress.com-style site that
    // doesn't expose authenticated REST writes.
    const wpMessage = typeof result?.message === 'string' ? (result.message as string) : ''
    const wpCode = typeof result?.code === 'string' ? (result.code as string) : ''
    let message: string
    if (wpMessage) {
      message = `${wpMessage}${wpCode ? ` [${wpCode}]` : ''}`
    } else {
      // Do NOT echo the raw response body — the site host is client-controlled, so
      // reflecting its response back to the caller would be an SSRF read primitive.
      message = `POST /wp-json/wp/v2/${postType} returned HTTP ${response.status} without a WordPress error body — the site is blocking authenticated REST writes (security plugin, host firewall, or a WordPress.com site without REST write access).`
    }
    throw new Error(message)
  }

  return {
    wordpressPostId: (result?.id as number | string | null | undefined) ?? null,
    wordpressLink: (result?.link as string | null | undefined) ?? null,
    status: input.postStatus,
    mode: 'wordpress_rest',
    featuredMediaId,
    mediaUploadError,
  }
}

async function publishWithXmlRpc(
  input: WordPressPublishInput & {
    siteId: string
    postStatus: 'draft' | 'publish'
    restError: string
    media: PublishMedia
  },
): Promise<WordPressPublishResult> {
  const domain = input.siteId
  const title = input.title || 'Untitled'
  let content = markdownToHtml(input.contentMarkdown || '')
  const category = (input.category ?? '').trim()
  const tags = (input.tags ?? []).map((t) => t.trim()).filter(Boolean)

  // Rehost in-body article images into the WP media library over XML-RPC too (REST media writes may
  // be blocked for the same reason we're on this path). Pictures the REST attempt already uploaded
  // are reused, not uploaded again. In-body first, as on REST.
  const { media } = input
  content = await rehostInBodyImages(
    content,
    domain,
    async (img, timeoutMs) => {
      const up = await uploadWordPressMediaWithXmlRpc(domain, input.username, input.appPassword, img, timeoutMs)
      return up.url
    },
    uploadDeadline(media),
    { prepared: media.prepared, hosted: media.hostedInBody },
  )

  // The featured image over XML-RPC too, unless REST already uploaded it. Non-fatal on failure.
  const mediaUploadError = await placeFeaturedImage(
    media,
    input.featuredImage,
    (img, timeoutMs) => uploadWordPressMediaWithXmlRpc(domain, input.username, input.appPassword, img, timeoutMs),
    'XML-RPC media upload failed.',
  )
  if (mediaUploadError) {
    console.warn('[wordpress] XML-RPC featured image upload failed; publishing without it.', { domain, error: mediaUploadError })
  }
  const featuredMediaId = media.featured ? String(media.featured.id) : null
  if (input.featuredImage && input.inlineFeaturedImage && media.featured?.url) {
    content = prependFeaturedImageHtml(content, input.featuredImage, media.featured.url)
  }

  const thumbnailXml =
    featuredMediaId && !input.inlineFeaturedImage
      ? `<member><name>post_thumbnail</name><value><int>${escapeXml(featuredMediaId)}</int></value></member>`
      : ''

  const termsNamesXml = (() => {
    if (!category && tags.length === 0) return ''
    const categoryXml = category
      ? `<member><name>category</name><value><array><data><value><string>${escapeXml(category)}</string></value></data></array></value></member>`
      : ''
    const tagsXml = tags.length
      ? `<member><name>post_tag</name><value><array><data>${tags.map((t) => `<value><string>${escapeXml(t)}</string></value>`).join('')}</data></array></value></member>`
      : ''
    return `<member><name>terms_names</name><value><struct>${categoryXml}${tagsXml}</struct></value></member>`
  })()

  const xmlBody = `<?xml version="1.0"?>
<methodCall>
  <methodName>wp.newPost</methodName>
  <params>
    <param><value><int>1</int></value></param>
    <param><value><string>${escapeXml(input.username)}</string></value></param>
    <param><value><string>${escapeXml(input.appPassword)}</string></value></param>
    <param><value><struct>
      <member><name>post_title</name><value><string>${escapeXml(title)}</string></value></member>
      <member><name>post_content</name><value><string>${escapeXml(content)}</string></value></member>
      <member><name>post_status</name><value><string>${input.postStatus}</string></value></member>
      ${input.excerpt ? `<member><name>post_excerpt</name><value><string>${escapeXml(input.excerpt)}</string></value></member>` : ''}
      ${thumbnailXml}
      ${termsNamesXml}
    </struct></value></param>
  </params>
</methodCall>`

  const response = await safeFetch(`https://${domain}/xmlrpc.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml' },
    body: xmlBody,
    signal: AbortSignal.timeout(WORDPRESS_WRITE_TIMEOUT_MS),
  })
  const text = await response.text()

  if (!response.ok || text.includes('<fault>')) {
    const fault = text.match(/<name>faultString<\/name>\s*<value><string>([^<]+)<\/string>/)?.[1]
      ?? text.match(/<string>([^<]+)<\/string>/)?.[1]
      ?? `XML-RPC returned HTTP ${response.status}.`
    throw new Error(`WordPress publish failed. REST: ${input.restError}. XML-RPC: ${fault}`)
  }

  const postId =
    text.match(/<value>\s*<int>(\d+)<\/int>\s*<\/value>/)?.[1]
    ?? text.match(/<value>\s*<i4>(\d+)<\/i4>\s*<\/value>/)?.[1]
    ?? text.match(/<value>\s*<string>(\d+)<\/string>\s*<\/value>/)?.[1]
    ?? null

  if (!postId) throw new Error('WordPress XML-RPC reported success but returned no post ID.')

  return {
    wordpressPostId: postId,
    wordpressLink: null,
    status: input.postStatus,
    mode: 'wordpress_xmlrpc',
    featuredMediaId,
    mediaUploadError,
  }
}
