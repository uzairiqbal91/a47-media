'use client'

import { useEffect, useState } from 'react'

// The office's local time, so a visitor can tell whether the team is awake. Rendered after mount
// only: the server's clock and zone would never match the visitor's first paint.
export function LocalTime({ timeZone }: { timeZone: string }) {
  const [now, setNow] = useState<string | null>(null)

  useEffect(() => {
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' })
    const tick = () => setNow(fmt.format(new Date()))
    tick()
    const id = setInterval(tick, 30_000)
    return () => clearInterval(id)
  }, [timeZone])

  return <time className="local-time" suppressHydrationWarning>{now ?? '--:--'}</time>
}
