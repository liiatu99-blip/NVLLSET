import { Problem } from './db.ts'

// Compare amounts with their units, not just a bag of digits. Only facts can
// authorize an amount. Brand names and list numbers do not authorize offers.
const units: [string, RegExp][] = [
  ['cny', /^(?:人民币|人民幣|元|块钱?|塊錢?|rmb\b|cny\b|yuans?\b|yuanes\b|위안)/iu],
  ['usd', /^(?:美元|美金|usd\b|dollars?\b|\$)/iu],
  ['eur', /^(?:欧元|歐元|euros?\b|eur\b|€)/iu],
  ['jpy', /^(?:日元|日圆|日圓|円|jpy\b|yen\b)/iu],
  ['krw', /^(?:韩元|韓元|원|krw\b|₩)/iu],
  ['percent', /^(?:%|percent(?:age)?\b|prozent\b|pour cent\b|por ciento\b)/iu],
  ['discount', /^折/u],
  ['cup', /^(?:杯|cups?\b|glasses\b|tasses?\b|tazas?\b|vasos?\b|tassen?\b|becher\b|잔)/iu],
  ['piece', /^(?:件|个|個|pcs?\b|items?\b|pieces?\b|unit[s]?\b|stück\b|개)/iu],
  ['bottle', /^(?:瓶|bottles?\b|flaschen?\b|botellas?\b|bouteilles?\b)/iu],
  ['box', /^(?:盒|箱|boxes\b|box\b)/iu],
  ['person', /^(?:人|位|people\b|persons?\b|名)/iu],
  ['year', /^年/u],
  ['month', /^月/u],
  ['day', /^(?:号|號|日)/u],
  ['hour', /^(?:时|時|点|點|:|\s*(?:am|pm)\b)/iu],
  ['kg', /^(?:公斤|千克|kg\b)/iu],
  ['g', /^(?:克|g\b)/iu],
  ['ml', /^(?:毫升|ml\b)/iu],
  ['l', /^(?:升|l\b)/iu],
  ['other', /^(?:套|份|台|枚|次|包|张|天|周|秒|分钟|小時|小时|米|公里|克拉)/u],
]
const money = new Set(['cny', 'usd', 'eur', 'jpy', 'krw'])
const prefixes: [string, RegExp][] = [
  ['cny', /(?:¥|人民币|人民幣|\bcny|\brmb)$/iu],
  ['usd', /(?:\$|\busd)$/iu],
  ['eur', /(?:€|\beur)$/iu],
  ['jpy', /\bjpy$/iu],
  ['krw', /(?:₩|\bkrw)$/iu],
]
const numerals = '零一二三四五六七八九'
const places: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
function decimal(s: string) {
  const normalized = s.replace(/[两兩]/gu, '二')
  if (!/[十百千]/u.test(normalized)) return [...normalized].map((c) => numerals.indexOf(c)).join('')
  let total = 0,
    digit = 0
  for (const c of normalized) {
    if (places[c]) {
      total += (digit || 1) * places[c]
      digit = 0
    } else digit = numerals.indexOf(c)
  }
  return String(total + digit)
}
function normalize(value: string, brand: string) {
  return (brand ? value.replaceAll(brand, ' ') : value)
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/^\s*\d+[.、)]\s+(?=[^\d])/gm, '')
    .normalize('NFKC')
    .replace(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g, '$1年$2月$3日')
    .replace(/(\d)[, ](?=\d{3}(?:\D|$))/g, '$1')
    .replace(
      /百分之\s*(\d+(?:\.\d+)?|[零一二三四五六七八九十百两兩]{1,6})/gu,
      (_, n: string) => (/^\d/.test(n) ? n : decimal(n)) + '%',
    )
    .replace(
      /([零一二三四五六七八九十百千两兩]{1,9})\s*(元|折|杯|件|瓶|盒|份|套|台|箱|枚|包|个|個)/gu,
      (raw, n: string, unit: string, index: number, text: string) => {
        // 一杯/一个 is often indefinite, whereas 限一杯 and 一元 are explicit.
        if (
          n === '一' &&
          !['元', '折'].includes(unit) &&
          !/(?:限购|限購|限|最多|仅剩|只剩|仅售)\s*$/u.test(text.slice(Math.max(0, index - 8), index))
        )
          return raw
        const number = decimal(n)
        return (
          (unit === '折' && /^[一二三四五六七八九]{2}$/u.test(n) ? number[0] + '.' + number[1] : number) +
          unit
        )
      },
    )
    .toLowerCase()
}
type Figure = { value: string; unit: string; role: string; subject: string }
function figures(text: string) {
  const result: Figure[] = []
  let lastEnd = 0
  for (const m of text.matchAll(/\d+(?:[.,]\d+)?/g)) {
    const start = m.index,
      end = start + m[0].length
    const before = text.slice(Math.max(lastEnd, start - 50), start).trimEnd()
    const tail = text.slice(end, end + 28)
    const after = tail.trimStart()
    const value = m[0]
      .replace(',', '.')
      .replace(/^0+(?=\d)/, '')
      .replace(/(\.\d*?)0+$/, '$1')
      .replace(/\.$/, '')
    const prefix = prefixes.find(([, p]) => p.test(before))
    const suffix = units.find(([, p]) => p.test(after))
    const label = suffix?.[1].exec(after)?.[0] || ''
    let unit = prefix?.[0] || suffix?.[0] || 'number'
    if (unit === 'other') unit = label
    if (/\d\s*[:：]\s*$/.test(text.slice(Math.max(start - 6, 0), start))) unit = 'minute'
    const left = (prefix ? before.replace(prefix[1], '') : before).trimEnd()
    const limit =
      /(?:每人限(?:购|購)?|限购|限購|最多|限量|限|limit(?: of)?|max(?:imum)?|up to)\s*[:：]?\s*$/iu.test(left)
    if (unit === 'number' && /(?:原价|单价|售价|现价|价格|特价|到手价|price)\s*[:：]?$/iu.test(left))
      unit = 'cny'
    if (unit === 'number' && limit) unit = 'quantity'
    let role = ''
    if (money.has(unit) || unit === 'number') {
      if (/(?:原价|原價|原本|原售|was|regular price)\s*[:：]?$/iu.test(left)) role = 'original'
      else if (/(?:现价|現價|特价|活动价|到手价|折后价|now|sale price)\s*[:：]?$/iu.test(left))
        role = 'current'
      else if (/(?:满|滿|消费满)$/u.test(left)) role = 'minimum'
      else if (/(?:减|減|省|立减|save)$/iu.test(left)) role = 'reduction'
    }
    // Subject names disambiguate distinct prices in the same brief.
    const subject = (left.split(/[,，。;；、!?！？\n]/u).pop() || '')
      .replace(
        /(?:每杯|一杯|单价|原价|现价|到手价|售价|每件|价格|特价|每人限购|限购|只需|仅售|活动价|只要|为|是|[:\s])+$/gu,
        '',
      )
      .trim()
    lastEnd = end + tail.length - after.length + label.length
    // A per-cup price can be rendered e.g. 1杯28元 in Japanese.
    if (value === '1' && unit === 'cup' && !limit && /^杯\s*\d+\s*元/u.test(after)) continue
    result.push({ value, unit, role, subject })
  }
  return result
}

export function checkFacts(output: string, facts: string, brand: string) {
  const source = figures(normalize(facts, brand))
  const mismatch = '价格、数量或单位与资料不一致，未扣次数。请核对事实后重试。'
  for (const item of figures(normalize(output, brand))) {
    const peers = source.filter(
      (x) => x.unit === item.unit && (!item.role || !x.role || item.role === x.role),
    )
    if (!peers.some((x) => x.value === item.value)) throw new Problem(mismatch)
    if (!money.has(item.unit) || !peers.some((x) => x.value !== item.value)) continue
    const named = peers.filter(
      (x) =>
        x.subject && item.subject && (item.subject.includes(x.subject) || x.subject.includes(item.subject)),
    )
    const score = (x: Figure) =>
      x.subject === item.subject ? 100 : Math.min(x.subject.length, item.subject.length)
    const best = Math.max(0, ...named.map(score))
    if (!best || named.some((x) => score(x) === best && x.value !== item.value)) {
      throw new Problem('多项价格无法与商品一一对应，未扣次数。请分别写明商品和价格。')
    }
  }
}
