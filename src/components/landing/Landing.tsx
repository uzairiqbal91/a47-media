'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { initLanding } from './landing-runtime'
import { ModelLogos, SocialLinks, Wordmark } from './LandingMarks'
import './landing.css'

// The signed-out homepage, ported from Fish's landing prototype v39 (look signed by Fish).
// The wall cards, use-case showcase, gallery, collages and FAQ are filled in by landing-runtime.ts.
export function Landing() {
  const rootRef = useRef<HTMLDivElement>(null)
  const router = useRouter()

  useEffect(() => {
    if (!rootRef.current) return
    return initLanding(rootRef.current, { navigate: (href) => router.push(href) })
  }, [router])

  return (
    <div className="landing-v38" ref={rootRef}>
      <a
        href="#top"
        className="sr-only focus:not-sr-only focus:absolute focus:z-[100] focus:m-2 focus:rounded-md focus:bg-[#973126] focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>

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
          <button className="arrow prev" id="prev" type="button" aria-label="Previous examples">‹</button>
          <button className="arrow next" id="next" type="button" aria-label="Next examples">›</button>
          <div className="added-tip" id="addedTip" aria-hidden="true">Prompt added ↓</div>
        </section>

        <section className="ask" id="ask">
          <h1>Create any <span className="rot" id="rot"><span className="rot-text">reel</span></span><br />you can imagine</h1>
          <form className="box" id="box" autoComplete="off">
            <div className="source" id="source" hidden>
              <span id="sourceText"></span>
              <button type="button" id="clearSource" aria-label="Clear the borrowed prompt">✕</button>
            </div>
            <div className="row">
              <button type="button" className="attach" id="attach" aria-label="Add a photo">+</button>
              <textarea id="prompt" rows={1} aria-label="Describe what to make" placeholder="Describe a video, an image or a voiceover, or pick a clip above."></textarea>
              <button type="submit" className="send" id="send" aria-label="Create" disabled>→</button>
            </div>
            <div className="types" role="radiogroup" aria-label="What to make">
              <button type="button" className="type" role="radio" aria-checked="true" data-type="Video">Video</button>
              <button type="button" className="type" role="radio" aria-checked="false" data-type="Image">Image</button>
              <button type="button" className="type" role="radio" aria-checked="false" data-type="Voice">Voice</button>
            </div>
          </form>
        </section>

        <div className="wrap"><hr className="rule" /></div>

        {/* 2 · Models line */}
        <div className="wrap models">
          <span className="models-lead">Runs on</span>
          <ModelLogos />
        </div>
        <div className="wrap"><hr className="rule" /></div>

        {/* 3 · What you can make: Fish's collage columns */}
        <section className="wrap sec" id="how">
          <div className="sec-head make-head">
            <h2>From one sentence to a <span className="hi">masterpiece</span> worth posting</h2>
            <img className="make-rule" src="/landing/step/bar.webp" alt="" decoding="async" />
          </div>
          <div className="steps">
            <article className="step">
              <div className="art" id="art-images"></div>
              <div className="step-copy">
                <p className="k-label">Images</p>
                <h3>Explore a different look</h3>
                <p>Turn a prompt or reference into images, then refine the direction.</p>
              </div>
            </article>
            <article className="step">
              <div className="art" id="art-video"></div>
              <div className="step-copy">
                <p className="k-label">Video</p>
                <h3>Put your ideas in motion</h3>
                <p>Create video from text or supported reference media, with options to suit your idea.</p>
              </div>
            </article>
            <article className="step">
              <div className="art" id="art-voice"></div>
              <div className="step-copy">
                <p className="k-label">Voice</p>
                <h3>Give your words a voice</h3>
                <p>Turn your script into a voiceover and find a voice that fits the story.</p>
              </div>
            </article>
          </div>
        </section>

        {/* 4 · Use cases: the scroll-driven showcase (Fish, v24; the default since v39).
            One pinned media card per use case; scrolling (or a pill) moves between them. */}
        <section className="fs" id="casesShow" aria-labelledby="fsHead">
          <div className="fs-stage">
            <div className="fs-inner">
              <div className="fs-head">
                <p className="eyebrow">Use cases</p>
                <h2 id="fsHead">Start from a recipe for what you post</h2>
              </div>
              <div className="fs-card">
                <div className="fs-media" id="fsMedia" aria-hidden="true"></div>
                <div className="fs-scrim" aria-hidden="true"></div>
                <p className="fs-count" id="fsCount" aria-hidden="true"></p>
                <ol className="fs-list" id="fsList" aria-label="Use cases"></ol>
                <button className="fs-toggle fs-sound" id="fsSound" type="button" aria-pressed="false" aria-label="Turn sound on" hidden></button>
                <button className="fs-toggle" id="fsToggle" type="button" aria-label="Pause videos"></button>
              </div>
            </div>
          </div>
        </section>

        {/* 5 · Made with A47 */}
        <section className="wrap sec" id="made">
          <div className="made-top">
            <h2>Made with A47</h2>
          </div>
          <div className="masonry" id="masonry"></div>
          <div className="made-more"><button className="pill ghost sm" type="button" data-soon="Explore">See all in Explore</button></div>
        </section>

        {/* 6 · Mission Control: Fish's collage. Preview + waitlist only (627 on HOLD). */}
        <section className="wrap sec mc" id="mission-control">
          <div className="mc-copy">
            <p className="eyebrow">Coming soon</p>
            <span className="mc-rule"></span>
            <h2>We help you run your Instagram</h2>
            <p className="lede">Mission Control plans your week, drafts the posts and gets them ready to go. Nothing is posted until you approve it.</p>
            <form className="wait" id="wait">
              <input type="email" id="waitEmail" required placeholder="you@yourbrand.com" aria-label="Email for the Mission Control waitlist" />
              <button className="pill" type="submit">
                Join waitlist{' '}
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 8h11M9 3.5 13.5 8 9 12.5" /></svg>
              </button>
            </form>
          </div>

          <div className="mc-art" aria-hidden="true">
            <img className="mc-p mc-sun" src="/landing/mc/sun.webp" width="452" height="450" style={{ left: '0.383%', top: '0.743%', width: '23.116%', zIndex: 10 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-slab" src="/landing/mc/slab.webp" width="334" height="867" style={{ left: '9.642%', top: '4.950%', width: '17.050%', zIndex: 20 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-blocks" src="/landing/mc/blocks.webp" width="938" height="470" style={{ left: '36.398%', top: '6.931%', width: '47.893%', zIndex: 30 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-arm" src="/landing/mc/arm.webp" width="610" height="393" style={{ left: '22.095%', top: '60.396%', width: '31.162%', zIndex: 40 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-bust" src="/landing/mc/bust.webp" width="665" height="864" style={{ left: '4.087%', top: '10.149%', width: '33.972%', zIndex: 50 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-dot" src="/landing/mc/dot.webp" width="188" height="188" style={{ left: '5.172%', top: '72.896%', width: '9.579%', zIndex: 60 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-timeline" src="/landing/mc/timeline.webp" width="795" height="305" style={{ left: '52.107%', top: '55.446%', width: '40.613%', zIndex: 70 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-post-1" src="/landing/mc/post-1.webp" width="238" height="378" style={{ left: '50.319%', top: '24.010%', width: '12.133%', zIndex: 80 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-post-2" src="/landing/mc/post-2.webp" width="232" height="338" style={{ left: '62.963%', top: '25.248%', width: '11.877%', zIndex: 90 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-post-3" src="/landing/mc/post-3.webp" width="235" height="350" style={{ left: '76.117%', top: '24.010%', width: '12.005%', zIndex: 100 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <img className="mc-p mc-post-new" src="/landing/mc/post-new.webp" width="218" height="295" style={{ left: '88.506%', top: '28.465%', width: '11.111%', zIndex: 110 }} alt="" decoding="async" loading="lazy" draggable={false} />
            <svg className="mc-wire" viewBox="52 70 1566 808" focusable="false">
              <path className="hair" d="M145 212H250" />
              <path d="M951 566V594" />
              <path d="M881 728C850 742 760 790 690 805C640 815 585 818 572 800C562 785 600 765 660 745C740 718 860 690 925 688C955 687 955 705 930 715C910 723 896 726 881 728" />
              <circle cx="606" cy="815" r="10" />
            </svg>
            <span className="mc-say" style={{ left: '73.51%', top: '78.51%', width: '14.51%', height: '7.03%' }}>You approve</span>
          </div>
        </section>

        {/* 7 · FAQ */}
        <section className="wrap sec faq-grid" id="faq">
          <div className="sec-head" style={{ alignContent: 'start' }}>
            <h2>Common questions</h2>
          </div>
          <div className="qs" id="qs"></div>
        </section>
      </main>

      {/* 8 · Footer: the dark masthead with Fish's clip as the ground */}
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
          <div className="col"><h4>Product</h4><ul>
            <li><a href="#" data-soon="Explore">Explore</a></li>
            <li><Link href="/auth/sign-up">Studio</Link></li>
            <li><a href="#mission-control">Mission Control</a></li>
            <li><a href="#" data-soon="Models">Models</a></li>
            <li><a href="#faq-free" data-faq-open="">Pricing</a></li>
          </ul></div>
          <div className="col"><h4>Company</h4><ul>
            <li><Link href="/company">About</Link></li>
            <li><Link href="/for-business">For business</Link></li>
            <li><a href="#" data-soon="Careers">Careers</a></li>
            <li><Link href="/contact">Contact</Link></li>
          </ul></div>
          <div className="col"><h4>Legal</h4><ul>
            <li><Link href="/terms-of-service">Terms</Link></li>
            <li><Link href="/privacy-policy">Privacy</Link></li>
          </ul></div>
        </div>
        <div className="wrap foot-base">
          <p className="colophon">Every example on this page was made with A47. The model is credited on each.</p>
          <div className="news">
            <p className="news-label">Product updates and new recipes, now and then</p>
            <form id="news">
              <input type="email" id="newsEmail" required placeholder="Your email" aria-label="Email for product updates" />
              <button className="pill sm" type="submit">Subscribe</button>
            </form>
          </div>
        </div>
      </footer>

      <dialog id="recipe" aria-labelledby="recipeTitle">
        <button className="close" type="button" id="closeRecipe" aria-label="Close">✕</button>
        <div className="recipe" id="recipeBody"></div>
      </dialog>

      <div className="toast" id="toast" role="status" aria-live="polite"></div>
    </div>
  )
}
