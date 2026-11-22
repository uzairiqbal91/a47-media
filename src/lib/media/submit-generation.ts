import { ALREADY_STARTING_CODE } from '@/lib/ai/media-request-claim'
import { generationKindForUrl, trackEvent } from '@/lib/analytics/gtag'

const NETWORK_RETRY_WAITS_MS = [500, 1_500]
const ALREADY_STARTING_WAITS_MS = [1_000, 2_000, 3_000, 5_000]

/** One key per person's submit. Automatic retries of that submit reuse it; a new submit makes a new one. */
export function newSubmitKey(): string {
  return crypto.randomUUID()
}

export async function isAlreadyStarting(res: Response): Promise<boolean> {
  if (res.status !== 409 || typeof res.clone !== 'function') return false
  const body = await res.clone().json().catch(() => null) as { code?: unknown } | null
  return body?.code === ALREADY_STARTING_CODE
}

/**
 * ENG-1781 — POSTs one image or video submit with its idempotency key, so the server charges it
 * once. A dropped connection is retried with the same key (a submit that did start is replayed,
 * not charged again), and a 409 "already starting" — the first try is still claiming — is waited
 * out and asked again. Any other answer is returned to the caller unchanged.
 */
export async function postGenerationSubmit(
  url: string,
  body: Record<string, unknown>,
  key: string,
  deps: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Response> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, idempotencyKey: key }),
  }
  let networkRetries = 0
  let busyRetries = 0
  for (;;) {
    let res: Response
    try {
      res = await fetchImpl(url, init)
    } catch (error) {
      if (networkRetries >= NETWORK_RETRY_WAITS_MS.length) throw error
      await sleep(NETWORK_RETRY_WAITS_MS[networkRetries++])
      continue
    }
    if (busyRetries >= ALREADY_STARTING_WAITS_MS.length || !(await isAlreadyStarting(res))) {
      reportSubmit(url, res.status)
      return res
    }
    await sleep(ALREADY_STARTING_WAITS_MS[busyRetries++])
  }
}

/** ENG-2252: one GA event per submit — started, or refused because the week's usage ran out (402). */
function reportSubmit(url: string, status: number): void {
  const kind = generationKindForUrl(url)
  if (status >= 200 && status < 300) trackEvent('generate_submitted', { kind })
  else if (status === 402) trackEvent('generate_refused', { kind, reason: 'usage' })
}
