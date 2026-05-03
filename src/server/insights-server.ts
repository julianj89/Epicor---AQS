import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  sql,
} from 'drizzle-orm'
import {
  approvalRequests,
  epicorSyncLog,
  profiles,
  quoteLines,
  quotes,
  users,
} from '~/db/schema'
import { requireRole } from './auth-guard'

function pctChange(prev: number | null, cur: number): number | null {
  if (prev === null) return null
  if (prev === 0) return cur === 0 ? 0 : null
  return ((cur - prev) / prev) * 100
}

/** Twelve UTC month starts ending in the current month (YYYY-MM keys). */
function lastTwelveUtcMonthKeys(now: Date): string[] {
  const keys: string[] = []
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth()
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - i, 1))
    keys.push(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
    )
  }
  return keys
}

const insightsSchema = z.object({
  days: z.number().min(1).max(365).optional(),
})

/** Line net before quote-level discount — matches `computeTotals` in quote-server (line segment only). */
function lineNetExpr() {
  return sql<number>`
    ${quoteLines.quantity} * ${quoteLines.unitPrice} * (
      CASE WHEN ${quotes.lineDiscountsEnabled}
      THEN (1.0::double precision - LEAST(100::double precision, GREATEST(0::double precision, ${quoteLines.discountLinePct})) / 100.0)
      ELSE 1.0::double precision END
    )
  `
}

export type InsightsData = ReturnType<typeof emptyInsights>

function emptyInsights(days: number) {
  return {
    days,
    totalQuotes: 0,
    totalVolume: 0,
    priorPeriodQuotes: 0,
    priorPeriodVolume: 0,
    avgQuoteSize: 0,
    avgDiscountQuotePct: 0,
    quotesDiscountQuoteGte10Pct: 0,
    approvalPendingSnapshot: 0,
    approvalsReviewedInPeriod: {
      approved: 0,
      rejected: 0,
      avgHoursToDecision: null as number | null,
      medianHoursToDecision: null as number | null,
    },
    approvalsRequestedInPeriod: 0,
    funnel: {
      syncedVolumeSharePct: null as number | null,
      syncedQuoteSharePct: null as number | null,
      rejectedQuotesCount: 0,
      rejectedQuotesVolume: 0,
      rejectedApprovalCount: 0,
    },
    syncHealth: {
      errorRatePct: null as number | null,
      distinctQuotesWithError: 0,
      distinctQuotesWithSuccess: 0,
    },
    byStatus: [] as {
      status: string
      count: number
      volume: number
    }[],
    byRepCreator: [] as {
      email: string
      displayName: string
      salesRepCode: string | null
      count: number
      volume: number
      syncedPct: number
      pendingApprovalPct: number
    }[],
    byRepAssigned: [] as {
      email: string
      displayName: string
      salesRepCode: string | null
      count: number
      volume: number
      syncedPct: number
      pendingApprovalPct: number
    }[],
    byCustomer: [] as {
      label: string
      count: number
      volume: number
    }[],
    topCustomersConcentrationPct: null as number | null,
    distinctCustomersInPeriod: 0,
    coverage: {
      sameCreatorAndAgentCount: 0,
      sameCreatorAndAgentVolume: 0,
      differentAgentCount: 0,
      differentAgentVolume: 0,
      creatorOnlyNoAgentCount: 0,
      creatorOnlyNoAgentVolume: 0,
    },
    cadenceWeekly: [] as {
      weekStart: string
      quoteCount: number
      volume: number
    }[],
    stalePipeline: {
      openStale7d: 0,
      openStale14d: 0,
    },
    basket: {
      avgLinesPerQuote: null as number | null,
      kitLineCount: 0,
      nonKitLineCount: 0,
      kitLineSharePct: null as number | null,
      lineBuckets: [] as { bucket: string; count: number }[],
    },
    avgLineDiscountPctWhenEnabled: null as number | null,
    byCity: [] as { city: string; count: number; volume: number }[],
    byTerms: [] as { terms: string; count: number; volume: number }[],
    topParts: [] as {
      partNum: string
      description: string | null
      revenue: number
      qty: number
      quoteCount: number
    }[],
    byTypeCode: [] as {
      typeCode: string
      volume: number
      lineCount: number
      pctOfLines: number
    }[],
    approvalRequestsByRep: [] as { email: string; requestCount: number }[],
    customerRepeat: {
      customersWithMultipleQuotes: 0,
      customersSingleQuote: 0,
    },
    epicorQuoteNumLinkedPct: null as number | null,
    timeToSyncHours: {
      median: null as number | null,
      p90: null as number | null,
    },
    topPartsByRep: [] as {
      repEmail: string
      parts: { partNum: string; revenue: number }[]
    }[],
    syncByStatus: [] as { status: string; count: number }[],
    /** Last 12 calendar months (UTC), quotes + volume with MoM % vs prior month. */
    monthByMonth: [] as {
      monthKey: string
      quoteCount: number
      volume: number
      quotesMoMPct: number | null
      volumeMoMPct: number | null
    }[],
  }
}

export const getInsightsFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) => insightsSchema.parse(d ?? {}))
  .handler(async ({ data }) => {
    await requireRole('sales_manager', 'admin')
    const days = data.days ?? 30
    const empty = emptyInsights(days)
    if (!process.env.DATABASE_URL) {
      return empty
    }
    const { getDb } = await import('~/db')
    const db = await getDb()

    const now = new Date()
    const fromDate = new Date(now)
    fromDate.setDate(fromDate.getDate() - days)
    const prevFromDate = new Date(now)
    prevFromDate.setDate(prevFromDate.getDate() - days * 2)

    const monthKeysUtc = lastTwelveUtcMonthKeys(now)
    const monthRangeStart = new Date(`${monthKeysUtc[0]}-01T00:00:00.000Z`)

    const lineNet = lineNetExpr()

    const [
      byStatus,
      tot,
      priorTot,
      byRepCreatorRaw,
      byRepAssignedRaw,
      byCustomerRaw,
      syncByStatus,
      pendingSnap,
      approvalsResolvedAgg,
      approvalsRequestedCountRow,
      distinctCustomersRow,
      coverageRows,
      stale7,
      stale14,
      basketLines,
      basketBuckets,
      avgLineDisc,
      byCityRaw,
      byTermsRaw,
      topPartsRaw,
      byTypeRaw,
      approvalByReqRep,
      repeatCustomers,
      epicorLinked,
      syncDistinct,
      kitCounts,
      weeklyCadence,
      monthByMonthRaw,
      topConcRow,
      timeSyncRow,
      topPartsByRepRows,
    ] = await Promise.all([
      db
        .select({
          status: quotes.status,
          count: sql<number>`count(*)::int`,
          volume: sql<number>`coalesce(sum(${quotes.total})::double precision, 0)`,
        })
        .from(quotes)
        .where(gte(quotes.createdAt, fromDate))
        .groupBy(quotes.status),

      db
        .select({
          n: sql<number>`count(*)::int`,
          v: sql<number>`coalesce(sum(${quotes.total})::double precision, 0)`,
          avgDisc: sql<number>`coalesce(avg(${quotes.discountQuotePct})::double precision, 0)`,
        })
        .from(quotes)
        .where(gte(quotes.createdAt, fromDate)),

      db
        .select({
          n: sql<number>`count(*)::int`,
          v: sql<number>`coalesce(sum(${quotes.total})::double precision, 0)`,
        })
        .from(quotes)
        .where(
          and(gte(quotes.createdAt, prevFromDate), lt(quotes.createdAt, fromDate)),
        ),

      db
        .select({
          email: users.email,
          fullName: profiles.fullName,
          salesRepCode: profiles.salesRepCode,
          count: sql<number>`count(*)::int`,
          volume: sql<number>`coalesce(sum(${quotes.total})::double precision, 0)`,
          syncedCount: sql<number>`count(*) filter (where ${quotes.status} = 'synced')::int`,
          pendingApprovalCount: sql<number>`count(*) filter (where ${quotes.status} = 'pending_approval')::int`,
        })
        .from(quotes)
        .innerJoin(users, eq(quotes.createdById, users.id))
        .leftJoin(profiles, eq(users.id, profiles.userId))
        .where(gte(quotes.createdAt, fromDate))
        .groupBy(users.id, users.email, profiles.fullName, profiles.salesRepCode),

      db
        .select({
          email: users.email,
          fullName: profiles.fullName,
          salesRepCode: profiles.salesRepCode,
          count: sql<number>`count(*)::int`,
          volume: sql<number>`coalesce(sum(${quotes.total})::double precision, 0)`,
          syncedCount: sql<number>`count(*) filter (where ${quotes.status} = 'synced')::int`,
          pendingApprovalCount: sql<number>`count(*) filter (where ${quotes.status} = 'pending_approval')::int`,
        })
        .from(quotes)
        .innerJoin(users, eq(quotes.assignedAgentId, users.id))
        .leftJoin(profiles, eq(users.id, profiles.userId))
        .where(
          and(gte(quotes.createdAt, fromDate), isNotNull(quotes.assignedAgentId)),
        )
        .groupBy(users.id, users.email, profiles.fullName, profiles.salesRepCode),

      db
        .select({
          customerName: quotes.customerName,
          customerNum: quotes.customerNum,
          count: sql<number>`count(*)::int`,
          volume: sql<number>`coalesce(sum(${quotes.total})::double precision, 0)`,
        })
        .from(quotes)
        .where(gte(quotes.createdAt, fromDate))
        .groupBy(quotes.customerName, quotes.customerNum),

      db
        .select({
          status: epicorSyncLog.status,
          count: sql<number>`count(*)::int`,
        })
        .from(epicorSyncLog)
        .where(gte(epicorSyncLog.createdAt, fromDate))
        .groupBy(epicorSyncLog.status),

      db
        .select({ n: sql<number>`count(*)::int` })
        .from(approvalRequests)
        .where(eq(approvalRequests.status, 'pending')),

      db.execute(sql`
        WITH resolved AS (
          SELECT ${approvalRequests.status} AS st,
            extract(epoch from (${approvalRequests.reviewedAt} - ${approvalRequests.createdAt})) / 3600.0 AS hrs
          FROM ${approvalRequests}
          WHERE ${approvalRequests.reviewedAt} >= ${fromDate}
            AND ${approvalRequests.reviewedAt} is not null
            AND ${approvalRequests.status} in ('approved', 'rejected')
        )
        SELECT
          count(*) filter (where st = 'approved')::int AS approved,
          count(*) filter (where st = 'rejected')::int AS rejected,
          avg(hrs)::double precision AS avg_h,
          percentile_cont(0.5) within group (order by hrs)::double precision AS med_h
        FROM resolved
      `),

      db
        .select({ n: sql<number>`count(*)::int` })
        .from(approvalRequests)
        .where(gte(approvalRequests.createdAt, fromDate)),

      db.execute(sql`
        SELECT count(distinct coalesce(
          nullif(trim(${quotes.customerNum}), ''),
          nullif(trim(${quotes.customerName}), ''),
          ${quotes.id}::text
        ))::int AS n
        FROM ${quotes}
        WHERE ${quotes.createdAt} >= ${fromDate}
      `),

      db.execute(sql`
        SELECT
          count(*) filter (where ${quotes.assignedAgentId} is not null AND ${quotes.assignedAgentId} = ${quotes.createdById})::int AS same_ca,
          coalesce(sum(${quotes.total}) filter (where ${quotes.assignedAgentId} is not null AND ${quotes.assignedAgentId} = ${quotes.createdById}), 0)::double precision AS same_ca_v,
          count(*) filter (where ${quotes.assignedAgentId} is not null AND ${quotes.assignedAgentId} <> ${quotes.createdById})::int AS diff_a,
          coalesce(sum(${quotes.total}) filter (where ${quotes.assignedAgentId} is not null AND ${quotes.assignedAgentId} <> ${quotes.createdById}), 0)::double precision AS diff_a_v,
          count(*) filter (where ${quotes.assignedAgentId} is null)::int AS no_agent,
          coalesce(sum(${quotes.total}) filter (where ${quotes.assignedAgentId} is null), 0)::double precision AS no_agent_v
        FROM ${quotes}
        WHERE ${quotes.createdAt} >= ${fromDate}
      `),

      db
        .select({ n: sql<number>`count(*)::int` })
        .from(quotes)
        .where(
          and(
            gte(quotes.createdAt, fromDate),
            inArray(quotes.status, ['draft', 'pending_approval', 'approved']),
            lt(
              quotes.updatedAt,
              sql`now() - interval '7 days'`,
            ),
          ),
        ),

      db
        .select({ n: sql<number>`count(*)::int` })
        .from(quotes)
        .where(
          and(
            gte(quotes.createdAt, fromDate),
            inArray(quotes.status, ['draft', 'pending_approval', 'approved']),
            lt(
              quotes.updatedAt,
              sql`now() - interval '14 days'`,
            ),
          ),
        ),

      db
        .select({
          lineCount: sql<number>`count(*)::int`,
          quoteCount: sql<number>`count(distinct ${quoteLines.quoteId})::int`,
        })
        .from(quoteLines)
        .innerJoin(quotes, eq(quoteLines.quoteId, quotes.id))
        .where(gte(quotes.createdAt, fromDate)),

      db.execute(sql`
        WITH q AS (
          SELECT ${quotes.id} AS qid, count(*)::int AS lc
          FROM ${quoteLines}
          INNER JOIN ${quotes} ON ${quoteLines.quoteId} = ${quotes.id}
          WHERE ${quotes.createdAt} >= ${fromDate}
          GROUP BY ${quotes.id}
        )
        SELECT
          count(*) filter (where lc = 1)::int AS b1,
          count(*) filter (where lc >= 2 AND lc <= 5)::int AS b25,
          count(*) filter (where lc > 5)::int AS b5p
        FROM q
      `),

      db
        .select({
          avg: sql<number>`avg(
            least(100::double precision, greatest(0::double precision, ${quoteLines.discountLinePct}))
          )::double precision`,
        })
        .from(quoteLines)
        .innerJoin(quotes, eq(quoteLines.quoteId, quotes.id))
        .where(
          and(
            gte(quotes.createdAt, fromDate),
            eq(quotes.lineDiscountsEnabled, true),
            sql`${quoteLines.discountLinePct} > 0`,
          ),
        ),

      db.execute(sql`
        SELECT
          coalesce(nullif(trim(${quotes.customerCity}), ''), '(Unknown)') AS city,
          count(*)::int AS cnt,
          coalesce(sum(${quotes.total})::double precision, 0) AS vol
        FROM ${quotes}
        WHERE ${quotes.createdAt} >= ${fromDate}
        GROUP BY 1
        ORDER BY vol DESC NULLS LAST
        LIMIT 25
      `),

      db.execute(sql`
        SELECT
          coalesce(nullif(trim(${quotes.customerTerms}), ''), '(Unknown)') AS terms,
          count(*)::int AS cnt,
          coalesce(sum(${quotes.total})::double precision, 0) AS vol
        FROM ${quotes}
        WHERE ${quotes.createdAt} >= ${fromDate}
        GROUP BY 1
        ORDER BY vol DESC NULLS LAST
        LIMIT 15
      `),

      db
        .select({
          partNum: quoteLines.partNum,
          description: sql<string>`max(${quoteLines.description})`,
          revenue: sql<number>`coalesce(sum(${lineNet})::double precision, 0)`,
          qty: sql<number>`coalesce(sum(${quoteLines.quantity})::double precision, 0)`,
          quoteCount: sql<number>`count(distinct ${quotes.id})::int`,
        })
        .from(quoteLines)
        .innerJoin(quotes, eq(quoteLines.quoteId, quotes.id))
        .where(gte(quotes.createdAt, fromDate))
        .groupBy(quoteLines.partNum)
        .orderBy(sql`coalesce(sum(${lineNet})::double precision, 0) desc`)
        .limit(20),

      db.execute(sql`
        SELECT
          coalesce(nullif(trim(${quoteLines.typeCode}), ''), '(Unknown)') AS tc,
          coalesce(sum(
            ${quoteLines.quantity} * ${quoteLines.unitPrice} * (
              CASE WHEN ${quotes.lineDiscountsEnabled}
              THEN (1.0::double precision - LEAST(100::double precision, GREATEST(0::double precision, ${quoteLines.discountLinePct})) / 100.0)
              ELSE 1.0::double precision END
            )
          )::double precision, 0) AS vol,
          count(*)::int AS lc
        FROM ${quoteLines}
        INNER JOIN ${quotes} ON ${quoteLines.quoteId} = ${quotes.id}
        WHERE ${quotes.createdAt} >= ${fromDate}
        GROUP BY 1
        ORDER BY vol DESC NULLS LAST
        LIMIT 20
      `),

      db
        .select({
          email: users.email,
          requestCount: sql<number>`count(*)::int`,
        })
        .from(approvalRequests)
        .innerJoin(users, eq(approvalRequests.requestedById, users.id))
        .where(gte(approvalRequests.createdAt, fromDate))
        .groupBy(users.id, users.email),

      db.execute(sql`
        WITH keys AS (
          SELECT coalesce(nullif(trim(${quotes.customerNum}), ''), nullif(trim(${quotes.customerName}), ''), ${quotes.id}::text) AS k
          FROM ${quotes}
          WHERE ${quotes.createdAt} >= ${fromDate}
        ),
        agg AS (SELECT k, count(*)::int AS c FROM keys GROUP BY k)
        SELECT
          count(*) filter (where c > 1)::int AS multi_cust,
          count(*) filter (where c = 1)::int AS single_cust
        FROM agg
      `),

      db
        .select({ n: sql<number>`count(*)::int` })
        .from(quotes)
        .where(
          and(
            gte(quotes.createdAt, fromDate),
            isNotNull(quotes.epicorQuoteNum),
            sql`trim(${quotes.epicorQuoteNum}) <> ''`,
          ),
        ),

      db.execute(sql`
        SELECT
          count(distinct quote_id) filter (where status = 'error')::int AS err_q,
          count(distinct quote_id) filter (where status = 'success')::int AS ok_q
        FROM ${epicorSyncLog}
        WHERE ${epicorSyncLog.createdAt} >= ${fromDate}
      `),

      db.execute(sql`
        SELECT
          count(*) filter (where ${quoteLines.isKit})::int AS kc,
          count(*) filter (where not ${quoteLines.isKit})::int AS nkc
        FROM ${quoteLines}
        INNER JOIN ${quotes} ON ${quoteLines.quoteId} = ${quotes.id}
        WHERE ${quotes.createdAt} >= ${fromDate}
      `),

      db.execute(sql`
        SELECT
          date_trunc('week', ${quotes.createdAt} AT TIME ZONE 'UTC') AS wk,
          count(*)::int AS qc,
          coalesce(sum(${quotes.total})::double precision, 0) AS vol
        FROM ${quotes}
        WHERE ${quotes.createdAt} >= ${fromDate}
        GROUP BY 1
        ORDER BY 1
      `),

      db.execute(sql`
        SELECT
          to_char(date_trunc('month', ${quotes.createdAt} AT TIME ZONE 'UTC'), 'YYYY-MM') AS mk,
          count(*)::int AS qc,
          coalesce(sum(${quotes.total})::double precision, 0) AS vol
        FROM ${quotes}
        WHERE ${quotes.createdAt} >= ${monthRangeStart}
        GROUP BY 1
        ORDER BY 1
      `),

      db.execute(sql`
        WITH cust AS (
          SELECT
            coalesce(nullif(trim(${quotes.customerNum}), ''), nullif(trim(${quotes.customerName}), ''), '(unknown)') AS ck,
            sum(${quotes.total})::double precision AS vol
          FROM ${quotes}
          WHERE ${quotes.createdAt} >= ${fromDate}
          GROUP BY 1
        ),
        ranked AS (
          SELECT vol FROM cust ORDER BY vol DESC LIMIT 5
        )
        SELECT coalesce(sum(vol), 0)::double precision AS top5
        FROM ranked
      `),

      db.execute(sql`
        WITH first_success AS (
          SELECT quote_id, min(created_at) AS first_ok
          FROM ${epicorSyncLog}
          WHERE status = 'success'
          GROUP BY quote_id
        )
        SELECT
          percentile_cont(0.5) within group (order by extract(epoch from (fs.first_ok - q.created_at)) / 3600.0)::double precision AS med_h,
          percentile_cont(0.9) within group (order by extract(epoch from (fs.first_ok - q.created_at)) / 3600.0)::double precision AS p90_h
        FROM ${quotes} q
        INNER JOIN first_success fs ON fs.quote_id = q.id
        WHERE q.created_at >= ${fromDate}
      `),

      db.execute(sql`
        WITH rep_rev AS (
          SELECT
            u.email AS rep_email,
            l.part_num,
            sum(
              l.quantity * l.unit_price * (
                CASE WHEN q.line_discounts_enabled
                THEN (1.0::double precision - LEAST(100::double precision, GREATEST(0::double precision, l.discount_line_pct)) / 100.0)
                ELSE 1.0::double precision END
              )
            )::double precision AS rev
          FROM ${quoteLines} l
          INNER JOIN ${quotes} q ON l.quote_id = q.id
          INNER JOIN ${users} u ON q.created_by_id = u.id
          WHERE q.created_at >= ${fromDate}
          GROUP BY u.email, l.part_num
        ),
        ranked AS (
          SELECT
            rep_email,
            part_num,
            rev,
            row_number() OVER (PARTITION BY rep_email ORDER BY rev DESC) AS rk
          FROM rep_rev
        )
        SELECT rep_email, part_num, rev
        FROM ranked
        WHERE rk <= 3
        ORDER BY rep_email, rk
      `),
    ])

    const totRow = tot[0]
    const priorRow = priorTot[0]
    const pendingRow = pendingSnap[0]
    const approvalsRequestedRow = approvalsRequestedCountRow[0]
    const basketAgg = basketLines[0]
    const avgLineDiscRow = avgLineDisc[0]
    const epicorLinkedRow = epicorLinked[0]
    const stale7Row = stale7[0]
    const stale14Row = stale14[0]

    const totalQuotes = Number(totRow?.n ?? 0)
    const totalVolume = Number(totRow?.v ?? 0)
    const avgQuoteSize =
      totalQuotes > 0 ? totalVolume / totalQuotes : 0
    const avgDiscountQuotePct = Number(totRow?.avgDisc ?? 0)

    const [discHigh] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(quotes)
      .where(
        and(
          gte(quotes.createdAt, fromDate),
          sql`${quotes.discountQuotePct} >= 10`,
        ),
      )

    const rejectedStatusRow = byStatus.find((r) => r.status === 'rejected')
    const syncedStatusRow = byStatus.find((r) => r.status === 'synced')

    const rejectedQuotesCount = Number(rejectedStatusRow?.count ?? 0)
    const rejectedQuotesVolume = Number(rejectedStatusRow?.volume ?? 0)
    const syncedVolume = Number(syncedStatusRow?.volume ?? 0)
    const syncedCount = Number(syncedStatusRow?.count ?? 0)

    const [rejApp] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(approvalRequests)
      .where(
        and(
          gte(approvalRequests.reviewedAt, fromDate),
          eq(approvalRequests.status, 'rejected'),
        ),
      )

    const funnel = {
      syncedVolumeSharePct:
        totalVolume > 0 ? (syncedVolume / totalVolume) * 100 : null,
      syncedQuoteSharePct:
        totalQuotes > 0 ? (syncedCount / totalQuotes) * 100 : null,
      rejectedQuotesCount,
      rejectedQuotesVolume,
      rejectedApprovalCount: Number(rejApp?.n ?? 0),
    }

    const syncRows = syncByStatus.map((r) => ({
      status: r.status,
      count: Number(r.count),
    }))
    const errLog = syncRows.find((s) => s.status === 'error')?.count ?? 0
    const okLog = syncRows.find((s) => s.status === 'success')?.count ?? 0
    const denomSync = errLog + okLog
    const syncHealth = {
      errorRatePct: denomSync > 0 ? (errLog / denomSync) * 100 : null,
      distinctQuotesWithError: Number(
        (syncDistinct.rows[0] as { err_q: string | number })?.err_q ?? 0,
      ),
      distinctQuotesWithSuccess: Number(
        (syncDistinct.rows[0] as { ok_q: string | number })?.ok_q ?? 0,
      ),
    }

    const arRow = approvalsResolvedAgg.rows[0] as
      | {
          approved: string | number | null
          rejected: string | number | null
          avg_h: string | number | null
          med_h: string | number | null
        }
      | undefined

    const approvalsReviewedInPeriod = {
      approved: Number(arRow?.approved ?? 0),
      rejected: Number(arRow?.rejected ?? 0),
      avgHoursToDecision:
        arRow?.avg_h != null ? Number(arRow.avg_h) : null,
      medianHoursToDecision:
        arRow?.med_h != null ? Number(arRow.med_h) : null,
    }

    const distinctCustomersInPeriod = Number(
      (distinctCustomersRow.rows[0] as { n: string | number })?.n ?? 0,
    )

    const cov = coverageRows.rows[0] as
      | {
          same_ca: string | number
          same_ca_v: string | number
          diff_a: string | number
          diff_a_v: string | number
          no_agent: string | number
          no_agent_v: string | number
        }
      | undefined

    const bucketRow = basketBuckets.rows[0] as
      | {
          b1: string | number
          b25: string | number
          b5p: string | number
        }
      | undefined

    const lineBuckets = [
      { bucket: '1 line', count: Number(bucketRow?.b1 ?? 0) },
      { bucket: '2–5 lines', count: Number(bucketRow?.b25 ?? 0) },
      { bucket: '6+ lines', count: Number(bucketRow?.b5p ?? 0) },
    ]

    const lc = Number(basketAgg?.lineCount ?? 0)
    const qcBasket = Number(basketAgg?.quoteCount ?? 0)
    const kitRow = kitCounts.rows[0] as
      | { kc: string | number; nkc: string | number }
      | undefined
    const kitLineCount = Number(kitRow?.kc ?? 0)
    const nonKitLineCount = Number(kitRow?.nkc ?? 0)
    const kitTotal = kitLineCount + nonKitLineCount

    const top5Sum = Number(
      (topConcRow.rows[0] as { top5: string | number })?.top5 ?? 0,
    )

    const ts = timeSyncRow.rows[0] as
      | { med_h: string | number | null; p90_h: string | number | null }
      | undefined

    const repRows = (topPartsByRepRows.rows ?? []) as {
      rep_email: string
      part_num: string
      rev: string | number
    }[]

    const topPartsByRepMap = new Map<
      string,
      { partNum: string; revenue: number }[]
    >()
    for (const r of repRows) {
      const list = topPartsByRepMap.get(r.rep_email) ?? []
      list.push({
        partNum: r.part_num,
        revenue: Number(r.rev),
      })
      topPartsByRepMap.set(r.rep_email, list)
    }

    const topPartsByRepOut = [...topPartsByRepMap.entries()].map(
      ([repEmail, parts]) => ({
        repEmail,
        parts,
      }),
    )

    const repeatRow = repeatCustomers.rows[0] as
      | { multi_cust: string | number; single_cust: string | number }
      | undefined

    const highDiscCount = Number(discHigh?.n ?? 0)

    const monthAgg = new Map<string, { qc: number; vol: number }>()
    for (const r of monthByMonthRaw.rows as {
      mk: string
      qc: string | number
      vol: string | number
    }[]) {
      monthAgg.set(String(r.mk).trim(), {
        qc: Number(r.qc),
        vol: Number(r.vol),
      })
    }
    const monthKeysOrdered = lastTwelveUtcMonthKeys(now)
    let prevMonthQ: number | null = null
    let prevMonthV: number | null = null
    const monthByMonth = monthKeysOrdered.map((monthKey) => {
      const row = monthAgg.get(monthKey) ?? { qc: 0, vol: 0 }
      const quotesMoMPct = pctChange(prevMonthQ, row.qc)
      const volumeMoMPct = pctChange(prevMonthV, row.vol)
      prevMonthQ = row.qc
      prevMonthV = row.vol
      return {
        monthKey,
        quoteCount: row.qc,
        volume: row.vol,
        quotesMoMPct,
        volumeMoMPct,
      }
    })

    return {
      days,
      totalQuotes,
      totalVolume,
      priorPeriodQuotes: Number(priorRow?.n ?? 0),
      priorPeriodVolume: Number(priorRow?.v ?? 0),
      avgQuoteSize,
      avgDiscountQuotePct,
      quotesDiscountQuoteGte10Pct: highDiscCount,
      approvalPendingSnapshot: Number(pendingRow?.n ?? 0),
      approvalsReviewedInPeriod,
      approvalsRequestedInPeriod: Number(
        approvalsRequestedRow?.n ?? 0,
      ),
      funnel,
      syncHealth,
      byStatus: byStatus.map((r) => ({
        status: r.status,
        count: Number(r.count),
        volume: Number(r.volume),
      })),
      byRepCreator: byRepCreatorRaw
        .map((r) => ({
          email: r.email,
          displayName:
            (r.fullName && r.fullName.trim()) || r.email,
          salesRepCode: r.salesRepCode,
          count: Number(r.count),
          volume: Number(r.volume),
          syncedPct:
            Number(r.count) > 0
              ? (Number(r.syncedCount) / Number(r.count)) * 100
              : 0,
          pendingApprovalPct:
            Number(r.count) > 0
              ? (Number(r.pendingApprovalCount) / Number(r.count)) * 100
              : 0,
        }))
        .sort((a, b) => b.volume - a.volume)
        .slice(0, 25),
      byRepAssigned: byRepAssignedRaw
        .map((r) => ({
          email: r.email,
          displayName:
            (r.fullName && r.fullName.trim()) || r.email,
          salesRepCode: r.salesRepCode,
          count: Number(r.count),
          volume: Number(r.volume),
          syncedPct:
            Number(r.count) > 0
              ? (Number(r.syncedCount) / Number(r.count)) * 100
              : 0,
          pendingApprovalPct:
            Number(r.count) > 0
              ? (Number(r.pendingApprovalCount) / Number(r.count)) * 100
              : 0,
        }))
        .sort((a, b) => b.volume - a.volume)
        .slice(0, 25),
      byCustomer: byCustomerRaw
        .map((r) => ({
          label:
            (r.customerName && r.customerName.trim()) ||
            (r.customerNum && r.customerNum.trim()) ||
            'Unknown',
          count: Number(r.count),
          volume: Number(r.volume),
        }))
        .sort((a, b) => b.volume - a.volume)
        .slice(0, 20),
      topCustomersConcentrationPct:
        totalVolume > 0 ? (top5Sum / totalVolume) * 100 : null,
      distinctCustomersInPeriod,
      coverage: {
        sameCreatorAndAgentCount: Number(cov?.same_ca ?? 0),
        sameCreatorAndAgentVolume: Number(cov?.same_ca_v ?? 0),
        differentAgentCount: Number(cov?.diff_a ?? 0),
        differentAgentVolume: Number(cov?.diff_a_v ?? 0),
        creatorOnlyNoAgentCount: Number(cov?.no_agent ?? 0),
        creatorOnlyNoAgentVolume: Number(cov?.no_agent_v ?? 0),
      },
      cadenceWeekly: (weeklyCadence.rows as { wk: Date; qc: string | number; vol: string | number }[]).map(
        (r) => ({
          weekStart: new Date(r.wk).toISOString().slice(0, 10),
          quoteCount: Number(r.qc),
          volume: Number(r.vol),
        }),
      ),
      monthByMonth,
      stalePipeline: {
        openStale7d: Number(stale7Row?.n ?? 0),
        openStale14d: Number(stale14Row?.n ?? 0),
      },
      basket: {
        avgLinesPerQuote:
          qcBasket > 0 ? lc / qcBasket : null,
        kitLineCount,
        nonKitLineCount,
        kitLineSharePct:
          kitTotal > 0 ? (kitLineCount / kitTotal) * 100 : null,
        lineBuckets,
      },
      avgLineDiscountPctWhenEnabled:
        avgLineDiscRow?.avg != null ? Number(avgLineDiscRow.avg) : null,
      byCity: (byCityRaw.rows as { city: string; cnt: string | number; vol: string | number }[]).map(
        (r) => ({
          city: r.city,
          count: Number(r.cnt),
          volume: Number(r.vol),
        }),
      ),
      byTerms: (byTermsRaw.rows as { terms: string; cnt: string | number; vol: string | number }[]).map(
        (r) => ({
          terms: r.terms,
          count: Number(r.cnt),
          volume: Number(r.vol),
        }),
      ),
      topParts: topPartsRaw.map((r) => ({
        partNum: r.partNum,
        description: r.description,
        revenue: Number(r.revenue),
        qty: Number(r.qty),
        quoteCount: Number(r.quoteCount),
      })),
      byTypeCode: (byTypeRaw.rows as { tc: string; vol: string | number; lc: string | number }[]).map(
        (r) => {
          const lineCount = Number(r.lc)
          return {
            typeCode: r.tc,
            volume: Number(r.vol),
            lineCount,
            pctOfLines:
              kitTotal > 0 ? (lineCount / kitTotal) * 100 : 0,
          }
        },
      ),
      approvalRequestsByRep: approvalByReqRep
        .map((r) => ({
          email: r.email,
          requestCount: Number(r.requestCount),
        }))
        .sort((a, b) => b.requestCount - a.requestCount),
      customerRepeat: {
        customersWithMultipleQuotes: Number(repeatRow?.multi_cust ?? 0),
        customersSingleQuote: Number(repeatRow?.single_cust ?? 0),
      },
      epicorQuoteNumLinkedPct:
        totalQuotes > 0 ? (Number(epicorLinkedRow?.n ?? 0) / totalQuotes) * 100 : null,
      timeToSyncHours: {
        median: ts?.med_h != null ? Number(ts.med_h) : null,
        p90: ts?.p90_h != null ? Number(ts.p90_h) : null,
      },
      topPartsByRep: topPartsByRepOut,
      syncByStatus: syncRows,
    }
  })
