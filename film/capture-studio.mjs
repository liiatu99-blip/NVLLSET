// Record only the editor. This runs against an isolated, in-memory local demo.
import { chromium } from 'playwright'
import { spawnSync, spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const origin = 'http://127.0.0.1:49379'
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: { ...process.env, PORT: '49379', NV_DEMO: '1', NODE_ENV: 'test' },
})
const browser = await chromium.launch({ channel: 'chrome' })
const dir = await mkdtemp(join(tmpdir(), 'nv-film-'))
try {
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw Error('Port busy')
    if (
      await fetch(origin + '/api/config')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
    await wait(250)
  }
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1064, height: 780 } })
  await page.goto(origin + '/studio/')
  await page.locator('[name=phone]').fill('13800000000')
  await page.getByText('获取验证码', { exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[name=code]').value)
  await page.getByText('登录', { exact: true }).click()
  await page.locator('[name=kind]').selectOption('品牌')
  await page.locator('[name=name]').fill('山间咖啡')
  await page.locator('[name=industry]').fill('咖啡馆')
  await page.getByText('保存档案').click()
  const form = page.locator('form.sheet')
  await page.locator('[name=facts]').waitFor()
  await wait(550)
  await page.evaluate(() =>
    document.querySelector('form.sheet').scrollIntoView({ block: 'start', behavior: 'instant' }),
  )
  const bounds = await form.boundingBox()
  const clip = { x: 0, y: Math.round(bounds.y - 10), width: 1064, height: 665 }
  const field = page.locator('[name=facts]')
  const text = '周五上新桂花拿铁。用的是当季鲜桂花，28 元一杯。\n想告诉附近的朋友，下班路过可以来尝尝。'
  for (let i = 0; i < 72; i++) {
    if (i === 7) await field.focus()
    if (i >= 8 && i < 8 + text.length) await field.fill(text.slice(0, i - 7))
    if (i === 57)
      await form
        .locator('button[type=button]')
        .first()
        .evaluate(() => document.activeElement.blur())
    if (i === 60) await form.locator('.btn-primary').hover()
    await page.screenshot({ path: join(dir, i + '.png'), clip, caret: 'hide' })
  }
  const ff = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-v',
      'error',
      '-framerate',
      '10',
      '-i',
      join(dir, '%d.png'),
      '-vf',
      'pad=1064:666:0:0:color=0xf5f5f7,fps=30',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      '-crf',
      '13',
      'film/studio.mp4',
    ],
    { stdio: 'inherit' },
  )
  if (ff.status !== 0) throw Error('Film capture failed')
} finally {
  await browser.close()
  server.kill('SIGTERM')
  await rm(dir, { recursive: true })
}
