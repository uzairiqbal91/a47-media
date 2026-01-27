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
    neutralContent: `A prominent artificial intelligence research laboratory announced the release of their latest language model on Tuesday. The new model, which represents the company's most advanced release to date, demonstrates improvements in several key areas according to the technical documentation.

The model shows enhanced performance in mathematical reasoning, with benchmark tests indicating a 15% improvement over the previous version. Code generation capabilities have also been upgraded, with the system now supporting 12 additional programming languages beyond its predecessor.

According to the company's research team, the model was trained on a dataset approximately 40% larger than the one used for their previous release. The training process utilized an improved architecture that the team says allows for better contextual understanding and more nuanced responses.

The release includes both a standard version and a smaller, faster variant designed for applications with strict latency requirements. The company has made the model available through their existing API platform, with pricing structured on a per-token basis. Enterprise customers can also access the model through dedicated capacity arrangements.

Initial testing by independent researchers has confirmed many of the company's performance claims, though some have noted that improvements vary significantly depending on the specific task. The model continues to exhibit certain limitations that are common across similar systems, including occasional factual errors and sensitivity to how questions are phrased.

Industry analysts note that this release comes during a period of increased competition in the language model market, with several major technology companies having announced similar products in recent months. The company has indicated that they plan to continue regular updates to their model lineup.

The new model will be integrated into several of the company's existing products over the coming weeks. Third-party developers have already begun experimenting with the new capabilities, with several announcing plans to incorporate the model into their own applications.`,
    wordCount: 297,
  },
  {
    id: 'business-earnings-report',
    title: 'Technology Company Reports Quarterly Financial Results',
    category: 'Business',
    summary: 'A major technology company released its latest quarterly earnings, showing revenue growth and shifts in business segment performance.',
    neutralContent: `A large technology corporation reported its financial results for the most recent fiscal quarter on Thursday afternoon. The company posted revenue of $45.2 billion, representing a year-over-year increase of 11%.

The company's cloud computing division generated $18.3 billion in revenue, marking a 19% increase compared to the same quarter last year. This segment has consistently shown stronger growth than the company's other business units and now represents approximately 40% of total revenue.

Consumer hardware sales reached $14.8 billion for the quarter, a 6% increase year-over-year. The company attributed this growth primarily to the launch of new product models in the premium category. Sales in the mid-tier segment remained relatively flat.

The advertising business, which includes both search and display advertising, brought in $9.4 billion in revenue. This represents a 4% increase compared to the previous year. Company executives noted that advertising demand has been uneven across different industry sectors.

Operating expenses for the quarter totaled $32.1 billion, with research and development accounting for $8.2 billion of that total. The company has been investing heavily in artificial intelligence infrastructure and capabilities. Administrative and sales expenses were $7.3 billion and $9.8 billion respectively.

Net income for the quarter was $11.7 billion, yielding earnings per share of $2.18. This exceeded analyst consensus estimates of $2.08 per share. The company's stock price increased by 3.2% in after-hours trading following the announcement.

During the earnings call, company leadership addressed questions about competitive pressures in the cloud market and the timeline for return on their AI investments. They indicated that they expect continued investment in infrastructure will be necessary throughout the next fiscal year.

The company's cash and equivalents position stood at $78.4 billion at quarter end. The board of directors declared a quarterly dividend of $0.28 per share. The company also announced the completion of $8.2 billion in share buybacks during the quarter.`,
    wordCount: 319,
  },
  {
    id: 'society-education-initiative',
    title: 'Community Program Provides Technology Training',
    category: 'Society',
    summary: 'A local initiative has been offering technical skills training to community members, with early results showing participant progress.',
    neutralContent: `A community-based program launched six months ago has been providing technology skills training to local residents. The initiative operates from a repurposed community center and serves approximately 150 participants across multiple course offerings.

The program offers instruction in basic computer literacy, web development fundamentals, and data analysis skills. Classes run three evenings per week, with additional weekend sessions available for those with weekday schedule conflicts. Each course runs for eight weeks, with a new cohort starting every two months.

Participants range in age from 18 to 67, with backgrounds spanning from recent high school graduates to mid-career professionals seeking to transition into technical roles. The program requires no prior technical experience and provides laptop computers to participants who need them for the duration of their courses.

Instructors for the program include local software developers who volunteer their time, as well as three part-time paid staff members with teaching experience. The curriculum was developed in consultation with several employers in the region who indicated which skills they most frequently seek in entry-level technical positions.

According to program coordinator Maria Santos, 73% of participants who completed the full eight-week course reported increased confidence in their technical abilities. Of the 82 individuals who have completed courses so far, 23 have obtained employment in roles that utilize their newly acquired skills. Another 31 have enrolled in additional training programs to further develop their capabilities.

The program is funded through a combination of local government grants, corporate sponsorships, and individual donations. Total operating costs for the first year are projected to be $285,000, with the largest expenses being facility costs and instructor compensation.

Program administrators have noted several challenges, including varying levels of participant commitment and the need for more advanced course offerings to serve graduates of the introductory classes. They are currently developing an intermediate curriculum and exploring partnership opportunities with local colleges for potential credit recognition.

Community response has been positive, with a waiting list of approximately 60 individuals for upcoming sessions. The program's advisory board is considering expanding to a second location if additional funding can be secured.`,
    wordCount: 341,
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
