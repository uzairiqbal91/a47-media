'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { motion } from 'motion/react'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'

const entries = [
  {
    time: '12:00',
    term: 'Editorial Judgment',
    explanation: 'Our editors reviewed this page and decided it didn\'t meet our standards.',
  },
  {
    time: '12:01',
    term: 'Source Verification',
    explanation: 'We couldn\'t verify this page with two independent sources.',
  },
  {
    time: '12:02',
    term: 'Breaking News',
    explanation: 'This page was interrupted by a developing story. Please stand by.',
  },
  {
    time: '12:03',
    term: 'Buried the Lede',
    explanation: 'The page you wanted is probably here somewhere, buried below the fold.',
  },
  {
    time: '12:04',
    term: 'Off the Record',
    explanation: 'This page exists, but we can neither confirm nor deny its location.',
  },
  {
    time: '12:05',
    term: 'Retraction',
    explanation: 'This page has been retracted following new information. A correction will not follow.',
  },
  {
    time: '12:06',
    term: 'Deadline',
    explanation: 'This page was due at 5pm. It is now 5:01pm.',
  },
  {
    time: '12:07',
    term: 'Embargo',
    explanation: 'This page is under embargo until a date we\'re not at liberty to disclose.',
  },
  {
    time: '12:08',
    term: 'Kill Fee',
    explanation: 'This page was commissioned but never published. The author has been compensated.',
  },
  {
    time: '12:09',
    term: 'Fact Check',
    explanation: 'Our fact-checking desk has determined: this page is rated FALSE.',
  },
  {
    time: '12:10',
    term: 'Wire Service',
    explanation: 'AP, Reuters, and AFP all confirm: this page does not exist.',
  },
  {
    time: '12:11',
    term: 'Above the Fold',
    explanation: 'This page didn\'t make it above the fold. Or below it. Or anywhere, really.',
  },
]

export default function NotFound() {
  const [isLoggedIn, setIsLoggedIn] = useState<boolean | null>(null)

  useEffect(() => {
    const supabase = createClient()
    supabase.auth.getUser().then(({ data: { user } }) => {
      setIsLoggedIn(!!user)
    })
  }, [])

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Scrolling ticker bar */}
      <div className="bg-primary text-primary-foreground overflow-hidden whitespace-nowrap">
        <div className="animate-ticker inline-block py-2 text-sm font-semibold tracking-wider uppercase">
          <span className="mx-8">Breaking: Page not found</span>
          <span className="mx-8">Breaking: Page not found</span>
          <span className="mx-8">Breaking: Page not found</span>
          <span className="mx-8">Breaking: Page not found</span>
          <span className="mx-8">Breaking: Page not found</span>
          <span className="mx-8">Breaking: Page not found</span>
          <span className="mx-8">Breaking: Page not found</span>
          <span className="mx-8">Breaking: Page not found</span>
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 flex flex-col items-center px-4 sm:px-6 py-12 sm:py-20">
        <div className="w-full max-w-2xl">
          {/* Hero */}
          <motion.div
            className="text-center mb-10 sm:mb-14"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <h1 className="text-[8rem] sm:text-[10rem] leading-none font-display font-bold text-primary tracking-tight">
              404
            </h1>
            <p className="text-lg sm:text-xl text-muted-foreground font-sans mt-2">
              We asked the newsroom why.
            </p>
          </motion.div>

          {/* Separator */}
          <div className="border-t border-primary/20 mb-8 sm:mb-10" />

          {/* Entries */}
          <div className="space-y-6 sm:space-y-7">
            {entries.map((entry, i) => (
              <motion.div
                key={entry.term}
                className="flex gap-4 sm:gap-5"
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.35, delay: 0.15 + i * 0.08 }}
              >
                {/* Timestamp */}
                <div className="flex items-start gap-2 shrink-0 pt-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary mt-1.5 shrink-0" />
                  <span className="text-xs text-muted-foreground font-mono tabular-nums w-10">
                    {entry.time}
                  </span>
                </div>

                {/* Content */}
                <div>
                  <h2 className="font-display font-semibold text-foreground uppercase tracking-wide text-sm sm:text-base">
                    {entry.term}
                  </h2>
                  <p className="text-muted-foreground text-sm sm:text-[0.935rem] leading-relaxed mt-0.5">
                    {entry.explanation}
                  </p>
                </div>
              </motion.div>
            ))}
          </div>

          {/* Separator */}
          <div className="border-t border-primary/20 mt-10 sm:mt-12 mb-8 sm:mb-10" />

          {/* Navigation CTAs */}
          <motion.div
            className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4, delay: 1.2 }}
          >
            {isLoggedIn === null ? (
              <div className="h-10" />
            ) : isLoggedIn ? (
              <>
                <Button asChild>
                  <Link href="/dashboard">Go to Dashboard</Link>
                </Button>
                <Button variant="outline" asChild>
                  <Link href="/dashboard/create">Create Content</Link>
                </Button>
              </>
            ) : (
              <>
                <Button asChild>
                  <Link href="/auth/login">Log In</Link>
                </Button>
                <Button variant="outline" asChild>
                  <Link href="/auth/sign-up">Sign Up</Link>
                </Button>
              </>
            )}
          </motion.div>
        </div>
      </div>
    </div>
  )
}
