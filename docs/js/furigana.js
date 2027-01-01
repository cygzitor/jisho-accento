// Divide una parola in pezzi con la lettura sopra i soli kanji: 食べ物 → [食|た][べ][物|もの].
import { toHira } from './kana.js';

const RUN = /[一-鿿㐀-䶿々〆ヶ0-9]+|[^一-鿿㐀-䶿々〆ヶ0-9]+/g;
const KANJI = /^[一-鿿㐀-䶿々〆ヶ0-9]/;

/** 食[た]べ物[もの] → [['食','た'],['べ',''],['物','もの']], per le frasi di esempio. */
export const annotated = s => [...s.matchAll(/([一-鿿㐀-䶿々〆ヶ]+)\[([^\]]+)\]|[^[\]一-鿿㐀-䶿々〆ヶ]+|[一-鿿㐀-䶿々〆ヶ]/g)]
  .map(m => m[1] ? [m[1], m[2]] : [m[0], '']);

/** [[testo, lettura|'']]; null se non c'è niente da aggiungere o l'allineamento è incerto. */
export function furigana(ja, reading) {
  const parts = ja.match(RUN) ?? [];
  if (!parts.some(p => KANJI.test(p))) return null;
  const pattern = parts.map(p => KANJI.test(p) ? '(.+?)' : toHira(p).replace(/[・ .*+?^${}()|[\]\\]/g, c => c === '・' || c === ' ' ? '' : '\\' + c)).join('');
  const m = new RegExp(`^${pattern}$`).exec(toHira(reading).replace(/[/ ・]/g, ''));
  if (!m) return null;
  let i = 1;
  return parts.map(p => KANJI.test(p) ? [p, m[i++]] : [p, '']);
}
