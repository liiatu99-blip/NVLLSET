import React, { useEffect, useRef, useState } from 'react'
import { platforms, languages, identities, styleOf } from '../../shared/editor.ts'
import {
  api,
  ApiError,
  useAction,
  useT,
  Copy,
  Warn,
  date,
  type Brand,
  type Profile,
  type Job,
  type JobResponse,
  type HistoryItem,
  type Me,
} from './core.tsx'

async function readSample(file: File) {
  if (file.size > 2000000) throw Error('文件请控制在 2 MB 以内')
  if (/\.txt$/i.test(file.name)) return file.text()
  if (!/\.docx$/i.test(file.name)) throw Error('请选择 TXT 或 DOCX 文件')
  const { unzipSync, strFromU8 } = await import('fflate')
  const entry = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => f.name === 'word/document.xml' && f.originalSize < 4000000,
  })['word/document.xml']
  if (!entry) throw Error('未找到可读取的正文')
  const doc = new DOMParser().parseFromString(strFromU8(entry), 'application/xml')
  const text = Array.from(doc.getElementsByTagNameNS('*', 'p'))
    .map((p) =>
      Array.from(p.getElementsByTagNameNS('*', 't'))
        .map((t) => t.textContent)
        .join(''),
    )
    .join('\n')
  if (!text.trim()) throw Error('未找到正文，请直接粘贴')
  return text
}

type BrandFormProps = {
  brand?: Brand
  saved: (id: string) => Promise<void>
  cancel?: () => void
}
export function BrandForm(props: BrandFormProps) {
  const id = props.brand?.id,
    t = useT()
  const [profile, setProfile] = useState<Profile>()
  const [error, setError] = useState('')
  const [retry, loadAgain] = useState(0)
  useEffect(() => {
    if (!id) return
    let live = true
    setError('')
    api<Profile>('brands/' + id)
      .then((x) => {
        if (live) setProfile(x)
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [id, retry])
  if (id && profile?.id !== id)
    return (
      <div className="sheet">
        {error ? (
          <>
            <Warn message={error} />
            <button className="link" onClick={() => loadAgain((v) => v + 1)}>
              {t('重新加载', 'Retry')}
            </button>
          </>
        ) : (
          <p role="status">{t('正在读取档案…', 'Loading profile…')}</p>
        )}
        <button className="link" onClick={props.cancel}>
          {t('取消', 'Cancel')}
        </button>
      </div>
    )
  return <BrandFields {...props} profile={profile} />
}

const editable = ['name', 'industry', 'kind', 'audience', 'samples'] as const
type Field = (typeof editable)[number]
type Values = Pick<Profile, Field>

function BrandFields({ profile, saved, cancel }: BrandFormProps & { profile?: Profile }) {
  const t = useT(),
    { run, error, busy } = useAction()
  const [base, setBase] = useState(profile)
  const [values, setValues] = useState<Values>(
    profile || { name: '', industry: '', kind: identities[0], audience: '', samples: '' },
  )
  const [conflicts, setConflicts] = useState<Field[]>([])
  const [savedId, setSavedId] = useState('')
  const samples = values.samples
  const labels: Record<Field, string> = {
    name: t('名称', 'Name'),
    industry: t('行业', 'Industry'),
    kind: t('身份', 'Identity'),
    audience: t('目标读者', 'Audience'),
    samples: t('过往文案', 'Reference writing'),
  }
  function change(key: Field, next: string) {
    setValues((old) => ({ ...old, [key]: next }))
  }
  async function save() {
    if (savedId) return saved(savedId)
    if (conflicts.length) return
    let current = base
    let draft = values
    for (let attempt = 0; attempt < 2; attempt++) {
      const dirty = editable.filter((key) => !current || draft[key] !== current[key])
      const patch = Object.fromEntries(dirty.map((key) => [key, draft[key]]))
      try {
        const res =
          current && !dirty.length
            ? current
            : await api<{ id: string }>('brands', { ...patch, id: current?.id, revision: current?.revision })
        setSavedId(res.id)
        await saved(res.id)
        return
      } catch (e) {
        if (!current || !(e instanceof ApiError) || e.status !== 409) throw e
        const latest = await api<Profile>('brands/' + current.id)
        const clashes = dirty.filter((key) => latest[key] !== current![key] && latest[key] !== draft[key])
        // Rebase untouched fields. A concurrent edit of the same field always
        // requires an explicit choice before a new version can be submitted.
        draft = { ...latest, ...patch }
        setValues(draft)
        setBase(latest)
        setConflicts(clashes)
        if (clashes.length) return
        current = latest
      }
    }
    throw Error(t('档案再次更新，请核对后保存。', 'Profile changed again. Review and save.'))
  }
  return (
    <form
      className="sheet rise"
      onSubmit={(e) => {
        e.preventDefault()
        run(save)
      }}
    >
      <h2>{profile ? t('编辑品牌资料', 'Edit profile') : t('新建品牌档案', 'Create a profile')}</h2>
      <div className="fields">
        <label>
          {t('身份', 'Identity')}
          <select
            name="kind"
            disabled={busy || !!savedId}
            value={values.kind}
            onChange={(e) => change('kind', e.target.value)}
          >
            {identities.map((v, i) => (
              <option key={v} value={v}>
                {t(v, ['Creator', 'Company', 'Brand'][i])}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('名称', 'Name')}
          <input
            name="name"
            required
            maxLength={80}
            disabled={busy || !!savedId}
            value={values.name}
            onChange={(e) => change('name', e.target.value)}
            placeholder={t('个人或品牌名称', 'Creator or brand')}
          />
        </label>
        <label>
          {t('行业', 'Industry')}
          <input
            name="industry"
            required
            maxLength={80}
            disabled={busy || !!savedId}
            value={values.industry}
            onChange={(e) => change('industry', e.target.value)}
            placeholder={t('如，餐饮', 'e.g. Hospitality')}
          />
        </label>
      </div>
      <label>
        {t('目标读者（选填）', 'Audience (optional)')}
        <input
          name="audience"
          maxLength={300}
          disabled={busy || !!savedId}
          value={values.audience}
          onChange={(e) => change('audience', e.target.value)}
          placeholder={t('这篇推文想让谁看到？', 'Who are you writing for?')}
        />
      </label>
      <label>
        {t('过往文案（选填）', 'Reference writing (optional)')}
        <textarea
          rows={4}
          value={samples}
          maxLength={6000}
          disabled={busy || !!savedId}
          onChange={(e) => change('samples', e.target.value)}
          placeholder={t(
            '粘贴一两篇过去的作品。只参考表达习惯，旧活动和价格不会带入新稿。',
            'Paste past writing as a style reference. Old offers and prices are excluded.',
          )}
        />
      </label>
      <div className="bar">
        <label className="upload">
          {t('导入 TXT 或 DOCX', 'Import TXT or DOCX')}
          <input
            type="file"
            disabled={busy || !!savedId}
            accept=".txt,.docx"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f)
                run(async () => {
                  const s = await readSample(f)
                  if (s.length > 6000)
                    throw Error(t('请截取 6000 字以内的片段', 'Use up to 6,000 characters'))
                  change('samples', s)
                })
            }}
          />
        </label>
        <small>{samples.length} / 6000</small>
      </div>
      {samples && (
        <p>{t(styleOf(samples), 'Your reference will guide phrasing, rhythm and paragraph length.')}</p>
      )}

      {base &&
        conflicts.map((key) => (
          <div key={key} className="guide flow" role="alert">
            <b>
              {labels[key]}
              {t('在其他窗口也有修改', ' was also changed elsewhere')}
            </b>
            <small>
              {t(
                '上方保留了你的输入，以下是已保存的版本。',
                'Your input is above. The saved version is shown below.',
              )}
            </small>
            <div className="prose">{base[key] || t('（已清空）', '(Cleared)')}</div>
            <div className="actions">
              <button
                type="button"
                className="link"
                onClick={() => setConflicts((old) => old.filter((k) => k !== key))}
              >
                {t('保留我的内容', 'Keep mine')}
              </button>
              <button
                type="button"
                className="link"
                onClick={() => {
                  change(key, base[key])
                  setConflicts((old) => old.filter((k) => k !== key))
                }}
              >
                {t('使用已保存的内容', 'Use saved version')}
              </button>
            </div>
          </div>
        ))}
      <Warn message={error} />
      <div className="actions">
        <button className="btn btn-primary" disabled={busy || conflicts.length > 0}>
          {savedId ? t('重新加载档案', 'Reload profile') : t('保存档案', 'Save profile')}
        </button>
        {cancel && (
          <button type="button" onClick={cancel}>
            {t('取消', 'Cancel')}
          </button>
        )}
      </div>
    </form>
  )
}
const titles = [
  'Xiaohongshu',
  'Douyin',
  'WeChat Official Accounts',
  'WeChat Moments',
  'Weibo',
  'Zhihu',
  ...platforms.slice(6),
]
export function Editor({
  brand,
  me,
  refresh,
  enabled,
}: {
  brand: Brand
  me: Me
  refresh: (kind?: 'balance') => Promise<void>
  enabled: boolean
}) {
  const t = useT(),
    [platform, setPlatform] = useState<string>(platforms[0]),
    [language, setLanguage] = useState<string>(languages[0])
  const [facts, setFacts] = useState(''),
    [question, setQuestion] = useState(''),
    [turns, setTurns] = useState<{ question: string; reply: string }[]>([]),
    [instruction, setInstruction] = useState('')
  const [job, setJob] = useState<JobResponse | null>(null),
    [original, setOriginal] = useState<Job | null>(null),
    [showOld, setOld] = useState(false)
  const [history, setHistory] = useState<HistoryItem[]>([]),
    [page, setPage] = useState(0),
    [update, setUpdate] = useState(0)
  const { run, error, busy, setError } = useAction()
  const hasRunning = history.some((j) => j.status === 'queued' || j.status === 'running')
  const pending = job?.status === 'queued' || job?.status === 'running'
  const output = useRef<HTMLDivElement>(null),
    composer = useRef<HTMLFormElement>(null)
  const attempt = useRef({ key: '', id: '' })
  const manual = useRef(false)
  const platformTitle = (x: string) => t(x, titles[platforms.findIndex((p) => p === x)] || x)
  function defaultLanguage(p: string) {
    return platforms.slice(6).some((x) => x === p) ? 'English' : '简体中文'
  }
  function pick(p: string) {
    setPlatform(p)
    if (!manual.current) setLanguage(defaultLanguage(p))
    forgetUndo('platform', ...(!manual.current ? ['language' as const] : []))
  }
  useEffect(() => {
    let live = true
    api<HistoryItem[]>('generations?brand=' + brand.id + '&offset=' + page * 20)
      .then((rows) => {
        if (live) setHistory(rows)
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [brand.id, page, update])
  useEffect(() => {
    if (!job || !pending) return
    let live = true,
      timeout: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const next = await api<JobResponse>('generations/' + job!.id)
        if (!live) return
        setError('')
        setJob(next)
        if (['done', 'failed'].includes(next.status)) {
          setUpdate((n) => n + 1)
          refreshBalance()
          return
        }
      } catch (e) {
        if (!live) return
        setError((e as Error).message)
        if (e instanceof ApiError && e.status !== 0 && e.status < 500) return
      }
      if (live) timeout = setTimeout(poll, 1500)
    }
    timeout = setTimeout(poll, 800)
    return () => {
      live = false
      clearTimeout(timeout)
    }
  }, [job?.id, pending])
  useEffect(() => {
    if (!hasRunning || pending) return
    const timer = setTimeout(() => {
      setUpdate((x) => x + 1)
      refreshBalance()
    }, 3500)
    return () => clearTimeout(timer)
  }, [hasRunning, pending, update])
  function refreshBalance() {
    refresh('balance').catch((e) => setError(e.message))
  }
  function focusOutput() {
    requestAnimationFrame(() => output.current?.scrollIntoView({ block: 'nearest' }))
  }
  function submit(parent?: Job) {
    run(async () => {
      const payload = parent ? { instruction } : { brand: brand.id, facts, language, platform }
      const key = (parent?.id || '') + JSON.stringify(payload)
      if (attempt.current.key !== key) attempt.current = { key, id: crypto.randomUUID() }
      const res = await api<JobResponse>(parent ? 'generations/' + parent.id + '/rewrite' : 'generations', {
        ...payload,
        requestId: attempt.current.id,
      }).catch((e) => {
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) {
          // The request may have committed. Refresh the read-only history and
          // keep this request ID until we have an unambiguous response.
          setPage(0)
          setUpdate((n) => n + 1)
        }
        throw e
      })
      // An older server may return only the terminal status during a rolling update.
      const result =
        !('facts' in res) && !['queued', 'running'].includes(res.status)
          ? await api<JobResponse>('generations/' + res.id)
          : res
      attempt.current.key = ''
      setOriginal(parent || null)
      setOld(false)
      setJob(result)
      setPage(0)
      setInstruction('')
      setUpdate((n) => n + 1)
      focusOutput()
      refreshBalance()
    })
  }
  function show(j: Job | HistoryItem) {
    run(async () => {
      const [fresh, old] = await Promise.all([
        api<JobResponse>('generations/' + j.id),
        j.parent ? api<Job>('generations/' + j.parent) : null,
      ])
      setJob(fresh)
      setOriginal(old)
      setOld(false)
      setInstruction('')
      focusOutput()
    })
  }
  const available = me.balance - me.held
  const current = showOld && original?.status === 'done' ? original : job?.status === 'done' ? job : null
  const [sampleSaved, markSample] = useState('')
  const lastRevision = useRef(brand.revision)
  useEffect(() => {
    if (lastRevision.current === brand.revision) return
    lastRevision.current = brand.revision
    markSample('')
    if (!job || job.status !== 'done') return
    let live = true
    Promise.all([api<Job>('generations/' + job.id), original ? api<Job>('generations/' + original.id) : null])
      .then(([fresh, old]) => {
        if (live) {
          setJob(fresh)
          setOriginal(old)
        }
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [brand.revision, job?.id])
  const useSample = () =>
    run(async () => {
      if (!current?.result) return
      await api('brands/' + brand.id + '/references', { job: current.id })
      markSample(current.id)
      await refresh()
    })
  const referenced = current && (current.referenced || sampleSaved === current.id)
  const [asking, setAsking] = useState(false)
  const chat = useRef<HTMLDivElement>(null)
  type Autofill = Partial<Record<'facts' | 'platform' | 'language', string>>
  const [undo, setUndo] = useState<Autofill | null>(null)
  function forgetUndo(...keys: (keyof Autofill)[]) {
    setUndo((before) => {
      if (!before) return null
      const rest = { ...before }
      for (const key of keys) delete rest[key]
      return Object.keys(rest).length ? rest : null
    })
  }
  useEffect(() => {
    if (chat.current) chat.current.scrollTop = chat.current.scrollHeight
  }, [turns, asking])
  const guide = () =>
    run(async () => {
      setAsking(true)
      try {
        const res = await api('guide', {
          brand: brand.id,
          platform,
          language,
          facts,
          question,
          conversation: turns.slice(-4),
          ui: document.documentElement.dataset.lang,
        })
        setTurns((previous) => [...previous.slice(-11), { question, reply: res.reply }])
        const nextFacts = res.facts || facts
        const nextPlatform = res.platform || platform
        const nextLanguage =
          res.language ||
          (nextPlatform !== platform && !manual.current ? defaultLanguage(nextPlatform) : language)
        const restore: Autofill = {}
        if (nextFacts !== facts) restore.facts = facts
        if (nextPlatform !== platform) restore.platform = platform
        if (nextLanguage !== language) restore.language = language
        if (Object.keys(restore).length) setUndo(restore)
        setFacts(nextFacts)
        setPlatform(nextPlatform)
        setLanguage(nextLanguage)
        setQuestion('')
      } finally {
        setAsking(false)
      }
    })
  return (
    <>
      <form
        ref={composer}
        className="sheet rise"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="bar">
          <h2>{brand.name}</h2>
          <small>
            {brand.industry} · {brand.kind}
          </small>
        </div>
        <div className="fields two">
          <label>
            {t('发布平台', 'Platform')}
            <select disabled={asking} name="platform" value={platform} onChange={(e) => pick(e.target.value)}>
              {platforms.map((p) => (
                <option key={p} value={p}>
                  {platformTitle(p)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('成稿语言', 'Language')}
            <select
              disabled={asking}
              name="language"
              value={language}
              onChange={(e) => {
                manual.current = true
                forgetUndo('language')
                setLanguage(e.target.value)
              }}
            >
              {languages.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          {t('这次想说什么？', 'What would you like to say?')}
          <textarea
            name="facts"
            required
            minLength={2}
            rows={5}
            maxLength={2500}
            value={facts}
            disabled={busy}
            onChange={(e) => {
              setFacts(e.target.value)
              forgetUndo('facts')
            }}
            placeholder={t(
              '例如，周五上新桂花拿铁，28 元一杯，用的是当季鲜桂花。',
              'For example, our osmanthus latte launches Friday. Fresh flowers, ¥28 per cup.',
            )}
          />
        </label>
        <div className="guide">
          <div className="turns" ref={chat} aria-live="polite">
            {!turns.length && (
              <p>
                {t(
                  '不确定要填什么？可以问我，也可以直接提交上面的内容。',
                  'Ask a question about your brief or submit it directly.',
                )}
              </p>
            )}
            {turns.map((pair, i) => (
              <div key={i} className="rise">
                <p className="ask">{pair.question}</p>
                <p>{pair.reply}</p>
              </div>
            ))}
            {asking && <p>{t('正在整理资料…', 'Reviewing your brief…')}</p>}
          </div>
          {undo && (
            <div className="bar">
              <small>
                {t('已更新上方表单，提交前请核对。', 'Check the updated fields before submitting.')}
              </small>
              <button
                type="button"
                className="link"
                disabled={busy}
                onClick={() => {
                  if (undo.facts !== undefined) setFacts(undo.facts)
                  if (undo.platform !== undefined) setPlatform(undo.platform)
                  if (undo.language !== undefined) setLanguage(undo.language)
                  setUndo(null)
                }}
              >
                {t('撤销填入', 'Undo')}
              </button>
            </div>
          )}
          <div className="inline">
            <input
              disabled={asking}
              aria-label={t('写稿提问', 'Writing question')}
              placeholder={t('还需要补充什么细节？', 'What else would help?')}
              maxLength={400}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  if (enabled && !busy && question.trim()) guide()
                }
              }}
            />
            <button
              disabled={!enabled || busy || !question.trim()}
              type="button"
              className="link"
              onClick={guide}
            >
              {t('提问', 'Ask')}
            </button>
          </div>
        </div>
        {!enabled && (
          <Warn message={t('写作服务尚未连接，暂时无法生成。', 'Writing service is unavailable.')} />
        )}
        <div className="bar">
          <small>{t('每篇含一次免费重写', 'One free rewrite per post')}</small>
          {available > 0 ? (
            <button
              className="btn btn-primary"
              disabled={!enabled || busy || pending || facts.trim().length < 2}
            >
              {t('生成推文 · 1 次', 'Generate · 1 credit')}
            </button>
          ) : (
            <a href="/account/" className="more">
              {t('查看额度', 'Check balance')}
            </a>
          )}
        </div>
      </form>
      <Warn message={error} />
      {job && (
        <div className="sheet rise" key={job.id} ref={output} aria-live="polite">
          {pending ? (
            <div className="progress">
              {job.status === 'queued' ? t('正在排队…', 'Queued…') : t('正在写稿…', 'Writing…')}
              <p>
                {t(
                  '成稿保存后才计次，离开后可在历史记录中查看。',
                  'Only completed drafts count. Find your post in history.',
                )}
              </p>
            </div>
          ) : job.status === 'failed' ? (
            <>
              <Warn message={job.error} />
              {original && (
                <button className="link" onClick={() => show(original)}>
                  {t('返回原稿', 'Back to original')}
                </button>
              )}
            </>
          ) : (
            job.status === 'done' &&
            current && (
              <>
                <div className="bar">
                  <h2>
                    {platformTitle(job.platform)} · {job.language}
                  </h2>
                  <Copy text={current.result} />
                </div>
                {original && (
                  <div className="switches">
                    <button aria-pressed={showOld} onClick={() => setOld(true)}>
                      {t('原稿', 'Original')}
                    </button>
                    <button aria-pressed={!showOld} onClick={() => setOld(false)}>
                      {t('重写稿', 'Rewrite')}
                    </button>
                  </div>
                )}
                <div key={current.id} className="prose rise">
                  {current.result}
                </div>
                <div>
                  <button className="link" disabled={busy || !!referenced} onClick={useSample}>
                    {referenced
                      ? t('已加入文风参考', 'Saved as a reference')
                      : t('将这篇加入品牌文风参考', 'Save as a style reference')}
                  </button>
                </div>
                {job.free ? (
                  <>
                    <label>
                      {t('想调整什么？（选填）', 'Changes (optional)')}
                      <input
                        maxLength={400}
                        value={instruction}
                        onChange={(e) => setInstruction(e.target.value)}
                        placeholder={t('比如，开头再短一点', 'For example, shorten the opening')}
                      />
                    </label>
                    <button
                      disabled={!enabled || busy}
                      className="btn btn-primary"
                      onClick={() => submit(job)}
                    >
                      {t('免费重写', 'Free rewrite')}
                    </button>
                  </>
                ) : (
                  <p>{t('本篇已使用免费重写。', 'Free rewrite used.')}</p>
                )}
              </>
            )
          )}
          {(job.status === 'done' || job.status === 'failed') && (
            <button
              className="link"
              disabled={busy}
              onClick={() => {
                setFacts(job.facts || '')
                setPlatform(job.platform)
                setLanguage(job.language)
                setTurns([])
                setUndo(null)
                composer.current?.scrollIntoView()
              }}
            >
              {t('带回表单重新编辑', 'Edit in composer')}
            </button>
          )}
        </div>
      )}
      <div className="sheet">
        <h2>{t('历史推文', 'Writing history')}</h2>
        {!history.length && <p>{t('这个品牌还没有创作记录。', 'No posts for this profile yet.')}</p>}
        {history.map((j) => (
          <button className="record" key={j.id} disabled={busy} onClick={() => show(j)}>
            <span>
              {j.preview}
              <small>
                {platformTitle(j.platform)} · {j.language} · {date(j.created)}
              </small>
            </span>
            <small>
              {j.status === 'failed'
                ? t('未完成', 'Failed')
                : j.status !== 'done'
                  ? t('进行中', 'In progress')
                  : j.parent
                    ? t('重写稿', 'Rewrite')
                    : t('原稿', 'Original')}
            </small>
          </button>
        ))}
        <div className="bar">
          {page > 0 && (
            <button className="link" onClick={() => setPage(page - 1)}>
              {t('上一页', 'Previous')}
            </button>
          )}
          {history.length === 20 && (
            <button className="link" onClick={() => setPage(page + 1)}>
              {t('下一页', 'Next')}
            </button>
          )}
        </div>
      </div>
    </>
  )
}
