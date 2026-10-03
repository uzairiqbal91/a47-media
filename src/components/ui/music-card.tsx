'use client'

import * as React from 'react'
import { motion, useReducedMotion, type HTMLMotionProps } from 'motion/react'
import { Pause, Play } from 'lucide-react'

import { cn } from '@/lib/utils'

// After 21st.dev's card-6 (MusicCard), held to A47's rules: square corners, no shadow, no bounce.
// The card draws both states. Whatever plays the sound sets `data-playing` on the card: that swaps the
// icon, keeps the button shown and reveals the progress line, whose inner <i> the player scales on X.
// On a fine pointer the button waits for hover or focus; touch and reduced motion always show it.
// The icons share one grid cell and swap by visibility, so a host's svg `display` reset can't show both.
export interface MusicCardProps extends Omit<HTMLMotionProps<'div'>, 'title' | 'children'> {
  title: string
  subtitle?: string
  image: string
  alt?: string
  playing?: boolean
  onPlay?: () => void
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const

export const MusicCard = React.forwardRef<HTMLDivElement, MusicCardProps>(
  ({ title, subtitle, image, alt = '', playing, onPlay, className, ...props }, ref) => {
    const reduce = useReducedMotion()
    return (
      <motion.div
        ref={ref}
        data-music-card=""
        data-playing={playing ? '' : undefined}
        initial="rest"
        animate="rest"
        whileHover={reduce ? undefined : 'hover'}
        variants={{ rest: { scale: 1 }, hover: { scale: 1.03 } }}
        transition={{ duration: 0.35, ease: EASE_OUT }}
        className={cn('group/music relative isolate aspect-square cursor-pointer overflow-hidden bg-muted', className)}
        {...props}
      >
        <motion.img
          src={image}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          variants={reduce ? undefined : { rest: { scale: 1.1 }, hover: { scale: 1 } }}
          transition={{ duration: 0.5, ease: EASE_OUT }}
          className="absolute inset-0 block h-full w-full object-cover"
        />
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgba(0,0,0,.72),rgba(0,0,0,.4)_42%,transparent_72%)]" />
        <div className="absolute inset-x-0 bottom-0 z-[1] flex items-end justify-between gap-3 p-4 text-white">
          <p className="grid min-w-0 gap-[3px]">
            <span className="text-base font-semibold leading-[1.3]">{title}</span>
            {subtitle ? <span className="text-[13px] leading-[1.35] tabular-nums text-white/80">{subtitle}</span> : null}
          </p>
          <button
            type="button"
            data-music-card-play=""
            aria-label={`${playing ? 'Pause' : 'Play'} ${title}`}
            onClick={onPlay}
            className={cn(
              'grid size-11 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground transition-[opacity,transform] duration-200 ease-out active:!scale-95',
              '[@media(hover:hover)_and_(pointer:fine)]:scale-[.8] [@media(hover:hover)_and_(pointer:fine)]:opacity-0',
              'group-hover/music:scale-100 group-hover/music:opacity-100 group-focus-within/music:scale-100 group-focus-within/music:opacity-100',
              'group-data-[playing]/music:scale-100 group-data-[playing]/music:opacity-100',
              'motion-reduce:!scale-100 motion-reduce:!opacity-100 motion-reduce:transition-none',
            )}
          >
            <Play aria-hidden="true" className="size-3.5 fill-current [grid-area:1/1] group-data-[playing]/music:invisible" />
            <Pause aria-hidden="true" className="invisible size-3.5 fill-current [grid-area:1/1] group-data-[playing]/music:visible" />
          </button>
        </div>
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-0.5 bg-white/20 opacity-0 transition-opacity duration-200 group-data-[playing]/music:opacity-100">
          <i data-music-card-progress="" className="block h-full origin-left scale-x-0 bg-white" />
        </span>
      </motion.div>
    )
  },
)
MusicCard.displayName = 'MusicCard'
