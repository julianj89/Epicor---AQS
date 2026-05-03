import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { requireUser } from './auth-guard'
import { epicorFetch, odataServiceUrl, resolveEpicorConfig } from './epicor/config'

const searchSchema = z.object({
  q: z.string().min(0).max(200).optional(),
  take: z.number().min(1).max(200).optional(),
})

const cache = new Map<string, { exp: number; data: unknown }>()
const inflight = new Map<string, Promise<unknown>>()
const CACHE_TTL_MS = 45_000

function getCached<T>(key: string, factory: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && hit.exp > now) return Promise.resolve(hit.data as T)

  const existing = inflight.get(key) as Promise<T> | undefined
  if (existing) return existing

  const p = factory()
    .then((data) => {
      cache.set(key, { exp: Date.now() + CACHE_TTL_MS, data })
      inflight.delete(key)
      return data
    })
    .catch((e) => {
      inflight.delete(key)
      throw e
    })
  inflight.set(key, p)
  return p
}

export type CatalogPartRow = {
  PartNum: string
  PartDescription?: string
  TypeCode?: string
  UnitPrice?: number
  isKit: boolean
}

function mapPartRow(r: Record<string, unknown>, isKit: boolean): CatalogPartRow {
  return {
    PartNum: String(r.PartNum ?? r.partNum ?? ''),
    PartDescription: (r.PartDescription ?? r.partDescription) as
      | string
      | undefined,
    TypeCode: (r.TypeCode ?? r.typeCode) as string | undefined,
    UnitPrice: typeof r.UnitPrice === 'number' ? r.UnitPrice : undefined,
    isKit,
  }
}

export const searchCatalogFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) => searchSchema.parse(d ?? {}))
  .handler(async ({ data }) => {
    await requireUser()
    const q = (data.q ?? '').trim()
    const take = data.take ?? 50
    const cfg = await resolveEpicorConfig()
    if (!cfg.apiKey || !cfg.baseUrl || !cfg.companyId) {
      return { items: [] as CatalogPartRow[], error: 'not_configured' as const }
    }
    const companyId = cfg.companyId

    const key = `cat:${encodeURIComponent(companyId)}:${q}:${take}:${cfg.useBoForCatalog}:${cfg.baqItemsId ?? ''}:${cfg.baqKitsId ?? ''}`
    return getCached(key, async () => {
      const items: CatalogPartRow[] = []

      if (cfg.useBoForCatalog) {
        const path = odataServiceUrl(companyId, 'Erp.BO.PartSvc', 'Parts')
        const filter = q
          ? `$filter=contains(PartNum,'${q.replace(/'/g, "''")}') or contains(PartDescription,'${q.replace(/'/g, "''")}')&`
          : ''
        const url = `${path}?$top=${take}&${filter}$select=PartNum,PartDescription,TypeCode,UnitPrice`
        const res = await epicorFetch(url)
        if (!res.ok) {
          const t = await res.text()
          throw new Error(`PartSvc error ${res.status}: ${t.slice(0, 200)}`)
        }
        const json = (await res.json()) as { value?: Record<string, unknown>[] }
        for (const r of json.value ?? []) {
          items.push(mapPartRow(r, false))
        }
      } else if (cfg.baqItemsId) {
        const path = `/api/v2/odata/${encodeURIComponent(companyId)}/BaqSvc/${encodeURIComponent(cfg.baqItemsId)}/List`
        const res = await epicorFetch(`${path}?$top=${take}`)
        if (!res.ok) {
          const t = await res.text()
          throw new Error(`BAQ items error ${res.status}: ${t.slice(0, 200)}`)
        }
        const json = (await res.json()) as { value?: Record<string, unknown>[] }
        for (const r of json.value ?? []) {
          items.push(mapPartRow(r, false))
        }
      }

      if (cfg.baqKitsId) {
        const path = `/api/v2/odata/${encodeURIComponent(companyId)}/BaqSvc/${encodeURIComponent(cfg.baqKitsId)}/List`
        const res = await epicorFetch(`${path}?$top=${Math.min(take, 50)}`)
        if (res.ok) {
          const json = (await res.json()) as {
            value?: Record<string, unknown>[]
          }
          for (const r of json.value ?? []) {
            items.push(mapPartRow(r, true))
          }
        }
      }

      return { items, error: undefined as undefined }
    })
  })

export const epicorHealthFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    await requireUser()
    const cfg = await resolveEpicorConfig()
    if (!cfg.apiKey || !cfg.baseUrl || !cfg.companyId) {
      return { ok: false as const, reason: 'missing_env' as const }
    }
    try {
      const url = `/api/v2/odata/${encodeURIComponent(cfg.companyId)}/Erp.BO.PartSvc/$metadata`
      const res = await epicorFetch(url, { method: 'GET' })
      return { ok: res.ok, status: res.status }
    } catch (e) {
      return {
        ok: false as const,
        reason: 'error' as const,
        message: e instanceof Error ? e.message : String(e),
      }
    }
  },
)

export type CustomerSearchRow = {
  CustNum: string
  Name?: string
  City?: string
  TermsCode?: string
}

export const searchCustomersFn = createServerFn({ method: 'GET' })
  .validator((d: unknown) => searchSchema.parse(d ?? {}))
  .handler(async ({ data }) => {
    await requireUser()
    const q = (data.q ?? '').trim()
    const take = data.take ?? 50
    const cfg = await resolveEpicorConfig()
    if (!cfg.apiKey || !cfg.baseUrl || !cfg.companyId) {
      return {
        customers: [] as CustomerSearchRow[],
        error: 'not_configured' as const,
      }
    }
    const companyId = cfg.companyId

    const key = `cust:${encodeURIComponent(companyId)}:${q}:${take}:${cfg.useBoForCustomers}:${cfg.baqCustomersId ?? ''}`
    return getCached(key, async () => {
      if (cfg.useBoForCustomers) {
        const path = odataServiceUrl(companyId, 'Erp.BO.CustomerSvc', 'Customers')
        const filter = q
          ? `$filter=contains(CustNum,'${q.replace(/'/g, "''")}') or contains(Name,'${q.replace(/'/g, "''")}')&`
          : ''
        const url = `${path}?$top=${take}&${filter}$select=CustNum,Name,City,TermsCode`
        const res = await epicorFetch(url)
        if (!res.ok) {
          const t = await res.text()
          throw new Error(`CustomerSvc error ${res.status}: ${t.slice(0, 200)}`)
        }
        const json = (await res.json()) as { value?: Record<string, unknown>[] }
        const customers: CustomerSearchRow[] = (json.value ?? []).map((r) => ({
          CustNum: String(r.CustNum ?? ''),
          Name: r.Name as string | undefined,
          City: r.City as string | undefined,
          TermsCode: (r.TermsCode ?? r.Terms) as string | undefined,
        }))
        return { customers }
      }

      if (cfg.baqCustomersId) {
        const path = `/api/v2/odata/${encodeURIComponent(companyId)}/BaqSvc/${encodeURIComponent(cfg.baqCustomersId)}/List`
        const res = await epicorFetch(`${path}?$top=${take}`)
        if (!res.ok) {
          const t = await res.text()
          throw new Error(`BAQ customers ${res.status}: ${t.slice(0, 200)}`)
        }
        const json = (await res.json()) as { value?: Record<string, unknown>[] }
        const customers: CustomerSearchRow[] = (json.value ?? []).map((r) => ({
          CustNum: String(r.CustNum ?? r.Customer ?? ''),
          Name: (r.Name ?? r.Customer_Name) as string | undefined,
          City: (r.City ?? r.Customer_City) as string | undefined,
          TermsCode: (r.TermsCode ?? r.Terms ?? r.Customer_Terms) as
            | string
            | undefined,
        }))
        return { customers }
      }

      return { customers: [], error: 'not_configured' as const }
    })
  })
