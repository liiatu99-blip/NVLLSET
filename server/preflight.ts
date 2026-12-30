import { readFileSync, existsSync } from 'node:fs'
import { createPrivateKey, createPublicKey } from 'node:crypto'
const e = process.env
const groups = {
  网站与数据库: ['PUBLIC_ORIGIN', 'DATABASE_URL', 'OTP_SECRET', 'ADMIN_PHONE'],
  短信: ['SMS_ACCESS_ID', 'SMS_ACCESS_SECRET', 'SMS_SIGN', 'SMS_TEMPLATE'],
  写作: ['AI_URL', 'AI_KEY'],
  微信支付: [
    'WX_APP_ID',
    'WX_MCH_ID',
    'WX_SERIAL',
    'WX_PRIVATE_KEY',
    'WX_API_V3_KEY',
    'WX_PUBLIC_ID',
    'WX_PUBLIC_KEY',
  ],
  支付宝: ['ALI_APP_ID', 'ALI_SELLER_ID', 'ALI_PRIVATE_KEY', 'ALI_PUBLIC_KEY'],
}
function ok(key: string) {
  const value = e[key]
  if (!value || value.includes('your-domain.example')) return false
  try {
    if (key === 'PUBLIC_ORIGIN') return value.startsWith('https://') && new URL(value).origin === value
    if (key === 'DATABASE_URL') return ['postgresql:', 'postgres:'].includes(new URL(value).protocol)
    if (key === 'OTP_SECRET') return value.length >= 32
    if (key === 'ADMIN_PHONE') return /^1[3-9]\d{9}$/.test(value)
    if (key === 'AI_URL') return new URL(value).protocol === 'https:'
    if (key === 'WX_API_V3_KEY') return Buffer.byteLength(value) === 32
    if (key.endsWith('_PRIVATE_KEY')) return createPrivateKey(readFileSync(value)).asymmetricKeyType === 'rsa'
    if (key.endsWith('_PUBLIC_KEY')) return createPublicKey(readFileSync(value)).asymmetricKeyType === 'rsa'
    return true
  } catch {
    return false
  }
}
for (const [group, keys] of Object.entries(groups)) {
  const missing = keys.filter((key) => !ok(key))
  console.log(group, missing.length ? '缺少或格式有误 ' + missing.join(', ') : '格式通过')
  if (missing.length) process.exitCode = 1
}
if (e.NV_DEMO === '1' || !existsSync('dist/studio/index.html')) {
  console.log('请关闭演示模式并确认已构建网站')
  process.exitCode = 1
}
