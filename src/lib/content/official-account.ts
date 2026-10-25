/**
 * Who posted a clip or a post, from its account's handle and what the story is about: the story's own
 * subject ("official": "@videoclaw" on a Videoclaw story, "@AIatMeta" on Meta's), a news outlet, or
 * anyone else ("fan"). Shared by the style-matched video (its clip order and flags) and the publish
 * rule for a pasted company's own post (ENG-1303). Dependency-free. PURE.
 */
const OFFICIAL_SUFFIXES = ['', 'official', 'hq', 'inc', 'global', 'app', 'corp', 'team']
/** A company's own team accounts: "@AIatMeta", "@TeamYouTube", "@GetMuse" (staging, 13 Oct: Meta's own clip was flagged "fan"). */
const OFFICIAL_PREFIXES = ['aiat', 'team', 'get', 'the', 'try', 'use', 'hey']
/** A news outlet's handle: a known outlet, or a name that says it is one. */
const NEWS_HANDLE = /news|times|journal|tribune|herald|reuters|bloomberg|cnn|bbc|cnbc|aljazeera|alarabiya|skynews|guardian|theverge|techcrunch|wired|engadget|axios|politico|apnews|euronews|france24|wion|ndtv|khaleej|thenational|arabnews|espn|nytimes|forbes|fortune|businessinsider|macrumors|9to5mac|9to5google|androidauthority|tomshardware|gizmodo|mashable|variety|digitaltrends|cnet|zdnet|venturebeat|arstechnica|theinformation|yahoofinance|marketwatch|barrons|economist/
/** Outlets with short names are matched whole ("@ft", "@foxnews"), never inside a fan's handle ("@swiftie"). */
const SHORT_NEWS_HANDLE = /^(ft|dw|abc|fox|cbs|nbc|afp|cbc|wsj|ap|bbc|cnn)(news|tv|world|live|business|sports)?\d*$/

/** Whether a handle names a news outlet ("@KhaleejTimes", "@bbcnews"), from the handle alone. PURE. */
export function isNewsHandle(account: string): boolean {
  const handle = account.replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return Boolean(handle) && (NEWS_HANDLE.test(handle) || SHORT_NEWS_HANDLE.test(handle))
}

/**
 * Who made a clip: official when the account IS the story's subject ("@F1", "@openai" for "Open AI"),
 * news when it is a news outlet, else fan (a person checks it before approving). PURE.
 */
export function sourceKindOf(account: string, story: string | undefined): 'official' | 'news' | 'fan' {
  const handle = account.replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!handle) return 'fan'
  const words = (story ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 2)
  const names = [...words, ...words.slice(1).map((w, i) => `${words[i]}${w}`)]
  if (names.some((name) => OFFICIAL_SUFFIXES.some((suffix) => handle === `${name}${suffix}` && (suffix === '' || name.length >= 3)))) return 'official'
  if (names.some((name) => name.length >= 4 && OFFICIAL_PREFIXES.some((prefix) => handle === `${prefix}${name}`))) return 'official'
  return isNewsHandle(handle) ? 'news' : 'fan'
}

