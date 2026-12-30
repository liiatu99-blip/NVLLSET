import React, { useEffect, useState, useCallback, useRef, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { Activate, api, ApiError, Lang, Login, useT, Warn, type Config, type Me } from './core.tsx'
import { BrandForm, Editor } from './editor.tsx'
const Account = lazy(() => import('./account.tsx').then((m) => ({ default: m.Account })))
const Admin = lazy(() => import('./account.tsx').then((m) => ({ default: m.Admin })))
const page = document.body.dataset.page
const fullView = 'me?view=' + (page || 'studio')
function App() {
  const t = useT(),
    [me, setMe] = useState<Me | null>(null),
    [cfg, setCfg] = useState<Config>(),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [selected, select] = useState(''),
    [form, setForm] = useState('')
  const session = useRef(0),
    sequence = useRef(0)
  const applied = useRef({ profile: 0, balance: 0 })
  const refresh = useCallback(async (kind?: 'balance') => {
    const epoch = session.current,
      request = ++sequence.current
    if (kind === 'balance') {
      const read = () => api<Pick<Me, 'id' | 'balance' | 'held'>>('me?view=balance')
      const next = await read().catch(async (e) => {
        if (!(e instanceof ApiError) || (e.status !== 0 && e.status < 500)) throw e
        // Only retry the read, never the operation that triggered it.
        await new Promise((resolve) => setTimeout(resolve, 800))
        if (epoch !== session.current || request < applied.current.balance) return null
        return read()
      })
      if (!next) return
      if (epoch !== session.current || request < applied.current.balance) return
      applied.current.balance = request
      setMe((current) => (current?.id === next.id ? { ...current, ...next } : current))
      return
    }
    const user = await api<Me>(fullView)
    if (epoch !== session.current || request < applied.current.profile) return
    const keepBalance = request < applied.current.balance
    applied.current.profile = request
    if (!keepBalance) applied.current.balance = request
    setMe((current) =>
      keepBalance && current?.id === user.id
        ? { ...user, balance: current.balance, held: current.held }
        : user,
    )
    setError('')
  }, [])
  useEffect(() => {
    function expire() {
      session.current++
      setMe(null)
      setForm('')
      select('')
      setError(t('登录已过期，请重新登录。', 'Your session expired. Please sign in.'))
      setLoading(false)
    }
    async function init() {
      const epoch = ++session.current
      try {
        const [config, user] = await Promise.all([
          api('config'),
          api('session')
            .then((x) => (x.signedIn ? api(fullView, undefined, false) : null))
            .catch((e) => {
              if (e instanceof ApiError && e.status === 401) return null
              throw e
            }),
        ])
        if (epoch !== session.current) return
        setMe(user)
        setCfg(config)
      } catch {
        if (epoch === session.current)
          setError(t('无法连接创作服务，请稍后刷新。', 'Writing service unavailable. Please refresh.'))
      } finally {
        if (epoch === session.current) setLoading(false)
      }
    }
    init()
    window.addEventListener('expired', expire)
    const reload = (e: PageTransitionEvent) => {
      if (e.persisted) {
        setLoading(true)
        init()
      }
    }
    window.addEventListener('pageshow', reload)
    return () => {
      session.current++
      window.removeEventListener('expired', expire)
      window.removeEventListener('pageshow', reload)
    }
  }, [])
  if (loading) return <p role="status">{t('正在连接…', 'Connecting…')}</p>
  if (!cfg)
    return (
      <div className="sheet">
        <Warn message={error} />
        <button className="link" onClick={() => location.reload()}>
          {t('刷新', 'Retry')}
        </button>
      </div>
    )
  const brand = me?.brands.find((b) => b.id === selected) || me?.brands[0]
  return (
    <>
      <Warn message={error} />
      {cfg.demo && (
        <p className="demo">
          {t(
            '本地演示 · 验证码、文案和付款均为模拟，重启后清空。',
            'Local preview · SMS, writing and payments are simulated. Data resets on restart.',
          )}
        </p>
      )}
      {!me ? (
        <Login cfg={cfg} refresh={refresh} />
      ) : (
        <div key={me.id} className="flow">
          <div className="toolbar">
            <div>
              <b>{me.phone}</b>{' '}
              <span>
                {t('可用', 'Available')} {me.balance - me.held} {t('次', 'credits')}
                {me.held > 0 ? ' · ' + me.held + t(' 次生成中', ' in progress') : ''}
              </span>
            </div>
            <div className="actions">
              {page !== 'studio' && <a href="/studio/">{t('写推文', 'Write')}</a>}
              {page !== 'account' && <a href="/account/">{t('账户与充值', 'Account')}</a>}
              {me.admin && page !== 'admin' && <a href="/admin/">{t('管理', 'Admin')}</a>}
              <button
                onClick={async () => {
                  try {
                    await api('logout', {})
                    session.current++
                    location.reload()
                  } catch (e) {
                    setError((e as Error).message)
                  }
                }}
              >
                {t('退出', 'Sign out')}
              </button>
            </div>
          </div>
          <Suspense fallback={<p>{t('正在载入…', 'Loading…')}</p>}>
            {page === 'admin' ? (
              me.admin ? (
                <Admin />
              ) : (
                <Warn message={t('此账户没有管理权限', 'Admin access required')} />
              )
            ) : (
              <>
                {!me.active && <Activate refresh={refresh} demo={cfg.demo} />}
                {page === 'account' ? (
                  <Account me={me} cfg={cfg} refresh={refresh} />
                ) : (
                  me.active && (
                    <>
                      {brand && (
                        <div className="bar profiles">
                          <select
                            aria-label={t('当前品牌', 'Current profile')}
                            value={brand.id}
                            onChange={(e) => {
                              select(e.target.value)
                              setForm('')
                            }}
                          >
                            {me.brands.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                          <div className="actions">
                            <button className="link" onClick={() => setForm('edit')}>
                              {t('编辑档案', 'Edit profile')}
                            </button>
                            <button className="link" onClick={() => setForm('new')}>
                              {t('＋ 新建品牌', '＋ Add profile')}
                            </button>
                          </div>
                        </div>
                      )}
                      {(!brand || form) && (
                        <BrandForm
                          key={form + (brand?.id || '')}
                          brand={form === 'edit' ? brand : undefined}
                          cancel={brand ? () => setForm('') : undefined}
                          saved={async (id) => {
                            await refresh()
                            select(id)
                            setForm('')
                          }}
                        />
                      )}
                      {brand && (
                        <div hidden={!!form} className="flow">
                          <Editor
                            key={brand.id}
                            brand={brand}
                            me={me}
                            enabled={cfg.writing}
                            refresh={refresh}
                          />
                        </div>
                      )}
                    </>
                  )
                )}
              </>
            )}
          </Suspense>
        </div>
      )}
    </>
  )
}
function Root() {
  const [lang, setLang] = useState(document.documentElement.dataset.lang)
  useEffect(() => {
    const observer = new MutationObserver(() => setLang(document.documentElement.dataset.lang))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-lang'] })
    return () => observer.disconnect()
  }, [])
  return (
    <Lang.Provider value={(zh, en) => (lang === 'en' ? en : zh)}>
      <App />
    </Lang.Provider>
  )
}
createRoot(document.getElementById('writing')!).render(<Root />)
