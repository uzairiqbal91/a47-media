'use client'

import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

interface AnimatedCreditCounterProps {
  /** ENG-1142: usage in US cents, shown as dollars ("$12.40"). */
  value: number
  animate?: boolean
  onAnimationComplete?: () => void
}

function formatWithCommas(cents: number): string {
  const dollars = Math.max(0, cents) / 100
  return `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function padDigits(str: string, length: number): string {
  return str.padStart(length, ' ')
}

export function AnimatedCreditCounter({
  value,
  animate = false,
  onAnimationComplete,
}: AnimatedCreditCounterProps) {
  const reducedMotion = useReducedMotion()
  const [animationKey, setAnimationKey] = useState(0)
  const [isAnimating, setIsAnimating] = useState(false)
  const [fromValue, setFromValue] = useState(value)
  const [toValue, setToValue] = useState(value)
  const completedDigits = useRef(0)
  const totalChangedDigits = useRef(0)
  const onCompleteRef = useRef(onAnimationComplete)
  onCompleteRef.current = onAnimationComplete
  const prevAnimateRef = useRef(false)

  // Detect when animate transitions from false → true with a new value
  useEffect(() => {
    if (animate && !prevAnimateRef.current && value !== fromValue) {
      // Trigger animation: freeze the "from" value and set the "to" value
      setToValue(value)
      setIsAnimating(true)
      setAnimationKey(k => k + 1)
      completedDigits.current = 0

      if (reducedMotion) {
        setFromValue(value)
        setIsAnimating(false)
        onCompleteRef.current?.()
      }
    } else if (!animate) {
      // When not animating, silently sync both values
      setFromValue(value)
      setToValue(value)
    }
    prevAnimateRef.current = animate
  }, [value, animate, reducedMotion, fromValue])

  const handleDigitComplete = () => {
    completedDigits.current += 1
    if (completedDigits.current >= totalChangedDigits.current) {
      setIsAnimating(false)
      setFromValue(toValue)
      onCompleteRef.current?.()
    }
  }

  // Format both old and new values
  const oldStr = formatWithCommas(fromValue)
  const newStr = formatWithCommas(toValue)

  // Pad to same length for digit alignment
  const maxLen = Math.max(oldStr.length, newStr.length)
  const oldPadded = padDigits(oldStr, maxLen)
  const newPadded = padDigits(newStr, maxLen)

  // Count changed digits for completion tracking
  let changedCount = 0
  for (let i = 0; i < maxLen; i++) {
    if (oldPadded[i] !== newPadded[i] && newPadded[i] !== ',' && newPadded[i] !== ' ') {
      changedCount++
    }
  }
  totalChangedDigits.current = Math.max(changedCount, 1)

  // Build character array for rendering
  const chars = []
  let changedIndex = 0

  for (let i = 0; i < maxLen; i++) {
    const oldChar = oldPadded[i]
    const newChar = newPadded[i]
    const isComma = newChar === ','
    const isSpace = newChar === ' '
    const didChange = oldChar !== newChar && !isComma && !isSpace

    if (isSpace) continue

    if (isComma) {
      chars.push(
        <span key={`comma-${i}`} className="inline-block">
          ,
        </span>
      )
      continue
    }

    if (!isAnimating || !didChange || reducedMotion) {
      // Show the target value for non-animated digits
      chars.push(
        <span key={`static-${i}`} className="inline-block" style={{ width: '0.6em', display: 'inline-flex', justifyContent: 'center' }}>
          {isAnimating ? newChar : newChar}
        </span>
      )
      continue
    }

    // Animated digit — stagger from right (last changed digit animates first)
    const staggerDelay = (changedCount - 1 - changedIndex) * 0.08
    changedIndex++

    const oldDigit = parseInt(oldChar) || 0
    const newDigit = parseInt(newChar) || 0

    chars.push(
      <span
        key={`anim-${i}-${animationKey}`}
        className="inline-block relative overflow-hidden"
        style={{ width: '0.6em', height: '1.2em' }}
      >
        <motion.span
          className="absolute inset-0 flex items-center justify-center"
          initial={{ y: 0 }}
          animate={{ y: '-100%' }}
          transition={{
            type: 'spring',
            stiffness: 300,
            damping: 25,
            delay: staggerDelay,
          }}
        >
          {oldDigit}
        </motion.span>
        <motion.span
          className="absolute inset-0 flex items-center justify-center"
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          transition={{
            type: 'spring',
            stiffness: 300,
            damping: 25,
            delay: staggerDelay,
          }}
          onAnimationComplete={handleDigitComplete}
        >
          {newDigit}
        </motion.span>
      </span>
    )
  }

  return (
    <span
      data-testid="credit-balance"
      className="inline-flex items-baseline font-sans text-5xl font-bold tracking-tight text-foreground tabular-nums leading-none"
    >
      {chars}
    </span>
  )
}
