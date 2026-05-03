import { eq, asc, inArray, and } from 'drizzle-orm'
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  discountRules,
  epicorSettings,
  profiles,
  users,
  userRoles,
} from '~/db/schema'
import { requireRole } from './auth-guard'
import { epicorFetch, odataServiceUrl, resolveEpicorConfig } from './epicor/config'
import { canonicalAppEmail } from './epicor/user-auth'

const settingsUpdateSchema = z.object({
  companyId: z.string().optional().nullable(),
  baseUrl: z.union([z.string().url(), z.literal('')]).optional().nullable(),
  useBoForCatalog: z.boolean(),
  useBoForCustomers: z.boolean(),
  baqItemsId: z.string().optional().nullable(),
  baqKitsId: z.string().optional().nullable(),
  baqCustomersId: z.string().optional().nullable(),
  baqUsersId: z.string().optional().nullable(),
})

export const getEpicorSettingsFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) {
      return {
        row: null as null,
        envApiConfigured: Boolean(process.env.EPICOR_API_KEY),
        envBaseUrl: process.env.EPICOR_BASE_URL ?? null,
        envCompanyId: process.env.EPICOR_COMPANY_ID ?? null,
      }
    }
    const { getDb } = await import('~/db')
    const db = await getDb()
    const [row] = await db.select().from(epicorSettings).limit(1)
    return {
      row,
      envApiConfigured: Boolean(process.env.EPICOR_API_KEY),
      envBaseUrl: process.env.EPICOR_BASE_URL ?? null,
      envCompanyId: process.env.EPICOR_COMPANY_ID ?? null,
    }
  },
)

export const updateEpicorSettingsFn = createServerFn({ method: 'POST' })
  .validator(settingsUpdateSchema)
  .handler(async ({ data }) => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) {
      throw new Error('Database not configured')
    }
    const { getDb } = await import('~/db')
    const db = await getDb()
    const [existing] = await db.select().from(epicorSettings).limit(1)
    const payload = {
      companyId: data.companyId ?? null,
      baseUrl: data.baseUrl || null,
      useBoForCatalog: data.useBoForCatalog,
      useBoForCustomers: data.useBoForCustomers,
      baqItemsId: data.baqItemsId ?? null,
      baqKitsId: data.baqKitsId ?? null,
      baqCustomersId: data.baqCustomersId ?? null,
      baqUsersId: data.baqUsersId ?? null,
      updatedAt: new Date(),
    }
    if (existing) {
      await db
        .update(epicorSettings)
        .set(payload)
        .where(eq(epicorSettings.id, existing.id))
    } else {
      await db.insert(epicorSettings).values(payload)
    }
    return { ok: true as const }
  })

const globalRuleSchema = z.object({
  minPct: z.number().min(0).max(100),
  maxPct: z.number().min(0).max(100),
  requiresApprovalAbove: z.number().min(0).max(100).nullable().optional(),
})

export const getDiscountAdminFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) {
      return {
        globalRule: null as null,
        agentRules: [] as {
          id: string
          userId: string
          email: string
          minPct: number
          maxPct: number
          requiresApprovalAbove: number | null
        }[],
        users: [] as {
          userId: string
          email: string
          maxDiscountPct: number
          minDiscountPct: number
          discountApproverUserId: string | null
          delegatedApproverUserId: string | null
          delegationStartsAt: string | null
          delegationEndsAt: string | null
        }[],
        approverOptions: [] as { userId: string; email: string }[],
      }
    }
    const { getDb } = await import('~/db')
    const db = await getDb()
    const [globalRule] = await db
      .select()
      .from(discountRules)
      .where(eq(discountRules.scope, 'global'))
      .limit(1)
    const agentRules = await db
      .select({
        id: discountRules.id,
        userId: discountRules.userId,
        email: users.email,
        minPct: discountRules.minPct,
        maxPct: discountRules.maxPct,
        requiresApprovalAbove: discountRules.requiresApprovalAbove,
      })
      .from(discountRules)
      .innerJoin(users, eq(discountRules.userId, users.id))
      .where(eq(discountRules.scope, 'agent'))
      .orderBy(asc(users.email))
    const userRows = await db
      .select({
        userId: users.id,
        email: users.email,
        maxDiscountPct: profiles.maxDiscountPct,
        minDiscountPct: profiles.minDiscountPct,
        discountApproverUserId: profiles.discountApproverUserId,
        delegatedApproverUserId: profiles.delegatedApproverUserId,
        delegationStartsAt: profiles.delegationStartsAt,
        delegationEndsAt: profiles.delegationEndsAt,
      })
      .from(users)
      .innerJoin(profiles, eq(users.id, profiles.userId))
      .orderBy(asc(users.email))
    const approverOptions = await db
      .select({
        userId: users.id,
        email: users.email,
      })
      .from(users)
      .innerJoin(userRoles, eq(users.id, userRoles.userId))
      .where(inArray(userRoles.role, ['sales_manager', 'admin']))
      .orderBy(asc(users.email))
    return {
      globalRule: globalRule ?? null,
      agentRules: agentRules
        .filter((r) => r.userId != null)
        .map((r) => ({
          id: r.id,
          userId: r.userId!,
          email: r.email,
          minPct: r.minPct,
          maxPct: r.maxPct,
          requiresApprovalAbove: r.requiresApprovalAbove,
        })),
      users: userRows.map((u) => ({
        ...u,
        delegationStartsAt: u.delegationStartsAt?.toISOString() ?? null,
        delegationEndsAt: u.delegationEndsAt?.toISOString() ?? null,
      })),
      approverOptions,
    }
  },
)

export const upsertGlobalDiscountRuleFn = createServerFn({ method: 'POST' })
  .validator(globalRuleSchema)
  .handler(async ({ data }) => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) throw new Error('Database not configured')
    const { getDb } = await import('~/db')
    const db = await getDb()
    const [existing] = await db
      .select()
      .from(discountRules)
      .where(eq(discountRules.scope, 'global'))
      .limit(1)
    const payload = {
      scope: 'global' as const,
      partNum: null as null,
      userId: null as null,
      minPct: data.minPct,
      maxPct: data.maxPct,
      requiresApprovalAbove: data.requiresApprovalAbove ?? null,
    }
    if (existing) {
      await db
        .update(discountRules)
        .set(payload)
        .where(eq(discountRules.id, existing.id))
    } else {
      await db.insert(discountRules).values(payload)
    }
    return { ok: true as const }
  },
)

export const updateUserDiscountPolicyFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      userId: z.string().uuid(),
      maxDiscountPct: z.number().min(0).max(100),
      minDiscountPct: z.number().min(0).max(100),
      discountApproverUserId: z.string().uuid().nullable().optional(),
      delegatedApproverUserId: z.string().uuid().nullable().optional(),
      delegationStartsAt: z.string().nullable().optional(),
      delegationEndsAt: z.string().nullable().optional(),
    }),
  )
  .handler(async ({ data }) => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) throw new Error('Database not configured')
    const { getDb } = await import('~/db')
    const db = await getDb()
    const approverId = data.discountApproverUserId ?? null
    if (approverId) {
      const [roleRow] = await db
        .select()
        .from(userRoles)
        .where(eq(userRoles.userId, approverId))
        .limit(1)
      if (
        !roleRow ||
        (roleRow.role !== 'sales_manager' && roleRow.role !== 'admin')
      ) {
        throw new Error('Designated approver must have sales manager or admin role')
      }
    }
    const delId = data.delegatedApproverUserId ?? null
    if (delId) {
      const [roleRow] = await db
        .select()
        .from(userRoles)
        .where(eq(userRoles.userId, delId))
        .limit(1)
      if (
        !roleRow ||
        (roleRow.role !== 'sales_manager' && roleRow.role !== 'admin')
      ) {
        throw new Error('Delegated approver must have sales manager or admin role')
      }
    }
    const delStart =
      delId && data.delegationStartsAt
        ? new Date(data.delegationStartsAt)
        : null
    const delEnd =
      delId && data.delegationEndsAt ? new Date(data.delegationEndsAt) : null
    if (delId && ((delStart && !delEnd) || (!delStart && delEnd))) {
      throw new Error('Set both delegation start and end, or leave both empty')
    }
    await db
      .update(profiles)
      .set({
        maxDiscountPct: data.maxDiscountPct,
        minDiscountPct: data.minDiscountPct,
        discountApproverUserId: approverId,
        delegatedApproverUserId: delId,
        delegationStartsAt: delStart,
        delegationEndsAt: delEnd,
        updatedAt: new Date(),
      })
      .where(eq(profiles.userId, data.userId))
    return { ok: true as const }
  })

const appRoleSchema = z.enum(['sales', 'sales_manager', 'admin'])

export const listAppUsersFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) {
      return {
        users: [] as {
          id: string
          email: string
          epicorUserId: string | null
          epicorUserName: string | null
          authSource: 'local' | 'epicor'
          role: 'sales' | 'sales_manager' | 'admin'
        }[],
      }
    }
    const { getDb } = await import('~/db')
    const db = await getDb()
    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        epicorUserId: users.epicorUserId,
        epicorUserName: users.epicorUserName,
        authSource: users.authSource,
        role: userRoles.role,
      })
      .from(users)
      .innerJoin(userRoles, eq(users.id, userRoles.userId))
      .orderBy(asc(users.email))
    return { users: rows }
  })

export const upsertAgentDiscountRuleFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      id: z.string().uuid().optional(),
      userId: z.string().uuid(),
      minPct: z.number().min(0).max(100),
      maxPct: z.number().min(0).max(100),
      requiresApprovalAbove: z.number().min(0).max(100).nullable().optional(),
    }),
  )
  .handler(async ({ data }) => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) throw new Error('Database not configured')
    const { getDb } = await import('~/db')
    const db = await getDb()
    const [salesRole] = await db
      .select()
      .from(userRoles)
      .where(
        and(eq(userRoles.userId, data.userId), eq(userRoles.role, 'sales')),
      )
      .limit(1)
    if (!salesRole) {
      throw new Error('Agent discount rules can only target users with the sales role')
    }
    const payload = {
      scope: 'agent' as const,
      partNum: null as null,
      userId: data.userId,
      minPct: data.minPct,
      maxPct: data.maxPct,
      requiresApprovalAbove: data.requiresApprovalAbove ?? null,
    }
    if (data.id) {
      const [existing] = await db
        .select()
        .from(discountRules)
        .where(
          and(eq(discountRules.id, data.id), eq(discountRules.scope, 'agent')),
        )
        .limit(1)
      if (!existing) throw new Error('Rule not found')
      await db
        .update(discountRules)
        .set(payload)
        .where(eq(discountRules.id, data.id))
    } else {
      await db.insert(discountRules).values(payload)
    }
    return { ok: true as const }
  })

export const deleteAgentDiscountRuleFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string().uuid() }))
  .handler(async ({ data }) => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) throw new Error('Database not configured')
    const { getDb } = await import('~/db')
    const db = await getDb()
    await db
      .delete(discountRules)
      .where(
        and(eq(discountRules.id, data.id), eq(discountRules.scope, 'agent')),
      )
    return { ok: true as const }
  })

export const updateUserRoleFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      userId: z.string().uuid(),
      role: appRoleSchema,
    }),
  )
  .handler(async ({ data }) => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) throw new Error('Database not configured')
    const { getDb } = await import('~/db')
    const db = await getDb()
    const [r] = await db
      .select()
      .from(userRoles)
      .where(eq(userRoles.userId, data.userId))
      .limit(1)
    if (!r) throw new Error('User has no role row')
    await db
      .update(userRoles)
      .set({ role: data.role })
      .where(eq(userRoles.userId, data.userId))
    return { ok: true as const }
  })

export const syncEpicorUsersFn = createServerFn({ method: 'POST' }).handler(
  async () => {
    await requireRole('admin')
    if (!process.env.DATABASE_URL) throw new Error('Database not configured')
    const cfg = await resolveEpicorConfig()
    if (!cfg.apiKey || !cfg.baseUrl || !cfg.companyId) {
      throw new Error(
        'Epicor is not fully configured (API key, base URL, company).',
      )
    }
    const { getDb } = await import('~/db')
    const db = await getDb()
    const [settingsRow] = await db.select().from(epicorSettings).limit(1)
    const baqUsersId = settingsRow?.baqUsersId ?? null
    const companyId = cfg.companyId
    const path = baqUsersId
      ? `/api/v2/odata/${encodeURIComponent(companyId)}/BaqSvc/${encodeURIComponent(baqUsersId)}/List?$top=500`
      : `${odataServiceUrl(companyId, 'Ice.BO.UserFileSvc', 'Users')}?$top=500&$select=UserID,Name,EMailAddress`

    const res = await epicorFetch(path)
    if (!res.ok) {
      const t = await res.text()
      throw new Error(`Epicor user sync failed (${res.status}): ${t.slice(0, 240)}`)
    }
    const json = (await res.json()) as { value?: Record<string, unknown>[] }
    const value = json.value ?? []
    let created = 0
    let updated = 0
    for (const r of value) {
      const epicorId = String(
        r.UserID ?? r.DcdUserID ?? r.userID ?? '',
      ).trim()
      if (!epicorId) continue
      const name = r.Name != null ? String(r.Name) : null
      const emRaw = r.EMailAddress ?? r.Email ?? ''
      const em = String(emRaw).trim()
      const email = em.includes('@') ? em.toLowerCase() : canonicalAppEmail(epicorId)

      const [byEpicor] = await db
        .select()
        .from(users)
        .where(eq(users.epicorUserId, epicorId))
        .limit(1)
      const [byEmail] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1)
      const existing = byEpicor ?? byEmail

      if (existing) {
        await db
          .update(users)
          .set({
            epicorUserId: epicorId,
            epicorUserName: name ?? existing.epicorUserName,
            authSource: 'epicor',
            email:
              existing.authSource === 'local' && existing.passwordHash
                ? existing.email
                : email,
          })
          .where(eq(users.id, existing.id))
        updated++
      } else {
        const [u] = await db
          .insert(users)
          .values({
            email,
            passwordHash: null,
            epicorUserId: epicorId,
            epicorUserName: name,
            authSource: 'epicor',
          })
          .returning()
        await db.insert(profiles).values({
          userId: u.id,
          fullName: name,
          maxDiscountPct: 10,
        })
        await db.insert(userRoles).values({
          userId: u.id,
          role: 'sales',
        })
        created++
      }
    }
    return {
      ok: true as const,
      created,
      updated,
      scanned: value.length,
    }
  },
)
