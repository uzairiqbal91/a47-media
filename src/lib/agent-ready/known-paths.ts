// ENG-2298: the first path segment of every route this app serves (src/app, route groups flattened, plus
// public/). Middleware cannot ask Next.js whether a route exists, so an agent's request whose first
// segment is not listed here is answered with a Markdown 404 directly. known-paths.test.ts reads the
// filesystem and fails when a new top-level route or public folder is missing from this list.
export const KNOWN_TOP_LEVEL_SEGMENTS: ReadonlySet<string> = new Set([
  // src/app
  '.well-known',
  'api',
  'auth',
  'dashboard',
  'e',
  'internal',
  'llms.txt',
  'mission-control',
  'oauth',
  'onboarding',
  'w',
  // src/app metadata routes
  'apple-icon.png',
  'favicon.ico',
  'icon.png',
  'manifest.webmanifest',
  'opengraph-image',
  'robots.txt',
  'sitemap.xml',
  // src/app/(marketing): these redirect home in next.config.js
  'customers',
  'for-business',
  'how-it-works',
  'investors',
  'solutions',
  // src/app/(site)
  'about-us',
  'ads',
  'contact',
  'developers',
  'mcp',
  'pricing',
  'privacy-policy',
  'showcase',
  'terms-of-service',
  // next.config.js redirect sources with no route of their own
  'about',
  'company',
  'platform',
  // public/
  'ChatGPT Image Aug 16, 2026, 05_56_50 PM.png',
  'a47-logo-seedance.png',
  'a47-logo.png',
  'brand',
  'figma-plugin',
  'fonts',
  'home',
  'icons',
  'inspiration',
  'landing',
  'marketing',
  'mission-control-demo',
  'og',
  'power-studio',
  'provider-marks',
  'sample-reels',
  'studio',
  'style-sets',
  'video-studio',
])

// Next.js and Vercel internals. A bare leading underscore is not enough: the readiness probe is /__ora-404-probe-….
const FRAMEWORK_PREFIXES = ['_next', '_vercel', '__nextjs']
// Next.js serves generated metadata images with a hash suffix (opengraph-image-abc123, icon-x1y2.png).
const HASHED_METADATA_IMAGE = /^(icon|apple-icon|opengraph-image)(-[A-Za-z0-9_]+)?(\.\w+)?$/

/**
 * True only when the path cannot match any route: its first segment is unknown. Framework paths
 * (`_next`, `_vercel`, `__nextjs…`) and the bare root never count as missing.
 */
export function isUnknownTopLevelPath(pathname: string): boolean {
  const first = pathname.split('/').find((part) => part.length > 0)
  if (!first) return false
  let segment: string
  try {
    segment = decodeURIComponent(first)
  } catch {
    return true
  }
  if (FRAMEWORK_PREFIXES.some((prefix) => segment.startsWith(prefix))) return false
  if (HASHED_METADATA_IMAGE.test(segment)) return false
  return !KNOWN_TOP_LEVEL_SEGMENTS.has(segment)
}
