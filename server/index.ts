import { database, assert, pruneExpired } from './db.ts'
import { build } from './app.ts'
import { processJob } from './jobs.ts'
import { reconcile } from './payments.ts'
import { generate } from './writing.ts'
import { example } from './demo.ts'
import { setTimeout as wait } from 'node:timers/promises'
const env = process.env,
  demo = env.NV_DEMO === '1',
  port = Number(env.PORT || 4328)
const origin = demo ? 'http://127.0.0.1:' + port : env.PUBLIC_ORIGIN!
if (demo) {
  assert(env.NODE_ENV !== 'production', '不允许生产环境开启演示')
  env.ADMIN_PHONE = '13800000000'
} else {
  assert(
    env.DATABASE_URL &&
      origin?.startsWith('https://') &&
      new URL(origin).origin === origin &&
      env.OTP_SECRET &&
      env.OTP_SECRET.length >= 32,
    '请配置 DATABASE_URL、PUBLIC_ORIGIN 和 OTP_SECRET',
  )
  if (env.AI_URL) assert(new URL(env.AI_URL).protocol === 'https:', '接口必须使用 HTTPS')
}
const db = await database(demo ? undefined : env.DATABASE_URL)
const app = await build(db, demo, origin)
if (demo)
  await db.tx(async (q) => {
    await q("INSERT INTO members(id,phone,active) VALUES('demo-admin','13800000000',true)")
    await q("INSERT INTO ledger(ref,owner,delta,reason) VALUES('gift:demo-admin','demo-admin',5,'gift')")
    await q("INSERT INTO invites(code,issuer) VALUES('NVLLSET-DEMO','demo-admin')")
  })
let stopping = false
async function worker(payment = false) {
  while (!stopping) {
    try {
      if (payment) await reconcile(db)
      else if (await processJob(db, demo ? example : generate)) continue
    } catch (e: any) {
      console.error(payment ? 'reconcile' : 'worker', e.code || e.name)
    }
    await wait(payment ? 3000 : 650)
  }
}
await app.listen({ host: '127.0.0.1', port })
console.log(origin, demo ? '本地模拟，重启清空，不发送短信或扣款' : '服务已启动')
const workers = [worker(), worker(), ...(demo ? [] : [worker(true)])]
let cleanup: Promise<void> | undefined
const maintenance = setInterval(() => {
  if (cleanup || stopping) return
  cleanup = pruneExpired(db)
    .catch((e) => console.error('session maintenance', e.code || e.name))
    .finally(() => {
      cleanup = undefined
    })
}, 60000).unref()
async function close() {
  if (stopping) return
  stopping = true
  clearInterval(maintenance)
  await app.close()
  await Promise.all([...workers, cleanup])
  await db.close()
}
process.on('SIGINT', close)
process.on('SIGTERM', close)
