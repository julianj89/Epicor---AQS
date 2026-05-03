import { getSessionFn } from './auth-server'
import type { UserRole } from './auth-server'

export async function requireUser() {
  const user = await getSessionFn()
  if (!user) throw new Error('Unauthorized')
  return user
}

export async function requireRole(...roles: UserRole[]) {
  const user = await requireUser()
  if (!roles.includes(user.role)) throw new Error('Forbidden')
  return user
}
