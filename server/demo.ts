import { languages } from '../shared/editor.ts'
import type { Row } from './db.ts'
import { setTimeout as wait } from 'node:timers/promises'

// Local illustration only. Never send demo input to an external provider.
export async function example(p: Row) {
  await wait(1100)
  const i = languages.indexOf(p.language)
  const coffee = ['周五', '桂花拿铁', '28', '鲜桂花'].every((v) => p.facts.includes(v))
  if (coffee) {
    const a = [
      '周五，店里多了一杯桂花拿铁。\n\n用的是当季鲜桂花，28 元一杯。喜欢桂花香的话，周五见。',
      '週五，店裡多了一杯桂花拿鐵。\n\n用的是當季鮮桂花，一杯 28 元。喜歡桂花香的話，週五見。',
      'Our osmanthus latte joins the menu on Friday. We use fresh blossoms while they’re in season. ¥28 a cup.',
      '金曜日から、旬の金木犀の花を使ったラテをお出しします。1杯28元です。',
      '이번 금요일부터 제철 목서꽃으로 만든 라테를 드실 수 있어요. 한 잔에 28위안입니다.',
      'Vendredi, on ajoute un latte aux fleurs fraîches d’osmanthe à la carte. C’est la saison ! 28 yuans la tasse.',
      'Ab Freitag gibt es bei uns einen Latte mit frischen Osmanthusblüten. Eine Tasse kostet 28 Yuan.',
      'Este viernes estrenamos un latte con flores frescas de osmanto. Es temporada y nos apetecía aprovecharla. Sale a 28 yuanes.',
    ]
    const b = [
      '这阵子桂花正当季。周五开始，我们拿鲜桂花做拿铁，一杯 28 元。',
      '趁桂花正當季，週五開始用鮮桂花做拿鐵。一杯 28 元。',
      'Fresh osmanthus blossoms, just in season. Try them in our new latte from Friday for ¥28.',
      '金木犀が旬の今、摘みたての花をラテに。金曜日から、1杯28元でご用意します。',
      '제철 목서꽃을 라테에 담았어요. 금요일부터 한 잔에 28위안이에요.',
      'Les fleurs d’osmanthe sont de saison. Dès vendredi, on les glisse dans notre nouveau latte à 28 yuans.',
      'Die Osmanthusblüten haben gerade Saison. Ab Freitag kommen sie frisch in unseren Latte. Preis: 28 Yuan.',
      'El osmanto está en flor. Desde el viernes lo servimos en nuestro nuevo latte por 28 yuanes.',
    ]
    if (i === 0 && !p.original) {
      if (p.platform === '小红书')
        return '这杯桂花拿铁，周五见\n\n趁着花期，我们用当季的鲜桂花做了杯拿铁。周五上新，28 元一杯。'
      if (p.platform === '微信朋友圈')
        return '周五来店里，可以点桂花拿铁了。趁着桂花当季，用的都是鲜花。28 元一杯。'
    }
    return (p.original ? b : a)[i]
  }
  if (i > 1)
    return (
      p.name +
      '\n' +
      [
        '',
        '',
        'A note from our studio.',
        '今日はひとつお知らせがあります。',
        '오늘은 작은 소식을 전합니다.',
        'Une nouvelle de notre atelier.',
        'Eine Nachricht aus unserem Studio.',
        'Una noticia de nuestro estudio.',
      ][i]
    )
  return p.original ? p.facts + '\n\n—— ' + p.name : p.name + '｜' + p.facts
}
