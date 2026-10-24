'use client'

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { SPEND_VENDORS, type ChartRow } from '@/lib/ops/spend/spend-model'

/**
 * ENG-1242 — spend per day, stacked by vendor. Colours are fixed per vendor (never by rank) and
 * stepped separately for dark mode; both sets pass the colour-blind checks. Three light-mode hues
 * sit under 3:1 against the page, which is why the same numbers are one click away as a table.
 */
const PALETTE_CSS = `
.spend-chart { --spend-byteplus:#2a78d6; --spend-openrouter:#eb6834; --spend-fal:#1baf7a; --spend-gemini:#eda100; --spend-dashscope:#e87ba4; }
.dark .spend-chart { --spend-byteplus:#3987e5; --spend-openrouter:#d95926; --spend-fal:#199e70; --spend-gemini:#c98500; --spend-dashscope:#d55181; }
`

function usd(value: number): string {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export function DailySpendChart({ rows }: { rows: ChartRow[] }) {
  const vendors = SPEND_VENDORS.filter(({ key }) => rows.some((row) => row[key] > 0))
  if (vendors.length === 0) {
    return <p className="text-sm text-muted-foreground">No spend recorded in this window.</p>
  }

  return (
    <div className="spend-chart space-y-3">
      <style>{PALETTE_CSS}</style>
      <div className="h-72 w-full" role="img" aria-label="Spend per day, stacked by vendor">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap={1}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.1} />
            <XAxis
              dataKey="date"
              tickFormatter={shortDay}
              tick={{ fontSize: 11, fill: 'currentColor', opacity: 0.6 }}
              tickLine={false}
              axisLine={false}
              minTickGap={24}
            />
            <YAxis
              tickFormatter={(value: number) => `$${value}`}
              tick={{ fontSize: 11, fill: 'currentColor', opacity: 0.6 }}
              tickLine={false}
              axisLine={false}
              width={56}
            />
            <Tooltip
              cursor={{ fill: 'currentColor', fillOpacity: 0.06 }}
              labelFormatter={(label) => shortDay(String(label))}
              formatter={(value, name) => [usd(Number(value)), String(name)]}
              contentStyle={{ fontSize: 12, borderRadius: 6 }}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} iconType="square" />
            {vendors.map(({ key, label }, i) => (
              <Bar
                key={key}
                dataKey={key}
                name={label}
                stackId="spend"
                fill={`var(--spend-${key})`}
                stroke="hsl(var(--background))"
                strokeWidth={1}
                radius={i === vendors.length - 1 ? [4, 4, 0, 0] : 0}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Show as a table</summary>
        <div className="mt-2 max-h-80 overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground border-b">
                <th className="py-1 pr-4 font-medium">Day</th>
                {vendors.map(({ key, label }) => (
                  <th key={key} className="py-1 pr-4 font-medium text-right">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.date} className="border-b last:border-0">
                  <td className="py-1 pr-4">{shortDay(row.date)}</td>
                  {vendors.map(({ key }) => (
                    <td key={key} className="py-1 pr-4 text-right tabular-nums">{usd(row[key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
