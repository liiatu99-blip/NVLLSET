export const platforms = [
  '小红书',
  '抖音',
  '微信公众号',
  '微信朋友圈',
  '微博',
  '知乎',
  'X',
  'Instagram',
  'Facebook',
  'LinkedIn',
] as const
export const languages = [
  '简体中文',
  '繁體中文',
  'English',
  '日本語',
  '한국어',
  'Français',
  'Deutsch',
  'Español',
] as const
export const identities = ['个人 IP', '企业', '品牌'] as const
export const formats = [
  '一个具体的短标题，另起段从真实细节写起。可选少量准确的话题。避免伪装成顾客评价。',
  '开头直接给出能看见的动作或变化，写一段可随视频发布的短配文，不写镜头脚本。',
  '写标题、导语与有因果关系的段落。细节充足再分小标题，不凑篇幅。',
  '像给熟人报个近况，简短自然，无标题、标签或喊话。',
  '从最新信息说起，只写一条动态，避免搭无关热点。',
  '直答读者的核心问题，再用已有信息解释依据和局限，不编造体验。',
  '最多 260 个加权字符，非拉丁字符按 2 计。一条独立短帖，不用标题。',
  '第一句适合配图，正文短而有画面，只描述已知信息，可在末尾加相关标签。',
  '面向已有社区，交代对读者具体有什么用，可自然邀请回应。',
  '从专业观察或业务难题开篇，具体事实支撑观点，不捏造指标，用简洁段落收尾。',
]
const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null
export function styleOf(s: string) {
  let count = 0,
    total = 0
  for (const line of s.split(/\r?\n/)) {
    const parts = segmenter
      ? Array.from(segmenter.segment(line), (part) => part.segment)
      : line.split(/[。！？!?]+|(?<=\.)\s+/u)
    let continued = false
    for (const part of parts) {
      const letters = part.match(/[\p{L}\p{N}]/gu)?.length || 0
      if (!letters) continue
      total += letters
      if (!continued) count++
      continued = /\b(?:mr|mrs|ms|dr|prof|e\.g|i\.e)\.\s*$/i.test(part)
    }
  }
  if (!count) return ''
  const length = Math.round(total / count)
  const frequency = new Map<string, number>()
  const mentions =
    s
      .replace(/https?:\/\/\S+/gi, '')
      .match(/我们|我|咱们|本公司|(?<![\p{L}\p{N}_])(?:we|i)(?![\p{L}\p{N}_])/giu) || []
  for (const mention of mentions) {
    const word = /^i$/i.test(mention) ? 'I' : /^we$/i.test(mention) ? 'We' : mention
    frequency.set(word, (frequency.get(word) || 0) + 1)
  }
  const common = [...frequency].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])[0]
  return (
    '参考稿平均句长约 ' +
    length +
    ' 字，' +
    (/\n\s*\n/.test(s) ? '段间留白' : '紧凑排版') +
    '，' +
    (/\p{Extended_Pictographic}/u.test(s) ? '偶用表情' : '不加表情') +
    '。' +
    (common ? '常用自称「' + common[0] + '」。' : '')
  )
}
