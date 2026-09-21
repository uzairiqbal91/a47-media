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
 */

export interface YouTubeVideoInfo {
  durationSeconds: number | null
  /** The video title, when the page exposes it. Untrusted text. */
  title: string | null
}

const PAGE_TIMEOUT_MS = 8_000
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

/**
 * Fetch the watch page and read the video's length. Never throws; `null` means "could not tell".
 * The caller MUST pass an already host-validated YouTube URL (see `validateYouTubeUrl`).
 */
export async function fetchYouTubeVideoInfo(
  url: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<YouTubeVideoInfo | null> {
  const doFetch = opts.fetchImpl ?? fetch
  try {
    const response = await doFetch(url, {
      headers: {
        // A desktop UA gets the full player response; the default Node UA sometimes gets a stub.
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(opts.timeoutMs ?? PAGE_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const html = (await response.text()).slice(0, MAX_HTML_BYTES)
    const info = parseYouTubeVideoInfo(html)
    return info.durationSeconds === null && info.title === null ? null : info
  } catch {
    return null
  }
}
