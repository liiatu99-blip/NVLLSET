import { readFileSync } from 'node:fs'
import pg from 'pg'
import { PGlite } from '@electric-sql/pglite'

export type Row = Record<string, any>
export type Query = (sql: string, args?: unknown[]) => Promise<Row[]>
export async function database(url?: string, dir?: string) {
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  const pool = url ? new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 8000 }) : null
  const lite = pool ? null : new PGlite(dir)
  let probe: Promise<boolean> | undefined
  let recovery: NodeJS.Timeout | undefined
  let closing = false
  function ready(): Promise<boolean> {
    if (closing) return Promise.resolve(false)
    if (!pool) return Promise.resolve(true)
    // Share concurrent probes. The driver also enforces a connection timeout.
    const config = { text: 'SELECT 1', query_timeout: 3000 }
    return (probe ??= pool
      .query(config)
      .then(
        () => true,
        () => false,
      )
      .finally(() => {
        probe = undefined
      }))
  }
  function retryProbe() {
    if (closing || recovery) return
    recovery = setTimeout(async () => {
      recovery = undefined
      if (!(await ready())) retryProbe()
    }, 2000).unref()
  }
  if (pool) {
    // Idle clients report errors outside the promise of any active request.
    pool.on('error', (error: NodeJS.ErrnoException) => {
      console.error('database idle connection', error.code || error.name)
      retryProbe()
    })
    try {
      await pool.query(schema)
    } catch (e) {
      closing = true
      clearTimeout(recovery)
      await pool.end()
      throw e
    }
  } else await lite!.exec(schema)
  const query: Query = async (sql, args = []) =>
    pool ? (await pool.query(sql, args)).rows : (await lite!.query<Row>(sql, args)).rows
  async function tx<T>(work: (q: Query) => Promise<T>): Promise<T> {
    if (lite)
      return lite.transaction(async (client) =>
        work(async (sql, args = []) => (await client.query<Row>(sql, args)).rows),
      )
    const client = await pool!.connect()
    try {
      await client.query('BEGIN')
      const result = await work(async (sql, args = []) => (await client.query(sql, args)).rows)
      await client.query('COMMIT')
      return result
    } catch (e) {
      await client.query('ROLLBACK')
      throw e
    } finally {
      client.release()
    }
  }
  return {
    query,
    tx,
    ready,
    close: async () => {
      closing = true
      clearTimeout(recovery)
      await (pool ? pool.end() : lite!.close())
    },
  }
}
export type Database = Awaited<ReturnType<typeof database>>
export async function pruneExpired(db: Database) {
  await db.query(`DELETE FROM sessions WHERE digest IN (
    SELECT digest FROM sessions WHERE expires<=now() ORDER BY expires LIMIT 500 FOR UPDATE SKIP LOCKED
  )`)
  await db.query(`DELETE FROM codes WHERE phone IN (
    SELECT phone FROM codes WHERE expires<=now() ORDER BY expires LIMIT 500 FOR UPDATE SKIP LOCKED
  )`)
  // Retire legacy copies in bounded batches. The parent row retains the actual original.
  await db.query(`UPDATE jobs SET payload=payload - ARRAY['samples','voice','original'] WHERE id IN (
    SELECT id FROM jobs WHERE payload ?| ARRAY['samples','voice','original']
    AND status IN ('done','failed') ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED
  )`)
}
export class Problem extends Error {
  constructor(
    message: string,
    public statusCode = 400,
  ) {
    super(message)
  }
}
export function assert(ok: unknown, msg: string, status = 400): asserts ok {
  if (!ok) throw new Problem(msg, status)
}
