// Copy for /about-us (ENG-1300). Source: Andre's About brief (12 Oct, ~/A47/04_Design/
// About-Page_Content-Brief_v1_2026-10-12.md) as reshaped by Fish on the Claude Design canvas
// (Page A, 15 Oct). Lines marked "Fish" are new on the canvas and still need Andre's OK; every
// other string is the brief's, word for word. No em dashes anywhere (SOP).

export const OPENING_SENTENCE =
  'A47 Media is an AI content company that runs on its own newsroom engine and offers it two ways: a done-for-you content team for B2B companies whose marketing is one person, and a self-serve studio for making AI video, images and voice.'

export const META = {
  title: 'About A47 Media | AI Content Team for B2B Companies',
  description:
    'A47 Media is an AI content company: a done-for-you content team for B2B companies and a self-serve AI studio. Founded 2025 in Dubai. Studio free to start.',
}

export const MAIN_CTA = { label: 'Get your first week, done for you', href: '/contact' }
export const STUDIO_CTA = { label: 'Start free', href: '/auth/sign-up' }

// Fish (16 Oct, Figma): the hero's two buttons. The first scrolls to "What A47 Media does"; the second
// signs up and lands in Video Studio.
export const VIDEO_STUDIO_ROUTE = '/dashboard/ai-videos'
export const HERO_CTAS = {
  primary: { label: 'Explore our services', href: '#what-we-do' },
  secondary: { label: 'Create Video', href: `/auth/sign-up?next=${VIDEO_STUDIO_ROUTE}` },
}

// Fish (16 Oct, Figma): card titles say who each way in is for; the product names stay on the panels.
export const CARD_TITLES = { mc: 'For Business', studio: 'For Personal' }

// Fish (15 Oct): logo strip right after the hero.
export const LOGOS_LINE = 'Trusted by publishers and brands to scale their content production'
export const CLIENT_LOGOS = [
  { src: '/marketing/logos/mena-fintech.png', alt: 'MENA Fintech Association', width: 899, height: 304 },
  { src: '/marketing/logos/daman.png', alt: 'Daman Markets', width: 827, height: 235 },
  { src: '/marketing/logos/myco.png', alt: 'Myco', width: 558, height: 229 },
  { src: '/marketing/logos/timebeam.svg', alt: 'Timebeam', width: 330, height: 50, short: true },
]

export type Service = { title: string; short: string; delivered: string; outcome: string }

// Section 2, "What A47 Media does": the brief's four Mission Control services, word for word.
export const MISSION_CONTROL_SERVICES: Service[] = [
  {
    title: 'Mission Control: done-for-you content team',
    short: 'Done-for-you content team',
    delivered:
      "Mission Control is A47 Media's content team: an A47 editor and AI plan, write and design a B2B company's daily LinkedIn posts and Instagram carousels.",
    outcome: "The company's marketer approves finished posts instead of making them.",
  },
  {
    title: 'Daily story selection',
    short: 'Daily story selection',
    delivered:
      "Every morning, Mission Control reads the news and social trends in a client's industry and picks the stories its audience is likely to care about that day.",
    outcome: 'The client posts on what its industry is talking about, without having to research topics.',
  },
  {
    title: 'Source checking',
    short: 'Source checking',
    delivered:
      'Before proposing a story, Mission Control checks that a published article backs it, from a news source the client follows or a known publisher.',
    outcome: 'The marketer can approve a post without checking the facts again.',
  },
  {
    title: 'Brand voice onboarding and house rules',
    short: 'Brand voice onboarding and house rules',
    delivered: "One onboarding interview teaches Mission Control each client's voice, audience and off-limits topics.",
    outcome: 'When the client rejects a post and says why, the reason becomes a house rule for every post after it.',
  },
]

// Fish (15 Oct): the brief's two Studio services split into three, one per medium. Revised copy,
// Andre to OK.
export const STUDIO_SERVICES: Service[] = [
  {
    title: 'A47 Studio: Video Creation',
    short: 'Video Creation',
    delivered:
      'A47 Studio turns one written sentence or a still image into video, with models including Seedance 2.5 and Kling 3.0 and twelve preset camera moves to direct the shot.',
    outcome: 'Creators and brands use it to make product launch and UGC-style videos without a film crew.',
  },
  {
    title: 'A47 Studio: Image Creation',
    short: 'Image Creation',
    delivered:
      'A47 Studio generates up to four images from one prompt, with models including Nano Banana Pro, Seedream 5.0 Pro and GPT Image 2.5.',
    outcome: 'Users can place their own product photo into new scenes and retouch one part of an image without regenerating the rest.',
  },
  {
    title: 'A47 Studio: Audio Creation',
    short: 'Audio Creation',
    delivered: 'A47 Studio creates voiceovers in sixteen voices, plus scene sound to play under a clip.',
    outcome: 'Creators add narration and atmosphere to their videos without hiring a voice actor or a sound studio.',
  },
]

export type Shot = { src: string; alt: string; tag: string; screen?: boolean }

// Card pictures: the cover, then one picture per step (Fish's card-states prototype, 15 Oct).
export const MISSION_CONTROL_SHOTS: Shot[] = [
  { src: '/about/shopkeeper.webp', alt: 'A shopkeeper unlocks his shutter at dawn', tag: 'Made on Nano Banana Pro' },
  { src: '/about/mc-draft.webp', alt: 'Mission Control: one story drafted as an Instagram carousel and a LinkedIn post', tag: 'Sample client: Dhow Invoicing', screen: true },
  { src: '/about/mc-morning-brief.webp', alt: "Mission Control's morning brief: the day's picks, each checked against its source", tag: 'Sample client: Dhow Invoicing', screen: true },
  { src: '/about/mc-linkedin-post.webp', alt: 'A LinkedIn post with its source attached, ready to approve', tag: 'Sample client: Dhow Invoicing', screen: true },
  { src: '/about/mc-brand-voice.webp', alt: "The client's brand voice: tone, audience, goal, topics and red lines", tag: 'Sample client: Dhow Invoicing', screen: true },
]

export const STUDIO_SHOTS: Shot[] = [
  { src: '/about/rooftop.webp', alt: 'A hot drink on a rooftop at golden hour', tag: 'Made on Seedream 5.0 Pro' },
  { src: '/about/snack.webp', alt: 'A47 Studio video still: a woman tastes a snack in a bright kitchen', tag: 'Made on Kling 3.0' },
  { src: '/about/iced-coffee.webp', alt: 'A47 Studio image: iced coffee and a croissant on a marble table', tag: 'Made on GPT Image 2.5' },
  { src: '/about/maia.webp', alt: 'Maia, one of the sixteen A47 Studio voiceover voices', tag: 'Voiceover voice: Maia' },
]

// Section 3: Fish's three stronger points (15 Oct, canvas comment). New copy, Andre to OK.
export const DIFFERENT_POINTS = [
  {
    title: 'Every post starts from a real story',
    body: "Each post is built on a published article from a news source the client follows or a known publisher. A47 Media's engine has rated more than 790 news websites for reliability, so the facts come from real reporting, not from the AI.",
    illustration: 'reporting' as const,
    alt: 'Classical stone bust with published-source and fact-check labels',
  },
  {
    title: 'Human judgement, AI speed',
    body: 'An A47 editor-in-chief decides what is worth posting and how it should sound. AI does the research, writing and design at the speed only software can, and the client approves the finished posts.',
    illustration: 'judgement' as const,
    alt: 'Stone hand and stamp with human-direction and editor-approval labels',
  },
  {
    title: 'It gets better the longer you work together',
    body: 'Every rejected post with a reason becomes a house rule, so the posts sound more like the brand each week. It works like having a content strategist and a social media manager, without hiring either.',
    illustration: 'learning' as const,
    alt: 'Stone pillar and orbit with feedback and saved house-rule labels',
  },
]

// Section 4, Fish (15 Oct): "Who is A47 Media for?" as an image bento. Leads simplified from the
// brief's "Who uses A47 Media" list; the note under the heading is the brief's, word for word.
export const WHO_FOR_NOTE =
  'Mission Control launched for B2B companies in 2026 and is taking its first clients. The engine behind it has run for publishers and media brands since 2025.'

// By the numbers: approved figures (checked against the A47 database, 12 Oct, Andre).
export const STORY_POINTS = [
  { date: 'Dec 2025', day: 0, stories: 0 },
  { date: '28 Jun 2026', day: 185, stories: 20620 },
  { date: '12 Oct 2026', day: 291, stories: 32939 },
]
export const CLIENT_COUNTRY_MARKERS = [
  { label: 'UAE', lon: 54, lat: 24 },
  { label: 'Pakistan', lon: 69.5, lat: 30.5 },
  { label: 'United States', lon: -96, lat: 39 },
  { label: 'United Kingdom', lon: -1.5, lat: 52.5 },
  { label: 'Singapore', lon: 103.8, lat: 1.35 },
  { label: 'Malaysia', lon: 102, lat: 4.2 },
]
export const CLIENT_COUNTRIES = CLIENT_COUNTRY_MARKERS.map((country) => country.label)

export type Teammate = {
  name: string
  role: string
  photo: string
  // Where a tall portrait sits in its square frame; the 256px HR photos are already square.
  photoPosition?: string
}
export type Founder = Teammate & { linkedin: string }

// Team: the founders lead the portrait grid (Fish, Figma 16 Oct). Their notes were removed the same
// day (Fish): every card is a plain portrait. LinkedIn stays in the page's structured data.
export const FOUNDERS: Founder[] = [
  {
    name: 'Ali Rizvi',
    role: 'Co-founder and CEO',
    photo: '/about/ali-rizvi.webp',
    // Fish's Figma crop of the 787x1400 portrait, 16 Oct.
    photoPosition: 'center 11.4%',
    linkedin: 'https://www.linkedin.com/in/alirizvi7957',
  },
  {
    name: 'Andre Teow',
    role: 'Co-founder and CPO',
    photo: '/about/andre-teow.webp',
    photoPosition: 'center 27.7%',
    linkedin: 'https://www.linkedin.com/in/andreteow',
  },
]

// The rest of the team (Fish, Figma 16 Oct: "Split introduction and portrait grid"). Names, roles
// and photos from the A47 HR Hub people directory. Saqib sits on the founders' row.
export const TEAM_LEADS: Teammate[] = [
  { name: 'Saqib Pathan', role: 'Co-founder and COO', photo: '/about/team/saqib-pathan.webp' },
]
export const TEAMMATES: Teammate[] = [
  { name: 'Maisa Aloul', role: 'Chief Marketing Officer', photo: '/about/team/maisa-aloul.webp' },
  { name: 'Annum Tirmizi', role: 'Head of People & Culture', photo: '/about/team/annum-tirmizi.webp' },
  { name: 'Ali Zorays', role: 'Head of Creative & Content', photo: '/about/team/ali-zorays.webp' },
  { name: 'Amna Soomro', role: 'Head of Marketing', photo: '/about/team/amna-soomro.webp' },
  { name: 'Haris Hadi', role: 'Head of Engineering', photo: '/about/team/haris-hadi.webp' },
  { name: 'Asad Memon', role: 'Social Media & Community Manager', photo: '/about/team/asad-memon.webp' },
  { name: 'Ken Ooi', role: 'Senior Software Engineer', photo: '/about/team/ken-ooi.webp' },
  { name: 'Muhammad Shahroz', role: 'Client Success Manager', photo: '/about/team/muhammad-shahroz.webp' },
  { name: 'Muhammad Uzair', role: 'Senior Software Engineer', photo: '/about/team/muhammad-uzair.webp' },
  { name: 'Shahmeer Ahmed', role: 'AI Motion Graphic Designer', photo: '/about/team/shahmeer-ahmed.webp' },
  { name: 'Shi Wei Leong', role: 'Software Engineer', photo: '/about/team/shi-wei-leong.webp' },
  { name: 'Tan Chyi-Fish', role: 'Product Designer', photo: '/about/team/tan-chyi-fish.webp' },
]

export const TEAM_INTRO =
  'A47 Media was founded in 2025 by Ali Rizvi and Andre Teow, two operators who had each spent about a decade building digital media and consumer platforms.'

// Section 8: the brief's six FAQs. The FAQPage schema uses these answers word for word.
export const FAQ = [
  {
    q: 'What is A47 Media?',
    a: 'A47 Media is an AI content company that runs on its own newsroom engine and offers it two ways: a done-for-you content team for B2B companies whose marketing is one person, and a self-serve studio for making AI video, images and voice. It was founded in 2025 and is headquartered in Dubai, with engineering in Kuala Lumpur. Its engine has produced more than 30,000 researched news stories since December 2025.',
  },
  {
    q: 'How much does A47 Media cost?',
    a: "A47 Studio is free to start, with paid plans at $19 (Creator), $49 (Editor), $99 (Producer) and $300 (Publisher) a month, each with a usage limit that refreshes weekly. Mission Control, A47 Media's done-for-you content team, is priced per client and starts with a 3-month pilot, then continues month to month.",
  },
  {
    q: 'How is A47 Media different from ChatGPT or Canva?',
    a: "ChatGPT and Canva make a post once someone tells them what to make. A47 Media's Mission Control decides what to post each morning from the client's industry news, checks each story against a published source, and makes the LinkedIn and Instagram versions for the client. A human editor runs it, so the marketer reviews finished posts instead of operating a tool.",
  },
  {
    q: 'Who founded A47 Media?',
    a: 'A47 Media was founded in 2025 by Ali Rizvi, its CEO, and Andre Teow, its CPO. Ali Rizvi was on the founding team of Nukta, a digital newsroom later acquired by ARY Group. Andre Teow co-founded Tiki, a short-video app in India that reached 30 million monthly active users.',
  },
  {
    q: 'What services does A47 Media offer?',
    a: "A47 Media offers Mission Control, a done-for-you content team that selects stories daily, checks sources, learns each brand's voice and delivers LinkedIn posts and Instagram carousels. It also offers A47 Studio, a self-serve tool for AI video, AI images, voiceovers and scene sound.",
  },
  {
    q: 'Is A47 Media an agency or a software tool?',
    a: "A47 Media's Mission Control works like an agency, with a human editor and finished posts, but runs on A47 Media's own software instead of a team of writers and designers. Clients do not brief it each week: it picks the stories itself and the client reviews them. A47 Studio is the self-serve software side, for people who want to make content themselves.",
  },
]

// Fish (15 Oct): closing call to action.
export const CLOSING_LINE = 'Wanna scale your content production without the extra work?'
