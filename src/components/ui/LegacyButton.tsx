'use client'

import React from 'react'
import { cn } from '@/lib/utils/cn'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'outline'
  size?: 'xs' | 'sm' | 'md' | 'lg'
  leftIcon?: React.ReactNode
  rightIcon?: React.ReactNode
  isLoading?: boolean
  fullWidth?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({
    children,
    variant = 'primary',
    size = 'md',
    leftIcon,
    rightIcon,
    isLoading,
    fullWidth,
    className,
    disabled,
    ...props
  }, ref) => {
    const baseStyles = "inline-flex items-center justify-center font-bold transition-all duration-500 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed tracking-tight overflow-hidden relative group focus:outline-none focus:ring-2 focus:ring-brand focus:ring-offset-2"

    const variants = {
      primary: "bg-neutral-900 text-white hover:bg-neutral-800 shadow-xl shadow-black/10",
      secondary: "bg-brand text-white hover:bg-brand-dark shadow-xl shadow-brand/20",
      outline: "bg-white/40 backdrop-blur-md text-neutral-700 border border-white/80 hover:border-brand/40 hover:bg-white shadow-sm",
      ghost: "bg-transparent text-neutral-400 hover:text-brand"
    }

    const sizes = {
      xs: "px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-[0.2em]",
      sm: "px-6 py-2.5 rounded-full text-[10px] font-black uppercase tracking-[0.2em]",
      md: "px-8 py-4 rounded-3xl text-sm",
      lg: "px-10 py-5 rounded-[32px] text-base"
    }

    return (
      <button
        ref={ref}
        className={cn(
          baseStyles,
          variants[variant],
          sizes[size],
          fullWidth && 'w-full',
          className
        )}
        disabled={disabled || isLoading}
        {...props}
      >
        <div className="absolute inset-0 bg-white/10 translate-y-full group-hover:translate-y-0 transition-transform duration-500" />
        <div className="relative z-10 flex items-center">
          {isLoading ? (
            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-current" />
          ) : (
            <>
              {leftIcon && <span className="mr-2 transition-transform group-hover:scale-110">{leftIcon}</span>}
              {children}
              {rightIcon && <span className="ml-2 transition-transform group-hover:scale-110">{rightIcon}</span>}
            </>
          )}
        </div>
      </button>
    )
  }
)

Button.displayName = 'LegacyButton'