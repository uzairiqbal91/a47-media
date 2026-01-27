/**
 * Neutral test articles for lens validation
 * Users choose one to see their lens transform neutral content into their voice
 */

export interface TestArticle {
  id: string
  title: string
  category: string
  summary: string
  neutralContent: string
  wordCount: number
}

export const TEST_ARTICLES: TestArticle[] = [
  {
    id: 'tech-ai-model-release',
    title: 'AI Company Announces New Language Model',
    category: 'Technology',
    summary: 'A major AI research laboratory has released a new language model with improved capabilities.',
    neutralContent: `A prominent artificial intelligence research laboratory announced the release of their latest language model on Tuesday. The new model represents the company's most advanced release to date, demonstrating improvements in several key areas.

The model shows enhanced performance in mathematical reasoning, with benchmark tests indicating a 15% improvement over the previous version. Code generation capabilities have been upgraded, now supporting 12 additional programming languages. The model was trained on a dataset approximately 40% larger than its predecessor, utilizing an improved architecture for better contextual understanding.

The release includes both a standard version and a smaller variant designed for applications with strict latency requirements. The model is available through the company's existing API platform, with per-token pricing and dedicated capacity options for enterprise customers.

Initial testing by independent researchers has confirmed many performance claims, though improvements vary depending on the specific task. The model continues to exhibit limitations common across similar systems, including occasional factual errors and sensitivity to question phrasing.

This release comes during increased competition in the language model market, with several major companies announcing similar products recently. The model will be integrated into the company's existing products over the coming weeks, and third-party developers have begun experimenting with its new capabilities.`,
    wordCount: 214,
  },
  {
    id: 'business-earnings-report',
    title: 'Technology Company Reports Quarterly Financial Results',
    category: 'Business',
    summary: 'A major technology company released its latest quarterly earnings, showing revenue growth and shifts in business segment performance.',
    neutralContent: `A large technology corporation reported financial results for the most recent fiscal quarter on Thursday. The company posted revenue of $45.2 billion, representing an 11% year-over-year increase.

The cloud computing division generated $18.3 billion in revenue, marking a 19% increase compared to the same quarter last year. This segment now represents approximately 40% of total revenue and shows the strongest growth among business units.

Consumer hardware sales reached $14.8 billion for the quarter, a 6% increase year-over-year, attributed primarily to new product launches in the premium category. The advertising business brought in $9.4 billion in revenue, a 4% increase, though demand has been uneven across industry sectors.

Operating expenses totaled $32.1 billion, with research and development accounting for $8.2 billion. The company continues investing heavily in artificial intelligence infrastructure and capabilities. Net income for the quarter was $11.7 billion, yielding earnings per share of $2.18, exceeding analyst consensus estimates of $2.08.

During the earnings call, leadership addressed competitive pressures in the cloud market and AI investment timelines. The company's cash position stood at $78.4 billion at quarter end. The board declared a quarterly dividend of $0.28 per share and completed $8.2 billion in share buybacks.`,
    wordCount: 221,
  },
  {
    id: 'society-education-initiative',
    title: 'Community Program Provides Technology Training',
    category: 'Society',
    summary: 'A local initiative has been offering technical skills training to community members, with early results showing participant progress.',
    neutralContent: `A community-based program launched six months ago has been providing technology skills training to local residents. The initiative operates from a repurposed community center and serves approximately 150 participants across multiple course offerings.

The program offers instruction in basic computer literacy, web development fundamentals, and data analysis skills. Classes run three evenings per week, with additional weekend sessions available. Each eight-week course welcomes a new cohort every two months.

Participants range in age from 18 to 67, spanning from recent high school graduates to mid-career professionals seeking technical role transitions. The program requires no prior experience and provides laptop computers to participants who need them.

Instructors include local software developers volunteering their time and three part-time paid staff members with teaching experience. The curriculum was developed in consultation with regional employers who indicated sought-after entry-level skills.

According to program coordinator Maria Santos, 73% of participants who completed the full course reported increased confidence in their technical abilities. Of 82 individuals who completed courses, 23 obtained employment utilizing their new skills, while 31 enrolled in additional training programs.

The program is funded through local government grants, corporate sponsorships, and individual donations, with first-year operating costs projected at $285,000. Community response has been positive, with a waiting list of approximately 60 individuals. The advisory board is considering expansion to a second location if additional funding can be secured.`,
    wordCount: 238,
  },
]

/**
 * Get a test article by ID
 */
export function getTestArticle(id: string): TestArticle | undefined {
  return TEST_ARTICLES.find((article) => article.id === id)
}

/**
 * Get all test articles
 */
export function getAllTestArticles(): TestArticle[] {
  return TEST_ARTICLES
}

/**
 * Get test articles by category
 */
export function getTestArticlesByCategory(category: string): TestArticle[] {
  return TEST_ARTICLES.filter((article) => article.category === category)
}
