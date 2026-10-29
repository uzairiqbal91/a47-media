'use client'

import Image from 'next/image'
import { useEffect, useRef } from 'react'
import { pieceLabel, type PortfolioPieceView } from '@/lib/portfolio/pieces'

/**
 * ENG-1783 — the screening room (option C, for "Watch with sound"): one piece, large, on the dark
 * ground, its label beside it and the rest of the collection in a strip below. The link follows the
 * piece (#its-name), so a visitor can share the one they are watching.
 */
export function ScreeningRoom({
  pieces,
  index,
  onIndex,
  onClose,
}: {
  pieces: PortfolioPieceView[]
  index: number | null
  onIndex: (index: number) => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const stripRef = useRef<HTMLOListElement>(null)
  const piece = index === null ? null : pieces[index]

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (piece && !dialog.open) dialog.showModal()
    if (!piece && dialog.open) dialog.close()
  }, [piece])

  useEffect(() => {
    if (!piece) return
    const url = new URL(window.location.href)
    url.hash = piece.slug
    window.history.replaceState(null, '', url)
    stripRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [piece])

  const close = () => {
    const url = new URL(window.location.href)
    url.hash = ''
    window.history.replaceState(null, '', url.pathname + url.search)
    onClose()
  }

  const step = (by: -1 | 1) => {
    if (index === null) return
    const next = index + by
    if (next >= 0 && next < pieces.length) onIndex(next)
  }

  return (
    <dialog
      ref={dialogRef}
      className="sc-room"
      aria-labelledby="sc-room-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === 'VIDEO') return
        if (e.key === 'ArrowRight') step(1)
        if (e.key === 'ArrowLeft') step(-1)
      }}
    >
      {piece && index !== null && (
        <div className="sc-room-inner">
          <div className="sc-room-bar">
            <span className="sc-count"><b>{String(index + 1).padStart(2, '0')}</b> / {String(pieces.length).padStart(2, '0')}</span>
            <button type="button" className="sc-close" onClick={close} aria-label="Close and go back to the wall">✕</button>
          </div>

          <div className="sc-room-body">
            <div className="sc-room-text">
              {pieceLabel(piece) && <p className="eyebrow">{pieceLabel(piece)}</p>}
              <h2 id="sc-room-title">{piece.title}</h2>
              {piece.description && <p className="sc-desc">{piece.description}</p>}
              <div className="sc-room-steps">
                <button type="button" className="pill ghost sm" onClick={() => step(-1)} disabled={index === 0}>‹ Previous</button>
                <button type="button" className="pill ghost sm" onClick={() => step(1)} disabled={index === pieces.length - 1}>Next ›</button>
              </div>
            </div>
            <div className="sc-room-media">
              {piece.kind === 'video' ? (
                // key: a new piece is a new player, so the last one's sound stops at once.
                <video key={piece.id} src={piece.mediaUrl} poster={piece.posterUrl} controls autoPlay playsInline preload="auto" style={{ aspectRatio: `${piece.width} / ${piece.height}`, ['--ar' as string]: piece.width / piece.height }} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- the full-size picture, already sized for the web
                <img key={piece.id} src={piece.mediaUrl} alt={piece.title} width={piece.width} height={piece.height} />
              )}
            </div>
          </div>

          <ol ref={stripRef} className="sc-strip" aria-label="All pieces">
            {pieces.map((p, i) => (
              <li key={p.id}>
                <button
                  type="button"
                  aria-current={i === index ? 'true' : undefined}
                  aria-label={p.title}
                  onClick={() => onIndex(i)}
                  style={{ aspectRatio: `${p.width} / ${p.height}` }}
                >
                  <Image src={p.posterUrl} alt="" fill sizes="160px" className="sc-media" />
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </dialog>
  )
}
