import type { ReactNode } from 'react'
import type { InsightsData } from '~/server/insights-server'
import { formatEur } from '~/lib/money'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

const gridStroke = '#334155'
const tickFill = '#94a3b8'
const quotesColor = '#818cf8'
const volumeColor = '#38bdf8'
const accentSlices = ['#818cf8', '#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#94a3b8']

function truncateLabel(s: string, max = 32) {
  const t = s.trim()
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`
}

function compactEur(n: number) {
  if (n >= 1_000_000) return `€${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `€${(n / 1000).toFixed(1)}k`
  return formatEur(n)
}

function momFmt(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '—'
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(1)}%`
}

function monthLabelFromKey(monthKey: string) {
  const [y, m] = monthKey.split('-').map(Number)
  if (!y || !m) return monthKey
  return new Date(y, m - 1, 1).toLocaleString(undefined, {
    month: 'short',
    year: 'numeric',
  })
}

function ChartFrame({
  title,
  subtitle,
  height,
  children,
}: {
  title?: string
  subtitle?: string
  height: number
  children: ReactNode
}) {
  return (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)] p-4">
      {title ? (
        <p className="text-sm font-medium text-white">{title}</p>
      ) : null}
      {subtitle ? (
        <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
      ) : null}
      <div className="mt-3" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </div>
  )
}

export function InsightsMonthOverMonthChart({ data }: { data: InsightsData }) {
  const chartData = data.monthByMonth.map((r) => ({
    label: monthLabelFromKey(r.monthKey),
    quotes: r.quoteCount,
    volume: r.volume,
    quotesMoM: r.quotesMoMPct,
    volumeMoM: r.volumeMoMPct,
  }))

  if (chartData.length === 0) {
    return (
      <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)] p-8 text-center text-sm text-slate-500">
        No monthly data.
      </p>
    )
  }

  return (
    <ChartFrame
      title="Quotes & volume"
      subtitle="Bars = quotes · Line = volume · Hover for month-over-month Δ%"
      height={320}
    >
      <ComposedChart data={chartData}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
        <XAxis
          dataKey="label"
          tick={{ fill: tickFill, fontSize: 11 }}
          interval={0}
          angle={-35}
          textAnchor="end"
          height={70}
        />
        <YAxis
          yAxisId="left"
          tick={{ fill: tickFill, fontSize: 11 }}
          label={{
            value: 'Quotes',
            angle: -90,
            position: 'insideLeft',
            fill: tickFill,
            fontSize: 11,
          }}
        />
        <YAxis
          yAxisId="right"
          orientation="right"
          tick={{ fill: tickFill, fontSize: 11 }}
          tickFormatter={(v) => compactEur(Number(v))}
        />
        <Tooltip
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const row = payload[0].payload as (typeof chartData)[0]
            return (
              <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-xl">
                <p className="font-medium text-white">{row.label}</p>
                <p className="text-slate-300">Quotes: {row.quotes}</p>
                <p className="text-slate-300">Volume: {formatEur(row.volume)}</p>
                <p className="text-slate-400">Δ quotes (MoM): {momFmt(row.quotesMoM)}</p>
                <p className="text-slate-400">Δ volume (MoM): {momFmt(row.volumeMoM)}</p>
              </div>
            )
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar
          yAxisId="left"
          dataKey="quotes"
          name="Quotes"
          fill={quotesColor}
          radius={[4, 4, 0, 0]}
        />
        <Line
          yAxisId="right"
          type="monotone"
          dataKey="volume"
          name="Volume"
          stroke={volumeColor}
          strokeWidth={2}
          dot={{ r: 3, fill: volumeColor }}
        />
      </ComposedChart>
    </ChartFrame>
  )
}

export function InsightsWeeklyCadenceChart({ data }: { data: InsightsData }) {
  const chartData = data.cadenceWeekly.map((r) => ({
    label: r.weekStart,
    quotes: r.quoteCount,
    volume: r.volume,
  }))

  if (chartData.length === 0) {
    return (
      <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)] p-8 text-center text-sm text-slate-500">
        No weeks in this period.
      </p>
    )
  }

  return (
    <ChartFrame title="Quotes & volume by week (UTC)" height={300}>
      <ComposedChart data={chartData}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
        <XAxis dataKey="label" tick={{ fill: tickFill, fontSize: 11 }} />
        <YAxis yAxisId="left" tick={{ fill: tickFill, fontSize: 11 }} />
        <YAxis
          yAxisId="right"
          orientation="right"
          tick={{ fill: tickFill, fontSize: 11 }}
          tickFormatter={(v) => compactEur(Number(v))}
        />
        <Tooltip
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const row = payload[0].payload as (typeof chartData)[0]
            return (
              <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-xl">
                <p className="font-medium text-white">Week {row.label}</p>
                <p className="text-slate-300">Quotes: {row.quotes}</p>
                <p className="text-slate-300">Volume: {formatEur(row.volume)}</p>
              </div>
            )
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar
          yAxisId="left"
          dataKey="quotes"
          name="Quotes"
          fill={quotesColor}
          radius={[4, 4, 0, 0]}
        />
        <Line
          yAxisId="right"
          type="monotone"
          dataKey="volume"
          name="Volume"
          stroke={volumeColor}
          strokeWidth={2}
          dot={{ r: 3 }}
        />
      </ComposedChart>
    </ChartFrame>
  )
}

export function InsightsCoverageChart({ data }: { data: InsightsData }) {
  const chartData = [
    {
      name: 'Creator = agent',
      quotes: data.coverage.sameCreatorAndAgentCount,
    },
    {
      name: 'Different agent',
      quotes: data.coverage.differentAgentCount,
    },
    {
      name: 'No assigned agent',
      quotes: data.coverage.creatorOnlyNoAgentCount,
    },
  ]

  return (
    <ChartFrame title="Quotes by assignment segment" height={220}>
      <BarChart data={chartData}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
        <XAxis dataKey="name" tick={{ fill: tickFill, fontSize: 11 }} />
        <YAxis tick={{ fill: tickFill, fontSize: 11 }} allowDecimals={false} />
        <Tooltip
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const row = payload[0].payload as (typeof chartData)[0]
            return (
              <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-xl">
                <p className="font-medium text-white">{row.name}</p>
                <p className="text-slate-300">Quotes: {row.quotes}</p>
              </div>
            )
          }}
        />
        <Bar dataKey="quotes" name="Quotes" fill={quotesColor} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ChartFrame>
  )
}

export function InsightsBasketBucketsChart({ data }: { data: InsightsData }) {
  const chartData = data.basket.lineBuckets.map((r) => ({
    name: r.bucket,
    quotes: r.count,
  }))

  return (
    <ChartFrame title="Quotes by line-count bucket" height={220}>
      <BarChart data={chartData}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
        <XAxis dataKey="name" tick={{ fill: tickFill, fontSize: 11 }} />
        <YAxis tick={{ fill: tickFill, fontSize: 11 }} allowDecimals={false} />
        <Tooltip
          wrapperStyle={{ outline: 'none' }}
          contentStyle={{
            background: '#020617',
            border: '1px solid #475569',
            borderRadius: 8,
            fontSize: 12,
          }}
          labelStyle={{ color: '#e2e8f0' }}
        />
        <Bar dataKey="quotes" fill="#34d399" name="Quotes" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ChartFrame>
  )
}

export function InsightsByStatusChart({ data }: { data: InsightsData }) {
  const chartData = data.byStatus.map((r) => ({
    name: r.status.replace(/_/g, ' '),
    count: r.count,
    volume: r.volume,
  }))

  if (chartData.length === 0) {
    return (
      <p className="text-sm text-slate-500">No quotes in this period.</p>
    )
  }

  return (
    <ChartFrame title="Quote count & volume by status" height={300}>
      <ComposedChart data={chartData}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
        <XAxis dataKey="name" tick={{ fill: tickFill, fontSize: 11 }} />
        <YAxis yAxisId="left" tick={{ fill: tickFill, fontSize: 11 }} />
        <YAxis
          yAxisId="right"
          orientation="right"
          tick={{ fill: tickFill, fontSize: 11 }}
          tickFormatter={(v) => compactEur(Number(v))}
        />
        <Tooltip
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const row = payload[0].payload as (typeof chartData)[0]
            return (
              <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs capitalize shadow-xl">
                <p className="font-medium text-white">{row.name}</p>
                <p className="text-slate-300">Count: {row.count}</p>
                <p className="text-slate-300">Volume: {formatEur(row.volume)}</p>
              </div>
            )
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar
          yAxisId="left"
          dataKey="count"
          name="Count"
          fill={quotesColor}
          radius={[4, 4, 0, 0]}
        />
        <Line
          yAxisId="right"
          type="monotone"
          dataKey="volume"
          name="Volume"
          stroke={volumeColor}
          strokeWidth={2}
          dot={{ r: 3 }}
        />
      </ComposedChart>
    </ChartFrame>
  )
}

export function InsightsSyncPieChart({ data }: { data: InsightsData }) {
  const chartData = data.syncByStatus.map((r) => ({
    name: r.status,
    value: r.count,
  }))

  if (chartData.length === 0) {
    return (
      <p className="text-sm text-slate-500">No sync attempts in this period.</p>
    )
  }

  return (
    <ChartFrame title="Epicor sync attempts (log)" height={280}>
      <PieChart>
        <Pie
          data={chartData}
          dataKey="value"
          nameKey="name"
          cx="50%"
          cy="50%"
          innerRadius={52}
          outerRadius={88}
          paddingAngle={2}
          label={false}
        >
          {chartData.map((_, i) => (
            <Cell key={i} fill={accentSlices[i % accentSlices.length]} />
          ))}
        </Pie>
        <Legend
          wrapperStyle={{ fontSize: 12 }}
          formatter={(value) => String(value)}
        />
        <Tooltip
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const item = payload[0]
            return (
              <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs capitalize shadow-xl">
                <p className="text-slate-300">
                  {String(item.name)}: {String(item.value ?? '')}
                </p>
              </div>
            )
          }}
        />
      </PieChart>
    </ChartFrame>
  )
}

type RepRow = InsightsData['byRepCreator'][number]

export function InsightsRepPerformanceCharts({
  repRows,
}: {
  repRows: RepRow[]
}) {
  const volData = repRows.map((r) => ({
    name: truncateLabel(r.displayName || r.email),
    volume: r.volume,
    quotes: r.count,
    syncedPct: r.syncedPct,
    pendingPct: r.pendingApprovalPct,
  }))

  const quoteData = repRows.map((r) => ({
    name: truncateLabel(r.displayName || r.email),
    quotes: r.count,
  }))

  if (repRows.length === 0) {
    return (
      <p className="text-sm text-slate-500">No rep data for this view.</p>
    )
  }

  const h = Math.min(560, Math.max(260, repRows.length * 36))

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ChartFrame title="Volume by rep" height={h}>
        <BarChart layout="vertical" data={volData} margin={{ left: 8, right: 16 }}>
          <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
          <XAxis
            type="number"
            tick={{ fill: tickFill, fontSize: 11 }}
            tickFormatter={(v) => compactEur(Number(v))}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={112}
            tick={{ fill: tickFill, fontSize: 10 }}
          />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const row = payload[0].payload as (typeof volData)[0]
              return (
                <div className="max-w-xs rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-xl">
                  <p className="font-medium text-white">{row.name}</p>
                  <p className="text-slate-300">Volume: {formatEur(row.volume)}</p>
                  <p className="text-slate-400">Quotes: {row.quotes}</p>
                  <p className="text-slate-400">Synced: {row.syncedPct.toFixed(0)}%</p>
                  <p className="text-slate-400">Pending appr.: {row.pendingPct.toFixed(0)}%</p>
                </div>
              )
            }}
          />
          <Bar dataKey="volume" fill={volumeColor} radius={[0, 4, 4, 0]} />
        </BarChart>
      </ChartFrame>
      <ChartFrame title="Quote count by rep" height={h}>
        <BarChart layout="vertical" data={quoteData} margin={{ left: 8, right: 16 }}>
          <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" tick={{ fill: tickFill, fontSize: 11 }} />
          <YAxis
            type="category"
            dataKey="name"
            width={112}
            tick={{ fill: tickFill, fontSize: 10 }}
          />
          <Tooltip
            contentStyle={{
              background: '#020617',
              border: '1px solid #475569',
              borderRadius: 8,
              fontSize: 12,
            }}
          />
          <Bar dataKey="quotes" fill={quotesColor} radius={[0, 4, 4, 0]} />
        </BarChart>
      </ChartFrame>
    </div>
  )
}

export function InsightsApprovalRequestsBarChart({ data }: { data: InsightsData }) {
  const chartData = data.approvalRequestsByRep.map((r) => ({
    name: truncateLabel(r.email, 36),
    requests: r.requestCount,
  }))
  const h = chartData.length === 0 ? 120 : Math.min(400, Math.max(200, chartData.length * 32))

  if (chartData.length === 0) {
    return (
      <p className="text-sm text-slate-500">No approval requests filed.</p>
    )
  }

  return (
    <ChartFrame title="Approval requests filed by rep" height={h}>
      <BarChart layout="vertical" data={chartData} margin={{ left: 8, right: 16 }}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" tick={{ fill: tickFill, fontSize: 11 }} allowDecimals={false} />
        <YAxis type="category" dataKey="name" width={140} tick={{ fill: tickFill, fontSize: 10 }} />
        <Tooltip
          contentStyle={{
            background: '#020617',
            border: '1px solid #475569',
            borderRadius: 8,
            fontSize: 12,
          }}
        />
        <Bar dataKey="requests" fill="#fbbf24" name="Requests" radius={[0, 4, 4, 0]} />
      </BarChart>
    </ChartFrame>
  )
}

export function InsightsGeoTermsCharts({ data }: { data: InsightsData }) {
  const cityData = data.byCity.map((r) => ({
    name: truncateLabel(r.city, 28),
    volume: r.volume,
    quotes: r.count,
  }))
  const termsData = data.byTerms.map((r) => ({
    name: truncateLabel(r.terms, 28),
    volume: r.volume,
    quotes: r.count,
  }))

  const hCity = Math.min(420, Math.max(200, cityData.length * 28))
  const hTerms = Math.min(420, Math.max(200, termsData.length * 28))

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ChartFrame title="Volume by city" height={cityData.length ? hCity : 120}>
        {cityData.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            No city data.
          </div>
        ) : (
          <BarChart layout="vertical" data={cityData} margin={{ left: 4, right: 16 }}>
            <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
            <XAxis
              type="number"
              tick={{ fill: tickFill, fontSize: 11 }}
              tickFormatter={(v) => compactEur(Number(v))}
            />
            <YAxis type="category" dataKey="name" width={100} tick={{ fill: tickFill, fontSize: 10 }} />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const row = payload[0].payload as (typeof cityData)[0]
                return (
                  <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-xl">
                    <p className="font-medium text-white">{row.name}</p>
                    <p className="text-slate-300">Volume: {formatEur(row.volume)}</p>
                    <p className="text-slate-400">Quotes: {row.quotes}</p>
                  </div>
                )
              }}
            />
            <Bar dataKey="volume" fill="#34d399" radius={[0, 4, 4, 0]} />
          </BarChart>
        )}
      </ChartFrame>
      <ChartFrame title="Volume by payment terms" height={termsData.length ? hTerms : 120}>
        {termsData.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            No terms data.
          </div>
        ) : (
          <BarChart layout="vertical" data={termsData} margin={{ left: 4, right: 16 }}>
            <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
            <XAxis
              type="number"
              tick={{ fill: tickFill, fontSize: 11 }}
              tickFormatter={(v) => compactEur(Number(v))}
            />
            <YAxis type="category" dataKey="name" width={100} tick={{ fill: tickFill, fontSize: 10 }} />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const row = payload[0].payload as (typeof termsData)[0]
                return (
                  <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-xl">
                    <p className="font-medium text-white">{row.name}</p>
                    <p className="text-slate-300">Volume: {formatEur(row.volume)}</p>
                    <p className="text-slate-400">Quotes: {row.quotes}</p>
                  </div>
                )
              }}
            />
            <Bar dataKey="volume" fill="#f472b6" radius={[0, 4, 4, 0]} />
          </BarChart>
        )}
      </ChartFrame>
    </div>
  )
}

export function InsightsProductsCharts({ data }: { data: InsightsData }) {
  const partsData = data.topParts.slice(0, 15).map((r) => ({
    name: truncateLabel(r.partNum, 22),
    revenue: r.revenue,
    qty: r.qty,
    quotes: r.quoteCount,
  }))
  const typeData = data.byTypeCode.map((r) => ({
    name: truncateLabel(r.typeCode, 24),
    volume: r.volume,
    lines: r.lineCount,
  }))

  const hParts = Math.min(480, Math.max(220, partsData.length * 30))
  const hType = Math.min(480, Math.max(220, typeData.length * 28))

  return (
    <div className="space-y-8">
      <ChartFrame title="Top items — line net (top 15)" height={partsData.length ? hParts : 120}>
        {partsData.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            No lines in period.
          </div>
        ) : (
          <BarChart layout="vertical" data={partsData} margin={{ left: 4, right: 16 }}>
            <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
            <XAxis
              type="number"
              tick={{ fill: tickFill, fontSize: 11 }}
              tickFormatter={(v) => compactEur(Number(v))}
            />
            <YAxis type="category" dataKey="name" width={88} tick={{ fill: tickFill, fontSize: 9 }} />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const row = payload[0].payload as (typeof partsData)[0]
                return (
                  <div className="max-w-xs rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-xl">
                    <p className="font-mono font-medium text-white">{row.name}</p>
                    <p className="text-slate-300">Line net: {formatEur(row.revenue)}</p>
                    <p className="text-slate-400">Qty: {row.qty.toFixed(2)}</p>
                    <p className="text-slate-400">Quotes: {row.quotes}</p>
                  </div>
                )
              }}
            />
            <Bar dataKey="revenue" fill={quotesColor} radius={[0, 4, 4, 0]} />
          </BarChart>
        )}
      </ChartFrame>
      <ChartFrame title="By product type (TypeCode) — line net" height={typeData.length ? hType : 120}>
        {typeData.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            No type codes.
          </div>
        ) : (
          <BarChart layout="vertical" data={typeData} margin={{ left: 4, right: 16 }}>
            <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
            <XAxis
              type="number"
              tick={{ fill: tickFill, fontSize: 11 }}
              tickFormatter={(v) => compactEur(Number(v))}
            />
            <YAxis type="category" dataKey="name" width={96} tick={{ fill: tickFill, fontSize: 10 }} />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const row = payload[0].payload as (typeof typeData)[0]
                return (
                  <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-xl">
                    <p className="font-medium text-white">{row.name}</p>
                    <p className="text-slate-300">Line net: {formatEur(row.volume)}</p>
                    <p className="text-slate-400">Lines: {row.lines}</p>
                  </div>
                )
              }}
            />
            <Bar dataKey="volume" fill={volumeColor} radius={[0, 4, 4, 0]} />
          </BarChart>
        )}
      </ChartFrame>
    </div>
  )
}

export function InsightsTopCustomersChart({ data }: { data: InsightsData }) {
  const chartData = data.byCustomer.map((r) => ({
    name: truncateLabel(r.label, 28),
    volume: r.volume,
    quotes: r.count,
  }))
  const h = Math.min(480, Math.max(240, chartData.length * 32))

  if (chartData.length === 0) {
    return (
      <p className="text-sm text-slate-500">No customer data.</p>
    )
  }

  return (
    <ChartFrame title="Top customers — volume" height={h}>
      <BarChart layout="vertical" data={chartData} margin={{ left: 8, right: 16 }}>
        <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
        <XAxis
          type="number"
          tick={{ fill: tickFill, fontSize: 11 }}
          tickFormatter={(v) => compactEur(Number(v))}
        />
        <YAxis type="category" dataKey="name" width={120} tick={{ fill: tickFill, fontSize: 10 }} />
        <Tooltip
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null
            const row = payload[0].payload as (typeof chartData)[0]
            return (
              <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-xs shadow-xl">
                <p className="font-medium text-white">{row.name}</p>
                <p className="text-slate-300">Volume: {formatEur(row.volume)}</p>
                <p className="text-slate-400">Quotes: {row.quotes}</p>
              </div>
            )
          }}
        />
        <Bar dataKey="volume" fill="#a78bfa" radius={[0, 4, 4, 0]} />
      </BarChart>
    </ChartFrame>
  )
}

export function InsightsTopPartsByRepCharts({
  blocks,
}: {
  blocks: InsightsData['topPartsByRep']
}) {
  if (blocks.length === 0) {
    return (
      <p className="text-sm text-slate-500">No rep / part data.</p>
    )
  }

  return (
    <div className="space-y-6">
      {blocks.map((block) => {
        const chartData = block.parts.map((p) => ({
          name: truncateLabel(p.partNum, 26),
          revenue: p.revenue,
        }))
        const h = Math.min(220, Math.max(100, chartData.length * 52))
        return (
          <ChartFrame
            key={block.repEmail}
            title={block.repEmail}
            subtitle="Top parts — line net"
            height={h}
          >
            <BarChart
              layout="vertical"
              data={chartData}
              margin={{ left: 4, right: 16 }}
            >
              <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fill: tickFill, fontSize: 11 }}
                tickFormatter={(v) => compactEur(Number(v))}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={100}
                tick={{ fill: tickFill, fontSize: 10 }}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null
                  const row = payload[0].payload as (typeof chartData)[0]
                  return (
                    <div className="rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 font-mono text-xs shadow-xl">
                      <p className="text-white">{row.name}</p>
                      <p className="text-slate-300">{formatEur(row.revenue)}</p>
                    </div>
                  )
                }}
              />
              <Bar dataKey="revenue" fill="#818cf8" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ChartFrame>
        )
      })}
    </div>
  )
}
