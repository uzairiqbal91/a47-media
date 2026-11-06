'use client'

import { useEffect, useRef, useState } from 'react'
import { PlainButton } from '@/components/ui/plain-button'
import type { SampleAd } from './ads-content'

// ENG-1811: the sample ads as phone-shaped cards. Each plays muted only while on screen (and never
// under reduced motion), and one card at a time can have its sound on.
export function AdsSamples({ ads, compact = false }: { ads: SampleAd[]; compact?: boolean }) {
  const [soundOn, setSoundOn] = useState<string | null>(null)
  return (
    <ul className={`ats-samples${compact ? ' compact' : ''}`}>
      {ads.map((ad) => (
        <SampleCard key={ad.slug} ad={ad} compact={compact} sound={soundOn === ad.slug} onSound={(on) => setSoundOn(on ? ad.slug : null)} />
      ))}
    </ul>
  )
}

function SampleCard({ ad, compact, sound, onSound }: { ad: SampleAd; compact: boolean; sound: boolean; onSound: (on: boolean) => void }) {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = ref.current
    if (!video) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) video.play().catch(() => {})
        else video.pause()
      },
      { threshold: 0.35 },
    )
    io.observe(video)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    const video = ref.current
    if (!video) return
    video.muted = !sound
    if (sound) video.play().catch(() => {})
  }, [sound])

  if (!ad.src) {
    // Copy v2: a format we sell but have not filmed yet. The hook stands in for the clip until Fish makes it.
    return (
      <li className="ats-card">
        <div className="ats-phone ats-soon">
          <p className="ats-soon-hook">“{ad.hook}”</p>
          <p className="ats-soon-note">Being made</p>
        </div>
        <p className="ats-tag">Example brand</p>
        {!compact && (
          <div className="ats-card-text">
            <p className="ats-format">{ad.format}</p>
            <p className="ats-meta">{ad.brand} · {ad.category}</p>
          </div>
        )}
      </li>
    )
  }

  return (
    <li className="ats-card">
      <div className="ats-phone">
        <video
          ref={ref}
          src={ad.src}
          poster={ad.poster}
          muted
          loop
          playsInline
          preload="metadata"
          disablePictureInPicture
          aria-label={`Example ad for ${ad.brand}, a made-up ${ad.category.toLowerCase()} brand: “${ad.hook}”`}
        />
        <PlainButton
          className="ats-sound"
          aria-pressed={sound}
          aria-label={sound ? `Mute the ${ad.brand} ad` : `Play the ${ad.brand} ad with sound`}
          onClick={() => onSound(!sound)}
        >
          {sound ? 'Sound on' : 'Sound off'}
        </PlainButton>
      </div>
      <p className="ats-tag">Example brand</p>
      {!compact && (
        <div className="ats-card-text">
          <p className="ats-format">{ad.format}</p>
          <p className="ats-meta">{ad.brand} · {ad.category}</p>
        </div>
      )}
    </li>
  )
}
