'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils/cn'

const navItems = [
  {
    label: 'Home',
    href: '/dashboard',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    label: 'Create',
    href: '/dashboard/create',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
      </svg>
    ),
  },
  {
    label: 'Video',
    href: '/dashboard/video', 
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
      </svg>
    ),
  },
  {
    label: 'Library',
    href: '/dashboard/library',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
      </svg>
    ),
  },
  {
    label: 'House Lens',
    href: '/dashboard/lens',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
      </svg>
    ),
  },
  {
    label: 'Templates',
    href: '/dashboard/templates',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" />
      </svg>
    ),
  },
  {
    label: 'Settings',
    href: '/dashboard/settings',
    icon: (
      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
]

export function DashboardNav() {
  const pathname = usePathname()
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className={cn(
        "hidden md:fixed md:inset-y-0 md:flex md:flex-col transition-all duration-300",
        isCollapsed ? "md:w-20" : "md:w-64"
      )}>
        <div className="flex grow flex-col gap-y-5 overflow-y-auto bg-white border-r border-neutral-200 px-6 py-8">
          {/* Logo and Toggle */}
          <div className="flex items-center justify-between">
            <Link href="/dashboard" className={cn(
              "flex items-center gap-2 transition-all",
              isCollapsed && "justify-center w-full"
            )}>
              <div className="w-8 h-8 rounded-lg bg-brand flex items-center justify-center flex-shrink-0">
                <span className="text-white font-bold text-sm">A47</span>
              </div>
              {!isCollapsed && (
                <span className="font-bold text-lg whitespace-nowrap">Media Workbench</span>
              )}
            </Link>

            {!isCollapsed && (
              <button
                onClick={() => setIsCollapsed(!isCollapsed)}
                className="p-1.5 rounded-lg hover:bg-neutral-100 transition-colors"
                aria-label="Collapse sidebar"
              >
                <svg className="w-5 h-5 text-neutral-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
                </svg>
              </button>
            )}
          </div>

          {/* Expand Button (when collapsed) */}
          {isCollapsed && (
            <button
              onClick={() => setIsCollapsed(false)}
              className="p-2 rounded-lg hover:bg-neutral-100 transition-colors mx-auto"
              aria-label="Expand sidebar"
            >
              <svg className="w-5 h-5 text-neutral-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 5l7 7-7 7M5 5l7 7-7 7" />
              </svg>
            </button>
          )}

          {/* Navigation */}
          <nav className="flex flex-1 flex-col">
            <ul role="list" className="flex flex-1 flex-col gap-y-2">
              {navItems.map((item) => {
const isActive = pathname === item.href || 
  (item.href === '/dashboard/library' && pathname?.startsWith('/dashboard/articles/'))
                  return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={cn(
                        'group flex gap-x-3 rounded-xl px-4 py-3 text-sm font-semibold leading-6 transition-all',
                        isActive
                          ? 'bg-brand text-white'
                          : 'text-neutral-600 hover:bg-neutral-50 hover:text-brand',
                        isCollapsed && 'justify-center'
                      )}
                      title={isCollapsed ? item.label : undefined}
                    >
                      <span className={cn(
                        'transition-transform group-hover:scale-110',
                        isActive ? 'text-white' : 'text-neutral-500'
                      )}>
                        {item.icon}
                      </span>
                      {!isCollapsed && item.label}
                    </Link>
                  </li>
                )
              })}
            </ul>

            {/* Help & Support - Bottom */}
            <div className={cn(
              "mt-auto pt-4 border-t border-neutral-100",
              isCollapsed && "border-t-0 pt-2"
            )}>
              <Link
                href="/dashboard/help"
                className={cn(
                  'group flex gap-x-3 rounded-xl px-4 py-3 transition-all',
                  pathname === '/dashboard/help'
                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                    : 'text-neutral-500 hover:bg-amber-50/50 hover:text-amber-600',
                  isCollapsed && 'justify-center px-2'
                )}
                title={isCollapsed ? 'Help & Support' : undefined}
              >
                <span className={cn(
                  'transition-transform group-hover:scale-110',
                  pathname === '/dashboard/help' ? 'text-amber-600' : 'text-amber-500'
                )}>
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 5.636l-3.536 3.536m0 5.656l3.536 3.536M9.172 9.172L5.636 5.636m3.536 9.192l-3.536 3.536M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-5 0a4 4 0 11-8 0 4 4 0 018 0z" />
                  </svg>
                </span>
                {!isCollapsed && (
                  <div className="flex flex-col">
                    <span className="text-sm font-medium">Help & Support</span>
                    <span className={cn(
                      "text-xs",
                      pathname === '/dashboard/help' ? 'text-amber-600' : 'text-neutral-400'
                    )}>
                      Get assistance
                    </span>
                  </div>
                )}
              </Link>
            </div>
          </nav>

        </div>
      </aside>

      {/* Mobile Navigation */}
      <div className="md:hidden">
        {/* Mobile Header */}
        <div className="bg-white border-b border-neutral-200 px-4 py-3 sticky top-0 z-40">
          <div className="flex items-center justify-between">
            <Link href="/dashboard" className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-brand flex items-center justify-center">
                <span className="text-white font-bold text-sm">A47</span>
              </div>
              <span className="font-bold">Media Workbench</span>
            </Link>

            {/* Hamburger Button */}
            <button
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              className="p-2 rounded-lg hover:bg-neutral-100 transition-colors"
              aria-label="Toggle menu"
            >
              {isMobileMenuOpen ? (
                <svg className="w-6 h-6 text-neutral-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              ) : (
                <svg className="w-6 h-6 text-neutral-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Slide-out Menu */}
        {isMobileMenuOpen && (
          <>
            {/* Backdrop */}
            <div
              className="fixed inset-0 bg-black/50 z-40 transition-opacity"
              onClick={() => setIsMobileMenuOpen(false)}
            />

            {/* Menu Panel */}
            <div className="fixed inset-y-0 right-0 w-64 bg-white shadow-2xl z-50 transform transition-transform duration-300">
              <div className="flex flex-col h-full p-6">
                {/* Close Button */}
                <div className="flex items-center justify-between mb-6">
                  <span className="font-bold text-lg">Menu</span>
                  <button
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="p-1.5 rounded-lg hover:bg-neutral-100 transition-colors"
                  >
                    <svg className="w-5 h-5 text-neutral-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>

                {/* Navigation */}
                <nav className="flex-1 flex flex-col">
                  <ul className="space-y-2">
                    {navItems.map((item) => {
const isActive = pathname === item.href || 
  (item.href === '/dashboard/library' && pathname?.startsWith('/dashboard/articles/'))
                        return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            onClick={() => setIsMobileMenuOpen(false)}
                            className={cn(
                              'group flex gap-x-3 rounded-xl px-4 py-3 text-sm font-semibold leading-6 transition-all',
                              isActive
                                ? 'bg-brand text-white'
                                : 'text-neutral-600 hover:bg-neutral-50 hover:text-brand'
                            )}
                          >
                            <span className={cn(
                              'transition-transform group-hover:scale-110',
                              isActive ? 'text-white' : 'text-neutral-500'
                            )}>
                              {item.icon}
                            </span>
                            {item.label}
                          </Link>
                        </li>
                      )
                    })}
                  </ul>

                  {/* Help & Support - Mobile */}
                  <div className="mt-auto pt-4 border-t border-neutral-100">
                    <Link
                      href="/dashboard/help"
                      onClick={() => setIsMobileMenuOpen(false)}
                      className={cn(
                        'group flex gap-x-3 rounded-xl px-4 py-3 transition-all',
                        pathname === '/dashboard/help'
                          ? 'bg-amber-50 text-amber-700 border border-amber-200'
                          : 'text-neutral-500 hover:bg-amber-50/50 hover:text-amber-600'
                      )}
                    >
                      <span className={cn(
                        'transition-transform group-hover:scale-110',
                        pathname === '/dashboard/help' ? 'text-amber-600' : 'text-amber-500'
                      )}>
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 5.636l-3.536 3.536m0 5.656l3.536 3.536M9.172 9.172L5.636 5.636m3.536 9.192l-3.536 3.536M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-5 0a4 4 0 11-8 0 4 4 0 018 0z" />
                        </svg>
                      </span>
                      <div className="flex flex-col">
                        <span className="text-sm font-medium">Help & Support</span>
                        <span className={cn(
                          "text-xs",
                          pathname === '/dashboard/help' ? 'text-amber-600' : 'text-neutral-400'
                        )}>
                          Get assistance
                        </span>
                      </div>
                    </Link>
                  </div>
                </nav>

              </div>
            </div>
          </>
        )}
      </div>
    </>
  )
}