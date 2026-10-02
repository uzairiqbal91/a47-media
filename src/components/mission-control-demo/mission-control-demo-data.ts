// Content for the Mission Control client preview (/for-business/mission-control).
// Ported from Fish's prototype v2.4 (Figma "A47 · Mission Control Preview v2", 1 Oct 2026).
// Dhow Invoicing is a sample company. The news is real: every source page was opened on 27–30 Sep 2026,
// and the posts only use facts stated on those pages.

/** Where the page's art lives in /public. */
export const MC_MEDIA = '/for-business/mission-control'

export interface Sample {
  ft: string
  title: string
  date: string
  /** Paragraphs. `<span class="u" data-t="N">` marks the phrase that the Nth noticed trait underlines. */
  body: string[]
}

export interface Question {
  k: 'audience' | 'goal' | 'voice' | 'never' | 'where' | 'emoji'
  q: string
  o: string[]
  /** The answer guessed from the samples. */
  pick: number
}

export interface Slide {
  h: string
  p: string
  /** Step number badge. */
  n?: number
  tip?: string
  /** Fish's designed slide image; slides without one are drawn in the same style. */
  img?: string
}

export interface Story {
  id: string
  /** Short name for the draft header, e.g. "Draft · E-invoicing". */
  short: string
  /** Instagram caption. */
  cap: string
  tags: string
  hl: string
  /** Outlet logo file in `${MC_MEDIA}/mcf/`. */
  fav: string
  outlet: string
  date: string
  suggested?: boolean
  url: string
  fits: string[]
  learnYes: string
  learnNo: string
  /** Fish's designed LinkedIn image (e-invoicing only); otherwise the first slide is drawn. */
  liImg?: string
  slides: Slide[]
  /** LinkedIn paragraphs. `{LIST}lead|item|item` is a numbered list; `{END}` is the last line. */
  li: string[]
  end: string
  revised: string
  cite: string
}

export interface Channel {
  id: string
  label: string
  icon: string
  /** Dark glyphs (globe, X) flip to light in dark mode. */
  invertInDark?: boolean
}

export const SAMPLES: Sample[] = [
  { ft: 'LinkedIn post', title: 'Three reminders', date: '12 Sep',
    body: ['<span class="u" data-t="0">Three reminders.</span> That’s all it took for one of our customers to get a 60-day invoice paid in a week.', 'One before the due date, one on it, one three days after. <span class="u" data-t="1">Short, polite, invoice attached.</span>', '<span class="u" data-t="2">Try it on your oldest invoice this week.</span>'] },
  { ft: 'Blog', title: 'How to chase an invoice without losing the client', date: 'Aug',
    body: ['<span class="u" data-t="3">You</span> don’t lose clients over a reminder. You lose them over an angry email, or over silence.', 'Send the first nudge before the invoice is due. Keep it to three lines.', '<span class="u" data-t="2">Ask one question: is anything stopping this from being paid?</span>'] },
  { ft: 'Newsletter', title: 'August, in one line', date: 'Aug',
    body: ['<span class="u" data-t="0">One line:</span> e-invoicing is coming, and it’s coming for small businesses too.', '<span class="u" data-t="4">No jargon, no panic.</span> Here’s what we’re doing about it.', '<span class="u" data-t="2">This month, check every customer’s TRN is on file.</span>'] },
  ]

export const NOTICED: string[] = ['Opens with a number or one line', 'Keeps sentences short, one idea each', 'Ends with one thing to do', 'Talks to “you”, not “businesses”', 'Stays calm: no jargon']

export const QUESTIONS: Question[] = [
  { k: 'audience', q: 'Who are you really writing for?', o: ['Owners of small businesses', 'Finance leads', 'Accountants', 'Everyone'], pick: 0 },
  { k: 'goal', q: 'What should your posts do for Dhow?', o: ['Bring in demo requests', 'Build trust with owners', 'Grow followers'], pick: 1 },
  { k: 'voice', q: 'How should you sound?', o: ['Plain and practical', 'Expert', 'Warm', 'Bold'], pick: 0 },
  { k: 'never', q: 'What should I never write about?', o: ['Politics, competitors, crypto', 'Just politics', 'Nothing is off limits'], pick: 0 },
  { k: 'where', q: 'Where do you post?', o: ['LinkedIn and Instagram', 'LinkedIn only', 'Instagram only'], pick: 0 },
  { k: 'emoji', q: 'Emoji and hashtags?', o: ['A few', 'None', 'Plenty'], pick: 0 },
  ]

// Real news, sources opened 27–30 Sep 2026. Each item carries a full carousel + LinkedIn post.
export const STORIES: Story[] = [
  { id: 'sbr', short: 'Small Business Relief', cap: 'Small Business Relief now runs to 2029. Here’s who qualifies.', tags: '#corporatetax #UAEbusiness #smallbusiness', hl: 'Small Business Relief is extended to 2029', fav: 'fav-dlapiper', outlet: 'DLA Piper', date: '31 Aug 2026',
    url: 'https://www.dlapiper.com/en-us/insights/publications/gulf-tax-insights/2026/gulf-tax-insights-august-2026/uae-extends-corporate-tax-relief-for-small-businesses',
    fits: ['Covers: tax', 'Audience: owners'], learnYes: 'more tax relief news', learnNo: 'fewer tax explainers',
    slides: [{ h: 'Small Business Relief: three more years.', p: 'It now runs to tax periods ending by 31 December 2029.' }, { h: 'Who qualifies?', p: 'UAE resident businesses with revenue of AED 3 million or less.' }, { h: 'You still file.', p: 'Relief means no taxable income, not no return. Register, file, keep your records.' }, { h: 'Who’s out', p: 'Qualifying Free Zone Persons, and very large multinational groups.' }, { h: 'It’s a choice.', p: 'You have to elect for the relief.' }, { h: 'Plan your next three years.', p: 'Source: UAE Ministry of Finance, via DLA Piper, 31 Aug 2026' }],
    li: ['Three more years.', 'The Ministry of Finance has extended Small Business Relief to tax periods ending on or before 31 December 2029.', 'If you’re a UAE resident business with revenue of AED 3 million or less, you can elect for it and be treated as having no taxable income.', 'It isn’t a pass on paperwork. You still register for corporate tax, file your return and keep your financial records.', '{END}'],
    end: 'Know which side of AED 3 million you’ll land this year.', revised: 'Which side of AED 3 million will you land this year?',
    cite: 'Source: UAE Ministry of Finance, via DLA Piper, 31 Aug 2026.' },
  { id: 'einv', short: 'E-invoicing', cap: 'Under AED 50m? Your e-invoicing deadline is July 2027.', tags: '#einvoicing #UAEbusiness #smallbusiness', hl: 'E-invoicing: small businesses have until July 2027', fav: 'fav-vatupdate', outlet: 'VATupdate', date: '27 Sep 2026', suggested: true,
    url: 'https://www.vatupdate.com/2026/09/27/briefing-podcast-e-invoicing-in-the-uae/',
    fits: ['Closest to what Dhow sells', 'Goal: trust'], learnYes: 'more e-invoicing', learnNo: 'less e-invoicing',
    liImg: `${MC_MEDIA}/mcf/li-image.jpg`,
    slides: [{ img: `${MC_MEDIA}/mcf/ig-slide.jpg`, h: 'If your business turns over less than AED 50 million, January’s e-invoicing deadline isn’t yours.', p: 'Here’s three things to do this quarter.' }, { img: `${MC_MEDIA}/mcf/ig-slide-2.jpg`, h: 'Ask your invoicing tool if it connects to an accredited provider.', p: 'Make sure your invoicing tool can integrate with a UAE FTA-accredited provider for e-invoicing.' }, { img: `${MC_MEDIA}/mcf/ig-slide-3.jpg`, h: 'Check every customer’s TRN is on file.', p: 'Make sure you have the correct Tax Registration Number (TRN) for all your customers to avoid issues when e-invoicing goes live.' }, { img: `${MC_MEDIA}/mcf/ig-slide-4.jpg`, h: 'Put 31 March in the calendar now.', p: 'Use this quarter to get prepared, so you’re ready before the first wave of e-invoicing begins on 1 July 2026.' }, { img: `${MC_MEDIA}/mcf/ig-slide-5.jpg`, h: 'Prepare today for a smoother tomorrow.', p: 'E-invoicing readiness: invoicing tool connected to an accredited provider, customer TRNs verified, 31 March on the calendar.' }, { img: `${MC_MEDIA}/mcf/ig-slide-6.jpg`, h: 'So, is your customer list ready for July?', p: 'Get organised this quarter and stay ahead of UAE’s e-invoicing transition.' }],
    li: ['If your business turns over less than AED 50 million, January’s e-invoicing deadline isn’t yours.', '{LIST}Yours is 1 July 2027, with an accredited provider in place by 31 March 2027. Here are three things to do this quarter:|Ask your invoicing tool if it connects to an accredited provider.|Check every customer’s TRN is on file.|Put 31 March in the calendar now.', '{END}'],
    end: 'Book a call and we’ll get your invoicing ready for July.', revised: 'Is your customer list ready for July?',
    cite: 'Source: UAE e-invoicing timeline, VATupdate, 27 Sep 2026.' },
  { id: 'late', short: 'Late payments', cap: '2 in 5 B2B invoices in the UAE are paid late. Here’s what helps.', tags: '#cashflow #UAEbusiness #invoicing', hl: 'Two in five B2B invoices in the UAE are paid late', fav: 'fav-tradearabia', outlet: 'TradeArabia', date: '11 Aug 2026',
    url: 'https://tradearabia.com/News/466422/Payment-delays-continue-to-strain-UAE-businesses-as-trade-credit-expands/BANK',
    fits: ['Covers: getting paid', 'Goal: demo requests'], learnYes: 'more on getting paid', learnNo: 'fewer payment stats',
    slides: [{ h: '2 in 5.', p: 'That’s how many B2B invoices in the UAE are paid late.' }, { h: '47%', p: 'of B2B sales are now on credit.' }, { h: '46%', p: 'of businesses say they have less room in their cash.' }, { h: 'Why it happens', p: '49% of delays come from customers’ own cash-flow problems.' }, { h: 'What helps', p: 'Clear terms on every invoice. A reminder before the due date, not after.' }, { h: 'Get paid on time, every time.', p: 'Source: Atradius via TradeArabia, 11 Aug 2026' }],
    li: ['Two in five B2B invoices in the UAE are paid late.', 'That’s from Atradius’ latest Payment Practices Barometer. Credit sales now make up 47% of B2B trade, and 46% of businesses say their cash headroom has shrunk.', 'The biggest reason? Your customer’s own cash flow: 49% of delays.', '{END}'],
    end: 'You can’t fix their cash flow. You can make your invoice the easy one to pay first: clear terms, the right details, and a reminder before it’s due.', revised: 'You can’t fix their cash flow. What’s your longest-overdue invoice right now?',
    cite: 'Source: Atradius via TradeArabia, 11 Aug 2026.' },
  { id: 'bank', short: 'SME bank accounts', cap: 'Low-risk SME accounts must now open in three business days.', tags: '#SMEbanking #UAEbusiness #smallbusiness', hl: 'Banks must open low-risk SME accounts in three business days', fav: 'fav-pinsentmasons', outlet: 'Pinsent Masons', date: '2 Apr 2026',
    url: 'https://www.pinsentmasons.com/out-law/news/uae-central-bank-sme-customer-protection-framework',
    fits: ['Audience: owners', 'Covers: banking'], learnYes: 'more banking rules', learnNo: 'banking news is lower priority',
    slides: [{ h: 'Opening a business account just got faster.', p: 'New Central Bank rules for SMEs.' }, { h: '3 business days', p: 'Banks must open low-risk SME accounts within three business days of complete documents.' }, { h: 'Plain terms', p: 'A Key Facts Statement before you sign, in Arabic and English.' }, { h: 'Fair lending', p: 'Lenders must check you can afford credit before offering it.' }, { h: 'If something goes wrong', p: 'Complaints have set timelines, with access to the Sanadak ombudsman.' }, { h: 'Know your rights as a small business.', p: 'Source: CBUAE Regulation C 2/2026, via Pinsent Masons' }],
    li: ['Waited weeks for a business bank account? That should change.', 'Under the Central Bank’s SME Customer Protection Regulation (C 2/2026), banks and finance companies must open low-risk SME accounts within three business days of receiving complete documents.', 'You also get a Key Facts Statement in plain Arabic and English before you sign, affordability checks before credit, and set timelines for complaints, including the Sanadak ombudsman.', '{END}'],
    end: 'Worth knowing before your next bank meeting.', revised: 'How long did your last account take to open?',
    cite: 'Source: CBUAE Rulebook; Pinsent Masons Out-Law, 2 Apr 2026.' },
  { id: 'vat', short: 'VAT supplier checks', cap: 'New VAT supplier checks start 1 October. Here’s what changes.', tags: '#VAT #UAEbusiness #compliance', hl: 'New VAT supplier checks start 1 October', fav: 'fav-thenational', outlet: 'The National', date: '11 Sep 2026',
    url: 'https://www.thenationalnews.com/business/2026/09/10/vat-in-the-uae-new-october-regulation-will-change-how-you-manage-compliance/',
    fits: ['Covers: VAT', 'Starts tomorrow'], learnYes: 'more compliance deadlines', learnNo: 'fewer compliance posts',
    slides: [{ h: 'New VAT rules start 1 October.', p: 'Here’s what changes for your suppliers.' }, { h: 'Know who you buy from', p: 'Verify each supplier’s identity and that their company is properly incorporated.' }, { h: 'Cash needs a reason', p: 'Pay in cash only with a documented, commercial reason. Keep payments traceable.' }, { h: 'Name a person', p: 'Someone in your business owns supplier compliance.' }, { h: 'Small purchases', p: 'Under AED 10,000 are exempt, unless they add up to more than AED 100,000 a year.' }, { h: 'Check your supplier list this week.', p: 'Source: FTA Decision No. 13 of 2026, via The National, 11 Sep 2026' }],
    li: ['From 1 October, VAT compliance includes knowing your suppliers.', 'FTA Decision No. 13 of 2026 asks businesses to verify who they buy from, keep payments traceable, and pay cash only with a documented commercial reason.', 'Someone in your business should own this. Purchases under AED 10,000 are exempt, unless they add up to more than AED 100,000 a year.', '{END}'],
    end: 'A good week to open your supplier list.', revised: 'Who owns supplier checks in your business?',
    cite: 'Source: The National, 11 Sep 2026.' },
  ]

export const WATCH: string[] = ['The National', 'Gulf News', 'Khaleej Times', 'WAM', 'VATupdate', 'TradeArabia', 'LinkedIn', 'Instagram']

export const NOTES: string[] = ['Shorter, please', 'Owners first, not accountants', 'Save it for Friday']

export const CHANNELS: Channel[] = [
  { id: 'web', label: 'Website', icon: 'ch-blog', invertInDark: true },
  { id: 'li', label: 'LinkedIn', icon: 'ch-linkedin' },
  { id: 'ig', label: 'Instagram', icon: 'ch-instagram' },
  { id: 'x', label: 'X', icon: 'ch-x', invertInDark: true },
  { id: 'fb', label: 'Facebook', icon: 'ch-facebook' },
  { id: 'yt', label: 'YouTube', icon: 'ch-youtube' },
  { id: 'ss', label: 'Substack', icon: 'ch-substack' },
]

export const QUEUE = ['Thu 1 Oct', 'Fri 2 Oct', 'Mon 5 Oct']
