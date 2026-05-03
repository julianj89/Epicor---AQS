import {
  asc,
  desc,
  eq,
  inArray,
  and,
  or,
  gte,
  lte,
  ilike,
} from 'drizzle-orm'
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  approvalRequests,
  discountRules,
  epicorSyncLog,
  quoteLines,
  quotes,
  profiles,
  users,
  userRoles,
} from '~/db/schema'
import { requireUser, requireRole } from './auth-guard'
import { epicorFetch, resolveEpicorConfig } from './epicor/config'
import {
  parseCustNumForEpicor,
  pushQuoteWithLines,
  fetchQuoteFromEpicor,
} from './epicor/quote-sync'
import { notifyApprovalRequested, notifyApprovalResolved } from './notify'
import { renderQuotePdfBuffer } from './quote-pdf'

async function connectDb() {
  const { getDb } = await import('~/db')
  return getDb()
}

export type DiscountCaps = {
  globalMax: number
  globalMin: number
  itemMap: Map<string, number>
  /** When set, any line or quote discount strictly above this % triggers approval. */
  requiresApprovalAbove: number | null
  agentRuleMin: number | null
  agentRuleMax: number | null
}

export async function fetchDiscountCaps(
  partNums: string[],
  assignedAgentUserId?: string | null,
): Promise<DiscountCaps> {
  const db = await connectDb()
  const globalRules = await db
    .select()
    .from(discountRules)
    .where(eq(discountRules.scope, 'global'))

  const uniq = [...new Set(partNums)].filter(Boolean)
  let itemRules =
    uniq.length === 0
      ? []
      : await db
          .select()
          .from(discountRules)
          .where(
            and(
              eq(discountRules.scope, 'item'),
              inArray(discountRules.partNum, uniq),
            ),
          )

  const g = globalRules[0]
  const globalMax = g?.maxPct ?? 100
  const globalMin = g?.minPct ?? 0
  const globalRequiresApprovalAbove =
    g?.requiresApprovalAbove != null && g.requiresApprovalAbove >= 0
      ? g.requiresApprovalAbove
      : null

  let agentRuleMin: number | null = null
  let agentRuleMax: number | null = null
  let agentRequiresApprovalAbove: number | null = null

  if (assignedAgentUserId) {
    const agentRows = await db
      .select()
      .from(discountRules)
      .where(
        and(
          eq(discountRules.scope, 'agent'),
          eq(discountRules.userId, assignedAgentUserId),
        ),
      )
    for (const r of agentRows) {
      agentRuleMin =
        agentRuleMin == null ? r.minPct : Math.max(agentRuleMin, r.minPct)
      agentRuleMax =
        agentRuleMax == null ? r.maxPct : Math.min(agentRuleMax, r.maxPct)
      if (r.requiresApprovalAbove != null && r.requiresApprovalAbove >= 0) {
        agentRequiresApprovalAbove =
          agentRequiresApprovalAbove == null
            ? r.requiresApprovalAbove
            : Math.min(agentRequiresApprovalAbove, r.requiresApprovalAbove)
      }
    }
  }

  const itemMap = new Map(itemRules.map((r) => [r.partNum!, r.maxPct]))

  const thresholds = [globalRequiresApprovalAbove, agentRequiresApprovalAbove]
    .filter((x): x is number => x != null)
  const requiresApprovalAbove =
    thresholds.length > 0 ? Math.min(...thresholds) : null

  return {
    globalMax,
    globalMin,
    itemMap,
    requiresApprovalAbove,
    agentRuleMin,
    agentRuleMax,
  }
}

function lineEffectiveMax(
  agentMax: number,
  partNum: string,
  itemMap: Map<string, number>,
  globalMax: number,
) {
  const itemCap = itemMap.get(partNum)
  return Math.min(agentMax, globalMax, itemCap ?? globalMax)
}

export function quoteNeedsApproval(args: {
  agentMax: number
  agentMin: number
  globalMin: number
  globalMax: number
  itemMap: Map<string, number>
  discountQuotePct: number
  lineDiscountsEnabled: boolean
  quoteLevelDiscountEnabled: boolean
  lines: { partNum: string; discountLinePct: number }[]
  /** Discount % strictly greater than this value requires manager approval. */
  requiresApprovalAbove?: number | null
}) {
  const reasons: string[] = []
  const dq = args.quoteLevelDiscountEnabled ? args.discountQuotePct : 0
  if (dq > args.agentMax) {
    reasons.push(
      `Quote discount ${dq}% exceeds agent maximum ${args.agentMax}%`,
    )
  }
  const floorMin = Math.max(args.agentMin, args.globalMin)
  if (args.lineDiscountsEnabled && floorMin > 0) {
    for (const ln of args.lines) {
      if (ln.discountLinePct < floorMin) {
        reasons.push(
          `Line ${ln.partNum}: ${ln.discountLinePct}% is below required minimum ${floorMin}% (user/global policy)`,
        )
      }
    }
  }
  if (args.quoteLevelDiscountEnabled && floorMin > 0 && dq < floorMin) {
    reasons.push(
      `Quote discount ${dq}% is below required minimum ${floorMin}% (user/global policy)`,
    )
  }
  for (const ln of args.lines) {
    const d = args.lineDiscountsEnabled ? ln.discountLinePct : 0
    const em = lineEffectiveMax(
      args.agentMax,
      ln.partNum,
      args.itemMap,
      args.globalMax,
    )
    if (d > em) {
      reasons.push(
        `Line ${ln.partNum}: ${d}% exceeds allowed ${em}%`,
      )
    }
  }

  const thr = args.requiresApprovalAbove
  if (thr != null && thr >= 0) {
    if (args.quoteLevelDiscountEnabled && dq > thr) {
      reasons.push(
        `Quote discount ${dq}% is above approval threshold ${thr}% (policy)`,
      )
    }
    if (args.lineDiscountsEnabled) {
      for (const ln of args.lines) {
        if (ln.discountLinePct > thr) {
          reasons.push(
            `Line ${ln.partNum}: ${ln.discountLinePct}% is above approval threshold ${thr}% (policy)`,
          )
        }
      }
    }
  }

  return { needsApproval: reasons.length > 0, reasons }
}

function computeTotals(
  lines: { quantity: number; unitPrice: number; discountLinePct: number }[],
  discountQuotePct: number,
  flags?: {
    lineDiscountsEnabled?: boolean
    quoteLevelDiscountEnabled?: boolean
  },
) {
  const lineOn = flags?.lineDiscountsEnabled !== false
  const quoteOn = flags?.quoteLevelDiscountEnabled !== false
  let subtotal = 0
  for (const ln of lines) {
    const d = lineOn
      ? Math.min(100, Math.max(0, ln.discountLinePct))
      : 0
    const lineNet =
      ln.quantity * ln.unitPrice * (1 - d / 100)
    subtotal += lineNet
  }
  const dq = quoteOn
    ? Math.min(100, Math.max(0, discountQuotePct))
    : 0
  const total = subtotal * (1 - dq / 100)
  return { subtotal, total }
}

function resolveEffectiveApproverUserId(prof: {
  discountApproverUserId: string | null
  delegatedApproverUserId: string | null
  delegationStartsAt: Date | null
  delegationEndsAt: Date | null
} | null | undefined): string | null {
  if (!prof) return null
  const now = Date.now()
  if (
    prof.delegatedApproverUserId &&
    prof.delegationStartsAt &&
    prof.delegationEndsAt
  ) {
    const s = prof.delegationStartsAt.getTime()
    const e = prof.delegationEndsAt.getTime()
    if (now >= s && now <= e) return prof.delegatedApproverUserId
  }
  return prof.discountApproverUserId
}

const quoteStatusValues = [
  'draft',
  'pending_approval',
  'approved',
  'syncing',
  'rejected',
  'synced',
] as const

const listQuotesFilterSchema = z.object({
  status: z.enum(quoteStatusValues).optional(),
  customerQuery: z.string().max(200).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  sort: z
    .enum(['updated_desc', 'updated_asc', 'total_desc', 'total_asc'])
    .optional(),
  limit: z.number().min(1).max(500).optional(),
})

function csvEscapeCell(v: string | number | null | undefined): string {
  const s = v == null ? '' : String(v)
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

const uuid = z.string().uuid()

export const listQuotesFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) => listQuotesFilterSchema.parse(d ?? {}))
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const limit = data.limit ?? 200

    const conds = []
    if (user.role === 'sales') {
      conds.push(
        or(
          eq(quotes.createdById, user.id),
          eq(quotes.assignedAgentId, user.id),
        ),
      )
    }
    if (data.status) conds.push(eq(quotes.status, data.status))
    if (data.customerQuery?.trim()) {
      const q = `%${data.customerQuery.trim()}%`
      conds.push(
        or(ilike(quotes.customerName, q), ilike(quotes.customerNum, q)),
      )
    }
    if (data.from) {
      const from = new Date(data.from)
      if (!Number.isNaN(from.getTime())) conds.push(gte(quotes.createdAt, from))
    }
    if (data.to) {
      const to = new Date(data.to)
      if (!Number.isNaN(to.getTime())) {
        const end = new Date(to)
        end.setHours(23, 59, 59, 999)
        conds.push(lte(quotes.createdAt, end))
      }
    }

    const whereClause = conds.length ? and(...conds) : undefined
    const sort = data.sort ?? 'updated_desc'
    const orderBy =
      sort === 'updated_asc'
        ? asc(quotes.updatedAt)
        : sort === 'total_desc'
          ? desc(quotes.total)
          : sort === 'total_asc'
            ? asc(quotes.total)
            : desc(quotes.updatedAt)

    const rows =
      whereClause != null
        ? await db
            .select()
            .from(quotes)
            .where(whereClause)
            .orderBy(orderBy)
            .limit(limit)
        : await db.select().from(quotes).orderBy(orderBy).limit(limit)
    return rows
  })

export const getQuoteFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) => z.object({ id: uuid }).parse(d))
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, data.id))
      .limit(1)
    if (!q) throw new Error('Quote not found')
    if (
      user.role === 'sales' &&
      q.createdById !== user.id &&
      q.assignedAgentId !== user.id
    ) {
      throw new Error('Forbidden')
    }
    const lines = await db
      .select()
      .from(quoteLines)
      .where(eq(quoteLines.quoteId, data.id))
      .orderBy(asc(quoteLines.lineNumber))
    return { quote: q, lines }
  })

export const createQuoteFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) =>
    z
      .object({
        customerNum: z.string().optional(),
        customerName: z.string().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const [q] = await db
      .insert(quotes)
      .values({
        customerNum: data.customerNum ?? null,
        customerName: data.customerName ?? null,
        createdById: user.id,
        assignedAgentId: user.id,
        status: 'draft',
      })
      .returning()
    return q
  })

export const updateQuoteHeaderFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) =>
    z
      .object({
        id: uuid,
        customerNum: z.string().nullable().optional(),
        customerName: z.string().nullable().optional(),
        customerCity: z.string().nullable().optional(),
        customerTerms: z.string().nullable().optional(),
        discountQuotePct: z.number().min(0).max(100).optional(),
        notes: z.string().nullable().optional(),
        lineDiscountsEnabled: z.boolean().optional(),
        quoteLevelDiscountEnabled: z.boolean().optional(),
        assignedAgentId: z.string().uuid().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const [existing] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, data.id))
      .limit(1)
    if (!existing) throw new Error('Not found')
    if (
      user.role === 'sales' &&
      existing.createdById !== user.id &&
      existing.assignedAgentId !== user.id
    ) {
      throw new Error('Forbidden')
    }
    if (existing.status === 'synced' || existing.status === 'syncing') {
      throw new Error('Quote is already synced')
    }
    if (data.assignedAgentId !== undefined && data.assignedAgentId !== null) {
      if (user.role === 'sales') {
        if (data.assignedAgentId !== user.id) {
          throw new Error('Only managers can reassign quotes to another agent')
        }
      } else {
        const [agentRole] = await db
          .select()
          .from(userRoles)
          .where(eq(userRoles.userId, data.assignedAgentId))
          .limit(1)
        if (!agentRole || agentRole.role !== 'sales') {
          throw new Error('Assigned agent must have the sales role')
        }
      }
    }
    const patch: Partial<typeof quotes.$inferInsert> = {
      updatedAt: new Date(),
    }
    if (data.customerNum !== undefined) patch.customerNum = data.customerNum
    if (data.customerName !== undefined) patch.customerName = data.customerName
    if (data.customerCity !== undefined) patch.customerCity = data.customerCity
    if (data.customerTerms !== undefined)
      patch.customerTerms = data.customerTerms
    if (data.discountQuotePct !== undefined)
      patch.discountQuotePct = data.discountQuotePct
    if (data.notes !== undefined) patch.notes = data.notes
    if (data.lineDiscountsEnabled !== undefined)
      patch.lineDiscountsEnabled = data.lineDiscountsEnabled
    if (data.quoteLevelDiscountEnabled !== undefined)
      patch.quoteLevelDiscountEnabled = data.quoteLevelDiscountEnabled
    if (data.assignedAgentId !== undefined)
      patch.assignedAgentId = data.assignedAgentId
    await db.update(quotes).set(patch).where(eq(quotes.id, data.id))
    await recalcQuote(data.id)
    return { ok: true as const }
  })

async function recalcQuote(quoteId: string) {
  const db = await connectDb()
  const [q] = await db
    .select()
    .from(quotes)
    .where(eq(quotes.id, quoteId))
    .limit(1)
  if (!q) return
  const lines = await db
    .select()
    .from(quoteLines)
    .where(eq(quoteLines.quoteId, quoteId))
  const { subtotal, total } = computeTotals(
    lines.map((l) => ({
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountLinePct: l.discountLinePct,
    })),
    q.discountQuotePct,
    {
      lineDiscountsEnabled: q.lineDiscountsEnabled,
      quoteLevelDiscountEnabled: q.quoteLevelDiscountEnabled,
    },
  )
  await db
    .update(quotes)
    .set({ subtotal, total, updatedAt: new Date() })
    .where(eq(quotes.id, quoteId))
}

export const replaceQuoteLinesFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) =>
    z
      .object({
        quoteId: uuid,
        lines: z.array(
          z.object({
            partNum: z.string().min(1),
            description: z.string().optional(),
            quantity: z.number().positive(),
            unitPrice: z.number().min(0),
            discountLinePct: z.number().min(0).max(100),
            isKit: z.boolean().optional(),
            typeCode: z.string().nullable().optional(),
            revisionNum: z.string().nullable().optional(),
            uomCode: z.string().nullable().optional(),
            pricePerCode: z.string().nullable().optional(),
          }),
        ),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, data.quoteId))
      .limit(1)
    if (!q) throw new Error('Quote not found')
    if (
      user.role === 'sales' &&
      q.createdById !== user.id &&
      q.assignedAgentId !== user.id
    ) {
      throw new Error('Forbidden')
    }
    if (q.status === 'synced' || q.status === 'syncing') {
      throw new Error('Quote is already synced')
    }
    const lineDiscountsOn = q.lineDiscountsEnabled !== false
    await db.delete(quoteLines).where(eq(quoteLines.quoteId, data.quoteId))
    let n = 1
    for (const ln of data.lines) {
      await db.insert(quoteLines).values({
        quoteId: data.quoteId,
        lineNumber: n++,
        partNum: ln.partNum,
        description: ln.description ?? null,
        quantity: ln.quantity,
        unitPrice: ln.unitPrice,
        discountLinePct: lineDiscountsOn ? ln.discountLinePct : 0,
        isKit: ln.isKit ?? false,
        typeCode: ln.typeCode?.trim() || null,
        revisionNum: ln.revisionNum?.trim() || null,
        uomCode: ln.uomCode?.trim() || null,
        pricePerCode: ln.pricePerCode?.trim() || null,
      })
    }
    await recalcQuote(data.quoteId)
    return { ok: true as const }
  })

async function collectApproverNotifyEmails(
  db: Awaited<ReturnType<typeof connectDb>>,
  effectiveApproverUserId: string | null,
) {
  const emails = new Set<string>()
  if (effectiveApproverUserId) {
    const [u] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, effectiveApproverUserId))
      .limit(1)
    if (u?.email) emails.add(u.email)
  }
  const mgrs = await db
    .select({ email: users.email })
    .from(users)
    .innerJoin(userRoles, eq(users.id, userRoles.userId))
    .where(inArray(userRoles.role, ['sales_manager', 'admin']))
  for (const m of mgrs) emails.add(m.email)
  return [...emails]
}

export const submitQuoteFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ quoteId: uuid }).parse(d))
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, data.quoteId))
      .limit(1)
    if (!q) throw new Error('Quote not found')
    if (
      user.role === 'sales' &&
      q.createdById !== user.id &&
      q.assignedAgentId !== user.id
    ) {
      throw new Error('Forbidden')
    }

    if (q.status === 'synced' || q.status === 'syncing') {
      throw new Error('Quote cannot be submitted in its current state')
    }

    const lines = await db
      .select()
      .from(quoteLines)
      .where(eq(quoteLines.quoteId, data.quoteId))

    const agentUserId = q.assignedAgentId ?? q.createdById
    const [prof] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, agentUserId))
      .limit(1)
    let agentMax = prof?.maxDiscountPct ?? 0
    let agentMin = prof?.minDiscountPct ?? 0

    const partNums = lines.map((l) => l.partNum)
    const caps = await fetchDiscountCaps(partNums, agentUserId)
    if (caps.agentRuleMax != null) {
      agentMax = Math.min(agentMax, caps.agentRuleMax)
    }
    if (caps.agentRuleMin != null) {
      agentMin = Math.max(agentMin, caps.agentRuleMin)
    }

    const lineDiscOn = q.lineDiscountsEnabled !== false
    const quoteDiscOn = q.quoteLevelDiscountEnabled !== false

    const evalResult = quoteNeedsApproval({
      agentMax,
      agentMin,
      globalMin: caps.globalMin,
      globalMax: caps.globalMax,
      itemMap: caps.itemMap,
      discountQuotePct: q.discountQuotePct,
      lineDiscountsEnabled: lineDiscOn,
      quoteLevelDiscountEnabled: quoteDiscOn,
      lines: lines.map((l) => ({
        partNum: l.partNum,
        discountLinePct: lineDiscOn ? l.discountLinePct : 0,
      })),
      requiresApprovalAbove: caps.requiresApprovalAbove,
    })

    const effectiveApproverUserId = resolveEffectiveApproverUserId(prof)
    const designatedApproverUserId = prof?.discountApproverUserId ?? null
    let designatedApproverEmail: string | null = null
    if (designatedApproverUserId) {
      const [ap] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, designatedApproverUserId))
        .limit(1)
      designatedApproverEmail = ap?.email ?? null
    }
    let effectiveApproverEmail: string | null = null
    if (effectiveApproverUserId) {
      if (effectiveApproverUserId === designatedApproverUserId) {
        effectiveApproverEmail = designatedApproverEmail
      } else {
        const [ae] = await db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, effectiveApproverUserId))
          .limit(1)
        effectiveApproverEmail = ae?.email ?? null
      }
    }

    const snapshot = {
      lineDiscountsEnabled: lineDiscOn,
      quoteLevelDiscountEnabled: quoteDiscOn,
      effectiveMinPct: Math.max(agentMin, caps.globalMin),
      requiresApprovalAbove: caps.requiresApprovalAbove,
      designatedApproverUserId,
      designatedApproverEmail,
      effectiveApproverUserId,
      effectiveApproverEmail,
      reasons: evalResult.reasons,
      lines: lines.map((l) => ({
        partNum: l.partNum,
        discountLinePct: l.discountLinePct,
      })),
      discountQuotePct: q.discountQuotePct,
    }

    if (evalResult.needsApproval) {
      await db
        .update(quotes)
        .set({
          status: 'pending_approval',
          updatedAt: new Date(),
        })
        .where(eq(quotes.id, data.quoteId))
      await db.insert(approvalRequests).values({
        quoteId: data.quoteId,
        requestedById: user.id,
        discountSnapshot: snapshot,
        status: 'pending',
      })
      void notifyApprovalRequested({
        quoteId: data.quoteId,
        approverEmails: await collectApproverNotifyEmails(
          db,
          effectiveApproverUserId,
        ),
        requesterEmail: user.email,
        reasons: evalResult.reasons,
      }).catch(() => {})
    } else {
      await db
        .update(quotes)
        .set({
          status: 'approved',
          updatedAt: new Date(),
        })
        .where(eq(quotes.id, data.quoteId))
    }
    return { status: evalResult.needsApproval ? 'pending_approval' : 'approved' }
  })

export const listPendingApprovalsFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    await requireRole('sales_manager', 'admin')
    const db = await connectDb()
    const rows = await db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.status, 'pending'))
      .orderBy(desc(approvalRequests.createdAt))
    const now = Date.now()
    return rows.map((r) => ({
      ...r,
      discountSnapshot: r.discountSnapshot as object,
      pendingMs: now - new Date(r.createdAt).getTime(),
    }))
  },
)

export const resolveApprovalFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) =>
    z
      .object({
        approvalId: uuid,
        decision: z.enum(['approved', 'rejected']),
        reviewComment: z.string().max(2000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const user = await requireRole('sales_manager', 'admin')
    const db = await connectDb()
    const [req] = await db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, data.approvalId))
      .limit(1)
    if (!req || req.status !== 'pending') throw new Error('Invalid approval')

    await db
      .update(approvalRequests)
      .set({
        status: data.decision,
        reviewedById: user.id,
        reviewedAt: new Date(),
        reviewComment: data.reviewComment?.trim() || null,
      })
      .where(eq(approvalRequests.id, data.approvalId))

    await db
      .update(quotes)
      .set({
        status: data.decision === 'approved' ? 'approved' : 'rejected',
        updatedAt: new Date(),
      })
      .where(eq(quotes.id, req.quoteId))

    const [reqUser] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, req.requestedById))
      .limit(1)

    void notifyApprovalResolved({
      quoteId: req.quoteId,
      decision: data.decision,
      reviewerEmail: user.email,
      requesterEmail: reqUser?.email ?? null,
    }).catch(() => {})

    return { ok: true as const }
  })

export const listEpicorSyncLogForQuoteFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) => z.object({ quoteId: uuid }).parse(d))
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, data.quoteId))
      .limit(1)
    if (!q) throw new Error('Quote not found')
    if (
      user.role === 'sales' &&
      q.createdById !== user.id &&
      q.assignedAgentId !== user.id
    ) {
      throw new Error('Forbidden')
    }
    const rows = await db
      .select()
      .from(epicorSyncLog)
      .where(eq(epicorSyncLog.quoteId, data.quoteId))
      .orderBy(desc(epicorSyncLog.createdAt))
      .limit(50)
    return {
      entries: rows.map((r) => ({
        id: r.id,
        quoteId: r.quoteId,
        status: r.status,
        errorMessage: r.errorMessage,
        epicorQuoteNum: r.epicorQuoteNum,
        createdAt: r.createdAt,
        requestPayload:
          r.requestPayload != null
            ? (JSON.parse(JSON.stringify(r.requestPayload)) as object)
            : null,
        responsePayload:
          r.responsePayload != null
            ? (JSON.parse(JSON.stringify(r.responsePayload)) as object)
            : null,
      })),
    }
  })

export const duplicateQuoteFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ quoteId: uuid }).parse(d))
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const [src] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, data.quoteId))
      .limit(1)
    if (!src) throw new Error('Quote not found')
    if (
      user.role === 'sales' &&
      src.createdById !== user.id &&
      src.assignedAgentId !== user.id
    ) {
      throw new Error('Forbidden')
    }
    const srcLines = await db
      .select()
      .from(quoteLines)
      .where(eq(quoteLines.quoteId, data.quoteId))
      .orderBy(asc(quoteLines.lineNumber))
    const notePrefix = `Amended copy from quote ${data.quoteId}.`
    const mergedNotes = src.notes?.trim()
      ? `${notePrefix}\n${src.notes}`
      : notePrefix
    const [newQ] = await db
      .insert(quotes)
      .values({
        customerNum: src.customerNum,
        customerName: src.customerName,
        customerCity: src.customerCity,
        customerTerms: src.customerTerms,
        status: 'draft',
        subtotal: 0,
        discountQuotePct: src.discountQuotePct,
        total: 0,
        assignedAgentId: src.assignedAgentId ?? user.id,
        createdById: user.id,
        epicorQuoteNum: null,
        notes: mergedNotes,
        lineDiscountsEnabled: src.lineDiscountsEnabled,
        quoteLevelDiscountEnabled: src.quoteLevelDiscountEnabled,
      })
      .returning()
    for (const ln of srcLines) {
      await db.insert(quoteLines).values({
        quoteId: newQ.id,
        lineNumber: ln.lineNumber,
        partNum: ln.partNum,
        description: ln.description,
        quantity: ln.quantity,
        unitPrice: ln.unitPrice,
        discountLinePct: ln.discountLinePct,
        isKit: ln.isKit,
        typeCode: ln.typeCode,
        revisionNum: ln.revisionNum,
        uomCode: ln.uomCode,
        pricePerCode: ln.pricePerCode,
      })
    }
    await recalcQuote(newQ.id)
    return newQ
  })

const importEpicorSchema = z.object({
  epicorQuoteNum: z.union([z.string().min(1), z.number()]).transform((v) =>
    String(v).trim(),
  ),
  quoteId: uuid.optional(),
})

export const importQuoteFromEpicorFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => importEpicorSchema.parse(d))
  .handler(async ({ data }) => {
    const user = await requireUser()
    const cfg = await resolveEpicorConfig()
    if (!cfg.apiKey || !cfg.baseUrl || !cfg.companyId) {
      throw new Error('Epicor not configured')
    }
    const fetched = await fetchQuoteFromEpicor({
      company: cfg.companyId,
      epicorFetch,
      quoteNum: data.epicorQuoteNum,
    })
    const db = await connectDb()

    if (data.quoteId) {
      const [q] = await db
        .select()
        .from(quotes)
        .where(eq(quotes.id, data.quoteId))
        .limit(1)
      if (!q) throw new Error('Quote not found')
      if (
        user.role === 'sales' &&
        q.createdById !== user.id &&
        q.assignedAgentId !== user.id
      ) {
        throw new Error('Forbidden')
      }
      if (q.status !== 'draft' && q.status !== 'rejected') {
        throw new Error('Only draft or rejected quotes can import from Epicor')
      }
      await db.delete(quoteLines).where(eq(quoteLines.quoteId, data.quoteId))
      let n = 1
      for (const ln of fetched.lines) {
        await db.insert(quoteLines).values({
          quoteId: data.quoteId,
          lineNumber: n++,
          partNum: ln.partNum,
          description: ln.description,
          quantity: ln.quantity,
          unitPrice: ln.unitPrice,
          discountLinePct: ln.discountLinePct,
          isKit: ln.isKit,
          typeCode: ln.typeCode?.trim() || null,
          revisionNum: ln.revisionNum?.trim() || null,
          uomCode: ln.uomCode?.trim() || null,
          pricePerCode: ln.pricePerCode?.trim() || null,
        })
      }
      await db
        .update(quotes)
        .set({
          customerNum: fetched.customerNum,
          epicorQuoteNum: fetched.epicorQuoteNum,
          notes: fetched.notes ?? q.notes,
          updatedAt: new Date(),
        })
        .where(eq(quotes.id, data.quoteId))
      await recalcQuote(data.quoteId)
      return { quoteId: data.quoteId }
    }

    const [newQ] = await db
      .insert(quotes)
      .values({
        customerNum: fetched.customerNum,
        status: 'draft',
        subtotal: 0,
        discountQuotePct: 0,
        total: 0,
        assignedAgentId: user.id,
        createdById: user.id,
        epicorQuoteNum: fetched.epicorQuoteNum,
        notes: fetched.notes,
        lineDiscountsEnabled: true,
        quoteLevelDiscountEnabled: true,
      })
      .returning()
    let n = 1
    for (const ln of fetched.lines) {
      await db.insert(quoteLines).values({
        quoteId: newQ.id,
        lineNumber: n++,
        partNum: ln.partNum,
        description: ln.description,
        quantity: ln.quantity,
        unitPrice: ln.unitPrice,
        discountLinePct: ln.discountLinePct,
        isKit: ln.isKit,
        typeCode: ln.typeCode?.trim() || null,
        revisionNum: ln.revisionNum?.trim() || null,
        uomCode: ln.uomCode?.trim() || null,
        pricePerCode: ln.pricePerCode?.trim() || null,
      })
    }
    await recalcQuote(newQ.id)
    return { quoteId: newQ.id }
  })

export const listAssignableAgentsFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    const user = await requireUser()
    if (user.role === 'sales') return { agents: [] as { id: string; email: string }[] }
    const db = await connectDb()
    const rows = await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .innerJoin(userRoles, eq(users.id, userRoles.userId))
      .where(eq(userRoles.role, 'sales'))
      .orderBy(asc(users.email))
    return { agents: rows }
  })

export const getQuotePdfFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) => z.object({ id: uuid }).parse(d))
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, data.id))
      .limit(1)
    if (!q) throw new Error('Quote not found')
    if (
      user.role === 'sales' &&
      q.createdById !== user.id &&
      q.assignedAgentId !== user.id
    ) {
      throw new Error('Forbidden')
    }
    if (q.status !== 'approved' && q.status !== 'synced') {
      throw new Error('PDF is available for approved or synced quotes only')
    }
    const lines = await db
      .select()
      .from(quoteLines)
      .where(eq(quoteLines.quoteId, data.id))
      .orderBy(asc(quoteLines.lineNumber))
    const buf = await renderQuotePdfBuffer({ quote: q, lines })
    return {
      pdfBase64: buf.toString('base64'),
      filename: `quote-${q.id.slice(0, 8)}.pdf`,
    }
  })

export const exportQuotesCsvFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) => listQuotesFilterSchema.parse(d ?? {}))
  .handler(async ({ data }) => {
    await requireRole('sales_manager', 'admin')
    const db = await connectDb()
    const limit = Math.min(data.limit ?? 500, 2000)

    const conds = []
    if (data.status) conds.push(eq(quotes.status, data.status))
    if (data.customerQuery?.trim()) {
      const q = `%${data.customerQuery.trim()}%`
      conds.push(
        or(ilike(quotes.customerName, q), ilike(quotes.customerNum, q)),
      )
    }
    if (data.from) {
      const from = new Date(data.from)
      if (!Number.isNaN(from.getTime())) conds.push(gte(quotes.createdAt, from))
    }
    if (data.to) {
      const to = new Date(data.to)
      if (!Number.isNaN(to.getTime())) {
        const end = new Date(to)
        end.setHours(23, 59, 59, 999)
        conds.push(lte(quotes.createdAt, end))
      }
    }
    const whereClause = conds.length ? and(...conds) : undefined
    const sort = data.sort ?? 'updated_desc'
    const orderBy =
      sort === 'updated_asc'
        ? asc(quotes.updatedAt)
        : sort === 'total_desc'
          ? desc(quotes.total)
          : sort === 'total_asc'
            ? asc(quotes.total)
            : desc(quotes.updatedAt)

    const sel = {
      id: quotes.id,
      customerNum: quotes.customerNum,
      customerName: quotes.customerName,
      status: quotes.status,
      total: quotes.total,
      createdAt: quotes.createdAt,
      updatedAt: quotes.updatedAt,
      epicorQuoteNum: quotes.epicorQuoteNum,
      createdByEmail: users.email,
    }
    const rows =
      whereClause != null
        ? await db
            .select(sel)
            .from(quotes)
            .innerJoin(users, eq(quotes.createdById, users.id))
            .where(whereClause)
            .orderBy(orderBy)
            .limit(limit)
        : await db
            .select(sel)
            .from(quotes)
            .innerJoin(users, eq(quotes.createdById, users.id))
            .orderBy(orderBy)
            .limit(limit)

    const header = [
      'id',
      'customer_num',
      'customer_name',
      'status',
      'total',
      'created_at',
      'updated_at',
      'epicor_quote_num',
      'created_by_email',
    ]
    const linesOut = [
      header.join(','),
      ...rows.map((r) =>
        [
          csvEscapeCell(r.id),
          csvEscapeCell(r.customerNum),
          csvEscapeCell(r.customerName),
          csvEscapeCell(r.status),
          csvEscapeCell(r.total),
          csvEscapeCell(r.createdAt?.toISOString()),
          csvEscapeCell(r.updatedAt?.toISOString()),
          csvEscapeCell(r.epicorQuoteNum),
          csvEscapeCell(r.createdByEmail),
        ].join(','),
      ),
    ]
    return { csv: linesOut.join('\n') }
  })

export const pushQuoteToEpicorFn = createServerFn({ method: 'POST' })
  .validator((d: unknown) => z.object({ quoteId: uuid }).parse(d))
  .handler(async ({ data }) => {
    const user = await requireUser()
    const db = await connectDb()
    const [q] = await db
      .select()
      .from(quotes)
      .where(eq(quotes.id, data.quoteId))
      .limit(1)
    if (!q) throw new Error('Quote not found')
    if (
      user.role === 'sales' &&
      q.createdById !== user.id &&
      q.assignedAgentId !== user.id
    ) {
      throw new Error('Forbidden')
    }
    if (q.status === 'synced') throw new Error('Quote is already synced')
    if (q.status === 'syncing') {
      throw new Error('Sync already in progress')
    }
    if (q.status !== 'approved') {
      throw new Error('Quote must be approved before sync')
    }

    const [claimed] = await db
      .update(quotes)
      .set({ status: 'syncing', updatedAt: new Date() })
      .where(and(eq(quotes.id, data.quoteId), eq(quotes.status, 'approved')))
      .returning()

    if (!claimed) {
      const [again] = await db
        .select()
        .from(quotes)
        .where(eq(quotes.id, data.quoteId))
        .limit(1)
      if (again?.status === 'syncing') {
        throw new Error('Sync already in progress')
      }
      if (again?.status === 'synced') throw new Error('Quote is already synced')
      throw new Error('Quote must be approved before sync')
    }

    const qActive = claimed

    const lines = await db
      .select()
      .from(quoteLines)
      .where(eq(quoteLines.quoteId, data.quoteId))
      .orderBy(asc(quoteLines.lineNumber))

    const cfg = await resolveEpicorConfig()
    if (!cfg.apiKey || !cfg.baseUrl || !cfg.companyId) {
      await db
        .update(quotes)
        .set({ status: 'approved', updatedAt: new Date() })
        .where(
          and(eq(quotes.id, data.quoteId), eq(quotes.status, 'syncing')),
        )
      throw new Error('Epicor not configured')
    }

    const company = cfg.companyId

    const appLines = lines.map((ln) => ({
      lineNumber: ln.lineNumber,
      partNum: ln.partNum,
      description: ln.description,
      quantity: ln.quantity,
      unitPrice: ln.unitPrice,
      discountLinePct: ln.discountLinePct,
      isKit: ln.isKit,
      typeCode: ln.typeCode,
      revisionNum: ln.revisionNum,
      uomCode: ln.uomCode,
      pricePerCode: ln.pricePerCode,
    }))

    let requestPayload: Record<string, unknown> = {
      company,
      linesFromDb: lines,
      appLines,
    }

    async function revertToApproved() {
      await db
        .update(quotes)
        .set({ status: 'approved', updatedAt: new Date() })
        .where(
          and(eq(quotes.id, data.quoteId), eq(quotes.status, 'syncing')),
        )
    }

    try {
      const pushResult = await pushQuoteWithLines({
        company,
        epicorFetch,
        header: {
          CustNum: parseCustNumForEpicor(qActive.customerNum),
          EntryPerson: user.email,
          QuoteComment: qActive.notes ?? '',
        },
        lines: appLines,
        lineDiscountsEnabled: qActive.lineDiscountsEnabled !== false,
      })

      requestPayload = {
        ...requestPayload,
        epicorHeaderRequest: pushResult.headerRequest,
        epicorHeaderResponse: pushResult.headerResponse,
        epicorLineResults: pushResult.lineResults,
      }

      if (!pushResult.ok) {
        const errParts: string[] = []
        if (!pushResult.epicorQuoteNum && pushResult.headerStatus >= 400) {
          errParts.push(`Header HTTP ${pushResult.headerStatus}`)
        } else if (!pushResult.epicorQuoteNum) {
          errParts.push('Epicor did not return QuoteNum on header')
        }
        const badLine = pushResult.lineResults.find((r) => !r.ok)
        if (badLine) {
          errParts.push(
            `Line ${badLine.lineNumber} HTTP ${badLine.status}: ${typeof badLine.response === 'string' ? badLine.response : JSON.stringify(badLine.response).slice(0, 300)}`,
          )
        }
        const errorMessage = errParts.join(' · ') || 'Epicor sync failed'
        await db.insert(epicorSyncLog).values({
          quoteId: data.quoteId,
          requestPayload,
          responsePayload: {
            headerResponse: pushResult.headerResponse,
            lineResults: pushResult.lineResults,
          },
          status: 'error',
          errorMessage,
        })
        await revertToApproved()
        throw new Error(`Epicor error: ${errorMessage}`)
      }

      const epicorQuoteNum = pushResult.epicorQuoteNum

      await db
        .update(quotes)
        .set({
          status: 'synced',
          epicorQuoteNum,
          updatedAt: new Date(),
        })
        .where(eq(quotes.id, data.quoteId))

      await db.insert(epicorSyncLog).values({
        quoteId: data.quoteId,
        requestPayload,
        responsePayload: {
          headerResponse: pushResult.headerResponse,
          lineResults: pushResult.lineResults,
        },
        status: 'success',
        epicorQuoteNum,
      })

      return { ok: true as const, epicorQuoteNum }
    } catch (e) {
      await revertToApproved()
      const msg = e instanceof Error ? e.message : String(e)
      const httpErrorAlreadyLogged =
        typeof msg === 'string' && msg.startsWith('Epicor error')
      if (!httpErrorAlreadyLogged) {
        await db.insert(epicorSyncLog).values({
          quoteId: data.quoteId,
          requestPayload,
          responsePayload: null,
          status: 'error',
          errorMessage: msg,
        })
      }
      throw e
    }
  })
