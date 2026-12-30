import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { build } from '../server/app.ts'
import { database, pruneExpired, type Row } from '../server/db.ts'
import { processJob } from '../server/jobs.ts'
import { validateCopy } from '../server/writing.ts'
import { styleOf } from '../shared/editor.ts'

const brief = {
  name: '山间',
  language: '简体中文',
  platform: '小红书',
  facts: '桂花拿铁 28 元一杯，每人限购 2 杯。',
}
test('单价、限购、商品、折扣和日期不可错配，正确的等价写法仍可交付', () => {
  for (const text of ['限购 2 杯，单价 28.00 元。', '每人限两杯，一杯 ¥28。'])
    assert.equal(validateCopy(text, brief), text)
  for (const text of [
    '每杯 2 元，限 28 杯。',
    '限 28 杯。',
    '折扣 28%。',
    '折扣百分之二十八。',
    '每杯一元。',
    '每人限购一杯。',
    '售价 28 美元。',
    '每杯 28 元，限购 2 箱。',
    '每杯二元，限二十八杯。',
  ])
    assert.throws(() => validateCopy(text, brief), /未扣次数/)
  const products = { ...brief, facts: '拿铁 28 元，美式 20 元。' }
  assert(validateCopy('美式 20 元，拿铁 28 元。', products))
  assert.throws(() => validateCopy('拿铁 20 元，美式 28 元。', products))
  const sale = { ...brief, facts: '原价 40 元，现价 28 元，活动至 2026-12-08。' }
  assert(validateCopy('活动至 2026 年 12 月 8 日，现价 28 元。', sale))
  assert.throws(() => validateCopy('原价 28 元，现价 40 元。', sale))
  assert.throws(() => validateCopy('活动至 2026 年 8 月 12 日。', sale))
})
test('短文错语、品牌专名和英文参考稿的断句与自称', () => {
  const pairs = [
    ['English', 'Meet us on Friday.'],
    ['Français', 'À vendredi au café.'],
    ['Deutsch', 'Bis Freitag im Café.'],
    ['Español', 'Nos vemos el viernes.'],
  ]
  for (const [language] of pairs)
    for (const [lang, copy] of pairs) {
      const input = { ...brief, language, platform: 'X' }
      if (lang === language) assert(validateCopy(copy, input))
      else assert.throws(() => validateCopy(copy, input), /语言/)
    }
  assert(validateCopy('山间 · New York', { ...brief, language: 'English' }))
  assert(validateCopy('We love coffee.', { ...brief, language: 'English' }))
  assert.match(styleOf('Hi. Hello. Bye.'), /平均句长约 3 字/)
  assert.doesNotMatch(styleOf('Hi. Hello. Bye. Taxi. Software.'), /自称/)
  assert.match(styleOf('We brew. We taste.'), /「We」/)
  assert.match(styleOf('I brew. I write.'), /「I」/)
  assert.doesNotMatch(styleOf('I love coffee. Hi.'), /常用自称/)
})

test('终态重试、计次、品牌版本、已删除样本和分批清理', async (t) => {
  const db = await database(process.env.TEST_DATABASE_URL)
  const origin = 'http://127.0.0.1:4328'
  const app = await build(db, true, origin)
  t.after(async () => {
    await app.close()
    await db.close()
  })
  const headers = { host: '127.0.0.1:4328', origin, cookie: '' }
  const request = (path: string, payload?: Row) =>
    app.inject({ method: payload ? 'POST' : 'GET', url: '/api/' + path, headers, payload })
  const call = async (path: string, payload?: Row, expected = 200) => {
    const res = await request(path, payload)
    assert.equal(res.statusCode, expected, path + ' ' + res.body.slice(0, 120))
    return res.json()
  }
  const phone = '13800000071'
  const { demoCode } = await call('sms', { phone })
  const login = await request('login', { phone, code: demoCode })
  headers.cookie = login.headers['set-cookie']!.toString().split(';')[0]
  const { id: owner } = await call('me')
  await db.query('UPDATE members SET active=true WHERE id=$1', [owner])
  const { id, revision } = await call('brands', {
    ...brief,
    kind: '品牌',
    industry: '餐饮',
    samples: '我写字。我喝咖啡。',
  })
  const brandPath = 'brands/' + id
  const attempt = { ...brief, brand: id, requestId: randomUUID() }
  const first = await call('generations', attempt)
  await processJob(db, async () => '桂花拿铁，每杯 28 元，每人限 2 杯。')
  const result = await call('generations', attempt)
  assert.deepEqual(result, await call('generations/' + first.id))
  assert.equal(result.status, 'done')
  assert(result.result && result.free)
  assert.deepEqual(await call('me?view=balance'), { id: owner, balance: 4, held: 0 })
  const [summary] = await call('generations?brand=' + id)
  assert.equal(summary.preview, result.result)
  for (const key of ['result', 'error', 'facts', 'free']) assert(!Object.hasOwn(summary, key))
  const me = await call('me?view=studio')
  assert(!Object.hasOwn(me.brands[0], 'samples'))
  assert.deepEqual(me.ledger, [])
  assert.deepEqual((await call('me?view=account')).brands, [])
  await call(brandPath + '/references', { job: first.id })
  assert((await call('generations/' + first.id)).referenced)
  await call('brands', { id, revision, audience: '附近的读者', samples: '旧稿' }, 409)
  const current = await call(brandPath)
  assert(current.samples.includes(result.result))
  assert(current.revision > revision)
  const updated = await call('brands', { id, revision: current.revision, audience: '附近的读者' })
  assert.equal((await call(brandPath)).samples, current.samples)
  await call('brands', { id, revision: updated.revision, samples: '' })
  assert(!(await call('generations/' + first.id)).referenced)
  await db.query(
    `UPDATE jobs SET payload=payload||'{"samples":"已删除","voice":"旧摘要"}'::jsonb WHERE id=$1`,
    [first.id],
  )
  const path = 'generations/' + first.id + '/rewrite'
  const bad = { requestId: randomUUID() }
  await call(path, bad)
  let sent: Row = {}
  await processJob(db, async (input) => {
    sent = input
    return '每杯 2 元，限购 28 杯。'
  })
  assert.equal(sent.samples, '')
  assert.equal(sent.voice, '')
  assert.equal(sent.original, result.result)
  assert.equal(sent.facts, brief.facts)
  assert(!JSON.stringify(sent).includes('已删除'))
  const failed = await call(path, bad)
  assert.equal(failed.status, 'failed')
  assert.match(failed.error, /未扣次数/)
  assert((await call('generations/' + first.id)).free)
  const again = { requestId: randomUUID() }
  await call(path, again)
  await processJob(db, async () => '桂花拿铁，28 元一杯。')
  assert.equal((await call(path, again)).parent, first.id)
  assert(!(await call('generations/' + first.id)).free)
  const create = async (language: string) =>
    call('generations', { ...attempt, language, requestId: randomUUID() })
  await create('简体中文')
  await processJob(db, async () => '28% 折扣。')
  await create('English')
  let calls = 0
  await processJob(db, async () => {
    calls++
    return 'Nos vemos el viernes.'
  })
  assert.equal(calls, 2)
  assert.deepEqual(await call('me?view=balance'), { id: owner, balance: 4, held: 0 })
  const corrected = await create('English')
  await processJob(db, async (input) =>
    input.retryLanguage ? 'Meet us on Friday.' : 'Nos vemos el viernes.',
  )
  assert.equal((await call('generations/' + corrected.id)).result, 'Meet us on Friday.')
  assert.deepEqual(await call('me?view=balance'), { id: owner, balance: 3, held: 0 })
  assert.equal((await call('me')).ledger.filter((r: Row) => r.reason === 'article').length, 2)
  await db.query(
    `INSERT INTO sessions(digest,owner,expires)
    SELECT 'expired-'||i,$1,now()-interval '1 hour' FROM generate_series(1,550) AS i`,
    [owner],
  )
  await pruneExpired(db)
  assert.equal((await db.query('SELECT count(*)::int n FROM sessions WHERE expires<=now()'))[0].n, 50)
  const [archived] = await db.query('SELECT payload,result FROM jobs WHERE id=$1', [first.id])
  assert(!Object.hasOwn(archived.payload, 'samples'))
  assert.equal(archived.result, result.result)
  await call('me')
})
