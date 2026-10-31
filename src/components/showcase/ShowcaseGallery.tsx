'use client'

import Image from 'next/image'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PlainButton } from '@/components/ui/plain-button'
import { pieceLabel, type PortfolioPieceView } from '@/lib/portfolio/pieces'
import { cardBoxes, focusAlong, focusAt, placeCard, wallSize } from './wall-geometry'
import { ScreeningRoom } from './ScreeningRoom'

/**
 * ENG-1783 — a47media.com/showcase: the curved wall (Andre's pick A), the piece in the middle with
 * its wall label, every piece in a grid below, and C's screening room for watching with sound.
 *
 * Only the piece in the middle plays, silently and on a short loop; the rest show their still. The
 * wall never moves by itself. Reduced motion: nothing plays and the wall jumps instead of gliding.
 */

const SERVER_WIDTH = 1280

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return reduced
}

export function ShowcaseGallery({ pieces, start }: { pieces: PortfolioPieceView[]; start: number }) {
  const reducedMotion = usePrefersReducedMotion()
  const [viewport, setViewport] = useState(SERVER_WIDTH)
  const [focus, setFocus] = useState(start)
  const [current, setCurrent] = useState(start)
  const [paused, setPaused] = useState(false)
  const [inView, setInView] = useState(true)
  const [open, setOpen] = useState<number | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const target = useRef(start)
  const focusRef = useRef(start)
  const frame = useRef<number | null>(null)
  const drag = useRef<{ x: number; along: number; moved: boolean; t: number; v: number } | null>(null)
  const wheelSnap = useRef<number | null>(null)
  // The click that ends a drag is not a pick.
  const justDragged = useRef(false)

  const size = useMemo(() => wallSize(viewport), [viewport])
  const boxes = useMemo(() => cardBoxes(pieces.map((p) => p.width / p.height), size), [pieces, size])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const measure = () => setViewport(stage.clientWidth || window.innerWidth)
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(stage)
    const seen = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting))
    seen.observe(stage)
    return () => {
      resize.disconnect()
      seen.disconnect()
    }
  }, [])

  const show = useCallback((f: number) => {
    focusRef.current = f
    setFocus(f)
    setCurrent(Math.round(f))
  }, [])

  const glide = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    if (reducedMotion) {
      show(target.current)
      return
    }
    const step = () => {
      const diff = target.current - focusRef.current
      if (Math.abs(diff) < 0.002) {
        show(target.current)
        frame.current = null
        return
      }
      show(focusRef.current + diff * 0.16)
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
  }, [reducedMotion, show])

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
  }, [])

  const goTo = useCallback(
    (index: number) => {
      target.current = Math.min(Math.max(index, 0), pieces.length - 1)
      glide()
    },
    [glide, pieces.length],
  )

  // Sideways trackpad swipes and shift+wheel walk the wall; an ordinary scroll still scrolls the page.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
      show(focusAt(boxes, focusAlong(boxes, focusRef.current) + e.deltaX))
      if (wheelSnap.current !== null) window.clearTimeout(wheelSnap.current)
      wheelSnap.current = window.setTimeout(() => goTo(Math.round(focusRef.current)), 140)
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [boxes, goTo, show])

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    drag.current = { x: e.clientX, along: focusAlong(boxes, focusRef.current), moved: false, t: performance.now(), v: 0 }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    if (!d.moved && Math.abs(dx) > 6) {
      d.moved = true
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    }
    if (!d.moved) return
    const now = performance.now()
    const before = focusRef.current
    show(focusAt(boxes, d.along - dx))
    d.v = (focusRef.current - before) / Math.max(1, now - d.t)
    d.t = now
  }
  const endDrag = () => {
    const d = drag.current
    drag.current = null
    if (!d?.moved) return
    justDragged.current = true
    window.setTimeout(() => (justDragged.current = false), 0)
    // A flick carries on a little, as on the homepage.
    goTo(Math.round(focusRef.current + d.v * 180))
  }

  const pick = (index: number) => {
    if (justDragged.current) return
    if (index === current) setOpen(index)
    else goTo(index)
  }

  // From where the wall is heading, so quick presses each move one piece further.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      goTo(target.current + 1)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      goTo(target.current - 1)
    } else if (e.key === 'Enter' && e.target === e.currentTarget) {
      e.preventDefault()
      setOpen(current)
    }
  }

  // A shared link to one piece (#its-name) opens it in the screening room.
  useEffect(() => {
    const fromHash = () => {
      let slug = ''
      try {
        slug = decodeURIComponent(window.location.hash.slice(1))
      } catch {
        return
      }
      const index = pieces.findIndex((p) => p.slug === slug)
      if (index !== -1) {
        target.current = index
        show(index)
        setOpen(index)
      }
    }
    fromHash()
    window.addEventListener('hashchange', fromHash)
    return () => window.removeEventListener('hashchange', fromHash)
  }, [pieces, show])

  const openPiece = (index: number) => {
    target.current = index
    show(index)
    setOpen(index)
  }

  if (pieces.length === 0) {
    return (
      <section className="sc-empty wrap">
        <h1 className="eyebrow">A47 Showcase</h1>
        <p className="lede">The gallery is being hung. Come back soon.</p>
      </section>
    )
  }

  const lookingAt = focusAlong(boxes, focus)
  const piece = pieces[current]
  const playing = !paused && !reducedMotion && inView && open === null

  return (
    <>
      <section className="sc-hall" aria-labelledby="sc-title">
        <div className="wrap sc-hall-head">
          <h1 id="sc-title" className="eyebrow">A47 Showcase</h1>
          <p className="sc-hint">Drag or use the arrows to walk the wall</p>
        </div>

        <div
          ref={stageRef}
          className="sc-stage"
          style={{ height: size.bandHeight + 40, perspective: `${Math.round(size.radius * 1.15)}px` }}
          role="region"
          aria-roledescription="gallery wall"
          aria-label="Showcase wall. Use the left and right arrow keys to move, Enter to watch."
          tabIndex={0}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {pieces.map((p, i) => {
            const box = boxes[i]
            const at = placeCard(box, lookingAt, size)
            if (at.hidden) return null
            const isCurrent = i === current
            return (
              <div
                key={p.id}
                className={`sc-card${isCurrent ? ' is-current' : ''}`}
                aria-hidden="true"
                onClick={() => pick(i)}
                style={{
                  width: box.width,
                  height: box.height,
                  zIndex: at.zIndex,
                  transform: `translate(-50%, -50%) translate3d(${at.x}px, 0, ${at.z}px) rotateY(${at.rotate}deg)`,
                  filter: isCurrent ? undefined : `brightness(${at.dim})`,
                }}
              >
                <Image src={p.posterUrl} alt="" fill sizes={`${Math.ceil(box.width)}px`} draggable={false} priority={Math.abs(i - start) <= 1} className="sc-media" />
                {isCurrent && p.loopUrl && playing && (
                  <video className="sc-media" src={p.loopUrl} poster={p.posterUrl} muted loop playsInline autoPlay preload="auto" />
                )}
                {isCurrent && pieceLabel(p) && <span className="sc-tag">{pieceLabel(p)}</span>}
              </div>
            )
          })}
          <PlainButton type="button" className="sc-arrow prev" aria-label="Previous piece" disabled={current === 0} onClick={() => goTo(target.current - 1)}>‹</PlainButton>
          <PlainButton type="button" className="sc-arrow next" aria-label="Next piece" disabled={current === pieces.length - 1} onClick={() => goTo(target.current + 1)}>›</PlainButton>
        </div>

        <div className="wrap sc-plaque" aria-live="polite">
          {piece.workType && <p className="eyebrow">{piece.workType}</p>}
          <h2>{piece.title}</h2>
          {piece.description && <p className="sc-desc">{piece.description}</p>}
          <div className="sc-actions">
            <PlainButton type="button" className="pill" onClick={() => openPiece(current)}>
              {piece.kind === 'video' ? '▶ Watch with sound' : 'View full size'}
            </PlainButton>
            <a className="pill ghost" href="#every-piece">See every piece</a>
            {!reducedMotion && pieces.some((p) => p.loopUrl) && (
              <PlainButton type="button" className="sc-pause" aria-pressed={paused} onClick={() => setPaused((v) => !v)}>
                {paused ? 'Play the wall' : 'Pause the wall'}
              </PlainButton>
            )}
          </div>
        </div>
      </section>

      <section id="every-piece" className="sc-every band-dark" aria-labelledby="sc-every-title">
        <div className="wrap">
          <div className="sc-every-head">
            <p className="eyebrow">The collection</p>
            <h2 id="sc-every-title">Every piece</h2>
            <p className="lede">Brand films, ads, animation and launches, made on the A47 platform and in our studio.</p>
          </div>
          <ul className="sc-grid">
            {pieces.map((p, i) => (
              <li key={p.id}>
                <PlainButton type="button" className="sc-tile" onClick={() => openPiece(i)} aria-label={`Watch ${p.title}`}>
                  <span className="sc-tile-media" style={{ aspectRatio: `${p.width} / ${p.height}` }}>
                    <Image src={p.posterUrl} alt="" fill sizes="(max-width: 760px) 50vw, 33vw" className="sc-media" />
                    {p.kind === 'video' && <span className="sc-play" aria-hidden="true">▶</span>}
                  </span>
                  <span className="sc-tile-title">{p.title}</span>
                  {pieceLabel(p) && <span className="sc-tile-meta">{pieceLabel(p)}</span>}
                </PlainButton>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <ScreeningRoom
        pieces={pieces}
        index={open}
        onIndex={(i) => {
          target.current = i
          show(i)
          setOpen(i)
        }}
        onClose={() => setOpen(null)}
      />
    </>
  )
}
