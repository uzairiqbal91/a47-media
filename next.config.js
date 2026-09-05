const { withWorkflow } = require('workflow/next')

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false, // Disabled to prevent double-calling effects during angle generation
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '**' },
      { protocol: 'http', hostname: '**' },
    ],
  },
  env: {
    NEXT_PUBLIC_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
  },
  serverExternalPackages: [
    'jszip',
    'mammoth',
    '@volcengine/tos-sdk',
    '@vercel/oidc',
    // Tesseract launches its Node worker from a package-relative script. Bundling rewrites
    // __dirname to .next/dev and leaves worker_threads pointing at a file that does not exist.
    'tesseract.js',
    'tesseract.js-core',
    // ENG-535: `ffmpeg-static` is a 48KB shim whose whole job is to resolve a ~78MB native binary
    // sitting NEXT TO its own index.js via `__dirname`. Bundling it rewrites `__dirname` into
    // `.next/` and the resolved path points at a file that was never copied there — the same shape
    // as the tesseract note above. Kept external so the require reaches the real package directory.
    'ffmpeg-static',
  ],
  /**
   * ENG-535 — the ffmpeg binary, named for the routes that will shell out to it.
   *
   * MEASURED on Next 16.2.6 (2026-09-05), by building a throwaway
   * `/api/cron/editorial-sweep/route.ts` that imports the compositor and reading its
   * `.next/server/app/api/cron/editorial-sweep/route.js.nft.json`:
   *
   *  - WITH these entries and WITHOUT them, the traced file list is IDENTICAL (184 files, the same
   *    ten `node_modules/ffmpeg-static/*` entries INCLUDING `ffmpeg`, the 78MB binary). Next already
   *    copies a `serverExternalPackages` package's whole directory for any route that reaches it, so
   *    on this version the include below is REDUNDANT — it is not what makes the binary ship.
   *  - The KEY SHAPE is nonetheless correct: adding a probe path that nothing else pulls in
   *    (`public/fonts/carousel/Fraunces-OFL.txt`) took the trace from 184 files to 185, so
   *    `'<route path>/route'` is matching.
   *
   * Kept, knowingly redundant, because the thing it guards against is a Next release that narrows
   * that copying behaviour — in which case the binary vanishes silently and a client's reel fails at
   * its slot time with no build error. `deployment-config.test.ts` asserts it stays. Add a key for
   * any NEW route that composes; do not assume this is why the binary arrives.
   *
   * Neither route exists yet (ENG-534/ENG-537 own them); until they do, these keys match nothing.
   */
  outputFileTracingIncludes: {
    '/api/cron/editorial-sweep/route': ['./node_modules/ffmpeg-static/ffmpeg'],
    '/api/w/[workspaceId]/today/items/[itemId]/footage/route': ['./node_modules/ffmpeg-static/ffmpeg'],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '100mb',
    },
    proxyClientMaxBodySize: '100mb',
  },
  async redirects() {
    // Marketing site IA migration (May 2026). All old URLs 301 to their new
    // equivalents per the deployed security-header contract
    return [
      { source: '/about', destination: '/company', permanent: true },
      // Old /platform/* tree → consolidated /how-it-works tree. (Point straight at
      // the hub for the consolidated agents to avoid redirect chains.)
      { source: '/platform/content-video', destination: '/how-it-works', permanent: true },
      { source: '/platform/content-video/corecast', destination: '/how-it-works', permanent: true },
      { source: '/platform/content-video/canvas', destination: '/how-it-works', permanent: true },
      { source: '/platform/social-branding', destination: '/how-it-works', permanent: true },
      { source: '/platform/social-branding/imprint', destination: '/how-it-works/editorial', permanent: true },
      { source: '/platform/social-branding/resonance', destination: '/how-it-works', permanent: true },
      // Consolidated agents (May 2026): Pulse, Canvas, Studio, and Press now live
      // as sections of the hub's scroll pipeline; only Verify and Editorial keep
      // standalone pages. Old per-agent URLs 301 to the hub.
      { source: '/how-it-works/pulse', destination: '/how-it-works', permanent: true },
      { source: '/how-it-works/canvas', destination: '/how-it-works', permanent: true },
      { source: '/how-it-works/studio', destination: '/how-it-works', permanent: true },
      { source: '/how-it-works/press', destination: '/how-it-works', permanent: true },
      // Old solutions tree → publisher-focused solutions tree.
      { source: '/solutions/corporate-enterprise', destination: '/solutions/news-publishing', permanent: true },
      { source: '/solutions/ecommerce-retail', destination: '/solutions/news-publishing', permanent: true },
      { source: '/solutions/media-publishing', destination: '/solutions/news-publishing', permanent: true },
    ]
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://va.vercel-scripts.com https://app.cal.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data: https://fonts.gstatic.com https://r2cdn.perplexity.ai",
              // Kling wildcards (ENG-205): output CDN is a numbered pool (v15-kling-fdl.klingai.com
              // observed; docs show other numbers) so both Kling-operated domains ride wildcards —
              // keep in lockstep with ALLOWED_VIDEO_HOSTS in ai-video-providers.ts.
              "media-src 'self' blob: https://*.supabase.co https://*.volces.com https://*.bytepluses.com https://*.aliyuncs.com https://*.heygen.ai https://static.heygen.ai https://resource.heygen.ai https://resource2.heygen.ai https://storage.googleapis.com https://*.klingai.com https://*.kechuangai.com",
              "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.volces.com https://*.bytepluses.com https://*.aliyuncs.com https://openrouter.ai https://app.cal.com https://*.klingai.com https://*.kechuangai.com",
              "frame-src 'self' https://app.cal.com https://www.youtube.com https://a47news.ai https://www.a47news.ai",
              "frame-ancestors 'none'",
            ].join('; '),
          },
        ],
      },
    ]
  },
}

module.exports = withWorkflow(nextConfig)
