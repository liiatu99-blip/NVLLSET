import React, { useEffect, useState, useRef, createContext, useContext } from 'react'
export type Brand = {
  id: string
  name: string
  industry: string
  kind: string
  revision: number
}
export type Profile = Brand & {
  audience: string
  samples: string
  voice: string
}
export type Me = {
  id: string
  phone: string
  admin: boolean
  active: boolean
  balance: number
  held: number
  brands: Brand[]
  ledger: { delta: number; reason: string; created: string }[]
}
type JobBase = {
  id: string
  parent: string | null
  language: string
  platform: string
  created: string
}
type Receipt = { id: string; status: 'queued' | 'running' }
export type Job = JobBase & {
  name: string
  facts: string
  free: boolean
  referenced: boolean
} & ({ status: 'done'; result: string; error: null } | { status: 'failed'; result: null; error: string })
export type JobResponse = Receipt | Job
export type HistoryItem = JobBase & { status: JobResponse['status']; preview: string }
export type Config = { demo: boolean; channels: Record<string, boolean>; writing: boolean; sms: boolean }
export type Text = (zh: string, en: string) => string
export const Lang = createContext<Text>((z) => z)
export const useT = () => useContext(Lang)
export function useAction() {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const lock = useRef(false)
  async function run(job: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setError('')
    setBusy(true)
    try {
      await job()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { error, busy, run, setError }
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}
export async function api<T = any>(path: string, data?: unknown, notifyExpired = true): Promise<T> {
  let r
  try {
    r = await fetch('/api/' + path, {
      cache: 'no-store',
      signal: AbortSignal.timeout(28000),
      ...(data === undefined
        ? {}
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    })
  } catch {
    throw new ApiError(
      document.documentElement.dataset.lang === 'en'
        ? 'Connection lost. Check your history before submitting again.'
        : '连接中断，请先核对历史记录再重试。',
      0,
    )
  }
  const x = await r.json().catch(() => null)
  if (!r.ok || x === null) {
    if (notifyExpired && r.status === 401 && path !== 'login') window.dispatchEvent(new Event('expired'))
    throw new ApiError(x?.error || '服务暂时不可用', r.status)
  }
  return x
}
export const date = (s: string) =>
  new Date(s).toLocaleString(document.documentElement.lang, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export function Warn({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="issue">
      {message}
    </p>
  ) : null
}
export function Copy({ text }: { text: string }) {
  const t = useT(),
    [done, setDone] = useState(false),
    [fallback, setFallback] = useState(false)
  return (
    <>
      <button
        type="button"
        className="link"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            setDone(true)
            setTimeout(() => setDone(false), 1800)
          } catch {
            setFallback(true)
          }
        }}
      >
        {done ? t('已复制', 'Copied') : t('复制', 'Copy')}
      </button>
      {fallback && (
        <textarea aria-label="Copy" readOnly value={text} onFocus={(e) => e.target.select()} autoFocus />
      )}
    </>
  )
}
export function Login({
  cfg,
  refresh,
  reset = false,
  cancel,
}: {
  cfg: Config
  refresh: () => Promise<void>
  reset?: boolean
  cancel?: () => void
}) {
  const t = useT(),
    [mode, setMode] = useState(reset ? 'reset' : 'sms'),
    [phone, setPhone] = useState(''),
    [code, setCode] = useState(''),
    [pw, setPw] = useState(''),
    [remain, setRemain] = useState(0),
    [hint, setHint] = useState('')
  const { error, busy, run, setError } = useAction()
  useEffect(() => {
    if (remain) {
      const timeout = setTimeout(() => setRemain((n) => n - 1), 1000)
      return () => clearTimeout(timeout)
    }
  }, [remain])
  function change(value: string) {
    setMode(value)
    setPw('')
    setError('')
  }
  const send = () =>
    run(async () => {
      if (!/^1[3-9]\d{9}$/.test(phone))
        throw Error(t('请输入中国大陆手机号', 'Enter a valid mainland China number'))
      const result = await api('sms', { phone })
      setRemain(60)
      if (result.demoCode) setCode(result.demoCode)
      setHint(
        result.demoCode
          ? t('本地验证码已填入，未发送短信。', 'Local code inserted. No SMS sent.')
          : t('验证码已发送，5 分钟内有效。', 'Code sent. Valid for 5 minutes.'),
      )
    })
  return (
    <form
      className="sheet sign rise"
      onSubmit={(e) => {
        e.preventDefault()
        run(async () => {
          await api('login', {
            phone,
            ...(mode === 'password' ? { password: pw } : { code, newPassword: pw || undefined }),
          })
          await refresh()
          cancel?.()
        })
      }}
    >
      <h2>{mode === 'reset' ? t('设置或重置密码', 'Set a password') : t('登录空集', 'Sign in')}</h2>
      {!reset && (
        <div className="switches">
          {['sms', 'password'].map((m, i) => (
            <button type="button" key={m} aria-pressed={mode === m} onClick={() => change(m)}>
              {i ? t('密码登录', 'Password') : t('验证码登录', 'SMS code')}
            </button>
          ))}
        </div>
      )}
      <label>
        {t('手机号', 'Mobile number')}
        <span className="phone">
          <span>+86</span>
          <input
            name="phone"
            required
            autoComplete="tel-national"
            inputMode="numeric"
            pattern="1[3-9][0-9]{9}"
            maxLength={11}
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value)
              setCode('')
              setHint('')
            }}
            placeholder={t('中国大陆手机号', 'Mainland China number')}
          />
        </span>
      </label>
      {mode !== 'password' && (
        <>
          <label>
            {t('验证码', 'SMS code')}
            <span className="inline">
              <input
                name="code"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                pattern="[0-9]{6}"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={t('6 位数字', '6 digits')}
              />
              <button type="button" className="link" disabled={busy || remain > 0 || !cfg.sms} onClick={send}>
                {remain ? remain + 's' : t('获取验证码', 'Send code')}
              </button>
            </span>
          </label>
          {hint && <p role="status">{hint}</p>}
          {!cfg.sms && <Warn message={t('短信服务尚未接通', 'SMS is unavailable')} />}
        </>
      )}
      {mode !== 'sms' && (
        <label>
          {t('密码', 'Password')}
          <input
            required
            type="password"
            minLength={8}
            maxLength={128}
            autoComplete={mode === 'password' ? 'current-password' : 'new-password'}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder={t('至少 8 位', '8 characters minimum')}
          />
        </label>
      )}
      <Warn message={error} />
      <button disabled={busy} className="btn btn-primary">
        {mode === 'reset' ? t('保存密码并登录', 'Save and sign in') : t('登录', 'Sign in')}
      </button>
      {mode === 'password' && (
        <button className="link" type="button" onClick={() => change('reset')}>
          {t('忘记密码？', 'Forgot password?')}
        </button>
      )}
      {mode === 'sms' && (
        <p>
          {t(
            '首次验证自动注册，赠送 5 次创作。使用邀请码激活后即可写稿。',
            'First login creates your account with 5 credits. Activate with an invitation code to write.',
          )}
        </p>
      )}
      {cancel && (
        <button type="button" className="link" onClick={cancel}>
          {t('取消', 'Cancel')}
        </button>
      )}
    </form>
  )
}
export function Activate({ refresh, demo }: { refresh: () => Promise<void>; demo: boolean }) {
  const t = useT(),
    { busy, run, error } = useAction()
  return (
    <form
      className="sheet sign rise"
      onSubmit={(e) => {
        e.preventDefault()
        const code = new FormData(e.currentTarget).get('invite')
        run(async () => {
          await api('activations', { code })
          await refresh()
        })
      }}
    >
      <h2>{t('激活推文创作', 'Activate writing')}</h2>
      <p>
        {t(
          '注册赠送的 5 次创作已到账。输入管理员发放的一次性邀请码即可使用。',
          'Your 5 welcome credits are ready. Enter your one-time invitation code to unlock them.',
        )}
      </p>
      <label>
        {t('邀请码', 'Invitation code')}
        <input name="invite" maxLength={40} required defaultValue={demo ? 'NVLLSET-DEMO' : ''} />
      </label>
      <Warn message={error} />
      <button className="btn btn-primary" disabled={busy}>
        {t('激活账户', 'Activate account')}
      </button>
      <a className="more" href="/contact/">
        {t('联系空集获取邀请码', 'Request an invitation')}
      </a>
    </form>
  )
}
