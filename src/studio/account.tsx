import React, { useEffect, useState, useRef } from 'react'
import { api, Copy, date, Login, useAction, useT, Warn, type Config, type Me } from './core.tsx'
import type { Order } from '../../shared/order.ts'
type Invite = { code: string; phone: string; used: string; created: string }
export function Admin() {
  const t = useT(),
    [codes, setCodes] = useState<Invite[]>([]),
    [count, setCount] = useState('1'),
    [page, setPage] = useState(0),
    [issued, setIssued] = useState<string[]>([])
  const { error, busy, run, setError } = useAction()
  useEffect(() => {
    let live = true
    api('admin/invites?offset=' + page * 100)
      .then((x) => {
        if (live) setCodes(x)
      })
      .catch((e) => setError(e.message))
    return () => {
      live = false
    }
  }, [page, issued])
  return (
    <div className="sheet rise">
      <h2>{t('一人一码', 'Single-use codes')}</h2>
      <form
        className="bar"
        onSubmit={(e) => {
          e.preventDefault()
          run(async () => {
            const x = await api('admin/invites', { count: Number(count) })
            setPage(0)
            setIssued(x.codes)
          })
        }}
      >
        <label>
          {t('生成数量', 'Number of codes')}
          <input
            type="number"
            min="1"
            max="100"
            required
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
        <button disabled={busy} className="btn btn-primary">
          {t('生成邀请码', 'Issue codes')}
        </button>
      </form>
      {issued.length > 0 && (
        <div className="bar">
          <p>
            {t('本批生成', 'Issued')} {issued.length}
          </p>
          <Copy text={issued.join('\n')} />
        </div>
      )}
      <Warn message={error} />
      {codes.map((c) => (
        <div className="record" key={c.code}>
          <span>
            {c.code}
            <small>
              {c.used ? c.phone + ' · ' + date(c.used) : t('未使用', 'Unused') + ' · ' + date(c.created)}
            </small>
          </span>
          {!c.used && <Copy text={c.code} />}
        </div>
      ))}
      <div className="bar">
        {page > 0 && (
          <button className="link" onClick={() => setPage(page - 1)}>
            {t('上一页', 'Previous')}
          </button>
        )}
        {codes.length === 100 && (
          <button className="link" onClick={() => setPage(page + 1)}>
            {t('下一页', 'Next')}
          </button>
        )}
      </div>
    </div>
  )
}
export function Account({ me, cfg, refresh }: { me: Me; cfg: Config; refresh: () => Promise<void> }) {
  const t = useT(),
    [orders, setOrders] = useState<Order[]>([]),
    [reset, setReset] = useState(false),
    [units, setUnits] = useState('10'),
    [id, select] = useState(''),
    [channel, setChannel] = useState(cfg.channels.wechat ? 'wechat' : 'alipay')
  const { run, busy, error, setError } = useAction(),
    intent = useRef({ key: '', id: '' })

  const revision = useRef(0)
  const [initialized, setInitialized] = useState(false)
  const load = async (selected = id) => {
    const request = ++revision.current
    const list = await api<Order[]>('orders?' + (selected ? 'selected=' + selected : 'summary=1'))
    if (request !== revision.current) return null
    setOrders(list)
    setInitialized(true)
    return list
  }
  useEffect(() => {
    if (!me.active) return
    let live = true
    load('').catch((e) => {
      if (live) setError(e.message)
    })
    return () => {
      live = false
      revision.current++
    }
  }, [me.active])
  const order = orders.find((o) => o.id === id)
  const existing = orders.find(
    (o) =>
      o.units === Number(units) &&
      o.channel === channel &&
      o.fresh &&
      ['creating', 'checking', 'retryable', 'pending'].includes(o.status),
  )
  const waiting = orders.some(
    (o) => ['creating', 'pending', 'checking'].includes(o.status) && (o.fresh || o.id === id),
  )
  useEffect(() => {
    if (!waiting || busy) return
    let live = true,
      timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        if (!document.hidden) {
          const list = await load()
          if (
            live &&
            list?.some((o) => o.status === 'paid' && orders.some((x) => x.id === o.id && x.status !== 'paid'))
          ) {
            await refresh()
          }
        }
      } catch (e) {
        setError((e as Error).message)
      }
      if (live) timer = setTimeout(poll, 4000)
    }
    timer = setTimeout(poll, 4000)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [waiting, orders, busy, id])
  function place(previous?: Order) {
    run(async () => {
      const key = Number(units) + ':' + channel
      if (!previous && intent.current.key !== key) intent.current = { key, id: crypto.randomUUID() }
      const response = previous
        ? await api<Order>('orders/' + previous.id + '/resume', {})
        : await api<Order>('orders', {
            requestId: intent.current.id,
            units: Number(units),
            channel,
            mobile: matchMedia('(max-width: 760px)').matches,
          })
      revision.current++
      if (!previous || intent.current.key === response.units + ':' + response.channel) intent.current.key = ''
      setOrders((old) =>
        [response, ...old.filter((o) => o.id !== response.id)]
          .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
          .slice(0, 50),
      )
      select(response.id)
      if (response.status === 'paid') await refresh()
    })
  }
  function resumeText(o: Order) {
    switch (o.status) {
      case 'creating':
        return t('正在创建支付入口…', 'Preparing payment…')
      case 'retryable':
        return t('恢复支付入口', 'Retry payment')
      case 'checking':
      case 'review':
        return t('核实原订单', 'Check payment')
      default:
        return t('继续支付', 'Resume')
    }
  }
  const statusText: Record<Order['status'], string> = {
    creating: t('正在创建支付入口', 'Preparing payment'),
    checking: t('正在核实支付结果', 'Confirming payment'),
    retryable: t('支付入口暂不可用，可用原订单重试', 'Payment link unavailable. Retry this order.'),
    closed: t('订单已关闭', 'Closed'),
    pending: t('等待支付确认', 'Pending'),
    paid: t('已到账', 'Paid'),
    review: t('暂未确认，请保留订单号并联系空集', 'Unconfirmed. Contact us with the order number.'),
  }
  const title = (ch: string) => (ch === 'wechat' ? t('微信支付', 'WeChat Pay') : t('支付宝', 'Alipay'))
  return (
    <>
      {me.active && (
        <div className="sheet rise">
          <div className="bar">
            <h2>{t('充值', 'Buy credits')}</h2>
            <small>{t('每篇 1 元，含一次免费重写', '¥1 per post including one rewrite')}</small>
          </div>
          <form
            className="flow"
            onSubmit={(e) => {
              e.preventDefault()
              place(existing)
            }}
          >
            <div className="fields two">
              <label>
                {t('购买次数', 'Credits')}
                <input
                  name="units"
                  type="number"
                  value={units}
                  min={1}
                  max={1000}
                  required
                  onChange={(e) => setUnits(e.target.value)}
                />
              </label>
              <label>
                {t('支付方式', 'Payment method')}
                <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                  {['wechat', 'alipay'].map((x) => (
                    <option key={x} value={x} disabled={!cfg.channels[x]}>
                      {title(x)}
                      {!cfg.channels[x] ? t('（未开通）', ' (unavailable)') : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              className="btn btn-primary"
              disabled={
                busy ||
                !initialized ||
                !cfg.channels[channel] ||
                existing?.status === 'creating' ||
                (existing?.id === id && !!order?.checkout)
              }
            >
              {existing
                ? resumeText(existing)
                : cfg.demo
                  ? t('创建模拟订单', 'Simulate order')
                  : t('创建订单', 'Place order')}{' '}
              · ¥{units || 0}
            </button>
          </form>
          <Warn message={error} />
          {order && (
            <div className="guide flow" role="status">
              <b>
                {title(order.channel)} · ¥{order.units} · {statusText[order.status]}
              </b>
              {['retryable', 'checking', 'review'].includes(order.status) && (
                <div className="actions">
                  <button disabled={busy} className="link" onClick={() => place(order)}>
                    {resumeText(order)}
                  </button>
                  {order.status === 'review' && (
                    <a className="link" href="/contact/">
                      {t('联系空集', 'Contact us')}
                    </a>
                  )}
                </div>
              )}
              {order.checkout?.qr && (
                <>
                  <img
                    width="220"
                    height="220"
                    src={order.checkout.qr}
                    alt={t('微信支付二维码', 'Payment QR code')}
                  />
                  <p>{t('请使用微信扫码支付。', 'Scan with WeChat to pay.')}</p>
                </>
              )}
              {order.checkout?.url && (
                <a href={order.checkout.url} rel="noreferrer" className="more">
                  {t('前往支付', 'Continue to payment')}
                </a>
              )}
              {cfg.demo && order.checkout?.demo && (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api('demo/pay/' + id, {})
                      await load()
                      await refresh()
                    })
                  }
                >
                  {t('模拟到账（不扣款）', 'Simulate payment (no charge)')}
                </button>
              )}
              <button className="link" onClick={() => select('')}>
                {t('关闭', 'Close')}
              </button>
            </div>
          )}
        </div>
      )}
      <div className="sheet">
        <div className="bar">
          <h2>{t('账户安全', 'Account')}</h2>
          <button className="link" onClick={() => setReset(!reset)}>
            {t('设置或重置密码', 'Set a password')}
          </button>
        </div>
        {reset && <Login cfg={cfg} refresh={refresh} reset cancel={() => setReset(false)} />}
      </div>
      {me.active && (
        <div className="sheet">
          <div className="bar">
            <h2>{t('充值订单', 'Orders')}</h2>
            <button
              className="link"
              onClick={() =>
                run(async () => {
                  await load()
                  await refresh()
                })
              }
            >
              {t('刷新', 'Refresh')}
            </button>
          </div>
          {!orders.length && <p>{t('暂无订单', 'No orders yet')}</p>}
          {orders.map((o) => (
            <div className="record" key={o.id}>
              <span>
                {title(o.channel)} · ¥{o.units}
                <small>
                  {date(o.created)} · {o.id}
                  {!['paid', 'closed', 'pending', 'creating'].includes(o.status) && (
                    <>
                      <br />
                      {statusText[o.status]}
                    </>
                  )}
                </small>
              </span>
              {o.status === 'paid' || o.status === 'closed' || o.status === 'creating' ? (
                <small>{statusText[o.status]}</small>
              ) : (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => {
                    place(o)
                    document.querySelector('.writing')?.scrollIntoView()
                  }}
                >
                  {resumeText(o)}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="sheet">
        <h2>{t('次数明细', 'Credit history')}</h2>
        {me.ledger.map((x, i) => (
          <div className="record" key={i}>
            <span>
              {x.reason === 'payment'
                ? t('充值', 'Purchase')
                : x.reason === 'gift'
                  ? t('注册赠送', 'Welcome credits')
                  : t('推文生成', 'Post')}
              <small>{date(x.created)}</small>
            </span>
            <b>
              {x.delta > 0 ? '+' : ''}
              {x.delta}
            </b>
          </div>
        ))}
      </div>
    </>
  )
}
