'use client'

import { useState, type ReactNode } from 'react'

interface ArticleImageProps {
  src: string
  alt: string
  className?: string
  children?: ReactNode
}

export function ArticleImage({ src, alt, className, children }: ArticleImageProps) {
  const [imageError, setImageError] = useState(false)

  if (imageError || !src) {
    return null // Hide the container if image fails to load
  }

  return (
    <div className={className}>
      <img
        src={src}
        alt={alt}
        className="w-full h-full object-cover"
        onError={() => setImageError(true)}
      />
      {children}
    </div>
  )
}
