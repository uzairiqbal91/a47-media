/**
 * ENG-778 — a FREE, pre-spend look at a YouTube video's length.
 *
 * Measured 2026-09-21: Gemini ingests YouTube at ~91 tokens per second of video, so anything past
 * ~3 h 10 m overflows the 1,048,576-token context and fails with a bare HTTP 400 after ~40 s — after
 * the operator was charged and before anyone could say why. The watch page itself publishes the
 * length (`"lengthSeconds":"3201"` inside the player response), no API key, no Apify run, no
 * credits. Reading it first turns "400" into "that video is 4 h 18 m; the agent can watch up to
 * about 2½ hours".
 *
 * FAIL-OPEN BY DESIGN. YouTube can serve a consent wall, a bot check or a layout change to a
 * datacenter address; when the length cannot be read this returns `null` and the watch proceeds
 * exactly as it did before this module existed. The check is a courtesy in front of the vendor
 * call, never a gate whose outage blocks every watch.
 *
 * New because: nothing in the repo reads YouTube metadata without a paid actor run
 * (`streamers/youtube-scraper`), and oEmbed — which is free — carries title and author but not
 * length.
 *
 * ENG-1953 — the length now PRICES a YouTube watch, so it has to be read from Vercel. Measured
 * 18 Nov on a preview deploy: both keyless routes came back empty from Vercel for a 76-minute
 * video whose length a laptop read at once, so the watch was charged the unknown-length base price.
 * With `YOUTUBE_API_KEY` set, the official YouTube Data API (`videos.list`, 1 unit of a free
 * 10,000-a-day quota) is asked first; it is made for servers. The keyless routes stay as fallbacks.
 */

export interface YouTubeVideoInfo {
  durationSeconds: number | null
  /** The video title, when the page exposes it. Untrusted text. */
  title: string | null
}

const PAGE_TIMEOUT_MS = 8_000
const DATA_API_URL = 'https://www.googleapis.com/youtube/v3/videos'

/** Pure. An ISO 8601 duration as the Data API writes it (`PT1H16M27S`, `P1DT2H`) in seconds; null otherwise. */
export function parseIsoDurationSeconds(value: string): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim())
  if (!m || value.trim() === 'P' || value.trim() === 'PT') return null
  const [, d, h, min, s] = m.map((part) => Number(part ?? 0))
  const seconds = d * 86_400 + h * 3_600 + min * 60 + s
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}
/** The most of the watch page we read. The player response sits in the first few hundred KB. */
const MAX_HTML_BYTES = 1_500_000

/** Pure. Pull the length (and title) out of a watch page's HTML; null when it is not there. */
export function parseYouTubeVideoInfo(html: string): YouTubeVideoInfo {
  const length = html.match(/"lengthSeconds":\s*"(\d{1,7})"/)
  const durationSeconds = length ? Number(length[1]) : null
  const title = html.match(/<meta\s+name="title"\s+content="([^"]{0,500})"/i)
  return {
    durationSeconds: durationSeconds !== null && Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : null,
    title: title ? decodeEntities(title[1]).trim() || null : null,
  }
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

/** Pure. The video id from any of the allowed YouTube URL shapes; null when there is none. */
export function youTubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0]
      return id && /^[\w-]{6,20}$/.test(id) ? id : null
    }
    const v = parsed.searchParams.get('v')
    if (v && /^[\w-]{6,20}$/.test(v)) return v
    const m = parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,20})/)
    return m ? m[1] : null
  } catch {
    return null
  }
}

/**
 * Fetch the video's length. Never throws; `null` means "could not tell".
 *
 * Two routes, in order. First YouTube's own player endpoint (`youtubei/v1/player`, the call the
 * web player itself makes): a small JSON body with `videoDetails.lengthSeconds`, and — measured
 * 2026-09-21 — the route that answers a datacenter address, where the watch PAGE served a stub with
 * no player response and the first staging run of ENG-778 lost its length check to it. The page is
 * the fallback. A failure of both is logged, because an unknown length is exactly the outage this
 * check must not hide.
 *
 * The caller MUST pass an already host-validated YouTube URL (see `validateYouTubeUrl`).
 */
export async function fetchYouTubeVideoInfo(
  url: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; apiKey?: string } = {},
): Promise<YouTubeVideoInfo | null> {
  const doFetch = opts.fetchImpl ?? fetch
  const timeoutMs = opts.timeoutMs ?? PAGE_TIMEOUT_MS
  const videoId = youTubeVideoId(url)
  const apiKey = (opts.apiKey ?? process.env.YOUTUBE_API_KEY ?? '').trim()
  if (videoId && apiKey) {
    const viaApi = await fetchViaDataApi(videoId, apiKey, doFetch, timeoutMs)
    if (viaApi?.durationSeconds) return viaApi
  }
  if (videoId) {
    const viaPlayer = await fetchViaPlayerEndpoint(videoId, doFetch, timeoutMs)
    if (viaPlayer) return viaPlayer
  }
  const viaPage = await fetchViaWatchPage(url, doFetch, timeoutMs)
  if (viaPage) return viaPage
  console.warn(`[youtube-metadata] length unknown for ${videoId ?? url} (player endpoint and watch page both gave nothing)`)
  // oEmbed carries no length, but it is an embedder-facing API that answers a datacenter address,
  // and the TITLE is what the source chain needs when the length could not be read.
  const viaOEmbed = await fetchViaOEmbed(url, doFetch, timeoutMs)
  return viaOEmbed
}

/** ENG-1953 — the official Data API. The key goes in a header, never in the URL. Never throws. */
async function fetchViaDataApi(videoId: string, apiKey: string, doFetch: typeof fetch, timeoutMs: number): Promise<YouTubeVideoInfo | null> {
  try {
    const response = await doFetch(`${DATA_API_URL}?part=contentDetails,snippet&id=${encodeURIComponent(videoId)}`, {
      headers: { 'X-goog-api-key': apiKey },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) {
      console.warn(`[youtube-metadata] Data API answered ${response.status} for ${videoId}`)
      return null
    }
    const data = (await response.json()) as { items?: Array<{ contentDetails?: { duration?: unknown }; snippet?: { title?: unknown } }> }
    const item = data.items?.[0]
    if (!item) return null
    const duration = typeof item.contentDetails?.duration === 'string' ? parseIsoDurationSeconds(item.contentDetails.duration) : null
    const title = typeof item.snippet?.title === 'string' ? item.snippet.title.trim() : ''
    return { durationSeconds: duration, title: title || null }
  } catch {
    return null
  }
}

async function fetchViaOEmbed(url: string, doFetch: typeof fetch, timeoutMs: number): Promise<YouTubeVideoInfo | null> {
  try {
    const response = await doFetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return null
    const data = (await response.json()) as { title?: unknown }
    const title = typeof data.title === 'string' ? data.title.trim() : ''
    return title ? { durationSeconds: null, title } : null
  } catch {
    return null
  }
}

async function fetchViaPlayerEndpoint(videoId: string, doFetch: typeof fetch, timeoutMs: number): Promise<YouTubeVideoInfo | null> {
  try {
    const response = await doFetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept-Language': 'en-US,en;q=0.9' },
      body: JSON.stringify({
        context: { client: { clientName: 'WEB', clientVersion: '2.20240923.00.00', hl: 'en' } },
        videoId,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return null
    const data = (await response.json()) as { videoDetails?: { lengthSeconds?: unknown; title?: unknown } }
    const length = Number(data.videoDetails?.lengthSeconds)
    const title = typeof data.videoDetails?.title === 'string' ? data.videoDetails.title.trim() : ''
    if (!Number.isFinite(length) || length <= 0) return title ? { durationSeconds: null, title } : null
    return { durationSeconds: Math.round(length), title: title || null }
  } catch {
    return null
  }
}

async function fetchViaWatchPage(url: string, doFetch: typeof fetch, timeoutMs: number): Promise<YouTubeVideoInfo | null> {
  try {
    const response = await doFetch(url, {
      headers: {
        // A desktop UA gets the full player response; the default Node UA sometimes gets a stub.
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return null
    const html = (await response.text()).slice(0, MAX_HTML_BYTES)
    const info = parseYouTubeVideoInfo(html)
    return info.durationSeconds === null && info.title === null ? null : info
  } catch {
    return null
  }
}
