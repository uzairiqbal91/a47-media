'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { MusicCard } from '@/components/ui/music-card'
import { STUDIO } from './landing-data'
import { clock, initLanding, studioPanel } from './landing-runtime'
import { SocialLinks, Wordmark } from './LandingMarks'
import './landing.css'

// The signed-out homepage, ported from Fish's landing redesign R5 (look signed by Fish, 2 Oct).
// The wall cards, the studio examples, the use-case showcase, the gallery and the FAQ are filled in
// by landing-runtime.ts. Every claim here stands on its own: the prototype's build notes aren't
// shipped, so a line they qualified was checked against the product code or softened (ENG-1015).
export function Landing() {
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
              <button type="button" className="listen" id="sourceListen" hidden></button>
              <button type="button" id="clearSource" aria-label="Clear the borrowed prompt">✕</button>
            </div>
            <div className="row">
              <button type="button" className="attach" id="attach" aria-label="Add a photo">+</button>
              {/* 40px: the height the runtime gives the empty box (content-box, under its 8px top padding) */}
              <textarea id="prompt" rows={1} style={{ height: 40 }} aria-label="Describe what to make" placeholder="Describe a video, an image or a voiceover, or pick a clip above."></textarea>
              <button type="submit" className="send" id="send" aria-label="Create" disabled>→</button>
            </div>
            <div className="types" role="radiogroup" aria-label="What to make">
              <button type="button" className="type" role="radio" aria-checked="true" data-type="Video">Video</button>
              <button type="button" className="type" role="radio" aria-checked="false" data-type="Image">Image</button>
              <button type="button" className="type" role="radio" aria-checked="false" data-type="Voice">Audio</button>
            </div>
          </form>
        </section>

        {/* 2 · Studios (R4): each studio in depth, as numbered cards after flora.ai's Ideate / Iterate /
            Scale row. Each card: a big number + verb, the point's real example in the middle (filled in by
            the runtime from STUDIO), the point and its line at the bottom. Video and Audio are dark bands. */}
        <section className="band-dark sec vstudio" id="studio-video" data-studio="video" aria-labelledby="studio-video-h">
          <div className="wrap">
            <div className="vc-head">
              <div className="sec-head">
                <p className="eyebrow">Video</p>
                <h2 id="studio-video-h">Direct every shot</h2>
                <p className="vc-sub">Runs on Seedance 2.5, Seedance 2.0, Kling 3.0, Kling 3.0 Omni and Kling 3.0 Turbo</p>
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
            <button className="vc-toggle" type="button" aria-label="Pause videos" hidden></button>
          </div>
        </section>

        <section className="sec vstudio" id="studio-image" data-studio="image" aria-labelledby="studio-image-h">
          <div className="wrap">
            <div className="vc-head">
              <div className="sec-head">
                <p className="eyebrow">Image</p>
                <h2 id="studio-image-h">Make the picture you had in mind</h2>
                <p className="vc-sub">Runs on Nano Banana Pro, Seedream 5.0 Pro and GPT Image 2.5</p>
              </div>
              <a className="pill st-start" href="/auth/sign-up">Start free</a>
            </div>
            <div className="vc-grid" tabIndex={0} role="region" aria-label="Image studio examples">
              <article className="vc-card" data-slot="i1" aria-labelledby="ic1-t">
                <h3 className="vc-title"><span className="vc-num">01</span>Choose</h3>
                <div className="vc-demo" dangerouslySetInnerHTML={{ __html: studioPanel('i1') }}></div>
                <div className="vc-foot">
                  <p className="vc-point" id="ic1-t">Up to 4 images from one prompt</p>
                  <p>Make up to four at once and keep the one that works.</p>
                </div>
              </article>

              <article className="vc-card" data-slot="i2" aria-labelledby="ic2-t">
                <h3 className="vc-title"><span className="vc-num">02</span>Place</h3>
                <div className="vc-demo" dangerouslySetInnerHTML={{ __html: studioPanel('i2') }}></div>
                <div className="vc-foot">
                  <p className="vc-point" id="ic2-t">Put your product in</p>
                  <p>Add your product photo as a reference and place it in a new scene.</p>
                </div>
              </article>

              <article className="vc-card" data-slot="i3" aria-labelledby="ic3-t">
                <h3 className="vc-title"><span className="vc-num">03</span>Retouch</h3>
                <div className="vc-demo" dangerouslySetInnerHTML={{ __html: studioPanel('i3') }}></div>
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
                <div className="au-makers">
                  <p className="au-made" id="au-made">Made with</p>
                  <ul className="au-logos" aria-labelledby="au-made">
                    <li className="au-logo">Seed Audio <span className="au-ver">1.0</span></li>
                    <li className="au-logo"><img src="/landing/logos/qwen.svg" alt="" width="20" height="20" />Qwen</li>
                    <li className="au-logo"><img src="/landing/logos/ilmu.svg" alt="ILMU" width="59" height="21" /></li>
                  </ul>
                </div>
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
                <button className="fs-toggle fs-sound" id="fsSound" type="button" aria-pressed="false" aria-label="Turn sound on" hidden></button>
                <button className="fs-toggle" id="fsToggle" type="button" aria-label="Pause videos"></button>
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
            <div className="made-more"><button className="pill ghost sm" type="button" data-soon="Explore">See all in Explore</button></div>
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
            <Link className="pill mc-cta" href="/for-business/mission-control">
              View Demo{' '}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 8h11M9 3.5 13.5 8 9 12.5" /></svg>
            </Link>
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
          <div className="col"><h3>Product</h3><ul>
            <li><a href="/auth/sign-up" data-soon="Explore">Explore</a></li>
            <li><Link href="/auth/sign-up">Studio</Link></li>
            <li><a href="#mission-control">Mission Control</a></li>
            <li><a href="#" data-soon="Models">Models</a></li>
            <li><a href="#faq-free" data-faq-open="">Pricing</a></li>
          </ul></div>
          <div className="col"><h3>Use cases</h3><ul>
            <li><a href="#casesShow" data-rail="launch">Product launch</a></li>
            <li><a href="#casesShow" data-rail="vlog">Cinematic vlogs</a></li>
            <li><a href="#casesShow" data-rail="ugc">UGC videos</a></li>
            <li><a href="#casesShow" data-rail="commentary">Commentaries</a></li>
          </ul></div>
          <div className="col"><h3>Company</h3><ul>
            <li><Link href="/company">About</Link></li>
            <li><Link href="/for-business">For business</Link></li>
            <li><a href="#" data-soon="Careers">Careers</a></li>
            <li><Link href="/contact">Contact</Link></li>
          </ul></div>
          <div className="col"><h3>Legal</h3><ul>
            <li><Link href="/terms-of-service">Terms</Link></li>
            <li><Link href="/privacy-policy">Privacy</Link></li>
          </ul></div>
        </div>
        <div className="wrap foot-base">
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
