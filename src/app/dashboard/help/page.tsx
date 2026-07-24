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
      question: 'How do I generate an AI video?',
      answer: 'Go to AI Videos from the sidebar. Enter a text prompt describing the video you want — be specific about the scene, lighting, camera angle, and subject. Choose your resolution (720p or 1080p), then click Generate. Videos take 1–3 minutes to process. You can generate up to 2 videos at a time.'
    },
    {
      question: 'How do I generate an AI image?',
      answer: 'Go to AI Images from the sidebar. Enter a text prompt and choose your image size. You can generate 1–4 images per batch. Use negative prompts to exclude unwanted elements, and upload a reference image to guide the style. Generated images can also be used as references for video generation.'
    },
    {
      question: 'What are credits and how do they work?',
      answer: 'Credits are the currency for all content generation on A47 Media Workbench. Every generation — videos, images, text, audio, and graphics — costs credits. Your credit balance is shown in the header. When you run low, you can purchase more from Settings → Billing.'
    },
    {
      question: 'How much do videos and images cost?',
      answer: 'AI Video: 1 credit per second at 720p, 2 credits per second at 1080p (e.g., a 5-second 720p video costs 5 credits). AI Image: 1 credit per image. Content workflow outputs: text = 1 credit, graphic = 5 credits, audio = 10 credits, video = 30 credits.'
    },
    {
      question: 'How do I buy more credits?',
      answer: 'Go to Settings → Billing tab. Choose from five credit packages: Starter (60 credits, $15), Basic (300 credits, $60), Standard (600 credits, $110), Pro (1,800 credits, $310), or Enterprise (3,600 credits, $600). Payment is via Stripe and credits are added instantly.'
    },
    {
      question: 'What happens if my video or image generation fails?',
      answer: 'If a generation fails, your credits are automatically refunded. You\'ll see the refund in your transaction history under Settings → Billing. Simply try again with the same or a modified prompt.'
    },
    {
      question: 'What video resolution and duration options are available?',
      answer: 'Videos can be generated at 720p (1 credit/second) or 1080p (2 credits/second). Duration ranges from 4 to 12 seconds. You can generate 1–4 videos per batch to experiment with different results.'
    },
    {
      question: 'Can I use AI images as reference for video generation?',
      answer: 'Yes! In AI Images, click on a completed image and select "Use as Reference". This sets it as the reference image for your next generation. You can also use reference images in AI Videos to guide the visual style.'
    },
    {
      question: 'How do I create an AI avatar video?',
      answer: 'Go to AI Avatars from the sidebar. Choose an avatar source — a stock preset, a generated portrait, or your own uploaded photo (uploads need a consent attestation) — write the script, pick a voice, and generate. The result is a 9:16 talking-avatar video, voiced by ElevenLabs. Uploaded photos are automatically cropped to 9:16.'
    },
    {
      question: 'What is Story Studio?',
      answer: 'Story Studio turns an idea into a multi-scene short video: idea → beats → scenes → references → shots → a stitched episode. Pick a genre, visual style, aspect ratio, and language up front; the studio generates keyframes and renders each shot, then hands you an assembly prompt you can run locally with ffmpeg. Work in either the step-by-step Wizard or the node Canvas.'
    },
    {
      question: 'What are Reels?',
      answer: 'Reels turns a script or URL into a finished 9:16 short — a UGC-style presenter ad, a faceless voiceover reel, or a paper-collage news explainer. The reel is assembled locally via an ffmpeg handover; no server render is needed.'
    },
    {
      question: 'Tips for creating great AI videos',
      answer: 'Be specific in your prompt — describe the scene, subject, lighting, camera angle, and mood. Use short, clear sentences. Experiment with different prompts and compare results. Use AI Images to create reference visuals first, then use them to guide video generation. Generate multiple variations and pick the best one.'
    },
    {
      question: 'Is my data secure?',
      answer: 'Yes. All data is stored securely with Row Level Security (RLS) ensuring you can only access your own content. Authentication is handled securely through Supabase Auth. We never share your content or data with third parties.'
    },
  ]

  const gettingStarted = [
    {
      step: 1,
      title: 'Generate Your First AI Video',
      description: 'Go to AI Videos from the sidebar. Type a descriptive prompt for your video — include details about the scene, subject, lighting, and camera angle. Choose 720p or 1080p resolution and click Generate.',
      link: '/dashboard/ai-videos'
    },
    {
      step: 2,
      title: 'Create AI Images',
      description: 'Go to AI Images to generate reference visuals or standalone images. Use negative prompts to refine results and upload reference images to guide the style.',
      link: '/dashboard/ai-images'
    },
    {
      step: 3,
      title: 'Make an AI Avatar',
      description: 'Go to AI Avatars to turn a script into a 9:16 talking-avatar video. Choose a stock preset, a generated portrait, or upload your own photo, then pick a voice and generate.',
      link: '/dashboard/ai-avatars'
    },
    {
      step: 4,
      title: 'Build a Story in Story Studio',
      description: 'Go to Story Studio to develop an idea into a multi-scene short — beats, scenes, references, shots, and a stitched episode. Pick a genre, visual style, and aspect ratio, then generate.',
      link: '/dashboard/story-studio'
    },
    {
      step: 5,
      title: 'Produce a Reel',
      description: 'Go to Reels to turn a script or URL into a finished 9:16 short — a presenter ad, a faceless voiceover reel, or a paper-collage explainer, assembled locally with ffmpeg.',
      link: '/dashboard/reels'
    },
    {
      step: 6,
      title: 'Manage Your Credits',
      description: 'Your credit balance is shown in the header. Track usage in Settings → Billing. Purchase more credits when you need them — packages start at $15 for 60 credits.',
      link: '/dashboard/settings'
    },
  ]

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-foreground mb-2">
          Help & Documentation
        </h1>
        <p className="text-muted-foreground">
          Everything you need to know about using A47 Media Workbench
        </p>
      </div>

      {/* Getting Started */}
      <div className="rounded-lg border bg-card p-8 mb-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
            <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-foreground">Getting Started</h2>
        </div>

        <div className="space-y-6">
          {gettingStarted.map((item) => (
            <div key={item.step} className="flex gap-4">
              <div className="flex-shrink-0 w-10 h-10 rounded-full bg-primary text-white flex items-center justify-center font-bold text-lg">
                {item.step}
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-bold text-foreground mb-2">{item.title}</h3>
                <p className="text-foreground mb-3">{item.description}</p>
                <Link
                  href={item.link}
                  className="inline-flex items-center gap-2 text-primary hover:text-primary/80 font-semibold text-sm transition-colors"
                >
                  Get Started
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
      <div className="rounded-lg border bg-card p-8 mb-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
            <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-foreground">Frequently Asked Questions</h2>
        </div>

        <div className="space-y-6">
          {faqs.map((faq, index) => (
            <details key={index} className="group">
              <summary className="flex items-start gap-3 cursor-pointer list-none">
                <svg className="w-5 h-5 text-primary flex-shrink-0 mt-0.5 transition-transform group-open:rotate-90" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
                <div className="flex-1">
                  <h3 className="font-bold text-foreground mb-2">{faq.question}</h3>
                  <div className="group-open:block hidden">
                    <p className="text-foreground leading-relaxed">{faq.answer}</p>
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
          <h2 className="text-2xl font-bold text-foreground">Need More Help?</h2>
        </div>
        <p className="text-foreground mb-6">
          Can't find what you're looking for? Our support team is here to help you get the most out of A47 Media Workbench.
        </p>
        <div className="flex flex-col sm:flex-row gap-4">
          <a
            href="mailto:support@a47media.com"
            className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-primary text-white rounded-xl font-semibold hover:bg-primary/90 transition-all"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
            Email Support
          </a>
        </div>
      </div>
    </div>
  )
}
