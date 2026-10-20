import './mc-art.css'

// Fish's Mission Control collage (build-mc-art.py, v38): bust with a joystick, post cards on a
// timeline, "You approve". The landing's Mission Control band. Decorative: the copy beside it carries
// the meaning.
export function MissionControlArt() {
  return (
    <div className="mc-art" aria-hidden="true">
      <img className="mc-p mc-sun" src="/mission-control-demo/mc/sun.webp" width="452" height="450" style={{ left: '0.383%', top: '0.743%', width: '23.116%', zIndex: 10 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-slab" src="/mission-control-demo/mc/slab.webp" width="334" height="867" style={{ left: '9.642%', top: '4.950%', width: '17.050%', zIndex: 20 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-blocks" src="/landing/mc/blocks.webp" width="938" height="470" style={{ left: '36.398%', top: '6.931%', width: '47.893%', zIndex: 30 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-arm" src="/mission-control-demo/mc/arm.webp" width="610" height="393" style={{ left: '22.095%', top: '60.396%', width: '31.162%', zIndex: 40 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-bust" src="/mission-control-demo/mc/bust.webp" width="665" height="864" style={{ left: '4.087%', top: '10.149%', width: '33.972%', zIndex: 50 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-dot" src="/mission-control-demo/mc/dot.webp" width="188" height="188" style={{ left: '5.172%', top: '72.896%', width: '9.579%', zIndex: 60 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-timeline" src="/landing/mc/timeline.webp" width="795" height="305" style={{ left: '52.107%', top: '55.446%', width: '40.613%', zIndex: 70 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-post-1" src="/mission-control-demo/mc/post-1.webp" width="238" height="378" style={{ left: '50.319%', top: '24.010%', width: '12.133%', zIndex: 80 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-post-2" src="/mission-control-demo/mc/post-2.webp" width="232" height="338" style={{ left: '62.963%', top: '25.248%', width: '11.877%', zIndex: 90 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-post-3" src="/mission-control-demo/mc/post-3.webp" width="235" height="350" style={{ left: '76.117%', top: '24.010%', width: '12.005%', zIndex: 100 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <img className="mc-p mc-post-new" src="/landing/mc/post-new.webp" width="218" height="295" style={{ left: '88.506%', top: '28.465%', width: '11.111%', zIndex: 110 }} alt="" decoding="async" loading="lazy" draggable={false} />
      <svg className="mc-wire" viewBox="52 70 1566 808" focusable="false">
        <path className="hair" d="M145 212H250" />
        <path d="M951 566V594" />
        <path d="M881 728C850 742 760 790 690 805C640 815 585 818 572 800C562 785 600 765 660 745C740 718 860 690 925 688C955 687 955 705 930 715C910 723 896 726 881 728" />
        <circle cx="606" cy="815" r="10" />
      </svg>
      <span className="mc-say" style={{ left: '73.51%', top: '78.51%', width: '14.51%', height: '7.03%' }}>You approve</span>
    </div>
  )
}
