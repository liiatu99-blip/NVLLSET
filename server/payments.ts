import { verify, randomBytes, createDecipheriv } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import { AlipaySdk } from 'alipay-sdk'
import Pay from 'wechatpay-node-v3'
import QRCode from 'qrcode'
import { orderRoutes, reconcileBatch, type Provider } from './orders.ts'
import { active } from './jobs.ts'
import { assert, type Database, type Row } from './db.ts'
const env = process.env
export const channels = () => ({
  wechat: !!(
    env.WX_APP_ID &&
    env.WX_MCH_ID &&
    env.WX_SERIAL &&
    env.WX_API_V3_KEY &&
    env.WX_PRIVATE_KEY &&
    env.WX_PUBLIC_KEY &&
    env.WX_PUBLIC_ID
  ),
  alipay: !!(env.ALI_APP_ID && env.ALI_SELLER_ID && env.ALI_PRIVATE_KEY && env.ALI_PUBLIC_KEY),
})
function ali() {
  return new AlipaySdk({
    appId: env.ALI_APP_ID!,
    privateKey: readFileSync(env.ALI_PRIVATE_KEY!, 'utf8'),
    alipayPublicKey: readFileSync(env.ALI_PUBLIC_KEY!, 'utf8'),
    keyType: 'PKCS8',
    camelcase: false,
    timeout: 12000,
  })
}
function wx() {
  return new Pay({
    appid: env.WX_APP_ID!,
    mchid: env.WX_MCH_ID!,
    serial_no: env.WX_SERIAL!,
    privateKey: readFileSync(env.WX_PRIVATE_KEY!),
    publicKey: readFileSync(env.WX_PUBLIC_KEY!),
    key: env.WX_API_V3_KEY!,
  })
}
function verifyWx(headers: Row, raw: string) {
  const timestamp = headers['wechatpay-timestamp'],
    nonce = headers['wechatpay-nonce']
  assert(
    headers['wechatpay-serial'] === env.WX_PUBLIC_ID &&
      Math.abs(Date.now() / 1000 - Number(timestamp)) < 300 &&
      nonce &&
      headers['wechatpay-signature'],
    '无效支付通知',
  )
  assert(
    verify(
      'RSA-SHA256',
      Buffer.from([timestamp, nonce, raw, ''].join('\n')),
      readFileSync(env.WX_PUBLIC_KEY!),
      Buffer.from(headers['wechatpay-signature'], 'base64'),
    ),
    '签名不正确',
  )
}
async function wxApi(path: string, body?: Row, sent?: () => void) {
  const client = wx(),
    nonce = randomBytes(16).toString('hex'),
    ts = String(Math.floor(Date.now() / 1000))
  const method = body ? 'POST' : 'GET',
    data = body ? JSON.stringify(body) : undefined
  const authorization = client.getAuthorization(nonce, ts, client.getSignature(method, nonce, ts, path, data))
  sent?.()
  const res = await fetch('https://api.mch.weixin.qq.com' + path, {
    method,
    body: data,
    signal: AbortSignal.timeout(12000),
    headers: {
      authorization,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Wechatpay-Serial': env.WX_PUBLIC_ID!,
    },
  })
  const raw = await res.text()
  verifyWx(Object.fromEntries(res.headers), raw)
  const dataOut = JSON.parse(raw)
  if (!body && res.status === 404 && dataOut.code === 'ORDER_NOT_EXIST') return dataOut
  assert(res.ok, '微信支付暂不可用', 503)
  return dataOut
}
async function checkout(o: Row, sent: () => void) {
  const mobile = o.method === 'wap'
  const subject = 'NVLLSET 推文创作 ' + o.units + ' 次',
    notify = env.PUBLIC_ORIGIN + '/api/pay/' + o.channel
  if (o.channel === 'alipay') {
    const url = ali().pageExecute(mobile ? 'alipay.trade.wap.pay' : 'alipay.trade.page.pay', 'GET', {
      notifyUrl: notify,
      returnUrl: env.PUBLIC_ORIGIN + '/account/',
      bizContent: {
        subject,
        out_trade_no: o.id,
        total_amount: o.units.toFixed(2),
        product_code: mobile ? 'QUICK_WAP_WAY' : 'FAST_INSTANT_TRADE_PAY',
        timeout_express: '15m',
      },
    })
    assert(url.startsWith('https://openapi.alipay.com/'), '支付链接无效')
    return { url }
  }
  const h5 = o.method === 'h5'
  const x = await wxApi(
    '/v3/pay/transactions/' + (h5 ? 'h5' : 'native'),
    {
      appid: env.WX_APP_ID,
      mchid: env.WX_MCH_ID,
      description: subject,
      notify_url: notify,
      out_trade_no: o.id,
      amount: { total: o.units * 100, currency: 'CNY' },
      time_expire: new Date(new Date(o.created).getTime() + 900000)
        .toISOString()
        .replace(/\.\d{3}Z$/, '+00:00'),
      ...(h5 ? { scene_info: { payer_client_ip: o.payer_ip, h5_info: { type: 'Wap' } } } : {}),
    },
    sent,
  )
  if (h5) {
    assert(x.h5_url?.startsWith('https://'), '支付链接无效')
    return { url: x.h5_url }
  }
  assert(x.code_url?.startsWith('weixin://'), '支付二维码无效')
  return { qr: await QRCode.toDataURL(x.code_url, { width: 256 }) }
}
export async function credit(db: Database, channel: string, id: string, receipt: string, cents: number) {
  assert(receipt && id && Number.isSafeInteger(cents), '支付信息不完整')
  return db.tx(async (q) => {
    const [o] = await q('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id])
    assert(o && o.channel === channel && o.units * 100 === cents, '订单金额或渠道不符')
    if (o.status === 'paid') {
      assert(o.receipt === receipt, '支付流水不符')
      return
    }
    await q(
      "UPDATE orders SET status='paid',paid=now(),receipt=$2,checkout=null,payer_ip=null,lease=null,next_check_at=null WHERE id=$1",
      [id, receipt],
    )
    await q("INSERT INTO ledger(ref,owner,delta,reason) VALUES($1,$2,$3,'payment')", [
      'pay:' + id,
      o.owner,
      o.units,
    ])
    await q('UPDATE members SET balance=balance+$2 WHERE id=$1', [o.owner, o.units])
  })
}
async function applyWx(db: Database, x: Row) {
  assert(
    x.appid === env.WX_APP_ID &&
      x.mchid === env.WX_MCH_ID &&
      x.trade_state === 'SUCCESS' &&
      x.amount?.currency === 'CNY',
    '非本商户成功订单',
  )
  await credit(db, 'wechat', x.out_trade_no, x.transaction_id, x.amount.total)
}
async function applyAli(db: Database, x: Row) {
  assert(
    ['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(x.trade_status) && /^\d+(\.\d{1,2})?$/.test(x.total_amount),
    '非成功订单',
  )
  await credit(db, 'alipay', x.out_trade_no, x.trade_no, Math.round(Number(x.total_amount) * 100))
}
function provider(db: Database, demo: boolean): Provider {
  return {
    available: (channel) => demo || channels()[channel],
    method: (channel, mobile) =>
      channel === 'alipay' ? (mobile ? 'wap' : 'page') : mobile && env.WX_H5 === '1' ? 'h5' : 'native',
    checkout: demo ? async () => ({ demo: true }) : checkout,
    lookup: async (o) => {
      if (demo) return 'unpaid'
      if (o.channel === 'wechat') {
        const x = await wxApi('/v3/pay/transactions/out-trade-no/' + o.id + '?mchid=' + env.WX_MCH_ID)
        if (x.code === 'ORDER_NOT_EXIST') return 'missing'
        assert(
          x.out_trade_no === o.id && x.appid === env.WX_APP_ID && x.mchid === env.WX_MCH_ID,
          '订单信息不符',
        )
        if (x.trade_state === 'SUCCESS') {
          await applyWx(db, x)
          return 'paid'
        }
        if (['CLOSED', 'REVOKED', 'PAYERROR'].includes(x.trade_state)) return 'closed'
        if (x.trade_state === 'NOTPAY') return 'unpaid'
        return 'processing'
      }
      const x = await ali().exec(
        'alipay.trade.query',
        { bizContent: { out_trade_no: o.id } },
        { validateSign: true },
      )
      if (x.sub_code === 'ACQ.TRADE_NOT_EXIST') return 'missing'
      assert(x.out_trade_no === o.id, '订单信息不符')
      if (['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(x.trade_status)) {
        await applyAli(db, x)
        return 'paid'
      }
      if (x.trade_status === 'TRADE_CLOSED') return 'closed'
      if (x.trade_status === 'WAIT_BUYER_PAY') return 'unpaid'
      return 'processing'
    },
  }
}
export function reconcile(db: Database) {
  return reconcileBatch(db, provider(db, false))
}
export function payments(app: FastifyInstance, db: Database, demo: boolean) {
  orderRoutes(app, db, provider(db, demo))
  if (demo) {
    app.post('/api/demo/pay/:id', async (req) => {
      const m = await active(db, req)
      const [o] = await db.query('SELECT * FROM orders WHERE owner=$1 AND id=$2', [
        m.id,
        (req.params as Row).id,
      ])
      assert(o, '订单不存在', 404)
      await credit(db, o.channel, o.id, 'demo:' + o.id, o.units * 100)
      return { ok: true }
    })
    return
  }
  app.post('/api/pay/alipay', async (req) => {
    const x = req.body as Row
    assert(
      channels().alipay &&
        x.app_id === env.ALI_APP_ID &&
        x.seller_id === env.ALI_SELLER_ID &&
        x.sign_type === 'RSA2' &&
        ali().checkNotifySignV2(x),
      '无效支付通知',
    )
    if (['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(x.trade_status)) await applyAli(db, x)
    return 'success'
  })
  app.register(async (api) => {
    api.removeContentTypeParser('application/json')
    api.addContentTypeParser('application/json', { parseAs: 'string' }, (_, body, done) => done(null, body))
    api.post('/api/pay/wechat', async (req, reply) => {
      const raw = req.body as string
      assert(channels().wechat, '未配置', 503)
      verifyWx(req.headers, raw)
      const { event_type, resource: r } = JSON.parse(raw)
      assert(event_type === 'TRANSACTION.SUCCESS' && r.algorithm === 'AEAD_AES_256_GCM', '无效支付通知')
      const bytes = Buffer.from(r.ciphertext, 'base64')
      assert(bytes.length > 16, '无效通知')
      const decipher = createDecipheriv(
        'aes-256-gcm',
        Buffer.from(env.WX_API_V3_KEY!),
        Buffer.from(r.nonce),
        { authTagLength: 16 },
      )
      decipher.setAuthTag(bytes.subarray(-16))
      decipher.setAAD(Buffer.from(r.associated_data || ''))
      const clear = Buffer.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()])
      await applyWx(db, JSON.parse(clear.toString('utf8')))
      return reply.code(204).send()
    })
  })
}
