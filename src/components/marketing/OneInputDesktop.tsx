'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'

export function OneInputDesktop({ children }: { children: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)

  useEffect(() => {
    let rafId = 0
    function updateScale() {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        if (!containerRef.current) return
        const parentWidth = containerRef.current.parentElement?.clientWidth ?? window.innerWidth
        setScale(Math.min(1, parentWidth / 1571))
      })
    }
    updateScale()
    window.addEventListener('resize', updateScale)
    return () => {
      window.removeEventListener('resize', updateScale)
      cancelAnimationFrame(rafId)
    }
  }, [])

  return (
    <div ref={containerRef} className="mx-auto hidden lg:block" style={{ maxWidth: '1571px', height: `${768 * scale}px` }}>
      <div className="relative h-[768px] w-[1571px] origin-top-left" style={{ transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  )
}
