// Ricerca nel dizionario: italiano → giapponese e giapponese (anche rōmaji) → italiano.
import { looseRomaji, toHira, toRomaji } from './kana.js';
import { conjugate } from './conjugate.js';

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

// «ho mangiato», «mi sveglio», «loro vanno»: conta l'ultima parola.
const AUXILIARY = /^(?:(?:io|tu|lui|lei|noi|voi|loro|mi|ti|si|ci|vi|non|ho|hai|ha|abbiamo|avete|hanno|sono|sei|e|siamo|siete|sto|stai|sta|stiamo|state|stanno)\s+)+(?=\S)/;

/** Infiniti di cui `form` è una forma coniugata. data: docs/data/verbi.json */
export function infinitives(data, form) {
  const found = [];
  for (const [inf, [stem, model]] of Object.entries(data.verbi)) {
    if (form.length >= stem && form.startsWith(inf.slice(0, stem)) && data.sets[model].has(form.slice(stem))) found.push(inf);
  }
  return found;
}

const collator = new Intl.Collator('it');
/** Prima lettera dell'elenco: a-z, oppure # per cifre e altri simboli. */
export const initial = key => /^[a-z]/.test(key) ? key[0] : '#';
/** Filtri dell'elenco. Un'espressione ha più di una parola: «a casa mia», «d'accordo». */
const pos = re => s => re.test(s.pos);
/** Tipi di voce dell'elenco: «word» filtra la voce, «sense» i suoi significati. */
export const KINDS = {
  tutte: { label: 'Tutte' },
  parole: { label: 'Parole singole', word: w => !/[\s']/.test(w.key) },
  espressioni: { label: 'Espressioni', word: w => /[\s']/.test(w.key) },
  nomi: { label: 'Nomi', sense: pos(/^nome/) },
  verbi: { label: 'Verbi', sense: pos(/^verbo/) },
  aggettivi: { label: 'Aggettivi', sense: pos(/^aggettivo/) },
  avverbi: { label: 'Avverbi', sense: pos(/^avverbio/) },
  saluti: { label: 'Saluti ed esclamazioni', sense: pos(/^interiezione/) },
  numeri: { label: 'Numeri', sense: pos(/^numerale/) },
  grammatica: { label: 'Pronomi, particelle e altro', sense: pos(/^(pronome|preposizione|congiunzione|articolo|particella|determinante|ausiliare|contatore)/) },
};

/** [[argomento, [[gruppo, ["mela", "pesca|2", ...]], ...]], ...] → argomento → gruppo → voce → numero del significato (0 = qualsiasi). */
export function readTopics(data) {
  return new Map(data.map(([topic, groups]) => [topic, new Map(groups.map(([group, words]) =>
    [group, new Map(words.map(w => { const [it, n] = w.split('|'); return [it, +(n ?? 0)]; }))]))]));
}

/**
 * La traduzione da mostrare per una voce con i filtri dati, o undefined se la voce non li rispetta.
 * groups: mappe voce → significato fra cui cercare (assente = nessun filtro per argomento).
 */
export function pickTerm(w, terms, { kind = 'tutte', groups, level = 0 } = {}) {
  const k = KINDS[kind];
  if (k.word && !k.word(w)) return undefined;
  for (const g of groups ?? [null]) {
    if (g && !g.has(w.it)) continue;
    const n = g?.get(w.it) ?? 0;
    for (const s of n ? [w.senses[n - 1]] : w.senses) {
      if (k.sense && !k.sense(s)) continue;
      const hit = level ? s.terms.find(({ t }) => terms[t].jlpt === level) : s.terms[0];
      if (hit) return terms[hit.t];
    }
  }
  return undefined;
}

export function createDictionary(data, verbs = { modelli: [], verbi: {} }) {
  verbs = { ...verbs, sets: verbs.modelli.map(m => new Set(m.split('|'))) };
  const words = data.words.map(([it, senses], id) => ({
    id, it, key: fold(it),
    senses: senses.map(([p, note, ts]) => ({ pos: data.pos[p], note, terms: ts.map(([t, n]) => ({ t, note: n || '' })) })),
  }));
  const terms = data.terms.map(([ja, reading, accents, pron, attested, variants, info], id) => ({
    id, ja, reading, accents, pron: pron || reading, attested: !!attested, variants: variants || [], uses: [],
    jlpt: info?.j, register: info?.u ?? [], cls: info?.k,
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
    const spoken = exact.length ? q : q.replace(AUXILIARY, '');
    const verbs_ = infinitives(verbs, spoken).flatMap(v => [v, v.replace(/e$/, 'si')]).flatMap(v => byKey.get(v) ?? []);
    const base = exact.length || verbs_.length ? [] : baseForms(q).flatMap(f => byKey.get(f) ?? []);
    const prefix = [], inside = [];
    for (const w of words) {
      if (w.key === q) continue;
      if (w.key.startsWith(q)) prefix.push(w);
      else if (q.length > 2 && w.key.includes(' ' + q)) inside.push(w);
    }
    const len = (a, b) => a.key.length - b.key.length;
    let found = [...new Set([...exact, ...verbs_, ...base, ...prefix.sort(len), ...inside.sort(len)])];
    let typo = false;
    let hint = !exact.length && verbs_.length ? `«${query.trim()}» è una forma di «${verbs_[0].it}»` : base.length ? `Mostro la forma base di «${query.trim()}»` : '';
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

  // Forma coniugata giapponese (食べました, tabemashita) → verbo o aggettivo di partenza.
  let conjugated;
  function fromConjugated(query) {
    if (!conjugated) {
      conjugated = new Map();
      const add = (k, t, f) => conjugated.set(k, [...(conjugated.get(k) ?? []), { t, f }]);
      for (const t of terms) {
        if (!t.cls || t.accents.length > 1) continue;
        for (const f of conjugate(t)) {
          new Set([f.ja, f.reading]).forEach(k => add(k, t, f));
          add(looseRomaji(toRomaji(f.reading, f.pron)), t, f);
        }
      }
    }
    const q = query.trim().normalize('NFKC');
    return conjugated.get(JAPANESE.test(q) ? toHira(q) : looseRomaji(q)) ?? conjugated.get(q) ?? [];
  }

  let sorted;
  return {
    words, terms,
    /** Tutte le voci in ordine alfabetico. */
    get alphabetical() { return sorted ??= [...words].sort((a, b) => collator.compare(a.it, b.it)); },
    word: it => byKey.get(fold(it))?.find(w => w.it === it),
    search(query) {
      let terms = JAPANESE.test(query) || query.trim().length > 1 ? searchJapanese(query) : [];
      let hint = '';
      const exactJa = terms.some(t => t.plain === query.trim() || t.hira === toHira(query.trim()));
      if (!exactJa && query.trim().length > 1) {
        const from = fromConjugated(query).sort((a, b) => (b.t.jlpt ?? 0) - (a.t.jlpt ?? 0));
        // In rōmaji una coniugazione conta solo se non c'è già una parola che si legge così.
        if (from.length && (JAPANESE.test(query) || !terms.length)) {
          terms = [...new Set([...from.map(x => x.t), ...terms])];
          hint = `${from[0].f.ja}: ${from[0].f.name.toLowerCase()} di ${from[0].t.ja}`;
        }
      }
      if (JAPANESE.test(query)) return { words: [], hint, terms };
      const found = searchItalian(query);
      // «neko» è una parola giapponese valida, non un refuso italiano.
      return terms.length && (found.typo || (hint && !found.exact)) ? { words: [], hint, terms } : { ...found, terms };
    },
  };
}
