'use client'

import { useState, useMemo } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Search, X, Check } from 'lucide-react'

const AVAILABLE_INTERESTS = Array.from(new Set([
  // Tech & AI
  "AI Trends", "Robotics", "Cybersecurity", "Quantum Computing", "Web3", "Metaverse",
  "Gadgets", "Electric Vehicle", "Space Exploration", "Biotechnology", "Renewable Energy",
  "Smart Cities", "Electronics", "5G", "Cloud Computing", "AR/VR",
  // Business & Finance
  "Business", "Finance", "Stock Market", "Investment", "Venture Capital", "Startups",
  "Real Estate", "E-commerce", "Retail", "Economy", "Markets", "Personal Finance",
  "Cryptocurrency", "Banking", "Insurance",
  // News & Politics
  "Politics", "Government", "International Relations", "Human Rights", "Social Justice",
  "Elections", "Defense", "Immigration", "Activism", "Fact Checking",
  "Local News", "Regional News", "National News", "Global News", "Breaking News",
  // Science & Health
  "Science", "Health", "Mental Health", "Medicine", "Genetics", "Physics",
  "Biology", "Chemistry", "Environment", "Climate Change", "Sustainability",
  "Nutrition", "Fitness", "Yoga", "Mindfulness", "Public Health",
  // Entertainment & Media
  "Entertainment", "Movies", "TV", "Music", "Gaming", "Streaming",
  "Podcasting", "Social Media", "Animation", "Anime", "K-Pop",
  "Hip Hop", "Jazz", "Classical Music", "Rock", "EDM",
  // Lifestyle & Culture
  "Lifestyle", "Travel", "Fashion", "Luxury", "Streetwear", "Food & Drink",
  "Photography", "Digital Art", "Architecture", "Interior Design",
  "Gardening", "DIY", "Pet Care", "Parenting", "Relationships",
  // Sports
  "Sports", "Soccer", "Basketball", "Tennis", "Golf", "Formula 1",
  "Baseball", "Cycling", "Surfing", "eSports", "NFL", "UFC",
  // Education & Knowledge
  "Education", "History", "Philosophy", "Psychology", "Literature",
  "Career Development", "Leadership", "Productivity", "Public Speaking",
  "Writing", "Remote Work", "Self Improvement",
]))

const ITEMS_PER_PAGE = 60

interface InterestsModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  interests: string[]
  onInterestsChange: (interests: string[]) => void
}

export function InterestsModal({ open, onOpenChange, interests, onInterestsChange }: InterestsModalProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [visibleLimit, setVisibleLimit] = useState(ITEMS_PER_PAGE)

  const filteredInterests = useMemo(() => {
    return AVAILABLE_INTERESTS.filter(i =>
      i.toLowerCase().includes(searchQuery.toLowerCase())
    )
  }, [searchQuery])

  const displayedInterests = useMemo(() => {
    if (searchQuery.length > 0) return filteredInterests
    return filteredInterests.slice(0, visibleLimit)
  }, [filteredInterests, visibleLimit, searchQuery])

  const hasMore = searchQuery.length === 0 && visibleLimit < filteredInterests.length

  const handleToggle = (interest: string) => {
    if (interests.includes(interest)) {
      onInterestsChange(interests.filter(i => i !== interest))
    } else {
      onInterestsChange([...interests, interest])
    }
  }

  const handleRemove = (interest: string) => {
    onInterestsChange(interests.filter(i => i !== interest))
  }

  return (
    <Dialog open={open} onOpenChange={(o) => {
      onOpenChange(o)
      if (!o) {
        setSearchQuery('')
        setVisibleLimit(ITEMS_PER_PAGE)
      }
    }}>
      <DialogContent className="sm:max-w-[550px] p-0 overflow-hidden border-0 shadow-2xl flex flex-col max-h-[85vh]">
        <DialogHeader className="p-6 bg-secondary text-white space-y-1 flex-shrink-0">
          <DialogTitle className="text-2xl font-['Saira_Semi_Condensed',sans-serif] font-bold">Manage Interests</DialogTitle>
          <DialogDescription className="text-muted-foreground font-['Montserrat',sans-serif]">
            Search through {AVAILABLE_INTERESTS.length}+ topics to personalize your news feed.
          </DialogDescription>
        </DialogHeader>

        <div className="p-6 space-y-4 flex-1 overflow-hidden flex flex-col">
          {/* Search */}
          <div className="relative flex-shrink-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              placeholder="Type to filter topics..."
              className="flex h-11 w-full rounded-md border border-border bg-muted/50 px-10 py-2 text-sm ring-offset-white placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-all font-['Montserrat',sans-serif]"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoFocus
            />
          </div>

          {/* Selected chips */}
          {interests.length > 0 && (
            <div className="space-y-3 flex-shrink-0">
              <div className="flex items-center justify-between">
                <Label className="text-[10px] font-bold uppercase text-primary tracking-widest">
                  Selected ({interests.length})
                </Label>
                <button
                  onClick={() => onInterestsChange([])}
                  className="text-[10px] font-bold text-muted-foreground hover:text-primary transition-colors uppercase tracking-widest"
                >
                  Clear All
                </button>
              </div>
              <div className="flex flex-wrap gap-2 max-h-[100px] overflow-y-auto pr-1">
                {interests.map((interest) => (
                  <Badge
                    key={`selected-${interest}`}
                    className="bg-secondary hover:bg-secondary/90 text-white border-none py-1.5 px-3 rounded-full flex items-center gap-2 group animate-in fade-in zoom-in duration-200"
                  >
                    <span className="text-[11px] font-semibold">{interest}</span>
                    <X
                      className="h-3 w-3 cursor-pointer text-muted-foreground group-hover:text-white transition-colors"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleRemove(interest)
                      }}
                    />
                  </Badge>
                ))}
              </div>
            </div>
          )}

          <div className="h-px bg-muted flex-shrink-0" />

          {/* Available topics */}
          <div className="space-y-3 flex-1 overflow-hidden flex flex-col">
            <Label className="text-[10px] font-bold uppercase text-muted-foreground tracking-widest flex-shrink-0">
              {searchQuery ? `Search Results (${filteredInterests.length})` : 'All Topics'}
            </Label>

            <ScrollArea className="flex-1 pr-4 -mr-4">
              <div className="flex flex-wrap gap-2 pb-4">
                {displayedInterests.length === 0 ? (
                  <div className="w-full py-12 text-center space-y-2">
                    <Search className="h-8 w-8 text-muted-foreground mx-auto" />
                    <p className="text-sm text-muted-foreground font-medium">No matches for &quot;{searchQuery}&quot;</p>
                  </div>
                ) : (
                  displayedInterests.map((interest) => {
                    const isSelected = interests.includes(interest)
                    return (
                      <button
                        key={interest}
                        onClick={() => handleToggle(interest)}
                        className={`px-3 py-1.5 rounded-full text-xs font-['Montserrat',sans-serif] font-semibold transition-all border flex items-center gap-1.5 ${
                          isSelected
                            ? 'bg-secondary text-white border-secondary'
                            : 'bg-white text-foreground border-border hover:border-primary hover:text-primary hover:bg-primary/5 active:scale-95'
                        }`}
                      >
                        {interest}
                        {isSelected && <Check className="h-3 w-3" />}
                      </button>
                    )
                  })
                )}

                {hasMore && (
                  <div className="w-full flex justify-center py-4">
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-secondary-foreground font-bold text-xs border-border hover:bg-muted"
                      onClick={() => setVisibleLimit(prev => prev + ITEMS_PER_PAGE)}
                    >
                      Load More Topics
                    </Button>
                  </div>
                )}
              </div>
            </ScrollArea>
          </div>
        </div>

        <DialogFooter className="p-4 bg-muted border-t border-border flex justify-between items-center flex-shrink-0">
          <p className="text-[10px] text-muted-foreground font-medium font-['Montserrat',sans-serif]">
            Changes are saved when you close this dialog.
          </p>
          <Button
            className="bg-secondary hover:bg-secondary/90 text-white font-bold px-8"
            onClick={() => onOpenChange(false)}
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
