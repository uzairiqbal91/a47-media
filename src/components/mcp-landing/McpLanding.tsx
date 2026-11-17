import { Archivo } from 'next/font/google'
import Link from 'next/link'
import { AGENCY_POINTS, BRANDS, FAQ, HERO, PROMPTS, SIGN_UP_HREF } from './mcp-content'
import { McpAutoplay, McpConnect, McpFilm, McpHowItWorks } from './McpClient'
import { ClaudeSpark, OpenAiBlossom } from './McpMarks'
import { AdOverlay, Clip } from './McpScenes'
import './mcp-landing.css'

// The launch film's display face: Archivo, expanded. Loaded for this page only.
const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], display: 'swap', variable: '--font-archivo' })

// /mcp (ENG-2143): the A47 MCP page for marketing teams and agencies, in the launch film's look (ENG-2125).
// Server-rendered; the clips, the "How it works" chat, the film's sound button and the connect tabs are
// the client parts (McpClient).

function StartFree({ className = 'btn' }: { className?: string }) {
  return <a className={className} href={SIGN_UP_HREF}>Start free <span aria-hidden="true">→</span></a>
}

function FreeLine({ showPricing }: { showPricing: boolean }) {
  return (
    <p className="free-line">
      Free to start{showPricing && <> · <Link href="/pricing">See pricing</Link></>}
    </p>
  )
}

function WorksWith() {
  return (
    <div className="works">
      <span className="works-k">Works with</span>
      <span className="works-app"><ClaudeSpark />Claude</span>
      <span className="works-app"><OpenAiBlossom />ChatGPT</span>
    </div>
  )
}

export function McpLanding({ showPricing }: { showPricing: boolean }) {
  return (
    <div className={`mcp-lp ${archivo.variable}`}>
      <McpAutoplay />

      {/* 1 · Hero: the film's footage, no words burned in, under the line the film ends on. */}
      <section className="hero" aria-labelledby="mcp-h1">
        <div className="hero-media" aria-hidden="true">
          <video data-src="/mcp/hero-loop.mp4" poster="/mcp/hero-loop.jpg" muted loop playsInline preload="none" tabIndex={-1} disablePictureInPicture />
        </div>
        <div className="hero-in wrap">
          <p className="eyebrow"><span className="dot" />{HERO.eyebrow}</p>
          <h1 id="mcp-h1">
            Your whole studio,
            <br />
            inside{' '}
            <span className="rot" aria-hidden="true">
              <span className="r1">Claude.</span>
              <span className="r2">ChatGPT.</span>
            </span>
            <span className="sr-only">Claude and ChatGPT.</span>
          </h1>
          <p className="hero-sub">{HERO.sub}</p>
          <div className="hero-ctas">
            <StartFree />
            <a className="btn ghost" href="#film">Watch the film</a>
          </div>
          <FreeLine showPricing={showPricing} />
          <WorksWith />
        </div>
        <a className="scroll-cue" href="#film" aria-label="Scroll to the film"><i /></a>
      </section>

      {/* 2 · The launch film in a cinema frame that opens up as it scrolls in. */}
      <section className="film" id="film" aria-labelledby="film-h">
        <div className="wrap">
          <div className="film-head">
            <h2 id="film-h">One chat. <span className="grad">A whole campaign.</span></h2>
            <p>45 seconds, made with A47 inside Claude. Every shot, poster and ad in it came from a chat message.</p>
          </div>
          <McpFilm />
        </div>
      </section>

      {/* 3 · The prompts, as a moving strip: this is all anyone types. */}
      <div className="prompts" role="region" aria-label="Things people ask A47">
        <div className="prompts-track">
          {[0, 1].map((copy) => (
            <ul key={copy} aria-hidden={copy === 1 || undefined}>
              {PROMPTS.map((p) => <li key={p}><ClaudeSpark />{p}</li>)}
            </ul>
          ))}
        </div>
      </div>

      {/* 4 · How it works: four steps, one chat. */}
      <section className="how" id="how" aria-labelledby="how-h">
        <div className="wrap">
          <div className="sec-head">
            <p className="kicker">How it works</p>
            <h2 id="how-h">Just ask. <span className="grad">A47 does the making.</span></h2>
            <p>Brief it like you would brief your best designer, in the chat you already use. Each step below is a real A47 tool your AI calls for you.</p>
          </div>
          <McpHowItWorks />
        </div>
      </section>

      {/* 5 · Any brand. */}
      <section className="brands" aria-labelledby="brands-h">
        <div className="wrap">
          <div className="sec-head">
            <p className="kicker">Any brand</p>
            <h2 id="brands-h">Coffee on Monday. <span className="grad">Skincare on Tuesday.</span></h2>
            <p>Every client gets its own brand, with its own look and voice. Switch between them by name.</p>
          </div>
        </div>
        <div className="brand-row" tabIndex={0} role="region" aria-label="Examples for five brands">
          {BRANDS.map((b) => (
            <figure className="brand-card" key={b.name}>
              <Clip name={b.clip} />
              <figcaption>
                <span className="bc-name">{b.name}</span>
                <span className="bc-ask"><ClaudeSpark />{b.prompt}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      {/* 6 · Every screen: the film's closing world, rebuilt live. */}
      <section className="camp" aria-labelledby="camp-h">
        <div className="wrap">
          <div className="sec-head center">
            <p className="kicker">Every screen</p>
            <h2 id="camp-h">From one chat <span className="grad">to everywhere your customers look.</span></h2>
            <p>One brief becomes the billboard, the TikTok, the Instagram ad, the banner and the street poster. Same brand, every size.</p>
          </div>
        </div>
        <div className="camp-scroll" tabIndex={0} role="region" aria-label="One campaign on five screens. Scroll sideways on a phone.">
          <div className="camp-world" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element -- the scene's backdrop */}
            <img className="cw-bg" src="/mcp/bg-plaza.jpg" alt="" loading="lazy" />
            <i className="cw-post" style={{ left: '36.46%' }} /><i className="cw-post" style={{ left: '62.19%' }} />
            <i className="cw-lamp" />
            <div className="cw-bb"><Clip name="c1" /><AdOverlay wide /></div>
            <span className="cw-lab" style={{ left: '29.17%', top: '48.1%', width: '41.67%' }}>Billboard</span>
            <div className="cw-phone">
              <div className="scr">
                <Clip name="h2" />
                <div className="grad-ov" />
                <div className="tabs">Following<b>For You</b></div>
                <div className="side"><i className="av" /><i>♥</i>128K<i>💬</i>2,104<i>↗</i>Share</div>
                <div className="cap"><b>@lumastride</b>Run electric. The Volt is here ⚡ #running #newdrop</div>
              </div>
              <div className="notch" />
            </div>
            <span className="cw-lab" style={{ left: '8.85%', top: '77.4%', width: '15.63%' }}>TikTok</span>
            <i className="cw-post sm" />
            {/* eslint-disable-next-line @next/next/no-img-element -- poster in the scene */}
            <div className="cw-lbx"><img src="/mcp/i1-lumastride-poster.jpg" alt="" loading="lazy" /><AdOverlay /></div>
            <span className="cw-lab" style={{ left: '76.56%', top: '70%', width: '15.63%' }}>Street poster</span>
            <div className="cw-ig">
              <div className="top"><i /><b>lumastride</b><span>Sponsored</span></div>
              <div className="md"><Clip name="c3" /><AdOverlay /></div>
              <div className="bar">Shop now<em>›</em></div>
            </div>
            <span className="cw-lab" style={{ left: '31.25%', top: '90.2%', width: '17.19%' }}>Instagram ad</span>
            <div className="cw-br">
              <div className="tb"><i /><i /><i /><span>runnersdaily.com</span></div>
              <div className="md"><Clip name="c4" /><AdOverlay wide /></div>
            </div>
            <span className="cw-lab" style={{ left: '51.56%', top: '81.67%', width: '20.83%' }}>Web banner</span>
          </div>
        </div>
      </section>

      {/* 7 · For agencies. */}
      <section className="agency" aria-labelledby="agency-h">
        <div className="wrap">
          <div className="sec-head">
            <p className="kicker">For marketing teams and agencies</p>
            <h2 id="agency-h">Built for teams that make content <span className="grad">for many brands.</span></h2>
          </div>
          <ul className="agency-grid">
            {AGENCY_POINTS.map((p, i) => (
              <li key={p.title}>
                <span className="ag-num">0{i + 1}</span>
                <h3>{p.title}</h3>
                <p>{p.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* 8 · Connect. */}
      <section className="connect" id="connect" aria-labelledby="connect-h">
        <div className="wrap connect-grid">
          <div className="sec-head">
            <p className="kicker">Get started</p>
            <h2 id="connect-h">Connected in <span className="grad">three steps.</span></h2>
            <p>No code and no installs. A47 plugs into Claude and ChatGPT through MCP, the open standard AI apps use to work with other tools.</p>
          </div>
          <McpConnect signUpHref={SIGN_UP_HREF} />
        </div>
      </section>

      {/* 9 · Questions. */}
      <section className="faq" aria-labelledby="faq-h">
        <div className="wrap faq-grid">
          <h2 id="faq-h">Questions</h2>
          <div className="faq-list">
            {FAQ.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* 10 · Closing call to action. */}
      <section className="closing" aria-labelledby="closing-h">
        <div className="closing-media" aria-hidden="true"><Clip name="c5" /></div>
        <div className="wrap closing-in">
          <h2 id="closing-h">Your next campaign is <span className="grad">one sentence away.</span></h2>
          <div className="hero-ctas center"><StartFree /></div>
          <FreeLine showPricing={showPricing} />
        </div>
      </section>
    </div>
  )
}
