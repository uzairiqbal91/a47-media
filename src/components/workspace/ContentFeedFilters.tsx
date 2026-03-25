'use client'

interface ContentFeedFiltersProps {
  statusFilter: string
  formatFilter: string
  onStatusChange: (status: string) => void
  onFormatChange: (format: string) => void
}

const STATUS_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'draft', label: 'Draft' },
  { value: 'pending_review', label: 'Pending Review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'published', label: 'Published' },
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
  onStatusChange,
  onFormatChange,
}: ContentFeedFiltersProps) {
  return (
    <>
      <select
        value={formatFilter}
        onChange={(e) => onFormatChange(e.target.value)}
        className="px-3 py-1.5 border border-black/10 rounded text-[11px] font-['Montserrat',sans-serif] bg-white text-muted-foreground outline-none focus:ring-1 focus:ring-primary/20"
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
        className="px-3 py-1.5 border border-black/10 rounded text-[11px] font-['Montserrat',sans-serif] bg-white text-muted-foreground outline-none focus:ring-1 focus:ring-primary/20"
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
