/**
 * Subject and event requirements for factual carousel imagery (ENG-409).
 *
 * A carousel slide about a named person or a specific occurrence may not be illustrated with a
 * DIFFERENT person or with generic topic art. The vision matcher already reports `entity_match` and
 * `same_event`, but they were weighted signals inside one blended score, so a strongly "on topic"
 * photo of the wrong person could out-score the requirement. This module turns them into GATES.
 *
 * Two deliberate properties:
 *
 * 1. Identity evidence comes only from VERIFIED research. A proper noun that appears in slide copy
 *    but nowhere in the article, its summary, or a verified source's title/excerpt is not protected
 *    — we will not gate on a name the writer may have introduced on its own.
 * 2. Classification is biased toward the STRICTER requirement when a phrase is genuinely ambiguous.
 *    Identity confirmation is the opposite bias: a place or honorific on a chyron must never count
 *    as proof of who is in the frame. Marker tokens (`sentral`, `lumpur`, `house`, `kong`) make a
 *    phrase a place; leftover honorific tokens (`tan`, `sri`) are stripped before names are aligned.
 *
 * Pure and dependency-free on purpose: the matcher, renderer, and export path all read it, and the
 * gate has to be testable without a model call.
 */

export type CarouselSubjectKind =
  | 'named_person'
  | 'named_organization_or_place'
  | 'specific_event'
  | 'generic'

/** ENG-889 — what a capitalised phrase names, as the deck's entity classifier read it. */
export type CarouselEntityKind = 'person' | 'place' | 'organization' | 'other' | 'unsure'
/** Phrase (filed by {@link carouselEntityKey}) → kind. */
export type CarouselEntityKinds = Record<string, CarouselEntityKind>

export interface CarouselSubjectRequirement {
  position: number
  kind: CarouselSubjectKind
  /** Names this slide's copy puts on the photo. A depicted person must be one of these. */
  protectedEntities: string[]
  /**
   * ENG-889 — the protected entities CONFIRMED as people: the deck's entity classifier said
   * `person`, or (when it could not run) positive evidence did — a title, a role word beside the
   * name, a known given name. This is what the painter's FIGURE BAN keys on: a figure there would be
   * read as the person, and a ban on a place or a firm empties the slide for nothing.
   */
  personEntities?: string[]
  /**
   * ENG-889 — the protected entities whose FACE a photo must verify: `person` or `unsure` to the
   * classifier, or (when it could not run) any 2–4-word capitalised name that is not a known place,
   * organisation or page chrome. The photo gate and name redaction read this; `kind` is
   * `named_person` exactly when it is non-empty. Wider than {@link personEntities} on purpose: the
   * wrong face on a slide is the costlier mistake. Optional so a requirement built before it existed
   * still reads — the gate then uses {@link personLikeNames} over `protectedEntities`.
   */
  identityEntities?: string[]
  /**
   * ENG-2231 (staging 22 Nov) — names in THIS slide's own words the classifier confirmed as people, corroborated by
   * the research or not (a chat-written slide can name someone the articles never do), including a headline that is
   * only a name. The likeness rule reads these; the photo gate and figure ban keep reading the corroborated lists.
   */
  wordsPersonNames?: string[]
  /**
   * ENG-2385 — a whole name ("Mohammed bin Rashid Al Maktoum") → the names an ordinary slide was held to when the cut
   * split it ("Sheikh Mohammed", "Rashid Al Maktoum"): its photos are matched by those, as they always were
   * ({@link readsAsPerson}). Only for names the cut now keeps whole.
   */
  matchNames?: Record<string, string[]>
  /** ENG-889 — the deck's entity classification, shared by every slide, for names read off a photo. */
  entityKinds?: CarouselEntityKinds
  /**
   * Every corroborated name in the whole story. A person the photo depicts who matches none of
   * these is UNRELATED to the story; one who matches a story name but not this slide's named
   * subject is a different-person substitution. The two failures are distinguished in reason codes.
   */
  storyEntities: string[]
  /**
   * Orthogonal to `kind`: a slide can name both a person AND the occurrence they appeared at, and
   * both have to hold. `kind === 'specific_event'` always implies this.
   */
  requiresExactEvent: boolean
  /** Short label of the occurrence, when one was detected. */
  eventLabel?: string
  reasonCodes: string[]
}

export interface CarouselSubjectGateResult {
  slidePosition: number
  candidateId: string
  kind: CarouselSubjectKind
  passed: boolean
  reasonCodes: string[]
  /**
   * ENG-2445 — a photo refused only for a mark that may be removed (an outlet's, never a stock agency's): the subject
   * gate's verdict on it as if the mark were gone. Read by the fix round, which cleans it and has it read again.
   */
  ifCleaned?: { passed: boolean; reasonCodes: string[] }
}

/**
 * A person's face is the claim least recoverable from a wrong answer, so identity needs the vision
 * model to be confident AND the name it read to align with a protected one. Neither alone assigns.
 */
export const MIN_PERSON_IDENTITY_ENTITY_MATCH = 0.75
/** An organization or place is identified by mark, signage, or skyline — visible, but less exacting. */
export const MIN_ORG_PLACE_ENTITY_MATCH = 0.6

/**
 * ENG-986 — gate refusals no photo policy relaxes (they are in no relaxable set): the frame shows
 * another city or landmark than the slide's; it shows what the slide says is not so; or, on a
 * named-person slide, more main subjects than the slide names.
 */
export const PHOTO_SHOWS_WRONG_PLACE = 'photo_shows_wrong_place'
export const PHOTO_CONTRADICTS_SLIDE = 'photo_contradicts_slide'
export const UNNAMED_PERSON_IN_FRAME = 'unnamed_person_in_frame'
/**
 * ENG-2471 — a named-person slide's photo whose only names read off it are lettering on an object in it ("Disco Jazz"
 * on the record Rupa Biswas Sen holds, staging 28 Nov): not "a different person", and no name of the slide's either.
 * Refused, never relaxed, and barred from the carousel's other slides as a different person's photo is (review).
 */
export const NAME_ONLY_ON_OBJECT_IN_FRAME = 'name_only_on_object_in_frame'

/** ENG-1820 — the id the render gives a still from the deck's own source video (`videoStillsForDeck`). */
export const SOURCE_VIDEO_STILL_ID_PREFIX = 'video-still-'
/** The id the render gives a photo of the story's own cited sources. */
export const VERIFIED_SOURCE_IMAGE_ID_PREFIX = 'verified-source-image-'
/** The id prefix of a photo the operator handed the deck (`slide_photos`). */
export const OPERATOR_PHOTO_ID_PREFIX = 'operator-photo-'
/** ENG-2444 review — a reel's photo from one of its story's cited sources (`pickStoryPhoto`): the reel's own, as a carousel's `verified-source-image-`. */
export const REEL_SOURCE_PHOTO_ID_PREFIX = 'source-'
/**
 * ENG-1893 (Andre, 5 Nov) — a still from the deck's OWN source video, on a slide that names a person
 * the video's own words name (its title, channel, quoted speakers), placed although the frame could
 * not confirm that face: it shows a second person (a podcast's host beside the guest), the matcher
 * read no name, or read it without confidence. The slide carries this code, which holds the piece for
 * a person's check before an unattended post (`publish-headless.ts`). Web photos, Commons, the
 * operator's own and every other candidate keep the strict gate; a wrong place, a contradiction or a
 * different person's name in the frame is refused for a still too.
 */
export const SOURCE_VIDEO_FRAME_UNCONFIRMED = 'source_video_frame_unconfirmed'

/**
 * ENG-1893 (staging bde2bc7a, 5 Nov: "Ricci says growth through acquisition…" and "Ricci says a
 * Flexjet scheduler…" were read as an event slide and an organisation slide; every still of Kenn Ricci
 * from the operator's own podcast failed both as "identity_evidence_unavailable", so each slide took
 * one web photo and repeated it in all its panels) — a still from the deck's OWN source video, on a
 * slide that names an event or an organisation but no person, whose video page names one of the
 * story's people, and on which no name outside the story was read. The slide asserts no one's identity,
 * and the frame is the very conversation it reports, so nothing is held.
 */
export const SOURCE_VIDEO_FRAME_ON_STORY_SLIDE = 'source_video_frame_on_story_slide'

/**
 * A still the render took from THIS deck's own source video: its id (assigned by the render, never by
 * a source or the operator) and the video moment it credits (`https://youtu.be/<id>?t=…`).
 */
export function isSourceVideoStillCandidate(candidate: { id: string; sourceUrl?: string }): boolean {
  if (!candidate.id.startsWith(SOURCE_VIDEO_STILL_ID_PREFIX)) return false
  try {
    return new URL(candidate.sourceUrl ?? '').hostname.toLowerCase() === 'youtu.be'
  } catch {
    return false
  }
}

const HONORIFICS = [
  'mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'professor', 'sir', 'dame', 'lord', 'lady',
  'president', 'vice president', 'prime minister', 'minister', 'deputy minister', 'senator',
  'governor', 'mayor', 'chancellor', 'secretary', 'ambassador', 'chairman', 'chairwoman',
  'ceo', 'cfo', 'cto', 'chief', 'judge', 'justice', 'king', 'queen', 'prince', 'princess',
  'pope', 'sheikh', 'sheikha', 'datuk', 'dato', 'datuk seri', 'dato seri', 'tan sri', 'tun',
  'general', 'colonel', 'captain',
]

/**
 * ENG-2433 — the jobs a story puts in front of a name ("Promoter Sia Farr", "Producer …"): a title, never part of the
 * name used to search for a photo or to draw a likeness. Words that are rarely a heading on their own.
 */
const JOB_TITLE_WORDS = [
  'promoter', 'producer', 'organiser', 'organizer', 'presenter', 'chef', 'designer', 'rapper', 'entrepreneur',
  'investor', 'activist', 'lawyer', 'attorney', 'journalist', 'photographer', 'filmmaker', 'novelist', 'businessman',
  'businesswoman', 'tycoon', 'billionaire', 'influencer',
]

/** Honorifics split into comparison tokens so "Tan Sri" cannot align as identity after the split. */
const HONORIFIC_TOKENS = new Set([
  ...HONORIFICS.flatMap((honorific) => honorific.split(/\s+/)),
  'seri',
])

/** Markers that make a capitalized phrase an institution or a place rather than a person. */
const ORGANIZATION_MARKERS = [
  'inc', 'ltd', 'llc', 'plc', 'corp', 'corporation', 'company', 'holdings', 'group', 'partners',
  'ministry', 'department', 'agency', 'authority', 'commission', 'committee', 'council', 'bureau',
  'board', 'court', 'parliament', 'congress', 'senate', 'party', 'union', 'federation',
  'association', 'institute', 'university', 'college', 'school', 'academy', 'hospital', 'clinic',
  'bank', 'airlines', 'airways', 'airport', 'station', 'stadium', 'arena', 'museum', 'hotel',
  'foundation', 'trust', 'fund', 'centre', 'center', 'office', 'service', 'services', 'systems',
  'technologies', 'motors', 'energy', 'media', 'news', 'times', 'post', 'journal', 'herald',
  'city', 'county', 'state', 'province', 'district', 'island', 'river', 'valley', 'beach',
  'republic', 'kingdom', 'emirates', 'federation', 'nations', 'organization', 'organisation',
  'terminal', 'sentral', 'hub', 'plaza', 'complex', 'headquarters', 'building', 'tower',
  'concourse', 'palace', 'mosque', 'temple', 'bridge', 'port', 'harbour', 'harbor',
  // Landmarks and unmarked place names that otherwise look like 2-word people ("White House",
  // "Hong Kong", "Kuala Lumpur"). A chyron of the place must not confirm the face in front of it.
  'house', 'kong', 'lumpur', 'york', 'angeles', 'francisco', 'diego',
  'pentagon', 'kremlin', 'esplanade', 'promenade', 'waterfront',
  // ENG-889 — prod protected these as PEOPLE on 98% of carousels: "UAE Cabinet", "Jumeirah Golf
  // Estates", "Abu Dhabi", "Saudi Arabia", "MENA Fintech Funding". Institutions, streets and the
  // region's places the newsroom writes about every day.
  'cabinet', 'treasury', 'estate', 'estates', 'golf', 'road', 'street', 'avenue', 'highway',
  'rail', 'railway', 'metro', 'mall', 'park', 'marina', 'creek', 'corniche', 'souk', 'village',
  'town', 'region', 'zone', 'bay', 'gulf', 'sea', 'desert', 'oasis', 'markets', 'exchange',
  'uae', 'ksa', 'gcc', 'mena', 'usa', 'saudi', 'dhabi', 'dubai', 'sharjah', 'ajman', 'fujairah', 'khaimah',
  'quwain', 'arabia', 'qatar', 'doha', 'bahrain', 'manama', 'kuwait', 'oman', 'muscat', 'riyadh',
  'jeddah', 'makkah', 'mecca', 'madinah', 'medina', 'cairo', 'beirut', 'jumeirah', 'jebel', 'deira',
  'malaysia', 'singapore', 'indonesia', 'jakarta', 'pakistan', 'karachi', 'lahore', 'mumbai', 'delhi',
  'london', 'africa', 'europe', 'asia', 'lanka', 'assembly', 'league', 'electric', 'pacific', 'atlantic',
]

/**
 * ENG-889 — the markers above that are also people's names or parts of them: "Park Geun-hye",
 * "Marina Hyde", "Asia Argento", "London Breed", "Jack London", "Emily Post", "Margaret Court",
 * "Michael Bay". In the INCLUSIVE reading ({@link looksLikePerson}) one of these alone never makes a
 * phrase a place, wherever it sits: only a clear place pattern does ({@link isPlaceShaped}). The wrong
 * face is the costlier mistake. Every other marker is a place anywhere.
 */
const NAME_LIKE_MARKERS = new Set([
  'park', 'marina', 'asia', 'london', 'bay', 'post', 'court', 'york', 'francisco', 'diego',
])

/**
 * ENG-889 — words that make a name-like marker beside them a place: "Central Park", "Business Bay",
 * "Supreme Court", "New York", "San Diego", "Southeast Asia", "Greater London".
 */
const PLACE_PATTERN_WORDS = new Set([
  'central', 'north', 'south', 'east', 'west', 'northern', 'southern', 'eastern', 'western',
  'northeast', 'northwest', 'southeast', 'southwest', 'middle', 'business', 'downtown', 'old', 'new',
  'upper', 'lower', 'grand', 'royal', 'national', 'international', 'federal', 'supreme', 'high',
  'criminal', 'magistrates', 'greater', 'san', 'santa',
])

/**
 * ENG-889 — words that make the name beside them a PERSON: an honorific or a role. "CEO Jensen
 * Huang", "captain Temba Bavuma", "Hisham Farouk, CEO of Grant Thornton". The honorifics above are
 * all roles too; these add the jobs a news story names people by. Read only NEXT TO a name (see
 * `hasRoleContext`), never as a phrase of their own.
 */
const PERSON_ROLE_WORDS = Array.from(new Set([
  ...HONORIFICS,
  ...JOB_TITLE_WORDS,
  'founder', 'co-founder', 'cofounder', 'chair', 'chairperson', 'director', 'managing director',
  'chief executive', 'officer', 'partner', 'managing partner', 'spokesperson', 'spokesman',
  'spokeswoman', 'adviser', 'advisor', 'commissioner', 'envoy', 'emir', 'crown prince', 'sultan',
  'highness', 'skipper', 'coach', 'head coach', 'manager', 'striker', 'batter', 'batsman', 'bowler',
  'player', 'actor', 'actress', 'singer', 'author', 'economist', 'analyst', 'teacher', 'principal',
  'lawmaker', 'mp',
]))

/**
 * The titles that split a capitalised run ("Transport Minister Anthony Loke" → "Anthony Loke") and,
 * leading a phrase, make it a person ("Minister Loke"). Narrower than {@link PERSON_ROLE_WORDS}: a
 * run that merely STARTS with "Player" or "Director" is as often a heading as a person.
 */
const RUN_TITLE_TOKENS = new Set([
  ...HONORIFICS.filter((honorific) => !honorific.includes(' ')),
  'founder', 'cofounder', 'co-founder', 'skipper', 'coach', 'spokesperson', 'spokesman',
  'spokeswoman', 'emir', 'sultan', 'envoy', 'commissioner', 'director', 'ruler',
])

/**
 * ENG-2433 (production, 27 Nov) — "Promoter Sia Farr" was read as one person's name, and a likeness drawn of "him".
 * A job word is dropped only where it LEADS a run of three words or more: inside one ("Top Chef Middle East") it is
 * part of a show's or an event's name, and never splits it.
 */
const JOB_TITLE_TOKENS = new Set(JOB_TITLE_WORDS)
function withoutLeadingJob(run: string[]): string[] {
  return run.length >= 3 && JOB_TITLE_TOKENS.has(normalizeText(run[0]!).replace(/[^a-z-]/g, '')) ? run.slice(1) : run
}

/** ENG-2385 — words that belong to the title after them ("Crown Prince Sheikh …", "Prime Minister Sheikh …"). */
const TITLE_QUALIFIERS = new Set(['crown', 'vice', 'prime', 'deputy'])

/**
 * ENG-2385 — the words that link a person to their father inside one name: "Sultan bin Mohammed Al Qasimi",
 * "Hessa bint Essa", "Anwar bin Ibrahim". Never "ben": it is a given name as often.
 */
const PATRONYMIC_PARTICLES = new Set(['bin', 'bint', 'binte', 'binti', 'ibn'])

/**
 * ENG-2385 — a lower-case word a name may carry inside it: "bin", "al-Qasimi", "el-Sisi", and "al" once the name is
 * an Arabic one (a "bin" or a "Sheikh" before it: "Mohammed bin Rashid al Maktoum"). "Messi al Inter Miami" is Italian.
 */
function isInnerNameWord(bare: string, before: readonly string[]): boolean {
  return PATRONYMIC_PARTICLES.has(bare) || isHyphenatedFamilyName(bare)
    || (bare === 'al' && before.some((word) => PATRONYMIC_PARTICLES.has(normalizeText(word)) || /^sheikha?$/i.test(word)))
}

/** "al-Qasimi", "el-Sisi": a family name written with its article in lower case. */
function isHyphenatedFamilyName(bare: string): boolean {
  return /^(?:al|el)-\p{Lu}/u.test(bare)
}

/** How many words a name has, its "bin" and "Al" left out: "Mohammed bin Rashid Al Maktoum" is three. */
function nameWordCount(words: string[]): number {
  return words.filter((word) => !PATRONYMIC_PARTICLES.has(word) && word !== 'al' && word !== 'el').length
}

/**
 * ENG-889 — given names common in the stories this newsroom writes (GCC, South and South-East Asia,
 * Africa, the English-speaking world). A phrase that STARTS with one is a person. Deliberately no
 * name that is also an institution or a place word ("Grant" of Grant Thornton, "Abu" of Abu Dhabi,
 * "Jordan", "Paris", "Tiger"): a false person here bans every figure on the slide.
 */
const GIVEN_NAMES = new Set([
  // Arabic
  'mohammed', 'mohamed', 'muhammad', 'mohammad', 'mohamad', 'ahmed', 'ahmad', 'ali', 'omar', 'umar',
  'khalid', 'khaled', 'hamdan', 'hamad', 'saif', 'abdullah', 'abdulla', 'abdulaziz', 'abdulrahman',
  'abdul', 'rashid', 'rashed', 'saeed', 'hisham', 'hesham', 'youssef', 'yousef', 'yousuf', 'yusuf',
  'ibrahim', 'ismail', 'hassan', 'hussein', 'hussain', 'faisal', 'fahad', 'nasser', 'nasir', 'majid',
  'mansour', 'mansoor', 'tariq', 'tarek', 'walid', 'waleed', 'ziad', 'salem', 'saleh', 'mahmoud',
  'mustafa', 'mostafa', 'karim', 'kareem', 'adel', 'amr', 'osama', 'jamal', 'fatima', 'fatma',
  'aisha', 'mariam', 'maryam', 'noura', 'hessa', 'hind', 'latifa', 'amal', 'reem', 'layla', 'leila',
  'huda', 'salma', 'mona', 'dina', 'rania', 'lubna', 'shamma', 'nadia', 'yasmin',
  // South Asian
  'narendra', 'rahul', 'amit', 'sanjay', 'imran', 'shehbaz', 'nawaz', 'asif', 'bilal', 'babar',
  'virat', 'rohit', 'shubman', 'saqib', 'asad', 'haris', 'usman', 'hamza', 'ayesha', 'priya',
  'sachin', 'mukesh', 'gautam', 'ratan', 'arvind', 'rajesh', 'suresh', 'ravi', 'anil', 'sunil',
  'shaheen',
  // Turkish
  'recep', 'mehmet', 'ahmet',
  // Malay, Indonesian and Chinese names written given-name first
  'anwar', 'najib', 'mahathir', 'rafizi', 'fahmi', 'zahid', 'muhyiddin', 'nurul', 'siti', 'aziz',
  'azmin', 'amirudin', 'joko', 'prabowo', 'xi',
  // African
  'temba', 'kagiso', 'aiden', 'quinton', 'keshav', 'cyril', 'nelson', 'julius', 'kwame', 'chinedu',
  // English and European
  'john', 'james', 'david', 'michael', 'robert', 'william', 'richard', 'joseph', 'thomas', 'charles',
  'daniel', 'matthew', 'andrew', 'joshua', 'kevin', 'brian', 'george', 'edward', 'peter', 'simon',
  'ben', 'benjamin', 'sam', 'samuel', 'tom', 'jack', 'harry', 'oliver', 'joe', 'jane', 'mary',
  'elizabeth', 'sarah', 'sara', 'emma', 'anna', 'anne', 'lisa', 'laura', 'kate', 'catherine',
  'jennifer', 'susan', 'rachel', 'rebecca', 'emily', 'jessica', 'sophie', 'charlotte', 'alice',
  'helen', 'claire', 'anthony', 'steve', 'steven', 'stephen', 'stephanie', 'chris', 'christopher',
  'nick', 'nicholas', 'alex', 'alexander', 'martin', 'paul', 'mark', 'elon', 'jeff', 'bill', 'tim',
  'jensen', 'satya', 'sundar', 'dario', 'demis', 'donald', 'kamala', 'keir', 'rishi', 'boris',
  'emmanuel', 'olaf', 'vladimir', 'jerome', 'christine', 'ursula', 'jamie', 'larry', 'sergey',
  'warren', 'lionel', 'cristiano', 'kylian', 'erling', 'rory', 'serena', 'novak', 'rafael', 'roger',
  'lewis', 'joel', 'jos', 'jofra', 'zak', 'ollie', 'marnus', 'pat', 'jacinda', 'taylor',
])

/**
 * ENG-889 — share buttons, navigation and page chrome that a scraped source excerpt carries as
 * capitalised words. Prod protected "WhatsApp Share", "Google Copy Link Share" and "Prayer Times" as
 * people because the capital-run cutter read them as names. Removed before any phrase is cut.
 */
const BOILERPLATE_PHRASES = /\b(?:prayer times|copy link|read (?:more|next)|sign (?:in|up)|log (?:in|out)|most (?:read|popular)|follow us|skip to (?:main )?content|privacy policy|cookie policy|terms (?:of use|and conditions)|google news|download (?:the|our) app|share (?:this|on)(?: (?:article|story|page))?)\b/gi
const BOILERPLATE_TOKENS = new Set([
  'whatsapp', 'facebook', 'twitter', 'linkedin', 'telegram', 'pinterest', 'reddit', 'instagram',
  'youtube', 'tiktok', 'email', 'print', 'share', 'shares', 'subscribe', 'newsletter',
  'advertisement', 'menu', 'login',
])

/** Page chrome out, sentence breaks in its place, so a nav label can never join a real name's run. */
export function stripPageBoilerplate(value: string): string {
  return value
    .replace(BOILERPLATE_PHRASES, '.')
    .split(/(\s+)/)
    .map((word) => {
      const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
      return /^\p{Lu}/u.test(bare) && BOILERPLATE_TOKENS.has(normalizeText(bare)) ? '.' : word
    })
    .join('')
}

/** Nouns that name an occurrence rather than a topic. A photo of the topic is not a photo of these. */
const EVENT_NOUNS = [
  'summit', 'election', 'verdict', 'ruling', 'hearing', 'trial', 'sentencing', 'inauguration',
  'ceremony', 'launch', 'liftoff', 'landing', 'match', 'final', 'tournament', 'race', 'grand prix',
  'protest', 'rally', 'march', 'strike', 'riot', 'attack', 'bombing', 'shooting', 'crash',
  'earthquake', 'flood', 'wildfire', 'hurricane', 'eruption', 'outbreak', 'funeral', 'wedding',
  'conference', 'press conference', 'briefing', 'debate', 'vote', 'referendum', 'signing',
  'meeting', 'visit', 'tour', 'parade', 'festival', 'concert', 'award', 'awards', 'keynote',
  'earnings call', 'ipo', 'merger', 'acquisition', 'resignation', 'swearing-in', 'handover',
]

/** Sentence-initial and headline words that capitalize without naming anything. */
const STOP_CAPITALS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'this', 'that', 'these', 'those',
  'what', 'why', 'how', 'when', 'where', 'who', 'which', 'it', 'its', 'his', 'her', 'their',
  'we', 'you', 'they', 'he', 'she', 'i', 'in', 'on', 'at', 'to', 'for', 'of', 'from', 'by',
  'with', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'has', 'have', 'had', 'will', 'would',
  'can', 'could', 'should', 'may', 'might', 'must', 'not', 'no', 'yes', 'new', 'more', 'most',
  'after', 'before', 'during', 'over', 'under', 'into', 'out', 'up', 'down', 'now', 'here',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december',
])

function normalizeText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/**
 * Comparison tokens for name alignment: distinctive words only, so "the" cannot align two people.
 * Two-letter tokens are kept (Li, Na, Un, Il) so short given names still distinguish relatives.
 */
export function nameTokens(value: string): string[] {
  return normalizeText(value)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !STOP_CAPITALS.has(token) && !HONORIFIC_TOKENS.has(token))
}

/**
 * ENG-2231 (staging 22 Nov, piece 3c622e35 slide 2) — one person, however the slide shortens their name: "Al Tayer"
 * is "Mattar Al Tayer" again, never a second person to paint. Only a SURNAME form folds: a name whose words are the
 * last words of a longer name in the list. Anything else stays a separate person — "Sheikh Mohammed" is not
 * "Mohammed bin Salman", "Donald Trump" is not "Donald Trump Jr", "George Bush" is not "George W Bush", and
 * "Mattar Al Tayer" is not "Saeed Al Tayer". The same name twice (spacing or case aside) is kept once, as first
 * written.
 */
export function foldPersonAliases(names: readonly string[]): string[] {
  const byKey = new Map<string, string>()
  for (const name of names) {
    const written = name.replace(/\s+/g, ' ').trim()
    // ENG-2385 — a title is not another person: "Sheikh Dr Sultan bin Mohammed" is "Sultan bin Mohammed". Only with two
    // words or more left: "President Clinton" and "Secretary Clinton" are two people, and so are two Mohammeds.
    const words = carouselEntityKey(written).split(' ')
    const untitled = words.findIndex((word) => !HONORIFIC_TOKENS.has(word.replace(/[^a-z]/g, '')))
    const key = (untitled > 0 && words.length - untitled >= 2 ? words.slice(untitled) : words).join(' ')
    if (written && !byKey.has(key)) byKey.set(key, written)
  }
  const distinct = [...byKey.values()]
  return distinct.filter((name) => {
    const own = nameTokens(name)
    if (own.length === 0) return true
    return !distinct.some((other) => {
      if (other === name) return false
      const theirs = nameTokens(other)
      if (theirs.length <= own.length) return false
      const tail = theirs.slice(theirs.length - own.length)
      // ENG-2385 — after a "bin" it is the father's name: "Mohammed bin Rashid Al Maktoum" is never his son
      // "Hamdan bin Mohammed bin Rashid Al Maktoum".
      if (PATRONYMIC_PARTICLES.has(theirs[theirs.length - own.length - 1])) return false
      return tail.every((token, index) => token === own[index])
    })
  })
}

/** A "bin" name taken apart: "Crown Prince Hamdan bin Mohammed bin Rashid" → the words before its first "bin", and after. */
function chainOf(name: string): { given: string[]; rest: string[] } | undefined {
  const words = nameTokens(name)
  const link = words.findIndex((word, index) => index > 0 && PATRONYMIC_PARTICLES.has(word) && words[index + 1] !== undefined)
  return link < 0 ? undefined : { given: words.slice(0, link), rest: words.slice(link) }
}

/** Titles that stand with a given name alone. */
const ROYAL_TITLES = new Set(['sheikh', 'sheikha', 'prince', 'princess', 'king', 'queen', 'emir'])

/**
 * ENG-2385 — is one of these a relative of the other, whose name it carries? "Hamdan bin Mohammed bin Rashid Al
 * Maktoum" holds every word of "Mohammed bin Rashid Al Maktoum", of "Rashid Al Maktoum" and of "Sheikh Mohammed": his
 * father and his grandfather. A name that stands wholly in another's father's part is another person. A surname alone
 * ("Razak") keeps the benefit of the doubt.
 */
function isRelativeNotSelf(a: string, b: string): boolean {
  return [[a, b], [b, a]].some(([shorter, longer]) => {
    const other = chainOf(longer)
    const own = nameTokens(shorter).filter((token) => !PATRONYMIC_PARTICLES.has(token) && token !== 'al' && token !== 'el')
    if (!other || own.length === 0) return false
    if (own.length === 1 && !ROYAL_TITLES.has(phraseWords(shorter)[0])) return false
    const named = chainOf(shorter)?.given ?? own
    return named.every((token) => other.rest.includes(token)) && !named.some((token) => other.given.includes(token))
  })
}

/** The words of a name as written, the honorifics it opens with left out. */
function writtenName(value: string): string[] {
  const words = normalizeText(value).split(/[^a-z0-9]+/).filter(Boolean)
  const start = words.findIndex((word) => !HONORIFIC_TOKENS.has(word))
  return start < 0 ? [] : words.slice(start)
}

/** Every chain of fathers a text gives a person of this given name: "jassim bin hamad bin khalifa" → "hamad khalifa". */
function fatherChainsIn(words: string[], given: string): string[] {
  return words.flatMap((word, index) => {
    if (word !== given) return []
    const fathers: string[] = []
    for (let at = index + 1; PATRONYMIC_PARTICLES.has(words[at]) && words[at + 1]; at += 2) fathers.push(words[at + 1])
    return fathers.length > 0 ? [fathers.join(' ')] : []
  })
}

/**
 * ENG-2385 — is a portrait's reading, word for word, the slide's name (titles aside)? A portrait is refused on anything
 * less: one word, another spelling, one more "bin" or one fewer, a "Jr", an initial. A "bin" name needs its family too:
 * "Khalid bin Sultan" is many people.
 */
function isExactlyThisName(name: string, reading: string): boolean {
  const wanted = writtenName(name)
  const seen = writtenName(reading)
  const chain = chainOf(wanted.join(' '))
  if (wanted.length < 2 || (chain && !chain.rest.slice(chain.rest.length - 2).includes('al'))) return false
  return wanted.length === seen.length && wanted.every((word, index) => word === seen[index])
}

/** "son of Donald Trump", "Nurul Izzah Anwar Ibrahim": the name stands there as someone else's parent. */
function isOfSomeoneElse(source: string, name: string): boolean {
  const written = name.trim().split(/\s+/).map(escapeRegex).join('[\\s_-]+')
  if (new RegExp(`\\b(?:son|daughter|child|wife|husband|widow|brother|sister|father|mother|family)\\s+of\\s+(?:\\p{L}+\\s+){0,2}${written}`, 'iu').test(source)) return true
  return [...source.matchAll(new RegExp(`(\\p{Lu}[\\p{L}’'-]*)\\s+${written}`, 'gu'))]
    .some((match) => !/['’]s$/.test(match[1]) && !BEFORE_NAME.has(normalizeText(match[1])) && !isMarkerWord(match[1]) && !STOP_CAPITALS.has(normalizeText(match[1])))
}

/**
 * ENG-2444 — a portrait's own source names the person as someone's father: "Rashid bin Mattar Al Tayer", "… ibn …",
 * "… bint …". Judged for a portrait's source only (`pagePortraitPerson`, the ENG-2385 portrait): a caption naming a son
 * beside the person ("with Sheikh Hamdan bin Mohammed bin Rashid") still names the person for the desk's right-person check.
 */
function namedAsAFather(source: string | undefined, name: string): boolean {
  if (!source) return false
  const written = name.trim().split(/\s+/).map(escapeRegex).join('[\\s_-]+')
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:bin|bint|binti|binte|ibn)[\\s_-]+${written}`, 'iu').test(source)
}

/** Words that may stand before a name and are no part of it. */
const BEFORE_NAME = new Set([...HONORIFIC_TOKENS, ...RUN_TITLE_TOKENS, ...PERSON_ROLE_WORDS, 'crown', 'vice', 'prime', 'deputy', 'highness', 'excellency', 'exclusive', 'file', 'portrait', 'photo'])

const NAME_SUFFIXES = new Set(['jr', 'junior', 'sr', 'senior', 'ii', 'iii', 'iv', 'vi', 'vii'])

/** Joining words inside a name ("van", "de la", "Al"): a name holding one keeps its whole form. */
const NAME_PARTICLE_WORDS = new Set(['al', 'el', 'de', 'da', 'di', 'del', 'della', 'la', 'le', 'van', 'von', 'der', 'den', 'du', 'dos', 'das', 'ter', 'ten', 'bin', 'bint', 'binte', 'binti', 'ibn', 'abu', 'bt', 'bte'])

/**
 * Family names that commonly come FIRST (Chinese, Korean, Vietnamese, Singaporean and Malaysian Chinese): "Kim Jong Un",
 * "Lee Hsien Loong", "Nguyen Phu Trong". Their last words are a given name, and a form without one is a relative.
 */
const FAMILY_FIRST_NAMES = new Set([
  'kim', 'lee', 'park', 'choi', 'jung', 'jeong', 'kang', 'cho', 'yoon', 'jang', 'lim', 'han', 'oh', 'seo', 'shin', 'kwon', 'hwang', 'ahn', 'song', 'moon', 'yoo', 'ko', 'roh', 'chun',
  'li', 'wang', 'zhang', 'liu', 'chen', 'yang', 'huang', 'zhao', 'wu', 'zhou', 'xu', 'sun', 'ma', 'zhu', 'hu', 'guo', 'he', 'gao', 'lin', 'luo', 'zheng', 'liang', 'xie', 'tang', 'xi', 'mao', 'deng', 'wen', 'jiang', 'peng', 'cai', 'yu',
  'tan', 'ng', 'goh', 'ong', 'teo', 'wong', 'chan', 'cheung', 'leung', 'lau', 'ho', 'yeo', 'toh', 'chua', 'koh', 'tay', 'low', 'loh', 'chong', 'lai', 'yap', 'chin', 'foo', 'soh', 'kwok', 'tsang', 'tse', 'fong',
  'nguyen', 'tran', 'pham', 'hoang', 'phan', 'vu', 'vo', 'dang', 'bui', 'do', 'ngo', 'duong', 'ly',
])

/**
 * ENG-2402 — the slide's name less one middle or family name: "Rupa Biswas" and "Rupa Sen" for "Rupa Biswas Sen"
 * (staging render 9b0e5f32 refused all five portraits of her, read as "Rupa Biswas"). Only a three-word name, given name
 * first, each word whole: never a four-word one ("George Walker Bush" is "George Herbert Walker Bush"'s son), one with an
 * initial ("George W Bush"), a "Jr", a joining word ("van", "Al", "bin"), or a family name first ("Kim Jong" is not
 * "Kim Jong Un"). The first word always stays.
 */
function shortFormsOf(name: string): string[] {
  const written = name.trim().split(/\s+/).filter(Boolean)
  const words = written.slice(Math.max(0, written.findIndex((word) => !HONORIFIC_TOKENS.has(normalizeText(word).replace(/[^a-z]/g, '')))))
  const wanted = words.map((word) => writtenName(word))
  if (wanted.length !== 3 || wanted.some((parts) => parts.length !== 1)) return []
  const bare = wanted.map((parts) => parts[0])
  if (bare.some((word) => word.length < 2 || NAME_PARTICLE_WORDS.has(word) || NAME_SUFFIXES.has(word)) || FAMILY_FIRST_NAMES.has(bare[0])) return []
  return [1, 2].map((gone) => words.filter((_, index) => index !== gone).join(' '))
}

/** ENG-2402 — a portrait's reading: the slide's name word for word ({@link isExactlyThisName}), or one of its {@link shortFormsOf}. */
function isThisNameOrItsShortForm(name: string, reading: string): boolean {
  const seen = writtenName(reading).join(' ')
  return isExactlyThisName(name, reading) || shortFormsOf(name).some((form) => writtenName(form).join(' ') === seen)
}

/**
 * ENG-2385 — does a portrait's own source (its page's words, its file and page addresses) name exactly this person? The
 * name must stand there as the slide writes it, and nowhere with other fathers or another number of them: the Emir's
 * brother "Jassim bin Hamad bin Khalifa Al Thani" is not the banker "Jassim bin Hamad Al Thani" (Commons' picture of
 * him, 25 Nov).
 */
function sourceNamesExactly(source: string | undefined, name: string): boolean {
  if (!source || isOfSomeoneElse(source, name)) return false
  const wanted = writtenName(name)
  const words = normalizeText(source).split(/[^a-z0-9]+/).filter(Boolean)
  const spots = words.flatMap((_, at) => (wanted.every((word, index) => words[at + index] === word) ? [words[at + wanted.length]] : []))
  // "Donald Trump Jr" and "… bin Khalifa" are other people, wherever the source says so.
  if (spots.length === 0 || spots.some((next) => PATRONYMIC_PARTICLES.has(next) || NAME_SUFFIXES.has(next))) return false
  const own = fatherChainsIn(wanted, wanted[0])[0] ?? ''
  return fatherChainsIn(words, wanted[0]).every((chain) => chain === own)
}

/**
 * What may join a name's words, and a name to the word after it: a space, or what an address or a file name joins words
 * with: "_", "-", "+", an en or em dash, a hyphen (U+2010), or a "." between letters ("rupa.biswas.roy"; a full stop
 * before a space ends the sentence instead).
 */
const JOINER = '[\\s_+\\-\u2010\u2013\u2014]|\\.(?=\\p{L})'
/** A joint no caption writes between two words of a name: an address's or a file name's. */
const SLUG_JOINT = /[_+\-\u2010\u2013\u2014.]/

/** Words that may follow a name in a caption without being more of it ("Rupa Biswas, Singer", "Rupa Biswas Performs"). */
const AFTER_NAME = new Set([...BEFORE_NAME, 'and', 'with', 'at', 'in', 'on', 'of', 'for', 'from', 'by', 'to', 'is', 'was', 'the', 'a', 'an'])

/**
 * Everyday words a web address may run on with after a name ("how-rupa-biswas-went-from-a-salt-lake-loft"): no one's
 * family name. Any other word joined to the form by a hyphen or underscore may be the rest of someone else's name
 * ("rupa-biswas-roy"), unless it is a word of the slide's own names (`knownWords`).
 */
const SLUG_EVERYDAY_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'of', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'with', 'as', 'into', 'over', 'after', 'before', 'about', 'up', 'out', 'off', 'back', 'again', 'now', 'then', 'still', 'also', 'just', 'once', 'not', 'no',
  'is', 'was', 'are', 'were', 'be', 'been', 'has', 'had', 'have', 'will', 'would', 'can', 'could', 'may', 'did', 'does', 'do',
  's', 'her', 'his', 'their', 'its', 'she', 'he', 'they', 'who', 'what', 'how', 'why', 'when', 'where', 'this', 'that', 'these', 'those',
  'went', 'goes', 'go', 'gets', 'got', 'says', 'said', 'sings', 'sang', 'sing', 'song', 'songs', 'speaks', 'spoke', 'talks', 'talked', 'tells', 'told', 'recalls', 'recalled', 'reacts', 'returns', 'returned', 'makes', 'made', 'finds', 'found', 'wins', 'won', 'meets', 'met', 'joins', 'joined', 'performs', 'performed', 'dies', 'died', 'turns', 'becomes', 'became', 'opens', 'opened', 'shares', 'shared', 'reveals', 'revealed',
  'interview', 'profile', 'photo', 'photos', 'image', 'images', 'pic', 'pics', 'video', 'news', 'story', 'live', 'new', 'latest', 'exclusive', 'official', 'portrait', 'jpg', 'jpeg', 'png', 'webp', 'html', 'htm', 'php', 'amp', 'lite', 'cropped', 'crop',
])

/**
 * ENG-2402 — a source names this person: by the whole name ({@link sourceNamesExactly}); or, when the whole name is
 * nowhere in it, by one of its {@link shortFormsOf}, written with capitals and followed by no further name: a
 * capitalised word after it may be the rest of someone else's name ("Rupa Biswas Roy", "Donald John Trump Jr."), so
 * may a joining word in any case ("Rupa Biswas de Souza", "Maria Garcia de la Cruz"), and so may a word an address
 * joins to it by a {@link JOINER} other than a space ("rupa-biswas-roy"), unless it is an everyday word or a word of the
 * slide's own names (`knownWords`), or any such word after a form written without capitals; each refuses, as does a "bin" or a "Jr". A
 * form in a lowercase address names no one on its own.
 */
function sourceNamesThisPerson(source: string | undefined, name: string, knownWords: ReadonlySet<string> = new Set(), things: readonly string[][] = []): boolean {
  if (!source) return false
  const words = ` ${normalizeText(source).split(/[^a-z0-9]+/).filter(Boolean).join(' ')} `
  if (words.includes(` ${writtenName(name).join(' ')} `)) return sourceNamesExactly(source, name)
  let named = false
  for (const form of shortFormsOf(name)) {
    if (!sourceNamesExactly(source, form)) continue
    const scan = scanNameRunOn(source, form, knownWords, things)
    if (scan.runsOn) return false
    if (scan.named) named = true
  }
  return named
}

/**
 * ENG-2456 (staging 067b6c43, The Guardian's "Rupa Biswas, India's rediscovered disco diva" at
 * "…/rupa-biswas-indias-rediscovered-disco-diva") — the words `text` writes right after `form` across a mark that ends a
 * name (a comma, a colon, a semicolon, a bar, a "!" or a "?"), letters only, and its part before an apostrophe: the page's
 * own words say the name ends there, so an address that slugs the same title on into that word ("rupa-biswas-indias") is
 * no more of the name. Never a bracket or a quotation mark ("Rupa Biswas (Roy)" gives the rest of a name), nor a full stop
 * (it also joins a source's parts). PURE.
 */
function wordsAfterNameBreak(text: string, form: string): Set<string> {
  const written = form.split(/\s+/).map(escapeRegex).join('\\s+')
  const after = new Set<string>()
  for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${written}\\s*[,;:|!?]+\\s*([\\p{L}][\\p{L}\\p{N}’']*)`, 'giu'))) {
    // "India's": an address slugs it "indias" or "india-s".
    for (const word of [match[1], match[1].split(/[’']/)[0]]) {
      const key = normalizeText(word).replace(/[^a-z]/g, '')
      if (key) after.add(key)
    }
  }
  return after
}

/**
 * Each place `form` is written in `source`: does any run on into more of a name (a capitalised word that is no role word,
 * a joining word, or, joined by an address's or a file's joint or written without capitals, a word that is neither an
 * everyday word nor one of the slide's own names: `runsOn`), and is one written with capitals and run on into nothing
 * (`named`)? The ENG-2402 short-form rule ({@link sourceNamesThisPerson}); ENG-2444 holds a page portrait's whole name to it.
 */
function scanNameRunOn(source: string, form: string, knownWords: ReadonlySet<string>, things: readonly string[][] = []): { runsOn: boolean; named: boolean } {
  let named = false
  const written = form.split(/\s+/).map(escapeRegex).join(`(?:${JOINER})+`)
  const endsBefore = wordsAfterNameBreak(source, form)
  for (const match of source.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${written}(?![\\p{L}\\p{N}])(((?:${JOINER})+)([\\p{L}][\\p{L}\\p{N}’']*))?`, 'giu'))) {
    const capitalised = /^\p{Lu}/u.test(match[0])
    // ENG-2385 (production 05ae4797) — a dash with a space beside it ends the name: "singer Rupa Biswas — GTA 6: A
    // song…", the " — " the page reader puts between a page's title and its description, is no "Rupa Biswas GTA".
    const broken = /\s/u.test(match[2] ?? '') && /[-‐–—]/u.test(match[2] ?? '')
    const joint = broken ? '' : match[2] ?? ''
    const next = broken ? undefined : match[3]
    const key = next ? normalizeText(next).replace(/[^a-z]/g, '') : ''
    const slug = SLUG_JOINT.test(match[0].slice(0, match[0].length - (match[1]?.length ?? 0))) || SLUG_JOINT.test(joint)
    // ENG-2456 — the name runs on into one of the story's thing names, whole ("Rupa-Biswas-gta-6", the game "GTA"): it ended.
    if (next && startsWithThing(normalizeText(source.slice((match.index ?? 0) + match[0].length - next.length)).split(/[^a-z0-9]+/).filter(Boolean), things, slug ? undefined : { written: next })) {
      if (capitalised && !slug) named = true
      continue
    }
    if (next && NAME_PARTICLE_WORDS.has(key)) return { runsOn: true, named }
    if (next && /^\p{Lu}/u.test(next) && !AFTER_NAME.has(key)) return { runsOn: true, named }
    // An address, or words with no capitals, cannot tell a surname from any other word: only everyday ones may follow.
    if (next && (slug || !capitalised) && !SLUG_EVERYDAY_WORDS.has(key) && !knownWords.has(key) && !endsBefore.has(key)) return { runsOn: true, named }
    if (capitalised && !slug && (!next || !/^\p{Lu}/u.test(next) || AFTER_NAME.has(key))) named = true
  }
  return { runsOn: false, named }
}

/**
 * ENG-2402 — an address as a person reads it: its path and its query, each %-escape decoded where it can be (one bad
 * escape never loses the rest), so "/_next/image?url=%2Fuploads%2Frupa-biswas-roy.jpg" reads "…/uploads/rupa-biswas-roy.jpg".
 */
export function readableAddress(url: string | undefined): string {
  if (!url) return ''
  const decode = (value: string) => value.replace(/(?:%[0-9a-f]{2})+/gi, (run) => { try { return decodeURIComponent(run) } catch { return run } })
  let parts: string
  try { const parsed = new URL(url); parts = `${parsed.pathname} ${parsed.search}` } catch { parts = url }
  // An address escaped twice ("%252F") reads after a second pass.
  return decode(decode(parts))
}

/** ENG-2402 — the words of the slide's own names (its people, places, works): an address may run on with them. */
function slideWordsOf(requirement: Partial<Pick<CarouselSubjectRequirement, 'protectedEntities' | 'identityEntities'>>): Set<string> {
  return new Set([...(requirement.protectedEntities ?? []), ...(requirement.identityEntities ?? [])]
    .flatMap((entity) => normalizeText(entity).split(/[^a-z0-9]+/).filter(Boolean)))
}

/**
 * ENG-2385 (production 05ae4797) — the story's names the deck's classifier placed as no person (its song, its venue, its
 * firm), word by word: an address may run on into one of them WHOLE ("/gta-6-rupa-biswas-aaj-shanibar-comeback", the
 * song "Aaj Shanibar" only the cover slide names), never into one word of it ("rupa-biswas-roy" with "Roy Records").
 * ENG-2456 (staging df982db7: The Week's "Rupa-Biswas-gta-6-salil.jpg") — a name given in brackets is a whole name of the
 * thing too: "Grand Theft Auto VI (GTA)" is also "Grand Theft Auto VI" and "GTA".
 */
function storyThingNames(requirement: Partial<Pick<CarouselSubjectRequirement, 'storyEntities' | 'entityKinds'>>): string[][] {
  const words = (name: string) => normalizeText(name).split(/[^a-z0-9]+/).filter(Boolean)
  const peopleWords = new Set(identityNames(requirement.storyEntities ?? [], requirement.entityKinds).flatMap(words))
  // Review — a bracketed name counts only as an abbreviation ("GTA") or a name of two words or more, never a word of
  // anyone's name, nor a label ("(album)", "(Roy)").
  const alias = (raw: string) => {
    const aliasWords = words(raw)
    return (/^[\p{Lu}\p{N}]{2,}$/u.test(raw.trim()) || aliasWords.length >= 2) && !aliasWords.some((word) => peopleWords.has(word))
  }
  return (requirement.storyEntities ?? [])
    .filter((name) => {
      const kind = classifiedKind(name, requirement.entityKinds)
      return kind === 'place' || kind === 'organization' || kind === 'other'
    })
    .flatMap((name) => [name, name.replace(/\([^)]*\)/g, ' '), ...Array.from(name.matchAll(/\(([^)]*)\)/g), (match) => match[1]).filter(alias)])
    .map(words)
    .filter((name) => name.length > 0)
}

/**
 * ENG-2456 — do `words` start with one of the story's thing names ({@link storyThingNames}), whole? In a page's own words
 * (`prose`, the word after the name written as the page writes it: `written`) a one-word thing ends a name only written
 * as an abbreviation ("GTA"): "Ahmed Khalid Dubai" may be a man's whole name, the city a story names or not.
 */
function startsWithThing(words: readonly string[], things: readonly string[][], prose?: { written: string }): boolean {
  return things.some((thing) => thing.every((word, index) => words[index] === word)
    && (!prose || thing.length >= 2 || /^[\p{Lu}\p{N}]{2,}$/u.test(prose.written)))
}

/**
 * ENG-2402 — does a photo's address (page or file, its query read too: "/_next/image?url=/uploads/rupa-biswas-roy.jpg")
 * run one of this name's short forms on into a word that is neither everyday nor one of the slide's own names, nor the
 * start of a whole story name that is no person ({@link storyThingNames})? Every mark between an address's words is a
 * joint, so nothing after the form can be told from a family name.
 */
function addressRunsOnPast(addresses: string | undefined, name: string, knownWords: ReadonlySet<string>, things: readonly string[][] = [], pageText = ''): boolean {
  if (!addresses) return false
  const words = normalizeText(addresses).split(/[^a-z0-9]+/).filter(Boolean)
  return shortFormsOf(name).some((form) => {
    const wanted = writtenName(form)
    // ENG-2456 — a word the page's own words show after the name across a break ({@link wordsAfterNameBreak}).
    const endsBefore = wordsAfterNameBreak(pageText, form)
    return words.some((_, at) => {
      if (!wanted.every((word, index) => words[at + index] === word)) return false
      const from = at + wanted.length
      const next = words[from]
      if (things.some((thing) => thing.every((word, index) => words[from + index] === word))) return false
      return next !== undefined && /^[a-z]/.test(next) && !SLUG_EVERYDAY_WORDS.has(next) && !knownWords.has(next) && !endsBefore.has(next)
    })
  })
}

/** True when every token of `name` appears in `text` (a photo page's caption / alt / description). */
export function textNamesPerson(text: string | undefined, name: string): boolean {
  if (!text) return false
  const wanted = nameTokens(name)
  if (wanted.length === 0) return false
  const words = new Set(nameTokens(text))
  return wanted.every((token) => words.has(token))
}

/**
 * True when every non-stop content word is capitalised. Title-case headlines have no
 * sentence-case boundaries, so the proper-noun cutter invents people from film titles
 * (ENG-512). One lowercase content word ("opens", "launched") is enough to treat the
 * string as prose. Short fragments are not title-case — a two-word name is still a name.
 */
export function isTitleCaseCopy(value: string, whole = true): boolean {
  const content: string[] = []
  const before: string[] = []
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    if (bare.length <= 1) continue
    if (STOP_CAPITALS.has(normalizeText(bare))) continue
    // ENG-1973 — a number has no case: "Cristiano Ronaldo Ends 23-Year Portugal Career" is title
    // case, and counting "23-Year" as lowercase cut the cover's names as "Cristiano Ronaldo Ends".
    if (/^\p{N}/u.test(bare)) continue
    // ENG-2385 — nor has a name's "bin" or "al-": "Sultan bin Mohammed Al Qasimi Orders Payment" is title case.
    if (whole && isInnerNameWord(bare, before)) {
      before.push(bare)
      continue
    }
    before.push(bare)
    content.push(bare)
  }
  if (content.length < 3) return false
  return content.every((word) => /^\p{Lu}/u.test(word))
}

/** One cut phrase; `titled` when a title sat inside its run ("Transport Minister Anthony Loke"). */
export interface CutPhrase {
  phrase: string
  titled: boolean
}

function bareWord(word: string): string {
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}

function markerToken(word: string): string {
  return normalizeText(word).replace(/[^a-z]/g, '')
}

function isMarkerWord(word: string): boolean {
  return ORGANIZATION_MARKERS.includes(markerToken(word))
}

/**
 * ENG-889 — the inclusive reading's place test: a place or institution marker anywhere; a name-like
 * one ({@link NAME_LIKE_MARKERS}) only in a clear place pattern — beside a place-pattern word
 * ("Central Park", "Supreme Court"), beside another name-like marker ("Marina Bay"), or ending a
 * name it was named after ("King Salman Park": a title before it, or three words or more).
 * "Margaret Court", "Emily Post" and "Jack London" stay might-be-people.
 */
function isPlaceShaped(words: string[], titled = false): boolean {
  const tokens = words.map(markerToken)
  if (tokens.some((token) => ORGANIZATION_MARKERS.includes(token) && !NAME_LIKE_MARKERS.has(token))) return true
  const nameLike = tokens.filter((token) => NAME_LIKE_MARKERS.has(token))
  if (nameLike.length === 0) return false
  if (nameLike.length > 1 || tokens.some((token) => PLACE_PATTERN_WORDS.has(token))) return true
  return NAME_LIKE_MARKERS.has(tokens[tokens.length - 1]) && (titled || tokens.length >= 3 || HONORIFIC_TOKENS.has(tokens[0]))
}

function isTitleWord(word: string): boolean {
  return RUN_TITLE_TOKENS.has(normalizeText(word).replace(/[^a-z-]/g, ''))
}

/**
 * ENG-2385 (production 4a04bbfc, 25 Nov: "Sheikh Dr Sultan bin Mohammed Al Qasimi" was cut at "Sultan" into "Sheikh
 * Dr" and "Mohammed Al Qasimi", so no photo of him passed) — is the word at `index` of this run a title? "Sultan" is
 * a given name too ("Sultan Al Jaber", "Sultan Ahmed bin Sulayem", "Sheikh Dr Sultan"), so it stays in the name it
 * opens ("Sultan Haitham bin Tariq" too: one person either way). After another word it is the title ("Oman Sultan
 * Haitham").
 */
function isTitleAt(run: string[], index: number, whole = true): boolean {
  if (!isTitleWord(run[index])) return false
  if (!whole) return normalizeText(run[index]) !== 'ruler'
  if (normalizeText(run[index]) !== 'sultan') return true
  // A lone "Sheikh Sultan" is cut as it was: two titles, no name.
  return index > 0 && (index === run.length - 1 ? isTitleWord(run[index - 1]) : !isTitleWord(run[index - 1]) && !PATRONYMIC_PARTICLES.has(normalizeText(run[index - 1])))
}

/** ENG-2385 — the person and their first father ("Sultan bin Mohammed"); '' for a name with no "bin". */
function patronymicNameOf(phrase: string): string {
  const tokens = nameTokens(phrase)
  const link = tokens.findIndex((token, index) => index > 0 && PATRONYMIC_PARTICLES.has(token))
  return link > 0 && tokens[link + 1] ? tokens.slice(0, link + 2).join(' ') : ''
}

/** Filed under this key in {@link CarouselEntityKinds}. */
export function carouselEntityKey(phrase: string): string {
  return normalizeText(phrase).replace(/\s+/g, ' ').trim()
}

/**
 * ENG-889 — a run split at its last title: "Transport Minister Anthony Loke" is the portfolio and
 * the person; "Grant Thornton CEO Hisham Farouk" is the firm and the person. The name after the
 * title carries the title as its evidence; a lone surname keeps its title ("Minister Loke").
 */
function splitRunAtTitle(run: string[], whole: boolean): CutPhrase[] {
  let titleAt = -1
  run.forEach((_, index) => {
    if (isTitleAt(run, index, whole)) titleAt = index
  })
  if (titleAt < 0) return [{ phrase: run.join(' '), titled: whole && normalizeText(run[0]) === 'sultan' }]
  const head = run.slice(0, titleAt)
  // ENG-2385 — the titles before it are the same person's: "Sharjah Ruler Sheikh Dr" leaves "Sharjah".
  while (whole && head.length > 0 && (isTitleWord(head[head.length - 1]) || TITLE_QUALIFIERS.has(normalizeText(head[head.length - 1])))) head.pop()
  const tail = run.slice(titleAt + 1)
  // "Datuk Seri Anwar Ibrahim": the second half of a two-word honorific is not part of the name.
  while (tail.length > 1 && ['seri', 'sri'].includes(normalizeText(tail[0]))) tail.shift()
  const cut: CutPhrase[] = []
  if (head.length >= 2 || (head.length === 1 && isMarkerWord(head[0]))) {
    cut.push({ phrase: head.join(' '), titled: false })
  }
  if (tail.length >= 2) cut.push({ phrase: tail.join(' '), titled: true })
  else if (tail.length === 1) cut.push({ phrase: run.slice(titleAt).join(' '), titled: true })
  return cut
}

/**
 * Capitalized multi-word phrases, plus single capitalized words carrying an organization marker.
 * A single bare capitalized word is skipped: at the head of a headline it is far more often an
 * ordinary sentence start than a name, and a false protected entity gates a slide on nothing.
 *
 * ENG-889 — a comma, colon, bracket or possessive ends a run ("Hisham Farouk, CEO of …" is a name
 * and a role, not the three-word name "Hisham Farouk CEO"), and a title inside a run splits it. A run
 * that follows "<title> of" is the office's place and then the holder: "Prime Minister of Malaysia
 * Anwar Ibrahim" is Malaysia, and Anwar Ibrahim with the title as evidence.
 *
 * ENG-2385 — `whole` keeps a "bin" name in one piece; without it the cut is the one before that, which ordinary slides'
 * photos are still matched by (`matchNames`).
 */
export function cutProperNounPhrases(value: string, whole = true): CutPhrase[] {
  const phrases: CutPhrase[] = []
  for (const sentence of value.split(/[.!?\n]+/)) {
    const words = sentence.split(/\s+/).filter(Boolean)
    let run: string[] = []
    let runFollowsTitleOf = false
    let lastRunEndedWithTitle = false
    let titleOfPending = false
    const flush = () => {
      if (run.length > 0) {
        const placeWords = runFollowsTitleOf ? run.findIndex((word) => !isMarkerWord(word)) : 0
        if (placeWords > 0) {
          phrases.push({ phrase: run.slice(0, placeWords).join(' '), titled: false })
          const holder = run.slice(placeWords)
          // The holder of "<title> of <place>" is titled; when a title of its own sits inside it
          // ("… of Malaysia Khazanah Nasional Chairman Amirul Feisal"), only the name after THAT
          // title is — the head before it keeps `titled: false`.
          phrases.push(...(holder.some((_, index) => isTitleAt(holder, index, whole))
            ? splitRunAtTitle(holder, whole)
            : [{ phrase: holder.join(' '), titled: true }]))
        } else if (run.length >= 2) {
          phrases.push(...splitRunAtTitle(withoutLeadingJob(run), whole))
        } else if (isMarkerWord(run[0])) {
          phrases.push({ phrase: run[0], titled: false })
        }
        lastRunEndedWithTitle = isTitleAt(run, run.length - 1, whole)
      }
      run = []
      runFollowsTitleOf = false
    }
    const capital = (word: string | undefined) => {
      const bare = bareWord(word ?? '').replace(/['’]s$/iu, '')
      return /^\p{Lu}/u.test(bare) && bare.length > 1 && !STOP_CAPITALS.has(normalizeText(bare))
    }
    for (const [index, word] of words.entries()) {
      const possessive = /['’]s$/iu.test(bareWord(word))
      const bare = bareWord(word).replace(/['’]s$/iu, '')
      // ENG-2385 — "bin", "al" and "al-Qasimi" inside a name never end it: one name, one person.
      const insideName = whole && run.length > 0 && isInnerNameWord(bare, run)
        && (isHyphenatedFamilyName(bare) || capital(words[index + 1]) || isInnerNameWord(bareWord(words[index + 1] ?? ''), [...run, bare]))
      if (capital(word) || insideName) {
        if (run.length === 0) runFollowsTitleOf = titleOfPending
        titleOfPending = false
        run.push(bare)
      } else {
        const hadRun = run.length > 0
        flush()
        titleOfPending = normalizeText(bare) === 'of' && (hadRun ? lastRunEndedWithTitle : false)
      }
      if (possessive || /[,;:()"“”]$/u.test(word)) flush()
    }
    flush()
  }
  return phrases
}

export function properNounPhrases(value: string, whole = true): string[] {
  return cutProperNounPhrases(value, whole).map((cut) => cut.phrase)
}

/**
 * ENG-890 follow-up (PR #1247 review, finding 3) — the named subjects of a short text such as a
 * research topic: {@link properNounPhrases}, plus a lone capitalised word that does NOT open its
 * sentence ("Latest Maybank results" → Maybank). The sentence-initial lone capital stays skipped, as
 * it is there: "Growth since 1991" and "Timeline of the company" name no one.
 */
export function namedSubjects(value: string): string[] {
  const names = new Set(properNounPhrases(value))
  for (const sentence of value.split(/[.!?\n]+/)) {
    const words = sentence.split(/\s+/).filter(Boolean)
    words.forEach((word, index) => {
      if (index === 0) return
      const bare = bareWord(word).replace(/['’]s$/iu, '')
      const previous = bareWord(words[index - 1]).replace(/['’]s$/iu, '')
      const next = index + 1 < words.length ? bareWord(words[index + 1]) : ''
      const capital = (token: string) => /^\p{Lu}/u.test(token) && token.length > 1 && !STOP_CAPITALS.has(normalizeText(token))
      // A lone capital only: a run of them is already a proper-noun phrase above.
      if (capital(bare) && !capital(previous) && !capital(next)) names.add(bare)
    })
  }
  return [...names]
}

/** Title-case copy contributes no entities; sentence-case copy uses the capital-run cutter. */
function subjectPhrases(value: string, whole = true): CutPhrase[] {
  if (!value || isTitleCaseCopy(value, whole)) return []
  return cutProperNounPhrases(value, whole)
}

/**
 * ENG-2231 (staging 22 Nov, piece bc6c5798 slide 2) — a headline that IS a person's name ("Mattar Al Tayer") is all
 * title case, so the cutter above reads nothing in it. For the likeness rule only: a 2–4-word, person-shaped headline
 * is offered as a name (the classifier still has to say `person` before anything is drawn).
 */
/** A run that ENDS in a role word ("RTA Director-General", "Transport Minister") names the job, not the person. */
function endsInTitleWord(phrase: string): boolean {
  const words = phrase.split(/\s+/).filter(Boolean)
  return words.length > 0 && isTitleAt(words, words.length - 1)
}

function headlineNameCandidates(headline: string): CutPhrase[] {
  const name = (headline ?? '').replace(/[.:!?]+$/u, '').replace(/\s+/g, ' ').trim()
  if (!name || !isTitleCaseCopy(name) || !looksLikePerson(name, false, true)) return []
  // ENG-2433 — a headline that is a titled name ("Promoter Sia Farr") offers the name, not the job with it. A leading
  // "Sultan" stays in the name it opens ("Sultan Al Jaber", ENG-2385's `isTitleAt`).
  const words = withoutLeadingJob(name.split(' '))
  let untitled = 0
  while (words.length - untitled > 2 && (isTitleAt(words, untitled) || TITLE_QUALIFIERS.has(normalizeText(words[untitled]!)))) untitled++
  const job = words.length < name.split(' ').length
  return [{ phrase: words.slice(untitled).join(' '), titled: job || untitled > 0 }]
}

/**
 * ENG-1973 — the summary as a source of the cover's names: page chrome out, and its bracketed source
 * credits too. "[Associated Press via ABC7 News]" says who reported the story, not who it is about,
 * and a news agency protected on the cover is one more name no photo of the subject carries.
 */
function summarySubjectText(summary: string | undefined): string {
  return stripPageBoilerplate((summary ?? '').replace(/\[[^\]]*\]/g, '.'))
}

function phraseWords(phrase: string): string[] {
  return normalizeText(phrase).split(/\s+/).filter(Boolean)
}

/**
 * ENG-889 — a title is evidence of a person, read BEFORE any place word: "Emir of Qatar Sheikh
 * Tamim", "Prime Minister of Malaysia Anwar Ibrahim". The one exception is a name that ENDS in a
 * place or institution word — "Sheikh Zayed Road", "King Salman Park", "Queen Elizabeth Hospital" —
 * which is a thing named after a person, never the person.
 */
function hasTitleEvidence(phrase: string, titled = false): boolean {
  const words = phraseWords(phrase)
  if (words.length === 0 || isMarkerWord(words[words.length - 1])) return false
  if (titled) return true
  const normalized = words.join(' ')
  return HONORIFICS.some((honorific) => normalized.startsWith(`${honorific} `))
}

/**
 * Could this name be a person's? The INCLUSIVE reading: a title, or 2–4 words that are not
 * place-shaped ({@link isPlaceShaped}) and carry no page-chrome word. What the photo gate uses when
 * the classifier has no answer — the wrong face is the costlier mistake, so "Recep Tayyip Erdogan"
 * and "Park Geun-hye" count without being on any list.
 */
/** ENG-2231 PR C — is a phrase shaped like a person's name (two to four name words, not a place)? No classifier. */
export function looksLikePersonName(phrase: string): boolean {
  return looksLikePerson(phrase)
}

function looksLikePerson(phrase: string, titled = false, whole = false): boolean {
  if (hasTitleEvidence(phrase, titled)) return true
  const words = phraseWords(phrase)
  // ENG-2385 — in the slide's own names "bin" and "Al" are not extra words ("Mohammed bin Rashid Al Maktoum").
  if (words.length < 2 || (whole ? nameWordCount(words) : words.length) > 4) return false
  if (words.some((word) => BOILERPLATE_TOKENS.has(word.replace(/[^a-z]/g, '')))) return false
  return !isPlaceShaped(words, titled)
}

/**
 * The kind the deck's classifier gave this name: filed under the name itself, or under a phrase the
 * name reads as ("Erdogan" off a chyron is the classified "Recep Tayyip Erdogan"). Undefined when
 * the classifier did not run or never saw it.
 */
export function classifiedKind(phrase: string, kinds: CarouselEntityKinds | undefined): CarouselEntityKind | undefined {
  if (!kinds) return undefined
  // An exact key wins.
  const direct = kinds[carouselEntityKey(phrase)]
  if (direct) return direct
  const aligned = Object.keys(kinds).filter((classified) => entityNamesAlign(classified, [phrase]))
  if (aligned.length === 0) return undefined
  if (aligned.some((classified) => kinds[classified] === 'person')) return 'person'
  // A shorter name inside a LONGER classified name of another kind is not that thing: "Sheikh
  // Mohammed" off a chyron is not the "Mohammed Bin Rashid Space Centre". Unsure, so its face is
  // still verified; never inherited as an organisation or a place.
  const own = nameTokens(phrase).length
  if (aligned.some((classified) => nameTokens(classified).length > own)) return 'unsure'
  return kinds[aligned[0]]
}

/**
 * ENG-889 — a name whose FACE must be verified before a photo runs: `person`/`unsure` to the
 * classifier, or — only when it has no answer — the inclusive reading, titles included. When the
 * classifier answered, its label wins: "Captain Marvel", "King Price" and "Queen Mary 2" carry a
 * title and name no one.
 */
function isIdentityName(phrase: string, kinds: CarouselEntityKinds | undefined, titled = false, whole = false): boolean {
  const kind = classifiedKind(phrase, kinds)
  if (kind) return kind === 'person' || kind === 'unsure'
  return looksLikePerson(phrase, titled, whole)
}

/**
 * ENG-889 — the names in a list that a face must match: slide names, story names, and the names a
 * vision model read off a photo all go through the same reading ({@link isIdentityName}).
 */
export function identityNames(names: string[], kinds?: CarouselEntityKinds): string[] {
  return names.filter((name) => isIdentityName(name, kinds) && nameTokens(name).length > 0)
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const ROLE_PATTERN = [...PERSON_ROLE_WORDS]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegex)
  .join('|')
/**
 * Words that may sit between a name's comma and its role: ", the country's prime minister". Never a
 * possessive: "Crystal Palace, whose manager Oliver Glasner" gives the role to someone else.
 */
const ROLE_GAP_WORD = "(?!(?:where|which|who|whom|whose|when|while|and|but|as|after|before|said|says|told|in|on|at|to|for|with|its|their|his|her)\\b)[a-z'’.-]+"

/**
 * ENG-889 — the story names this phrase with a role right beside it: "captain Temba Bavuma",
 * "CEO Jensen Huang", "Hisham Farouk, CEO of Grant Thornton", "Ben Stokes (captain)". Adjacent only:
 * "the minister visited Abu Dhabi" puts a verb between role and place and must not count.
 */
function hasRoleContext(phrase: string, texts: string[]): boolean {
  const name = escapeRegex(normalizeText(phrase))
  const before = new RegExp(`(?:^|[^a-z])(?:${ROLE_PATTERN})\\s+${name}(?:[^a-z]|$)`)
  const after = new RegExp(`(?:^|[^a-z])${name}\\s*,\\s*(?:${ROLE_GAP_WORD}\\s+){0,2}(?:${ROLE_PATTERN})(?:[^a-z]|$)`)
  const bracket = new RegExp(`(?:^|[^a-z])${name}\\s*\\(\\s*(?:${ROLE_PATTERN})(?:[^a-z]|$)`)
  return texts.some((text) => before.test(text) || after.test(text) || bracket.test(text))
}

/**
 * ENG-889 — the STRICT reading, on positive evidence: a title, a known given name leading the
 * phrase, or a role word right beside it in the story. The capital-run cutter used to call every
 * 2–4-word phrase without an institution word a person, so "WhatsApp Share", "Abu Dhabi" and "MENA
 * Fintech Funding" were people on 98% of prod carousels, and each banned every human figure from the
 * piece's pictures. What the figure ban uses when the classifier has no answer.
 */
function isPersonEntity(cut: CutPhrase, evidenceTexts: string[]): boolean {
  if (hasTitleEvidence(cut.phrase, cut.titled)) return true
  const words = phraseWords(cut.phrase)
  if (words.some(isMarkerWord)) return false
  if (words.length < 2 || nameWordCount(words) > 4) return false
  if (words.some((word) => PATRONYMIC_PARTICLES.has(word))) return true
  if (GIVEN_NAMES.has(words[0].replace(/[^a-z]/g, ''))) return true
  return hasRoleContext(cut.phrase, evidenceTexts)
}

/**
 * ENG-889 — a CONFIRMED person, the figure ban's reading: the classifier's `person` or, only when it
 * has no answer, the strict evidence (a title among it).
 */
function isConfirmedPerson(cut: CutPhrase, kinds: CarouselEntityKinds | undefined, evidenceTexts: string[]): boolean {
  const kind = classifiedKind(cut.phrase, kinds)
  if (kind) return kind === 'person'
  return isPersonEntity(cut, evidenceTexts)
}

/**
 * Names that may confirm a face. A place/org string is never identity evidence, and a reading that
 * is only honorific residue ("Tan Sri") has no person tokens left to align. The same reading as
 * {@link identityNames}; without the deck's classification it is the inclusive heuristic.
 */
export function personLikeNames(entities: string[], kinds?: CarouselEntityKinds): string[] {
  return identityNames(entities, kinds)
}

/** True when "march" is the calendar month, not a protest march. */
function isCalendarMarch(normalized: string): boolean {
  return /(?:^|[^a-z])(?:in|on|since|until|by|before|after|during|this|next|last|early|late|mid)\s+march(?:[^a-z]|$)/.test(normalized)
    || /(?:^|[^a-z])march\s+(?:\d|20\d\d)/.test(normalized)
}

function detectEventLabel(text: string): string | undefined {
  const normalized = normalizeText(text)
  return EVENT_NOUNS.find((noun) => {
    if (noun === 'march' && isCalendarMarch(normalized)) return false
    return new RegExp(`(^|[^a-z])${noun}([^a-z]|$)`).test(normalized)
  })
}

/** Words that put an event now, lately or later: it may be the news itself ("will perform", "is set for", "on Friday"). */
const NOW_OR_LATER = /\b(?:will|today|tonight|tomorrow|yesterday|upcoming|this\s+(?:morning|afternoon|evening|week|weekend|month|year)|last\s+(?:night|week|weekend|month)|next\s+(?:week|weekend|month|year)|(?:later|earlier)\s+(?:this|today)|set\s+for|scheduled|is\s+set|are\s+set|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/
/** A verb in the past: a regular "-ed" (five letters or more) or a common irregular one. */
const PAST_TENSE = /\b(?:[a-z]{3,}ed|was|were|had|did|won|met|made|came|went|gave|took|saw|sang|wrote|began|became|left|held|led|told|said|got|found|brought|spent|grew|knew|flew|drove|fell)\b/
/** Plainly long ago, without a year. */
const LONG_AGO = /\b(?:years|decades)\s+(?:ago|earlier)\b/

/** The words an event is named by, one word or a few: {@link EVENT_NOUNS} and the occasions {@link OCCASION_SLIDE} reads. */
const EVENT_WORDS: string[][] = Array.from(new Set([
  ...EVENT_NOUNS,
  'concert', 'concerts', 'gig', 'gigs', 'show', 'shows', 'performance', 'performances', 'premiere', 'premieres', 'gala', 'galas',
  'tours', 'festivals', 'grammy', 'grammys', 'oscar', 'oscars', 'emmy', 'emmys', 'bafta', 'baftas', 'ceremonies', 'world cup',
  'olympics', 'olympic games', 'summits', 'visits', 'inaugurations', 'weddings', 'funerals', 'tournaments', 'keynotes',
])).map((noun) => noun.split(/[^a-z0-9]+/).filter(Boolean))
/** Words that set an event aside as the time something else happened: "during a visit", "at the 1999 awards". */
const BACKGROUND_WORDS = new Set(['during', 'while', 'on', 'at', 'after', 'before', 'from'])

/**
 * ENG-2385 (Andre, 27 Nov) — every event the slide's words mention is a past one, told as background: "recorded the song
 * for her 1982 album Disco Jazz, during a visit to Canada" (production 05ae4797: every photo of her refused for
 * `exact_event_not_confirmed`, as no photo of that visit can be found). Each sentence naming an event must:
 * - name it as the time of something else ("during a visit", "on a tour", "at the awards") or date it ("the award in
 *   1999", "her 1985 tour"), every time it names one. When the story itself is about an event (`storyIsAnEvent`: its
 *   title or first summary sentence names one), only a date on the event counts: "At the concert, West performed his
 *   2007 hit" is that concert;
 * - be told in the past, dated two years or more back ("1982", or "decades ago"), with no later year;
 * - and say nothing of now, lately or later ("will", "is set for", "on Friday", "last night").
 * Such a slide is about the person, not the event: it asks for no photo of that event, and a photo of them from
 * another occasion is no wrong photo for it. ENG-2403 stays for a slide about an event happening now: "West's Abu Dhabi
 * concert is set for January 2, 2027", or "The game's launch brought her 1982 song to millions" (the launch is the news;
 * the year is the song's).
 */
export function eventIsPastBackground(text: string, thisYear = new Date().getUTCFullYear(), options: { storyIsAnEvent?: boolean } = {}): boolean {
  const sentences = text.split(/(?<=[.!?;])\s+|\n+/).map(normalizeText).map((sentence) => sentence.trim()).filter(Boolean)
  const eventful = sentences.filter((sentence) => detectEventLabel(sentence) !== undefined || OCCASION_SLIDE.test(sentence))
  const pastYear = (word: string | undefined) => word !== undefined && /^(?:19|20)\d{2}$/.test(word) && Number(word) <= thisYear - 2
  return eventful.length > 0 && eventful.every((sentence) => {
    const years = (sentence.match(/(?<![\d.,])\b(?:19|20)\d{2}\b(?![\d.,]\d)/g) ?? []).map(Number)
    const longAgo = (years.length > 0 && years.every((year) => year <= thisYear - 2)) || (years.length === 0 && LONG_AGO.test(sentence))
    if (!longAgo || !PAST_TENSE.test(sentence) || NOW_OR_LATER.test(sentence)) return false
    const words = sentence.split(/[^a-z0-9]+/).filter(Boolean)
    const mentions = words.flatMap((_, at) => EVENT_WORDS
      .filter((noun) => noun.every((word, index) => words[at + index] === word) && !(noun[0] === 'march' && isCalendarMarch(sentence)))
      .map((noun) => ({ at, length: noun.length })))
    return mentions.length > 0 && mentions.every(({ at, length }) => {
      const before = words.slice(Math.max(0, at - 4), at)
      const after = words.slice(at + length, at + length + 4)
      const dated = before.slice(-2).some(pastYear) || after.some((word, index) => (word === 'in' || word === 'of') && pastYear(after[index + 1]))
      // A story about an event ("Kanye West to perform in Abu Dhabi") tells of it "at the concert" too: there only a date
      // on the event itself makes it a past one ("his 2013 concert there").
      return dated || (!options.storyIsAnEvent && before.some((word) => BACKGROUND_WORDS.has(word)))
    })
  })
}

/** Words for a relative: a name next to one ("his father, George Bush", "son of …") is that relative's. */
const RELATIVE_WORDS = 'father|mother|son|daughter|brother|sister|wife|husband|widow|widower|uncle|aunt|grandfather|grandmother|grandson|granddaughter|niece|nephew|cousin|dad|mom|mum|parent|child'

/**
 * ENG-2385 (production 05ae4797) — the story's names, less those that are one of this slide's people's own short forms
 * ({@link shortFormsOf}): the research calling her "Rupa Sen" too made "Rupa Sen" another person sharing her short form,
 * and every page naming her "Rupa Biswas" was refused. A short form the research gives as a relative ("his father,
 * George Bush" for George Walker Bush) stays another person. A longer name ("Rupa Biswas
 * Roy") is never a short form, so it always stays.
 */
function withoutOwnShortForms(storyEntities: string[], people: readonly string[], research: string): string[] {
  const forms = people.flatMap((person) => shortFormsOf(person))
  if (forms.length === 0) return storyEntities
  return storyEntities.filter((name) => {
    const form = forms.find((candidate) => writtenName(candidate).join(' ') === writtenName(name).join(' '))
    if (!form) return true
    const written = writtenName(form).map(escapeRegex).join('\\s+')
    // The name AS the relative: "his father, George Bush", "George Bush, his father". Never "son of …" or "…'s son": there the
    // name is the one whose relative it is, the person themself as often as not.
    const relative = new RegExp(`\\b(?:${RELATIVE_WORDS})\\b[\\s,]*(?:(?!of\\b)[\\p{L}.'’-]+\\s+){0,3}?${written}\\b|\\b${written}\\s*,\\s*(?:(?:his|her|their|the)\\s+)?(?:late\\s+)?(?:${RELATIVE_WORDS})\\b`, 'iu')
    return relative.test(research)
  })
}

/** ENG-2385 — the slide's words mention an event only as past background ({@link eventIsPastBackground}): no photo of it is asked for. */
export const PAST_EVENT_BACKGROUND = 'past_event_background'

/**
 * Derive one requirement per slide.
 *
 * `corroboration` is the verified-research corpus (article title, summary, and each verified
 * source's title and excerpt). A named entity is protected only if it survives that check.
 */
interface CarouselSubjectInput {
  articleTitle: string
  articleSummary?: string
  slides: Array<{ position: number; headline: string; body?: string }>
  verifiedSources?: Array<{ title?: string; excerpt?: string }>
}

/**
 * ENG-889 — the capitalised phrases the deck's entity classifier is asked about: every name the
 * slides' copy, the article title and its summary could protect. Source excerpts are not sent —
 * they never protect a name, only corroborate one.
 */
export function carouselSubjectCandidatePhrases(params: CarouselSubjectInput): string[] {
  return Array.from(new Set([
    ...params.slides.flatMap((slide) => [...subjectPhrases(slide.headline), ...subjectPhrases(slide.body ?? '')]),
    ...subjectPhrases(params.articleTitle),
    ...subjectPhrases(summarySubjectText(params.articleSummary)),
    // Last, so the classifier's phrase cap drops these first (ENG-2231).
    ...params.slides.flatMap((slide) => headlineNameCandidates(slide.headline)),
  ].map((cut) => cut.phrase)))
}

export function deriveCarouselSubjectRequirements(params: CarouselSubjectInput & {
  /**
   * ENG-889 — the deck's entity classification (`classifyCarouselEntities`). Absent when the model
   * could not run: the photo gate then reads names inclusively and the figure ban strictly.
   */
  entityKinds?: CarouselEntityKinds
}): CarouselSubjectRequirement[] {
  const researchTexts = [
    params.articleTitle,
    params.articleSummary ?? '',
    ...(params.verifiedSources ?? []).flatMap((source) => [source.title ?? '', source.excerpt ?? '']),
  ]
  // Verification reads the research as it is: a name is corroborated wherever it appears.
  const corroboration = normalizeText(researchTexts.join('\n'))
  // ENG-889 — phrases are CUT from the research with the page chrome removed first: a scraped
  // excerpt's "WhatsApp Share Google Copy Link" is not a name anything should protect.
  const proseTexts = researchTexts
    .filter((value) => value && !isTitleCaseCopy(value))
    .map(stripPageBoilerplate)

  // ENG-2385 — cut as before: what a photo on an ordinary slide may show does not change.
  const storyEntities = Array.from(new Set(proseTexts.flatMap((value) => properNounPhrases(value, false))))
  const titlePhrases = subjectPhrases(params.articleTitle)
  // The cover carries the story's subject: the article title's names or, when a title-case title
  // contributes none, the summary's. ENG-889 — never the source excerpts: they are scraped page
  // text, and "Abu Dhabi WhatsApp Share Prayer Times" made a teacher-training story's cover "about a
  // named person".
  const coverSubjectPhrases = titlePhrases.length > 0
    ? titlePhrases
    : subjectPhrases(summarySubjectText(params.articleSummary))
  // Where a role may stand beside a name: the whole story and every slide's copy.
  const evidenceTexts = [
    ...proseTexts,
    ...params.slides.flatMap((slide) => [slide.headline, slide.body ?? '']),
  ].filter(Boolean).map(normalizeText)

  // ENG-2385 — the story is about an event when its title or its summary's first sentence names one.
  const lede = (params.articleSummary ?? '').split(/(?<=[.!?])\s+/)[0] ?? ''
  const storyIsAnEvent = [params.articleTitle, lede].some((value) => detectEventLabel(value) !== undefined || OCCASION_SLIDE.test(normalizeText(value)))

  return params.slides.map((slide) => {
    const copy = [slide.headline, slide.body ?? ''].filter(Boolean).join('. ')
    const reasonCodes: string[] = []
    const candidates = new Map<string, CutPhrase>()
    for (const cut of [
      // Headline and body are classified separately so a sentence-case body cannot
      // "unlock" title-case headline fragments as names.
      ...subjectPhrases(slide.headline),
      ...subjectPhrases(slide.body ?? ''),
      // The cover carries the story's subject even when its own copy is a teaser.
      ...(slide.position === 1 ? coverSubjectPhrases : []),
    ]) {
      candidates.set(cut.phrase, { phrase: cut.phrase, titled: cut.titled || candidates.get(cut.phrase)?.titled === true })
    }
    const protectedEntities: string[] = []
    const personEntities: string[] = []
    const identityEntities: string[] = []
    // ENG-2231 — the likeness reads the slide's OWN words, a name-only headline included, and needs the
    // classifier's `person` (no heuristic): corroboration guards the photo gate, not who a slide is about.
    const wordsPersonNames = params.entityKinds
      ? Array.from(new Set([
          ...subjectPhrases(slide.headline),
          ...subjectPhrases(slide.body ?? ''),
          ...headlineNameCandidates(slide.headline),
        ].map((cut) => cut.phrase)))
          // Shaped like a person's name too: the classifier also calls a role ("Dubai RTA Director-General") a person.
          .filter((phrase) => looksLikePerson(phrase, false, true) && !endsInTitleWord(phrase) && classifiedKind(phrase, params.entityKinds) === 'person')
      : []
    for (const cut of candidates.values()) {
      // ENG-2385 — the research may name a "bin" name shorter or spelt another way: the person and their father do.
      if (!corroboration.includes(normalizeText(cut.phrase)) && !textNamesPerson(corroboration, patronymicNameOf(cut.phrase))) {
        reasonCodes.push('entity_not_corroborated_by_research')
        continue
      }
      protectedEntities.push(cut.phrase)
      // ENG-889 — two readings of one name: the figure ban needs a CONFIRMED person; the photo gate
      // treats anything that might be one as one.
      const confirmed = isConfirmedPerson(cut, params.entityKinds, evidenceTexts)
      if (confirmed) personEntities.push(cut.phrase)
      if (confirmed || isIdentityName(cut.phrase, params.entityKinds, cut.titled, true)) identityEntities.push(cut.phrase)
    }
    // ENG-2231 — real photo first: a person the slide's own words name (classifier-confirmed, not a role) is this
    // slide's named person even when the research never names them, so the photo desk searches for a real photo of
    // them and its face check verifies one. Only when none passes does the slide fall back to their likeness.
    for (const name of wordsPersonNames) {
      const key = carouselEntityKey(name)
      if (!protectedEntities.some((kept) => carouselEntityKey(kept) === key)) protectedEntities.push(name)
      if (!personEntities.some((kept) => carouselEntityKey(kept) === key)) personEntities.push(name)
      if (!identityEntities.some((kept) => carouselEntityKey(kept) === key)) identityEntities.push(name)
    }

    // ENG-2385 — the names this slide was held to when the cut split a "bin" name, each filed under the whole name.
    const piecesBefore = [slide.headline, slide.body ?? '', ...(slide.position === 1 ? (titlePhrases.length > 0 ? [params.articleTitle] : [summarySubjectText(params.articleSummary)]) : [])]
      .flatMap((value) => subjectPhrases(value, false))
      .filter((cut) => corroboration.includes(normalizeText(cut.phrase)) && looksLikePerson(cut.phrase, cut.titled) && nameTokens(cut.phrase).length > 0)
      .map((cut) => cut.phrase)
    const matchNames = Object.fromEntries(identityEntities.filter((name) => !piecesBefore.includes(name)).flatMap((name) => {
      const own = nameTokens(name)
      const isPiece = (piece: string) => {
        const words = nameTokens(piece).filter((token) => !RUN_TITLE_TOKENS.has(token))
        return words.length > 0 && words.every((token) => own.includes(token))
      }
      const pieces = Array.from(new Set(piecesBefore.filter((piece) => !identityEntities.includes(piece) && isPiece(piece))))
      return chainOf(name) || pieces.length > 0 ? [[name, pieces]] : []
    }))
    const pieceKinds = Object.fromEntries(Object.entries(matchNames).flatMap(([name, pieces]) => {
      const kind = classifiedKind(name, params.entityKinds)
      return kind ? pieces.map((piece) => [carouselEntityKey(piece), kind] as const) : []
    }))

    // Event nouns are taken from THIS slide's copy only. Falling back to the article title stamped
    // "keynote" / "ceremony" / "march" onto every generic later slide and refused venue photos.
    // ENG-2385 — a visit, tour or award told only as past background asks for no photo of it.
    const pastEvent = detectEventLabel(copy) !== undefined && eventIsPastBackground(copy, undefined, { storyIsAnEvent })
    if (pastEvent) reasonCodes.push(PAST_EVENT_BACKGROUND)
    const eventLabel = pastEvent ? undefined : detectEventLabel(copy)
    const hasPerson = identityEntities.length > 0
    const kind: CarouselSubjectKind = hasPerson
      ? 'named_person'
      : protectedEntities.length > 0
        ? 'named_organization_or_place'
        : eventLabel
          ? 'specific_event'
          : 'generic'
    const requiresExactEvent = Boolean(eventLabel)

    if (kind === 'named_person') reasonCodes.push('requires_named_person_photo')
    if (kind === 'named_organization_or_place') reasonCodes.push('requires_named_entity_photo')
    if (requiresExactEvent) reasonCodes.push('requires_exact_event_photo')
    if (kind === 'generic') reasonCodes.push('generic_imagery_permitted')

    return {
      position: slide.position,
      kind,
      protectedEntities,
      personEntities,
      identityEntities,
      ...(wordsPersonNames.length > 0 ? { wordsPersonNames } : {}),
      ...(Object.keys(matchNames).length > 0 ? { matchNames } : {}),
      ...(params.entityKinds ? { entityKinds: { ...pieceKinds, ...params.entityKinds } } : {}),
      // ENG-2385 — the story calling this slide's person by a short form of their name names them, not someone else.
      storyEntities: withoutOwnShortForms(storyEntities, identityEntities, researchTexts.join('\n')),
      requiresExactEvent,
      eventLabel,
      reasonCodes,
    }
  })
}

/**
 * Strip protected person names from copy before it reaches an image model. Full phrases first,
 * then leftover tokens ("Loke" after "Anthony Loke"), so a surname-only remainder cannot name
 * the person the model was just told not to invent.
 */
export function redactProtectedPersonNames(text: string, names: string[]): string {
  const phrases = names.filter(Boolean).sort((a, b) => b.length - a.length)
  if (!phrases.length) return text
  const tokens = Array.from(new Set(phrases.flatMap(nameTokens)))
    // ENG-2385 — "bin" alone names no one, and is an English word.
    .filter((token) => !PATRONYMIC_PARTICLES.has(token))
    .sort((a, b) => b.length - a.length)
  let out = text
  for (const phrase of phrases) {
    out = out.replace(new RegExp(escapeRegex(phrase), 'gi'), 'the subject')
  }
  for (const token of tokens) {
    out = out.replace(new RegExp(`\\b${escapeRegex(token)}\\b`, 'gi'), 'the subject')
  }
  return out
}

/**
 * True when a name the vision model read is the same person as a protected name.
 *
 * The shorter name's tokens must all appear in the longer one. A shared surname alone is not
 * identity: "Lee Hsien Loong" must not confirm "Lee Kuan Yew". A surname-only vision reading
 * ("Loke") may still confirm "Anthony Loke" because every token of the short reading is present.
 * Honorific-only readings ("Tan Sri") have no remaining tokens and cannot confirm anyone.
 */
export function entityNamesAlign(protectedEntity: string, detectedEntities: string[]): boolean {
  const wanted = nameTokens(protectedEntity)
  if (wanted.length === 0) return false
  return detectedEntities.some((detected) => {
    const seen = nameTokens(detected)
    if (seen.length === 0) return false
    const [shorter, longer] = wanted.length <= seen.length ? [wanted, seen] : [seen, wanted]
    return shorter.every((token) => longer.includes(token))
  })
}

/** Two spellings of one father's name are no difference here ("bin Mohamed" / "bin Mohammed"). */
const sameSpelling = (word: string) => word.replace(/^m[uo]ham+[ae]d$/, 'mohammed')

/**
 * ENG-2385 — a reading that cannot be this whole name's person: a relative whose name it stands in, or the same given
 * name with another father ("Mohammed bin Zayed" for "Mohammed bin Rashid").
 */
function cannotBePerson(name: string, reading: string): boolean {
  if (isRelativeNotSelf(name, reading)) return true
  const own = chainOf(name)
  const other = chainOf(reading)
  if (!own || !other || sameSpelling(own.given[own.given.length - 1]) !== sameSpelling(other.given[other.given.length - 1])) return false
  const fathers = (chain: { rest: string[] }) => chain.rest.flatMap((word, index) => (PATRONYMIC_PARTICLES.has(chain.rest[index - 1]) ? [sameSpelling(word)] : []))
  const [a, b] = [fathers(own), fathers(other)]
  return a.slice(0, b.length).some((father, index) => father !== b[index])
}

/** The names a person's photo is matched by on an ordinary slide: their own, or the ones a split name was held to. */
const namesMatched = (requirement: Pick<CarouselSubjectRequirement, 'matchNames'>, person: string) => requirement.matchNames?.[person] ?? [person]

/**
 * ENG-2385 — does one of these readings name this slide's person? By the names ordinary slides were always held to, so
 * nothing new passes; less a reading that cannot be them. A name that was never cut before needs the exact name.
 */
export function readsAsPerson(requirement: Pick<CarouselSubjectRequirement, 'matchNames'>, person: string, readings: string[]): boolean {
  return readings.some((reading) => !cannotBePerson(person, reading)
    && (alignsWithAny(namesMatched(requirement, person), reading) || isExactlyThisName(person, reading)))
}

const alignsWithAny = (names: string[], reading: string) => names.some((name) => entityNamesAlign(name, [reading]))

/**
 * ENG-2385 — the photo's page names this slide's person, and the reading is them by the same name (the photo desk's
 * right-person rule). `named`: the page names them at all.
 * ENG-2402 (staging render b569c66f: four real photos of "Rupa Biswas Sen" on an ordinary slide, two from pages naming
 * her "Rupa Biswas" only, all refused here) — on every named-person slide a page may also name them by one of their
 * strict short forms ({@link shortFormsOf}, under {@link sourceNamesThisPerson}'s rules, the photo's own addresses
 * read for a name they run on into), unless another of the story's people shares it ("Rupa Biswas" when the story also
 * names "Rupa Biswas Roy"); the reading then is them word for word or by such a form. `shortNameOnly`: that is the
 * only way the page and the reading agree, so the slide is held for a person's check ({@link PERSON_NAMED_BY_SHORT_NAME}).
 * A page that never writes the whole name without a "Jr" (or a "II") after it is of someone else.
 */
export function pageAndReadingName(requirement: Pick<CarouselSubjectRequirement, 'matchNames'> & Partial<Pick<CarouselSubjectRequirement, 'storyEntities' | 'entityKinds' | 'identityEntities' | 'protectedEntities'>>, person: string, pageText: string | undefined, readings: string[], addresses?: string): { named: boolean; confirmed: boolean; shortNameOnly: boolean } {
  if (onlyAJunior(pageText, person)) return { named: false, confirmed: false, shortNameOnly: false }
  const onPage = namesMatched(requirement, person).filter((name) => textNamesPerson(pageText, name))
  const exactly = chainOf(person) !== undefined && sourceNamesExactly(pageText, person)
  const others = [...(requirement.identityEntities ?? []), ...identityNames(requirement.storyEntities ?? [], requirement.entityKinds)]
  const known = slideWordsOf(requirement)
  // The page's words alone say whether the whole name is there; the addresses only ever refuse a short form.
  const byShortForm = pageText !== undefined
    && sourceNamesThisPerson(pageText, person, known, storyThingNames(requirement))
    && !addressRunsOnPast(addresses, person, known, storyThingNames(requirement), pageText)
    && !shortFormsOf(person).some((form) => others.some((other) => isAnotherPersonsName(other, [person], form)))
  const asBefore = (reading: string) => alignsWithAny(onPage, reading) || (exactly && isExactlyThisName(person, reading))
  const byForm = (reading: string) => byShortForm && isThisNameOrItsShortForm(person, reading) && !others.some((other) => isAnotherPersonsName(other, [person], reading))
  const fair = readings.filter((reading) => !cannotBePerson(person, reading))
  const confirmedAsBefore = fair.some(asBefore)
  const confirmed = confirmedAsBefore || fair.some(byForm)
  return {
    named: onPage.length > 0 || exactly || byShortForm,
    confirmed,
    shortNameOnly: confirmed && !confirmedAsBefore,
  }
}

/** Suffixes that make another, younger bearer of a name ("Jr", "II"); "Sr" is the elder, often the plain name's own. */
const JUNIOR_SUFFIXES = new Set(['jr', 'junior', 'ii', 'iii', 'iv', 'vi', 'vii'])

/**
 * ENG-2402 — the page writes this whole name, and every time with a "Jr" (or a "II") after it: it never names the
 * person on their own ("Donald John Trump Jr. speaks", "Pope John Paul II"). A page naming both ("Donald Trump with
 * Donald Trump Jr.", "Ken Griffey Sr. and Ken Griffey Jr.") is judged as before.
 */
function onlyAJunior(pageText: string | undefined, name: string): boolean {
  if (!pageText) return false
  const wanted = writtenName(name)
  if (wanted.length < 2) return false
  const words = normalizeText(pageText).split(/[^a-z0-9]+/).filter(Boolean)
  const next = words.flatMap((_, at) => (wanted.every((word, index) => words[at + index] === word) ? [words[at + wanted.length]] : []))
  return next.length > 0 && next.every((word) => JUNIOR_SUFFIXES.has(word))
}

/**
 * ENG-2402 — is this reading another of the story's people rather than one of `people`: that name itself, one of its
 * short forms, or words that stand in a row inside it ("Rupa Biswas" in "Rupa Biswas Roy", "Kim Jong" in "Kim Jong Il")?
 * A story name that holds the person's whole name ("Rupa Biswas Sen's Disco Jazz") is them, not someone else.
 * ENG-2385 — a story name that is the person's own short form is left out of the story's names first ({@link ownShortFormsInStory}).
 */
function isAnotherPersonsName(other: string, people: string[], reading: string): boolean {
  if (people.includes(other)) return false
  const theirs = writtenName(other).join(' ')
  if (people.some((person) => ` ${theirs} `.includes(` ${writtenName(person).join(' ')} `))) return false
  const seen = writtenName(reading).join(' ')
  if (!seen.includes(' ')) return false
  return isThisNameOrItsShortForm(other, reading) || ` ${theirs} `.includes(` ${seen} `)
}

/**
 * ENG-2385 — nothing read off a portrait may be anyone else's name: each reading is the slide's person, word for word,
 * or a place, an organisation or a thing the deck's classifier placed, or place and institution words alone. Every
 * other reading could name someone ("DRAKE", "MESSI 10", another script): no portrait. ENG-2402 — the person's name
 * less one middle or family name is them too ({@link isThisNameOrItsShortForm}), unless it is, or stands inside,
 * another name the story gives (`others`: "Rupa Biswas" inside "Rupa Biswas Roy").
 */
function readsAsThatPersonOnly(entities: string[], people: string[], kinds: CarouselEntityKinds | undefined, others: readonly string[] = []): boolean {
  return portraitReadings(entities, people, kinds, others) === 'that_person'
}

/**
 * What is read off a portrait ({@link readsAsThatPersonOnly}): the slide's person and nothing that could be anyone else
 * (`that_person`), nothing that could be a name at all (`no_one`, ENG-2444's page portrait), or a reading that could
 * name someone (`someone_else`).
 */
function portraitReadings(entities: string[], people: string[], kinds: CarouselEntityKinds | undefined, others: readonly string[] = []): 'that_person' | 'no_one' | 'someone_else' {
  let named = false
  for (const entity of entities.map((value) => value.trim()).filter(Boolean)) {
    const someoneElse = others.some((other) => isAnotherPersonsName(other, people, entity))
    if (!someoneElse && people.some((person) => isThisNameOrItsShortForm(person, entity))) { named = true; continue }
    const kind = kinds?.[carouselEntityKey(entity)]
    if (kind === 'place' || kind === 'organization' || kind === 'other') continue
    const words = phraseWords(entity)
    if (words.length === 0 || !words.every((word) => (isMarkerWord(word) && !NAME_LIKE_MARKERS.has(markerToken(word))) || /^\d+$/.test(word))) return 'someone_else'
  }
  return named ? 'that_person' : 'no_one'
}

/**
 * ENG-2444 (Andre, 27 Nov) — the one person of the story a page portrait's own source names ({@link
 * NAMED_PERSON_PAGE_PORTRAIT}): one of the slide's people, under {@link sourceNamesThisPerson}'s strict rules (the whole
 * name, or a strict short form), and no one else of the story. Two of them, or none: undefined, no portrait, as nothing
 * read off the frame can say which of them it shows.
 */
function pagePortraitPerson(source: string | undefined, slidePeople: readonly string[], storyPeople: readonly string[], knownWords: ReadonlySet<string>, things: readonly string[][] = []): string | undefined {
  // ENG-2444 review — the whole name may not run on into more of a name either ("John Adams Smith", "mattar-al-tayer-alhashimi"),
  // nor stand as a father's ("bin Mattar Al Tayer").
  const named = slidePeople.filter((person) => sourceNamesThisPerson(source, person, knownWords, things)
    && !scanNameRunOn(source ?? '', person, knownWords, things).runsOn && !namedAsAFather(source, person))
  if (named.length !== 1) return undefined
  const [person] = named
  const others = [...slidePeople, ...storyPeople].filter((other) => !entityNamesAlign(person, [other]))
  if (others.some((other) => textNamesPerson(source, other))) return undefined
  // ENG-2402 — a short form another of the story's people shares ("Rupa Biswas" beside "Rupa Biswas Roy") names neither.
  const sharedForm = shortFormsOf(person).some((form) => others.some((other) => isAnotherPersonsName(other, [person], form)))
  return sharedForm && !sourceNamesExactly(source, person) ? undefined : person
}

/**
 * ENG-2444 (Andre, 27 Nov) — the one person a page portrait's own source (`source`: page words, page and file addresses)
 * names for this slide, by the gate's own reading ({@link pagePortraitPerson}): two page portraits corroborate each other
 * only when both name the same person.
 */
export function pagePortraitPersonFor(requirement: CarouselSubjectRequirement, source: string): string | undefined {
  const protectedPeople = requirement.identityEntities ?? personLikeNames(requirement.protectedEntities)
  const storyPeople = identityNames(requirement.storyEntities, requirement.entityKinds)
  return pagePortraitPerson(source, protectedPeople, storyPeople, slideWordsOf(requirement), storyThingNames(requirement))
}

/**
 * ENG-2456 (staging 067b6c43, 28 Nov: Vogue India's "Rupa's 'Aaj Shanibar' bombed 44 years ago…" for Rupa Biswas Sen) —
 * a photo's own page names the slide's one person only IN PART: its own words (`pageWords`: its title and text, never its
 * address alone) write one word of their name with a capital (a given name, a family name; never an everyday word, "May"
 * or "Will", nor a word another of the story's people shares), and name no other of the story's people. Nowhere, in its
 * words or its addresses, does a word of the name run on into more of someone's name ("Rupa Biswas Roy", "rupa-ganguly",
 * "Rupa de Souza", "Rupa Jr."), or stand as a father's ("bin Mattar"): a namesake's page never counts. It is no evidence
 * alone; such a photo is placed only when a photo from another site whose own source names the person in full
 * ({@link pagePortraitPersonFor}) is judged the same face (`settlePagePortraits`), and is held. The person, or undefined. PURE.
 */
export function pagePortraitPersonInPart(requirement: CarouselSubjectRequirement, pageWords: string | undefined, addresses = ''): string | undefined {
  const protectedPeople = requirement.identityEntities ?? personLikeNames(requirement.protectedEntities)
  if (protectedPeople.length !== 1 || !pageWords) return undefined
  const [person] = protectedPeople
  const others = identityNames(requirement.storyEntities, requirement.entityKinds).filter((other) => !entityNamesAlign(person, [other]))
  if (others.some((other) => textNamesPerson(pageWords, other) || textNamesPerson(addresses, other))) return undefined
  const othersWords = new Set(others.flatMap(nameTokens))
  const whole = new Set(writtenName(person))
  const own = new Set([...whole].filter((word) => word.length >= 3 && !NAME_PARTICLE_WORDS.has(word) && !HONORIFIC_TOKENS.has(word) && !othersWords.has(word) && !SLUG_EVERYDAY_WORDS.has(word)))
  if (own.size === 0) return undefined
  const known = slideWordsOf(requirement)
  const things = storyThingNames(requirement)
  const endsBefore = new Set([...whole].flatMap((word) => [...wordsAfterNameBreak(pageWords, word)]))
  // The page's words in order, each with whether a mark that ends a name stands before it (a spaced dash too: "Rupa - Jazzapedia").
  const tokens: Array<{ key: string; capital: boolean; broken: boolean; possessive: boolean; at: number; written: string }> = []
  let last = 0
  for (const match of pageWords.matchAll(/[\p{L}\p{N}]+(?:[’'][\p{L}]+)?/gu)) {
    const gap = pageWords.slice(last, match.index)
    last = match.index + match[0].length
    const [word, tail] = match[0].split(/[’']/)
    tokens.push({
      key: normalizeText(word).replace(/[^a-z0-9]/g, ''),
      capital: /^\p{Lu}/u.test(word),
      broken: /[^\s_+\-\u2010\u2013\u2014]/u.test(gap) || (/\s/u.test(gap) && /[-\u2010\u2013\u2014]/u.test(gap)),
      possessive: tail !== undefined && /^s?$/i.test(tail),
      at: match.index,
      written: word,
    })
  }
  let named = false
  for (const [index, token] of tokens.entries()) {
    if (!whole.has(token.key) || !token.capital) continue
    const before = index > 0 && !token.broken ? tokens[index - 1] : undefined
    if (before && PATRONYMIC_PARTICLES.has(before.key)) return undefined
    const next = index + 1 < tokens.length && !tokens[index + 1].broken && !token.possessive ? tokens[index + 1] : undefined
    // The words from the next one on, split as the thing names are (an apostrophe's tail its own word: "Ocean's").
    const rest = next ? normalizeText(pageWords.slice(next.at)).split(/[^a-z0-9]+/).filter(Boolean) : []
    if (next && !whole.has(next.key) && !startsWithThing(rest, things, { written: next.written })) {
      if (NAME_SUFFIXES.has(next.key) || NAME_PARTICLE_WORDS.has(next.key)) return undefined
      if (next.capital && !AFTER_NAME.has(next.key) && !known.has(next.key)) return undefined
    }
    if (own.has(token.key)) named = true
  }
  if (!named) return undefined
  // An address cannot tell a surname from any other word: after a word of the name, only everyday ones, the slide's own
  // words, the rest of the name, or a word the page's own words show after it across a break.
  const words = normalizeText(addresses).split(/[^a-z0-9]+/).filter(Boolean)
  const runsOn = words.some((word, index) => {
    if (!whole.has(word)) return false
    if (index > 0 && PATRONYMIC_PARTICLES.has(words[index - 1])) return true
    const next = words[index + 1]
    return next !== undefined && /^[a-z]/.test(next) && !whole.has(next) && !SLUG_EVERYDAY_WORDS.has(next) && !known.has(next) && !endsBefore.has(next)
      && !startsWithThing(words.slice(index + 1), things)
  })
  return runsOn ? undefined : person
}

/**
 * ENG-2456 review — the gate's own test that nothing read off a frame could be a name ({@link portraitReadings}): what a
 * face read as no one must pass before it is taken up as a page portrait named in part.
 */
export function framePortraitReadsNoOne(requirement: CarouselSubjectRequirement, entities: string[]): boolean {
  const protectedPeople = requirement.identityEntities ?? personLikeNames(requirement.protectedEntities)
  const storyPeople = identityNames(requirement.storyEntities, requirement.entityKinds)
  return portraitReadings(entities, protectedPeople, requirement.entityKinds, [...protectedPeople, ...storyPeople]) === 'no_one'
}

/** ENG-2456 — beside {@link NAMED_PERSON_PAGE_PORTRAIT}: its own page names the person only in part ({@link pagePortraitPersonInPart}). */
export const PAGE_NAMES_PERSON_IN_PART = 'page_names_person_in_part'

/**
 * ENG-2478 (Andre, 30 Nov; production reel 4b2dd356) — the gate's pass for the story's OWN article photo whose page names
 * the slide's person in full, though the matcher's face guess named someone else: nflspinzone's Reuters portrait of Tua
 * Tagovailoa, read as "Marcus Mariota". The page's name wins ({@link articlePageNamesInFull}); the photo is used, not held.
 */
export const ARTICLE_PAGE_NAMES_PERSON = 'article_page_names_person'

/** Everyday words that, capitalised in a title-case headline, still end a name ("Tua Tagovailoa After …"): never a name's own word. */
const TITLE_CASE_NAME_ENDS: ReadonlySet<string> = new Set([...SLUG_EVERYDAY_WORDS].filter((word) => !['will', 'may', 'do', 's', 'new', 'live', 'story', 'song', 'official', 'image', 'portrait', 'exclusive'].includes(word)))

/**
 * ENG-2478 — the one slide person the story's own article page names IN FULL (`pageWords`: its own words, never its
 * addresses): the whole name as the slide writes it, capitalised, two words at least, never only with a "Jr", as a "bin"
 * name's father or as someone's relative, and running on into no more of a name (a capitalised everyday word ends it: "Tua
 * Tagovailoa After Agreeing"). A short form never counts (ENG-2402). The page, and its addresses, may name no one of
 * `rivals` (the slide's other people, the face guesses, the story's other people). Undefined: none, or more than one. PURE.
 */
function articlePageNamesInFull(pageWords: string | undefined, addresses: string, slidePeople: readonly string[], rivals: readonly string[], knownWords: ReadonlySet<string>, things: readonly string[][]): string | undefined {
  if (!pageWords) return undefined
  const named = slidePeople.filter((person) => {
    if (writtenName(person).length < 2 || !sourceNamesExactly(pageWords, person) || onlyAJunior(pageWords, person) || namedAsAFather(pageWords, person)) return false
    // A capitalised everyday word after the name ends it, as a lowercase one does: read on a copy with those lowered (never
    // a word of the name itself: "Said Benrahma").
    const own = new Set(writtenName(person))
    const lowered = pageWords.replace(/[\p{L}’']+/gu, (word) => (TITLE_CASE_NAME_ENDS.has(normalizeText(word)) && !own.has(normalizeText(word)) ? word.toLowerCase() : word))
    const scan = scanNameRunOn(lowered, person, knownWords, things)
    return scan.named && !scan.runsOn
  })
  if (named.length !== 1) return undefined
  const [person] = named
  const others = [...slidePeople, ...rivals].filter((other) => !entityNamesAlign(person, [other]))
  return others.some((other) => textNamesPerson(pageWords, other) || textNamesPerson(addresses, other)) ? undefined : person
}

/** Words that say a picture was taken at some occasion, beside {@link EVENT_NOUNS}. */
const OCCASION = /\b(?:meets?|met|meeting|visit(?:s|ed|ing)?|attend(?:s|ed|ing)?|arriv(?:es|ed|ing)|host(?:s|ed|ing)?|receiv(?:es|ed|ing)|greet(?:s|ed|ing)?|address(?:es|ed|ing)|speak(?:s|ing)?|spoke|perform(?:s|ed|ing)?|during|premiere|gala|forum|session|panel|reception|talks)\b/

/**
 * ENG-2385 — does a portrait's own words say it is from another occasion, or plainly another time: an event the slide
 * does not mention ("… meets … at the Pentagon"), or a year two or more before this one? A story's own cited article
 * speaks of the story, so it is not asked.
 */
export function sourceIsAnotherOccasion(source: string | undefined, slideText: string, thisYear: number, anyTime = false): boolean {
  if (!source) return false
  // ENG-2444 — `anyTime`, a slide that names no event: only a NAMED event the slide does not give ("at the World Government
  // Summit") makes the portrait another occasion's ({@link occasionInSource}); never its year ("…/uploads/2022/08/…") or a
  // plain word ("talks", "interview", "panel").
  if (anyTime) return occasionInSource(source, slideText, thisYear, [], true).anotherOccasion
  const text = normalizeText(source)
  const slide = normalizeText(slideText)
  const event = EVENT_NOUNS.some((noun) => !(noun === 'march' && isCalendarMarch(text)) && new RegExp(`(^|[^a-z])${noun}([^a-z]|$)`).test(text) && !new RegExp(`(^|[^a-z])${noun}([^a-z]|$)`).test(slide))
  const years = (text.match(/\b(?:19|20)\d{2}(?=s?\b)/g) ?? []).map(Number)
  return event || OCCASION.test(text) || years.some((year) => year <= thisYear - 2)
}

/**
 * ENG-2403 — the words that make a slide one about one event, for the another-occasion check ONLY ({@link
 * isOccasionSlide}): a concert, "his Abu Dhabi show", a gig, a tour, a premiere, a gala, an awards night, a World Cup, a
 * visit or a summit. Never "ruling party", "final album", "clinical trial", "product launch" or "match the look":
 * `detectEventLabel` keeps its own words for every other check.
 */
const OCCASION_SLIDE = /\b(?:concerts?|gigs?|(?:the|his|her|their|its|this|that|a|an)\s+(?:(?!to\b|will\b|can\b|could\b|may\b|must\b)[a-z0-9-]+\s+){0,3}?show|performances?|premieres?|galas?|tours?|festivals?|awards?|grammys?|oscars?|emmys?|baftas?|ceremon(?:y|ies)|world\s+cup|olympics?|olympic\s+games|summits?|state\s+visits?|official\s+visits?|(?:a|his|her|their|the)\s+visit|inaugurations?|weddings?|funerals?|grand\s+prix|tournaments?|keynotes?)\b/i

/**
 * ENG-2403 — is this slide (its words) about one event, for {@link sourceNamesAnotherOccasion}'s check? The matcher leaves
 * out a slide whose events are past background (ENG-2385, {@link PAST_EVENT_BACKGROUND}).
 */
export function isOccasionSlide(slideText: string): boolean {
  return OCCASION_SLIDE.test(normalizeText(slideText))
}

/** The capitalised word that ends a named event: "Tribeca Film Festival", "BET Awards", "Met Gala", "Yeezus Tour". */
const NAMED_EVENT_WORDS = new Set(['festival', 'fest', 'awards', 'award', 'grammys', 'grammy', 'oscars', 'emmys', 'baftas', 'gala', 'premiere', 'olympics', 'games', 'cup', 'tour', 'concert', 'ceremony', 'summit', 'week', 'expo', 'prix', 'biennale', 'carnival'])
const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december'

/**
 * ENG-2403 — what a found photo's own source (page words, file and page addresses) says of its occasion, against the
 * deck's words. Two signals, never a lone word ("visit", "launch", "final", "meeting", "ticket", "conference"):
 * - `oldYear`: a year two or more before this one that no slide gives ("2009"; last year's is let be). Camera file numbers
 *   ("IMG_2019_0423", "DSC_1987") and copyright years ("© 2018 Getty Images") are no years.
 * - a NAMED event no slide names: "at the <Named Event>" (also "on" or "during") or "<Named Event> <year>", the name
 *   ending on an event word ("Tribeca Film Festival", "BET Awards", "Met Gala", "Yeezus Tour"). Let be when the page
 *   also gives the deck's place ("Abu Dhabi") or date ("January 2"): that page is about this occasion.
 * `anotherOccasion` is either; `strong` is an old year AND a named event, which outweighs the matcher's "same event".
 */
export function occasionInSource(source: string | undefined, deckText: string, thisYear: number, deckPlaces: readonly string[] = [], namedEventOnly = false): { anotherOccasion: boolean; strong: boolean } {
  const none = { anotherOccasion: false, strong: false }
  if (!source) return none
  const text = source.normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\b(?:IMG|DSC|DSCN|DSCF|DJI|PXL|GOPR|MVI|SAM|VID|IMAG|P)[_-]?\d[\d_-]*/gi, ' ')
    .replace(/(?:©|\(c\)|copyright)\s*(?:(?:19|20)\d{2}\s*[-–]\s*)?(?:19|20)\d{2}/gi, ' ')
    .replace(/_/g, ' ')
  const deck = normalizeText(deckText)
  const deckYears = new Set(deck.match(/\b(?:19|20)\d{2}\b/g) ?? [])
  // ENG-2444 — `namedEventOnly`: a page portrait on a slide naming no event; its years say nothing.
  const oldYear = !namedEventOnly && (text.match(/(?<![\d.,])\b(?:19|20)\d{2}\b(?![\d.,]\d)/g) ?? []).some((year) => !deckYears.has(year) && Number(year) <= thisYear - 2)
  const named = [
    ...[...text.matchAll(/\b(?:at|on|during)\s+(?:the\s+)?((?:(?:19|20)\d{2}\s+)?(?:\p{Lu}[\p{L}'’&.-]*\s+){0,5}\p{Lu}[\p{L}'’&.-]*)/gu)].map((match) => match[1]),
    ...[...text.matchAll(/((?:\p{Lu}[\p{L}'’&.-]*\s+){0,5}\p{Lu}[\p{L}'’&.-]*)\s+(?:19|20)\d{2}\b/gu)].map((match) => match[1]),
  ].map((phrase) => normalizeText(phrase).replace(/\b(?:19|20)\d{2}\b/g, ' ').replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((phrase) => NAMED_EVENT_WORDS.has(phrase.split(' ').pop() ?? ''))
  const lower = ` ${normalizeText(text).replace(/[^a-z0-9]+/g, ' ')} `
  const thisOccasion = deckPlaces.some((place) => { const key = normalizeText(place).replace(/[^a-z0-9]+/g, ' ').trim(); return key.length > 0 && lower.includes(` ${key} `) })
    || (deck.match(new RegExp(`\\b(?:${MONTHS})\\s+\\d{1,2}\\b`, 'g')) ?? []).some((date) => lower.includes(` ${date} `))
  const otherEvent = !thisOccasion && named.some((phrase) => phrase.split(' ').length >= 2 && !deck.includes(phrase))
  return { anotherOccasion: oldYear || otherEvent, strong: oldYear && named.length > 0 }
}

/** ENG-2403 — {@link occasionInSource}'s yes or no. */
export function sourceNamesAnotherOccasion(source: string | undefined, deckText: string, thisYear: number, deckPlaces: readonly string[] = []): boolean {
  return occasionInSource(source, deckText, thisYear, deckPlaces).anotherOccasion
}

/**
 * ENG-2403 — the gate's refusal for a photo of people at another occasion than the slide's event: by the matcher's eye
 * (`otherOccasion`) or by the photo's own source ({@link occasionInSource}). Never overruled by a photo policy or the
 * web default, as an unconfirmed event is.
 */
export const PHOTO_FROM_ANOTHER_OCCASION = 'photo_from_another_occasion'

/**
 * Decide whether one candidate may illustrate one slide.
 *
 * The gate rejects claims that would be FALSE; it does not demand a face on every slide that names
 * someone. Requiring positive identity evidence everywhere would reject a verified photograph of the
 * venue or the event scene and hand the slide to an image model instead — the opposite of the
 * outcome this work exists to produce. So:
 *
 * - An occurrence named in the copy must be the occurrence in the frame (`same_event`). ENG-2385: the one
 *   exception is a plain portrait of the slide's own named person, alone ({@link NAMED_PERSON_PORTRAIT}).
 * - A photo that DEPICTS identifiable people may only run where those people are the ones the copy
 *   names; failing that, where they are at least named somewhere in the verified story.
 * - A photo that depicts no identifiable person makes no identity claim and cannot misidentify
 *   anyone, so the subject gate lets it through and the ordinary match score decides.
 *
 * - ENG-986: a frame that shows a different place than the slide's, or contradicts what the slide
 *   says, is refused on every slide; and a named-person frame may show no more main subjects than
 *   the slide names people — the right face beside an unnamed one is still an unnamed face.
 * - ENG-1893: the one exception, a still from the deck's OWN source video (`sourceVideoStill`) whose
 *   page text names the slide's person, on a named-person slide: a face the matcher could not confirm
 *   (no name read, a name read without confidence, or an unnamed second person beside it) passes as
 *   {@link SOURCE_VIDEO_FRAME_UNCONFIRMED}, and that code holds the piece for a person's check.
 *
 * Fails CLOSED on missing evidence: no analysis means no assignment.
 */
/**
 * ENG-2385 — the gate's pass for a plain portrait of the slide's named person on a slide that also names an
 * occurrence ("recorded during a visit to Canada", "received the award"): the right person, never a photo OF that
 * occurrence. Used only on a slide no other photo was placed on (`assignCarouselImages` fills those last), and never
 * worded as the event anywhere.
 */
export const NAMED_PERSON_PORTRAIT = 'named_person_portrait'

/**
 * ENG-2402 — the photo desk's pass for a photo of a named person whose page and reading agree ONLY by a short form of
 * the slide's name ("Rupa Biswas" for "Rupa Biswas Sen", {@link pageAndReadingName}): it is placed, and the piece is held
 * for a person to check it really is them, as a portrait is (`PERSON_CHECK_CODES`).
 */
export const PERSON_NAMED_BY_SHORT_NAME = 'person_named_by_short_name'

/**
 * ENG-2444 (Andre, 27 Nov; staging adf3d064, Mattar Al Tayer) — the gate's pass for a plain portrait of the person a slide
 * names on a slide that names NO event: one person in the frame, no name read off it, and its own source (page words,
 * page and file addresses) naming exactly that person, by the rules of {@link NAMED_PERSON_PORTRAIT}'s source. Nothing
 * in the photo itself confirms who it is, so it is dealt, recorded and held exactly as that portrait is (`PERSON_CHECK_CODES`),
 * and worded as found by its page.
 */
export const NAMED_PERSON_PAGE_PORTRAIT = 'named_person_page_portrait'

/** ENG-2444 — a placement of either portrait ({@link NAMED_PERSON_PORTRAIT}, {@link NAMED_PERSON_PAGE_PORTRAIT}): dealt last, covering no slide for a search round. */
export function isPortraitPlacement(reasonCodes: readonly string[] | undefined): boolean {
  return reasonCodes?.some((code) => code === NAMED_PERSON_PORTRAIT || code === NAMED_PERSON_PAGE_PORTRAIT) === true
}

/** ENG-2385 — may this slide take a portrait of its named person when no photo of its event is found? */
export function takesPortraitForEvent(requirement: Pick<CarouselSubjectRequirement, 'kind' | 'requiresExactEvent'> | undefined): boolean {
  return requirement?.kind === 'named_person' && requirement.requiresExactEvent
}

/** ENG-2444 — may this slide, naming a person and no event, take a portrait its own page names ({@link NAMED_PERSON_PAGE_PORTRAIT})? */
export function takesPagePortrait(requirement: Pick<CarouselSubjectRequirement, 'kind' | 'requiresExactEvent'> | undefined): boolean {
  return requirement?.kind === 'named_person' && !requirement.requiresExactEvent
}

/** ENG-2444 — is the matcher asked whether a frame is a plain portrait of this slide's person (either kind)? */
export function takesPortrait(requirement: Pick<CarouselSubjectRequirement, 'kind' | 'requiresExactEvent'> | undefined): boolean {
  return takesPortraitForEvent(requirement) || takesPagePortrait(requirement)
}

/** ENG-1907 — the gate's pass for a still cut at the named person's own quote. */
export const QUOTED_SPEAKER_AT_THIS_MOMENT = 'quoted_speaker_at_this_moment'

export function evaluateCarouselSubjectGate(input: {
  requirement: CarouselSubjectRequirement
  candidateId: string
  /**
   * ENG-1907 — the candidate is a still cut at this person's own exact quote in the operator's video:
   * evidence of who is on screen, used only when the frame shows one person and names no one else.
   */
  quotedSpeaker?: string
  /** Undefined when the matcher produced no analysis for this candidate. */
  analysis?: {
    entities: string[]
    /** ENG-2471 — of `entities`, the names read only off an object in the frame (an album cover, a poster, a sign, a shirt). */
    objectText?: string[]
    subjects: string[]
    /** Reported by the vision matcher: does the frame show a recognizable individual at all? */
    depictsIdentifiablePeople: boolean
    /** ENG-986 — the frame's main human subjects; undefined skips the unnamed-person count. */
    prominentPeople?: number
  }
  score: {
    entityMatch: number
    sameEvent: boolean
    /** ENG-986 — the frame recognisably shows another city, country or landmark. */
    placeMismatch?: boolean
    /** ENG-986 — the frame shows what the slide says is not so. */
    contradictsSlide?: boolean
    /**
     * ENG-2385 — the matcher is sure it is a plain portrait of a person the slide names, not of the slide's event.
     * ENG-2444 — on a slide naming no event: a plain portrait of one person, alone, not someone it knows as anyone else.
     */
    namedPortrait?: boolean
    /** ENG-2403 — the matcher sees a different, identifiable occasion than the slide's event (another show, another year). */
    otherOccasion?: boolean
  }
  /**
   * ENG-1893 — the candidate is a still from THIS deck's own source video (`isSourceVideoStillCandidate`),
   * with the words its video page carries (title, channel, quoted speakers). Absent for every other photo.
   */
  sourceVideoStill?: { pageText?: string }
  /**
   * ENG-2385 — what the candidate's own source says (page words, addresses), and that it is of another occasion (ENG-2444: on
   * a slide naming no event, an occasion only, never a year). Absent: no portrait.
   */
  portraitSource?: { text: string; anotherOccasion: boolean }
  /**
   * ENG-2403 — a carousel slide about one event ({@link isOccasionSlide}): a photo of people at another occasion is
   * refused here. Absent: not checked.
   */
  occasionSlide?: boolean
  /**
   * ENG-2403 — what the candidate's own source says of its occasion ({@link occasionInSource}). Absent (the story's own
   * cited photos, the operator's, the deck's own video stills, the brand's product photo): not asked.
   */
  occasionSource?: { anotherOccasion: boolean; strong: boolean }
  /**
   * ENG-2478 — the candidate is the story's OWN article photo (its scraped picture, `primarySourcePhotoRow`), with its page's
   * own words and its page and file addresses. Absent for every other photo, a cited source's other photos included.
   */
  articlePage?: { words?: string; addresses: string }
}): CarouselSubjectGateResult {
  const { requirement, candidateId } = input
  const reasonCodes: string[] = []
  const settle = (passed: boolean, code: string): CarouselSubjectGateResult => ({
    slidePosition: requirement.position,
    candidateId,
    kind: requirement.kind,
    passed,
    reasonCodes: [...reasonCodes, code],
  })

  const isGeneric = requirement.kind === 'generic' && !requirement.requiresExactEvent

  if (!input.analysis) {
    // No evidence at all. A slide that names nobody asserts nothing about identity, so ordinary
    // imagery may still run; anything that DOES name someone fails closed.
    return isGeneric
      ? settle(true, 'generic_imagery_permitted')
      : settle(false, 'identity_evidence_unavailable')
  }

  // ENG-986 — before any relaxable code: a photo policy may overrule an unconfirmed event, never a
  // wrong city or a picture that says the opposite of the slide.
  if (input.score.placeMismatch) return settle(false, PHOTO_SHOWS_WRONG_PLACE)
  if (input.score.contradictsSlide) return settle(false, PHOTO_CONTRADICTS_SLIDE)

  // A sign or chyron naming a place is not proof of who is in the frame. Identity only compares
  // person-like names. An explicit "no people" flag is overridden when the model still named one.
  // ENG-889 — names read off the photo go through the deck's classification like the slide's own:
  // "Al Yalayis" on a station sign is a place when the classifier said so, not a face to verify.
  const detectedPeople = identityNames(input.analysis.entities, requirement.entityKinds)
  // The slide's might-be-people: a firm's name ("Grant Thornton") on a sign is not the named face.
  const protectedPeople = requirement.identityEntities ?? personLikeNames(requirement.protectedEntities)

  // ENG-2403 — on any slide about one event, a photo of people at another, identifiable occasion is no photo of it,
  // whatever the photo policy: Kanye West at the 2009 Tribeca Film Festival on the slide about his Abu Dhabi concert
  // (staging 58501de1). By the matcher's eye or the photo's own source, when the matcher did not see this event; by an
  // old year and a named event in its source, even when it did. A frame of no one, or one nothing ties to another
  // occasion, is judged as before.
  if (input.occasionSlide) {
    const showsPeople = input.analysis.depictsIdentifiablePeople || (input.analysis.prominentPeople ?? 0) > 0 || detectedPeople.length > 0
    const source = input.occasionSource
    if (showsPeople && (source?.strong === true || (!input.score.sameEvent && (input.score.otherOccasion === true || source?.anotherOccasion === true)))) {
      return settle(false, PHOTO_FROM_ANOTHER_OCCASION)
    }
  }

  if (requirement.requiresExactEvent) {
    if (!input.score.sameEvent) {
      // ENG-2385 — the event's photo was not found, but this frame is the named person and only them: every name read
      // off it is one the slide gives, it holds one person, and the matcher saw no occurrence in it. Anything less
      // (an uncounted frame, a second person, an unread or unsure face) is still no photo.
      const portrait = takesPortraitForEvent(requirement)
        && input.score.namedPortrait === true
        && input.analysis.prominentPeople === 1
        && input.portraitSource?.anotherOccasion === false
        && protectedPeople.some((person) => readsAsThatPersonOnly(input.analysis!.entities, [person], requirement.entityKinds, [...protectedPeople, ...identityNames(requirement.storyEntities, requirement.entityKinds)])
          && sourceNamesThisPerson(input.portraitSource?.text, person, slideWordsOf(requirement), storyThingNames(requirement)) && !namedAsAFather(input.portraitSource?.text, person))
      return portrait ? settle(true, NAMED_PERSON_PORTRAIT) : settle(false, 'exact_event_not_confirmed')
    }
    reasonCodes.push('exact_event_confirmed')
  }

  const storyPeople = identityNames(requirement.storyEntities, requirement.entityKinds)
  const frameShowsPeople = input.analysis.depictsIdentifiablePeople || detectedPeople.length > 0
  // ENG-2478 (Andre, 30 Nov; production reel 4b2dd356) — the story's own article photo, of one person, whose page names one
  // of the slide's people in full: the page's name wins over the matcher's face guess (`guesses`; lettering on objects
  // never counts as a reading, ENG-2471), or its reading of no one. Still no such photo: a guess of another of the story's
  // people, a page that also names a guess, the slide's other people or another of the story's people (unless the deck's
  // classifier placed that name as no person: "Atlanta Falcons"), or a second person in the frame.
  const analysis = input.analysis
  const articlePageWins = (guesses: string[]) => requirement.kind === 'named_person'
    && protectedPeople.length > 0
    && input.articlePage !== undefined
    && analysis.prominentPeople === 1
    && !guesses.some((name) => [...protectedPeople, ...storyPeople].some((person) => entityNamesAlign(person, [name])))
    && articlePageNamesInFull(input.articlePage.words, input.articlePage.addresses, protectedPeople,
      // A one-word guess ("NFL", "Truist") is no full name a page could give: only a face guess of two words or more.
      [...guesses.filter((name) => nameTokens(name).length >= 2), ...storyPeople.filter((person) => !['place', 'organization', 'other'].includes(classifiedKind(person, requirement.entityKinds) ?? ''))],
      slideWordsOf(requirement), storyThingNames(requirement)) !== undefined
  // ENG-1893 — the deck's own video names this slide's person: an unconfirmed face is let through, held.
  const ownVideoNamesPerson = requirement.kind === 'named_person'
    && input.sourceVideoStill !== undefined
    && protectedPeople.some((person) => textNamesPerson(input.sourceVideoStill?.pageText, person))
  // ENG-1893 — an event or organisation slide in a deck cut from the video: the video's own speaker may show.
  const ownVideoOnStorySlide = requirement.kind !== 'named_person'
    && !isGeneric
    && input.sourceVideoStill !== undefined
    && storyPeople.some((person) => textNamesPerson(input.sourceVideoStill?.pageText, person))

  // Runs for EVERY slide, generic included. A slide about the company rather than the person still
  // must not be illustrated with a stranger's face: "generic copy" is not permission to show an
  // unrelated human. Strictness scales with what the copy claims — see below.
  if (frameShowsPeople) {
    // ENG-1907 (prod 05a16d57, 5 Nov: every still of Dennis Tan, each cut at his own quote, failed as
    // "identity_evidence_unavailable" because no name was read off the frame) — a still cut at the named
    // person's own exact quote, showing exactly ONE person, and no other name read off it, is them.
    const speaker = input.quotedSpeaker
    if (speaker
      && input.analysis.prominentPeople === 1
      && protectedPeople.some((entity) => entityNamesAlign(entity, [speaker]))
      && detectedPeople.every((name) => entityNamesAlign(speaker, [name]))) {
      return settle(true, QUOTED_SPEAKER_AT_THIS_MOMENT)
    }
    const alignedPeople = protectedPeople.filter((entity) =>
      readsAsPerson(requirement, entity, detectedPeople),
    )
    if (alignedPeople.length > 0) {
      if (input.score.entityMatch < MIN_PERSON_IDENTITY_ENTITY_MATCH) {
        return ownVideoNamesPerson
          ? settle(true, SOURCE_VIDEO_FRAME_UNCONFIRMED)
          : settle(false, 'identity_confidence_below_threshold')
      }
      // ENG-986 — the named face is there, but so is someone the slide does not name. A face the
      // matcher recognised as another of the story's people is no stranger: it is allowed for.
      const storyCompanions = detectedPeople.filter((name) =>
        !protectedPeople.some((entity) => readsAsPerson(requirement, entity, [name]))
        && storyPeople.some((entity) => entityNamesAlign(entity, [name])))
      if (requirement.kind === 'named_person'
        && (input.analysis.prominentPeople ?? 0) > protectedPeople.length + storyCompanions.length) {
        return ownVideoNamesPerson ? settle(true, SOURCE_VIDEO_FRAME_UNCONFIRMED) : settle(false, UNNAMED_PERSON_IN_FRAME)
      }
      return settle(true, 'named_entity_confirmed')
    }
    // "Could not read a name" is judged BEFORE "is the wrong person". They are different findings:
    // an unreadable face is missing evidence, not a proven substitution, and reporting it as the
    // latter would put a claim in the audit record that nothing established.
    if (detectedPeople.length === 0) {
      // ENG-2478 — the story's own article photo its page names in full: nothing read off the frame says otherwise. Not held.
      if (articlePageWins([])) return settle(true, ARTICLE_PAGE_NAMES_PERSON)
      // ENG-2444 — on a slide naming a person and no event: a plain portrait of one person, nothing read off it that could
      // be a name, the matcher sure it is a plain portrait, and its own source naming exactly one of the story's people,
      // one the slide names, never of another occasion. Placed last and held for a person's check.
      const pagePortrait = !isGeneric
        && takesPagePortrait(requirement)
        && input.score.namedPortrait === true
        && input.analysis.prominentPeople === 1
        && input.portraitSource?.anotherOccasion === false
        && portraitReadings(input.analysis.entities, protectedPeople, requirement.entityKinds, [...protectedPeople, ...storyPeople]) === 'no_one'
        && pagePortraitPerson(input.portraitSource.text, protectedPeople, storyPeople, slideWordsOf(requirement), storyThingNames(requirement)) !== undefined
      // On copy that names someone this is insufficient evidence and fails closed. On generic copy
      // there is no identity claim to contradict, and rejecting every unnamed face would discard
      // most real editorial photography for no gain in truthfulness.
      return isGeneric
        ? settle(true, 'unnamed_person_permitted_on_generic_slide')
        : ownVideoNamesPerson
          ? settle(true, SOURCE_VIDEO_FRAME_UNCONFIRMED)
          : ownVideoOnStorySlide
            ? settle(true, SOURCE_VIDEO_FRAME_ON_STORY_SLIDE)
            : pagePortrait
              ? settle(true, NAMED_PERSON_PAGE_PORTRAIT)
              : settle(false, 'identity_evidence_unavailable')
    }
    if (protectedPeople.length > 0 && requirement.kind === 'named_person') {
      // ENG-2471 — every name read off the frame is lettering on an object in it: no one else is shown, but no name of
      // the person either. Still refused, under its own code.
      const onObjects = new Set(input.analysis.objectText ?? [])
      // ENG-2478 — on the story's own article photo the page decides, the lettered names held to it as face guesses are
      // (a caption board's "MARCUS MARIOTA" the page or the story also names refuses).
      if (detectedPeople.every((name) => onObjects.has(name))) return articlePageWins(detectedPeople) ? settle(true, ARTICLE_PAGE_NAMES_PERSON) : settle(false, NAME_ONLY_ON_OBJECT_IN_FRAME)
      // ENG-2478 — the page's name wins over a face guess of someone the story does not name ({@link articlePageWins}).
      if (articlePageWins(detectedPeople.filter((name) => !onObjects.has(name)))) return settle(true, ARTICLE_PAGE_NAMES_PERSON)
      // The copy names a person and the frame shows a name that is not theirs. The substitution
      // this gate exists to stop, and worth its own code — it is not merely "unrelated".
      return settle(false, 'depicts_different_person_than_named')
    }
    const storyAligned = storyPeople.some((entity) =>
      entityNamesAlign(entity, detectedPeople),
    )
    if (!storyAligned) return settle(false, 'depicts_unverified_person')
    if (input.score.entityMatch < MIN_ORG_PLACE_ENTITY_MATCH) {
      return ownVideoOnStorySlide
        ? settle(true, SOURCE_VIDEO_FRAME_ON_STORY_SLIDE)
        : settle(false, 'identity_confidence_below_threshold')
    }
    return settle(true, 'depicts_story_participant')
  }

  return settle(true, isGeneric ? 'generic_imagery_permitted' : 'no_identity_claim_in_frame')
}

/**
 * ENG-2231 — the capitalised phrases of an editor's picture note (Fix slides "Find a new picture", the chat's
 * photo ask), sent to the deck's one entity classification beside the slides' own phrases. The people among them
 * ({@link requestedLikenessNames}) become the slide's named people ({@link withPictureNotePeople}, ENG-2245).
 */
export function pictureNotePhrases(note: string | undefined): string[] {
  return note ? Array.from(new Set(subjectPhrases(note).map((cut) => cut.phrase))) : []
}

/**
 * "no people", "without any person", "nobody in it": the note asks for a picture with no one in it. "Nobody else",
 * "no one else" and "no other people" ask for the named person ALONE, so they never cancel the likeness.
 */
const NO_PEOPLE_NOTE = /\b(?:no|without(?:\s+any)?)\s+(?:people|person|persons|humans?|figures?|faces?)\b(?!\s+(?:else|other|around|behind|beside)\b)|\bnobody\b(?!\s+else\b)|\bno\s+one\b(?!\s+else\b)/i

/**
 * ENG-2231 (Andre, 22 Nov) — the real people an editor's picture note asks the picture to SHOW: names the deck's
 * classifier called `person` (never the heuristic: a likeness of a place or a firm is the costly mistake), that
 * are the picture's subject. "Musk's Texas factory, no people" names Musk but asks for the factory: no likeness.
 * Research corroboration is not asked: the editor named them, and the picture is held for a person to check.
 */
export function requestedLikenessNames(note: string | undefined, kinds: CarouselEntityKinds | undefined): string[] {
  if (!note || !kinds || NO_PEOPLE_NOTE.test(note)) return []
  const normalizedNote = normalizeText(note)
  return foldPersonAliases(pictureNotePhrases(note).filter((phrase) => {
    if (classifiedKind(phrase, kinds) !== 'person') return false
    // A possessive ("Musk's factory", "Huang’s keynote stage") is the name of whose thing it is, not the subject.
    const name = normalizeText(phrase)
    return !normalizedNote.includes(`${name}'s `) && !normalizedNote.includes(`${name}’s `)
  }))
}

/**
 * ENG-2231 review — the capitalised phrases of a picture note the deck's classifier did not place: not called a
 * person (that is a likeness), nor a place, an organisation or another thing. Unclassified (cut by the phrase cap,
 * or the classifier unavailable) or `unsure`. Such a name may be a real person, so the slide keeps the figure ban
 * and goes to review rather than painting the note as written.
 */
export function unconfirmedNoteNames(note: string | undefined, kinds: CarouselEntityKinds | undefined): string[] {
  if (!note) return []
  return pictureNotePhrases(note).filter((phrase) => {
    const kind = classifiedKind(phrase, kinds)
    return kind === undefined || kind === 'unsure'
  })
}

/**
 * ENG-2231 — the slide's own confirmed people a likeness may show when no note was given: only those the deck's
 * classifier called `person` (the requirement's `personEntities` fall back to a heuristic without it).
 */
export function wordsLikenessNames(requirement: Pick<CarouselSubjectRequirement, 'personEntities' | 'entityKinds' | 'wordsPersonNames'> | undefined): string[] {
  if (!requirement?.entityKinds) return []
  const confirmed = (requirement.personEntities ?? []).filter((name) => classifiedKind(name, requirement.entityKinds) === 'person')
  // A slide's own words naming someone the research never mentions still name a person (ENG-2231, chat-written decks).
  const fromWords = (requirement.wordsPersonNames ?? []).filter((name) => !confirmed.some((kept) => carouselEntityKey(kept) === carouselEntityKey(name)))
  return foldPersonAliases([...confirmed, ...fromWords])
}

/**
 * ENG-2245 — real photo first for an editor's picture note, as ENG-2231 does for a slide's own words. A note asking
 * the picture to SHOW a confirmed real person ("a real photo of Mattar Al Tayer…") makes that person the slide's
 * named person, so the photo desk looks for a photo of them and the face check confirms it.
 *
 * Before, the note changed no requirement: a slide whose words name no one stayed `generic`, where a photo of an
 * unnamed person is refused (`depicts_unverified_person`). A real photo of the very person asked for was thrown
 * away, and the slide fell back to an AI likeness held for approval (production `63600abd`, 23 Nov: 12 photos found,
 * 0 compared). Only when no photo of them passes does the slide still get the likeness. PURE.
 */
export function withPictureNotePeople(
  requirements: readonly CarouselSubjectRequirement[],
  notes: ReadonlyMap<number, string>,
  kinds: CarouselEntityKinds | undefined,
): CarouselSubjectRequirement[] {
  return requirements.map((requirement) => {
    const names = requestedLikenessNames(notes.get(requirement.position), kinds)
    return names.length === 0 ? requirement : asNamedPersonRequirement(requirement, names, PICTURE_NOTE_NAMES_PERSON_CODE)
  })
}

/**
 * ENG-2245 / ENG-2444 — the one way a slide becomes a named-person slide for people its words were not read as:
 * the photo desk searches for them, the face check confirms them, and a photo of them is never "unrelated to the
 * story". `only` (a picture brief, ENG-2444): these are the slide's ONLY people. The others its words gave leave
 * every list (a photo of them is now a different person), and its exact-event need is the brief's. PURE.
 */
export function asNamedPersonRequirement(
  requirement: CarouselSubjectRequirement,
  names: readonly string[],
  code: string,
  only?: { requiresExactEvent: boolean },
): CarouselSubjectRequirement {
  const sameName = (a: string, b: string) => carouselEntityKey(a) === carouselEntityKey(b)
  const ownPeople = [...(requirement.personEntities ?? []), ...(requirement.identityEntities ?? []), ...(requirement.wordsPersonNames ?? [])]
  const dropped = only ? ownPeople.filter((name) => !names.some((kept) => sameName(kept, name))) : []
  const kept = (list: readonly string[] | undefined): string[] => (list ?? []).filter((name) => !dropped.some((gone) => sameName(gone, name)))
  const withNames = (list: readonly string[] | undefined, keepDropped = false): string[] => {
    const out = keepDropped ? [...(list ?? [])] : kept(list)
    for (const name of names) {
      if (!out.some((existing) => sameName(existing, name))) out.push(name)
    }
    return out
  }
  const { wordsPersonNames: ownWords, matchNames: ownMatchNames, ...withoutNameLists } = requirement
  const wordsPersonNames = kept(ownWords)
  const matchNames = Object.fromEntries(Object.entries(ownMatchNames ?? {}).filter(([name]) => !dropped.some((gone) => sameName(gone, name))))
  const replaced = only
    ? {
        ...(wordsPersonNames.length > 0 ? { wordsPersonNames } : {}),
        ...(Object.keys(matchNames).length > 0 ? { matchNames } : {}),
        requiresExactEvent: only.requiresExactEvent,
        // A brief that lets the photo come from any occasion asks for no photo of this one (as past background does).
        eventLabel: only.requiresExactEvent ? requirement.eventLabel : undefined,
      }
    : {}
  const eventCodes = new Set(['generic_imagery_permitted', ...(only ? ['requires_named_entity_photo', 'requires_exact_event_photo'] : [])])
  return {
    ...(only ? withoutNameLists : requirement),
    ...replaced,
    kind: 'named_person',
    protectedEntities: withNames(requirement.protectedEntities),
    personEntities: withNames(requirement.personEntities),
    identityEntities: withNames(requirement.identityEntities),
    // Named for this story (by its editor, or by a brief from the story's own names): never "unrelated to the story".
    // A dropped person stays one of the story's people: a photo of them here is a different-person substitution.
    storyEntities: withNames(requirement.storyEntities, true),
    reasonCodes: Array.from(new Set([
      ...requirement.reasonCodes.filter((reason) => !eventCodes.has(reason)),
      'requires_named_person_photo',
      ...(only?.requiresExactEvent ? ['requires_exact_event_photo'] : []),
      code,
    ])),
  }
}

/** ENG-2245 — the slide's named person came from the editor's picture note, not its words. */
export const PICTURE_NOTE_NAMES_PERSON_CODE = 'picture_note_names_person'
