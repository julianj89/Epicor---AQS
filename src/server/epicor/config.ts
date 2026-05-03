import { epicorSettings } from '~/db/schema'
import { executeEpicorRequest } from './transport'

export type ResolvedEpicorConfig = {
  baseUrl: string | null
  companyId: string | null
  apiKey: string | null
  useBoForCatalog: boolean
  useBoForCustomers: boolean
  baqItemsId: string | null
  baqKitsId: string | null
  baqCustomersId: string | null
}

export async function resolveEpicorConfig(): Promise<ResolvedEpicorConfig> {
  const envBase = process.env.EPICOR_BASE_URL ?? null
  const envCompany = process.env.EPICOR_COMPANY_ID ?? null
  const envKey = process.env.EPICOR_API_KEY ?? null

  let row: typeof epicorSettings.$inferSelect | undefined
  if (process.env.DATABASE_URL) {
    const { getDb } = await import('~/db')
    const db = await getDb()
    const [r] = await db.select().from(epicorSettings).limit(1)
    row = r
  }

  return {
    baseUrl: row?.baseUrl || envBase,
    companyId: row?.companyId || envCompany,
    apiKey: envKey,
    useBoForCatalog: row?.useBoForCatalog ?? true,
    useBoForCustomers: row?.useBoForCustomers ?? true,
    baqItemsId: row?.baqItemsId ?? null,
    baqKitsId: row?.baqKitsId ?? null,
    baqCustomersId: row?.baqCustomersId ?? null,
  }
}

function buildAuthHeader(apiKey: string) {
  const mode = process.env.EPICOR_AUTH_MODE ?? 'basic'
  if (mode === 'bearer') {
    return { Authorization: `Bearer ${apiKey}` }
  }
  if (mode === 'raw') {
    return { Authorization: apiKey }
  }
  const b64 = Buffer.from(`${apiKey}:`, 'utf-8').toString('base64')
  return { Authorization: `Basic ${b64}` }
}

export async function epicorFetch(
  pathSegment: string,
  init?: RequestInit,
): Promise<Response> {
  const cfg = await resolveEpicorConfig()
  if (!cfg.baseUrl || !cfg.companyId || !cfg.apiKey) {
    throw new Error(
      'Epicor is not configured: set EPICOR_BASE_URL, EPICOR_COMPANY_ID, and EPICOR_API_KEY (Railway env or linked settings).',
    )
  }
  const base = cfg.baseUrl.replace(/\/$/, '')
  const url = `${base}${pathSegment.startsWith('/') ? pathSegment : `/${pathSegment}`}`
  const headers = {
    'Content-Type': 'application/json',
    ...buildAuthHeader(cfg.apiKey),
    ...Object.fromEntries(
      new Headers(init?.headers as HeadersInit | undefined).entries(),
    ),
  }
  return executeEpicorRequest(url, { ...init, headers })
}

export function odataServiceUrl(
  company: string,
  service: string,
  resource: string,
) {
  return `/api/v2/odata/${encodeURIComponent(company)}/${service}/${resource}`
}
