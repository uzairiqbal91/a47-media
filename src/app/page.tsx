'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import {
  Eye,
  Library,
  Layers,
  Activity,
  Check,
  Globe,
  Sparkles,
  Upload,
} from 'lucide-react'
import { motion, AnimatePresence } from 'motion/react'

export default function HomePage() {
  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 768)
    checkMobile()
    window.addEventListener('resize', checkMobile)
    return () => window.removeEventListener('resize', checkMobile)
  }, [])

  // Navbar scroll effect
  useEffect(() => {
    const handleScroll = () => {
      const nav = document.querySelector('.nav-header')
      if (nav) {
        if (window.scrollY > 20) {
          nav.classList.add('bg-background/90', 'backdrop-blur-md', 'shadow-sm', 'py-3')
          nav.classList.remove('py-5', 'bg-transparent')
        } else {
          nav.classList.add('py-5', 'bg-transparent')
          nav.classList.remove('bg-background/90', 'backdrop-blur-md', 'shadow-sm', 'py-3')
        }
      }
    }
    window.addEventListener('scroll', handleScroll)
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  const features = useMemo(() => [
    {
      icon: Eye,
      title: 'House Lens System',
      desc: 'Your brand voice, target audience, tone, and editorial perspective—captured once, applied everywhere.',
    },
    {
      icon: Library,
      title: 'Unified Library',
      desc: 'Sources and generated content in one place. No hunting through separate tabs.',
    },
    {
      icon: Layers,
      title: 'Multi-Format Output',
      desc: 'Video scripts, podcast outlines, articles, and carousel graphics—from a single source.',
    },
    {
      icon: Activity,
      title: 'Your Pipeline, Visible',
      desc: "See what's in progress and what's complete. Always know where you left off.",
    },
  ], [])

  const [activeFeature, setActiveFeature] = useState(0)

  useEffect(() => {
    if (!isMobile) return
    const interval = setInterval(() => {
      setActiveFeature((prev) => (prev + 1) % features.length)
    }, 4000)
    return () => clearInterval(interval)
  }, [isMobile, features.length])

  return (
    <div className="min-h-screen bg-background font-['Montserrat',sans-serif] text-foreground overflow-hidden">
      {/* Navbar */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-transparent py-5 nav-header transition-all duration-300">
        <div className="container mx-auto px-4 md:px-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 bg-primary rounded flex items-center justify-center text-white">
              <span className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg">A47</span>
            </div>
            <span className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-xl tracking-tight hidden sm:block">
              Media Workbench
            </span>
          </div>

<div className="flex items-center gap-6">
  <Link
    href="/privacy-policy"
    className="text-sm font-semibold text-gray-500 hover:text-[#FF3C51] transition-colors hidden md:block"
  >
    Privacy Policy
  </Link>
  <Link
    href="/terms-of-service"
    className="text-sm font-semibold text-gray-500 hover:text-[#FF3C51] transition-colors hidden md:block"
  >
    Terms of Service
  </Link>
  <Link
    href="/auth/sign-up"
    className="text-sm font-semibold hover:text-[#FF3C51] transition-colors"
  >
    SIGN IN
  </Link>
</div>
          <div className="flex items-center gap-6">
            <Link
              href="/auth/login"
              className="text-sm font-semibold hover:text-primary transition-colors"
            >
              SIGN IN
            </Link>
            <Link href="/auth/sign-up">
              <Button className="bg-primary hover:bg-primary/85 text-white rounded-full px-6 h-10 font-semibold shadow-md shadow-primary/20">
                Get Started
              </Button>
            </Link>
          </div>
        </div>
      </nav>

      {/* Hero Section */}
      <section className="min-h-[98vh] flex flex-col justify-center pt-40 pb-16 md:pt-52 md:pb-20 px-4 relative">
        <div className="container mx-auto max-w-5xl text-center space-y-6">
          <h1 className="text-4xl sm:text-7xl lg:text-8xl font-['Saira_Semi_Condensed',sans-serif] font-bold leading-[0.9] tracking-tight flex flex-col items-center gap-0">
            <div className="flex flex-nowrap justify-center whitespace-nowrap">
              Transform&nbsp;news&nbsp;into
            </div>
            <div className="flex flex-nowrap justify-center whitespace-nowrap text-primary text-[1.4em] sm:text-[1em]">
              Your&nbsp;Content
            </div>
          </h1>
          <div className="space-y-8">
            <p className="text-base md:text-2xl text-gray-600 max-w-2xl mx-auto leading-normal">
              A calm, focused workspace that converts verified news into
              publish-ready video, audio, text, and graphics—all in your
              authentic brand voice.
            </p>
            <div className="flex justify-center relative z-20">
              <Link href="/auth/sign-up">
                <Button className="bg-primary hover:bg-primary/85 text-white rounded-full px-6 h-12 text-base md:px-10 md:h-14 md:text-lg font-semibold shadow-xl shadow-primary/20 hover:shadow-primary/30 transition-all hover:-translate-y-1">
                  Start Creating For Free
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Philosophy Quote */}
      <section className="py-32 px-4 bg-secondary text-white overflow-hidden">
        <div className="container mx-auto max-w-4xl relative text-center z-10">
          <p className="text-sm font-bold text-primary uppercase tracking-[0.2em] mb-8">
            Our design philosophy
          </p>
          <p className="text-2xl md:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-medium leading-relaxed text-white">
            &ldquo;True simplicity is derived from so much more than just the absence
            of clutter. It&rsquo;s about bringing order to complexity.&rdquo;
          </p>
        </div>
      </section>

      {/* Workflow Steps */}
      <section className="py-20 md:py-32 px-4 bg-muted/30">
        <div className="container mx-auto max-w-6xl">
          <div className="text-center mb-16 space-y-4">
            <h2 className="text-3xl md:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold">
              A focused workflow
            </h2>
            <p className="text-muted-foreground max-w-xl mx-auto">
              From source to published content, every step is intentional
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-8 relative">
            {/* Connecting Line (Desktop) */}
            <div className="hidden md:block absolute top-12 left-[12.5%] right-[12.5%] h-px bg-border -z-10" />

            {[
              { step: 1, title: 'Define Your Lens', desc: 'Capture your brand voice, audience, and editorial perspective', icon: Eye },
              { step: 2, title: 'Choose a Source', desc: 'Browse trending news and select what matters to your audience', icon: Globe },
              { step: 3, title: 'Shape the Story', desc: 'AI generates angles and styles that match your unique perspective', icon: Sparkles },
              { step: 4, title: 'Publish', desc: 'Get production-ready video, audio, text, or graphics', icon: Upload },
            ].map((item) => (
              <div key={item.step} className="flex flex-col items-center text-center group">
                <div className="w-24 h-24 bg-card rounded-full flex items-center justify-center mb-6 shadow-sm border border-border group-hover:border-primary/30 transition-colors relative z-10">
                  <div className="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center text-primary font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg">
                    {item.step}
                  </div>
                </div>
                <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg mb-2">
                  {item.title}
                </h3>
                <p className="text-sm text-muted-foreground leading-relaxed px-2">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features Split Section */}
      <section className="py-20 md:py-32 px-4">
        <div className="container mx-auto max-w-6xl">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-20 items-center">
            {/* Left Content */}
            <div className="space-y-10 w-full">
              <div className="space-y-4 text-center lg:text-left">
                <h2 className="text-3xl md:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold">
                  Built for publishers who value clarity
                </h2>
              </div>

              {/* Mobile Carousel View */}
              <div className="block lg:hidden">
                <div className="flex flex-col items-center">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeFeature}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.3 }}
                      className="text-center min-h-[140px] flex flex-col items-center px-4"
                    >
                      <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-xl mb-3 text-foreground">
                        {features[activeFeature].title}
                      </h3>
                      <p className="text-muted-foreground leading-relaxed max-w-sm">
                        {features[activeFeature].desc}
                      </p>
                    </motion.div>
                  </AnimatePresence>

                  {/* Icons Pagination */}
                  <div className="flex gap-4 mt-8">
                    {features.map((feature, i) => (
                      <button
                        key={i}
                        onClick={() => setActiveFeature(i)}
                        className={`w-12 h-12 rounded-full flex items-center justify-center transition-all duration-300 ${
                          i === activeFeature
                            ? 'bg-primary text-primary-foreground scale-110 shadow-lg shadow-primary/20'
                            : 'bg-muted text-muted-foreground hover:bg-muted/80'
                        }`}
                      >
                        <feature.icon className="w-5 h-5" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Desktop List View */}
              <div className="hidden lg:block space-y-8">
                {features.map((feature, i) => (
                  <div key={i} className="flex gap-4">
                    <div className="flex-shrink-0 w-10 h-10 bg-muted rounded-lg flex items-center justify-center text-foreground">
                      <feature.icon className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg mb-1">
                        {feature.title}
                      </h3>
                      <p className="text-sm text-muted-foreground leading-relaxed">
                        {feature.desc}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Mockup */}
            <div className="bg-muted/10 p-6 md:p-8 rounded-2xl border border-border shadow-xl shadow-black/5 hidden lg:block">
              <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
                <div className="p-6 border-b border-border">
                  <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg">
                    Your Pipeline
                  </h3>
                </div>
                <div className="divide-y divide-border">
                  {[
                    { title: 'Tech layoffs reshape AI hiring landscape', step: 'Step 5 of 7: Selecting Style', status: 'pending' },
                    { title: 'Central banks signal policy shift', step: 'Step 6 of 7: Reviewing Storyboard', status: 'pending' },
                    { title: 'Climate summit outcomes analysis', step: 'Video Script \u2022 Completed', status: 'done' },
                    { title: 'Startup funding trends Q4 2026', step: 'Instagram Carousel \u2022 Completed', status: 'done' },
                  ].map((item, i) => (
                    <div key={i} className="p-4 flex items-center gap-4 hover:bg-muted/50 transition-colors">
                      <div className={`w-2 h-2 rounded-full flex-shrink-0 ${item.status === 'done' ? 'bg-[#10B981]' : 'bg-[#F59E0B]'}`} />
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm truncate text-foreground">{item.title}</p>
                        <p className="text-xs text-muted-foreground truncate mt-0.5">{item.step}</p>
                      </div>
                      {item.status === 'done' && <Check className="w-4 h-4 text-[#10B981]" />}
                    </div>
                  ))}
                </div>
                <div className="p-4 bg-muted/50 text-center">
                  <span className="text-xs text-muted-foreground font-medium">
                    Your content pipeline at a glance
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Navigation Philosophy */}
      <section className="py-32 md:py-48 px-4 bg-muted/30">
        <div className="container mx-auto max-w-4xl text-center space-y-12">
          <h2 className="text-3xl md:text-5xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
            Clarity over clutter.
          </h2>

          <div className="flex flex-wrap justify-center gap-3 md:gap-4">
            {['Dashboard', 'Create', 'Library', 'House Lens', 'Templates'].map((item) => (
              <div
                key={item}
                className="px-6 py-3 bg-card rounded-full border border-border shadow-sm text-foreground font-semibold text-sm md:text-base hover:border-primary/30 transition-colors cursor-default"
              >
                {item}
              </div>
            ))}
          </div>

          <p className="text-lg text-muted-foreground max-w-xl mx-auto font-medium">
            Everything you need. Nothing you don&rsquo;t.
          </p>

          <div className="flex items-center justify-center gap-6 md:gap-10 pt-4">
            {['Focused', 'Intentional', 'Calm'].map((tag) => (
              <div key={tag} className="flex items-center gap-3">
                <div className="w-2 h-2 rounded-full bg-primary" />
                <span className="text-base font-semibold text-foreground tracking-wide">{tag}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA Footer */}
      <section className="min-h-[85vh] px-4 bg-secondary text-white text-center flex flex-col items-center justify-center relative">
        <div className="container mx-auto max-w-3xl flex flex-col items-center gap-8">
          <h2 className="text-4xl md:text-6xl font-['Saira_Semi_Condensed',sans-serif] font-bold leading-tight">
            Simplify Media Workflow
          </h2>
          <p className="text-xl text-[#DDE0E3] max-w-2xl mx-auto leading-relaxed">
            Join the new generation of publishers using one powerful workbench
            to transform news into content.
          </p>
          <div className="pt-2">
            <Link href="/auth/sign-up">
              <Button className="bg-primary hover:bg-primary/85 text-white rounded-full px-12 h-16 text-lg font-semibold shadow-lg shadow-primary/20 transition-all hover:scale-105">
                Get Started
              </Button>
            </Link>
          </div>
        </div>
      </section>

      {/* Bottom Bar */}
      <footer className="py-8 bg-black text-gray-400 text-xs">
        <div className="container mx-auto px-4 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-primary rounded flex items-center justify-center text-white text-[10px]">
              <span className="font-['Saira_Semi_Condensed',sans-serif] font-bold">A47</span>
            </div>
            <span className="font-bold text-white">Media Workbench</span>
          </div>
          <div className="flex items-center gap-6">
            <span className="hover:text-white transition-colors cursor-pointer">Privacy Policy</span>
            <span className="hover:text-white transition-colors cursor-pointer">Terms of Service</span>
          </div>
          <p>&copy; 2026 A47 Media Workbench. All rights reserved.</p>
        </div>
      </footer>
    </div>
  )
}
