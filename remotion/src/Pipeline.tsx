import React from 'react'
import {
  AbsoluteFill,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion'

// One signal flowing through the six agents. The signal travels left to right,
// drawing the connector and lighting each agent (icon brightens, disc border turns
// rust, output label rises) as it passes. Spring entrances, staggered; a gentle
// fade at the tail makes the loop seamless. Best-practice Remotion: spring() for the
// physical entrances/pops, interpolate()+clamp for the timed signal sweep.

const AGENTS = [
  { slug: 'pulse', name: 'Pulse', label: 'Source' },
  { slug: 'verify', name: 'Verify', label: 'Verified' },
  { slug: 'canvas', name: 'Canvas', label: 'Written' },
  { slug: 'editorial', name: 'Editorial', label: 'In your voice' },
  { slug: 'studio', name: 'Studio', label: 'Every format' },
  { slug: 'press', name: 'Press', label: 'Published' },
]

const RUST = '#B8451E'
const INK = '#1A1A1A'
const MUTED = '#7A7A7A'
const BG = '#F9FAFB'
const RULE = '#D0D0D0'

export const SixAgentPipeline: React.FC = () => {
  const frame = useCurrentFrame()
  const { fps, width, height, durationInFrames } = useVideoConfig()

  const n = AGENTS.length
  const marginX = 170
  const usableW = width - marginX * 2
  const gap = usableW / (n - 1)
  const cy = height / 2
  const x = (i: number) => marginX + i * gap

  const travelStart = 28
  const travelEnd = 176
  const progress = interpolate(frame, [travelStart, travelEnd], [0, n - 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const signalX = marginX + progress * gap
  const signalIn = interpolate(frame, [travelStart - 6, travelStart], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })

  // Seamless loop: ease the active state + signal back out over the last frames.
  const loopOut = interpolate(
    frame,
    [durationInFrames - 24, durationInFrames - 2],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  )

  return (
    <AbsoluteFill
      style={{ backgroundColor: BG, fontFamily: 'Inter, system-ui, sans-serif' }}
    >
      <div
        style={{
          position: 'absolute',
          left: marginX,
          top: cy,
          width: usableW,
          height: 2,
          background: RULE,
          transform: 'translateY(-50%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: marginX,
          top: cy,
          width: Math.max(0, signalX - marginX),
          height: 2,
          background: RUST,
          transform: 'translateY(-50%)',
          opacity: loopOut,
        }}
      />

      {AGENTS.map((agent, i) => {
        const enter = spring({
          frame: frame - 6 - i * 4,
          fps,
          config: { damping: 14, stiffness: 120 },
        })
        const active =
          interpolate(progress, [i - 0.5, i], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }) * loopOut
        const iconScale = interpolate(enter, [0, 1], [0.7, 1]) + active * 0.08
        const iconOpacity = Math.min(enter, 0.42 + active * 0.58)

        return (
          <div
            key={agent.slug}
            style={{
              position: 'absolute',
              left: x(i),
              top: cy,
              transform: 'translate(-50%, -50%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div
              style={{
                position: 'absolute',
                bottom: 96,
                fontSize: 19,
                fontWeight: 600,
                letterSpacing: 2.5,
                textTransform: 'uppercase',
                color: MUTED,
                opacity: enter,
                whiteSpace: 'nowrap',
              }}
            >
              {agent.name}
            </div>

            <div
              style={{
                position: 'absolute',
                width: 100,
                height: 100,
                borderRadius: '50%',
                background: RUST,
                opacity: active * 0.13,
                transform: `scale(${1 + active * 0.45})`,
              }}
            />

            <div
              style={{
                width: 100,
                height: 100,
                borderRadius: '50%',
                background: BG,
                border: `2px solid ${active > 0.5 ? RUST : RULE}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transform: `scale(${iconScale})`,
                opacity: enter,
              }}
            >
              <Img
                src={staticFile(`agents/${agent.slug}.svg`)}
                style={{
                  width: 54,
                  height: 54,
                  objectFit: 'contain',
                  opacity: iconOpacity,
                }}
              />
            </div>

            <div
              style={{
                position: 'absolute',
                top: 96,
                fontSize: 23,
                fontWeight: 500,
                color: INK,
                opacity: active,
                transform: `translateY(${interpolate(active, [0, 1], [8, 0])}px)`,
                whiteSpace: 'nowrap',
              }}
            >
              {agent.label}
            </div>
          </div>
        )
      })}

      <div
        style={{
          position: 'absolute',
          left: signalX,
          top: cy,
          width: 16,
          height: 16,
          borderRadius: '50%',
          background: RUST,
          transform: 'translate(-50%, -50%)',
          boxShadow: `0 0 28px 9px ${RUST}66`,
          opacity: signalIn * loopOut,
        }}
      />
    </AbsoluteFill>
  )
}
