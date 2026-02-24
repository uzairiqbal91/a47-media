'use client'

import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import Link from 'next/link'
import {
  Eye,
  Library,
  Layers,
  Activity,
  Check,
  Globe,
  Sparkles,
  Upload,
  Zap,
  Command,
  Hexagon,
  Cpu,
} from 'lucide-react'
import { motion, AnimatePresence } from 'motion/react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'
import Lenis from 'lenis'

gsap.registerPlugin(ScrollTrigger)

// ---------- helpers ----------

const SplitText = ({
  children,
  className,
}: {
  children: string
  className?: string
}) => (
  <span className={`inline-block whitespace-nowrap ${className ?? ''}`}>
    {children.split('').map((char, i) => (
      <span key={i} className="hero-char inline-block opacity-0">
        {char === ' ' ? '\u00A0' : char}
      </span>
    ))}
  </span>
)

const PILL_MESSAGES: Record<string, string> = {
  Audio: 'Enhance your soundscapes',
  Carousels: 'Tell stories, slide by slide',
  'Quote Cards': 'Make words memorable',
  'Single-Page Carousel': 'Focus on the key message',
  Graphics: 'Visuals that pop',
  'Podcast Multi-Host': 'Balance multiple voices',
  'Podcast Single-Host': 'Amplify your solo voice',
  'Short Audio': 'Bite-sized sound bites',
  Infographic: 'Data made beautiful',
  'Blog Post': 'Long-form simplified',
  'Short Post': 'Quick updates, big impact',
  'LinkedIn Post': 'Professional polish',
  Newsletter: 'Direct to inbox',
  'Tweet Thread': 'Unspool your thoughts',
  'Short Tweet': 'Concise and powerful',
  '< 30s Video': 'Capture attention fast',
  '> 30s Video': 'Deep dive engagement',
  'Long Form Video': 'Cinema quality storytelling',
}

// ---------- component ----------

export default function HomePage() {
  const [scrolled, setScrolled] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const heroRef = useRef<HTMLDivElement>(null)
  const ctaButtonRef = useRef<HTMLAnchorElement>(null)
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // ---- Lenis smooth scroll + navbar scroll effect ----
  useEffect(() => {
    const lenis = new Lenis({
      duration: 1.5,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: 'vertical',
      gestureOrientation: 'vertical',
      smoothWheel: true,
      touchMultiplier: 2,
    })

    function raf(time: number) {
      lenis.raf(time)
      requestAnimationFrame(raf)
    }
    requestAnimationFrame(raf)

    const handleScroll = () => {
      const nav = document.querySelector('.nav-header')
      if (nav) {
        if (window.scrollY > 20) {
          nav.classList.add('bg-white/90', 'backdrop-blur-md', 'shadow-sm', 'py-3')
          nav.classList.remove('py-5', 'bg-transparent')
        } else {
          nav.classList.add('py-5', 'bg-transparent')
          nav.classList.remove('bg-white/90', 'backdrop-blur-md', 'shadow-sm', 'py-3')
        }
      }
      setScrolled(window.scrollY > 20)
    }
    window.addEventListener('scroll', handleScroll)

    return () => {
      lenis.destroy()
      window.removeEventListener('scroll', handleScroll)
    }
  }, [])

  // ---- Mobile detection ----
  const [isHovered, setIsHovered] = useState(false)
  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  // ---- Gyroscope (mobile tilt) ----
  const [gyro, setGyro] = useState({ x: 0, y: 0 })

  useEffect(() => {
    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (e.gamma !== null && e.beta !== null) {
        const x = Math.min(Math.max(e.gamma, -45), 45) * 3
        const y = Math.min(Math.max(e.beta - 45, -45), 45) * 3
        setGyro({ x, y })
      }
    }
    if (typeof window !== 'undefined' && window.DeviceOrientationEvent) {
      window.addEventListener('deviceorientation', handleOrientation)
    }
    return () => {
      if (typeof window !== 'undefined' && window.DeviceOrientationEvent) {
        window.removeEventListener('deviceorientation', handleOrientation)
      }
    }
  }, [])

  // ---- Content-type pill data ----
  const allItems = useMemo(
    () => [
      'Audio',
      'Carousels',
      'Quote Cards',
      'Single-Page Carousel',
      'Graphics',
      'Podcast Multi-Host',
      'Podcast Single-Host',
      'Short Audio',
      'Infographic',
      'Blog Post',
      'Short Post',
      'LinkedIn Post',
      'Newsletter',
      'Tweet Thread',
      'Short Tweet',
      '< 30s Video',
      '> 30s Video',
      'Long Form Video',
    ],
    [],
  )

  const features = useMemo(
    () => [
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
    ],
    [],
  )

  const [activeFeature, setActiveFeature] = useState(0)
  const [hoveredPillId, setHoveredPillId] = useState<string | null>(null)
  const [draggedPillId, setDraggedPillId] = useState<string | null>(null)
  const [droppedPillMessage, setDroppedPillMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!isMobile) return
    const interval = setInterval(() => {
      setActiveFeature((prev) => (prev + 1) % features.length)
    }, 4000)
    return () => clearInterval(interval)
  }, [isMobile, features.length])

  // ---- Pill generation logic ----
  interface PillItem {
    id: string
    text: string
    x: number
    y: number
    rotation: number
    scale: number
    opacity: number
    blur: number
    floatDuration: number
    floatY: number
  }

  const [pillItems, setPillItems] = useState<PillItem[]>([])

  const generateId = () => Math.random().toString(36).substr(2, 9)

  const createPill = useCallback(
    (text: string, mobile: boolean, index: number, total: number): PillItem => {
      const startAngle = -0.35
      const endAngle = Math.PI + 0.35
      const totalArc = endAngle - startAngle
      const globalAngleJitter = Math.random() * 0.4 - 0.2
      const baseAngle = startAngle + (index / total) * totalArc

      const angle = mobile
        ? Math.random() * Math.PI + (Math.random() > 0.5 ? 0 : Math.PI)
        : baseAngle + globalAngleJitter + (Math.random() * 0.5 - 0.25)

      const baseR = mobile ? 160 : 350
      const varR = mobile ? 40 : 200
      const radius = baseR + Math.random() * varR
      const yMult = mobile ? 0.8 : 0.3

      let x = Math.cos(angle) * radius
      let y = Math.sin(angle) * (radius * yMult)

      if (mobile) {
        if (Math.abs(x) < 150 && Math.abs(y) < 100) {
          if (Math.abs(x) > Math.abs(y)) {
            x = Math.sign(x) * (150 + Math.random() * 50)
          } else {
            y = Math.sign(y) * (100 + Math.random() * 50)
          }
        }
      }

      const scale = (mobile ? 0.6 : 0.7) + Math.random() * 0.5
      const blur = Math.random() > 0.5 ? 0 : Math.random() * 3

      return {
        id: generateId(),
        text,
        x,
        y,
        rotation: Math.random() * 30 - 15,
        scale,
        opacity: 0.5 + Math.random() * 0.5,
        blur,
        floatDuration: 3 + Math.random() * 2,
        floatY: Math.random() * 15 - 7.5,
      }
    },
    [],
  )

  const generatePills = useCallback(
    (mobile = false) => {
      const count = mobile ? 6 : 7
      const selectedItems = [...allItems].sort(() => Math.random() - 0.5).slice(0, count)
      return selectedItems.map((text, i) => createPill(text, mobile, i, count))
    },
    [allItems, createPill],
  )

  // Initial setup & mobile fill-up
  useEffect(() => {
    if (isMobile) {
      setPillItems([])
      setIsHovered(true)
      const maxPills = 6
      let currentCount = 0

      const spawnInterval = setInterval(() => {
        if (currentCount >= maxPills) {
          clearInterval(spawnInterval)
          return
        }
        setPillItems((prev) => {
          const currentTexts = new Set(prev.map((p) => p.text))
          const available = allItems.filter((t) => !currentTexts.has(t))
          const text =
            available[Math.floor(Math.random() * available.length)] || 'Content'
          const newPill = createPill(text, true, currentCount, maxPills)
          return [...prev, newPill]
        })
        currentCount++
      }, 300)

      return () => clearInterval(spawnInterval)
    } else {
      setPillItems(generatePills(false))
    }
  }, [isMobile, generatePills, allItems, createPill])

  // Pill pop & respawn (mobile)
  const handlePillTap = (id: string) => {
    if (!isMobile) return
    setPillItems((prev) => prev.filter((p) => p.id !== id))
    const delay = 900 + Math.random() * 400
    setTimeout(() => {
      setPillItems((prev) => {
        if (prev.length >= 6) return prev
        const currentTexts = new Set(prev.map((p) => p.text))
        const available = allItems.filter((t) => !currentTexts.has(t))
        const text =
          available[Math.floor(Math.random() * available.length)] || 'New Idea'
        const newPill = createPill(text, true, Math.floor(Math.random() * 6), 6)
        return [...prev, newPill]
      })
    }, delay)
  }

  // ---- GSAP master timeline ----
  useGSAP(
    () => {
      if (!containerRef.current) return

      const tl = gsap.timeline({ defaults: { ease: 'power3.out' }, delay: 0.3 })

      const chars1 = document.querySelectorAll('.hero-line-1 .hero-char')
      const chars2 = document.querySelectorAll('.hero-line-2 .hero-char')

      tl.fromTo(
        chars1,
        { filter: 'blur(12px)', opacity: 0, y: 10 },
        { filter: 'blur(0px)', opacity: 1, y: 0, duration: 1.0, stagger: 0.02, ease: 'power2.out' },
      )
        .fromTo(
          chars2,
          { filter: 'blur(12px)', opacity: 0, y: 10 },
          { filter: 'blur(0px)', opacity: 1, y: 0, duration: 1.0, stagger: 0.02, ease: 'power2.out' },
          '+=0.25',
        )
        .fromTo(
          '.hero-word',
          { opacity: 0, y: 10, filter: 'blur(4px)' },
          { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.8, stagger: 0.02, ease: 'power2.out' },
          '+=0.1',
        )
        .fromTo('.hero-cta', { opacity: 0, y: 15 }, { opacity: 1, y: 0, duration: 0.8 }, '+=0.1')
        .to('.nav-header', { autoAlpha: 1, y: 0, duration: 1, ease: 'power3.out' }, '+=0.1')

      // Workflow steps
      const steps = gsap.utils.toArray('.workflow-step')
      gsap.from(steps, {
        scrollTrigger: {
          trigger: '.workflow-section',
          start: 'top 70%',
          toggleActions: 'play reverse play reverse',
        },
        y: 50,
        opacity: 0,
        duration: 0.8,
        stagger: 0.2,
        ease: 'power2.out',
      })

      gsap.from('.connecting-line', {
        scrollTrigger: {
          trigger: '.workflow-section',
          start: 'top 70%',
          toggleActions: 'play reverse play reverse',
        },
        scaleX: 0,
        transformOrigin: 'left center',
        duration: 1.2,
        ease: 'power2.inOut',
      })

      // Features section
      gsap.from('.feature-left', {
        scrollTrigger: {
          trigger: '.features-section',
          start: 'top 70%',
          toggleActions: 'play reverse play reverse',
        },
        x: -30,
        opacity: 0,
        duration: 1,
        ease: 'power2.out',
      })

      gsap.from('.feature-right', {
        scrollTrigger: {
          trigger: '.features-section',
          start: 'top 70%',
          toggleActions: 'play reverse play reverse',
        },
        x: 30,
        opacity: 0,
        duration: 1,
        ease: 'power2.out',
        delay: 0.2,
      })

      // Navigation philosophy
      const navTl = gsap.timeline({
        scrollTrigger: {
          trigger: '.nav-philosophy-section',
          start: 'top 75%',
          toggleActions: 'play reverse play reverse',
        },
      })

      navTl
        .from('.nav-title', { y: 30, opacity: 0, duration: 0.8, ease: 'power2.out' })
        .from(
          '.nav-pill',
          { y: 20, opacity: 0, filter: 'blur(8px)', duration: 0.6, stagger: 0.1, ease: 'power2.out' },
          '-=0.4',
        )
        .from('.nav-desc', { y: 10, opacity: 0, duration: 0.6, ease: 'power2.out' }, '-=0.2')
        .from(
          '.nav-tag',
          { y: 15, opacity: 0, filter: 'blur(5px)', duration: 0.6, stagger: 0.15, ease: 'power2.out' },
          '-=0.2',
        )

      // CTA parallax
      gsap.fromTo(
        '.cta-content',
        { y: 350 },
        {
          y: -350,
          ease: 'none',
          scrollTrigger: {
            trigger: '.cta-section',
            start: 'top bottom',
            end: 'bottom top',
            scrub: true,
          },
        },
      )

      gsap.fromTo(
        '.cta-content',
        { opacity: 0, scale: 0.9 },
        {
          opacity: 1,
          scale: 1,
          duration: 0.8,
          ease: 'power2.out',
          scrollTrigger: {
            trigger: '.cta-section',
            start: 'top 75%',
            toggleActions: 'play reverse play reverse',
          },
        },
      )
    },
    { scope: containerRef },
  )

  // ---------- render ----------
  return (
    <div
      ref={containerRef}
      className="min-h-screen bg-gray-50 font-sans text-gray-900 selection:bg-transparent cursor-default overflow-hidden"
    >
      {/* Navbar */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-transparent py-5 opacity-0 invisible nav-header transition-all duration-300">
        <div className="container mx-auto px-4 md:px-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 bg-[#FF3C51] rounded flex items-center justify-center text-white">
              <span className="font-heading font-bold text-lg">A47</span>
            </div>
            <span className="font-heading font-bold text-xl tracking-tight hidden sm:block">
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
        </div>
      </nav>

      {/* Hero Section */}
      <section
        ref={heroRef}
        className="min-h-[98vh] flex flex-col justify-center pt-40 pb-16 md:pt-52 md:pb-20 px-4 relative"
      >
        <div className="container mx-auto max-w-5xl text-center space-y-6">
          <h1 className="text-4xl sm:text-7xl lg:text-8xl font-heading font-bold leading-[0.9] tracking-tight flex flex-col items-center gap-0">
            <div className="hero-line-1 flex flex-nowrap justify-center whitespace-nowrap">
              <SplitText>Transform</SplitText>
              <span className="w-2 sm:w-6" />
              <SplitText>news</SplitText>
              <span className="w-2 sm:w-6" />
              <SplitText>into</SplitText>
            </div>
            <div className="hero-line-2 flex flex-nowrap justify-center whitespace-nowrap text-[#FF3C51] text-[1.4em] sm:text-[1em]">
              <SplitText>Your</SplitText>
              <span className="w-2 sm:w-6" />
              <SplitText>Content</SplitText>
            </div>
          </h1>

          <div className="hero-content space-y-8">
            <p className="text-base md:text-2xl text-gray-600 max-w-2xl mx-auto leading-normal">
              {'A calm, focused workspace that converts verified news into publish-ready video, audio, text, and graphics—all in your authentic brand voice.'
                .split(' ')
                .map((word, i) => (
                  <span key={i} className="hero-word inline-block mr-[0.25em] opacity-0">
                    {word}
                  </span>
                ))}
            </p>

            <div
              className="hero-cta opacity-0 flex justify-center relative z-20"
              onMouseEnter={() => {
                if (isMobile) return
                if (hoverTimeoutRef.current) {
                  clearTimeout(hoverTimeoutRef.current)
                  hoverTimeoutRef.current = null
                }
                if (!isHovered) {
                  setPillItems(generatePills(false))
                  setIsHovered(true)
                }
              }}
              onMouseLeave={() => {
                if (isMobile) return
                hoverTimeoutRef.current = setTimeout(() => {
                  setIsHovered(false)
                }, 400)
              }}
            >
              {/* Floating Pills */}
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full h-full pointer-events-none -z-10">
                <AnimatePresence mode="popLayout">
                  {pillItems.map((item, i) => {
                    const isPillActive =
                      isHovered || isMobile || hoveredPillId === item.id || draggedPillId === item.id
                    const isInteracting = hoveredPillId === item.id || draggedPillId === item.id
                    const isDragging = draggedPillId === item.id

                    return (
                      <motion.div
                        key={item.id}
                        drag
                        onHoverStart={() => setHoveredPillId(item.id)}
                        onHoverEnd={() => setHoveredPillId(null)}
                        onDragStart={() => setDraggedPillId(item.id)}
                        onDragEnd={(_event, info) => {
                          setDraggedPillId(null)
                          if (ctaButtonRef.current && !isMobile) {
                            const btnRect = ctaButtonRef.current.getBoundingClientRect()
                            const { x, y } = info.point
                            if (
                              x >= btnRect.left - 40 &&
                              x <= btnRect.right + 40 &&
                              y >= btnRect.top - 40 &&
                              y <= btnRect.bottom + 40
                            ) {
                              const msg =
                                PILL_MESSAGES[item.text] || `Create content for ${item.text}`
                              setDroppedPillMessage(msg)
                              setTimeout(() => setDroppedPillMessage(null), 3000)
                              setPillItems((prev) => prev.filter((p) => p.id !== item.id))
                            }
                          }
                        }}
                        onTap={() => handlePillTap(item.id)}
                        initial={{
                          scale: 0,
                          opacity: 0,
                          x: isMobile ? item.x : 0,
                          y: isMobile ? item.y : 0,
                          rotate: 0,
                          filter: 'blur(0px)',
                        }}
                        animate={
                          isPillActive
                            ? {
                                scale: item.scale,
                                opacity: isInteracting ? 1 : item.opacity,
                                ...(isDragging
                                  ? {}
                                  : {
                                      x: isMobile ? item.x + gyro.x : item.x,
                                      y: isMobile ? item.y + gyro.y : item.y,
                                    }),
                                rotate: item.rotation,
                                filter: isInteracting
                                  ? 'blur(0px)'
                                  : `blur(${item.blur}px)`,
                                zIndex: isInteracting ? 50 : 1,
                              }
                            : {
                                scale: 0,
                                opacity: 0,
                                x: isMobile ? item.x : 0,
                                y: isMobile ? item.y : 0,
                                rotate: 0,
                                filter: 'blur(0px)',
                                zIndex: 1,
                              }
                        }
                        exit={
                          isMobile
                            ? {
                                scale: 1.5,
                                opacity: 0,
                                filter: 'blur(8px)',
                                transition: { duration: 0.3, ease: 'backIn' },
                              }
                            : {
                                scale: 0,
                                opacity: 0,
                                filter: 'blur(10px)',
                                transition: { duration: 0.5 },
                              }
                        }
                        transition={{
                          duration: 0.6,
                          delay: isHovered && !isMobile ? i * 0.02 : 0,
                          ease: [0.23, 1, 0.32, 1],
                        }}
                        className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap cursor-grab active:cursor-grabbing pointer-events-auto"
                      >
                        <motion.div
                          animate={
                            isPillActive ? { y: [0, item.floatY, 0] } : {}
                          }
                          transition={{
                            duration: item.floatDuration,
                            repeat: Infinity,
                            ease: 'easeInOut',
                            repeatType: 'reverse',
                          }}
                        >
                          <div className="bg-white/90 backdrop-blur-sm border border-gray-200 shadow-sm px-4 py-2 md:px-5 md:py-2.5 rounded-full text-xs md:text-sm font-medium text-gray-500 hover:text-[#FF3C51] hover:border-[#FF3C51]/30 transition-colors select-none">
                            {item.text}
                          </div>
                        </motion.div>
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              </div>

              <Link
                ref={ctaButtonRef}
                href="/auth/sign-up"
                className="inline-flex items-center justify-center bg-[#FF3C51] hover:bg-[#E7000B] text-white rounded-full px-6 h-12 text-base md:px-10 md:h-14 md:text-lg font-semibold shadow-xl shadow-[#FF3C51]/20 hover:shadow-[#FF3C51]/30 transition-all hover:-translate-y-1 relative z-20"
              >
                Start Creating For Free
              </Link>

              <div className="absolute top-full left-1/2 -translate-x-1/2 mt-4 z-10 pointer-events-none w-max">
                <AnimatePresence mode="wait">
                  {droppedPillMessage && (
                    <motion.div
                      initial={{ opacity: 0, y: -5, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 5, scale: 0.95 }}
                      transition={{ duration: 0.2 }}
                      className="bg-white/80 text-gray-500 text-xs font-medium px-4 py-1.5 rounded-full shadow-sm border border-gray-100 backdrop-blur-sm select-none"
                    >
                      {droppedPillMessage}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Client Logos Marquee */}
      <section className="py-20 bg-gray-100/50 border-y border-gray-100 overflow-hidden relative">
        <style>{`
          @keyframes marquee {
            from { transform: translateX(0%); }
            to { transform: translateX(-50%); }
          }
          .marquee-track {
            animation: marquee 80s linear infinite;
          }
          .marquee-track:hover {
            animation-play-state: paused;
          }
        `}</style>
        <div className="container mx-auto px-4 mb-12 text-center opacity-60">
          <p className="text-sm font-semibold uppercase tracking-widest text-gray-500 font-heading">
            Trusted by industry leaders
          </p>
        </div>

        <div className="w-full overflow-hidden relative">
          <div className="absolute inset-y-0 left-0 w-32 bg-gradient-to-r from-gray-50/80 to-transparent z-10 pointer-events-none" />
          <div className="absolute inset-y-0 right-0 w-32 bg-gradient-to-l from-gray-50/80 to-transparent z-10 pointer-events-none" />

          <div className="flex items-center gap-16 md:gap-32 w-max marquee-track">
            {[...Array(3)].map((_, i) => (
              <div key={i} className="flex items-center gap-16 md:gap-32 shrink-0">
                {[
                  { Icon: Globe, name: 'Global News' },
                  { Icon: Zap, name: 'FastMedia' },
                  { Icon: Layers, name: 'StackPress' },
                  { Icon: Command, name: 'Ctrl+V' },
                  { Icon: Activity, name: 'PulseNet' },
                  { Icon: Sparkles, name: 'StarCast' },
                  { Icon: Hexagon, name: 'Polygon' },
                  { Icon: Cpu, name: 'TechCore' },
                  { Icon: Library, name: 'Archive' },
                  { Icon: Eye, name: 'Visionary' },
                ].map(({ Icon, name }, j) => (
                  <div
                    key={`${i}-${j}`}
                    className="group flex items-center gap-4 grayscale opacity-40 hover:grayscale-0 hover:opacity-100 transition-all duration-500 ease-in-out cursor-pointer"
                  >
                    <div className="w-12 h-12 bg-white rounded-xl shadow-sm border border-gray-200 flex items-center justify-center group-hover:border-[#FF3C51]/30 group-hover:bg-[#FF3C51]/5 transition-all duration-500">
                      <Icon
                        className="w-6 h-6 text-gray-400 group-hover:text-[#FF3C51] transition-colors duration-500"
                        strokeWidth={1.5}
                      />
                    </div>
                    <span className="font-heading font-bold text-xl text-gray-400 group-hover:text-[#12122E] transition-colors duration-500">
                      {name}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Philosophy Quote */}
      <section className="philosophy-section py-32 px-4 bg-[#12122E] text-white overflow-hidden">
        <div className="container mx-auto max-w-4xl relative text-center z-10">
          <p className="text-2xl md:text-4xl font-heading font-medium leading-relaxed text-white">
            &ldquo;True simplicity is derived from so much more than just the absence of clutter.
            It&rsquo;s about bringing order to complexity.&rdquo;
          </p>
          <p className="mt-8 text-sm font-bold text-[#FF3C51] uppercase tracking-widest">
            Our design philosophy
          </p>
        </div>
      </section>

      {/* Workflow Steps */}
      <section className="workflow-section py-20 md:py-32 px-4 bg-gray-100/50">
        <div className="container mx-auto max-w-6xl">
          <div className="text-center mb-16 space-y-4">
            <h2 className="text-3xl md:text-4xl font-heading font-bold">A focused workflow</h2>
            <p className="text-gray-500 max-w-xl mx-auto">
              From source to published content, every step is intentional
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-8 relative">
            {/* Connecting Line (Desktop) */}
            <div className="connecting-line hidden md:block absolute top-12 left-[12.5%] right-[12.5%] h-px bg-gray-200 -z-10" />

            {[
              {
                step: 1,
                title: 'Define Your Lens',
                desc: 'Capture your brand voice, audience, and editorial perspective',
                icon: Eye,
              },
              {
                step: 2,
                title: 'Choose a Source',
                desc: 'Browse trending news and select what matters to your audience',
                icon: Globe,
              },
              {
                step: 3,
                title: 'Shape the Story',
                desc: 'AI generates angles and styles that match your unique perspective',
                icon: Sparkles,
              },
              {
                step: 4,
                title: 'Publish',
                desc: 'Get production-ready video, audio, text, or graphics',
                icon: Upload,
              },
            ].map((item) => (
              <div
                key={item.step}
                className="workflow-step flex flex-col items-center text-center group"
              >
                <div className="w-24 h-24 bg-white rounded-full flex items-center justify-center mb-6 shadow-sm border border-gray-200 group-hover:border-[#FF3C51]/30 transition-colors relative z-10">
                  <div className="w-10 h-10 bg-[#FF3C51]/10 rounded-full flex items-center justify-center text-[#FF3C51] font-heading font-bold text-lg">
                    {item.step}
                  </div>
                </div>
                <h3 className="font-heading font-bold text-lg mb-2">{item.title}</h3>
                <p className="text-sm text-gray-500 leading-relaxed px-2">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features Split Section */}
      <section className="features-section py-20 md:py-32 px-4">
        <div className="container mx-auto max-w-6xl">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-20 items-center">
            {/* Left Content */}
            <div className="feature-left space-y-10 w-full">
              <div className="space-y-4 text-center lg:text-left">
                <h2 className="text-3xl md:text-4xl font-heading font-bold">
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
                      <h3 className="font-heading font-bold text-xl mb-3 text-gray-900">
                        {features[activeFeature].title}
                      </h3>
                      <p className="text-gray-500 leading-relaxed max-w-sm">
                        {features[activeFeature].desc}
                      </p>
                    </motion.div>
                  </AnimatePresence>

                  {/* Icon pagination */}
                  <div className="flex gap-4 mt-8">
                    {features.map((feature, i) => (
                      <button
                        key={i}
                        onClick={() => setActiveFeature(i)}
                        className={`w-12 h-12 rounded-full flex items-center justify-center transition-all duration-300 ${
                          i === activeFeature
                            ? 'bg-[#FF3C51] text-white scale-110 shadow-lg shadow-[#FF3C51]/20'
                            : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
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
                    <div className="flex-shrink-0 w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center text-gray-900">
                      <feature.icon className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-heading font-bold text-lg mb-1">{feature.title}</h3>
                      <p className="text-sm text-gray-500 leading-relaxed">{feature.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Mockup */}
            <div className="feature-right bg-gray-50 p-6 md:p-8 rounded-2xl border border-gray-200 shadow-xl shadow-black/5 hidden lg:block">
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                <div className="p-6 border-b border-gray-200">
                  <h3 className="font-heading font-bold text-lg">Your Pipeline</h3>
                </div>
                <div className="divide-y divide-gray-100">
                  {[
                    {
                      title: 'Tech layoffs reshape AI hiring landscape',
                      step: 'Step 5 of 7: Selecting Style',
                      status: 'pending',
                    },
                    {
                      title: 'Central banks signal policy shift',
                      step: 'Step 6 of 7: Reviewing Storyboard',
                      status: 'pending',
                    },
                    {
                      title: 'Climate summit outcomes analysis',
                      step: 'Video Script • Completed',
                      status: 'done',
                    },
                    {
                      title: 'Startup funding trends Q4 2026',
                      step: 'Instagram Carousel • Completed',
                      status: 'done',
                    },
                  ].map((item, i) => (
                    <div
                      key={i}
                      className="p-4 flex items-center gap-4 hover:bg-gray-50 transition-colors"
                    >
                      <div
                        className={`w-2 h-2 rounded-full flex-shrink-0 ${
                          item.status === 'done' ? 'bg-emerald-500' : 'bg-amber-400'
                        }`}
                      />
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm truncate text-gray-900">
                          {item.title}
                        </p>
                        <p className="text-xs text-gray-500 truncate mt-0.5">{item.step}</p>
                      </div>
                      {item.status === 'done' && (
                        <Check className="w-4 h-4 text-emerald-500" />
                      )}
                    </div>
                  ))}
                </div>
                <div className="p-4 bg-gray-50 text-center">
                  <span className="text-xs text-gray-500 font-medium">
                    Your content pipeline at a glance
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Navigation Philosophy */}
      <section className="nav-philosophy-section py-32 md:py-48 px-4 bg-gray-100/50">
        <div className="container mx-auto max-w-4xl text-center space-y-12">
          <h2 className="nav-title text-3xl md:text-5xl font-heading font-bold text-gray-900">
            Clarity over clutter.
          </h2>

          <div className="flex flex-wrap justify-center gap-3 md:gap-4">
            {['Home', 'Create', 'Library', 'House Lens', 'Templates'].map((item) => (
              <div
                key={item}
                className="nav-pill px-6 py-3 bg-white rounded-full border border-gray-200 shadow-sm text-gray-900 font-semibold text-sm md:text-base hover:border-[#FF3C51]/30 transition-colors cursor-default"
              >
                {item}
              </div>
            ))}
          </div>

          <p className="nav-desc text-lg text-gray-500 max-w-xl mx-auto font-medium">
            Everything you need. Nothing you don&rsquo;t.
          </p>

          <div className="flex items-center justify-center gap-6 md:gap-10 pt-4">
            {['Focused', 'Intentional', 'Calm'].map((tag) => (
              <div key={tag} className="nav-tag flex items-center gap-3">
                <div className="w-2 h-2 rounded-full bg-[#FF3C51]" />
                <span className="text-base font-semibold text-gray-900 tracking-wide">
                  {tag}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA Footer */}
      <section className="cta-section min-h-[85vh] px-4 bg-[#12122E] text-white text-center flex flex-col items-center justify-center relative">
        <div className="cta-content container mx-auto max-w-3xl flex flex-col items-center gap-8">
          <h2 className="text-4xl md:text-6xl font-heading font-bold leading-tight">
            Simplify Media Workflow
          </h2>
          <p className="text-xl text-gray-400 max-w-2xl mx-auto leading-relaxed">
            Join the new generation of publishers using one powerful workbench to transform news
            into content.
          </p>
          <div className="pt-2">
            <Link
              href="/auth/sign-up"
              className="inline-flex items-center justify-center bg-[#FF3C51] hover:bg-[#FF3C51]/90 text-white rounded-full px-12 h-16 text-lg font-semibold transition-colors"
            >
              Get Started
            </Link>
          </div>
        </div>
      </section>

      {/* Bottom Bar */}
      <footer className="py-8 bg-black text-gray-500 text-xs">
        <div className="container mx-auto px-4 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-[#FF3C51] rounded flex items-center justify-center text-white text-[10px]">
              <span className="font-heading font-bold">A47</span>
            </div>
            <span className="font-bold text-white">Media Workbench</span>
          </div>
          <p>&copy; 2026 A47 Media Workbench. All rights reserved.</p>
        </div>
      </footer>
    </div>
  )
}
