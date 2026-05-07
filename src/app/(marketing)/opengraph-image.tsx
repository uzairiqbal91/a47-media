import { ImageResponse } from 'next/og'

export const runtime = 'edge'
export const alt = 'A47 Media — An AI-native service agency for publishers'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

// Default OG image for the marketing site. Wordmark on warm off-white,
// tagline in editorial serif. Per §9.2.
export default async function OpenGraphImage() {
  // Fraunces variable font — fetched from Google Fonts at build time.
  const fraunces = await fetch(
    'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500&display=swap',
  )
    .then((r) => r.text())
    .then((css) => {
      const match = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)
      return match ? fetch(match[1]).then((r) => r.arrayBuffer()) : null
    })
    .catch(() => null)

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '80px',
          background: '#FBFAF7',
          fontFamily: 'Fraunces, Georgia, serif',
          color: '#1A1A1A',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: '14px',
          }}
        >
          <span style={{ fontSize: 64, fontWeight: 500, letterSpacing: '-0.02em' }}>A47</span>
          <span
            style={{
              fontSize: 22,
              fontFamily: 'system-ui, sans-serif',
              fontWeight: 500,
              letterSpacing: '0.18em',
              textTransform: 'uppercase',
              color: '#7A7A7A',
            }}
          >
            Media
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
          <div
            style={{
              fontSize: 72,
              fontWeight: 500,
              letterSpacing: '-0.02em',
              lineHeight: 1.05,
              maxWidth: 980,
              display: 'flex',
            }}
          >
            An AI-native service agency for publishers.
          </div>
          <div
            style={{
              fontSize: 24,
              fontFamily: 'system-ui, sans-serif',
              color: '#7A7A7A',
              letterSpacing: '-0.01em',
              display: 'flex',
            }}
          >
            Six AI agents. One newsroom. Yours.
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTop: '2px solid #B8451E',
            paddingTop: '24px',
            fontFamily: 'system-ui, sans-serif',
            fontSize: 18,
            color: '#7A7A7A',
            letterSpacing: '0.04em',
          }}
        >
          <span>a47media.com</span>
          <span style={{ color: '#B8451E', fontWeight: 600 }}>Book a paid pilot →</span>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: fraunces
        ? [{ name: 'Fraunces', data: fraunces, style: 'normal', weight: 500 }]
        : undefined,
    },
  )
}
