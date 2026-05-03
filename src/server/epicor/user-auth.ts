import { executeEpicorRequest } from './transport'
import { odataServiceUrl, resolveEpicorConfig } from './config'

/** Map sign-in id to stable app email key (users.email is unique, not always RFC email). */
export function canonicalAppEmail(signInId: string): string {
  const s = signInId.trim()
  if (s.includes('@')) return s.toLowerCase()
  return `${s.toLowerCase()}@epicor.local`
}

function basicAuthHeader(user: string, password: string): Record<string, string> {
  const b64 = Buffer.from(`${user}:${password}`, 'utf-8').toString('base64')
  return { Authorization: `Basic ${b64}` }
}

/**
 * GET with interactive Epicor credentials (not the service API key).
 * Uses EPICOR_USER_AUTH_PATH if set; otherwise a minimal OData read.
 */
export async function epicorInteractiveGet(
  pathSegment: string,
  user: string,
  password: string,
): Promise<Response> {
  const cfg = await resolveEpicorConfig()
  if (!cfg.baseUrl || !cfg.companyId) {
    throw new Error(
      'Epicor is not configured: set EPICOR_BASE_URL and company (env or Settings).',
    )
  }
  const base = cfg.baseUrl.replace(/\/$/, '')
  const url = `${base}${pathSegment.startsWith('/') ? pathSegment : `/${pathSegment}`}`
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...basicAuthHeader(user, password),
  }
  return executeEpicorRequest(url, { method: 'GET', headers })
}

function defaultValidationPath(companyId: string): string {
  const custom = process.env.EPICOR_USER_AUTH_PATH?.trim()
  if (custom) {
    return custom.startsWith('/') ? custom : `/${custom}`
  }
  // Lightweight read; credentials must be valid for 200.
  return `${odataServiceUrl(companyId, 'Erp.BO.CompanySvc', 'Companies')}?$top=1&$select=Company`
}

/**
 * Returns true if Epicor accepts Basic auth for this user/password.
 */
export async function validateEpicorPassword(
  signInId: string,
  password: string,
): Promise<boolean> {
  const cfg = await resolveEpicorConfig()
  if (!cfg.baseUrl || !cfg.companyId) return false
  const path = defaultValidationPath(cfg.companyId)
  try {
    const res = await epicorInteractiveGet(path, signInId.trim(), password)
    return res.ok
  } catch {
    return false
  }
}

export type EpicorUserRow = {
  userId: string
  name: string | null
  email: string | null
}

function escODataString(s: string): string {
  return s.replace(/'/g, "''")
}

/**
 * Fetch a single user row from UserFile via interactive auth (after password already validated).
 */
export async function fetchEpicorUserProfile(
  signInId: string,
  password: string,
): Promise<EpicorUserRow | null> {
  const cfg = await resolveEpicorConfig()
  if (!cfg.baseUrl || !cfg.companyId) return null
  const uid = signInId.trim()
  const path = `${odataServiceUrl(cfg.companyId, 'Ice.BO.UserFileSvc', 'Users')}?$filter=UserID eq '${escODataString(uid)}'&$top=1&$select=UserID,Name,EMailAddress`
  const res = await epicorInteractiveGet(path, uid, password)
  if (!res.ok) return null
  try {
    const json = (await res.json()) as { value?: Record<string, unknown>[] }
    const row = json.value?.[0]
    if (!row) return null
    return {
      userId: String(row.UserID ?? row.userID ?? uid),
      name: row.Name != null ? String(row.Name) : null,
      email:
        row.EMailAddress != null ? String(row.EMailAddress).trim() || null : null,
    }
  } catch {
    return null
  }
}
