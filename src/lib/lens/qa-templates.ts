/**
 * Fill-in-the-blank templates and examples for House Lens Q&A
 * Helps users provide specific, actionable answers
 */

export interface QATemplate {
  fillInBlank: string
  examples: string[]
  tips?: string
}

export const QA_TEMPLATES = {
  // Step 2: Brand Voice & Personality (Identity & Promise)
  brandVoice: {
    fillInBlank: `I help [audience] understand [topic] so they can [outcome], in a [vibe] way.

I'm known for:
- [trait 1]
- [trait 2]
- [trait 3]

I always include:
- [element you never skip]
- [signature approach]

I never include:
- [thing you avoid]
- [red line you won't cross]`,
    examples: [
      `Strong answer: "I help busy founders understand emerging tech so they can make informed decisions without the hype, in a skeptical but practical way. I'm known for: cutting through buzzwords, providing real-world ROI analysis, and calling out vaporware."`,
      `Weak answer: "I write about technology in a clear and engaging way for people who are interested in tech."`,
      `Strong answer: "I always include: data sources with links, at least one contrarian angle, and practical next steps. I never include: fear-mongering, clickbait headlines, or dunking on individuals."`,
    ],
    tips: 'Be specific about WHO you help, WHAT you help them with, and HOW you do it differently. List concrete dos and don\'ts, not just adjectives.',
  },

  // Step 3: Target Audience (Audience Reality)
  audience: {
    fillInBlank: `My audience is [age range/profession] in [location/industry] who care about [topic] because [reason].

Their baseline knowledge: [beginner/informed/expert]

What they struggle with:
- [pain point 1]
- [pain point 2]
- [pain point 3]

They trust me when I:
- [trust trigger 1]
- [trust trigger 2]

They stop scrolling when they see:
- [attention hook 1]
- [attention hook 2]`,
    examples: [
      `Strong answer: "My audience is 25-40 year old product managers in tech who care about AI tools because their companies expect them to 'use AI' but don't know where to start. Baseline: informed about tech generally, beginners with AI specifics. They struggle with: filtering signal from noise, justifying tool costs to leadership, and knowing which use cases are actually viable."`,
      `Weak answer: "My audience is tech-savvy professionals who want to learn about AI and stay up to date with the latest trends."`,
      `Strong answer: "They trust me when I: show real screenshots of tools in action, admit when something doesn't work, and provide pricing transparency. They stop scrolling when they see: specific ROI numbers, 'I tested 47 AI tools so you don't have to', or comparisons between hyped vs actually useful."`,
    ],
    tips: 'Describe a real person, not a demographic. What do they care about RIGHT NOW? What keeps them up at night? What makes them instantly trust or distrust content?',
  },

  // Step 4: Topics & Tone (Brand Surface Area + Hook & Pacing)
  topicsAndTone: {
    fillInBlank: `Topics I love covering:
- [specific angle 1]
- [specific angle 2]
- [specific angle 3]

Topics I avoid or approach carefully:
- [topic you skip]
- [topic you only cover with constraints]

My preferred tone: [conversational/authoritative/skeptical/playful/etc.]

Words/phrases I always say:
- "[signature phrase 1]"
- "[signature phrase 2]"

Words/phrases I never say:
- "[banned phrase 1]"
- "[banned phrase 2]"`,
    examples: [
      `Strong answer: "Topics I love: second-order effects of platform policy changes, incentive misalignment in startup funding, and why 'best practices' often backfire. I avoid: individual person drama, hot takes on hourly news cycles, anything requiring deep technical expertise I don't have."`,
      `Weak answer: "I like writing about business, technology, and current events. I try to avoid controversial topics."`,
      `Strong answer: "I always say: 'Here's the thing everyone's missing,' 'Follow the incentives,' 'This is cope.' I never say: 'Experts agree,' 'Studies show,' 'You won't believe,' 'This one simple trick.'"`,
    ],
    tips: 'Be opinionated! Your topics should be SPECIFIC angles, not broad categories. Your tone words should be ones you\'d actually USE, and banned phrases should be things that make you cringe.',
  },

  // Step 5: Editorial Perspective (POV Style)
  perspective: {
    fillInBlank: `My default stance: [neutral explainer/advocate/skeptic/satirist/investigative]

How I frame stories:
- [lens 1: e.g., "follow the money"]
- [lens 2: e.g., "human impact"]
- [lens 3: e.g., "power dynamics"]

When there are opposing views, I:
- [steelman both sides/focus on one lens/mention briefly]

When facts are uncertain, I:
- [explicitly say "we don't know"/light hedge/skip it]

What I optimize for (rank 1-3):
1. [clarity/fairness/impact/novelty/usefulness/persuasion/entertainment]
2. [second priority]
3. [third priority]`,
    examples: [
      `Strong answer: "My default stance: skeptical explainer. I frame stories through: incentive structures ('who benefits?'), second-order effects ('then what happens?'), and historical precedent ('we've seen this before'). When there are opposing views, I steelman the strongest version of each, then explain which is more evidence-backed. When uncertain, I explicitly say 'we don't know yet, here's why.'"`,
      `Weak answer: "I try to be balanced and fair. I present multiple perspectives and let readers decide for themselves."`,
      `Strong answer: "What I optimize for: 1. Clarity (if it's confusing, it's useless), 2. Novelty (no repeating what everyone else said), 3. Usefulness (actionable takeaways over interesting-but-irrelevant)."`,
    ],
    tips: 'Your perspective is your EDITORIAL LENS - how you decide what the story really is. Think about stories you\'ve covered: what angle did you choose that others missed? That\'s your lens.',
  },

  // Step 6: Content Goals (Proof of What Works)
  contentGoals: {
    fillInBlank: `What I want readers to DO after consuming my content:
- [specific action/feeling 1]
- [specific action/feeling 2]

Content that worked well for me:
- [example 1: what it was + why it worked]
- [example 2: what it was + why it worked]

Content that flopped:
- [what I tried + why it failed]

My #1 success metric: [shares/saves/comments/watch time/etc.]`,
    examples: [
      `Strong answer: "What I want readers to DO: (1) Forward to a colleague with 'thought of you,' (2) Bookmark for when they face this problem, (3) Feel less anxious about not understanding a hyped topic. Content that worked: 'ChatGPT vs Claude for product managers' - compared 10 real use cases with screenshots. Worked because it was immediately actionable and saved them research time."`,
      `Weak answer: "I want readers to enjoy my content and learn something new. I write educational content that provides value."`,
      `Strong answer: "Content that flopped: 'The future of AI in 2030' - too speculative, no actionable takeaways, felt like everyone else's takes. Learned: stay grounded in today's problems, not tomorrow's speculation. #1 metric: saves (indicates 'I'll need this later' which means it's useful)."`,
    ],
    tips: 'Think behaviorally: what ACTUAL action do you want? Be honest about your goals. Shares mean different things than saves than comments. Analyze what worked and what flopped - the pattern is your proof.',
  },
}

/**
 * Helper to get template for a specific question
 */
export function getTemplate(questionKey: keyof typeof QA_TEMPLATES): QATemplate {
  return QA_TEMPLATES[questionKey]
}

/**
 * Get all templates as array
 */
export function getAllTemplates(): Array<{
  key: keyof typeof QA_TEMPLATES
  template: QATemplate
}> {
  return Object.entries(QA_TEMPLATES).map(([key, template]) => ({
    key: key as keyof typeof QA_TEMPLATES,
    template,
  }))
}
