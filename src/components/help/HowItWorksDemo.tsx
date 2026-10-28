'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  AudioLines,
  Check,
  Download,
  FolderOpen,
  Gauge,
  Home,
  Image,
  Menu,
  MousePointer2,
  Pause,
  Play,
  RotateCcw,
  Video,
} from 'lucide-react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { PlainButton } from '@/components/ui/plain-button'

interface DemoState {
  phase: number
  still: boolean
}

/** The guide's CSS module draws its own focus outline, so PlainButton's ring stays off here. */
export const GUIDE_FOCUS = 'focus-visible:ring-0 focus-visible:ring-offset-0'

const ASSETS = [
  '/power-studio/showreel/product-bottle.jpg',
  '/power-studio/showreel/product-jar.jpg',
  '/video-studio/templates/fashion.webp',
  '/video-studio/templates/cinematic.webp',
  '/power-studio/showreel/product-can.jpg',
  '/video-studio/templates/food.webp',
  '/power-studio/showreel/ugc-phone.jpg',
  '/power-studio/showreel/product-bottle.jpg',
]
const PROMPT = 'A skincare bottle on sandstone, warm morning light.'
const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n))

function Cursor({
  x,
  y,
  click = false,
}: {
  x: string
  y: string
  click?: boolean
}) {
  return (
    <span
      className={`demo-cursor ${click ? 'clicking' : ''}`}
      style={{ left: x, top: y }}
    >
      <MousePointer2
        size={25}
        fill="white"
        style={{ stroke: 'var(--color-charcoal)' }}
        strokeWidth={1.7}
      />
    </span>
  )
}
function ToolPills({
  selected = 1,
  creating = false,
  done = false,
  pointAtTool = false,
  click = false,
}: {
  selected?: number
  creating?: boolean
  done?: boolean
  pointAtTool?: boolean
  click?: boolean
}) {
  return (
    <div className="mock-input-actions">
      <div className="tool-pills">
        {[Video, Image, AudioLines].map((Icon, i) => (
          <PlainButton
            disabled
            key={i}
            className={`tool-pill ${selected === i ? 'selected' : ''}`}
          >
            <Icon size={13} />
            <span>{['Video', 'Image', 'Audio'][i]}</span>
            {pointAtTool && selected === i && (
              <Cursor x="65%" y="70%" click={click} />
            )}
          </PlainButton>
        ))}
      </div>
      <PlainButton
        disabled
        className={`create-demo ${creating ? 'pressed' : ''} ${done ? 'done' : ''}`}
      >
        {done ? (
          <>
            <Check size={14} />
            Created
          </>
        ) : creating ? (
          <>
            <span className="spinner" />
            Generating
          </>
        ) : (
          <>
            Generate
            <ArrowRight size={13} />
          </>
        )}
      </PlainButton>
    </div>
  )
}
function ToolDemo({ phase, still }: DemoState) {
  const selected = still ? 1 : Math.floor(phase * 3) % 3
  return (
    <div className="tool-demo">
      <div key={selected} className={`sample-output output-${selected}`}>
        {selected === 2 ? (
          <div className="audio-output">
            <AudioLines size={43} />
            <div className="audio-bars">
              {Array.from({ length: 20 }, (_, i) => (
                <span
                  key={i}
                  style={{
                    height: still
                      ? 8 + ((i * 13) % 23)
                      : 6 + Math.abs(Math.sin(phase * 50 + i * 0.7)) * 29,
                  }}
                />
              ))}
            </div>
            <span>Morning light · 0:12</span>
          </div>
        ) : (
          <>
            <img
              loading="lazy"
              src={
                selected === 0
                  ? '/video-studio/templates/fashion.webp'
                  : '/power-studio/showreel/product-bottle.jpg'
              }
              alt=""
            />
            {selected === 0 && (
              <span className="output-play">
                <Play size={13} fill="currentColor" />
              </span>
            )}
          </>
        )}
        <span className="output-label">
          {['Video', 'Image', 'Audio'][selected]}
        </span>
      </div>
      <div className="mock-prompt tool-chooser">
        <div className="placeholder">
          Describe your idea, or add a reference…
        </div>
        <ToolPills
          selected={selected}
          pointAtTool={!still}
          click={phase % 0.333 > 0.16 && phase % 0.333 < 0.22}
        />
      </div>
    </div>
  )
}
function PromptDemo({ phase, still }: DemoState) {
  const typed = still
    ? PROMPT
    : PROMPT.slice(0, Math.floor(clamp((phase - 0.06) / 0.42) * PROMPT.length))
  const creating = !still && phase > 0.57 && phase < 0.77
  const done = still || phase >= 0.77
  return (
    <div className="prompt-demo">
      <div className={`generated-output ${done ? 'revealed' : ''}`}>
        <img src="/power-studio/showreel/product-bottle.jpg" alt="" />
        <span>
          <Check size={12} />
          Ready in Library
        </span>
      </div>
      <div
        className={`mock-prompt typing-card ${creating ? 'generating' : ''}`}
      >
        <div className="typed-text">
          {typed || <span className="placeholder">Describe your idea…</span>}
          {!done && <span className="caret" />}
        </div>
        <ToolPills selected={1} creating={creating} done={done} />
      </div>
      {!still && phase > 0.46 && phase < 0.78 && (
        <Cursor x="84%" y="81%" click={phase > 0.55 && phase < 0.64} />
      )}
    </div>
  )
}
function LibraryDemo({ phase, still }: DemoState) {
  const ready = still || phase > 0.23
  const actions = still || phase > 0.56
  return (
    <div className="library-demo">
      <div className="mini-nav">
        <FolderOpen size={14} />
        <span>Library</span>
        <span className="tiny-badge">8</span>
      </div>
      <div className="library-grid">
        {ASSETS.map((src, i) => (
          <div
            className={`library-item ${i === 0 ? 'new-creation' : ''} ${i === 0 && ready ? 'is-ready' : ''}`}
            key={i}
          >
            <img
              loading="lazy"
              src={src}
              alt=""
              style={
                i === 0
                  ? {
                      opacity: ready ? 1 : 0.18,
                      transform: ready ? 'scale(1)' : 'scale(.9)',
                    }
                  : undefined
              }
            />
            {i === 0 && (
              <>
                <span className={`ready-label ${ready ? 'visible' : ''}`}>
                  <Check size={10} />
                  Just created
                </span>
              </>
            )}
          </div>
        ))}
      </div>
      <div className={`library-actionbar ${actions ? 'visible' : ''}`}>
        <span>
          <Image size={12} />
          Skincare product.jpg
        </span>
        <div>
          <PlainButton disabled>
            <Download size={12} />
            Download
          </PlainButton>
          <PlainButton disabled>
            <RotateCcw size={12} />
            Reuse
          </PlainButton>
        </div>
      </div>
      {!still && phase > 0.4 && (
        <Cursor
          x={actions ? '67%' : '21%'}
          y={actions ? '90%' : '35%'}
          click={phase > 0.55 && phase < 0.64}
        />
      )}
    </div>
  )
}
function UsageMeter({ phase, still }: DemoState) {
  const percentage = still ? 18 : Math.round(18 * clamp((phase - 0.08) / 0.32))
  return (
    <div className={`meter-example ${phase > 0.35 ? 'meter-highlight' : ''}`}>
      <div>
        <strong>{percentage}%</strong> of this week used
      </div>
      <div className="meter-track">
        <span style={{ width: `${percentage}%` }} />
      </div>
      <div className="reset-line">Resets in 3 days</div>
    </div>
  )
}
function UsageDemo({ phase, still }: DemoState) {
  const expanded = still || phase > 0.48
  return (
    <div className="usage-demo">
      <div className="desktop-usage">
        <div className="mini-sidebar">
          <img src="/a47-logo.png" alt="" />
          <span>
            <Home size={13} />
            Home
          </span>
          <span>
            <Image size={13} />
            Image
          </span>
          <span>
            <FolderOpen size={13} />
            Library
          </span>
          <UsageMeter phase={phase} still={still} />
        </div>
        <ArrowRight
          className={`usage-arrow ${expanded ? 'visible' : ''}`}
          size={22}
        />
      </div>
      <div className="mobile-usage">
        <div className="mini-mobile-header">
          <img src="/a47-logo.png" alt="" />
          <span className={phase > 0.35 ? 'selected' : ''}>
            18% used <Gauge size={13} />
          </span>
          <Menu size={16} />
        </div>
      </div>
      <div className={`usage-details ${expanded ? 'expanded' : ''}`}>
        <div className="usage-details-top">
          <Gauge size={17} />
          <span>Usage</span>
          <span>This week</span>
        </div>
        <h4>Your weekly allowance</h4>
        <div className="usage-total">
          <strong>
            18<span>%</span>
          </strong>
          <span>used this week</span>
        </div>
        <div className="large-meter">
          <span style={{ width: expanded ? '18%' : '0%' }} />
        </div>
        <div className="usage-details-bottom">
          <span>82% remaining</span>
          <span>Resets in 3 days</span>
        </div>
        <p>Find the full picture in Settings → Usage.</p>
      </div>
      {!still && phase > 0.4 && phase < 0.72 && (
        <Cursor x="27%" y="79%" click={phase > 0.48 && phase < 0.58} />
      )}
    </div>
  )
}
export function HowItWorksDemo({
  step,
  phase,
  still = false,
}: DemoState & { step: number }) {
  return (
    <div className="demo-stage" aria-hidden="true" inert>
      {step === 0 ? (
        <ToolDemo phase={phase} still={still} />
      ) : step === 1 ? (
        <PromptDemo phase={phase} still={still} />
      ) : step === 2 ? (
        <LibraryDemo phase={phase} still={still} />
      ) : (
        <UsageDemo phase={phase} still={still} />
      )}
    </div>
  )
}

export function useGuideAnimation(restart = 0, enabled = true) {
  const prefersReducedMotion = useReducedMotion()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const reduced = !mounted || prefersReducedMotion
  const [playing, setPlaying] = useState(true)
  const [phase, setPhase] = useState(0.04)
  const elapsed = useRef(0)
  const previous = useRef({ restart: -1, reduced: false })

  useEffect(() => {
    if (
      previous.current.restart === restart &&
      previous.current.reduced === reduced
    )
      return
    elapsed.current = (!playing || reduced ? 0.84 : 0.04) * 7200
    setPhase(elapsed.current / 7200)
    previous.current = { restart, reduced }
  }, [restart, reduced, playing])

  useEffect(() => {
    if (!enabled || !playing || reduced) return
    let last = performance.now()
    const timer = window.setInterval(() => {
      const now = performance.now()
      if (document.hidden) {
        last = now
        return
      }
      elapsed.current += now - last
      last = now
      setPhase((elapsed.current % 7200) / 7200)
    }, 60)
    return () => window.clearInterval(timer)
  }, [playing, reduced, restart, enabled])

  return { phase: reduced ? 0.84 : phase, playing, setPlaying, reduced }
}

export function GuideMotionControls({
  playing,
  reduced,
  onToggle,
  onReplay,
}: {
  playing: boolean
  reduced: boolean
  onToggle: () => void
  onReplay: () => void
}) {
  return (
    <div className="motion-controls">
      <PlainButton
        type="button"
        className={`icon-button motion-button ${GUIDE_FOCUS}`}
        aria-label={playing && !reduced ? 'Pause animation' : 'Play animation'}
        disabled={reduced}
        onClick={onToggle}
      >
        {playing && !reduced ? <Pause size={17} /> : <Play size={17} />}
      </PlainButton>
      <PlainButton
        type="button"
        className={`icon-button replay-button ${GUIDE_FOCUS}`}
        aria-label="Replay animation"
        disabled={reduced}
        onClick={onReplay}
      >
        <RotateCcw size={16} />
      </PlainButton>
    </div>
  )
}
