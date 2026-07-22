/**
 * WordPress publishing client, ported from NewsroomOS
 * (`src/server/publishing/wordpress-service.ts` + `connector-service.ts`).
 *
 * WordPress is neither an OAuth platform nor a Post-for-Me platform: it uses a
 * site URL + username + Application Password with HTTP Basic auth against the
 * REST API (`/wp-json/wp/v2/...`), with an XML-RPC fallback for hosts that block
 * Application Passwords on REST. Server-only — credentials never reach the browser.
 */

const WORDPRESS_READ_TIMEOUT_MS = 30_000
const WORDPRESS_WRITE_TIMEOUT_MS = 60_000

export type WordPressCredentials = {
  /** Bare host, e.g. "example.com" or "blog.example.com" (scheme/trailing slash stripped). */
  siteId: string
  /** WordPress username. */
  username: string
  /** WordPress Application Password. */
  appPassword: string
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
}

export type WordPressPublishResult = {
  wordpressPostId: number | string | null
  wordpressLink: string | null
  status: 'draft' | 'publish'
  mode: 'wordpress_rest' | 'wordpress_rest_recovered' | 'wordpress_xmlrpc'
}

// ---------------------------------------------------------------------------
// Markdown → HTML
// ---------------------------------------------------------------------------

function stripLeadingH1(markdown: string): string {
  // WordPress renders the post title separately; drop a leading "# Title" so it
  // doesn't appear twice on the published page.
  return markdown.replace(/^\s*#[^#][^\n]*\n?/, '').trimStart()
}

export function markdownToHtml(markdown: string): string {
  const lines = stripLeadingH1(markdown).split('\n')
  const html: string[] = []
  let inList = false

  const inlineFormat = (text: string) =>
    text
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`(.+?)`/g, '<code>$1</code>')

  for (const raw of lines) {
    const line = raw.trimEnd()

    const heading = line.match(/^(#{1,6})\s+(.*)/)
    if (heading) {
      if (inList) { html.push('</ul>'); inList = false }
      const level = heading[1].length
      html.push(`<h${level}>${inlineFormat(heading[2])}</h${level}>`)
      continue
    }

    const listItem = line.match(/^[-*]\s+(.*)/)
    if (listItem) {
      if (!inList) { html.push('<ul>'); inList = true }
      html.push(`<li>${inlineFormat(listItem[1])}</li>`)
      continue
    }

    if (inList) { html.push('</ul>'); inList = false }

    if (line.trim() === '') {
      html.push('')
      continue
    }

    html.push(`<p>${inlineFormat(line)}</p>`)
  }

  if (inList) html.push('</ul>')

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

  // REST first.
  try {
    const response = await fetch(`https://${domain}/wp-json/wp/v2/users/me?context=edit`, {
      headers: { Authorization: basicAuthHeader(creds.username, creds.appPassword) },
      signal: AbortSignal.timeout(WORDPRESS_READ_TIMEOUT_MS),
    })
    if (response.ok) {
      const user = await response.json().catch(() => ({}))
      const displayName = typeof user?.name === 'string' ? user.name : creds.username
      return { success: true, message: `Connected to ${domain} as "${displayName}".`, displayName }
    }
    // 401/403 → credentials are wrong; don't bother with XML-RPC.
    if (response.status === 401 || response.status === 403) {
      const body = await response.json().catch(() => ({}))
      const message = typeof body?.message === 'string' ? body.message : 'Authentication failed — check the username and application password.'
      return { success: false, message }
    }
  } catch {
    // Network/timeout — fall through to XML-RPC.
  }

  // XML-RPC fallback.
  try {
    const xmlBody = `<?xml version="1.0"?>
<methodCall>
  <methodName>wp.getUsersBlogs</methodName>
  <params>
    <param><value><string>${escapeXml(creds.username)}</string></value></param>
    <param><value><string>${escapeXml(creds.appPassword)}</string></value></param>
  </params>
</methodCall>`
    const response = await fetch(`https://${domain}/xmlrpc.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      body: xmlBody,
      signal: AbortSignal.timeout(WORDPRESS_READ_TIMEOUT_MS),
    })
    const text = await response.text()
    if (response.ok && !text.includes('<fault>')) {
      return { success: true, message: `Connected to ${domain} via XML-RPC.` }
    }
    const fault = text.match(/<name>faultString<\/name>\s*<value><string>([^<]+)<\/string>/)?.[1]
      ?? text.match(/<string>([^<]+)<\/string>/)?.[1]
    return { success: false, message: fault ? `Connection failed: ${fault}` : 'Could not connect via REST or XML-RPC.' }
  } catch (error) {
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

  const res = await fetch(`https://${domain}/wp-json/wp/v2/${route}?search=${encodeURIComponent(name)}&per_page=20`, {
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
  const res = await fetch(`https://${domain}/wp-json/wp/v2/${route}`, {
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
  const res = await fetch(
    `https://${domain}/wp-json/wp/v2/${postType}?slug=${encodeURIComponent(slug)}&status=any&context=edit&per_page=1`,
    { headers: { Authorization: auth }, signal: AbortSignal.timeout(WORDPRESS_READ_TIMEOUT_MS) },
  ).catch(() => null)
  if (!res?.ok) return null
  const rows = await res.json().catch(() => [])
  return Array.isArray(rows) && rows[0] && typeof rows[0] === 'object'
    ? (rows[0] as { id?: number; link?: string })
    : null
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

  const postStatus = input.postStatus === 'publish' ? 'publish' : 'draft'
  try {
    return await publishWithRest({ ...input, siteId: domain, postStatus })
  } catch (restError) {
    const restMsg = restError instanceof Error ? restError.message : 'Unknown REST error'
    console.warn('[wordpress] REST publish failed; falling back to XML-RPC.', { domain, error: restMsg })
    return await publishWithXmlRpc({ ...input, siteId: domain, postStatus, restError: restMsg })
  }
}

async function publishWithRest(
  input: WordPressPublishInput & { siteId: string; postStatus: 'draft' | 'publish' },
): Promise<WordPressPublishResult> {
  const domain = input.siteId
  const auth = basicAuthHeader(input.username, input.appPassword)
  const postType = input.postType?.trim() || 'posts'
  const endpoint = `https://${domain}/wp-json/wp/v2/${postType}`
  const title = input.title || 'Untitled'
  const content = markdownToHtml(input.contentMarkdown || '')
  const slug = buildSeoSlug(title)

  // A timed-out create may have succeeded server-side. Recover idempotently by slug
  // before creating a duplicate.
  const existing = await findPostBySlug(domain, auth, postType, slug).catch(() => null)
  if (existing?.id) {
    return {
      wordpressPostId: existing.id,
      wordpressLink: existing.link ?? null,
      status: input.postStatus,
      mode: 'wordpress_rest_recovered',
    }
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

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(WORDPRESS_WRITE_TIMEOUT_MS),
    body: JSON.stringify({
      title,
      content,
      status: input.postStatus,
      slug,
      excerpt: input.excerpt || undefined,
      ...(input.authorId ? { author: input.authorId } : {}),
      ...(categoryIds.length > 0 ? { categories: categoryIds } : {}),
      ...(tagIds.length > 0 ? { tags: tagIds } : {}),
    }),
  })
  const result = await response.json().catch(() => ({}))

  if (!response.ok) {
    const message = typeof result?.message === 'string' ? result.message : `REST returned HTTP ${response.status}.`
    throw new Error(message)
  }

  return {
    wordpressPostId: result?.id ?? null,
    wordpressLink: result?.link ?? null,
    status: input.postStatus,
    mode: 'wordpress_rest',
  }
}

async function publishWithXmlRpc(
  input: WordPressPublishInput & { siteId: string; postStatus: 'draft' | 'publish'; restError: string },
): Promise<WordPressPublishResult> {
  const domain = input.siteId
  const title = input.title || 'Untitled'
  const content = markdownToHtml(input.contentMarkdown || '')
  const category = (input.category ?? '').trim()
  const tags = (input.tags ?? []).map((t) => t.trim()).filter(Boolean)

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
      ${termsNamesXml}
    </struct></value></param>
  </params>
</methodCall>`

  const response = await fetch(`https://${domain}/xmlrpc.php`, {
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
  }
}
