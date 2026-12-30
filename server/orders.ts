import type { FastifyInstance } from 'fastify'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { assert, type Database, type Row } from './db.ts'
import { active } from './jobs.ts'
import type { OrderState } from '../shared/order.ts'

type Outcome = 'paid' | 'unpaid' | 'missing' | 'closed' | 'processing' | 'unknown'
export type Provider = {
  available: (channel: 'wechat' | 'alipay') => boolean
  method: (channel: 'wechat' | 'alipay', mobile: boolean) => string
  checkout: (o: Row, sent: () => void) => Promise<Row>
  lookup: (o: Row) => Promise<Outcome>
}

const fresh = `created > now() - interval '15 minutes'`
const usable = `status='pending' AND checkout IS NOT NULL AND ${fresh}
  AND (method IS DISTINCT FROM 'h5' OR checkout_at>now()-interval '5 minutes')`
const fields = `id,channel,units,created,paid,(${fresh}) AS fresh,
  CASE WHEN status='pending' AND NOT (${usable}) THEN 'checking'
       WHEN status='retryable' AND NOT (${fresh}) THEN 'checking'
       ELSE status END AS status`
const token = () => randomBytes(16).toString('hex')
const delays = [15, 30, 60, 180, 300, 600, 1800]

// All network I/O happens outside transactions. A single lease covers lookup
// and checkout. A callback that has already credited the order invalidates it.
async function record(db: Database, o: Row, status: OrderState, checkout: Row | null = null) {
  const terminal = status === 'closed' || status === 'review'
  const delay = checkout ? delays[0] : delays[Math.min(o.attempts, delays.length - 1)]
  await db.query(
    `UPDATE orders SET status=$3,lease=NULL,
        checkout=CASE WHEN $3='pending' AND NOT $5 THEN checkout ELSE $4::jsonb END,
        checkout_at=CASE WHEN $5 THEN now() ELSE checkout_at END,
        payer_ip=CASE WHEN $6 OR NOT (${fresh}) THEN NULL ELSE payer_ip END,
        attempts=CASE WHEN $5 THEN 0 ELSE attempts+1 END,
        next_check_at=CASE WHEN $6 THEN NULL ELSE now()+($7::int * interval '1 second') END
     WHERE id=$1 AND lease=$2 AND status<>'paid'`,
    [o.id, o.lease, status, checkout ? JSON.stringify(checkout) : null, Boolean(checkout), terminal, delay],
  )
}

async function open(db: Database, provider: Provider, o: Row) {
  let sent = false
  let entry: Row
  try {
    entry = await provider.checkout(o, () => {
      sent = true
    })
  } catch {
    // Before dispatch we know no payment request left the server. After
    // dispatch, we must query the same merchant order before another attempt.
    return record(db, o, sent ? 'checking' : 'retryable')
  }
  await record(db, o, 'pending', entry)
}

async function verifyOrder(db: Database, provider: Provider, o: Row, resume = false) {
  let outcome: Outcome
  try {
    outcome = await provider.lookup(o)
  } catch {
    outcome = 'unknown'
  }
  if (outcome === 'paid') return // credit() already committed
  if (outcome === 'closed') return record(db, o, 'closed')
  if (o.old) return record(db, o, 'review')
  if (o.usable && (outcome === 'unpaid' || outcome === 'unknown' || outcome === 'missing')) {
    return record(db, o, 'pending')
  }
  if (o.fresh && o.status === 'retryable' && outcome === 'unknown') return record(db, o, 'retryable')
  if (o.fresh && (outcome === 'unpaid' || outcome === 'missing')) {
    if (resume) return open(db, provider, o)
    return record(db, o, 'retryable')
  }
  return record(db, o, 'checking')
}

const snapshot = `id,channel,units,status,method,payer_ip,created,lease,attempts,
  (${fresh}) AS fresh, (${usable}) AS usable, created<=now()-interval '2 days' AS old`

export async function reconcileBatch(db: Database, provider: Provider) {
  // Reserve 12 due rows at most. Four requests in flight, three waves of
  // 12s calls fit within the one-minute lease even if the provider is slow.
  const due = await db.query(
    `WITH due AS MATERIALIZED (
       SELECT id FROM orders WHERE status IN ('checking','pending','creating','retryable')
         AND next_check_at<=now() ORDER BY next_check_at,id LIMIT 12 FOR UPDATE SKIP LOCKED
     ) UPDATE orders SET lease=$1,checked=now(),next_check_at=now()+interval '60 seconds'
       WHERE id IN (SELECT id FROM due) RETURNING ${snapshot}`,
    [token()],
  )
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(4, due.length) }, async () => {
      let row
      while ((row = due.pop())) await verifyOrder(db, provider, row)
    }),
  )
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

const purchase = z.object({
  requestId: z.string().uuid(),
  units: z.number().int().min(1).max(1000),
  channel: z.enum(['wechat', 'alipay']),
  mobile: z.boolean().default(false),
})
const orderId = z.string().regex(/^[0-9a-f]{32}$/)
const limits = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }

export function orderRoutes(app: FastifyInstance, db: Database, provider: Provider) {
  app.get('/api/orders', async (req) => {
    const m = await active(db, req)
    const { selected, summary } = z
      .object({ selected: orderId.optional(), summary: z.literal('1').optional() })
      .parse(req.query)
    return db.query(
      `SELECT ${fields}, CASE WHEN (${usable}) AND ($2::text IS NULL OR id=$2)
        THEN checkout END AS checkout FROM orders WHERE owner=$1 ORDER BY created DESC,id LIMIT 50`,
      [m.id, selected ?? (summary ? '' : null)],
    )
  })
  async function submit(
    owner: string,
    ip: string,
    input: { purchase: z.infer<typeof purchase> } | { id: string },
  ) {
    const claim = await db.tx(async (q) => {
      const x = 'purchase' in input ? input.purchase : null
      if (x) {
        assert(provider.available(x.channel), '支付渠道尚未配置', 503)
        const method = provider.method(x.channel, x.mobile)
        await q(
          `INSERT INTO orders(id,owner,units,channel,request_id,method,payer_ip,status,next_check_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,'retryable',now()) ON CONFLICT(owner,request_id) DO NOTHING`,
          [token(), owner, x.units, x.channel, x.requestId, method, method === 'h5' ? ip : null],
        )
      }
      const key = 'id' in input ? 'id' : 'request_id'
      const [o] = await q(
        `SELECT ${snapshot}, lease IS NOT NULL AND next_check_at>now() AS busy
        FROM orders WHERE owner=$1 AND ${key}=$2 FOR UPDATE`,
        [owner, 'id' in input ? input.id : input.purchase.requestId],
      )
      assert(o, '订单不存在', 404)
      if (x)
        assert(o.units === x.units && o.channel === x.channel, '订单与提交内容不符，请核对历史记录。', 409)
      if (o.status === 'paid' || o.status === 'closed' || o.busy || o.usable) return { id: o.id }
      assert(provider.available(o.channel), '支付渠道暂不可用', 503)
      const create = o.status === 'retryable' && o.fresh
      o.lease = token()
      if (o.method === 'h5' && !o.payer_ip) o.payer_ip = ip
      await q(
        `UPDATE orders SET lease=$2,status=$3,next_check_at=now()+interval '60 seconds',
        checkout=NULL,payer_ip=$4 WHERE id=$1`,
        [o.id, o.lease, create ? 'creating' : 'checking', o.payer_ip],
      )
      return { id: o.id, order: o, create }
    })
    if (claim.order) {
      if (claim.create) await open(db, provider, claim.order)
      else await verifyOrder(db, provider, claim.order, true)
    }
    const [current] = await db.query(
      `SELECT ${fields}, CASE WHEN ${usable} THEN checkout END AS checkout
      FROM orders WHERE owner=$1 AND id=$2`,
      [owner, claim.id],
    )
    return current
  }
  app.post('/api/orders', limits, async (req) =>
    submit((await active(db, req)).id, req.ip, { purchase: purchase.parse(req.body) }),
  )
  app.post('/api/orders/:id/resume', limits, async (req) =>
    submit((await active(db, req)).id, req.ip, { id: orderId.parse((req.params as Row).id) }),
  )
}
