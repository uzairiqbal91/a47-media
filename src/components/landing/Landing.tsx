'use client'

import { useEffect, useRef, type CSSProperties } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { MusicCard } from '@/components/ui/music-card'
import { PlainButton } from '@/components/ui/plain-button'
import { IMAGE_CARDS, STUDIO } from './landing-data'
import { clock, imagePanel, initLanding, studioPanel } from './landing-runtime'
import { SocialLinks, Wordmark } from './LandingMarks'
import { MissionControlArt } from './MissionControlArt'
import './landing.css'

// The signed-out homepage, ported from Fish's landing redesign R5 (look signed by Fish, 2 Oct).
// The wall cards, the studio examples, the use-case showcase, the gallery and the FAQ are filled in
// by landing-runtime.ts. Every claim here stands on its own: the prototype's build notes aren't
// shipped, so a line they qualified was checked against the product code or softened (ENG-1015).

// The makers whose models A47 runs, as their own logos. Sizes match the pricing page's RUNS_ON strip; Qwen and ILMU
// (the voices) are not on pricing, so they take the strip's default height.
const RUNS_ON = [
  { logo: '/landing/logos/bytedance-seed.png', alt: 'ByteDance Seed', size: 'sd' },
  { logo: '/landing/logos/kling.svg', alt: 'Kling', size: '' },
  { logo: '/landing/logos/minimax.png', alt: 'MiniMax', size: 'mm' },
  { logo: '/landing/logos/google-g.png', alt: 'Google', size: 'gg', label: 'Nano Banana' },
  { logo: '/landing/logos/openai.svg', alt: 'OpenAI', size: 'oa' },
  { logo: '/landing/logos/qwen.png', alt: 'Qwen', size: '' },
  { logo: '/landing/logos/ilmu.svg', alt: 'ILMU', size: 'il' },
] as { logo: string; alt: string; size: string; label?: string }[]

function RunsOnLogos({ hidden = false }: { hidden?: boolean }) {
  return (
    <>
      {RUNS_ON.map((l) => {
        const key = `${l.alt}${hidden ? '-2' : ''}`
        // eslint-disable-next-line @next/next/no-img-element -- maker logo in a scrolling strip
        const img = <img key={key} className={l.size} src={l.logo} alt={hidden || l.label ? '' : l.alt} aria-hidden={hidden || undefined} loading="lazy" decoding="async" />
        // A mark with its model name beside it (Google's G + Nano Banana): the text is the accessible name.
        // The duplicate strip is aria-hidden, but that wrapper is display:contents, which some
        // browsers drop from the accessibility tree. Hide each copy itself.
        return l.label ? <span key={key} className="lk" aria-hidden={hidden || undefined}>{img}<span>{l.label}</span></span> : img
      })}
    </>
  )
}

// Image studio, card 01 Make (ENG-1408, Fish signed prototype v6): the four runs as buttons. Hover, tap or Tab to
// one and landing-runtime.ts rings it and swaps the line under the grid to describe it.
function ImageMakePanel() {
  const items = STUDIO.i1.items.slice(0, 4)
  const r = (w?: number, h?: number) => (w && h ? w / h : 0.558)
  const rsum = items.slice(0, 2).reduce((a, it) => a + r(it.w, it.h), 0)
  const frame = { '--rows': 2, '--rsum': rsum.toFixed(4), '--gh': '8px', '--gv': '8px' } as CSSProperties
  return (
    <div className="st-panel ih" data-ih="make">
      <div className="st-frame is-grid is-fit ih-grid" role="group" aria-label="Four runs" style={frame}>
        {items.map((it, k) => (
          <PlainButton key={it.poster ?? k} className="st-pane ih-pick" data-k={k} aria-pressed="false" aria-label={IMAGE_CARDS.i1.lines[k]}
            style={{ '--r': r(it.w, it.h).toFixed(4) } as CSSProperties}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a real A47 output, sized by the frame */}
            <img src={it.poster} alt="" loading="lazy" decoding="async" draggable={false} />
          </PlainButton>
        ))}
      </div>
      <div className="st-cap ih-cap" aria-live="polite">
        <p className="ih-line">{IMAGE_CARDS.i1.rest}</p>
        <p className="st-credit">{STUDIO.i1.caption}</p>
      </div>
    </div>
  )
}

// showPricing: the footer links to /pricing while it is switched on (ENG-1301, isPricingPageEnabled, on by default).
export function Landing({ showPricing = false }: { showPricing?: boolean } = {}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const router = useRouter()

  useEffect(() => {
    if (!rootRef.current) return
    return initLanding(rootRef.current, { navigate: (href) => router.push(href) })
  }, [router])

  return (
    <div className="landing-r5" ref={rootRef}>
      <a
        href="#top"
        className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:m-2 focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Skip to content
      </a>

      {/* ENG-2143: the launch banner for /mcp (Andre, 17 Nov: homepage banner and footer, not the header). */}
      <Link className="mcp-banner" href="/mcp">
        <span className="mcp-banner-new">New</span>
        <span>Your whole studio, inside Claude and ChatGPT</span>
        <span className="mcp-banner-go" aria-hidden="true">See how →</span>
      </Link>

      <header className="wrap nav">
        <a className="wordmark" href="#top"><Wordmark /></a>
        <div className="actions">
          <Link className="textlink signin" href="/auth/login">Sign in</Link>
          <a className="pill sm" href="/auth/sign-up" id="startCreating">Start free</a>
        </div>
      </header>

      <main id="top">
        {/* 1 · Hero: the curved wall */}
        <section className="wall" aria-label="Examples you can start from" id="wall">
          <div className="stage" id="stage"><div className="ring" id="ring"></div></div>
          <PlainButton className="arrow prev" id="prev" type="button" aria-label="Previous examples">‹</PlainButton>
          <PlainButton className="arrow next" id="next" type="button" aria-label="Next examples">›</PlainButton>
          <div className="added-tip" id="addedTip" aria-hidden="true">Prompt added ↓</div>
        </section>

        <section className="ask" id="ask">
          <h1>Create any <span className="rot" id="rot"><span className="rot-text">reel</span></span><br />you can imagine</h1>
          <form className="box" id="box" autoComplete="off">
            <div className="source" id="source" hidden>
              <span id="sourceText"></span>
              <PlainButton type="button" className="listen" id="sourceListen" hidden></PlainButton>
              <PlainButton type="button" id="clearSource" aria-label="Clear the borrowed prompt">✕</PlainButton>
            </div>
            <div className="row">
              <PlainButton type="button" className="attach" id="attach" aria-label="Add a photo">+</PlainButton>
              {/* 40px: the height the runtime gives the empty box (content-box, under its 8px top padding) */}
              <textarea id="prompt" rows={1} style={{ height: 40 }} aria-label="Describe what to make" placeholder="Describe a video, an image or a voiceover, or pick a clip above."></textarea>
              <PlainButton type="submit" className="send" id="send" aria-label="Create" disabled>→</PlainButton>
            </div>
            <div className="types" role="radiogroup" aria-label="What to make">
              <PlainButton type="button" className="type" role="radio" aria-checked="true" data-type="Video">Video</PlainButton>
              <PlainButton type="button" className="type" role="radio" aria-checked="false" data-type="Image">Image</PlainButton>
              <PlainButton type="button" className="type" role="radio" aria-checked="false" data-type="Voice">Audio</PlainButton>
            </div>
          </form>
        </section>

        {/* Runs on (Fish, 20 Oct, after Runway's model strip): every maker's own logo in one strip, moving like the
            pricing page's "Runs on" slider (same sizes, gaps and 30s loop). Files from A47 05_Brand/model-logos. */}
        <div className="wrap runs" role="region" aria-label="Model makers">
          <p>Runs on</p>
          <div className="vp">
            <div className="lt">
              <RunsOnLogos />
              <span aria-hidden="true" className="dup"><RunsOnLogos hidden /></span>
            </div>
          </div>
        </div>

        {/* 2 · Studios (R4): each studio in depth, as numbered cards after flora.ai's Ideate / Iterate /
            Scale row. Each card: a big number + verb, the point's real example in the middle (filled in by
            the runtime from STUDIO), the point and its line at the bottom. Video and Audio are dark bands. */}
        <section className="band-dark sec vstudio" id="studio-video" data-studio="video" aria-labelledby="studio-video-h">
          <div className="wrap">
            <div className="vc-head">
              <div className="sec-head">
                <p className="eyebrow">Video</p>
                <h2 id="studio-video-h">Direct every shot</h2>
                <p className="vc-sub">Create, direct or remake every possible wildest imagination you can work out.</p>
              </div>
              <a className="pill st-start" href="/auth/sign-up">Start free</a>
            </div>
            {/* Below 960px the row scrolls sideways with nothing focusable in it, so it takes focus itself and the
                arrow keys scroll it. */}
            <div className="vc-grid" tabIndex={0} role="region" aria-label="Video studio examples">
              <article className="vc-card" data-slot="v1" aria-labelledby="vc1-t">
                <h3 className="vc-title"><span className="vc-num">01</span>Direct</h3>
                <div className="vc-demo" dangerouslySetInnerHTML={{ __html: studioPanel('v1') }}></div>
                <div className="vc-foot">
                  <p className="vc-point" id="vc1-t">Pick the camera move</p>
                  <p>Twelve moves, from a drone push-in to a whip pan. Pick one and A47 writes it into your prompt.</p>
                </div>
              </article>

              <article className="vc-card" data-slot="v2" aria-labelledby="vc2-t">
                <h3 className="vc-title"><span className="vc-num">02</span>Animate</h3>
                <div className="vc-demo" dangerouslySetInnerHTML={{ __html: studioPanel('v2') }}></div>
                <div className="vc-foot">
                  <p className="vc-point" id="vc2-t">Start from your own picture</p>
                  <p>Add a start picture. Some models also take an end picture.</p>
                </div>
              </article>

              <article className="vc-card" data-slot="v3" aria-labelledby="vc3-t">
                <h3 className="vc-title"><span className="vc-num">03</span>Extend</h3>
                <div className="vc-demo" dangerouslySetInnerHTML={{ __html: studioPanel('v3') }}></div>
                <div className="vc-foot">
                  <p className="vc-point" id="vc3-t">Edit or extend a clip</p>
                  <p>Change part of a clip you made, or carry it on for more seconds.</p>
                </div>
              </article>
            </div>
            <PlainButton className="vc-toggle" type="button" aria-label="Pause videos" hidden></PlainButton>
          </div>
        </section>

        <section className="sec vstudio" id="studio-image" data-studio="image" aria-labelledby="studio-image-h">
          <div className="wrap">
            <div className="vc-head">
              <div className="sec-head">
                <p className="eyebrow">Image</p>
                <h2 id="studio-image-h">Make the picture you had in mind</h2>
                <p className="vc-sub">Generate, place or retouch any picture you can imagine, down to the last detail.</p>
              </div>
              <a className="pill st-start" href="/auth/sign-up">Start free</a>
            </div>
            <div className="vc-grid" tabIndex={0} role="region" aria-label="Image studio examples">
              <article className="vc-card" data-slot="i1" aria-labelledby="ic1-t">
                <h3 className="vc-title"><span className="vc-num">01</span>Make</h3>
                <div className="vc-demo"><ImageMakePanel /></div>
                <div className="vc-foot">
                  <p className="vc-point" id="ic1-t">Up to 4 images from one prompt</p>
                  <p>Make up to four at once and keep the one that works.</p>
                </div>
              </article>

              <article className="vc-card" data-slot="i2" aria-labelledby="ic2-t">
                <h3 className="vc-title"><span className="vc-num">02</span>Place</h3>
                <div className="vc-demo" dangerouslySetInnerHTML={{ __html: imagePanel('i2') }}></div>
                <div className="vc-foot">
                  <p className="vc-point" id="ic2-t">Put your product in</p>
                  <p>Add your product photo as a reference and place it in a new scene.</p>
                </div>
              </article>

              <article className="vc-card" data-slot="i3" aria-labelledby="ic3-t">
                <h3 className="vc-title"><span className="vc-num">03</span>Retouch</h3>
                <div className="vc-demo" dangerouslySetInnerHTML={{ __html: imagePanel('i3') }}></div>
                <div className="vc-foot">
                  <p className="vc-point" id="ic3-t">Change one part only</p>
                  <p>Select an area and redo just that. The rest stays as it is.</p>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section className="band-dark sec vstudio" id="studio-audio" data-studio="audio" aria-labelledby="studio-audio-h">
          <div className="wrap">
            <div className="vc-head">
              <div className="sec-head">
                <p className="eyebrow">Audio</p>
                <h2 id="studio-audio-h">Give it a voice and a sound</h2>
                <p className="vc-sub">Bring your videos to life with voiceovers and immersive background sound.</p>
              </div>
              <a className="pill st-start" href="/auth/sign-up">Start free</a>
            </div>
            <div className="vc-grid is-two">
              <article className="vc-card" data-slot="a1" aria-labelledby="ac1-t">
                <h3 className="vc-title"><span className="vc-num">01</span>Voiceover</h3>
                <div className="vc-demo vc-sound" role="group" aria-label="Voice samples"></div>
                <div className="vc-foot">
                  <p className="vc-point" id="ac1-t">A voiceover from your script</p>
                  <p>Sixteen voices. Play each one before you choose.</p>
                </div>
              </article>

              <article className="vc-card" data-slot="a2" aria-labelledby="ac2-t">
                <h3 className="vc-title"><span className="vc-num">02</span>Sound</h3>
                <div className="vc-demo vc-sound" role="group" aria-label="Sound scenes">
                  {/* The page's one player (landing-runtime) plays these: it finds each card by data-src and sets
                      data-playing on it. */}
                  <ul className="sn-list">
                    {STUDIO.a2.items.map((it) => (
                      <li key={it.title}>
                        <MusicCard
                          title={it.title}
                          subtitle={[it.model, clock(it.dur)].filter(Boolean).join(' · ')}
                          image={it.image ?? ''}
                          alt={it.alt}
                          data-src={it.audio}
                          data-dur={it.dur}
                          data-title={it.title}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="vc-foot">
                  <p className="vc-point" id="ac2-t">Sound for a scene</p>
                  <p>Describe a place and a moment. Seed Audio 1.0 makes the sound.</p>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* 3 · Use cases: the scroll-driven showcase (Fish, v24; four use cases from R3).
            One pinned media card per use case; scrolling (or a pill) moves between them. */}
        <section className="fs" id="casesShow" aria-labelledby="fsHead">
          <div className="fs-stage">
            <div className="fs-inner">
              <div className="fs-head">
                <h2 id="fsHead">Be creative without boundaries</h2>
                <p className="fs-lede">The sky is only your limit. Explore every idea you have, be it your next product launch, cinematic vlogs or engaging UGC videos. We&apos;ve got you covered.</p>
              </div>
              <div className="fs-card">
                <div className="fs-media" id="fsMedia"></div>
                <div className="fs-scrim" aria-hidden="true"></div>
                <p className="fs-count" id="fsCount" aria-hidden="true"></p>
                <ol className="fs-list" id="fsList" aria-label="Use cases"></ol>
                <PlainButton className="fs-toggle fs-sound" id="fsSound" type="button" aria-pressed="false" aria-label="Turn sound on" hidden></PlainButton>
                <PlainButton className="fs-toggle" id="fsToggle" type="button" aria-label="Pause videos"></PlainButton>
              </div>
            </div>
          </div>
        </section>

        {/* 4 · The gallery (R5: a light band with Fish's Figma heading, frame 42:90) */}
        <section className="sec" id="made">
          <div className="wrap">
            <div className="made-top">
              <h2>Discover what you can make with <span className="h-accent">A47</span></h2>
            </div>
            <div className="masonry" id="masonry"></div>
            <div className="made-more"><PlainButton className="pill ghost sm" type="button" data-soon="Explore">See all in Explore</PlainButton></div>
          </div>
        </section>

        {/* 5 · Mission Control: Fish's collage. R5 copy from Fish's Figma (frame 42:90): Featuring / We help you
            run your socials / View Demo, which opens the client preview. */}
        <section className="wrap sec mc" id="mission-control">
          <div className="mc-copy">
            <p className="eyebrow">Featuring</p>
            <span className="mc-rule"></span>
            <h2>We help you run your&nbsp;socials</h2>
            <p className="lede">Mission Control plans your week, drafts the posts and gets them ready to go. Nothing is posted until you approve it.</p>
            <Link className="pill mc-cta" href="/mission-control/demo">
              View Demo{' '}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 8h11M9 3.5 13.5 8 9 12.5" /></svg>
            </Link>
          </div>

          <MissionControlArt />
        </section>

        {/* 6 · FAQ */}
        <section className="wrap sec faq-grid" id="faq">
          <div className="sec-head" style={{ alignContent: 'start' }}>
            <h2>Common questions</h2>
          </div>
          <div className="qs" id="qs"></div>
        </section>
      </main>

      {/* 7 · Footer: the dark masthead with Fish's clip as the ground */}
      <footer className="foot">
        <div className="foot-media" aria-hidden="true">
          <video
            className="foot-vid"
            id="footVid"
            muted
            loop
            playsInline
            preload="none"
            tabIndex={-1}
            poster="/landing/footer.jpg"
            data-src="/landing/footer.mp4"
            disablePictureInPicture
          ></video>
        </div>
        <div className="foot-ghost" aria-hidden="true"><Wordmark decorative /></div>
        <div className="wrap foot-grid">
          <div className="masthead">
            <a className="wordmark" href="#top"><Wordmark /></a>
            <p className="cright">Copyright © 2026 A47 Media<br />All rights reserved.</p>
            <SocialLinks />
          </div>
          <div className="col"><h3>Company</h3><ul>
            <li><Link href="/about-us">About us</Link></li>
            <li><Link href="/showcase">Showcase</Link></li>
            <li><Link href="/contact">Contact</Link></li>
            <li><Link href="/ads">For advertisers</Link></li>
            <li><Link href="/mcp">A47 for Claude and ChatGPT</Link></li>
            <li><Link href="/developers">Developers</Link></li>
            {showPricing && <li><Link href="/pricing">Pricing</Link></li>}
          </ul></div>
          <div className="col"><h3>Legal</h3><ul>
            <li><Link href="/terms-of-service">Terms</Link></li>
            <li><Link href="/privacy-policy">Privacy</Link></li>
          </ul></div>
        </div>
        {/* Fish, 19 Oct: no newsletter signup. The rule and the room for the ghost wordmark stay. */}
        <div className="wrap foot-base" aria-hidden="true"></div>
      </footer>

      <dialog id="recipe" aria-labelledby="recipeTitle">
        <PlainButton className="close" type="button" id="closeRecipe" aria-label="Close">✕</PlainButton>
        <div className="recipe" id="recipeBody"></div>
      </dialog>

      <div className="toast" id="toast" role="status" aria-live="polite"></div>
    </div>
  )
}
