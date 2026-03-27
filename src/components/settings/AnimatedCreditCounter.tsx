'use client'

import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

interface AnimatedCreditCounterProps {
  value: number
  animate?: boolean
  onAnimationComplete?: () => void
}

function formatWithCommas(n: number): string {
  return n.toLocaleString()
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
  const prevValueRef = useRef<number>(value)
  const [displayValue, setDisplayValue] = useState(value)
  const [isAnimating, setIsAnimating] = useState(false)
  const completedDigits = useRef(0)
  const totalChangedDigits = useRef(0)
  const onCompleteRef = useRef(onAnimationComplete)
  onCompleteRef.current = onAnimationComplete

  useEffect(() => {
    if (animate && value !== prevValueRef.current) {
      setIsAnimating(true)
      setDisplayValue(value)
      completedDigits.current = 0

      if (reducedMotion) {
        prevValueRef.current = value
        setIsAnimating(false)
        onCompleteRef.current?.()
      }
    } else {
      setDisplayValue(value)
      prevValueRef.current = value
    }
  }, [value, animate, reducedMotion])

  const handleDigitComplete = () => {
    completedDigits.current += 1
    if (completedDigits.current >= totalChangedDigits.current) {
      setIsAnimating(false)
      prevValueRef.current = displayValue
      onCompleteRef.current?.()
    }
  }

  // Format both old and new values
  const oldStr = formatWithCommas(prevValueRef.current)
  const newStr = formatWithCommas(displayValue)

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
  totalChangedDigits.current = changedCount || 1

  // Build character array for rendering
  const chars = []
  let changedIndex = 0

  for (let i = 0; i < maxLen; i++) {
    const oldChar = oldPadded[i]
    const newChar = newPadded[i]
    const isComma = newChar === ','
    const isSpace = newChar === ' '
    const didChange = oldChar !== newChar && !isComma && !isSpace

    if (isSpace) continue // Skip padding spaces

    if (isComma) {
      chars.push(
        <span key={`comma-${i}`} className="inline-block">
          ,
        </span>
      )
      continue
    }

    if (!isAnimating || !didChange || reducedMotion) {
      chars.push(
        <span key={`static-${i}`} className="inline-block">
          {newChar}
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
      <span key={`anim-${i}-${displayValue}`} className="inline-block relative overflow-hidden" style={{ width: '0.6em', height: '1.15em' }}>
        <motion.span
          className="inline-block absolute inset-0 flex items-center justify-center"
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
          className="inline-block absolute inset-0 flex items-center justify-center"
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
    <span className="inline-flex items-baseline font-display text-5xl font-bold text-foreground tabular-nums">
      {chars}
    </span>
  )
}
