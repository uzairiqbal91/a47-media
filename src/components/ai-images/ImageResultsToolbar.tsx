import {
  CreationResultsToolbar,
  type CreationResultSort,
  type CreationResultView,
} from '@/components/creation/CreationResultsToolbar'

export type ImageResultSort = CreationResultSort
export type ImageResultView = CreationResultView

interface Props {
  resultCount: number
  sort?: ImageResultSort
  view?: ImageResultView
  onSortChange?: (sort: ImageResultSort) => void
  onViewChange?: (view: ImageResultView) => void
  compact?: boolean
}

export function ImageResultsToolbar({
  resultCount,
  sort = 'newest',
  view = 'grid',
  onSortChange,
  onViewChange,
  compact = false,
}: Props) {
  return (
    <CreationResultsToolbar
      resultCount={resultCount}
      itemLabel="image"
      sort={sort}
      view={view}
      onSortChange={onSortChange}
      onViewChange={onViewChange}
      compact={compact}
    />
  )
}
