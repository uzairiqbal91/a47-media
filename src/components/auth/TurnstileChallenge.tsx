'use client'

import { useEffect, useRef, useState } from 'react'
import { PlainButton } from '@/components/ui/plain-button'

type Action = 'signup' | 'login' | 'recovery' | 'password_change'
interface TurnstileApi {
  render(element: HTMLElement, options: {
    sitekey: string
    action: Action
    appearance: 'interaction-only'
    execution: 'render'
    size: 'flexible'
    callback: (token: string) => void
    'expired-callback': () => void
    'error-callback': () => boolean
    'timeout-callback': () => void
  }): string
  remove(id: string): void
  reset(id: string): void
}

declare global {
  interface Window { turnstile?: TurnstileApi }
}

let pendingScript: Promise<TurnstileApi> | null = null

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (pendingScript) return pendingScript
  // Share one download across forms; discard failed downloads so Retry can actually reload.
  pendingScript = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script')
    script.id = 'a47-turnstile-script'
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.defer = true
    const fail = () => {
      clearTimeout(timer)
      script.remove()
      pendingScript = null
      reject(new Error('Verification unavailable'))
    }
    const timer = setTimeout(fail, 15_000)
    script.onerror = fail
    script.onload = () => {
      clearTimeout(timer)
      if (window.turnstile) resolve(window.turnstile)
      else fail()
    }
    document.head.appendChild(script)
  })
  return pendingScript
}

export function useAuthChallenge() {
  const enabled = process.env.NEXT_PUBLIC_TURNSTILE_ENABLED === 'true'
  const [token, setToken] = useState<string | null>(null)
  const [resetKey, setResetKey] = useState(0)
  return {
    ready: !enabled || Boolean(token),
    options: enabled && token ? { captchaToken: token } : {},
    setToken,
    resetKey,
    reset: () => { setToken(null); setResetKey((key) => key + 1) },
  }
}

export function TurnstileChallenge({ action, onToken, resetKey }: {
  action: Action
  onToken: (token: string | null) => void
  resetKey: number
}) {
  const enabled = process.env.NEXT_PUBLIC_TURNSTILE_ENABLED === 'true'
  const sitekey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
  const container = useRef<HTMLDivElement>(null)
  const onTokenRef = useRef(onToken)
  const [failed, setFailed] = useState(false)
  const [verified, setVerified] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => { onTokenRef.current = onToken }, [onToken])

  useEffect(() => {
    if (!enabled) return
    let active = true
    let widget: string | undefined
    let api: TurnstileApi | undefined
    setFailed(false)
    setVerified(false)
    onTokenRef.current(null)
    const fail = () => {
      if (active) { onTokenRef.current(null); setVerified(false); setFailed(true) }
      return true
    }
    const refresh = () => {
      if (!active) return
      onTokenRef.current(null)
      setVerified(false)
      if (widget !== undefined) api?.reset(widget)
    }
    if (!sitekey) fail()
    else loadTurnstile().then((loaded) => {
      if (!active || !container.current) return
      api = loaded
      widget = loaded.render(container.current, {
        sitekey, action, appearance: 'interaction-only', execution: 'render', size: 'flexible',
        callback: (token) => { if (active) { setFailed(false); setVerified(true); onTokenRef.current(token) } },
        'expired-callback': refresh,
        'timeout-callback': refresh,
        'error-callback': fail,
      })
    }).catch(fail)
    return () => {
      active = false
      onTokenRef.current(null)
      if (widget !== undefined) api?.remove(widget)
    }
  }, [action, enabled, resetKey, retry, sitekey])

  if (!enabled) return null
  return (
    <div>
      <div ref={container} />
      {!failed && !verified && <p role="status" className="text-xs text-muted-foreground">Checking your browser…</p>}
      {failed && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>Verification could not load. Check your connection and try again.</p>
          <PlainButton className="underline" onClick={() => setRetry((value) => value + 1)}>
            Retry verification
          </PlainButton>
        </div>
      )}
    </div>
  )
}
