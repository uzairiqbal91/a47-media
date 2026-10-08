import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const bundled = join(process.cwd(), 'node_modules/ffmpeg-static/ffmpeg')
const pkgDir = join(process.cwd(), 'node_modules/showcase-ffmpeg')
const staged = join(pkgDir, 'ffmpeg')

// A copy under the repo root is swept into every function whose trace already
// includes the project. This package is required only by the logo route.
rmSync(join(process.cwd(), 'vendor/ffmpeg'), { recursive: true, force: true })

if (!existsSync(bundled)) {
  console.warn('[showcase-ffmpeg] ffmpeg-static binary is not installed; the logo route will have nothing to trace')
  process.exit(0)
}

mkdirSync(pkgDir, { recursive: true })
writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'showcase-ffmpeg', version: '0.0.0', main: 'index.js' }))
writeFileSync(
  join(pkgDir, 'index.js'),
  [
    '// No path.join: that call makes the file trace treat this package as the project root.',
    "module.exports = __dirname + '/ffmpeg'",
    '',
  ].join('\n'),
)

const bundledSize = statSync(bundled).size
if (!existsSync(staged) || statSync(staged).size !== bundledSize) {
  copyFileSync(bundled, staged)
  chmodSync(staged, 0o755)
}
