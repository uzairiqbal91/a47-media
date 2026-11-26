const { withWorkflow } = require('workflow/next')

/**
 * ENG-712 — the files tesseract.js loads OUTSIDE anything a bundler can trace (see the
 * `outputFileTracingIncludes` note below). Whole packages, not the traced subset: the worker
 * thread requires by computed name, and a subset claiming to be a closure is how ENG-427 happened.
 *
 * The one exception is `tesseract.js-core`, on purpose. Its six variants are 43 MB and the first
 * attempt to ship them all put the Workflow step function at 268.69 MB, over Vercel's 250 MB
 * uncompressed limit (build GYSUEVNzyuu6FmWYnLQMNEAXr1Wx, 2026-09-16). `worker-script/node/
 * getCore.js` picks ONE by SIMD detection, and in Node the variant's `.js` reads its `.wasm`
 * beside it with `readFileSync`; the `.wasm.js` base64 twins are browser-only.
 *
 * WHICH variant is a tesseract.js 7.0.0 quirk, measured on production 2026-09-16 22:06 UTC:
 * `Cannot find module 'tesseract.js-core/tesseract-core-relaxedsimd'`. The worker script calls
 * `getCore(lstmOnly, …)` with a BOOLEAN, and the Node `getCore.js` tests that argument against
 * the OEM numbers (`[DEFAULT, LSTM_ONLY].includes(true)` is false), so on Node it always loads the
 * NON-lstm core whatever OEM the session asked for. Hence the three plain `.js` + `.wasm` pairs
 * (≈11 MB), not the `-lstm` ones a reading of the OEM would suggest.
 * `carousel-ocr-worker.closure.test.ts` pins this quirk against the installed package, so a
 * tesseract upgrade that fixes it reds here instead of dying in the thread — the ENG-427 shape.
 */
const OCR_RUNTIME_FILES = [
  // `src/**` and the manifest, not the package: `dist/` is the browser bundle, `docs/` and
  // `examples/` are prose, and the nested `node_modules/` is `node-fetch` for Node < 18. The step
  // function sits at Vercel's 250 MB uncompressed ceiling (250.58 MB with the whole package, build
  // J8i2hLE8YKAQ6UqXAvtwvTmiefKV, 2026-09-16) and every kilobyte here is one it cannot spend
  // elsewhere. The durable answer is `VERCEL_SUPPORT_LARGE_FUNCTIONS=1` on the project.
  './node_modules/tesseract.js/package.json',
  './node_modules/tesseract.js/src/**',
  './node_modules/tesseract.js-core/package.json',
  './node_modules/tesseract.js-core/index.js',
  // The SIMD pairs only. Node 24's V8 has both SIMD and relaxed SIMD, so `getCore.js` never
  // reaches its non-SIMD branch on Vercel (production asked for `relaxedsimd`); the plain core is
  // 3.5 MB the ceiling cannot afford. A Node without SIMD would fail the load fast and loud
  // (`Cannot find module`, per slide, no hang) — the ENG-427 shape, but reported.
  './node_modules/tesseract.js-core/tesseract-core-simd.js',
  './node_modules/tesseract.js-core/tesseract-core-simd.wasm',
  './node_modules/tesseract.js-core/tesseract-core-relaxedsimd.js',
  './node_modules/tesseract.js-core/tesseract-core-relaxedsimd.wasm',
  './node_modules/bmp-js/**',
  './node_modules/is-url/**',
  './node_modules/wasm-feature-detect/**',
  './node_modules/regenerator-runtime/**',
]

const FFMPEG_BINARY = './node_modules/ffmpeg-static/ffmpeg'
const SHOWCASE_FFMPEG_BINARY = './node_modules/showcase-ffmpeg/ffmpeg'

/**
 * Repo files the logo route's trace picks up but never reads (ENG-1520).
 *
 * Turbopack matches an exclude ANYWHERE in a traced path, not from the project root: `./src/**`
 * also removed `node_modules/debug/src/**`, and with it `ms`, `supports-color` and `has-flag`.
 * The storage client (`@volcengine/tos-sdk`) needs `debug`. After the route moved to
 * maxDuration 600 it no longer shared a Vercel function with routes that carry `debug`, so it failed to load and answered every request with a 500. Each
 * pattern below names the file types the repo folder holds, never `.js`/`.cjs`/`.mjs`/`.json`/
 * `.node`/`.wasm`, so it cannot remove a package's runtime code. `__tests__/config/next-config.test.ts`
 * checks the patterns; `npm run lint:server-traces` checks the built trace still has `debug`.
 */
const SHOWCASE_LOGO_REPO_EXCLUDES = [
  './public/**/*.{webp,jpg,jpeg,png,gif,svg,ico,avif,mp4,webm,mov,m4v,mp3,wav,ogg,ttf,otf,woff,woff2,txt,zip,vtt,html,pdf}',
  './docs/**/*.{md,mdx,html,png,jpg,jpeg,webp,svg}',
  './src/**/*.{ts,tsx,css,md,png,ico,snap,sql}',
  './scripts/**/*.{ts,sh,sql,py,md,html}',
  './ui-redesign-mockups/**/*.{html,css,png,jpg,jpeg,webp,svg,md}',
  './dev_resources/**/*.{png,jpg,jpeg,webp,gif,svg,mp4,html,md}',
  './*.md',
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: false, // Disabled to prevent double-calling effects during angle generation
  // Next 16 defaults the `N` badge to bottom-left, which covers the dashboard sidebar avatar
  // on `next dev`. Production/Vercel preview never shows this badge. ENG-508 finding 3.
  devIndicators: false,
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
    // ENG-978 — reads an attached PDF report (chat-document finalize); kept out of the bundle like mammoth.
    'unpdf',
    '@volcengine/tos-sdk',
    '@vercel/oidc',
    // ENG-1333 R4 — the Sandbox SDK (authenticates with @vercel/oidc, kept external above too).
    '@vercel/sandbox',
    // Tesseract launches its Node worker from a package-relative script. Bundling rewrites
    // __dirname to .next/dev and leaves worker_threads pointing at a file that does not exist.
    'tesseract.js',
    'tesseract.js-core',
    // ENG-535: `ffmpeg-static` is a 48KB shim whose whole job is to resolve a ~78MB native binary
    // sitting NEXT TO its own index.js via `__dirname`. Bundling it rewrites `__dirname` into
    // `.next/` and the resolved path points at a file that was never copied there — the same shape
    // as the tesseract note above. Kept external so the require reaches the real package directory.
    'ffmpeg-static',
    // Staged by scripts/stage-showcase-ffmpeg.mjs before `next build`. Listed so a future import
    // stays external. The logo route does not import it; the include below copies only the binary.
    'showcase-ffmpeg',
    // ENG-1117 — HEIC photos are decoded by libheif compiled to WebAssembly (an 8 MB bundle).
    // Kept external so the bundler does not inline or rewrite it.
    'heic-decode',
    'libheif-js',
  ],
  /**
   * ENG-535 — the ffmpeg binary, for every API route that might shell out to it.
   *
   * ONE glob key rather than a list of route paths. The two named keys this replaces were both
   * PHANTOMS — the routes did not exist yet — and the shape guarantees the next composing route
   * ships without its binary unless someone remembers to come back here. `'/api/**'` cannot be
   * forgotten.
   *
   * MEASURED on Next 16.2.6 (2026-09-05), by building a throwaway route that imports the compositor
   * and reading its `.nft.json`: WITH these entries and WITHOUT them the traced file list is
   * IDENTICAL (184 files, the same ten `node_modules/ffmpeg-static/*` entries INCLUDING the binary),
   * because Next already copies a `serverExternalPackages` package's whole directory for any route
   * that reaches it. The KEY SHAPE is nonetheless correct: adding a probe path nothing else pulls in
   * took the trace from 184 files to 185.
   *
   * Kept, knowingly redundant, against a Next release that narrows that copying — in which case the
   * binary vanishes silently and a client's reel fails at its slot time with no build error.
   *
   * Showcase logo burn does NOT use this include. Next applies excludes after includes, so the `*`
   * exclude below deletes `node_modules/ffmpeg-static/ffmpeg` from every lambda. The burn runs in
   * `/api/internal/showcase-logo`. That route does not import ffmpeg. Importing the package traced
   * the rest of the repo into the function. A second copy of the binary is staged at
   * `node_modules/showcase-ffmpeg/ffmpeg` and listed only on that route's include.
   */
  outputFileTracingIncludes: {
    // ENG-2204 — the carousel compositor and the ad caption burner draw a brand's chosen catalogue
    // font from its static faces on disk (2.6 MB, src/lib/brand/catalog-static-face.ts). Carousels
    // render in many API routes (feed regenerate, v1 paint, automation crons), so every API route.
    '/api/**': [FFMPEG_BINARY, './public/fonts/catalog-static/**'],
    // ENG-1552 — the font finder reads its static specimen faces from disk (no import traces them).
    '/api/w/*/brand-kit/fonts/suggestions': ['./public/fonts/catalog-static/**'],
    // This route does not import the package. Importing it traced the rest of the repo into the
    // function. The include adds only the binary.
    '/api/internal/showcase-logo': [SHOWCASE_FFMPEG_BINARY],
    // The reupload cron cannot carry the binary. This route burns ad captions with
    // the same staged file, plus the face libass uses for the lines.
    '/api/internal/ad-captions': [SHOWCASE_FFMPEG_BINARY, './public/fonts/catalog-static/**'],
    '/api/ai-videos/*/social/crop': [SHOWCASE_FFMPEG_BINARY],
    // ENG-565 — the agent's tool executor runs INSIDE a Workflow step (`/.well-known/workflow/v1/
    // step`, generated by @workflow/next) whenever AGENT_EFFECT_EXECUTOR_URL is unset, and
    // `watch_video` shrinks large clips there through `src/lib/agent/prepare-video.ts` (a dynamic
    // import, so the workflow-safe registry never sees ffmpeg). Same knowingly-redundant posture as
    // the `/api/**` entry above: Next copies the external package today; this keeps the binary in
    // the step function if a release narrows that. The `*` exclude still removes it so the step
    // stays under 250MB.
    // ENG-712 — the OCR worker's THREAD closure, for every function that renders a carousel.
    //
    // NOT redundant. Measured on production 2026-09-16 21:37 UTC, the first
    // render after #974: `[carousel-ocr] OCR recovery disabled — OCR runtime incomplete (14
    // missing): tesseract.js/src/worker-script/…, bmp-js, wasm-feature-detect, tesseract.js-core`.
    // The main-thread half of tesseract.js is traced from `import('tesseract.js')`; the worker
    // thread's half is reached only by a `__dirname`-built spawn path and a bare `require('..')`
    // inside it, which no tracer follows, and `tesseract.js-core` is picked by a name computed
    // at runtime from SIMD detection. So every carousel slide measured `unmeasured` and kept the
    // blind centre crop ENG-712 exists to replace — degraded exactly as ENG-427 designed, and
    // exactly as useless. The list mirrors `WORKER_RUNTIME_FILES` / `WORKER_RUNTIME_PACKAGES` in
    // `src/lib/content/eval/carousel-ocr-worker.ts`, whose preflight is what reported the gap.
    //
    // Three keys, one per function that paints slides: the manual render button, the durable
    // effect executor (`/api/internal/agent-effects`, when AGENT_EFFECT_EXECUTOR_URL is set) and
    // the Workflow step (when it is not). ≈8 MB per function, loaded lazily, only when a slide
    // is read back.
    '/api/content-feed/**': OCR_RUNTIME_FILES,
    '/api/internal/agent-effects/**': OCR_RUNTIME_FILES,
    // ENG-1760 — style rounds find the example's closest faces (font finder) inside a Workflow step.
    '/.well-known/workflow/**': [FFMPEG_BINARY, ...OCR_RUNTIME_FILES, './public/fonts/catalog-static/**'],
  },
  /**
   * Drop the package binary from every route. Without this, the 78MB file is a candidate for every
   * function that reaches `ffmpeg-static`, and the workflow step and the video cron cross 250MB.
   * Do not add `node_modules/showcase-ffmpeg/ffmpeg` here. The logo and creator-crop routes
   * explicitly include that staged copy.
   */
  outputFileTracingExcludes: {
    // The trace guard refuses docs and retired mockups in every function. Excludes run
    // after includes, so this does not remove the FFmpeg or OCR files named above.
    '*': [FFMPEG_BINARY, './docs/**', './dev_resources/ui-redesign-mockups/**'],
    // This route's trace also picks up the repo (public videos, docs, source). Those files are not
    // read at runtime. Drop them so the staged binary can fit under the 250MB function limit.
    // Do not exclude node_modules/showcase-ffmpeg — that is the binary this route burns with.
    '/api/internal/showcase-logo': SHOWCASE_LOGO_REPO_EXCLUDES,
    // Same repo drop as the logo route, except the caption face (ttf) stays.
    // The staged binary is the one this route burns with. Drop the package copy
    // and the external symlink Turbopack writes as ffmpeg-static-<hash>.
    // Turbopack adds /api/** includes after excludes, so the build applies this
    // list to the trace once the nft exists.
    '/api/internal/ad-captions': [
      FFMPEG_BINARY,
      '**/ffmpeg-static/**',
      '**/ffmpeg-static-*',
      './public/**/*.{webp,jpg,jpeg,png,gif,svg,ico,avif,mp4,webm,mov,m4v,mp3,wav,ogg,woff,woff2,txt,zip,vtt,html,pdf}',
      './docs/**/*.{md,mdx,html,png,jpg,jpeg,webp,svg}',
      './src/**/*.{ts,tsx,css,md,png,ico,snap,sql}',
      './scripts/**/*.{ts,sh,sql,py,md,html}',
      './ui-redesign-mockups/**/*.{html,css,png,jpg,jpeg,webp,svg,md}',
      './dev_resources/**/*.{png,jpg,jpeg,webp,gif,svg,mp4,html,md}',
      './*.md',
    ],
    // The crop uses the staged binary. Its path/probe helpers otherwise trace the whole repo,
    // including marketing videos and a second FFmpeg copy, beyond the function size limit.
    '/api/ai-videos/*/social/crop': [
      FFMPEG_BINARY,
      './public/**',
      './docs/**',
      './src/**',
      './scripts/**',
      './ui-redesign-mockups/**',
      './dev_resources/**',
      './*.md',
      './*.tsbuildinfo',
    ],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '100mb',
    },
    proxyClientMaxBodySize: '100mb',
    // Next 16 leaves this on. The page will not paint until a dev-only debug
    // stream closes, and that close often never arrives, so the hero stays empty.
    reactDebugChannel: false,
  },
  async redirects() {
    // Marketing site IA migration (May 2026). All old URLs 301 to their new
    // equivalents per the deployed security-header contract
    return [
      // Public help must resolve before dashboard authentication and feature gates.
      { source: '/dashboard/help', destination: 'https://docs.a47media.com/', permanent: true },
      // About us lives at /about-us (Fish, 9 Oct). Both older URLs go straight there.
      { source: '/about', destination: '/about-us', permanent: true },
      { source: '/company', destination: '/about-us', permanent: true },
      // ENG-1186 (Oct 2026): a47media.com keeps only the landing, About us (/about-us), Contact,
      // Privacy and Terms. The old B2B pages stay in the repo but redirect home. Every older
      // source below points straight at / too, so nothing chains through a hidden page.
      { source: '/for-business', destination: '/', permanent: true },
      { source: '/how-it-works', destination: '/', permanent: true },
      { source: '/how-it-works/:slug', destination: '/', permanent: true },
      { source: '/solutions/:slug', destination: '/', permanent: true },
      { source: '/customers', destination: '/', permanent: true },
      { source: '/investors', destination: '/', permanent: true },
      { source: '/platform/:path*', destination: '/', permanent: true },
      // Mission Control client preview moved under /mission-control (Oct 2026). Exact path only:
      // the preview's images now live in /mission-control-demo.
      { source: '/for-business/mission-control', destination: '/mission-control/demo', permanent: true },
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
              "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://va.vercel-scripts.com https://app.cal.com https://*.googletagmanager.com https://challenges.cloudflare.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data: https://fonts.gstatic.com https://r2cdn.perplexity.ai",
              // Kling wildcards (ENG-205): output CDN is a numbered pool (v15-kling-fdl.klingai.com
              // observed; docs show other numbers) so both Kling-operated domains ride wildcards —
              // keep in lockstep with ALLOWED_VIDEO_HOSTS in ai-video-providers.ts.
              // Higgsfield community review clips are served from this CloudFront host (ENG-811).
              "media-src 'self' blob: https://*.supabase.co https://*.volces.com https://*.bytepluses.com https://*.aliyuncs.com https://*.heygen.ai https://static.heygen.ai https://resource.heygen.ai https://resource2.heygen.ai https://storage.googleapis.com https://*.klingai.com https://*.kechuangai.com https://*.fal.media https://d8j0ntlcm91z4.cloudfront.net",
              // Local Supabase (127.0.0.1:54321) is only reachable from `next dev`. Production stays on hosted *.supabase.co.
              `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.volces.com https://*.bytepluses.com https://*.aliyuncs.com https://openrouter.ai https://app.cal.com https://*.klingai.com https://*.kechuangai.com https://*.fal.media https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com${process.env.NODE_ENV === 'production' ? '' : ' http://127.0.0.1:54321 http://localhost:54321'}`,
              "frame-src 'self' https://app.cal.com https://www.youtube.com https://a47news.ai https://www.a47news.ai https://challenges.cloudflare.com",
              "frame-ancestors 'none'",
            ].join('; '),
          },
        ],
      },
    ]
  },
}

module.exports = withWorkflow(nextConfig)
