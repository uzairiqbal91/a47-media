'use client'

interface ContentFeedFiltersProps {
  statusFilter: string
  formatFilter: string
  /** Feed triage (U14/R21): 'all' | 'automation'. Optional so callers that don't offer it are unchanged. */
  sourceFilter?: string
  onStatusChange: (status: string) => void
  onFormatChange: (format: string) => void
  onSourceChange?: (source: string) => void
}

const SOURCE_OPTIONS = [
  { value: 'all', label: 'All Sources' },
  { value: 'automation', label: 'From Automation' },
]

const STATUS_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'draft', label: 'Draft' },
  { value: 'pending_review', label: 'Pending Review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'published', label: 'Published' },
  // §15 R20 — reachable in one click rather than by scanning. NOT a `review_status` value: it keys
  // on `guideline_verdict`, and the two are independent (a piece can be editorially approved AND
  // §15-blocked, which is exactly the state that needs finding).
  { value: 'awaiting_guideline_clearance', label: 'Awaiting §15 clearance' },
  // ENG-326 R9 — the advisory queue, same control, same independence from `review_status`. It keys on
  // `article_requirements_status` (repair_failed | unchecked) and blocks nothing: this is the list of
  // pieces that shipped and want a human read. Deliberately labelled in operator language, not
  // "§15"-style shorthand — the two queues are different work.
  { value: 'requirements_flagged', label: 'Missed writing rules' },
]

const FORMAT_OPTIONS = [
  { value: 'all', label: 'All Formats' },
  { value: 'carousel', label: 'Carousel' },
  { value: 'video', label: 'Video' },
  { value: 'text', label: 'Text' },
  { value: 'audio', label: 'Audio' },
  { value: 'infographic', label: 'Infographic' },
]

export function ContentFeedFilters({
  statusFilter,
  formatFilter,
  sourceFilter,
  onStatusChange,
  onFormatChange,
  onSourceChange,
}: ContentFeedFiltersProps) {
  return (
    <>
      {onSourceChange && (
        <select
          value={sourceFilter ?? 'all'}
          onChange={(e) => onSourceChange(e.target.value)}
          className="min-h-[44px] lg:min-h-0 px-3 py-1.5 border border-black/10 rounded text-[11px] font-sans bg-card text-muted-foreground outline-none focus:ring-1 focus:ring-primary/20"
        >
          {SOURCE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      )}
      <select
        value={formatFilter}
        onChange={(e) => onFormatChange(e.target.value)}
        className="min-h-[44px] lg:min-h-0 px-3 py-1.5 border border-black/10 rounded text-[11px] font-sans bg-card text-muted-foreground outline-none focus:ring-1 focus:ring-primary/20"
      >
        {FORMAT_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <select
        value={statusFilter}
        onChange={(e) => onStatusChange(e.target.value)}
        className="min-h-[44px] lg:min-h-0 px-3 py-1.5 border border-black/10 rounded text-[11px] font-sans bg-card text-muted-foreground outline-none focus:ring-1 focus:ring-primary/20"
      >
        {STATUS_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </>
  )
}
