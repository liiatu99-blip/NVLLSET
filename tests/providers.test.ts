import { test } from 'node:test'
import { tmpdir } from 'node:os'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { generateKeyPairSync, randomBytes, sign, createCipheriv, createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { database, type Row } from '../server/db.ts'
import { build } from '../server/app.ts'
import { reconcile } from '../server/payments.ts'
import { generate } from '../server/writing.ts'

test('生产分支：隔离商户签名、重复回调、丢通知查单、支付链接、短信未接入', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nv-test-'))
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pub = join(dir, 'public.pem'),
    priv = join(dir, 'private.pem')
  await writeFile(pub, publicKey.export({ format: 'pem', type: 'spki' }))
  await writeFile(priv, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 })
  const db = await database()
  const origin = 'https://example.invalid'
  const env = process.env
  Object.assign(env, {
    PUBLIC_ORIGIN: origin,
    WX_APP_ID: 'app',
    WX_MCH_ID: 'merchant',
    WX_SERIAL: 'test',
    WX_PUBLIC_ID: 'mock',
    WX_PRIVATE_KEY: priv,
    WX_PUBLIC_KEY: pub,
    WX_API_V3_KEY: randomBytes(16).toString('hex'),
    ALI_APP_ID: 'testali',
    ALI_SELLER_ID: 'seller',
    ALI_PRIVATE_KEY: priv,
    ALI_PUBLIC_KEY: pub,
    SMS_ACCESS_ID: '',
  })
  const app = await build(db, false, origin)
  t.after(async () => {
    await app.close()
    await db.close()
    await rm(dir, { recursive: true })
  })
  const headers = { origin, cookie: 'nv_session=test' }
  await db.query("INSERT INTO members(id,phone,active) VALUES('buyer','13800000002',true)")
  await db.query("INSERT INTO sessions(digest,owner,expires) VALUES($1,'buyer',now()+interval '1 day')", [
    createHash('sha256').update('test').digest('hex'),
  ])
  const post = (channel: string, mobile = false) =>
    app.inject({
      method: 'POST',
      url: '/api/orders',
      headers,
      payload: { requestId: randomUUID(), units: 3, channel, mobile },
    })
  const signature = (s: string) => sign('RSA-SHA256', Buffer.from(s), privateKey).toString('base64')
  const wxHeaders = (raw: string) => {
    const ts = String(Math.floor(Date.now() / 1000))
    return {
      'content-type': 'application/json',
      'wechatpay-serial': 'mock',
      'wechatpay-timestamp': ts,
      'wechatpay-nonce': 'event',
      'wechatpay-signature': signature([ts, 'event', raw, ''].join('\n')),
    }
  }
  const wxReceipt = (id: string) => ({
    appid: 'app',
    mchid: 'merchant',
    trade_state: 'SUCCESS',
    out_trade_no: id,
    transaction_id: 'txn' + id,
    amount: { total: 300, currency: 'CNY' },
  })
  const h5Requests: Row[] = []
  let tradeState = 'SUCCESS'
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert(url.startsWith('https://api.mch.weixin.qq.com/'))
    assert(new Headers(init.headers).get('authorization')?.startsWith('WECHATPAY2-SHA256-RSA2048'))
    if (url.endsWith('/transactions/h5')) {
      h5Requests.push(JSON.parse(String(init.body)))
      if (h5Requests.length === 1) throw Error('connection interrupted')
      const raw = JSON.stringify({ h5_url: 'https://example.invalid/pay/' + h5Requests.length })
      return new Response(raw, { headers: wxHeaders(raw) })
    }
    const raw = JSON.stringify(
      init.method === 'POST'
        ? { code_url: 'weixin://mock' }
        : { ...wxReceipt(new URL(url).pathname.split('/').at(-1)!), trade_state: tradeState },
    )
    return new Response(raw, { headers: wxHeaders(raw) })
  })
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/sms', headers, payload: { phone: '13800000002' } }))
      .statusCode,
    503,
  )
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/demo/pay/test', headers, payload: {} })).statusCode,
    404,
  )
  const result = await post('alipay')
  assert.equal(result.statusCode, 200, result.body.slice(0, 80))
  const ali = result.json()
  assert.equal(new URL(ali.checkout.url).searchParams.get('method'), 'alipay.trade.page.pay')
  const wap = (await post('alipay', true)).json()
  assert.equal(new URL(wap.checkout.url).searchParams.get('method'), 'alipay.trade.wap.pay')
  const callback = (amount: string) => {
    const data: Row = {
      app_id: 'testali',
      seller_id: 'seller',
      out_trade_no: ali.id,
      total_amount: amount,
      trade_no: 'ali123',
      trade_status: 'TRADE_SUCCESS',
    }
    const signed = signature(
      Object.keys(data)
        .sort()
        .map((k) => k + '=' + data[k])
        .join('&'),
    )
    return app.inject({
      method: 'POST',
      url: '/api/pay/alipay',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ ...data, sign_type: 'RSA2', sign: signed }).toString(),
    })
  }
  assert.equal((await callback('1.00')).statusCode, 400)
  assert.equal((await callback('3.00')).body, 'success')
  assert.equal((await callback('3.00')).body, 'success')
  const wx = (await post('wechat')).json()
  assert.match(wx.checkout.qr, /^data:image\/png/)
  const nonce = '123456789012',
    cipher = createCipheriv('aes-256-gcm', Buffer.from(env.WX_API_V3_KEY!), nonce)
  cipher.setAAD(Buffer.from('transaction'))
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(wxReceipt(wx.id))),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64')
  const raw = JSON.stringify({
    event_type: 'TRANSACTION.SUCCESS',
    resource: { algorithm: 'AEAD_AES_256_GCM', nonce, associated_data: 'transaction', ciphertext },
  })
  const sendWx = (payload: string) =>
    app.inject({ method: 'POST', url: '/api/pay/wechat', headers: wxHeaders(raw), payload })
  assert.equal((await sendWx(raw + ' ')).statusCode, 400)
  assert.equal((await sendWx(raw)).statusCode, 204)
  assert.equal((await sendWx(raw)).statusCode, 204)
  const miss = (await post('wechat')).json()
  await db.query("UPDATE orders SET created=now()-interval '1 minute',next_check_at=now() WHERE id=$1", [
    miss.id,
  ])
  await reconcile(db)
  assert.equal((await db.query('SELECT balance FROM members'))[0].balance, 14)
  env.WX_H5 = '1'
  tradeState = 'NOTPAY'
  const interrupted = (await post('wechat', true)).json()
  assert.equal(interrupted.status, 'checking')
  const resume = async () =>
    (
      await app.inject({
        method: 'POST',
        url: '/api/orders/' + interrupted.id + '/resume',
        headers,
        payload: {},
      })
    ).json()
  assert.equal((await resume()).checkout.url, 'https://example.invalid/pay/2')
  assert.deepEqual(h5Requests[0], h5Requests[1])
  await db.query("UPDATE orders SET checkout_at=now()-interval '6 minutes' WHERE id=$1", [interrupted.id])
  assert.equal((await resume()).checkout.url, 'https://example.invalid/pay/3')
  assert.deepEqual(h5Requests[1], h5Requests[2])
  tradeState = 'CLOSED'
  await db.query('UPDATE orders SET next_check_at=now() WHERE id=$1', [interrupted.id])
  await reconcile(db)
  assert.equal((await resume()).status, 'closed')
  assert.equal((await db.query('SELECT balance FROM members'))[0].balance, 14)
})
test('写作服务只接受完整响应，不在请求中包含用户手机号', async (t) => {
  Object.assign(process.env, { AI_URL: 'https://example.invalid/api', AI_KEY: 'test', AI_MODEL: 'target' })
  let stop = 'length'
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    const data = JSON.parse(String(init.body))
    assert.equal(data.model, 'target')
    assert(!JSON.stringify(data).includes('phone'))
    return Response.json({ choices: [{ finish_reason: stop, message: { content: '完整成稿' } }] })
  })
  const p = { name: '山间', facts: '上新', platform: '小红书', language: '简体中文' }
  await assert.rejects(generate(p))
  stop = 'stop'
  assert.equal(await generate(p), '完整成稿')
})
