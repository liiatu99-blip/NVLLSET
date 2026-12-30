import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import files from '@fastify/static'
import formbody from '@fastify/formbody'
import rateLimit from '@fastify/rate-limit'
import { resolve } from 'node:path'
import { ZodError } from 'zod'
import { Problem, assert, type Database } from './db.ts'
import { auth } from './auth.ts'
import { jobs } from './jobs.ts'
import { payments, channels } from './payments.ts'

export async function build(db: Database, demo: boolean, origin: string) {
  const app = Fastify({
    bodyLimit: 96000,
    trustProxy: !demo && process.env.TRUST_PROXY === '1' ? ['127.0.0.1', '::1'] : false,
  })
  await app.register(cookie)
  await app.register(formbody)
  await app.register(rateLimit, { global: false })
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
    })
    if (demo) assert(req.headers.host === new URL(origin).host, '仅供本机演示', 403)
    if (req.url.startsWith('/api/') || req.routeOptions.url?.startsWith('/api/')) {
      reply.header('cache-control', 'no-store')
      if (req.method !== 'GET' && !['/api/pay/wechat', '/api/pay/alipay'].includes(req.url.split('?')[0])) {
        assert(
          req.headers.origin === origin && req.headers['content-type']?.startsWith('application/json'),
          '请从本站重新提交',
          403,
        )
      }
    }
  })
  app.setErrorHandler((e: any, req, reply) => {
    if (e instanceof Problem) return reply.code(e.statusCode).send({ error: e.message })
    if (e instanceof ZodError)
      return reply.code(400).send({ error: '请检查填写内容和长度', field: e.issues[0].path[0] })
    if (e.statusCode === 429) return reply.code(429).send({ error: '操作过于频繁，请稍后再试' })
    if (e.statusCode >= 400 && e.statusCode < 500) return reply.code(e.statusCode).send({ error: '请求无效' })
    console.error('request failed', req.id, req.routeOptions.url, e.code || e.name)
    return reply.code(500).send({ error: '服务暂时不可用，请稍后再试' })
  })
  app.get('/api/ready', async (_, reply) => {
    const ready = await db.ready()
    return reply.code(ready ? 200 : 503).send({ ready })
  })
  app.get('/api/config', async () => ({
    demo,
    channels: demo ? { wechat: true, alipay: true } : channels(),
    writing: demo || !!(process.env.AI_KEY && process.env.AI_URL),
    sms:
      demo ||
      !!(
        process.env.SMS_ACCESS_ID &&
        process.env.SMS_ACCESS_SECRET &&
        process.env.SMS_SIGN &&
        process.env.SMS_TEMPLATE
      ),
  }))
  auth(app, db, demo)
  jobs(app, db, demo)
  payments(app, db, demo)
  await app.register(files, { root: resolve('dist'), redirect: true, dotfiles: 'deny' })
  return app
}
