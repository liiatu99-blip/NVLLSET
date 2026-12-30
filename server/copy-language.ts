import { francAll } from 'franc-min'
import { Problem } from './db.ts'
import { languages } from '../shared/editor.ts'

export class WrongLanguage extends Problem {
  constructor() {
    super('成稿语言与选择不一致，未扣次数。请重试。')
  }
}

// Short social posts often contain just a product name. Don't force a choice
// between Latin languages unless there is positive evidence for another one.
const signals = {
  eng: 'the a an is are this these our you your we us with for from on and of to at new today tomorrow monday tuesday wednesday thursday friday saturday sunday now hello welcome thanks open see meet join come visit love available every fresh morning',
  fra: 'le les du des dans sur vous notre cette avec pour une au aux et est nous voici venez rendez bienvenue bonjour merci demain aujourd hui nouveau nouvelle bientôt dès chez lundi mardi mercredi jeudi vendredi samedi dimanche ouvre',
  deu: 'der die das ein eine einen wir uns zum zur ist sind im mit am bei und den für euch ihr unser unsere jetzt ab heute morgen montag dienstag mittwoch donnerstag freitag samstag sonntag neu neue hallo willkommen danke bis kommt sehen',
  spa: 'el los las una nuestra nuestro nos vemos este con del ese esta para puedes en un hoy mañana lunes martes miércoles jueves viernes sábado domingo gracias hola bienvenidos ven desde ya nuevo nueva disfruta aquí abrimos te esperamos hasta',
}
const codes = Object.keys(signals) as Array<keyof typeof signals>
const vocabulary = codes.map((code) => new Set(signals[code].split(' ')))
const target = new Map<string, keyof typeof signals>([
  [languages[2], 'eng'],
  [languages[5], 'fra'],
  [languages[6], 'deu'],
  [languages[7], 'spa'],
])

export function checkLatinLanguage(text: string, language: string) {
  const wanted = target.get(language)
  const plain = text.replace(/[#@][\p{L}\p{N}_.-]+/gu, ' ').trim() || text.trim()
  const letters = plain.match(/\p{Script=Latin}/gu)?.length || 0
  if (!wanted || letters < 3 || letters <= plain.length * 0.35) throw new WrongLanguage()
  const words = plain.toLowerCase().match(/\p{Script=Latin}+/gu) || []
  const scores = vocabulary.map((set) => new Set(words.filter((word) => set.has(word))).size)
  const expected = scores[codes.indexOf(wanted)]
  const strongest = Math.max(...scores)
  if (strongest >= 2 && strongest >= expected + 2) throw new WrongLanguage()
  if (words.length === 1) {
    if (
      !expected &&
      /^(?:bonjour|merci|bienvenue|hola|gracias|bienvenidos|hallo|danke|willkommen|hello|welcome|thanks)$/.test(
        words[0],
      )
    )
      throw new WrongLanguage()
    return
  }
  if (letters < 8) return
  const [[best, score], second] = francAll(plain, { only: [...codes], minLength: 7 })
  if (best === wanted || best === 'und') return
  const gap = score - (second?.[1] ?? 0)
  const other = scores[codes.findIndex((code) => code === best)] || 0
  if (
    letters > 65 ||
    (other > expected && gap >= 0.18) ||
    (words.length >= 4 && letters >= 20 && !expected && gap >= 0.28)
  )
    throw new WrongLanguage()
}
