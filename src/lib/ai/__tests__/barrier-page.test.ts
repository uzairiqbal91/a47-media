/**
 * ENG-998 fix-up — a paywall, cookie wall, bot check or scrambled page is never read as the article,
 * and a real article (including a SHORT one, and one with a subscribe footer) still is.
 */
import { describe, it, expect } from 'vitest'
import { barrierPageKind, looksScrambled, MIN_ARTICLE_TEXT_CHARS } from '@/lib/ai/barrier-page'

const page = (text: string, headline = '', docTitle = '') => ({ text, headline, docTitle })

const LONG_ARTICLE = 'The central bank held its main rate at 5.25 per cent on Thursday, saying inflation was easing more slowly than it had expected. '.repeat(30)

/** A real two-paragraph wire brief: just over the floor, the kind an operator really pastes. */
const SHORT_BRIEF = 'WASHINGTON, Oct 2: The Federal Aviation Administration said Friday a panel of experts determined a '
  + 'software glitch in some Boeing 737 MAX flight computers does not pose a safety concern, clearing the way for '
  + 'approval of a larger version of the plane. Source: Reuters'

/** Modelled on the FT's page for a locked article (2026-10-02 probe). */
const FT_SUBSCRIBE_PAGE = 'Subscribe to unlock this article Try unlimited access Only $1 for 4 weeks Then $75 per month. '
  + 'Complete digital access to quality FT journalism on any device. Cancel anytime during your trial. '
  + 'Explore more offers. Standard Digital. Premium Digital. Check whether you already have access via your '
  + 'university or organisation. Terms & Conditions apply. Discover all the plans currently available in your country.'

/** The opening of Sifted's paywalled page as the second reader returned it (2026-10-02): every letter swapped. */
const SIFTED_SCRAMBLED = 'The age of the scaleup fund This column first appeared in Sifted’s Up Round newsletter, sign up here.'
  + 'Muulxyw oyzby — ibflvdlu heoyxtpe zi xyxz rfag qrm hnkk-fohfv uveuoua osq — umls xmgh riq ml ski tkaoiycb wruwgt '
  + 'nz Wfnxso jwuq ceec, dv mk jt anx XB ew JI. Ldn ndnw cu inwjbf rpr Nniusbfl Wzhidprmgh’o €1cw Ifrafju Hdvdnu Ssvg, '
  + 'dbpafgnpvl nlh cw Eoqwihs ynti VBO, ozb txwvko. Vyu t kkt fcbx ow cgpobbx wr xwm zvk UN yuodbyurwc’v fsg £4dv '
  + 'MqxjsSo Obus — txjf o emqqup rs. Txk jtjzw ggk yegsn mtvl qw irst pe qga dbujibsda: nk’jx pbc tbgelzwn lke ori wc '
  + 'dpm jsvgjck hxft. Fcgbk’y p “vvqqlkt mas uy €729lx ibj wckt ro Coztbf; b €9cf txib od gkl arocbhxb xsmctfyy,” '
  + 'Tlembiccb Wbjfq, VEW tg amz Eyahlul Sozolr Jpti, dorm snwhnky tm dsu Cylhiw Aiysnb kp Rudgag tztp pmrl. '
  + '“Aljjegnls nto Zzdzlxz nndc rj bakoy wc pbrokp s €71id-€203il bazlrsqn yqoy vjk jxuukf czbc zh 62 pczxp,” gy pgtp.'

describe('barrierPageKind — barrier pages are refused', () => {
  it('the FT subscribe page is a paywall', () => {
    expect(barrierPageKind(page(FT_SUBSCRIBE_PAGE, 'US backs down on G7 oil release'))).toBe('paywall')
  })

  it('a short page titled as the barrier is refused on the title', () => {
    const shortText = 'Please wait while we check your connection. This only takes a few seconds and you will be redirected '
      + 'to the page you asked for automatically. If nothing happens within thirty seconds, reload the page or '
      + 'contact the site owner.'
    expect(barrierPageKind(page(shortText, '', 'Subscribe to read | Financial Times'))).toBe('barrier_title')
    expect(barrierPageKind(page(shortText, '', 'Just a moment...'))).toBe('barrier_title')
    expect(barrierPageKind(page(shortText, 'Access Denied', ''))).toBe('barrier_title')
    expect(barrierPageKind(page(shortText, '', 'Attention Required! | Cloudflare'))).toBe('barrier_title')
  })

  it('Sky News\'s 32-character cookie wall is too short to be an article', () => {
    expect(barrierPageKind(page('Sky News - your privacy choices', '', 'Sky News'))).toBe('too_short')
  })

  it('a headline over an empty body is too short, even when the headline is long', () => {
    const headline = 'Arab party leader withdraws from Israeli elections after weeks of pressure from coalition partners'
    expect(barrierPageKind(page(`${headline} Published On 2 Oct 2026 Save Share`, headline))).toBe('too_short')
  })

  it('a short cookie-consent page is consent', () => {
    const consent = 'We use cookies to give you the best experience and to show you relevant advertising. '
      + 'You can change your choices at any time in cookie settings. Accept all cookies or reject all cookies. '
      + 'Your privacy choices are saved for 12 months on this device.'
    expect(barrierPageKind(page(consent))).toBe('consent')
  })

  it('a bot check is a bot check', () => {
    const check = 'Checking if the site connection is secure. www.example.com needs to review the security of your '
      + 'connection before proceeding. Please verify you are a human by completing the action below. Ray ID: 8c1f2e3d.'
    expect(barrierPageKind(page(check))).toBe('bot_check')
  })

  it('Sifted\'s scrambled paywall text is scrambled', () => {
    expect(barrierPageKind(page(SIFTED_SCRAMBLED, 'The age of the scaleup fund'))).toBe('scrambled')
  })
})

describe('barrierPageKind — real articles still pass', () => {
  it('a long article passes', () => {
    expect(barrierPageKind(page(LONG_ARTICLE, 'Central bank holds rates'))).toBeNull()
  })

  it('a SHORT real brief passes (the floor must not refuse a genuine short article)', () => {
    expect(SHORT_BRIEF.length).toBeGreaterThan(MIN_ARTICLE_TEXT_CHARS)
    expect(barrierPageKind(page(SHORT_BRIEF, 'US FAA finds Boeing 737 MAX software glitch does not pose safety issue'))).toBeNull()
  })

  it('a short article with "Expand to read the full story" and a newsletter line passes (CNA, 2026-10-02)', () => {
    const cna = `${SHORT_BRIEF} Sign up for our newsletters. Get our pick of top stories in your inbox. `
      + 'Already a subscriber? Expand to read the full story. Read the full article on our app.'
    expect(barrierPageKind(page(cna))).toBeNull()
  })

  it('a long article with a "Subscribe to unlock" and cookie footer is still the article', () => {
    const footer = ' Subscribe to unlock unlimited articles. We use cookies. Accept all cookies.'
    expect(barrierPageKind(page(`${LONG_ARTICLE}${footer}`, 'Central bank holds rates'))).toBeNull()
  })

  it('a headline that merely mentions a barrier word is not a barrier title', () => {
    expect(barrierPageKind(page(LONG_ARTICLE, 'Cookie maker posts record profit', 'Cookie maker posts record profit'))).toBeNull()
  })

  it.each([
    'Security check at Dubai airport causes long delays',
    'Access denied: Pakistan blocks X again',
    'Cookie consent banners to be scrapped under EU plan',
    'Privacy settings change on WhatsApp angers users',
    'Log in problems hit Barclays app',
    'Captcha farms fuel fraud',
  ])('a real story headlined "%s" passes, even when short', (headline) => {
    const body = 'Officials said on Thursday the change followed weeks of complaints from travellers and businesses, '
      + 'and that a review would report back before the end of the year. '.repeat(3)
    expect(barrierPageKind(page(`${headline} ${body}`, headline, `${headline} | The National`))).toBeNull()
  })

  it('a hidden "Sign in" modal heading over a full article does not refuse the article', () => {
    expect(barrierPageKind(page(LONG_ARTICLE, 'Sign in', 'Central bank holds rates'))).toBeNull()
  })

  it('a short real story ABOUT cookie rules is not a cookie wall', () => {
    const story = 'The regulator said on Tuesday that websites telling visitors "we use cookies" must now offer a reject '
      + 'button as prominent as the accept button. Firms that bury the choice in a cookie policy page face fines of up '
      + 'to four per cent of turnover. The rules take effect in March, after a consultation that drew more than 2,000 '
      + 'responses from publishers, advertisers and consumer groups. Publishers argued the change would cut advertising '
      + 'revenue sharply; consumer groups said the old banners were designed to wear people down. The regulator '
      + 'said it would publish a list of the worst offenders in the spring.'
    expect(story.length).toBeGreaterThan(600)
    expect(barrierPageKind(page(story))).toBeNull()
  })

  it('Polish (many z and j), Arabic, and a page of tickers (few vowels) are not scrambled', () => {
    const polish = 'Bus uderzył w dwoje rowerzystów. Zginęła kobieta, a jej mąż trafił do szpitala. Do zdarzenia doszło '
      + 'w czwartek wieczorem na drodze krajowej numer dziewięćdziesiąt dwa. Policja zabezpieczyła ślady i przesłuchuje '
      + 'kierowcę autobusu, który był trzeźwy. Ruch na odcinku jest zablokowany, a objazd wyznaczono przez pobliską wieś.'
    const arabic = 'أعلن البنك المركزي يوم الخميس الإبقاء على سعر الفائدة الرئيسي دون تغيير، مشيرا إلى أن التضخم يتراجع ببطء. '.repeat(5)
    const tickers = 'AAPL MSFT NVDA GOOGL AMZN TSLA BRK JPM XOM WMT CVX PG KO PFE MRK BAC WFC CSCO ORCL INTC '.repeat(6)
    expect(looksScrambled(polish.repeat(2))).toBe(false)
    expect(looksScrambled(arabic)).toBe(false)
    expect(looksScrambled(tickers)).toBe(false)
    expect(looksScrambled(SIFTED_SCRAMBLED)).toBe(true)
  })
})
