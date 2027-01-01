// Ricerca nel dizionario: italiano → giapponese e giapponese (anche rōmaji) → italiano.
import { looseRomaji, toHira, toRomaji } from './kana.js';

export const fold = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'").trim();
const ARTICLE = /^(?:il|lo|la|i|gli|le|un|uno|una)\s+(?=\S)|^(?:l|un)'\s*(?=\S)/;
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/;

/** Possibili forme base di un plurale o femminile: gatti → gatto, amiche → amica/amico. */
export function baseForms(w) {
  const rules = [[/chi$/, ['co', 'ca']], [/ghi$/, ['go', 'ga']], [/che$/, ['ca', 'co']], [/ghe$/, ['ga', 'go']],
    [/ce$/, ['cia']], [/ge$/, ['gia']], [/i$/, ['o', 'e', 'io', 'a']], [/e$/, ['a', 'o']], [/a$/, ['o']]];
  return rules.flatMap(([re, ends]) => re.test(w) ? ends.map(e => w.replace(re, e)) : []);
}

/** Vero se a e b differiscono al più per un errore di battitura. */
export function oneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1)
    || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

const collator = new Intl.Collator('it');
/** Prima lettera dell'elenco: a-z, oppure # per cifre e altri simboli. */
export const initial = key => /^[a-z]/.test(key) ? key[0] : '#';
/** Filtri dell'elenco. Un'espressione ha più di una parola: «a casa mia», «d'accordo». */
export const KINDS = {
  tutte: () => true,
  parole: w => !/[\s']/.test(w.key),
  espressioni: w => /[\s']/.test(w.key),
};

export function createDictionary(data) {
  const words = data.words.map(([it, senses], id) => ({
    id, it, key: fold(it),
    senses: senses.map(([p, note, ts]) => ({ pos: data.pos[p], note, terms: ts.map(([t, n]) => ({ t, note: n || '' })) })),
  }));
  const terms = data.terms.map(([ja, reading, accents, pron, attested, variants], id) => ({
    id, ja, reading, accents, pron: pron || reading, attested: !!attested, variants: variants || [], uses: [],
    hira: toHira(reading.replaceAll('/', '')), plain: ja.replace('〜', ''),
    get romaji() { return toRomaji(this.reading, this.pron); },
    get loose() { return this._loose ??= looseRomaji(this.romaji); },
  }));
  words.forEach(w => w.senses.forEach((s, si) => s.terms.forEach((x, ti) => terms[x.t].uses.push({ w: w.id, s: si, rank: si * 4 + ti }))));
  terms.forEach(t => t.uses.sort((a, b) => a.rank - b.rank || words[a.w].it.length - words[b.w].it.length));
  const byKey = new Map();
  words.forEach(w => byKey.set(w.key, [...(byKey.get(w.key) ?? []), w]));

  function searchItalian(query) {
    const raw = fold(query);
    const q = byKey.has(raw) ? raw : raw.replace(ARTICLE, '');
    if (!q) return { words: [], hint: '' };
    const exact = (byKey.get(q) ?? []).slice()
      // «pero» e «però»: prima la grafia digitata.
      .sort((a, b) => (b.it.toLowerCase() === query.trim().toLowerCase()) - (a.it.toLowerCase() === query.trim().toLowerCase()));
    const base = exact.length ? [] : baseForms(q).flatMap(f => byKey.get(f) ?? []);
    const prefix = [], inside = [];
    for (const w of words) {
      if (w.key === q) continue;
      if (w.key.startsWith(q)) prefix.push(w);
      else if (q.length > 2 && w.key.includes(' ' + q)) inside.push(w);
    }
    const len = (a, b) => a.key.length - b.key.length;
    let found = [...new Set([...exact, ...base, ...prefix.sort(len), ...inside.sort(len)])];
    let typo = false;
    let hint = base.length ? `Mostro la forma base di «${query.trim()}»` : '';
    if (!found.length && q.length > 3) {
      found = words.filter(w => oneEdit(q, w.key));
      typo = found.length > 0;
      if (typo) hint = `Nessun risultato per «${query.trim()}». Forse cercavi:`;
    }
    return { words: found, hint, typo, exact: exact.length > 0 };
  }

  function searchJapanese(query) {
    const q = query.trim().normalize('NFKC');
    const score = JAPANESE.test(q)
      ? (h => t => t.plain === q ? 0 : t.hira === h ? 1 : t.plain.startsWith(q) || t.hira.startsWith(h) ? 2 : t.plain.includes(q) ? 3 : -1)(toHira(q))
      : (r => t => !r ? -1 : t.loose === r ? 1 : -1)(looseRomaji(q));
    return terms.map(t => [score(t), t]).filter(([s]) => s >= 0)
      .sort(([a, x], [b, y]) => a - b || x.plain.length - y.plain.length || y.uses.length - x.uses.length)
      .map(([, t]) => t);
  }

  let sorted;
  return {
    words, terms,
    /** Tutte le voci in ordine alfabetico. */
    get alphabetical() { return sorted ??= [...words].sort((a, b) => collator.compare(a.it, b.it)); },
    word: it => byKey.get(fold(it))?.find(w => w.it === it),
    search(query) {
      if (JAPANESE.test(query)) return { words: [], hint: '', terms: searchJapanese(query) };
      const terms = query.trim().length > 1 ? searchJapanese(query) : [];
      const found = searchItalian(query);
      // «neko» è una parola giapponese valida, non un refuso italiano.
      return terms.length && found.typo ? { words: [], hint: '', terms } : { ...found, terms };
    },
  };
}
