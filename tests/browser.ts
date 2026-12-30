import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { languages, platforms } from '../shared/editor.ts'
import { zipSync, strToU8 } from 'fflate'
const out = process.env.QA_OUT || '/tmp/nvllset-browser'
await mkdir(out, { recursive: true })
const port = Number(process.env.QA_PORT || 49378)
const origin = 'http://127.0.0.1:' + port
const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: { ...process.env, PORT: String(port), NV_DEMO: '1', NODE_ENV: 'test' },
  stdio: 'inherit',
})
const errors: string[] = []
const isWebKit = process.env.WEBKIT === '1'
const browser = isWebKit ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
try {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw Error('Server failed')
    if (
      await fetch(origin + '/api/config')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
    await delay(250)
  }
  const context = await browser.newContext({
    ...(process.env.QA_VIDEO ? { recordVideo: { dir: out, size: { width: 1440, height: 900 } } } : {}),
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
    ...(isWebKit
      ? { hasTouch: true, isMobile: true }
      : { permissions: ['clipboard-read', 'clipboard-write'] }),
  })
  const p = await context.newPage()
  p.setDefaultTimeout(6500)
  p.on('pageerror', (x) => errors.push(x.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  const go = async (path: string) => {
    const r = await p.goto(origin + path, { waitUntil: 'domcontentloaded' })
    assert(r && [200, 304].includes(r.status()), path + ' failed to load')
    assert.equal(new URL(p.url()).pathname, path)
    await p.locator('main').waitFor()
    assert(await p.locator('main').innerText())
    assert.equal(await p.locator('vite-error-overlay,astro-error-overlay').count(), 0)
  }
  const button = (name: string) => p.getByRole('button', { name, exact: true })
  const click = async (name: string) => button(name).first().click()
  const input = (n: string) => p.locator('[name="' + n + '"]')
  const shot = async (n: string) => {
    await p.waitForTimeout(690)
    await p.screenshot({ path: out + '/' + n + '.png' })
  }
  const width = async (w: number) => {
    await p.setViewportSize({ width: w, height: w >= 1000 ? 900 : 844 })
    await p.waitForTimeout(80)
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert(overflow <= 1, p.url() + ' @' + w + ' overflow ' + overflow)
  }
  const login = async (phone: string) => {
    await input('phone').fill(phone)
    await click('获取验证码')
    await p.waitForFunction(() => !!document.querySelector<HTMLInputElement>('[name=code]')?.value)
    await click('登录')
    await p.locator('.toolbar').waitFor()
  }
  try {
    await go('/')
    await shot('home')
    await p.locator('[data-view=film]').click()
    await p.waitForFunction(() => {
      const v = document.querySelector<HTMLVideoElement>('#viewer video')
      return v && v.currentTime > 0 && v.duration === 44
    })
    await p.keyboard.press('Escape')
    const preview = p.locator('[data-case-image]').first()
    await preview.scrollIntoViewIfNeeded()
    await preview.click()
    await p.locator('#case-preview[open]').waitFor()
    await p.locator('.preview-zoom').click()
    await p.locator('#case-preview.zoomed').waitFor()
    await p.keyboard.press('Escape')
    await p.locator('#services').scrollIntoViewIfNeeded()
    await shot('services')
    await width(390)
    await go('/')
    await shot('home-mobile')
    await p.locator('#burger').click()
    await p.locator('#navLinks a[href^="/studio/"]').click()
    await input('phone').waitFor()
    await shot('login-mobile')
    await login('13800000001')
    await shot('activate')
    await click('激活账户')
    await input('name').fill('山间咖啡')
    await input('industry').fill('咖啡馆')
    await p.locator('input[type=file]').setInputFiles({
      name: 'sample.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: Buffer.from(
        zipSync({
          'word/document.xml': strToU8(
            '<w:document xmlns:w="urn:w"><w:p><w:t>明天店里见。</w:t></w:p></w:document>',
          ),
        }),
      ),
    })
    await p.getByText('6 / 6000').waitFor()
    await click('保存档案')
    await input('facts').waitFor()
    await width(360)
    for (const f of ['platform', 'language']) {
      const box = await input(f).boundingBox()
      assert(box && box.height >= 44, 'undersized mobile select ' + f)
    }
    await p.getByPlaceholder('还需要补充什么细节？').fill('怎么写？')
    await click('提问')
    await p.getByText(/请补充本次/).waitFor()
    await p.getByPlaceholder('还需要补充什么细节？').fill('我想换到微博')
    await click('提问')
    await button('撤销填入').waitFor()
    assert.equal(await input('platform').inputValue(), '微博')
    await input('language').selectOption('日本語')
    await click('撤销填入')
    assert.equal(await input('platform').inputValue(), '小红书')
    assert.equal(await input('language').inputValue(), '日本語')
    for (const [i, x] of platforms.entries()) {
      await input('platform').selectOption(x)
      for (const l of languages) {
        await input('language').selectOption(l)
        assert.equal(await input('language').inputValue(), l)
        assert.equal(await input('platform').inputValue(), x)
      }
    }
    await input('platform').selectOption('小红书')
    await input('language').selectOption('简体中文')
    await input('facts').fill('周五上新桂花拿铁，28 元一杯，用当季鲜桂花。')
    await p.locator('form.sheet').evaluate((x) => x.scrollIntoView({ behavior: 'instant', block: 'start' }))
    await shot('editor-mobile')
    await width(1440)
    await p.locator('form.sheet').evaluate((x) => x.scrollIntoView({ behavior: 'instant', block: 'start' }))
    await shot('editor')
    await click('生成推文 · 1 次')
    await p.locator('.prose').waitFor()
    await p.getByText('可用 4 次').waitFor()
    if (!isWebKit) await click('复制')
    if (!isWebKit) assert((await p.evaluate(() => navigator.clipboard.readText())).includes('桂花'))
    await click('免费重写')
    await click('原稿')
    await click('重写稿')
    await p.locator('.prose').scrollIntoViewIfNeeded()
    await shot('rewrite')
    await click('将这篇加入品牌文风参考')
    await button('已加入文风参考').waitFor()
    await p.reload()
    await p.locator('button.record').first().click()
    await p.locator('.prose').waitFor()
    await p.locator('.toolbar').scrollIntoViewIfNeeded()
    await click('＋ 新建品牌')
    await input('name').fill('隔壁面包店')
    await input('industry').fill('烘焙')
    await click('保存档案')
    await p.getByText('这个品牌还没有创作记录。').waitFor()
    assert.equal(await input('facts').inputValue(), '')
    await p.getByLabel('当前品牌').selectOption({ label: '山间咖啡' })
    await p.locator('button.record').first().waitFor()
    await go('/account/')
    await input('units').waitFor()
    for (const [i, ch] of ['wechat', 'alipay'].entries()) {
      await p.locator('form.flow select').selectOption(ch)
      await click('创建模拟订单 · ¥10')
      await click('模拟到账（不扣款）')
      await p.getByText('可用 ' + (14 + i * 10) + ' 次').waitFor()
    }
    await width(390)
    await shot('account-mobile')
    await click('退出')
    await login('13800000000')
    await go('/admin/')
    await click('生成邀请码')
    await p.getByText(/本批生成/).waitFor()
    await shot('admin')
    console.log(
      '互动通过：品牌片、案例、登录激活、DOCX、80 组合、提问、成稿、重写、品牌切换、双渠道模拟支付、管理',
    )

    await p.emulateMedia({ reducedMotion: 'reduce' })
    for (const route of [
      '/',
      '/geo/',
      '/contact/',
      '/studio/',
      '/account/',
      '/admin/',
      ...['sds', 'cassell', 'terence', 'xingyu', 'unicas', 'alogon'].map((n) => '/work/' + n + '/'),
    ]) {
      await go(route)
      if (route === '/')
        assert.equal(await p.locator('.hm-light').evaluate((x) => getComputedStyle(x).animationName), 'none')
      if (await p.locator('#writing').count()) await p.locator('.toolbar').waitFor()
      for (const lang of ['zh', 'en']) {
        if ((await p.locator('html').getAttribute('data-lang')) !== lang)
          await p.locator('#langToggle').click()
        for (const w of [360, 390, 768, 900, 1440]) await width(w)
      }
    }
    console.log('12 页 × 2 种语言 × 5 种宽度检查结束')
    assert.deepEqual(errors, [])
  } catch (e) {
    console.error(
      errors,
      await p
        .locator('main')
        .innerText()
        .then((s) => s.slice(0, 600)),
    )
    await shot('failure')
    throw e
  }
} finally {
  await browser.close()
  child.kill('SIGTERM')
}
