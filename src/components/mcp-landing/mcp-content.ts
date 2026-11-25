// Copy for /mcp (ENG-2143), the A47 MCP page for marketing teams and agencies. Every claim is checked
// against the live tools (src/lib/mcp/tool-access.ts):
// - make_ad, plan_ad, resize_ad (9:16, 1:1, 16:9, 4:5), check_ad, start_video, start_image and start_speech are
//   open to every account. make_ad still needs a product page with a product image. plan_ad takes a product name, not a URL.
// - add_brand and set_up_brand_voice open to customers with BRANDS_OPEN_TO_CUSTOMERS (Andre, 17 Nov: the
//   brands launch and this page go live together).
// - Automations are staff-only, so the autopilot step carries "Coming soon" (Andre, 17 Nov).
// The demo brands (Lumastride and the rest) are invented for the launch film (ENG-2125). No quotes,
// logos or numbers until real ones exist.

/** Sign up, then land on Settings → API & MCP (safeNextPath allows exactly this). */
export const SIGN_UP_HREF = `/auth/sign-up?next=${encodeURIComponent('/dashboard/settings?tab=api')}`

export const META = {
  title: 'A47 for Claude and ChatGPT: your whole studio, inside your AI | A47 Media',
  description:
    'Connect A47 to Claude or ChatGPT and make on-brand videos, images, voiceovers and ads in every size for every client, just by asking. Free to start.',
}

export const HERO = {
  eyebrow: 'New · A47 for Claude and ChatGPT',
  sub: 'Connect A47 to the AI your team already uses. Then ask for videos, images, voiceovers and ads in every size, on brand for every client, in one chat.',
}

export type StepId = 'brand' | 'ads' | 'media' | 'autopilot'

export const STEPS: { id: StepId; num: string; label: string; title: string; body: string; soon?: boolean }[] = [
  {
    id: 'brand',
    num: '01',
    label: 'Your brands',
    title: 'Set up any brand from its website.',
    body: 'Paste a link. A47 picks up the logo and colours, and you approve the voice. Every client gets a brand of its own, so nothing gets mixed up.',
  },
  {
    id: 'ads',
    num: '02',
    label: 'Ads',
    title: 'Ads in every size, from a product page or a brief.',
    body: 'Give it a product page, or describe the product. A47 writes and designs the ad, then resizes it for Feed, Stories, Reels and YouTube.',
  },
  {
    id: 'media',
    num: '03',
    label: 'Video, images, voice',
    title: 'A launch video, a poster and a voiceover. One sentence.',
    body: 'Ask the way you would brief a designer. A47 makes each piece and drops it straight into the chat.',
  },
  {
    id: 'autopilot',
    num: '04',
    label: 'Autopilot',
    title: 'Tell it once. It keeps making.',
    body: '“Every Monday, make three new ads.” A47 runs the brief on schedule and has fresh work waiting for you.',
    soon: true,
  },
]

export const BRANDS: { name: string; prompt: string; clip: string }[] = [
  { name: 'Lumastride', prompt: 'A neon running shoe, lit by city rain.', clip: 'h1b' },
  { name: 'Duskroast', prompt: 'A slow-motion coffee pour.', clip: 'h4' },
  { name: 'Glasshour', prompt: 'One drop of serum, in macro.', clip: 'h5' },
  { name: 'Farline', prompt: 'Fly over a fjord at blue hour.', clip: 'h6' },
  { name: 'Fizzwave', prompt: 'A soda can bursting open.', clip: 'h7' },
]

export const AGENCY_POINTS: { title: string; body: string }[] = [
  {
    title: 'One brand per client',
    body: 'Each client keeps its own logo, colours and voice. Ask for the brand by name and A47 stays on it.',
  },
  {
    title: 'No new app to learn',
    body: 'Your team asks in plain English, in the Claude or ChatGPT chat they already have open all day.',
  },
  {
    title: 'Checked before it ships',
    body: 'A47 reviews each video ad for its hook, offer, call to action and brand, and tells you what to fix.',
  },
]

export const PROMPTS = [
  'Make a launch film for Lumastride.',
  'Set up my brand from lumastride.com',
  'Make an ad from lumastride.com/volt',
  'Plan a 15-second talking-head ad for Lumastride.',
  'Now resize it for Stories and YouTube.',
  'A voiceover for the launch, upbeat.',
  'Three product shots on black.',
  'Every Monday, make 3 new ads.',
]

export const FAQ: { q: string; a: string }[] = [
  {
    q: 'What is MCP?',
    a: 'MCP (Model Context Protocol) is the open standard AI apps use to plug in other tools. It is how Claude and ChatGPT can use A47. You add it once and never think about it again.',
  },
  {
    q: 'Do I need to be technical?',
    a: 'No. You paste one link into Claude or ChatGPT, sign in to A47 and press Allow. After that you just type what you want.',
  },
  {
    q: 'Which AI apps does it work with?',
    a: 'Claude (on the web and the desktop app) and ChatGPT. Developers can also use it from Cursor and Codex.',
  },
  {
    q: 'Can I use it for my clients?',
    a: 'Yes, that is what it is built for. Set up a brand for each client, then name the brand when you ask, and its logo, colours and voice come with it.',
  },
  {
    q: 'What does it cost?',
    a: 'Creating an account is free. Each video, image, voiceover or ad uses your A47 usage, and you can ask A47 how much you have left at any time.',
  },
  {
    q: 'When is autopilot coming?',
    a: 'Soon. Scheduled briefs, like three new ads every Monday, are in testing with our own team first.',
  },
]
