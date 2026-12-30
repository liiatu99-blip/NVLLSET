import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { database, type Row } from '../server/db.ts'
import { credit } from '../server/payments.ts'
import { orderRoutes, reconcileBatch, type Provider } from '../server/orders.ts'

test('原单恢复、并发创建、查单退避、回调先到及过期处理', async (t) => {
  const db = await database(process.env.TEST_DATABASE_URL)
  const api = Fastify()
  await api.register(cookie)
  t.after(async () => {
    await api.close()
    await db.close()
  })
  const owner = 'order-case'
  await db.query("INSERT INTO members(id,phone,active) VALUES($1,'13800000073',true)", [owner])
  const session = randomUUID()
  await db.query("INSERT INTO sessions(digest,owner,expires) VALUES($1,$2,now()+interval '1 hour')", [
    createHash('sha256').update(session).digest('hex'),
    owner,
  ])
  const headers = { cookie: 'nv_session=' + session }
  type Lookup = Awaited<ReturnType<Provider['lookup']>>
  let mode: 'before' | 'lost' | 'hold' | 'ok' = 'before'
  const calls: string[] = [],
    probes: string[] = []
  const results = new Map<string, Lookup>()
  function deferred() {
    let resolve!: () => void
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { resolve, promise }
  }
  const gate = deferred(),
    started = deferred()
  async function settle(o: Row) {
    await credit(db, 'wechat', o.id, 'txn-' + o.id, 300)
  }
  const provider: Provider = {
    available: () => true,
    method: () => 'h5',
    checkout: async (o, sent) => {
      calls.push(o.id)
      if (mode === 'before') throw Error('unavailable before dispatch')
      sent()
      if (mode === 'lost') throw Error('response lost')
      if (mode === 'hold') {
        started.resolve()
        await gate.promise
      }
      return { url: 'https://example.invalid/' + o.id }
    },
    lookup: async (o) => {
      probes.push(o.id)
      const state = results.get(o.id) || 'unknown'
      if (state === 'paid') await settle(o)
      return state
    },
  }
  orderRoutes(api, db, provider)
  const hit = async (path: string, payload?: Row) => {
    const res = await api.inject({
      method: payload ? 'POST' : 'GET',
      url: '/api/orders' + path,
      headers,
      payload,
    })
    assert.equal(res.statusCode, 200, res.body)
    return res.json()
  }
  const payload = () => ({ units: 3, channel: 'wechat', requestId: randomUUID(), mobile: true })
  const resume = (id: string) => hit('/' + id + '/resume', {})
  const first = payload()
  const broken = await hit('', first)
  assert.equal(broken.status, 'retryable')
  mode = 'ok'
  const restored = await hit('', first)
  assert.equal(restored.id, broken.id)
  assert(restored.checkout.url)
  assert.equal(probes.length, 0)
  assert.equal((await hit('', first)).checkout.url, restored.checkout.url)
  assert.equal(calls.length, 2)
  assert.equal((await hit('?summary=1'))[0].checkout, null)
  await db.query("UPDATE orders SET checkout_at=now()-interval '6 minutes' WHERE id=$1", [broken.id])
  assert.equal((await hit(''))[0].checkout, null)
  results.set(broken.id, 'unpaid')
  assert.equal((await resume(broken.id)).status, 'pending')
  assert.equal(calls.filter((id) => id === broken.id).length, 3)
  assert.equal(probes[0], broken.id)

  mode = 'lost'
  const lost = payload()
  const uncertain = await hit('', lost)
  assert.equal(uncertain.status, 'checking')
  const before = calls.length
  assert.equal((await hit('', lost)).status, 'checking')
  assert.equal(calls.length, before)
  results.set(uncertain.id, 'paid')
  assert.equal((await resume(uncertain.id)).status, 'paid')
  assert.equal(calls.length, before)
  await settle(uncertain)

  mode = 'hold'
  const concurrent = payload()
  const inFlight = hit('', concurrent)
  await started.promise
  const second = await hit('', concurrent)
  assert.equal(second.status, 'creating')
  assert.equal(calls.filter((id) => id === second.id).length, 1)
  await settle(second)
  gate.resolve()
  const completed = await inFlight
  assert.equal(completed.status, 'paid')
  assert.equal(completed.checkout, null)
  assert.equal((await db.query('SELECT balance FROM members WHERE id=$1', [owner]))[0].balance, 11)
  assert.equal((await db.query('SELECT count(*)::int n FROM ledger WHERE owner=$1', [owner]))[0].n, 2)

  mode = 'ok'
  const closed = await hit('', payload()),
    review = await hit('', payload()),
    later = await hit('', payload())
  results.set(closed.id, 'closed')
  results.set(later.id, 'unpaid')
  await db.query("UPDATE orders SET created=now()-interval '3 days' WHERE id=$1", [review.id])
  await db.query(
    "UPDATE orders SET next_check_at=now()-interval '1 second' WHERE owner=$1 AND status='pending'",
    [owner],
  )
  const beforeReconcile = probes.length
  await Promise.all([reconcileBatch(db, provider), reconcileBatch(db, provider)])
  const rows = await db.query(
    'SELECT id,status,checkout,next_check_at,lease,attempts FROM orders WHERE owner=$1',
    [owner],
  )
  const find = (id: string) => rows.find((o) => o.id === id)!
  assert.equal(find(closed.id).status, 'closed')
  assert.equal(find(closed.id).checkout, null)
  assert.equal(find(closed.id).next_check_at, null)
  assert.equal(find(review.id).status, 'review')
  assert.equal(find(review.id).next_check_at, null)
  assert.equal(find(later.id).status, 'pending')
  assert.equal(find(later.id).checkout.url, 'https://example.invalid/' + later.id)
  assert(find(later.id).next_check_at)
  assert.equal(find(later.id).attempts, 1)
  assert.equal(probes.length - beforeReconcile, 4)
  assert.equal(new Set(probes.slice(beforeReconcile)).size, 4)
  assert(rows.every((o) => o.lease === null))
  await reconcileBatch(db, provider)
  assert.equal(probes.length - beforeReconcile, 4)
  await Promise.all([settle(review), settle(review)])
  assert.equal((await resume(review.id)).status, 'paid')
  assert.equal((await db.query('SELECT balance FROM members WHERE id=$1', [owner]))[0].balance, 14)
})
