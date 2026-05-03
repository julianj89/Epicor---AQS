import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import * as schema from './schema'

export type Db = NodePgDatabase<typeof schema>

let _pool: Pool | null = null
let _db: Db | null = null
let _cachedUrl: string | null = null

export async function getDb(): Promise<Db> {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set')
  }

  if (_db && _cachedUrl === connectionString) {
    return _db
  }

  if (_pool) {
    await _pool.end().catch(() => {})
    _pool = null
    _db = null
  }

  const [{ Pool }, { drizzle }] = await Promise.all([
    import('pg'),
    import('drizzle-orm/node-postgres'),
  ])

  _cachedUrl = connectionString
  _pool = new Pool({ connectionString, max: 10 })
  _db = drizzle(_pool, { schema })
  return _db
}

export { schema }