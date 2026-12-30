import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { member } from './auth.ts'
import { assert, Problem, type Database, type Query, type Row } from './db.ts'
import { generate, validateCopy } from './writing.ts'
import { WrongLanguage } from './copy-language.ts'
import { platforms, languages, styleOf } from '../shared/editor.ts'

const uuid = z.string().uuid()
const fields = {
  brand: uuid,
  platform: z.enum(platforms),
  language: z.enum(languages),
  facts: z.string().trim().max(2500),
}
async function detail(query: Query, owner: string, id: string) {
  const [row] = await query(
    `SELECT j.id,j.status,j.brand,j.parent,j.result,j.error,j.created,
       j.payload->>'platform' AS platform,j.payload->>'language' AS language,
       j.payload->>'facts' AS facts,j.payload->>'name' AS name,
       (j.parent IS NULL AND j.status='done' AND NOT EXISTS(
          SELECT 1 FROM jobs k WHERE k.parent=j.id AND k.status<>'failed')) AS free,
       (j.status='done' AND EXISTS(SELECT 1 FROM brands b WHERE b.id=j.brand AND b.owner=j.owner
         AND position(j.result in b.samples)>0)) AS referenced
     FROM jobs j WHERE j.owner=$1 AND j.id=$2`,
    [owner, id],
  )
  assert(row, '未找到稿件', 404)
  return row
}
export async function active(db: Database, req: FastifyRequest) {
  const m = await member(db, req)
  assert(m.active, '请先使用邀请码激活账户', 403)
  return m
}
export function jobs(app: FastifyInstance, db: Database, demo: boolean) {
  app.post('/api/guide', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const m = await active(db, req)
    const x = z
      .object({
        ...fields,
        question: z.string().trim().min(1).max(400),
        conversation: z
          .array(z.object({ question: z.string().max(400), reply: z.string().max(150) }))
          .max(4)
          .default([]),
        ui: z.enum(['zh', 'en']).default('zh'),
      })
      .parse(req.body)
    const [brand] = await db.query(
      'SELECT name,industry,kind,audience FROM brands WHERE id=$1 AND owner=$2',
      [x.brand, m.id],
    )
    assert(brand, '请先选择品牌', 404)
    if (demo) {
      const reply =
        x.ui === 'en'
          ? 'Local example: include the date, the change and why it matters.'
          : '本地演示：请补充本次要发布的具体事件、时间和真实细节。'
      const platform = platforms.find((p) => p !== 'X' && x.question.includes(p))
      return {
        reply: platform
          ? x.ui === 'en'
            ? 'Platform updated. Check the language before writing.'
            : '平台已切换到' + platform + '，可以在上方核对成稿语言。'
          : reply,
        facts: x.facts,
        platform,
      }
    }
    const raw = await generate({ ...x, ...brand }, 'guide')
    const data = JSON.parse(raw.replace(/^\s*\x60{3}(?:json)?|\x60{3}\s*$/gi, ''))
    return z
      .object({
        reply: z.string().min(1).max(150),
        facts: fields.facts.optional(),
        platform: fields.platform.optional(),
        language: fields.language.optional(),
      })
      .parse(data)
  })
  async function submit(req: FastifyRequest, parent?: string) {
    const { id } = await active(db, req)
    const { requestId } = z.object({ requestId: uuid }).parse(req.body)
    return db.tx(async (q) => {
      await q('SELECT id FROM members WHERE id=$1 FOR UPDATE', [id])
      const [previous] = await q('SELECT id,status FROM jobs WHERE owner=$1 AND request_id=$2', [
        id,
        requestId,
      ])
      if (previous)
        return ['done', 'failed'].includes(previous.status) ? detail(q, id, previous.id) : previous
      let payload: Row, brand: string
      if (parent) {
        const { instruction } = z
          .object({ instruction: z.string().trim().max(400).default('') })
          .parse(req.body)
        const [base] = await q(
          `SELECT j.brand,j.payload,b.name,b.industry,b.kind,b.audience FROM jobs j
           JOIN brands b ON b.owner=j.owner AND b.id=j.brand
           WHERE j.id=$1 AND j.owner=$2 AND j.parent IS NULL AND j.status='done'`,
          [parent, id],
        )
        assert(base, '未找到原稿', 404)
        assert(
          !(await q("SELECT id FROM jobs WHERE parent=$1 AND status<>'failed'", [parent])).length,
          '免费重写已使用或正在进行',
          409,
        )
        brand = base.brand
        payload = {
          name: base.name,
          industry: base.industry,
          kind: base.kind,
          audience: base.audience,
          brand,
          platform: base.payload.platform,
          language: base.payload.language,
          facts: base.payload.facts,
          rules: 1,
          instruction: instruction || '保留所有事实，换一个切入点，表达更自然。',
        }
      } else {
        const x = z.object({ ...fields, facts: fields.facts.min(2) }).parse(req.body)
        const [profile] = await q('SELECT name,industry,kind,audience FROM brands WHERE owner=$1 AND id=$2', [
          id,
          x.brand,
        ])
        assert(profile, '未找到品牌', 404)
        const reserved = await q('UPDATE members SET held=held+1 WHERE id=$1 AND held<balance RETURNING id', [
          id,
        ])
        assert(reserved.length, '可用次数不足，请查看进行中的任务或充值', 409)
        brand = x.brand
        payload = { ...profile, ...x, rules: 1 }
      }
      const [job] = await q(
        "INSERT INTO jobs(id,owner,brand,request_id,parent,payload,status) VALUES($1,$2,$3,$4,$5,$6,'queued') RETURNING id,status",
        [randomUUID(), id, brand, requestId, parent || null, JSON.stringify(payload)],
      )
      return job
    })
  }
  app.post('/api/generations', (req) => submit(req))
  app.post('/api/generations/:id/rewrite', (req) => submit(req, uuid.parse((req.params as Row).id)))
  app.get('/api/generations/:id', async (req) => {
    return detail(db.query, (await member(db, req)).id, (req.params as Row).id)
  })
  app.get('/api/generations', async (req) => {
    const m = await member(db, req)
    const { brand, offset } = z
      .object({ brand: uuid, offset: z.coerce.number().int().min(0).max(1e7).default(0) })
      .parse(req.query)
    return db.query(
      `SELECT id,status,parent,created,payload->>'platform' AS platform,payload->>'language' AS language,
         left(coalesce(nullif(result,''),payload->>'facts',''),60) AS preview
       FROM jobs WHERE owner=$1 AND brand=$2 ORDER BY created DESC,id LIMIT 20 OFFSET $3`,
      [m.id, brand, offset],
    )
  })
}
async function finish(db: Database, id: string, result: string | null, error: string | null) {
  return db.tx(async (q) => {
    const [job] = await q(
      "UPDATE jobs SET status=$2,result=$3,error=$4 WHERE id=$1 AND status='running' RETURNING owner,parent",
      [id, result ? 'done' : 'failed', result, error],
    )
    if (!job || job.parent) return
    await q('UPDATE members SET held=held-1,balance=balance-$2 WHERE id=$1', [job.owner, result ? 1 : 0])
    if (result)
      await q("INSERT INTO ledger(ref,owner,delta,reason) VALUES($1,$2,-1,'article')", [
        'article:' + id,
        job.owner,
      ])
  })
}
export async function processJob(db: Database, write: (p: Row) => Promise<string> = generate) {
  const overdue = await db.query(
    "SELECT id FROM jobs WHERE status='running' AND started<now()-interval '3 minutes' LIMIT 10",
  )
  for (const { id } of overdue) await finish(db, id, null, '任务超时，未扣次数')
  const [job] = await db.query(
    "UPDATE jobs SET status='running',started=now() WHERE id=(SELECT id FROM jobs WHERE status='queued' ORDER BY created LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id",
  )
  if (!job) return false
  try {
    async function draft(retryLanguage = false) {
      // Build every outgoing request from an allow-list. Legacy snapshots may
      // still contain deleted references and must never be spread into it.
      const [data] = await db.query(
        `SELECT j.payload,b.samples,p.result AS original FROM jobs j
          JOIN brands b ON b.id=j.brand AND b.owner=j.owner
          LEFT JOIN jobs p ON p.id=j.parent AND p.owner=j.owner AND p.brand=j.brand
          WHERE j.id=$1 AND j.status='running'`,
        [job.id],
      )
      assert(data, '任务已结束')
      const { name, industry, kind, audience, platform, language, facts, instruction } = data.payload
      const request = {
        name,
        industry,
        kind,
        audience,
        platform,
        language,
        facts,
        samples: data.samples,
        voice: styleOf(data.samples),
        ...(data.original ? { original: data.original, instruction } : {}),
        ...(retryLanguage ? { retryLanguage: true } : {}),
      }
      return validateCopy(await write(request), request)
    }
    let text: string
    try {
      text = await draft()
    } catch (error) {
      if (!(error instanceof WrongLanguage)) throw error
      text = await draft(true)
    }
    await finish(db, job.id, text, null)
  } catch (e) {
    await finish(db, job.id, null, e instanceof Problem ? e.message : '生成失败，未扣次数，请重试。')
  }
  return true
}
