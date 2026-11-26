import type { CSSProperties, ReactNode } from 'react'
import type { StepId } from './mcp-content'
import { A47Mark, ClaudeSpark, LumastrideLogo } from './McpMarks'

// The four chat scenes of "How it works", rebuilt from the launch film's chat window (ENG-2125, v6.html):
// the person's message types itself, the A47 tool chips tick, then the results land in the chat.
// Each scene plays when its wrapper gets [data-on] (McpHowItWorks). Without JavaScript, or with reduced
// motion, everything is simply shown.

const d = (s: number) => ({ '--d': `${s}s` }) as CSSProperties

/** A muted looping clip that McpAutoplay starts when it is on screen. */
export function Clip({ name, className, poster }: { name: string; className?: string; poster?: string }) {
  return (
    <video
      className={className}
      data-src={`/mcp/${name}.mp4`}
      poster={poster ?? `/mcp/${name}.jpg`}
      muted
      loop
      playsInline
      preload="none"
      tabIndex={-1}
      aria-hidden="true"
      disablePictureInPicture
    />
  )
}

/** The Lumastride ad overlay from the film: logo, NEW, headline, Shop now. Sized by its box. */
export function AdOverlay({ wide = false }: { wide?: boolean }) {
  return (
    <div className={`adv${wide ? ' wide' : ''}`} aria-hidden="true">
      <span className="lg">LUMASTRIDE</span>
      <span className="nw">NEW</span>
      {!wide && <span className="sb">The Volt · out now</span>}
      <span className="hd">RUN{wide ? ' ' : <br />}<u>ELECTRIC.</u></span>
      {!wide && <span className="ct">Shop now →</span>}
    </div>
  )
}

function Chip({ tool, at, x }: { tool: string; at: number; x?: string }) {
  return (
    <div className="chip pop" style={{ ...d(at), ...(x ? { marginLeft: x } : {}) }}>
      <A47Mark />
      <em>A47</em> · {tool}
      <i className="tick pop" style={d(at + 0.45)}>✓</i>
    </div>
  )
}

function Ask({ text }: { text: string }) {
  return (
    <div className="ask-row">
      <p className="ub pop" style={d(0)}>
        <span className="typed">{text}</span>
      </p>
    </div>
  )
}

function Card({ label, meta, at, className, children }: { label: string; meta?: string; at: number; className?: string; children: ReactNode }) {
  return (
    <figure className={`rcard pop${className ? ` ${className}` : ''}`} style={d(at)}>
      <div className="m">{children}</div>
      <figcaption><b>{label}</b>{meta}</figcaption>
    </figure>
  )
}

function BrandScene() {
  const rows: [string, ReactNode][] = [
    ['Logo', <LumastrideLogo key="l" />],
    ['Colours', <span key="c" className="sw"><i style={{ background: '#ff2bd6' }} /><i style={{ background: '#19d3ff' }} /><i style={{ background: '#0a0a12' }} /><i style={{ background: '#fff' }} /></span>],
    ['Voice', <span key="v" className="voice">Bold. Electric. Always moving.</span>],
    ['Workspace', <span key="w" className="ws">Lumastride · ready</span>],
  ]
  return (
    <>
      <Ask text="Set up my brand from lumastride.com" />
      <div className="chips"><Chip tool="add_brand" at={1.5} /><Chip tool="set_up_brand_voice" at={2.1} /></div>
      <div className="rcard brandcard pop" style={d(2.5)}>
        {rows.map(([k, v], i) => (
          <div className="brow" key={k}>
            <span className="k">{k}</span>
            <span className="v pop" style={d(2.8 + i * 0.4)}>{v}</span>
            <span className="tk pop" style={d(3 + i * 0.4)}>✓</span>
          </div>
        ))}
      </div>
    </>
  )
}

function AdsScene() {
  return (
    <>
      <Ask text="Make an ad from lumastride.com/volt" />
      <div className="chips"><Chip tool="make_ad" at={1.5} /><Chip tool="resize_ad" at={2.6} /></div>
      <div className="adgrid">
        <Card label="Ad" meta="1:1 · Feed" at={2} className="a11"><Clip name="c3" /><AdOverlay /></Card>
        <Card label="Story" meta="9:16" at={2.9} className="a916"><Clip name="h2" /><AdOverlay /></Card>
        <Card label="YouTube" meta="16:9" at={3.2} className="a169"><Clip name="c1" /><AdOverlay wide /></Card>
        {/* eslint-disable-next-line @next/next/no-img-element -- a still inside a chat mock */}
        <Card label="Feed" meta="4:5" at={3.5} className="a45"><img src="/mcp/i1-lumastride-poster.jpg" alt="" loading="lazy" /><AdOverlay /></Card>
      </div>
    </>
  )
}

function MediaScene() {
  return (
    <>
      <Ask text="A launch video, a poster and a voiceover." />
      <div className="chips"><Chip tool="start_video" at={1.5} /><Chip tool="start_image" at={1.8} /><Chip tool="start_speech" at={2.1} /></div>
      <div className="mediagrid">
        <Card label="Lumastride" meta="Video · 5s · 1080p" at={2.5} className="mv"><Clip name="h1b" /></Card>
        {/* eslint-disable-next-line @next/next/no-img-element -- a still inside a chat mock */}
        <Card label="Poster" meta="Image · 9:16" at={2.9} className="mp"><img src="/mcp/i1-lumastride-poster.jpg" alt="" loading="lazy" /><AdOverlay /></Card>
        <Card label="Voiceover" meta="Audio · 0:12" at={3.3} className="ma">
          <div className="wave" aria-hidden="true">
            {Array.from({ length: 28 }, (_, i) => <i key={i} style={{ '--h': `${22 + ((i * 37) % 70)}%`, '--i': i } as CSSProperties} />)}
          </div>
          <p className="vo">“Run electric. The Volt is here.”</p>
        </Card>
      </div>
    </>
  )
}

function CheckScene() {
  const rows: [string, string, boolean][] = [
    ['Hook', 'The shoe is on screen in the first second', true],
    ['Brand', 'Logo and colours in every shot', true],
    ['Offer', '“Out now” is said and shown', true],
    ['CTA', 'Fix: put “Shop now” on the last two seconds', false],
  ]
  return (
    <>
      <Ask text="Check the Volt ad before I post it." />
      <div className="chips"><Chip tool="check_ad" at={1.5} /></div>
      <div className="checkgrid">
        <Card label="Volt ad" meta="9:16" at={2.1} className="cthumb"><Clip name="h2" /><AdOverlay /></Card>
        <div className="rcard brandcard pop" style={d(2.4)}>
          {rows.map(([k, v, ok], i) => (
            <div className="brow" key={k}>
              <span className="k">{k}</span>
              <span className={`v cv pop${ok ? '' : ' fix'}`} style={d(2.7 + i * 0.4)}>{v}</span>
              <span className={`tk pop${ok ? '' : ' fix'}`} style={d(2.9 + i * 0.4)}>{ok ? '✓' : '!'}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

const SCENES: Record<StepId, { title: string; body: () => ReactNode }> = {
  brand: { title: 'Lumastride brand', body: BrandScene },
  ads: { title: 'Lumastride launch ads', body: AdsScene },
  media: { title: 'Lumastride launch', body: MediaScene },
  check: { title: 'Volt ad check', body: CheckScene },
}

/** One chat window: Claude's header with "A47 connected", the scene, and the reply box. Decorative. */
export function ChatScene({ id, on }: { id: StepId; on: boolean }) {
  const scene = SCENES[id]
  const Body = scene.body
  return (
    <div className="chatwin" data-scene={id} data-on={on || undefined} aria-hidden="true">
      <div className="chd">
        <ClaudeSpark />
        <span className="ttl">{scene.title}</span>
        <span className="con"><b />A47 connected</span>
      </div>
      <div className="cbody"><Body /></div>
      <div className="cin"><span>Reply to Claude…</span><i /></div>
    </div>
  )
}
