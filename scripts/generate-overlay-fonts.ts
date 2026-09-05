/**
 * Generate the embedded overlay font modules — the bundled faces as gzipped-base64 string exports:
 *   src/lib/content/fonts/montserrat-data.ts     (Latin overlay faces)
 *   src/lib/content/fonts/noto-fallback-data.ts  (U3 fallback chain: CJK/Arabic/Indic/symbols)
 *   src/lib/content/fonts/fraunces-data.ts       (ENG-535: the 70/30 clip reel's serif headline)
 *
 * WHY embed instead of read `public/fonts/carousel/*.ttf` at runtime: the carousel text overlay
 * renders with `next/og`/satori (see `overlay-text-layer.tsx`), which needs the raw font BYTES.
 * `public/` assets are served statically and are NOT guaranteed to be traced into a Vercel
 * serverless function's filesystem, so a runtime `fs.readFile('public/...')` can throw in prod —
 * exactly where the tofu bug lives. A base64 import is part of the JS module graph, so it is always
 * bundled into every function that imports it: deterministic, identical local and serverless, no
 * `outputFileTracingIncludes` glue to keep in sync.
 *
 * The Noto TTFs are BUILT (download → instance → subset) by `scripts/build-fallback-fonts.py`.
 * Regenerate after changing the source TTFs:  npx tsx scripts/generate-overlay-fonts.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { FRAUNCES_SERIF_FACE } from '../src/lib/content/carousel-font-registry'

const SRC = join(process.cwd(), 'public/fonts/carousel')
const OUT_DIR = join(process.cwd(), 'src/lib/content/fonts')

interface Face {
  file: string
  export: string
  /** satori `weight` this face registers under. */
  weight: number
}

// weight 700 (headlines/credit) + weight 400 (body). These two faces cover every overlay kind.
const MONTSERRAT_FACES: Face[] = [
  { file: 'Montserrat-Bold.ttf', export: 'MONTSERRAT_700_GZIP_B64', weight: 700 },
  { file: 'Montserrat-Medium.ttf', export: 'MONTSERRAT_400_GZIP_B64', weight: 400 },
]

// The U3 fallback chain (satori resolves per-glyph down this list). Symbols2 ships Regular only —
// satori still uses it for bold text's symbols (a regular ✓ beats a tofu box).
const NOTO_FACES: Face[] = [
  { file: 'NotoSansSC-Bold.ttf', export: 'NOTO_SC_700_GZIP_B64', weight: 700 },
  { file: 'NotoSansSC-Regular.ttf', export: 'NOTO_SC_400_GZIP_B64', weight: 400 },
  { file: 'NotoSansArabic-Bold.ttf', export: 'NOTO_ARABIC_700_GZIP_B64', weight: 700 },
  { file: 'NotoSansArabic-Regular.ttf', export: 'NOTO_ARABIC_400_GZIP_B64', weight: 400 },
  { file: 'NotoSansBengali-Bold.ttf', export: 'NOTO_BENGALI_700_GZIP_B64', weight: 700 },
  { file: 'NotoSansBengali-Regular.ttf', export: 'NOTO_BENGALI_400_GZIP_B64', weight: 400 },
  { file: 'NotoSansDevanagari-Bold.ttf', export: 'NOTO_DEVANAGARI_700_GZIP_B64', weight: 700 },
  { file: 'NotoSansDevanagari-Regular.ttf', export: 'NOTO_DEVANAGARI_400_GZIP_B64', weight: 400 },
  { file: 'NotoSansTamil-Bold.ttf', export: 'NOTO_TAMIL_700_GZIP_B64', weight: 700 },
  { file: 'NotoSansTamil-Regular.ttf', export: 'NOTO_TAMIL_400_GZIP_B64', weight: 400 },
  { file: 'NotoSansSymbols2-Regular.ttf', export: 'NOTO_SYMBOLS2_400_GZIP_B64', weight: 400 },
]

// ENG-535 — the house serif, as a STATIC instance. `next/font/google`'s Fraunces is variable and
// satori's opentype parser throws on an `fvar` table, so nothing on the satori path can use it;
// this face is built by `scripts/build-fraunces-static.py` (wght=700, opsz=72, Latin subset).
//
// The file name, weight and export symbol come from `FRAUNCES_SERIF_FACE` in
// `carousel-font-registry.ts` — the ONE declaration the builder, this generator and the satori
// registrar all read, so a rename cannot leave two of them agreeing and the third silently falling
// back to Montserrat.
const FRAUNCES_FACES: Face[] = [
  {
    file: FRAUNCES_SERIF_FACE.file,
    export: FRAUNCES_SERIF_FACE.exportName,
    weight: FRAUNCES_SERIF_FACE.weight,
  },
]

function chunk(s: string, n = 120): string {
  const out: string[] = []
  for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n))
  return out.map((l) => `  '${l}'`).join(' +\n')
}

/** Multi-MB payloads as an ARRAY literal + join: a 17k-term `a + b + …` chain blows V8's
 *  parser stack (Maximum call stack size exceeded at import); an array literal stays flat. */
function chunkArray(s: string, n = 120): string {
  const out: string[] = []
  for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n))
  return `[\n${out.map((l) => `  '${l}',`).join('\n')}\n].join('')`
}

function emit(modulePath: string, header: string, faces: Face[], arrayForm: boolean): void {
  let body = header
  for (const face of faces) {
    const raw = readFileSync(join(SRC, face.file))
    const gz = gzipSync(raw, { level: 9 })
    const b64 = gz.toString('base64')
    console.log(`${face.file}: raw=${raw.length}B gzip=${gz.length}B b64=${b64.length}B (weight ${face.weight})`)
    body += `\n// ${face.file} — weight ${face.weight}: raw ${raw.length}B, gzip ${gz.length}B\nexport const ${face.export} =\n${arrayForm ? chunkArray(b64) : chunk(b64)}\n`
  }
  writeFileSync(modulePath, body)
  console.log(`\nWrote ${modulePath} (${body.length} chars)`)
}

mkdirSync(OUT_DIR, { recursive: true })

emit(
  join(OUT_DIR, 'montserrat-data.ts'),
  `// GENERATED by scripts/generate-overlay-fonts.ts — DO NOT EDIT BY HAND.
// Montserrat (SIL Open Font License 1.1) overlay faces, gzipped + base64. Regenerate with:
//   npx tsx scripts/generate-overlay-fonts.ts
/* eslint-disable */
`,
  MONTSERRAT_FACES,
  false,
)

emit(
  join(OUT_DIR, 'noto-fallback-data.ts'),
  `// GENERATED by scripts/generate-overlay-fonts.ts — DO NOT EDIT BY HAND.
// Noto (SIL Open Font License 1.1) fallback faces for non-Latin scripts + symbols, subsetted by
// scripts/build-fallback-fonts.py, gzipped + base64. Regenerate with:
//   python3 scripts/build-fallback-fonts.py && npx tsx scripts/generate-overlay-fonts.ts
/* eslint-disable */
`,
  NOTO_FACES,
  true,
)

emit(
  join(OUT_DIR, 'fraunces-data.ts'),
  `// GENERATED by scripts/generate-overlay-fonts.ts — DO NOT EDIT BY HAND.
// Fraunces (SIL Open Font License 1.1), static instance wght=700 / opsz=72 / SOFT=0 / WONK=0,
// Latin-subset by scripts/build-fraunces-static.py, gzipped + base64. Regenerate with:
//   python3 scripts/build-fraunces-static.py && npx tsx scripts/generate-overlay-fonts.ts
/* eslint-disable */
`,
  FRAUNCES_FACES,
  false,
)
