// ENG-2298: which paths cannot exist, so an agent asking for Markdown gets a Markdown 404. Middleware cannot
// ask Next.js whether a route exists, so this file lists them. known-paths.test.ts walks src/app and fails
// when a page or route is added, removed or made dynamic without updating this file.

/**
 * Sections whose routes take ids (`[workspaceId]`, `[slug]`, catch-alls) or answer their own 404s. Any path
 * under them may be real, so it is never called missing here.
 */
export const OPEN_SECTIONS: ReadonlySet<string> = new Set(['.well-known', 'api', 'dashboard', 'e', 'mission-control', 'w'])

/** Every page and route outside OPEN_SECTIONS, route groups flattened. */
export const KNOWN_ROUTES: ReadonlySet<string> = new Set([
  '/',
  '/about-us',
  '/ads',
  '/agent-markdown',
  '/auth/callback',
  '/auth/forgot-password',
  '/auth/login',
  '/auth/recovery-callback',
  '/auth/reset-password',
  '/auth/sign-up',
  '/contact',
  '/customers',
  '/developers',
  '/for-business',
  '/how-it-works',
  '/how-it-works/editorial',
  '/how-it-works/verify',
  '/internal/design-system',
  '/internal/portfolio',
  '/investors',
  '/llms.txt',
  '/mcp',
  '/oauth/mcp/authorize',
  '/oauth/mcp/consent',
  '/oauth/mcp/register',
  '/oauth/mcp/token',
  '/onboarding',
  '/pricing',
  '/privacy-policy',
  '/showcase',
  '/solutions/financial-trade',
  '/solutions/news-publishing',
  '/solutions/ott-streaming',
  '/terms-of-service',
  // Metadata routes from src/app (manifest.ts, robots.ts, sitemap.ts, opengraph-image.tsx).
  '/manifest.webmanifest',
  '/opengraph-image',
  '/robots.txt',
  '/sitemap.xml',
])

// Next.js and Vercel internals. A bare leading underscore is not enough: the readiness probe is /__ora-404-probe-….
const FRAMEWORK_PREFIXES = ['_next', '_vercel', '__nextjs']
// Next.js serves generated metadata images with a hash suffix (opengraph-image-abc123, icon-x1y2.png).
const HASHED_METADATA_IMAGE = /^(icon|apple-icon|opengraph-image)(-[A-Za-z0-9_]+)?(\.\w+)?$/
// A last segment with an extension may be a file in public/ (every file there has one; tested).
const FILE_NAME = /\.[A-Za-z0-9]+$/

/**
 * True only when no route or public file can answer this path. Open sections, framework paths, files and
 * the root never count as missing; they keep their usual responses.
 */
export function isMissingPath(pathname: string): boolean {
  let segments: string[]
  try {
    segments = pathname.split('/').filter((part) => part.length > 0).map((part) => decodeURIComponent(part))
  } catch {
    return true
  }
  if (segments.length === 0) return false
  const [first] = segments
  if (OPEN_SECTIONS.has(first)) return false
  if (FRAMEWORK_PREFIXES.some((prefix) => first.startsWith(prefix))) return false
  if (HASHED_METADATA_IMAGE.test(first)) return false
  if (FILE_NAME.test(segments[segments.length - 1])) return false
  return !KNOWN_ROUTES.has(`/${segments.join('/')}`)
}
