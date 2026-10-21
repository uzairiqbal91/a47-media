import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import { Wordmark } from '@/components/landing/LandingMarks'

// Default share card for a47media.com in the landing's look (official scheme since v11): #F7F8F9
// ground, charcoal ink, one rust accent, Fraunces headline over Inter, the official wordmark, and
// three real A47 outputs from the live landing (no stock, square corners). Replaces the old
// newsroom card (src/lib/og/hero-og-image.tsx) for every route outside (marketing).

export const SITE_OG_SIZE = { width: 1200, height: 630 }
export const SITE_OG_CONTENT_TYPE = 'image/png'

const BG = '#F7F8F9'
const INK = '#242424'
const MUTED = '#5F6368'
const RUST = '#973126'

// Portrait stills of real A47 outputs. Two are the live homepage's posters (public/landing); the
// runner is a frame at 3.2 s of public/landing/sneakerpivot.mp4 (Fish, 21 Oct), where he is
// mid-stride and fits the narrow tile. `x` is the horizontal object-position in the tile.
const STILLS = [
  { file: 'landing/goldgown.jpg', x: '50%' },
  { file: 'landing/serumreview.jpg', x: '50%' },
  { file: 'og/runner.jpg', x: '70%' },
] as const
const LEFT = 680
const GAP = 6
const STILL_W = Math.floor((SITE_OG_SIZE.width - LEFT - GAP * (STILLS.length - 1)) / STILLS.length)

async function loadGoogleFont(cssUrl: string): Promise<ArrayBuffer | null> {
  return fetch(cssUrl)
    .then((r) => r.text())
    .then((css) => {
      const match = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)
      return match ? fetch(match[1]).then((r) => r.arrayBuffer()) : null
    })
    .catch(() => null)
}

async function stillDataUri(file: string): Promise<string> {
  const bytes = await readFile(join(process.cwd(), 'public', file))
  return `data:image/jpeg;base64,${bytes.toString('base64')}`
}

export async function renderSiteOgImage(): Promise<ImageResponse> {
  const [fraunces, inter500, stills] = await Promise.all([
    loadGoogleFont('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500&display=swap'),
    loadGoogleFont('https://fonts.googleapis.com/css2?family=Inter:wght@500&display=swap'),
    Promise.all(STILLS.map((s) => stillDataUri(s.file))),
  ])

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', background: BG, color: INK }}>
        <div
          style={{
            width: LEFT,
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '64px 0 60px 72px',
          }}
        >
          <div style={{ display: 'flex', width: 252, height: 40 }}>
            <Wordmark decorative width={252} height={40} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                fontFamily: 'Fraunces',
                fontSize: 68,
                lineHeight: 1.04,
                whiteSpace: 'nowrap',
                letterSpacing: '-0.02em',
              }}
            >
              <span style={{ color: RUST }}>AI-powered</span>
              <span>content creation.</span>
            </div>
            <div style={{ marginTop: 28, fontFamily: 'Inter', fontSize: 28, lineHeight: 1.35, color: MUTED, maxWidth: 500 }}>
              Done for you by our team, or made by you in A47 Studio.
            </div>
          </div>
          <div style={{ fontFamily: 'Inter', fontSize: 22, color: INK }}>a47media.com</div>
        </div>
        <div style={{ display: 'flex', gap: GAP }}>
          {stills.map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- satori renders <img>, not next/image
            <img key={STILLS[i].file} src={src} alt="" width={STILL_W} height={SITE_OG_SIZE.height} style={{ objectFit: 'cover', objectPosition: `${STILLS[i].x} 50%` }} />
          ))}
        </div>
      </div>
    ),
    {
      ...SITE_OG_SIZE,
      fonts: [
        ...(fraunces ? [{ name: 'Fraunces', data: fraunces, weight: 500 as const, style: 'normal' as const }] : []),
        ...(inter500 ? [{ name: 'Inter', data: inter500, weight: 500 as const, style: 'normal' as const }] : []),
      ],
    },
  )
}
