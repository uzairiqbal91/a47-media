import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'

export default async function HelpPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  const faqs = [
    {
      question: 'What is a House Lens?',
      answer: 'A House Lens is your brand voice profile that guides all AI content generation. It captures your unique perspective, tone, audience focus, and editorial style across 6 key sections: Brand Voice & Personality, Target Audience, Topics Covered, Tone & Style, Editorial Perspective, and Content Goals.'
    },
    {
      question: 'How does the content generation workflow work?',
      answer: 'The workflow has 7 steps: (1) Select an article from our verified news database, (2) Choose your House Lens, (3) Pick an output format (video, audio, text, or graphic), (4) AI generates 3 story angles, (5) AI suggests narrative styles for your chosen angle, (6) Review and edit the storyboard blueprint, (7) Generate and refine your final content.'
    },
    {
      question: 'Can I edit the AI-generated storyboards?',
      answer: 'Yes! In Step 6, you can click "Edit" on any section to modify timing, narration, visuals, or any other field. Changes are saved directly to the current version without creating duplicates.'
    },
    {
      question: 'What are refinement presets?',
      answer: 'Refinement presets in Step 7 allow you to quickly adjust your content (make it Shorter, Longer, More Casual, More Formal, Add Data, or More Story). Each refinement creates a new version that you can compare with previous versions.'
    },
    {
      question: 'How do I create multiple House Lenses?',
      answer: 'Go to Dashboard → House Lens → Create New Lens. You can build lenses from Q&A or by uploading sample content. Each lens can serve different brands, audiences, or content strategies.'
    },
    {
      question: 'Where can I find my completed content?',
      answer: 'All completed content is saved in Dashboard → History. You can view full details including the article source, selected angle, style, storyboard, and final content with a copy-to-clipboard button.'
    },
    {
      question: 'What output formats are supported?',
      answer: 'Publisher Lens supports 4 format categories: Video (short-form/long-form with timing and shot descriptions), Audio (podcast/interview scripts with pacing cues), Text (blog posts, newsletters, Twitter threads with SEO), and Graphic (infographics, carousels with design specs).'
    },
    {
      question: 'How are versions handled?',
      answer: 'Angles, styles, and storyboards use version tracking. Regenerating creates a new version with Previous/Next controls. Content refinements also create versions with comparison views. You can switch between versions and mark any as current.'
    },
    {
      question: 'Is my data secure?',
      answer: 'Yes. All data is stored in Supabase with Row Level Security (RLS) ensuring you can only access your own content. Authentication is handled securely through Supabase Auth. We never share your House Lens or content outputs with third parties.'
    },
    {
      question: 'What should I do if content generation fails?',
      answer: 'If generation fails (usually due to AI timeout or JSON parsing errors), simply click "Try Again" or "Regenerate". The system will retry with the same inputs. If issues persist, try with a different article or contact support.'
    },
  ]

  const gettingStarted = [
    {
      step: 1,
      title: 'Create Your First House Lens',
      description: 'Go to Dashboard → House Lens → Create New. Answer questions about your brand voice, audience, and editorial style, or upload 2-3 sample articles for AI to infer your style.',
      link: '/dashboard/lens'
    },
    {
      step: 2,
      title: 'Browse Verified Articles',
      description: 'Visit Dashboard → Articles to explore curated news articles from trusted sources. Use filters to find stories relevant to your audience and topics.',
      link: '/dashboard/articles'
    },
    {
      step: 3,
      title: 'Start Your First Content Run',
      description: 'Click Dashboard → Create to launch the content wizard. Select an article, choose your lens and format, then let AI generate angles, styles, and storyboards.',
      link: '/dashboard/create'
    },
    {
      step: 4,
      title: 'Review and Refine',
      description: 'In Steps 4-6, review AI-generated angles, styles, and storyboards. Use the Edit button to customize any section. In Step 7, generate content and use refinement presets to polish it.',
      link: '/dashboard/create'
    },
    {
      step: 5,
      title: 'Access Your Content',
      description: 'Find all completed content in Dashboard → History. Copy final content to your clipboard and paste into your publishing platform (WordPress, TikTok, Twitter, etc.).',
      link: '/dashboard/history'
    },
  ]

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          Help & Documentation
        </h1>
        <p className="text-neutral-600">
          Everything you need to know about using Publisher Lens
        </p>
      </div>

      {/* Getting Started */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-8 mb-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
            <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-neutral-900">Getting Started</h2>
        </div>

        <div className="space-y-6">
          {gettingStarted.map((item) => (
            <div key={item.step} className="flex gap-4">
              <div className="flex-shrink-0 w-10 h-10 rounded-full bg-primary text-white flex items-center justify-center font-bold text-lg">
                {item.step}
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-bold text-neutral-900 mb-2">{item.title}</h3>
                <p className="text-neutral-700 mb-3">{item.description}</p>
                <Link
                  href={item.link}
                  className="inline-flex items-center gap-2 text-primary hover:text-primary/80 font-semibold text-sm transition-colors"
                >
                  Go to {item.title.includes('Articles') ? 'Articles' : item.title.includes('Lens') ? 'House Lens' : item.title.includes('History') ? 'History' : 'Create'}
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* FAQ */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-8 mb-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
            <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-neutral-900">Frequently Asked Questions</h2>
        </div>

        <div className="space-y-6">
          {faqs.map((faq, index) => (
            <details key={index} className="group">
              <summary className="flex items-start gap-3 cursor-pointer list-none">
                <svg className="w-5 h-5 text-primary flex-shrink-0 mt-0.5 transition-transform group-open:rotate-90" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
                <div className="flex-1">
                  <h3 className="font-bold text-neutral-900 mb-2">{faq.question}</h3>
                  <div className="group-open:block hidden">
                    <p className="text-neutral-700 leading-relaxed">{faq.answer}</p>
                  </div>
                </div>
              </summary>
            </details>
          ))}
        </div>
      </div>

      {/* Support */}
      <div className="bg-gradient-to-br from-primary/5 to-primary/10 border border-primary/20 rounded-2xl p-8">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 rounded-xl bg-primary text-white flex items-center justify-center">
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-neutral-900">Need More Help?</h2>
        </div>
        <p className="text-neutral-700 mb-6">
          Can't find what you're looking for? Our support team is here to help you get the most out of Publisher Lens.
        </p>
        <div className="flex flex-col sm:flex-row gap-4">
          <a
            href="mailto:support@publisherlens.com"
            className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-primary text-white rounded-xl font-semibold hover:bg-primary/90 transition-all"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
            Email Support
          </a>
          <a
            href="https://github.com/yourusername/publisher-lens/issues"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-white border-2 border-neutral-200 text-neutral-700 rounded-xl font-semibold hover:border-primary hover:text-primary transition-all"
          >
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
              <path fillRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" clipRule="evenodd" />
            </svg>
            Report Issue
          </a>
        </div>
      </div>
    </div>
  )
}
