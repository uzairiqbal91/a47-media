'use client'

import { useEffect, useRef } from 'react'

// What the landing runtime does in its footer, for the content pages: the Instagram, TikTok and X icons
// are "coming soon" placeholders (data-soon), so they say so in the landing's toast instead of pretending
// to work. LinkedIn is a real link and passes straight through.
export function SiteFooterSoon() {
  const toastRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const toastEl = toastRef.current
    const foot = toastEl?.closest('footer')
    if (!toastEl || !foot) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const toast = (msg: string) => {
      toastEl.textContent = msg
      toastEl.classList.add('show')
      clearTimeout(timer)
      timer = setTimeout(() => toastEl.classList.remove('show'), 2600)
    }

    const onClick = (e: MouseEvent) => {
      const soon = (e.target as Element).closest<HTMLElement>('[data-soon]')
      if (!soon) return
      e.preventDefault()
      toast(`${soon.dataset.soon} is coming soon.`)
    }
    foot.addEventListener('click', onClick)
    return () => {
      foot.removeEventListener('click', onClick)
      clearTimeout(timer)
    }
  }, [])

  return <div ref={toastRef} className="toast" role="status" aria-live="polite" />
}
