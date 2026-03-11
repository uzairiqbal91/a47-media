'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { SaveArticleButton } from '@/components/articles/SaveArticleButton'
import { Share2, Check } from 'lucide-react'

interface ArticleDetailActionsProps {
  articleId: string
  articleTitle: string
}

export function ArticleDetailActions({ articleId, articleTitle }: ArticleDetailActionsProps) {
  const [copied, setCopied] = useState(false)

  const handleShare = async () => {
    const url = `${window.location.origin}/dashboard/articles/${articleId}`

    if (navigator.share) {
      try {
        await navigator.share({ title: articleTitle, url })
        return
      } catch {
        // User cancelled or share failed, fall through to clipboard
      }
    }

    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard API unavailable (insecure context or permission denied)
    }
  }

  return (
    <div className="grid grid-cols-2 gap-3 mb-6">
      <Button
        variant="outline"
        onClick={handleShare}
        className="w-full shadow-none border-border hover:bg-primary hover:text-white hover:border-primary text-muted-foreground transition-all duration-300"
      >
        {copied ? (
          <><Check className="mr-2 h-4 w-4" /> Copied!</>
        ) : (
          <><Share2 className="mr-2 h-4 w-4" /> Share</>
        )}
      </Button>
      <SaveArticleButton articleId={articleId} className="w-full shadow-none border-border hover:bg-primary hover:text-white hover:border-primary text-muted-foreground transition-all duration-300" />
    </div>
  )
}
