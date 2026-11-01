'use client'

import { useEffect, useRef, useState } from 'react'
import { PlainButton } from '@/components/ui/plain-button'
import type { SampleAd } from './ads-content'

// ENG-1811: the sample ads as phone-shaped cards. Each plays muted only while on screen (and never
// under reduced motion), and one card at a time can have its sound on.
export function AdsSamples({ ads, compact = false }: { ads: SampleAd[]; compact?: boolean }) {
  const [soundOn, setSoundOn] = useState<string | null>(null)
  return (
    <ul className={`ads-samples${compact ? ' compact' : ''}`}>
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

  return (
    <li className="ads-card">
      <div className="ads-phone">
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
          className="ads-sound"
          aria-pressed={sound}
          aria-label={sound ? `Mute the ${ad.brand} ad` : `Play the ${ad.brand} ad with sound`}
          onClick={() => onSound(!sound)}
        >
          {sound ? 'Sound on' : 'Sound off'}
        </PlainButton>
      </div>
      <p className="ads-tag">Example brand</p>
      {!compact && (
        <div className="ads-card-text">
          <p className="ads-format">{ad.format}</p>
          <p className="ads-meta">{ad.brand} · {ad.category}</p>
        </div>
      )}
    </li>
  )
}
