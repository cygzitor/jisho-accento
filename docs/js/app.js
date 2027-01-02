import { TYPES, accentType, pitchPattern, splitMorae, toRomaji } from './kana.js';
import { KINDS, createDictionary, initial, pickTerm, readTopics } from './search.js';
import { conjugate } from './conjugate.js';
import { annotated, furigana } from './furigana.js';
import { play, playUrl, saveVoice, playDevice, deviceVoices, voiceName, isRecorded, loadRecorded, preload } from './audio.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('jisho.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('jisho.' + k, JSON.stringify(v)); } catch { /* memoria non disponibile */ } },
};
const PAGE = 20, INDEX_PAGE = 150;
const EXAMPLES = ['ciao', 'grazie', 'acqua', 'mangiare', 'Giappone', 'ありがとう', 'sakura'];
const SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/></svg>';
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z"/></svg>';

let examples = { frasi: [], per: {} };
let usage = {}, usageOf = new Map(), termByJa = new Map();
let dict, view = [], shown = 0, page = PAGE;
const browse = { kind: 'tutte', topic: '', group: '', level: 0, letter: 'a', prefix: '' };
let topics = new Map();
let favorites = store.get('preferiti', []);
let recent = store.get('recenti', []);
const chosen = new Map(); // termine → variante di accento scelta

// ---------- Disegno dell'accento ----------

function pitchSvg(kana, accent, particle = true) {
  const morae = splitMorae(kana), n = morae.length;
  const cells = particle ? [...morae, 'が'] : morae;
  const W = 31, y = h => h ? 9 : 31;
  const pat = pitchPattern(n, accent), x = i => i * W + W / 2;
  const line = (a, b, c = '') => `<path${c} d="M${x(a)} ${y(pat[a])}L${x(b)} ${y(pat[b])}"/>`;
  let s = '';
  for (let i = 1; i < cells.length; i++) s += line(i - 1, i, i === n ? ' class="p"' : '');
  cells.forEach((m, i) => {
    const cls = i === n ? 'p' : i + 1 === accent ? 'drop' : '';
    s += `<circle class="${cls}" cx="${x(i)}" cy="${y(pat[i])}" r="${i === n ? 4.5 : 5.5}"/>`
      + `<text class="${i === n ? 'p' : ''}${m.length > 1 ? ' sm' : ''}" x="${x(i)}" y="62">${esc(m)}</text>`;
  });
  const w = cells.length * W;
  return `<svg width="${w}" height="68" viewBox="0 0 ${w} 68" aria-hidden="true">${s}</svg>`;
}

const accentsOf = t => chosen.has(t.id) ? [chosen.get(t.id)] : t.accents;
const phrasesOf = t => t.pron.split('/').map((kana, i) => ({ kana, accent: accentsOf(t)[i] }));

function pitchHtml(t) {
  const ks = t.reading.split('/'), acc = accentsOf(t);
  const alt = ks.map((k, i) => `${k}, accento ${acc[i]}`).join('; ');
  return `<div class="pitch" lang="ja" role="img" aria-label="${esc(alt)}">${ks.map((k, i) => pitchSvg(k, acc[i], ks.length === 1)).join('')}</div>`;
}

function kindHtml(t) {
  const acc = accentsOf(t);
  let out = '';
  if (acc.length === 1) {
    const type = TYPES[accentType(splitMorae(t.reading).length, acc[0])];
    out = `<b>${type.it}</b> <span lang="ja">${type.ja}</span> [${acc[0]}]`;
  }
  if (!t.attested) out += `${out ? ' · ' : ''}accento stimato`;
  const others = acc.length === 1 ? [t.accents[0], ...t.variants].filter(v => v !== acc[0]) : [];
  if (others.length) out += ' · anche ' + others.map(v => `<button type="button" data-variant="${v}">[${v}]</button>`).join(' ');
  return out;
}

const CLASSES = {
  godan: 'verbo godan (1º gruppo)', iku: 'verbo godan (1º gruppo)', aru: 'verbo godan (1º gruppo)', 'u-s': 'verbo godan (1º gruppo)',
  'aru-hon': 'verbo godan (1º gruppo)', ichidan: 'verbo ichidan (2º gruppo)', suru: 'verbo irregolare (する)', kuru: 'verbo irregolare (来る)',
  adj: 'aggettivo in -i',
};

/** Parola con la lettura in piccolo sopra i kanji. */
const rubyParts = parts => parts.map(([t, r]) => r ? `<ruby>${kanjiLinks(t)}<rt>${esc(r)}</rt></ruby>` : kanjiLinks(t)).join('');
const KANJI = /[㐀-鿿]/gu;
/** Ogni kanji porta alla sua scheda. */
const kanjiLinks = (s, cls = 'k') => esc(s).replace(KANJI, k => `<a class="${cls}" href="#kanji=${k}" title="Scheda del kanji ${k}">${k}</a>`);
const rubyHtml = (ja, reading) => rubyParts(furigana(ja, reading) ?? [[ja, '']]);

function infoHtml(t) {
  const tags = [
    t.jlpt && `<span class="tag jlpt" title="Livello indicativo dell’esame di giapponese">JLPT N${t.jlpt}</span>`,
    ...t.register.map(r => `<span class="tag">${esc(r)}</span>`),
    t.cls && `<span class="tag plain">${CLASSES[t.cls]}</span>`,
  ].filter(Boolean).join('');
  return tags && `<div class="tags">${tags}</div>`;
}

const formsOf = t => t.cls && accentsOf(t).length === 1 ? conjugate({ ...t, accents: accentsOf(t) }) : [];
const examplesOf = t => examples.per[t.plain] ?? [];

/** Coniugazione ed esempi: si disegnano solo quando si aprono. */
function moreHtml(t) {
  const n = examplesOf(t).length;
  return (formsOf(t).length ? '<details data-fill="forms"><summary>Coniugazione</summary></details>' : '')
    + (n ? `<details data-fill="examples"><summary>${n === 1 ? 'Frase di esempio' : 'Frasi di esempio'}</summary></details>` : '');
}

function formsHtml(t) {
  return `<div class="forms">${formsOf(t).map((f, i) => `<div><span>${f.name}</span>
    <b lang="ja">${rubyHtml(f.ja, f.reading)}</b>
    <button type="button" data-form="${i}" aria-label="Ascolta ${esc(f.ja)}">${SPEAKER}</button>
    <div class="pitch" lang="ja" role="img" aria-label="${esc(f.reading)}, accento ${f.accent}">${pitchSvg(f.reading, f.accent, false)}</div></div>`).join('')}</div>
    <p class="hint">L’accento delle forme è calcolato con le regole dello standard di Tokyo.</p>`;
}

function examplesHtml(t) {
  return examplesOf(t).map(i => {
    const [ja, it, id, by, idIt, byIt] = examples.frasi[i];
    const link = (n, user) => `<a href="https://tatoeba.org/it/sentences/show/${n}" target="_blank" rel="noopener">n. ${n}</a>${user && user !== '\\N' ? ` di ${esc(user)}` : ''}`;
    return `<div class="example"><button type="button" data-example="${i}" aria-label="Ascolta la frase">${SPEAKER}</button>
      <div><p lang="ja">${rubyParts(annotated(ja))}</p><p>${esc(it)}</p>
      <p class="credit">Tatoeba: ${link(id, by)}; ${link(idIt, byIt)}</p></div></div>`;
  }).join('');
}

// ---------- Uso: quale traduzione scegliere ----------

/** «四{よん}» → chiave; senza lettura vale il primo termine scritto così. */
const jaKey = s => s.replace('〜', '').replace(/\{(.*)\}/, '|$1');
const noteOf = it => typeof usage[it] === 'string' ? usage[usage[it]] : usage[it];
/** Segna i pezzi in giapponese, così si leggono e si scrivono con il carattere giusto. */
const mixed = s => esc(s).replace(/[〜぀-ヿ㐀-鿿々][〜぀-ヿ㐀-鿿々、。？…]*/g, '<span lang="ja">$&</span>');

function indexUsage() {
  for (const t of dict.terms) {
    for (const k of [t.plain, `${t.plain}|${t.hira}`]) if (!termByJa.has(k)) termByJa.set(k, t);
  }
  for (const [it, n] of Object.entries(usage)) {
    if (typeof n === 'string') continue;
    for (const [ja, text] of n.uso) {
      const t = termByJa.get(jaKey(ja));
      if (t) usageOf.set(t.id, [...(usageOf.get(t.id) ?? []), [it, text]]);
    }
  }
}

const useHtml = (t, it) => {
  const main = typeof usage[it] === 'string' ? usage[it] : it;
  const all = usageOf.get(t.id) ?? [];
  return it ? all.filter(([w]) => w === main).map(([, text]) => `<p class="use">${mixed(text)}</p>`).join('')
    : all.slice(0, 4).map(([w, text]) => `<p class="use"><button type="button" data-q="${esc(w)}">${esc(w)}</button> ${mixed(text)}</p>`).join('');
};

function usageHtml(it) {
  const n = noteOf(it);
  if (!n) return '';
  const rows = n.uso.map(([ja, text]) => {
    const t = termByJa.get(jaKey(ja));
    return t ? `<div class="example"><button type="button" data-use="${t.id}" aria-label="Ascolta ${esc(t.ja)}">${SPEAKER}</button>
      <div><p lang="ja">${rubyHtml(t.ja, t.reading)}</p><p>${mixed(text)}</p></div></div>` : '';
  }).join('');
  return `<div class="usage">${n.intro ? `<p>${mixed(n.intro)}</p>` : ''}
    <details><summary>Quale scegliere? Confronta ${n.uso.length} parole</summary>${rows}</details></div>`;
}

function termHtml(t, { note = '', particle = false, it = '' } = {}) {
  return `<div class="term" data-term="${t.id}" data-p="${+particle}">
    <div><div class="ja${t.ja.length > 7 ? ' long' : ''}" lang="ja">${rubyHtml(t.ja, t.reading)}</div>
      <div class="romaji">${esc(t.romaji)}${note ? ` · ${esc(note)}` : ''}</div>${infoHtml(t)}</div>
    <div>${pitchHtml(t)}<div class="kind">${kindHtml(t)}</div></div>
    <div class="play">
      <button type="button" class="main" data-play="1" aria-label="Ascolta ${esc(t.ja)}">${SPEAKER}Ascolta</button>
      <button type="button" data-play="0.6" aria-label="Ascolta ${esc(t.ja)} lentamente">Lento</button>
      ${particle ? `<button type="button" data-play="ga" aria-label="Ascolta ${esc(t.ja)} con la particella ga">+ <span lang="ja">が</span></button>` : ''}
      ${isRecorded(phrasesOf(t)) ? '' : '<span class="synthetic">voce sintetica</span>'}
    </div>${useHtml(t, it)}${moreHtml(t)}</div>`;
}

const canTakeGa = (t, pos) => /^nome|pronome/.test(pos) && t.accents.length === 1 && !/[のなにで]$/.test(t.ja) && !t.ja.startsWith('〜');

function wordHtml(w) {
  const on = favorites.includes(w.it);
  return `<article data-word="${esc(w.it)}"><header><h3>${esc(w.it)}</h3>
    <button type="button" class="star" aria-pressed="${on}" aria-label="Preferito: ${esc(w.it)}">${STAR}</button></header>${usageHtml(w.it)}
    ${w.senses.map(s => `<div class="sense"><p>${[s.pos && `<b>${esc(s.pos)}</b>`, esc(s.note)].filter(Boolean).join(' · ')}</p>
      ${s.terms.map(({ t, note }) => termHtml(dict.terms[t], { note, it: w.it, particle: canTakeGa(dict.terms[t], s.pos) })).join('')}</div>`).join('')}
  </article>`;
}

function reverseHtml(t) {
  const its = [...new Set(t.uses.map(u => dict.words[u.w].it))].slice(0, 12);
  const u = t.uses[0];
  const pos = u ? dict.words[u.w].senses[u.s].pos : '';
  return `<article>${termHtml(t, { particle: canTakeGa(t, pos) })}
    <div class="uses">${its.map(it => `<button type="button" data-q="${esc(it)}">${esc(it)}</button>`).join('')}</div></article>`;
}

// ---------- Scheda di un kanji ----------

let kanji, strokes, wordsWith, commonWords;
const GRADE = ['', '1ª elementare', '2ª elementare', '3ª elementare', '4ª elementare', '5ª elementare', '6ª elementare', 'scuole medie', 'scuole superiori'];

async function loadKanji() {
  const json = async f => { const r = await fetch(f); if (!r.ok) throw new Error(r.status); return r.json(); };
  const [info, drawings] = await Promise.all([json('data/kanji.json'), json('data/tratti.json').catch(() => ({}))]);
  wordsWith = new Map();
  for (const t of dict.terms) {
    if (t.uses.length) for (const k of new Set(t.ja.match(KANJI))) wordsWith.has(k) ? wordsWith.get(k).push(t) : wordsWith.set(k, [t]);
  }
  strokes = drawings;
  kanji = info;
}

/** I tratti si disegnano uno dopo l'altro; i numeri dicono l'ordine. */
function strokesHtml(k) {
  const ds = strokes[k];
  if (!ds) return `<div class="glyph" lang="ja">${k}</div>`;
  const nums = ds.map((d, i) => { const [, x, y] = d.match(/^M\s*([\d.]+)[\s,]+([\d.]+)/i); return `<text x="${Math.max(3, x - 5)}" y="${Math.max(7, y - 1)}">${i + 1}</text>`; });
  return `<div><svg class="strokes" viewBox="0 0 109 109" role="img" aria-label="Ordine dei ${ds.length} tratti di ${k}">
    <path class="grid" d="M54.5 2v105M2 54.5h105"/>${ds.map(d => `<path class="ghost" d="${d}"/>`).join('')}
    ${ds.map((d, i) => `<path class="ink" pathLength="1" style="animation-delay:${(i * .45).toFixed(2)}s" d="${d}"/>`).join('')}${nums.join('')}</svg>
    <button type="button" data-redraw>Rivedi i tratti</button></div>`;
}

function kanjiHtml(k) {
  const [meaning, on, kun, n, grade, jlpt, freq, radical, parts, similar] = kanji.kanji[k];
  const nameOf = p => kanji.kanji[p]?.[0] ?? kanji.parti[p] ?? '';
  const read = (label, rs) => rs.length ? `<dt>${label}</dt><dd>${rs.map(r => {
    const rare = r.endsWith('*'), s = r.replace('*', ''), [root, oku = ''] = s.replace(')', '').split('(');
    return `<span><b lang="ja">${esc(root)}${oku && `<i>${esc(oku)}</i>`}</b> ${esc(toRomaji(root + oku))}${rare ? ' (rara)' : ''}</span>`;
  }).join('')}</dd>` : '';
  const tile = p => { const inner = `<b lang="ja">${p}</b> ${esc(nameOf(p))}`; return kanji.kanji[p] && p !== k ? `<a href="#kanji=${p}">${inner}</a>` : `<span>${inner}</span>`; };
  return `<article class="kanji"><header><h3><span lang="ja">${k}</span> ${esc(meaning)}</h3></header>
    <div class="kanjigrid">${strokesHtml(k)}<div>
      <div class="tags">${[jlpt && `JLPT N${jlpt}`, `${n} ${n === 1 ? 'tratto' : 'tratti'}`, grade && `si studia: ${GRADE[grade]}`, freq && `${freq}º più usato nei giornali`]
        .filter(Boolean).map(x => `<span class="tag">${x}</span>`).join('')}</div>
      <dl>${read('Lettura cinese (on)', on)}${read('Lettura giapponese (kun)', kun)}
        ${radical ? `<dt>Radicale</dt><dd class="tiles">${tile(radical)}</dd>` : ''}
        ${parts.length ? `<dt>Parti</dt><dd class="tiles">${parts.map(tile).join('')}</dd>` : ''}
        ${similar.length ? `<dt>Da non confondere con</dt><dd class="tiles">${similar.map(tile).join('')}</dd>` : ''}</dl></div></div></article>`;
}

/** La voce italiana più comune per un termine: a parità o quasi, quella che sta in un argomento (mangiare, non cibarsi). */
function usualWord(t) {
  commonWords ??= new Set([...topics.values()].flatMap(gs => [...gs.values()].flatMap(g => [...g.keys()])));
  const score = u => u.rank - (commonWords.has(dict.words[u.w].it) ? 3 : 0);
  return dict.words[t.uses.reduce((a, b) => score(b) < score(a) ? b : a).w];
}

function renderKanji(k) {
  if (!kanji) {
    setView([], 'Carico la scheda…');
    loadKanji().then(() => { if (here.page === `#kanji=${k}` && !here.q) restore(); }, e => {
      console.error(e);
      if (here.page === `#kanji=${k}`) $('status').textContent = 'Non riesco a caricare la scheda. Controlla la connessione e riprova.';
    });
    return;
  }
  if (!kanji.kanji[k]) return setView([], `Non ho una scheda per «${k}».`);
  // Prima il kanji da solo, poi le parole più utili per chi studia.
  const words = [...wordsWith.get(k) ?? []].sort((a, b) => (b.ja === k) - (a.ja === k) || (b.jlpt || 0) - (a.jlpt || 0)
    || b.attested - a.attested || a.ja.length - b.ja.length || a.id - b.id);
  const n = words.length;
  setView([{ html: () => kanjiHtml(k) }, ...(n ? [{ title: n === 1 ? `Una parola con ${k}` : `${n.toLocaleString('it', { useGrouping: 'always' })} parole con ${k}` }] : []),
    ...words.map(t => ({ html: () => rowHtml(usualWord(t), t, t.ja) }))], '', 62);
}

// ---------- Viste ----------

function showMore() {
  const html = view.slice(shown, shown + page).map(v => v.title ? `<h2>${esc(v.title)}</h2>` : v.html()).join('');
  $('results').insertAdjacentHTML('beforeend', html);
  shown += page;
  $('more').hidden = shown >= view.length;
}

function setView(items, status, size = PAGE) {
  view = items; shown = 0; page = size;
  $('results').textContent = '';
  $('status').textContent = status;
  showMore();
}

function rowHtml(w, t, q = w.it) {
  return `<button type="button" class="row" data-q="${esc(q)}"><b>${esc(w.it)}</b>
    <span lang="ja">${esc(t.ja)}</span><span class="romaji">${esc(t.romaji)}</span></button>`;
}

/** I menu sopra l'elenco. Con un filtro attivo si parte da tutte le lettere. */
for (const id of ['topic', 'kind', 'level']) {
  $(id).addEventListener('change', e => {
    browse[id] = id === 'level' ? +e.target.value : e.target.value;
    if (id === 'topic') { browse.group = ''; $('groups').scrollLeft = 0; }
    browse.letter = '';
    renderIndex();
  });
}

const option = (value, label, on) => `<option value="${esc(value)}"${on ? ' selected' : ''}>${esc(label)}</option>`;

function renderIndex() {
  const num = n => n.toLocaleString('it', { useGrouping: 'always' });
  const pill = (attr, value, on, label, off) =>
    `<button type="button" data-${attr}="${esc(value)}" aria-pressed="${on}"${off ? ' disabled' : ''}>${esc(label)}</button>`;
  const topic = topics.get(browse.topic);
  if (!topic?.has(browse.group)) browse.group = '';
  const groups = topic && (browse.group ? [topic.get(browse.group)] : [...topic.values()]);
  const shownAs = new Map();
  for (const w of dict.alphabetical) {
    const t = pickTerm(w, dict.terms, { kind: browse.kind, groups, level: browse.level });
    if (t) shownAs.set(w, t);
  }
  const all = [...shownAs.keys()];
  const byLetter = new Map();
  for (const w of all) {
    const l = initial(w.key);
    byLetter.has(l) ? byLetter.get(l).push(w) : byLetter.set(l, [w]);
  }
  const few = all.length <= INDEX_PAGE; // con pochi risultati le lettere non servono
  if (few || !byLetter.has(browse.letter)) browse.letter = '';
  const inLetter = browse.letter ? byLetter.get(browse.letter) : all;
  const two = w => w.key.slice(0, 2).trim();
  // Le prime due lettere servono solo quando la lista è lunga.
  const prefixes = !/^[a-z]$/.test(browse.letter) || inLetter.length <= INDEX_PAGE ? []
    : [...new Set(inLetter.map(two))].filter(p => /^[a-z]{2}$/.test(p)).sort();
  if (!prefixes.includes(browse.prefix)) browse.prefix = '';
  const list = browse.prefix ? inLetter.filter(w => two(w) === browse.prefix) : inLetter;
  $('kind').innerHTML = Object.entries(KINDS).map(([k, { label }]) => option(k, label, k === browse.kind)).join('');
  $('topic').innerHTML = [option('', 'Tutti', !topic), ...[...topics.keys()].map(t => option(t, t, t === browse.topic))].join('');
  $('topic').closest('label').hidden = !topics.size;
  $('level').innerHTML = [[0, 'Tutti'], [5, 'N5 (base)'], [4, 'N4'], [3, 'N3'], [2, 'N2'], [1, 'N1 (avanzato)']]
    .map(([v, l]) => option(v, l, v === browse.level)).join('');
  $('groups').innerHTML = topic ? [pill('group', '', !browse.group, 'Tutto'), ...[...topic.keys()].map(g => pill('group', g, g === browse.group, g))].join('') : '';
  $('reset').hidden = browse.kind === 'tutte' && !topic && !browse.level;
  $('letters').innerHTML = few ? '' : [pill('letter', '', !browse.letter, 'Tutte'),
    ...[...'abcdefghijklmnopqrstuvwxyz', ...(dict.alphabetical.some(w => initial(w.key) === '#') ? ['#'] : [])]
      .map(l => pill('letter', l, l === browse.letter, l === '#' ? '0-9' : l.toUpperCase(), !byLetter.has(l)))].join('');
  $('prefixes').innerHTML = prefixes.length > 1
    ? [pill('prefix', '', !browse.prefix, 'Tutte'), ...prefixes.map(p => pill('prefix', p, p === browse.prefix, p[0].toUpperCase() + p[1]))].join('') : '';
  $('count').textContent = !all.length ? 'Nessuna voce con questi filtri. Prova a toglierne uno.'
    : `${num(list.length)} ${list.length === 1 ? 'voce' : 'voci'}${list.length < all.length ? ` su ${num(all.length)}` : ''}. Tocca una voce per vedere l’accento e ascoltarla.`;
  setView(list.map(w => ({ html: () => rowHtml(w, shownAs.get(w)) })), '', INDEX_PAGE);
}

function render() {
  if (!dict) return;
  if (!dict) return;
  const q = here.q, favs = !q && here.page === '#preferiti';
  const index = !q && here.page === '#elenco';
  const k = !q && kanjiOf(here.page);
  $('clear').hidden = !$('q').value;
  document.body.classList.toggle('searching', !!(q || favs || index || k));
  const back = (q || k) && backLabel(here.from);
  $('back').hidden = !back;
  $('back').textContent = back ? `← ${back}` : '';
  $('index').hidden = !index;
  $('results').classList.toggle('rows', !!(index || k));
  if (index) return renderIndex();
  if (k) return renderKanji(k);
  if (favs) {
    const ws = favorites.map(f => dict.word(f)).filter(Boolean);
    return setView(ws.map(w => ({ html: () => wordHtml(w) })),
      ws.length ? '' : 'Nessun preferito. Tocca la stella accanto a una parola per ritrovarla qui.');
  }
  if (!q) return setView([], '');
  const r = dict.search(q);
  const it = r.words.map(w => ({ html: () => wordHtml(w) }));
  const ja = r.terms.slice(0, it.length ? 10 : 200).map(t => ({ html: () => reverseHtml(t) }));
  // Una parola italiana esatta vince; altrimenti «neko» è più probabilmente rōmaji.
  const title = { title: `In giapponese si legge «${q}»` };
  if ([...q].length === 1 && q.match(KANJI)) ja.unshift({ html: () => `<p class="tokanji"><a href="#kanji=${q}">Scheda del kanji ${q}</a>: tratti, letture e parole</p>` });
  const items = !it.length ? ja : !ja.length ? it
    : r.exact ? [...it.slice(0, 6), title, ...ja, ...(it.length > 6 ? [{ title: 'Altre voci italiane' }, ...it.slice(6)] : [])]
      : [...ja, { title: 'Voci italiane' }, ...it];
  setView(items, items.length ? r.hint : `Nessun risultato per «${q}». Prova con il singolare, l’infinito o un sinonimo.`);
}

function chips() {
  const list = recent.length ? recent : EXAMPLES;
  $('chips').innerHTML = `<span>${recent.length ? 'Recenti' : 'Prova'}</span>`
    + list.slice(0, 7).map(w => `<button type="button" data-q="${esc(w)}">${esc(w)}</button>`).join('');
}

function remember() {
  const q = $('q').value.trim();
  if (q.length < 2 || !view.length) return;
  recent = [q, ...recent.filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 7);
  store.set('recenti', recent);
  chips();
}

// ---------- Navigazione ----------

/** Dove siamo: {page, q, from: {page, q}} più, per tornarci, {y, shown, open, browse}. Ogni pagina è una voce della cronologia. */
let here = readHash();
let saving;

const kanjiOf = page => /^#kanji=(.)$/u.exec(page)?.[1];

function readHash() {
  const [, q] = location.hash.match(/^#cerca=(.*)/) ?? [];
  if (q === undefined) {
    let page = location.hash || '#inizio';
    try { page = decodeURIComponent(page); } catch { page = '#inizio'; }
    return { page, q: '' };
  }
  try { return { page: '#inizio', q: decodeURIComponent(q).trim(), done: true }; } catch { return { page: '#inizio', q: '' }; }
}

const backLabel = from => !from ? '' : from.q ? `Torna a «${from.q}»`
  : kanjiOf(from.page) ? `Torna al kanji ${kanjiOf(from.page)}`
  : { '#elenco': 'Torna all’elenco', '#preferiti': 'Torna ai preferiti' }[from.page] ?? '';

/** Safari rifiuta troppi cambi di cronologia in pochi secondi: in quel caso si naviga lo stesso. */
function put(method) {
  try { history[method](here, '', here.q ? `#cerca=${encodeURIComponent(here.q)}` : here.page); } catch (e) { console.warn(e); }
}

const mainTop = () => document.querySelector('main').offsetTop; // l'intestazione cambia altezza con le parole recenti
const openables = () => [...$('results').querySelectorAll('details')];

/** Annota nella cronologia il punto esatto della pagina. */
function savePlace() {
  clearTimeout(saving);
  if (!dict) return;
  Object.assign(here, {
    y: scrollY && scrollY - mainTop(), shown, browse: { ...browse },
    open: openables().flatMap((d, i) => d.open ? [i] : []),
  });
  put('replaceState');
}
const savePlaceSoon = () => { clearTimeout(saving); saving = setTimeout(savePlace, 250); };

/** Ridisegna la pagina com'era quando la si è lasciata. */
function restore() {
  clearTimeout(saving);
  $('q').value = here.q;
  Object.assign(browse, here.browse);
  render();
  if (!dict) return;
  while (shown < (here.shown ?? 0) && shown < view.length) showMore();
  const all = openables();
  for (const i of here.open ?? []) if (all[i]) { all[i].open = true; fill(all[i]); }
  document.querySelectorAll('#index .letters [aria-pressed=true]').forEach(b => { b.parentElement.scrollLeft = b.offsetLeft - 60; });
  if (here.y === undefined && here.page === '#guida' && !here.q) $('guida').scrollIntoView();
  else scrollTo(0, here.y ? here.y + mainTop() : 0);
}

/** Apre un'altra pagina, da cui si può tornare indietro. */
function go(page, q = '', done = true) {
  savePlace();
  if (q !== here.q || page !== here.page) {
    here = { page, q, done, from: { page: here.page, q: here.q } };
    put('pushState');
  }
}

function search(q) {
  clearTimeout(timer);
  $('q').value = q;
  go(here.page, q);
  render(); remember();
  scrollTo(0, 0);
}

/** Mentre si scrive, le lettere della stessa ricerca non riempiono la cronologia. */
function typed() {
  clearTimeout(timer);
  const q = $('q').value.trim();
  if (q === here.q) { $('clear').hidden = !$('q').value; return; }
  if (!q || !here.q || here.done) go(here.page, q, false);
  else { here = { page: here.page, q, done: false, from: here.from }; put('replaceState'); }
  render();
}

// ---------- Audio ----------

async function listen(btn, phrases, text, speed, url) {
  document.querySelectorAll('button.on').forEach(b => b.classList.remove('on'));
  document.querySelectorAll('.error').forEach(x => x.remove());
  btn.classList.add('on');
  try {
    const device = $('voice').value;
    await (device ? playDevice(text, device, speed) : url ? playUrl(url) : play(phrases, speed));
  } catch (e) {
    console.error(e);
    btn.insertAdjacentHTML('afterend', `<span class="error" role="alert">Audio non riuscito (${esc(e.name)}: ${esc(e.message)}). Riprova.</span>`);
  }
  btn.classList.remove('on');
}

const withGa = phrases => phrases.map((p, i) => i === phrases.length - 1 ? { ...p, kana: p.kana + 'ガ' } : p);

function fillVoices() {
  const vs = deviceVoices();
  $('voicebox').hidden = !vs.length;
  const saved = store.get('voce', '');
  $('voice').innerHTML = '<option value="">Accento preciso (Kyushu Sora)</option>'
    + vs.map(v => `<option value="${esc(v.voiceURI)}">Dispositivo: ${esc(voiceName(v))}</option>`).join('');
  $('voice').value = vs.some(v => v.voiceURI === saved) ? saved : '';
}

// ---------- Eventi ----------

// «toggle» non risale il documento: si ascolta in fase di cattura.
function fill(d) {
  const t = d.dataset?.fill && dict.terms[d.closest('.term').dataset.term];
  if (!t || !d.open || d.children.length > 1) return;
  d.insertAdjacentHTML('beforeend', d.dataset.fill === 'forms' ? formsHtml(t) : examplesHtml(t));
}
document.addEventListener('toggle', e => { fill(e.target); savePlaceSoon(); }, true);

let timer;
$('q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(typed, 120); });
$('form').addEventListener('submit', e => { e.preventDefault(); typed(); here.done = true; savePlace(); remember(); $('q').blur(); });
$('clear').addEventListener('click', () => { $('q').value = ''; typed(); scrollTo(0, 0); $('q').focus(); });
$('more').addEventListener('click', () => { showMore(); savePlaceSoon(); });
$('back').addEventListener('click', () => history.back());
$('voice').addEventListener('change', () => store.set('voce', $('voice').value));
history.scrollRestoration = 'manual';
addEventListener('popstate', e => { clearTimeout(timer); here = e.state ?? readHash(); restore(); });
addEventListener('scroll', savePlaceSoon, { passive: true });
addEventListener('pagehide', savePlace);
// I link interni (barra e kanji) escono dalla ricerca anche quando l'hash non cambia.
document.addEventListener('click', e => {
  const a = e.target.closest('a[href^="#"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  clearTimeout(timer);
  $('q').value = '';
  go(a.getAttribute('href'));
  render();
  if (a.hash === '#guida') $('guida').scrollIntoView(); else scrollTo(0, 0);
});
addEventListener('keydown', e => {
  if (e.key === '/' && !e.target.closest('input, select')) { e.preventDefault(); $('q').focus(); }
});
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const row = b.closest('.term'), t = row && dict.terms[row.dataset.term];
  if ('redraw' in b.dataset) { const s = b.previousElementSibling; s.replaceWith(s.cloneNode(true)); }
  else if (b.dataset.play) {
    const ga = b.dataset.play === 'ga';
    const ph = phrasesOf(t);
    remember();
    listen(b, ga ? withGa(ph) : ph, t.plain + (ga ? 'が' : ''), ga ? 1 : +b.dataset.play);
  } else if (b.dataset.use) {
    const u = dict.terms[b.dataset.use];
    listen(b, phrasesOf(u), u.plain, 1);
  } else if (b.dataset.form) {
    const f = formsOf(t)[b.dataset.form];
    listen(b, [{ kana: f.pron, accent: f.accent }], f.ja, 1);
  } else if (b.dataset.example) {
    const [ja, , id] = examples.frasi[b.dataset.example];
    listen(b, null, annotated(ja).map(p => p[0]).join(''), 1, `audio/frasi/${id}.mp3`);
  } else if (b.dataset.variant) {
    chosen.set(t.id, +b.dataset.variant);
    document.querySelectorAll(`.term[data-term="${t.id}"]`).forEach(r => {
      r.querySelector('.pitch').outerHTML = pitchHtml(t);
      r.querySelector('.kind').innerHTML = kindHtml(t);
      const forms = r.querySelector('[data-fill=forms]');
      if (forms) { const open = forms.open; forms.outerHTML = `<details data-fill="forms"${open ? ' open' : ''}><summary>Coniugazione</summary>${open ? formsHtml(t) : ''}</details>`; }
    });
  } else if (b.dataset.q) search(b.dataset.q);
  else if (b.closest('#index')) {
    const group = b.parentElement.id;
    if (b.id === 'reset') { Object.assign(browse, { kind: 'tutte', topic: '', group: '', level: 0, letter: 'a', prefix: '' }); renderIndex(); $('topic').focus(); return; }
    if ('group' in b.dataset) { browse.group = b.dataset.group; browse.letter = ''; }
    else if ('letter' in b.dataset) { browse.letter = b.dataset.letter; browse.prefix = ''; $('prefixes').scrollLeft = 0; }
    else browse.prefix = b.dataset.prefix;
    renderIndex();
    $(group).querySelector('[aria-pressed=true]')?.focus({ preventScroll: true }); // i pulsanti sono stati ridisegnati
  }
  else if (b.dataset.tile) {
    const [kana, accent, text] = b.dataset.tile.split('|');
    listen(b, [{ kana, accent: +accent }], text, 1);
  } else if (b.classList.contains('star')) {
    const w = b.closest('article').dataset.word;
    const on = !favorites.includes(w);
    favorites = on ? [w, ...favorites] : favorites.filter(x => x !== w);
    store.set('preferiti', favorites);
    b.setAttribute('aria-pressed', on);
    if (on) saveVoice(dict.word(w).senses.flatMap(s => s.terms.map(x => phrasesOf(dict.terms[x.t]))));
  }
});

// ---------- Avvio ----------

$('triadgrid').innerHTML = [['箸', 1, 'bacchette'], ['橋', 2, 'ponte'], ['端', 0, 'bordo']].map(([ja, a, it]) =>
  `<button type="button" class="tile" data-tile="ハシガ|${a}|${ja}が" aria-label="Ascolta ${ja}が, ${it}">
    <span class="ja" lang="ja">${ja}</span><strong>${it}</strong><span class="pitch" lang="ja">${pitchSvg('はし', a)}</span></button>`).join('');
$('types').innerHTML = [['heiban', 'さくら', 0, 'ciliegio'], ['atamadaka', 'いのち', 1, 'vita'], ['nakadaka', 'たまご', 2, 'uovo'], ['odaka', 'おとこ', 3, 'uomo']]
  .map(([k, kana, a, it]) => `<div><div class="pitch" lang="ja">${pitchSvg(kana, a)}</div>
    <h3>${TYPES[k].it} <span lang="ja">${TYPES[k].ja}</span> [${a}]</h3><p>${TYPES[k].desc} Esempio: «${it}».</p></div>`).join('');
chips();
fillVoices();
globalThis.speechSynthesis?.addEventListener?.('voiceschanged', fillVoices);

try {
  const json = f => fetch(f).then(r => r.ok ? r.json() : undefined).catch(() => undefined);
  const [res, verbs, ex, uso, arg] = await Promise.all([fetch('data/dizionario.json'), json('data/verbi.json'), json('data/esempi.json'), json('data/uso.json'), json('data/argomenti.json'), loadRecorded().catch(() => {})]);
  examples = ex ?? examples;
  if (!res.ok) throw new Error(res.status);
  dict = createDictionary(await res.json(), verbs);
  usage = uso ?? usage;
  indexUsage();
  topics = readTopics(arg ?? []);
  $('status').textContent = '';
  here = history.state ?? here;
  const q = $('q').value.trim(); // scritto mentre il dizionario si caricava
  restore();
  if (q && q !== here.q) { $('q').value = q; typed(); }
  setTimeout(() => preload().catch(() => {}), 300);
} catch (e) {
  console.error(e);
  $('status').textContent = 'Non riesco a caricare il dizionario. Ricarica la pagina.';
}

// Dopo la prima visita il sito si apre anche senza connessione.
if (location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => {});
