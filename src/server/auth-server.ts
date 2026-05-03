import { eq, and, gt, or, sql } from 'drizzle-orm'
import { createHash, randomBytes } from 'node:crypto'
import { createServerFn } from '@tanstack/react-start'
import { deleteCookie, getCookie, setCookie } from '@tanstack/react-start/server'
import { z } from 'zod'
import { profiles, sessions, userRoles, users } from '~/db/schema'
import type { Db } from '~/db'
import { getAuthMode, registrationAllowed } from './auth-config'
import {
  canonicalAppEmail,
  fetchEpicorUserProfile,
  validateEpicorPassword,
} from './epicor/user-auth'

const COOKIE_NAME = 'aqs_session'
const SESSION_DAYS = 7

export type UserRole = 'sales' | 'sales_manager' | 'admin'

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

/** Stored passwords must be bcrypt hashes ($2a$/$2b$/$2y$). Plain text will fail login safely. */
function looksLikeBcryptHash(stored: string | null | undefined): boolean {
  if (!stored) return false
  return /^\$2[aby]\$\d{2}\$.+/.test(stored)
}

async function verifyPassword(
  plain: string,
  storedHash: string | null | undefined,
): Promise<boolean> {
  if (!storedHash || !looksLikeBcryptHash(storedHash)) {
    return false
  }
  try {
    const bcrypt = (await import('bcryptjs')).default
    return await bcrypt.compare(plain, storedHash)
  } catch {
    return false
  }
}

export type SessionUser = {
  id: string
  email: string
  role: UserRole
  fullName: string | null
  salesRepCode: string | null
  maxDiscountPct: number
}

async function findSessionUser(token: string): Promise<SessionUser | null> {
  const tokenHash = hashToken(token)
  let db
  try {
    const { getDb } = await import('~/db')
    db = await getDb()
  } catch {
    return null
  }
  try {
    const now = new Date()
    const [session] = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1)

    if (!session) return null

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1)
    if (!user) return null

    const [roleRow] = await db
      .select()
      .from(userRoles)
      .where(eq(userRoles.userId, user.id))
      .limit(1)
    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, user.id))
      .limit(1)

    return {
      id: user.id,
      email: user.email,
      role: (roleRow?.role as UserRole) ?? 'sales',
      fullName: profile?.fullName ?? null,
      salesRepCode: profile?.salesRepCode ?? null,
      maxDiscountPct: profile?.maxDiscountPct ?? 0,
    }
  } catch {
    return null
  }
}

export const getSessionFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SessionUser | null> => {
    if (!process.env.DATABASE_URL) return null
    const token = getCookie(COOKIE_NAME)
    if (!token) return null
    return findSessionUser(token)
  },
)

export const getAuthConfigFn = createServerFn({ method: 'GET' }).handler(
  async () => ({
    mode: getAuthMode(),
    registrationAllowed: registrationAllowed(),
  }),
)

async function createSessionForUser(db: Db, userId: string) {
  const rawToken = randomBytes(32).toString('hex')
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000)
  await db.insert(sessions).values({
    userId,
    tokenHash: hashToken(rawToken),
    expiresAt,
  })
  setCookie(COOKIE_NAME, rawToken, {
    path: '/',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  })
}

async function upsertEpicorAppUser(db: Db, signInId: string, password: string) {
  const trimmed = signInId.trim()
  const profile = await fetchEpicorUserProfile(trimmed, password)
  const epicorId = profile?.userId ?? trimmed
  const emailFromProfile =
    profile?.email && profile.email.includes('@')
      ? profile.email.toLowerCase()
      : null
  const email = emailFromProfile ?? canonicalAppEmail(trimmed)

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
        epicorUserName: profile?.name ?? existing.epicorUserName,
        authSource: 'epicor',
        email,
      })
      .where(eq(users.id, existing.id))
    if (profile?.name) {
      const [p] = await db
        .select()
        .from(profiles)
        .where(eq(profiles.userId, existing.id))
        .limit(1)
      if (p && !p.fullName) {
        await db
          .update(profiles)
          .set({ fullName: profile.name, updatedAt: new Date() })
          .where(eq(profiles.userId, existing.id))
      }
    }
    return existing.id
  }

  const [u] = await db
    .insert(users)
    .values({
      email,
      passwordHash: null,
      epicorUserId: epicorId,
      epicorUserName: profile?.name ?? null,
      authSource: 'epicor',
    })
    .returning()

  await db.insert(profiles).values({
    userId: u.id,
    fullName: profile?.name ?? null,
    maxDiscountPct: 10,
  })
  await db.insert(userRoles).values({
    userId: u.id,
    role: 'sales',
  })
  return u.id
}

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().optional(),
})

export type AuthFailure = { ok: false; error: string }
export type AuthSuccess = { ok: true }

export const registerFn = createServerFn({ method: 'POST' })
  .validator(registerSchema)
  .handler(async ({ data }): Promise<AuthSuccess | AuthFailure> => {
    if (!registrationAllowed()) {
      return {
        ok: false,
        error:
          'Registration is disabled (AUTH_MODE=epicor). Use Epicor sign-in or ask an admin.',
      }
    }
    if (!process.env.DATABASE_URL) {
      return {
        ok: false,
        error:
          'DATABASE_URL is not set. Copy .env.example to .env and point it at Postgres.',
      }
    }
    try {
      const { getDb } = await import('~/db')
      const db = await getDb()
      const existing = await db
        .select()
        .from(users)
        .where(eq(users.email, data.email.toLowerCase()))
        .limit(1)
      if (existing.length) {
        return { ok: false, error: 'Email already registered' }
      }
      const bcrypt = (await import('bcryptjs')).default
      const passwordHash = await bcrypt.hash(data.password, 10)

      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(users)
      const isFirstUser = Number(n) === 0

      const [user] = await db
        .insert(users)
        .values({
          email: data.email.toLowerCase(),
          passwordHash,
          authSource: 'local',
        })
        .returning()

      await db.insert(profiles).values({
        userId: user.id,
        fullName: data.fullName ?? null,
        maxDiscountPct: isFirstUser ? 100 : 10,
      })
      await db.insert(userRoles).values({
        userId: user.id,
        role: isFirstUser ? 'admin' : 'sales',
      })

      await createSessionForUser(db, user.id)

      return { ok: true }
    } catch (err) {
      console.error('[registerFn]', err)
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, error: msg || 'Registration failed' }
    }
  })

const loginSchema = z.object({
  signInId: z.string().min(1).max(320),
  password: z.string().min(1),
})

export const loginFn = createServerFn({ method: 'POST' })
  .validator(loginSchema)
  .handler(async ({ data }): Promise<AuthSuccess | AuthFailure> => {
    if (!process.env.DATABASE_URL) {
      return {
        ok: false,
        error:
          'DATABASE_URL is not set. Copy .env.example to .env and point it at Postgres.',
      }
    }
    let db
    try {
      const { getDb } = await import('~/db')
      db = await getDb()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        error: `Cannot open database (${msg}). Start Postgres or fix DATABASE_URL.`,
      }
    }

    const trimmed = data.signInId.trim()
    const canonical = canonicalAppEmail(trimmed)

    const [existing] = await db
      .select()
      .from(users)
      .where(
        or(eq(users.email, canonical), eq(users.epicorUserId, trimmed)),
      )
      .limit(1)

    const mode = getAuthMode()

    try {
      if (mode === 'local') {
        if (
          !existing ||
          !(await verifyPassword(data.password, existing.passwordHash))
        ) {
          if (
            existing &&
            process.env.NODE_ENV === 'development' &&
            existing.passwordHash &&
            !looksLikeBcryptHash(existing.passwordHash)
          ) {
            console.warn(
              '[AQS] password_hash is not a bcrypt hash — use Register in the app or store bcrypt hashes only.',
            )
          }
          return { ok: false, error: 'Invalid email or password' }
        }
        await createSessionForUser(db, existing.id)
        return { ok: true }
      }

      if (mode === 'epicor') {
        if (!(await validateEpicorPassword(trimmed, data.password))) {
          return { ok: false, error: 'Invalid Epicor user ID or password' }
        }
        const userId = await upsertEpicorAppUser(db, trimmed, data.password)
        await createSessionForUser(db, userId)
        return { ok: true }
      }

      // both: prefer local bcrypt when user has a stored hash
      if (
        existing &&
        existing.passwordHash &&
        (await verifyPassword(data.password, existing.passwordHash))
      ) {
        await createSessionForUser(db, existing.id)
        return { ok: true }
      }

      if (!(await validateEpicorPassword(trimmed, data.password))) {
        return { ok: false, error: 'Invalid user ID or password' }
      }
      const userId = await upsertEpicorAppUser(db, trimmed, data.password)
      await createSessionForUser(db, userId)
      return { ok: true }
    } catch (err) {
      console.error('[loginFn]', err)
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, error: msg || 'Sign-in failed' }
    }
  })

export const logoutFn = createServerFn({ method: 'POST' }).handler(async () => {
  const token = getCookie(COOKIE_NAME)
  if (token && process.env.DATABASE_URL) {
    const { getDb } = await import('~/db')
    const db = await getDb()
    await db
      .delete(sessions)
      .where(eq(sessions.tokenHash, hashToken(token)))
  }
  deleteCookie(COOKIE_NAME, { path: '/' })
  return { ok: true as const }
})
