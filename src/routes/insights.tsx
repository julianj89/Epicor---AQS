import { useState } from 'react'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { getSessionFn } from '~/server/auth-server'
import { getInsightsFn } from '~/server/insights-server'
import { formatEur } from '~/lib/money'
import {
  InsightsApprovalRequestsBarChart,
  InsightsBasketBucketsChart,
  InsightsByStatusChart,
  InsightsCoverageChart,
  InsightsGeoTermsCharts,
  InsightsMonthOverMonthChart,
  InsightsProductsCharts,
  InsightsRepPerformanceCharts,
  InsightsSyncPieChart,
  InsightsTopCustomersChart,
  InsightsTopPartsByRepCharts,
  InsightsWeeklyCadenceChart,
} from '~/components/insights-charts'

export const Route = createFileRoute('/insights')({
  beforeLoad: async () => {
    const user = await getSessionFn()
    if (!user) throw redirect({ to: '/login' })
    if (user.role !== 'sales_manager' && user.role !== 'admin') {
      throw redirect({ to: '/' })
    }
  },
  loader: async () => getInsightsFn({ data: {} }),
  component: InsightsPage,
})

function pct(n: number | null | undefined, digits = 1) {
  if (n == null || Number.isNaN(n)) return '—'
  return `${n.toFixed(digits)}%`
}

function hoursLabel(h: number | null | undefined) {
  if (h == null || Number.isNaN(h)) return '—'
  if (h < 48) return `${h.toFixed(1)} h`
  return `${(h / 24).toFixed(1)} d`
}

function InsightsPage() {
  const initial = Route.useLoaderData()
  const [days, setDays] = useState(initial.days)
  const [data, setData] = useState(initial)
  const [repView, setRepView] = useState<'creator' | 'assigned'>('creator')
  const [advancedOpen, setAdvancedOpen] = useState(false)

  async function reload(nextDays: number) {
    setDays(nextDays)
    const d = await getInsightsFn({ data: { days: nextDays } })
    setData(d)
  }

  const repRows =
    repView === 'creator' ? data.byRepCreator : data.byRepAssigned

  return (
    <div className="mx-auto max-w-6xl p-6">
      <h1 className="text-2xl font-semibold">Insights</h1>
      <p className="mt-2 text-sm text-slate-400">
        Quote activity by created date. Charts use the selected period except{' '}
        <strong className="text-slate-300">month over month</strong>, which always shows the last 12 UTC calendar months.
        Epicor sync log uses sync timestamps.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-sm text-slate-400">Period</span>
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => void reload(d)}
            className={`rounded-md px-3 py-1.5 text-sm ${
              days === d
                ? 'bg-[var(--color-accent)] text-white'
                : 'border border-[var(--color-border)] text-slate-300 hover:bg-slate-800'
            }`}
          >
            {d} days
          </button>
        ))}
      </div>

      {/* Summary KPIs */}
      <h2 className="mt-10 text-lg font-medium text-white">Summary</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Quotes" value={String(data.totalQuotes)} />
        <Kpi label="Volume" value={formatEur(data.totalVolume)} />
        <Kpi
          label="Avg quote size"
          value={formatEur(data.avgQuoteSize)}
        />
        <Kpi
          label="Avg quote discount %"
          value={pct(data.avgDiscountQuotePct, 1)}
        />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Prior period quotes"
          value={`${data.priorPeriodQuotes} (${days}d before)`}
        />
        <Kpi
          label="Prior period volume"
          value={formatEur(data.priorPeriodVolume)}
        />
        <Kpi
          label="Quotes ≥10% header discount"
          value={String(data.quotesDiscountQuoteGte10Pct)}
        />
        <Kpi
          label="Distinct customers"
          value={String(data.distinctCustomersInPeriod)}
        />
      </div>

      {/* Month over month — last 12 calendar months (UTC), independent of period chips */}
      <h2 className="mt-10 text-lg font-medium text-white">
        Month over month
      </h2>
      <p className="mt-1 text-xs text-slate-500">
        Last 12 calendar months (UTC). Hover points for quote/volume and month-over-month
        change vs the prior month.
      </p>
      <div className="mt-4">
        <InsightsMonthOverMonthChart data={data} />
      </div>

      {/* Governance */}
      <h2 className="mt-10 text-lg font-medium text-white">
        Approvals &amp; governance
      </h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Pending approvals (now)"
          value={String(data.approvalPendingSnapshot)}
        />
        <Kpi
          label="Approval requests filed (period)"
          value={String(data.approvalsRequestedInPeriod)}
        />
        <Kpi
          label="Resolved approved (period)"
          value={String(data.approvalsReviewedInPeriod.approved)}
        />
        <Kpi
          label="Resolved rejected (period)"
          value={String(data.approvalsReviewedInPeriod.rejected)}
        />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Median time to decision"
          value={hoursLabel(data.approvalsReviewedInPeriod.medianHoursToDecision)}
        />
        <Kpi
          label="Avg time to decision"
          value={hoursLabel(data.approvalsReviewedInPeriod.avgHoursToDecision)}
        />
        <Kpi
          label="Quote rejected (status)"
          value={`${data.funnel.rejectedQuotesCount} · ${formatEur(data.funnel.rejectedQuotesVolume)}`}
        />
        <Kpi
          label="Approval rejected (discount)"
          value={String(data.funnel.rejectedApprovalCount)}
        />
      </div>
      <p className="mt-2 text-xs text-slate-500">
        <Link to="/approvals" className="text-[var(--color-accent)] hover:underline">
          Open pending approvals
        </Link>
      </p>

      {/* Funnel & sync reliability */}
      <h2 className="mt-10 text-lg font-medium text-white">Funnel &amp; Epicor</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Synced volume share"
          value={pct(data.funnel.syncedVolumeSharePct)}
        />
        <Kpi
          label="Synced quote share"
          value={pct(data.funnel.syncedQuoteSharePct)}
        />
        <Kpi
          label="Sync log error rate"
          value={pct(data.syncHealth.errorRatePct)}
        />
        <Kpi
          label="Quotes w/ sync error (distinct)"
          value={String(data.syncHealth.distinctQuotesWithError)}
        />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Quotes w/ sync success (distinct)"
          value={String(data.syncHealth.distinctQuotesWithSuccess)}
        />
        <Kpi
          label="Epicor quote # on quote"
          value={pct(data.epicorQuoteNumLinkedPct)}
        />
        <Kpi
          label="Median hours to first sync"
          value={hoursLabel(data.timeToSyncHours.median)}
        />
        <Kpi
          label="P90 hours to first sync"
          value={hoursLabel(data.timeToSyncHours.p90)}
        />
      </div>

      {/* Coverage & pipeline */}
      <h2 className="mt-10 text-lg font-medium text-white">
        Coverage &amp; pipeline hygiene
      </h2>
      <div className="mt-4 max-w-xl">
        <InsightsCoverageChart data={data} />
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Open quotes stale 7d+"
          value={String(data.stalePipeline.openStale7d)}
        />
        <Kpi
          label="Open quotes stale 14d+"
          value={String(data.stalePipeline.openStale14d)}
        />
        <Kpi
          label="Top 5 customers share"
          value={pct(data.topCustomersConcentrationPct)}
        />
        <Kpi
          label="Customers &gt;1 quote (heuristic)"
          value={String(data.customerRepeat.customersWithMultipleQuotes)}
        />
        <Kpi
          label="Customers single-quote (heuristic)"
          value={String(data.customerRepeat.customersSingleQuote)}
        />
      </div>

      {/* Basket & discounts */}
      <h2 className="mt-10 text-lg font-medium text-white">Basket &amp; discounts</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Avg lines / quote"
          value={
            data.basket.avgLinesPerQuote != null
              ? data.basket.avgLinesPerQuote.toFixed(2)
              : '—'
          }
        />
        <Kpi
          label="Kit lines share"
          value={pct(data.basket.kitLineSharePct)}
        />
        <Kpi
          label="Kit line rows"
          value={String(data.basket.kitLineCount)}
        />
        <Kpi
          label="Avg line disc % (when &gt;0)"
          value={pct(data.avgLineDiscountPctWhenEnabled, 1)}
        />
      </div>
      <div className="mt-4 max-w-xl">
        <InsightsBasketBucketsChart data={data} />
      </div>

      {/* Weekly cadence */}
      <h2 className="mt-10 text-lg font-medium text-white">Weekly cadence</h2>
      <p className="mt-1 text-xs text-slate-500">
        Weeks in the selected period (UTC week boundaries).
      </p>
      <div className="mt-4">
        <InsightsWeeklyCadenceChart data={data} />
      </div>

      {/* Rep performance */}
      <div className="mt-10 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium text-white">Sales by rep</h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setRepView('creator')}
            className={`rounded-md px-3 py-1.5 text-sm ${
              repView === 'creator'
                ? 'bg-[var(--color-accent)] text-white'
                : 'border border-[var(--color-border)] text-slate-300 hover:bg-slate-800'
            }`}
          >
            Created by
          </button>
          <button
            type="button"
            onClick={() => setRepView('assigned')}
            className={`rounded-md px-3 py-1.5 text-sm ${
              repView === 'assigned'
                ? 'bg-[var(--color-accent)] text-white'
                : 'border border-[var(--color-border)] text-slate-300 hover:bg-slate-800'
            }`}
          >
            Assigned agent
          </button>
        </div>
      </div>
      <div className="mt-4">
        <InsightsRepPerformanceCharts repRows={repRows} />
      </div>

      <h3 className="mt-10 text-base font-medium text-slate-200">
        Approval requests filed by rep (period)
      </h3>
      <div className="mt-3 max-w-2xl">
        <InsightsApprovalRequestsBarChart data={data} />
      </div>

      {/* Geography & terms */}
      <h2 className="mt-10 text-lg font-medium text-white">
        Sales by location &amp; terms
      </h2>
      <div className="mt-4">
        <InsightsGeoTermsCharts data={data} />
      </div>

      {/* Products */}
      <h2 className="mt-10 text-lg font-medium text-white">Products</h2>
      <div className="mt-4">
        <InsightsProductsCharts data={data} />
      </div>

      <button
        type="button"
        onClick={() => setAdvancedOpen(!advancedOpen)}
        className="mt-8 text-sm text-[var(--color-accent)] hover:underline"
      >
        {advancedOpen ? 'Hide' : 'Show'} advanced — top parts by rep
      </button>
      {advancedOpen ? (
        <div className="mt-4">
          <InsightsTopPartsByRepCharts blocks={data.topPartsByRep} />
        </div>
      ) : null}

      {/* Status & customers & sync log */}
      <h2 className="mt-10 text-lg font-medium text-white">
        Pipeline status &amp; Epicor sync
      </h2>
      <div className="mt-4 grid gap-6 lg:grid-cols-2">
        <InsightsByStatusChart data={data} />
        <InsightsSyncPieChart data={data} />
      </div>

      <h2 className="mt-10 text-lg font-medium text-white">Top customers</h2>
      <div className="mt-4">
        <InsightsTopCustomersChart data={data} />
      </div>

      <p className="mt-8 text-sm">
        <Link to="/" className="text-[var(--color-accent)] hover:underline">
          Back home
        </Link>
      </p>
    </div>
  )
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)] p-4">
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-white">{value}</p>
    </div>
  )
}
