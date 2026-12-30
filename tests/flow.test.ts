import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { database, type Row } from '../server/db.ts'
import { build } from '../server/app.ts'
import { processJob } from '../server/jobs.ts'
import { credit } from '../server/payments.ts'
import { prompt, validateCopy } from '../server/writing.ts'
import { platforms, languages, formats } from '../shared/editor.ts'

test('平台与语言的 80 种组合使用正确的提示词及校验规则', () => {
  const fixture = [
    '桂花拿铁周五上新。',
    '桂花拿鐵週五上市。',
    'Meet us on Friday.',
    '金曜日にお会いしましょう。',
    '금요일에 만나요.',
    'À vendredi au café.',
    'Bis Freitag im Café.',
    'Nos vemos el viernes.',
  ]
  for (const [n, platform] of platforms.entries())
    for (const [i, language] of languages.entries()) {
      const b = { platform, language, name: 'A', facts: '周五上新', samples: '旧稿' }
      const [s, u] = prompt(b)
      assert(s.content.includes(formats[n]) && s.content.includes(language))
      assert.deepEqual(JSON.parse(u.content), b)
      assert(validateCopy(fixture[i], b))
    }
  assert.throws(() =>
    validateCopy('周五满 100 减 20', { facts: '周五上新', name: '店', language: '简体中文' }),
  )
  assert.throws(() => validateCopy('Wrong language', { name: '店', language: '简体中文' }))
  assert.throws(() => validateCopy('稿'.repeat(150), { name: '店', language: '简体中文', platform: 'X' }))
})
test('账户、邀请、跨品牌创作、计次及双渠道入账', async (t) => {
  const db = await database(process.env.TEST_DATABASE_URL)
  const origin = 'http://127.0.0.1:4328'
  process.env.ADMIN_PHONE = '13800000000'
  const app = await build(db, true, origin)
  t.after(async () => {
    await app.close()
    await db.close()
  })
  const send = async (url: string, cookie = '', payload?: Row, expected = 200) => {
    const r = await app.inject({
      method: payload ? 'POST' : 'GET',
      url: '/api/' + url,
      headers: { host: '127.0.0.1:4328', cookie, origin },
      payload,
    })
    assert.equal(r.statusCode, expected, url + ' ' + r.body.slice(0, 160))
    return { ...r.json(), cookie: r.headers['set-cookie']?.toString().split(';')[0], data: r.json() }
  }
  const register = async (phone: string) => {
    const { demoCode } = await send('sms', '', { phone })
    const x = await send('login', '', { phone, code: demoCode, newPassword: 'secure-example' })
    await send('login', '', { phone, code: demoCode }, 400)
    return x.cookie
  }
  const [a, b] = await Promise.all(['13800000000', '13800000001'].map(register))
  const second = (await send('login', '', { phone: '13800000000', password: 'secure-example' })).cookie
  const me = await send('me', second)
  assert.equal(me.balance, 5)
  assert.equal(me.ledger.length, 1)
  await send('admin/invites', b, { count: 1 }, 403)
  await send('generations', a, {}, 403)
  await send('generations', '', {}, 401)
  const { codes } = await send('admin/invites', a, { count: 3 })
  const race = await Promise.all(
    [a, b].map((cookie) =>
      app.inject({
        url: '/api/activations',
        method: 'POST',
        headers: { host: '127.0.0.1:4328', origin, cookie },
        payload: { code: codes[0] },
      }),
    ),
  )
  assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 400])
  for (const cookie of [a, b]) await send('activations', cookie, { code: codes[1] })
  await send('activations', a, { code: codes[2] })
  assert.equal((await send('admin/invites', a)).data.filter((x: Row) => x.claimant).length, 2)
  const brand = { name: '本店', industry: '咖啡', kind: '品牌', samples: '周末打八折' }
  const { id } = await send('brands', a, brand)
  const other = await send('brands', a, { ...brand, name: '新店', samples: '不营业' })
  assert.equal((await send('me', second)).brands.length, 2)
  await send('brands', b, { ...brand, id }, 404)
  const input = {
    brand: id,
    platform: '小红书',
    language: '简体中文',
    facts: '周五上新',
    requestId: randomUUID(),
  }
  await send('generations', b, input, 404)
  const [j, k] = await Promise.all([a, second].map((c) => send('generations', c, input)))
  assert.equal(j.id, k.id)
  assert.equal((await send('me', a)).held, 1)
  await processJob(db, async (payload) => {
    assert.equal(payload.samples, brand.samples)
    return '周五来试试我们的新咖啡。'
  })
  assert.equal((await send('me', a)).balance, 4)
  const path = 'generations/' + j.id
  assert.equal((await send(path, second)).free, true)
  assert.equal((await send('generations?brand=' + other.id, a)).data.length, 0)
  await send('brands/' + other.id + '/references', a, { job: j.id }, 404)
  await send('brands/' + id + '/references', b, { job: j.id }, 404)
  await send('brands/' + id + '/references', a, { job: j.id })
  await send('brands/' + id + '/references', a, { job: j.id })
  assert.equal((await send('brands/' + id, second)).samples, '周末打八折\n\n周五来试试我们的新咖啡。')
  await send(path, b, undefined, 404)
  await send(path + '/rewrite', b, { requestId: randomUUID() }, 404)
  await send(path + '/rewrite', a, { requestId: randomUUID() })
  await send(path + '/rewrite', a, { requestId: randomUUID() }, 409)
  await processJob(db, async () => {
    throw Error('timeout')
  })
  assert.equal((await send(path, a)).free, true)
  await send(path + '/rewrite', a, { requestId: randomUUID() })
  await processJob(db, async () => '新咖啡，周五见。')
  assert.equal((await send(path, a)).free, false)
  assert.equal((await send('me', a)).balance, 4)
  for (let n = 0; n < 3; n++) {
    await send('generations', a, { ...input, requestId: randomUUID() })
    await processJob(db, async () => '周五见。')
  }
  const competition = await Promise.all(
    [a, second].map((cookie) =>
      app.inject({
        url: '/api/generations',
        method: 'POST',
        headers: { host: '127.0.0.1:4328', origin, cookie },
        payload: { ...input, requestId: randomUUID() },
      }),
    ),
  )
  assert.deepEqual(competition.map((r) => r.statusCode).sort(), [200, 409])
  await processJob(db, async () => '')
  assert.equal((await send('me', a)).held, 0)
  await send('generations', a, { ...input, requestId: randomUUID() })
  await db.query("UPDATE jobs SET status='running',started=now()-interval '4 minutes' WHERE status='queued'")
  await processJob(db)
  assert.equal((await send('me', a)).held, 0)
  const last = await send('generations', a, { ...input, requestId: randomUUID() })
  await processJob(db, async () => '周五见。')
  await send('generations/' + last.id + '/rewrite', a, { requestId: randomUUID() })
  await processJob(db, async () => '本周五上新。')
  assert.equal((await send('me', a)).balance, 0)
  for (const channel of ['alipay', 'wechat']) {
    const data = { channel, units: 10, requestId: randomUUID() }
    const o = await send('orders', a, data)
    assert.equal((await send('orders', a, data)).id, o.id)
    await assert.rejects(credit(db, channel, o.id, 'bad', 999))
    await send('demo/pay/' + o.id, b, {}, 404)
    await Promise.all([
      credit(db, channel, o.id, channel + '1', 1000),
      credit(db, channel, o.id, channel + '1', 1000),
    ])
  }
  const end = await send('me', a)
  assert.equal(end.balance, 20)
  assert.equal(
    end.ledger.reduce((s: number, x: Row) => s + x.delta, 0),
    20,
  )
  assert.equal((await send('me', b)).balance, 5)
  await send('logout', a, {})
  await send('me', a, undefined, 401)
})
