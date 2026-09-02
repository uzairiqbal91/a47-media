import { ImageResponse } from 'next/og'

// Shared Open Graph card for a47media.com — a faithful recreation of the
// homepage hero: rust-accented Fraunces headline + the live "A47 WIRE" card
// (one signal → verified, multi-format story) inside a newspaper masthead
// (nameplate + Scotch rule + folio). Fonts, copy, and the editorial palette
// mirror the live site. Per the design tokens and component contract
//
// Rendered by BOTH the marketing route (src/app/(marketing)/opengraph-image.tsx)
// and the app-wide root route (src/app/opengraph-image.tsx) so the social card
// stays identical and in sync everywhere — never snapshot this to a static file.

export const OG_SIZE = { width: 1200, height: 630 }
export const OG_ALT = 'A47 Media: The agentic newsroom for digital publishers'
export const OG_CONTENT_TYPE = 'image/png'

async function loadGoogleFont(cssUrl: string): Promise<ArrayBuffer | null> {
  return fetch(cssUrl)
    .then((r) => r.text())
    .then((css) => {
      const match = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)
      return match ? fetch(match[1]).then((r) => r.arrayBuffer()) : null
    })
    .catch(() => null)
}

// Editorial palette — exact tokens from globals.css.
const BG = '#F9FAFB'
const INK = '#1A1A1A'
const MUTED = '#7A7A7A'
const RULE = '#D0D0D0'
const RUST = '#B8451E'
const TEAL = '#0E4A5C'
const CALLOUT = '#F4F1EA'
const SANS = 'Inter, system-ui, sans-serif'
const SERIF = 'Fraunces, Georgia, serif'

export async function renderHeroOgImage(): Promise<ImageResponse> {
  const [fraunces, inter400, inter600] = await Promise.all([
    loadGoogleFont('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500&display=swap'),
    loadGoogleFont('https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap'),
    loadGoogleFont('https://fonts.googleapis.com/css2?family=Inter:wght@600&display=swap'),
  ])

  const sourceDots = Array.from({ length: 9 })
  const formats = ['Article', 'Video', 'Carousel', 'Alert']

  return new ImageResponse(
    (
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          padding: '44px 64px',
          background: BG,
          fontFamily: SERIF,
          color: INK,
        }}
      >
        {/* Masthead nameplate */}
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px' }}>
              <span style={{ fontSize: 32, fontWeight: 500, letterSpacing: '-0.02em' }}>A47</span>
              <span
                style={{
                  fontSize: 14,
                  fontFamily: SANS,
                  fontWeight: 600,
                  letterSpacing: '0.2em',
                  textTransform: 'uppercase',
                  color: MUTED,
                }}
              >
                Media
              </span>
            </div>
            <span
              style={{
                display: 'flex',
                fontFamily: SANS,
                fontWeight: 600,
                fontSize: 13,
                letterSpacing: '0.22em',
                textTransform: 'uppercase',
                color: '#6A6A6A',
              }}
            >
              The Agentic Newsroom
            </span>
          </div>
          {/* double "Scotch" rule */}
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: '16px' }}>
            <div style={{ display: 'flex', height: '2.5px', background: RUST }} />
            <div style={{ display: 'flex', height: '1px', background: RULE, marginTop: '4px' }} />
          </div>
        </div>

        {/* Hero row */}
        <div style={{ display: 'flex', flex: 1, alignItems: 'center', gap: '40px' }}>
          {/* Left: headline + CTA */}
          <div style={{ display: 'flex', flexDirection: 'column', width: '540px', gap: '36px' }}>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                fontSize: 60,
                fontWeight: 500,
                letterSpacing: '-0.025em',
                lineHeight: 1.02,
              }}
            >
              <span style={{ display: 'flex' }}>The agentic</span>
              <span style={{ display: 'flex' }}>newsroom for</span>
              <span style={{ display: 'flex', color: RUST }}>digital publishers.</span>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                alignSelf: 'flex-start',
                background: RUST,
                color: '#FFFFFF',
                fontFamily: SANS,
                fontWeight: 600,
                fontSize: 18,
                padding: '14px 26px',
                borderRadius: '4px',
                gap: '8px',
              }}
            >
              See how it works →
            </div>
          </div>

          {/* Right: the A47 WIRE live card */}
          <div style={{ display: 'flex', position: 'relative', flex: 1, justifyContent: 'center' }}>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                width: '430px',
                background: '#FFFFFF',
                border: `1px solid ${RULE}`,
                borderRadius: '6px',
                overflow: 'hidden',
                boxShadow: '0 12px 32px rgba(26,26,26,0.07)',
              }}
            >
              {/* progress hairline (fully published) */}
              <div style={{ display: 'flex', height: '3px', background: RUST }} />

              <div style={{ display: 'flex', flexDirection: 'column', padding: '22px 24px', gap: '16px' }}>
                {/* header */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ display: 'flex', width: '7px', height: '7px', borderRadius: '7px', background: RUST }} />
                    <span
                      style={{
                        fontFamily: SANS,
                        fontWeight: 600,
                        fontSize: 11,
                        letterSpacing: '0.18em',
                        textTransform: 'uppercase',
                        color: MUTED,
                      }}
                    >
                      A47 Wire
                    </span>
                  </div>
                  <span style={{ fontFamily: SANS, fontWeight: 600, fontSize: 12, color: RUST }}>
                    Published in 4 formats
                  </span>
                </div>

                {/* story headline */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', fontFamily: SERIF, fontWeight: 500, fontSize: 23, lineHeight: 1.18, color: INK }}>
                    Central bank holds rates as inflation cools
                  </div>
                  <span style={{ fontFamily: SANS, fontWeight: 400, fontSize: 13, color: MUTED }}>
                    World · 3 min read · in your masthead voice
                  </span>
                </div>

                {/* verification row */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderTop: `1px solid ${RULE}`,
                    paddingTop: '15px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span style={{ fontFamily: SANS, fontWeight: 400, fontSize: 12, color: MUTED }}>Sources</span>
                    <div style={{ display: 'flex', gap: '5px' }}>
                      {sourceDots.map((_, i) => (
                        <div key={i} style={{ display: 'flex', width: '6px', height: '6px', borderRadius: '6px', background: RUST }} />
                      ))}
                    </div>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      background: 'rgba(14,74,92,0.1)',
                      color: TEAL,
                      fontFamily: SANS,
                      fontWeight: 600,
                      fontSize: 11,
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                      padding: '4px 10px',
                      borderRadius: '999px',
                    }}
                  >
                    ✓ High
                  </div>
                </div>

                {/* formats */}
                <div style={{ display: 'flex', gap: '7px' }}>
                  {formats.map((f) => (
                    <div
                      key={f}
                      style={{
                        display: 'flex',
                        background: CALLOUT,
                        border: `1px solid ${RULE}`,
                        borderRadius: '4px',
                        padding: '5px 11px',
                        fontFamily: SANS,
                        fontWeight: 600,
                        fontSize: 12.5,
                        color: INK,
                      }}
                    >
                      {f}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* floating proof chips */}
            <ProofChip style={{ top: '-14px', left: '-18px' }} value="$0.20" label="/ story" />
            <ProofChip style={{ bottom: '6px', right: '-22px' }} value="12 min" label="to publish" />
          </div>
        </div>

        {/* Folio */}
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', height: '1px', background: RULE }} />
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              marginTop: '14px',
              fontFamily: SANS,
              fontWeight: 600,
              fontSize: 13,
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              color: MUTED,
            }}
          >
            <span style={{ display: 'flex' }}>a47media.com</span>
            <span style={{ display: 'flex' }}>Est. 2026 · Dubai · Kuala Lumpur</span>
          </div>
        </div>
      </div>
    ),
    {
      ...OG_SIZE,
      fonts: [
        fraunces && { name: 'Fraunces', data: fraunces, style: 'normal' as const, weight: 500 as const },
        inter400 && { name: 'Inter', data: inter400, style: 'normal' as const, weight: 400 as const },
        inter600 && { name: 'Inter', data: inter600, style: 'normal' as const, weight: 600 as const },
      ].filter((f): f is NonNullable<typeof f> => Boolean(f)),
    },
  )
}

function ProofChip({
  value,
  label,
  style,
}: {
  value: string
  label: string
  style: React.CSSProperties
}) {
  return (
    <div
      style={{
        position: 'absolute',
        display: 'flex',
        alignItems: 'baseline',
        gap: '6px',
        background: '#FFFFFF',
        border: `1px solid ${RULE}`,
        borderRadius: '4px',
        padding: '8px 13px',
        boxShadow: '0 6px 18px rgba(26,26,26,0.08)',
        ...style,
      }}
    >
      <span style={{ fontFamily: SERIF, fontWeight: 500, fontSize: 17, color: INK }}>{value}</span>
      <span style={{ fontFamily: SANS, fontWeight: 400, fontSize: 13, color: MUTED }}>{label}</span>
    </div>
  )
}
