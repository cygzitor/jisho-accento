// Kana, more, rōmaji e classificazione dell'accento.

const SMALL = 'ァィゥェォャュョヮ';
export const toHira = s => s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
export const toKata = s => s.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));

/** Divide una parola in more: «きょう» → ['きょ', 'う']. */
export function splitMorae(kana) {
  const out = [];
  for (const c of kana) {
    if (out.length && (c === '’' || SMALL.includes(toKata(c)))) out[out.length - 1] += c;
    else out.push(c);
  }
  return out;
}

const ROWS = {
  '': 'アイウエオ', k: 'カキクケコ', s: 'サ スセソ', t: 'タ  テト', n: 'ナニヌネノ', h: 'ハヒ ヘホ',
  m: 'マミムメモ', y: 'ヤ ユ ヨ', r: 'ラリルレロ', w: 'ワ   ', g: 'ガギグゲゴ', z: 'ザ ズゼゾ',
  d: 'ダ  デド', b: 'バビブベボ', p: 'パピプペポ',
};
/** mora katakana → [consonante, vocale], con i fonemi usati da Open JTalk. */
export const PHONES = {
  シ: ['sh', 'i'], チ: ['ch', 'i'], ツ: ['ts', 'u'], フ: ['f', 'u'], ジ: ['j', 'i'], ヂ: ['j', 'i'], ヅ: ['z', 'u'],
  ヲ: ['', 'o'], ヰ: ['', 'i'], ヱ: ['', 'e'], ヴ: ['v', 'u'], ン: ['', 'N'], ッ: ['', 'cl'],
  テュ: ['ty', 'u'], デュ: ['dy', 'u'], トゥ: ['t', 'u'], ドゥ: ['d', 'u'], フュ: ['fy', 'u'],
  イェ: ['y', 'e'], スィ: ['s', 'i'], ズィ: ['z', 'i'], ティ: ['t', 'i'], ディ: ['d', 'i'],
  ァ: ['', 'a'], ィ: ['', 'i'], ゥ: ['', 'u'], ェ: ['', 'e'], ォ: ['', 'o'], ャ: ['y', 'a'], ュ: ['y', 'u'], ョ: ['y', 'o'],
  ヮ: ['w', 'a'], ヵ: ['k', 'a'], ヶ: ['k', 'e'],
};
for (const [c, row] of Object.entries(ROWS))
  [...row].forEach((k, i) => { if (k !== ' ') PHONES[k] = [c, 'aiueo'[i]]; });
for (const [k, c] of Object.entries({ キ: 'ky', シ: 'sh', チ: 'ch', ニ: 'ny', ヒ: 'hy', ミ: 'my', リ: 'ry', ギ: 'gy', ジ: 'j', ヂ: 'j', ビ: 'by', ピ: 'py' }))
  for (const [s, v] of [['ャ', 'a'], ['ュ', 'u'], ['ョ', 'o'], ['ェ', 'e']]) PHONES[k + s] = [c, v];
for (const [k, c] of Object.entries({ フ: 'f', ヴ: 'v', ウ: 'w', ツ: 'ts', ブ: 'b', ク: 'kw', グ: 'gw' }))
  for (const [s, v] of [['ァ', 'a'], ['ィ', 'i'], ['ェ', 'e'], ['ォ', 'o']]) PHONES[k + s] = [c, v];

const MACRON = { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' };

/** Rōmaji Hepburn. La pronuncia serve a distinguere おう lungo (ō) da 思う (omou). */
export function toRomaji(reading, pron = reading) {
  const ps = toKata(pron).split('/');
  return toKata(reading).split('/').map((phrase, pi) => {
    const r = splitMorae(phrase);
    const p = splitMorae(ps[pi] ?? phrase).map(m => m.replace('’', ''));
    let out = '', geminate = false;
    r.forEach((m, i) => {
      const last = out.at(-1);
      if (m === 'ッ') { geminate = true; return; }
      if (p[i] === 'ー' && !(last === 'e' && m === 'イ')) {
        out = out.slice(0, -1) + (MACRON[last] ?? last);
        return;
      }
      const [c, v] = PHONES[/^[ハヘヲ]$/.test(m) && p[i] ? p[i] : m] ?? ['', m];
      let s = v === 'N' ? 'n' : c + v;
      if (geminate) { s = (c === 'ch' ? 't' : c[0] ?? '') + s; geminate = false; }
      if (/^[aiueoy]/.test(s) && p[i - 1] === 'ン') s = "'" + s;
      out += s;
    });
    return out;
  }).join(' ');
}

/** Forma usata per confrontare rōmaji scritti in modi diversi (toukyou, tōkyō, tokyo). */
export const looseRomaji = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’\s-]/g, '')
  .replace(/ou|oo/g, 'o').replace(/uu/g, 'u');

/** Altezza (1 = alta) di ogni mora; l'ultimo elemento è la particella che seguirebbe. */
export function pitchPattern(n, accent) {
  return Array.from({ length: n + 1 }, (_, i) =>
    accent === 1 ? +(i === 0) : +(i > 0 && (accent === 0 || i < accent)));
}

export const TYPES = {
  heiban: { ja: '平板', it: 'Piatto', desc: 'Parte basso, sale e resta alto, anche sulla particella.' },
  atamadaka: { ja: '頭高', it: 'Alto iniziale', desc: 'Alta solo la prima mora, poi scende subito.' },
  nakadaka: { ja: '中高', it: 'Alto centrale', desc: 'Sale e poi scende dentro la parola.' },
  odaka: { ja: '尾高', it: 'Alto finale', desc: 'Resta alto fino alla fine e scende sulla particella.' },
};
export const accentType = (n, a) => a === 0 ? 'heiban' : a === 1 ? 'atamadaka' : a === n ? 'odaka' : 'nakadaka';
