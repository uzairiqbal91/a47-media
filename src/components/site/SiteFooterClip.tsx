'use client'

import { useEffect, useRef } from 'react'

// The landing's footer clip on the content pages: silent, loads only near the footer and only after the
// visitor's first gesture (never on load), pauses off screen. Under reduced motion or Save-Data the
// poster frame stays, nothing moves. Same rules as the landing runtime's #footVid.
export function SiteFooterClip() {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = ref.current
    const foot = video?.closest('footer')
    if (!video || !foot) return
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const holdPoster = () => {
      video.pause()
      if (video.getAttribute('src')) {
        video.removeAttribute('src')
        video.load()
      }
      video.classList.remove('on')
      video.classList.add('still')
    }
    if (motion.matches || saveData || !('IntersectionObserver' in window)) {
      holdPoster()
      return
    }

    video.muted = true
    let near = false
    let armed = false
    let stopped = false
    const start = () => {
      if (stopped || motion.matches || !near || !armed) return
      if (!video.getAttribute('src') && video.dataset.src) video.setAttribute('src', video.dataset.src)
      Promise.resolve(video.play()).then(() => {
        if (!stopped && !motion.matches) video.classList.add('on')
      }).catch(() => {})
    }

    const armCtrl = new AbortController()
    const arm = () => {
      armed = true
      armCtrl.abort()
      start()
    }
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.addEventListener(type, arm, { capture: true, passive: true, signal: armCtrl.signal })
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (!entry) return
        near = entry.isIntersecting
        if (!near) video.pause()
        else start()
      },
      { rootMargin: '300px' },
    )
    observer.observe(foot)

    const onMotion = () => {
      if (!motion.matches) return
      stopped = true
      holdPoster()
      armCtrl.abort()
      observer.disconnect()
    }
    motion.addEventListener('change', onMotion)

    return () => {
      stopped = true
      armCtrl.abort()
      motion.removeEventListener('change', onMotion)
      observer.disconnect()
      video.pause()
    }
  }, [])

  return (
    <video
      ref={ref}
      className="foot-vid"
      muted
      loop
      playsInline
      preload="none"
      tabIndex={-1}
      poster="/landing/footer.jpg"
      data-src="/landing/footer.mp4"
      disablePictureInPicture
    />
  )
}
