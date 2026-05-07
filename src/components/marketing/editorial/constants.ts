// Single-source URLs and routes for the editorial marketing site.
// Imported across pages and components so any change ripples to one place.

export const CAL_BOOKING_URL = 'https://cal.com/alirizvi-a47/30min'
export const CAL_BOOKING_LINK = 'alirizvi-a47/30min'
export const A47_NEWS_URL = 'https://a47news.ai'
export const ALI_EMAIL = 'ali@a47.ae'
export const A47_LINKEDIN_URL = 'https://www.linkedin.com/company/a47-news-network/'

export const AGENTS = [
  {
    slug: 'pulse',
    name: 'Pulse',
    blurb: 'Monitors 400+ sources continuously. Surfaces what matters to your masthead.',
  },
  {
    slug: 'verify',
    name: 'Verify',
    blurb:
      'Multi-source verification baked in at the platform layer. Defends against AI hallucination before generation, not after.',
  },
  {
    slug: 'canvas',
    name: 'Canvas',
    blurb: 'Researches, frames, and writes the story in your editorial voice.',
  },
  {
    slug: 'editorial',
    name: 'Editorial',
    blurb:
      "Your masthead's editorial DNA — voice, stance, audience, regional context. Cloned.",
  },
  {
    slug: 'studio',
    name: 'Studio',
    blurb:
      'One source. Every format. Article, video, podcast, carousel, newsletter, alert.',
  },
  {
    slug: 'press',
    name: 'Press',
    blurb: 'Publishes everywhere correctly formatted, on schedule.',
  },
] as const

export const SOLUTIONS = [
  {
    slug: 'news-publishing',
    name: 'News & Publishing',
    blurb:
      'Newsrooms shrinking faster than their audiences. We replace the wire-service-plus-freelancer-plus-internal-team stack with a single agent-driven service.',
  },
  {
    slug: 'ott-streaming',
    name: 'OTT & Streaming',
    blurb:
      'Platforms producing more original content than they can promote. One episode becomes thirty marketing assets per release.',
  },
  {
    slug: 'financial-trade',
    name: 'Financial & Trade Media',
    blurb:
      'Newsletter operators and B2B publications competing on speed and depth. Production cycles compressed from days to minutes without losing rigor.',
  },
] as const

export const NAMED_PARTNERS = [
  { name: 'Myco', slug: 'myco' },
  { name: 'Daman Markets', slug: 'daman-markets' },
  { name: 'MENA Fintech', slug: 'mena-fintech' },
  { name: 'Timebeam', slug: 'timebeam' },
] as const
