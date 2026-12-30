import {
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
  createHash,
  createHmac,
  randomUUID,
} from 'node:crypto'
import { promisify } from 'node:util'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { assert, type Database } from './db.ts'
import { styleOf, identities } from '../shared/editor.ts'
const derive = promisify(scrypt)
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const phone = z.string().regex(/^1[3-9]\d{9}$/)
const password = z.string().min(8).max(128)
const brand = z.object({
  name: z.string().trim().min(1).max(80),
  industry: z.string().trim().min(1).max(80),
  kind: z.enum(identities),
  audience: z.string().trim().max(300),
  samples: z.string().trim().max(6000),
})
const token = (req: FastifyRequest) => hash(req.cookies.nv_session || '')
export async function member(db: Database, req: FastifyRequest) {
  const [m] = await db.query(
    'SELECT m.id,phone,active,balance,held,password_hash IS NOT NULL AS has_password FROM members m JOIN sessions s ON m.id=s.owner WHERE digest=$1 AND expires>now()',
    [token(req)],
  )
  assert(m, '请先登录', 401)
  return {
    ...m,
    id: String(m.id),
    active: Boolean(m.active),
    phone: String(m.phone),
    balance: Number(m.balance),
    held: Number(m.held),
    admin: m.phone === process.env.ADMIN_PHONE,
  }
}
async function sms(to: string, code: string) {
  const { default: mod, SendSmsRequest } = await import('@alicloud/dysmsapi20170525')
  const { Config } = await import('@alicloud/openapi-client')
  const { SMS_ACCESS_ID, SMS_ACCESS_SECRET, SMS_SIGN, SMS_TEMPLATE } = process.env
  assert(SMS_ACCESS_ID && SMS_ACCESS_SECRET && SMS_SIGN && SMS_TEMPLATE, '暂未开通短信服务', 503)
  const client = new (mod as any).default(
    new Config({
      accessKeyId: SMS_ACCESS_ID,
      accessKeySecret: SMS_ACCESS_SECRET,
      endpoint: 'dysmsapi.aliyuncs.com',
    }),
  )
  const result = await client.sendSms(
    new SendSmsRequest({
      phoneNumbers: to,
      signName: SMS_SIGN,
      templateCode: SMS_TEMPLATE,
      templateParam: JSON.stringify({ code }),
    }),
  )
  assert(result.body?.code === 'OK', '短信未送达，请稍后再试', 503)
}
export function auth(app: FastifyInstance, db: Database, demo: boolean) {
  const secret = process.env.OTP_SECRET || randomBytes(32).toString('hex')
  const pin = (p: string, c: string) =>
    createHmac('sha256', secret)
      .update(p + ':' + c)
      .digest('hex')
  const query = db.query
  app.post(
    '/api/sms',
    { config: { rateLimit: { max: demo ? 120 : 6, timeWindow: '10 minutes' } } },
    async (req) => {
      const { phone: p } = z.object({ phone }).parse(req.body)
      const code = String(randomInt(100000, 1000000))
      const digest = pin(p, code)
      const row = await query(
        "INSERT INTO codes(phone,digest,expires) VALUES($1,$2,now()+interval '5 minutes') ON CONFLICT(phone) DO UPDATE SET digest=$2,issued=now(),attempts=0,expires=excluded.expires WHERE codes.issued < now()-interval '60 seconds' RETURNING phone",
        [p, digest],
      )
      assert(row.length, '请稍后再获取验证码', 429)
      if (demo) return { demoCode: code }
      try {
        await sms(p, code)
      } catch (e) {
        await query('DELETE FROM codes WHERE phone=$1 AND digest=$2', [p, digest])
        throw e
      }
      return { ok: true }
    },
  )
  app.post(
    '/api/login',
    { config: { rateLimit: { max: demo ? 120 : 12, timeWindow: '5 minutes' } } },
    async (req, reply) => {
      const input = z
        .object({
          phone,
          code: z
            .string()
            .regex(/^\d{6}$/)
            .optional(),
          password: password.optional(),
          newPassword: password.optional(),
        })
        .parse(req.body)
      const p = input.phone
      let pass: string | undefined
      if (input.code) {
        const [c] = await query(
          'UPDATE codes SET attempts=attempts+1 WHERE phone=$1 AND expires>now() AND attempts<5 RETURNING digest',
          [p],
        )
        assert(
          c && timingSafeEqual(Buffer.from(c.digest), Buffer.from(pin(p, input.code))),
          '验证码无效或已过期',
        )
        if (input.newPassword) {
          const salt = randomBytes(16).toString('hex')
          pass = salt + ':' + ((await derive(input.newPassword, salt, 64)) as Buffer).toString('hex')
        }
      } else {
        assert(input.password && !input.newPassword, '请输入密码或验证码')
        const [m] = await query('SELECT password_hash FROM members WHERE phone=$1', [p])
        const [salt, hex] = (m?.password_hash || 'missing:' + '0'.repeat(128)).split(':')
        const key = (await derive(input.password, salt, 64)) as Buffer
        assert(timingSafeEqual(key, Buffer.from(hex, 'hex')) && m?.password_hash, '手机号或密码错误')
        pass = m.password_hash
      }
      const sid = randomBytes(32).toString('hex')
      await db.tx(async (q) => {
        if (input.code) {
          const used = await q(
            'DELETE FROM codes WHERE phone=$1 AND digest=$2 AND expires>now() RETURNING phone',
            [p, pin(p, input.code)],
          )
          assert(used.length, '验证码无效或已过期')
          const [fresh] = await q(
            'INSERT INTO members(id,phone) VALUES($1,$2) ON CONFLICT(phone) DO NOTHING RETURNING id',
            [randomUUID(), p],
          )
          if (fresh)
            await q("INSERT INTO ledger(ref,owner,delta,reason) VALUES($1,$2,5,'gift')", [
              'gift:' + fresh.id,
              fresh.id,
            ])
        }
        const [m] = await q('SELECT id,password_hash FROM members WHERE phone=$1 FOR UPDATE', [p])
        assert(m && (input.code || m.password_hash === pass), '请重新登录', 401)
        if (input.code && pass) {
          await q('UPDATE members SET password_hash=$2 WHERE id=$1', [m.id, pass])
          await q('DELETE FROM sessions WHERE owner=$1', [m.id])
        }
        await q('DELETE FROM sessions WHERE digest=$1', [token(req)])
        await q("INSERT INTO sessions(digest,owner,expires) VALUES($1,$2,now()+interval '14 days')", [
          hash(sid),
          m.id,
        ])
      })
      reply.setCookie('nv_session', sid, {
        httpOnly: true,
        sameSite: 'lax',
        secure: !demo,
        path: '/',
        maxAge: 14 * 86400,
      })
      return { ok: true }
    },
  )
  app.post('/api/logout', async (req, reply) => {
    await query('DELETE FROM sessions WHERE digest=$1', [token(req)])
    reply.clearCookie('nv_session', { path: '/' })
    return { ok: true }
  })
  app.get('/api/session', async (req) => {
    const [session] = await query('SELECT owner FROM sessions WHERE digest=$1 AND expires>now()', [
      token(req),
    ])
    return { signedIn: !!session }
  })
  app.get('/api/me', async (req) => {
    const m = await member(db, req)
    const { view } = z
      .object({ view: z.enum(['studio', 'account', 'admin', 'balance', 'all']).default('all') })
      .parse(req.query)
    const balance = { id: m.id, balance: m.balance, held: m.held }
    if (view === 'balance') return balance
    return {
      ...m,
      phone: m.phone.slice(0, 3) + '****' + m.phone.slice(-4),
      brands:
        view === 'studio' || view === 'all'
          ? await query(
              'SELECT id,name,industry,kind,revision FROM brands WHERE owner=$1 ORDER BY modified DESC',
              [m.id],
            )
          : [],
      ledger:
        view === 'account' || view === 'all'
          ? await query(
              'SELECT delta,reason,created FROM ledger WHERE owner=$1 ORDER BY created DESC LIMIT 60',
              [m.id],
            )
          : [],
    }
  })
  app.get('/api/brands/:id', async (req) => {
    const m = await member(db, req)
    const [profile] = await query(
      'SELECT id,name,industry,kind,audience,samples,revision FROM brands WHERE id=$1 AND owner=$2',
      [(req.params as { id: string }).id, m.id],
    )
    assert(profile, '未找到品牌', 404)
    return { ...profile, voice: styleOf(profile.samples) }
  })
  app.post('/api/activations', async (req) => {
    const m = await member(db, req)
    const { code } = z.object({ code: z.string().trim().toUpperCase().max(40) }).parse(req.body)
    return db.tx(async (q) => {
      const [account] = await q('SELECT active FROM members WHERE id=$1 FOR UPDATE', [m.id])
      if (account.active) return { ok: true }
      const [ok] = await q(
        'UPDATE invites SET claimant=$1,used=now() WHERE code=$2 AND claimant IS NULL RETURNING code',
        [m.id, code],
      )
      assert(ok, '邀请码无效或已使用')
      await q('UPDATE members SET active=true WHERE id=$1', [m.id])
      return { ok: true }
    })
  })
  app.post('/api/admin/invites', async (req) => {
    const m = await member(db, req)
    assert(m.admin, '无管理权限', 403)
    const { count } = z.object({ count: z.number().int().min(1).max(100) }).parse(req.body)
    const codes = Array.from({ length: count }, () => randomBytes(10).toString('hex').toUpperCase())
    await query('INSERT INTO invites(issuer,code) SELECT $1,unnest($2::text[])', [m.id, codes])
    return { codes }
  })
  app.get('/api/admin/invites', async (req) => {
    assert((await member(db, req)).admin, '无管理权限', 403)
    const offset = z.coerce
      .number()
      .int()
      .min(0)
      .max(1e7)
      .parse((req.query as any).offset || 0)
    return query(
      "SELECT code,i.created,used,claimant,left(phone,3)||'****'||right(phone,4) AS phone FROM invites i LEFT JOIN members m ON i.claimant=m.id ORDER BY i.created DESC,code LIMIT 100 OFFSET $1",
      [offset],
    )
  })
  app.post('/api/brands/:id/references', async (req) => {
    const m = await member(db, req)
    const { job } = z.object({ job: z.string().uuid() }).parse(req.body)
    const id = (req.params as { id: string }).id
    return db.tx(async (q) => {
      const [ref] = await q(
        "SELECT b.samples,j.result FROM brands b JOIN jobs j ON j.brand=b.id AND j.owner=b.owner WHERE b.id=$1 AND b.owner=$2 AND j.id=$3 AND j.status='done' FOR UPDATE OF b",
        [id, m.id, job],
      )
      assert(ref, '未找到当前品牌的稿件', 404)
      if (ref.samples.includes(ref.result)) return { ok: true }
      const samples = [ref.samples, ref.result].filter(Boolean).join('\n\n')
      assert(samples.length <= 6000, '文风参考超过 6000 字，请先编辑档案精简旧稿。')
      await q(
        'UPDATE brands SET samples=$1,voice=$2,revision=revision+1,modified=now() WHERE id=$3 AND owner=$4',
        [samples, styleOf(samples), id, m.id],
      )
      return { ok: true }
    })
  })
  app.post('/api/brands', async (req) => {
    const m = await member(db, req)
    const { id } = z.object({ id: z.string().uuid().optional() }).parse(req.body)
    if (!id) {
      const x = brand
        .extend({
          samples: brand.shape.samples.default(''),
          audience: brand.shape.audience.default(''),
        })
        .parse(req.body)
      const [row] = await query(
        'INSERT INTO brands(id,owner,name,industry,kind,audience,samples,voice) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,revision',
        [randomUUID(), m.id, x.name, x.industry, x.kind, x.audience, x.samples, styleOf(x.samples)],
      )
      return row
    }
    const patch = brand.partial().extend({ revision: z.number().int().positive().optional() }).parse(req.body)
    return db.tx(async (q) => {
      const [current] = await q('SELECT revision,samples FROM brands WHERE id=$1 AND owner=$2 FOR UPDATE', [
        id,
        m.id,
      ])
      assert(current, '未找到品牌', 404)
      assert(patch.revision === current.revision, '档案已有更新，请核对后保存。', 409)
      const samples = patch.samples ?? current.samples
      const [updated] = await q(
        `UPDATE brands SET name=coalesce($3,name),industry=coalesce($4,industry),kind=coalesce($5,kind),
           audience=coalesce($6,audience),samples=$7,voice=$8,revision=revision+1,modified=now()
         WHERE id=$1 AND owner=$2 AND revision=$9 RETURNING id,revision`,
        [
          id,
          m.id,
          patch.name ?? null,
          patch.industry ?? null,
          patch.kind ?? null,
          patch.audience ?? null,
          samples,
          styleOf(samples),
          patch.revision,
        ],
      )
      assert(updated, '档案已有更新，请核对后保存。', 409)
      return updated
    })
  })
}
