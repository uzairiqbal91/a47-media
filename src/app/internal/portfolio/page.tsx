import { PortfolioManager } from '@/components/portfolio/PortfolioManager'
import { listPortfolioPieces } from '@/lib/portfolio/store'
import { requireStaffPage } from '../staff-gate'

/**
 * ENG-1783 — staff add, edit, hide, reorder and star the pieces on a47media.com/showcase. Gated here
 * as well as in `layout.tsx`: this page reads hidden pieces, and a page can render without its layout.
 */
export default async function PortfolioPage() {
  await requireStaffPage('/internal/portfolio')
  const pieces = await listPortfolioPieces({ visibleOnly: false })
  return <PortfolioManager pieces={pieces} />
}
