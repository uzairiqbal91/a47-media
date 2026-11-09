/**
 * Turbopack writes includes after excludes, so `/api/**` puts ffmpeg-static back
 * into the caption trace. Apply this route's excludes to the nft the way
 * webpack does: after the include list.
 */
import { createRequire } from 'node:module'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const picomatch = require('next/dist/compiled/picomatch')
const root = process.cwd()
const nftPath = join(root, '.next/server/app/api/internal/ad-captions/route.js.nft.json')

if (!existsSync(nftPath)) {
  console.error('caption trace is missing; run next build')
  process.exit(1)
}

const buildConfig = require(join(root, 'next.config.js'))
const config = await buildConfig('phase-production-build', { defaultConfig: {} })
const excludes = [
  ...(config.outputFileTracingExcludes?.['*'] ?? []),
  ...(config.outputFileTracingExcludes?.['/api/internal/ad-captions'] ?? []),
]
const pageDir = dirname(nftPath)
const isMatch = picomatch(excludes.map((exclude) => join(root, exclude)), { dot: true, contains: true })
const trace = JSON.parse(readFileSync(nftPath, 'utf8'))
const files = Array.isArray(trace.files) ? trace.files : []
trace.files = files.filter((file) => !isMatch(join(pageDir, file)))
writeFileSync(nftPath, JSON.stringify(trace))

const ffmpeg = trace.files.filter((file) => file.includes('ffmpeg'))
console.log('caption trace ffmpeg files:')
for (const file of ffmpeg) console.log(file)
const packageCopy = ffmpeg.filter((file) => file.includes('ffmpeg-static'))
const staged = ffmpeg.some((file) => file.includes('showcase-ffmpeg/ffmpeg'))
if (packageCopy.length > 0 || !staged) {
  console.error('caption trace should ship showcase-ffmpeg/ffmpeg and not ffmpeg-static')
  for (const file of packageCopy) console.error(file)
  process.exit(1)
}
