import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { splitMorae, toRomaji, pitchPattern, accentType, looseRomaji } from '../docs/js/kana.js';
import { createEngine, buildLabels } from '../docs/js/synth.js';
import { createDictionary, baseForms, oneEdit, initial, KINDS, pickTerm, readTopics } from '../docs/js/search.js';
import { conjugate } from '../docs/js/conjugate.js';
import { annotated, furigana } from '../docs/js/furigana.js';
import { polish, toWav, voiceId, uniqueVoices } from '../docs/js/audio.js';

const read = p => fs.readFileSync(new URL('../docs/' + p, import.meta.url));
const dict = createDictionary(JSON.parse(read('data/dizionario.json')), JSON.parse(read('data/verbi.json')));
const engine = await createEngine(read('audio/synth.wasm'), read('audio/mei_normal.htsvoice'));
const first = it => { const t = dict.terms[dict.search(it).words[0].senses[0].terms[0].t]; return [t.ja, t.reading, t.accents.join()]; };

/** Intonazione media (Hz) di ogni mora. */
function moraPitch(kana, accent) {
  const { pitch, durations, owners } = engine.render([{ kana, accent }]);
  const acc = [];
  let t = 0;
  owners.forEach((o, i) => {
    for (let f = t; f < t + durations[i]; f++) if (o) (acc[o[1]] ??= []).push(pitch[f]);
    t += durations[i];
  });
  return acc.map(a => a.reduce((x, y) => x + y) / a.length);
}
/** Correlazione del segnale con sé stesso ritardato di un periodo a hz. */
function periodicity(x, at, sr, hz) {
  const lag = Math.round(sr / hz), W = 1400;
  let xy = 0, xx = 0, yy = 0;
  for (let i = at; i < at + W; i++) { xy += x[i] * x[i + lag]; xx += x[i] ** 2; yy += x[i + lag] ** 2; }
  return xx / W < 1e-3 ? null : xy / Math.sqrt(xx * yy);
}

test('divisione in more', () => {
  assert.deepEqual(splitMorae('きょうと'), ['きょ', 'う', 'と']);
  assert.deepEqual(splitMorae('ガッコウ'), ['ガ', 'ッ', 'コ', 'ウ']);
});

test('rōmaji', () => {
  assert.equal(toRomaji('がっこう', 'ガッコー'), 'gakkō');
  assert.equal(toRomaji('おもう', 'オモウ'), 'omou');
  assert.equal(toRomaji('せんせい', 'センセー'), 'sensei');
  assert.equal(toRomaji('きんえん', 'キンエン'), "kin'en");
  assert.equal(toRomaji('まっちゃ', 'マッチャ'), 'matcha');
  assert.equal(toRomaji('こんにちは', 'コンニチワ'), 'konnichiwa');
  assert.equal(looseRomaji('toukyou'), looseRomaji('Tōkyō'));
});

test('schemi di altezza', () => {
  assert.deepEqual(pitchPattern(2, 0), [0, 1, 1]);
  assert.deepEqual(pitchPattern(2, 1), [1, 0, 0]);
  assert.deepEqual(pitchPattern(2, 2), [0, 1, 0]);
  assert.deepEqual(pitchPattern(4, 3), [0, 1, 1, 0, 0]);
  assert.equal(accentType(1, 1), 'atamadaka');
  assert.equal(accentType(2, 2), 'odaka');
  assert.equal(accentType(4, 3), 'nakadaka');
});

test('le etichette hanno la struttura di Open JTalk', () => {
  // Riferimento: pyopenjtalk per 橋を渡る, campi A/E/F/G/I/K.
  const { labels: l } = buildLabels([{ kana: 'ハシヲ', accent: 2 }, { kana: 'ワタル', accent: 0 }]);
  assert.match(l[1], /^xx\^sil-h\+a=sh\/A:-1\+1\+3\/.*\/F:3_2#0_0@1_2\|1_6\/G:3_3%0_0_1\/H:xx_xx\/I:2-6@1\+1&1-2\|1\+6\/J:xx_xx\/K:1\+2-6$/);
  assert.match(l.at(-2), /^a\^r-u\+sil=xx\/A:0\+3\+1\/.*\/E:3_2!0_0-1\/F:3_3#0_0@2_1\|4_3\/G:xx_xx%xx_xx_xx\//);
});

test("l'intonazione segue l'accento richiesto", () => {
  // Per ogni schema: ogni mora alta sta sopra ogni mora bassa.
  for (const [kana, n] of [['ハシガ', 3], ['ミズ', 2], ['ガッコー', 4], ['タベモノガ', 5]])
    for (let accent = 0; accent <= n; accent++) {
      const p = moraPitch(kana, accent), hl = pitchPattern(n, accent);
      const high = p.filter((_, i) => hl[i]), low = p.filter((_, i) => !hl[i]);
      assert.ok(!low.length || Math.min(...high) > Math.max(...low) * 1.1, `${kana} ${accent}: ${p.map(Math.round)}`);
    }
});

test("l'onda sonora ha davvero quell'intonazione", () => {
  for (const accent of [0, 1, 2]) {
    const { samples, pitch } = engine.render([{ kana: 'ナマエガ', accent }]);
    const hop = samples.length / pitch.length, good = [];
    for (let f = 0; f < pitch.length - 15; f += 3) {
      // Dove il tono cambia in fretta il periodo non è definito: solo tratti stabili.
      const win = pitch.slice(f, f + 10);
      if (Math.max(...win) / Math.min(...win) > 1.05) continue;
      const right = periodicity(samples, Math.round(f * hop), engine.sampleRate, pitch[f]);
      if (right !== null) good.push(right > 0.8 && right > periodicity(samples, Math.round(f * hop), engine.sampleRate, pitch[f] * 1.25));
    }
    const share = good.filter(Boolean).length / good.length;
    assert.ok(good.length > 8 && share > 0.8, `accento ${accent}: ${share} su ${good.length}`);
  }
});

test('ogni termine del dizionario è pronunciabile', () => {
  const unknown = new Set();
  for (const t of dict.terms) {
    const p = t.pron.split('/'), r = t.reading.split('/');
    assert.equal(p.length, t.accents.length, t.ja);
    p.forEach((k, i) => {
      assert.equal(splitMorae(k).length, splitMorae(r[i]).length, t.ja);
      assert.ok(t.accents[i] <= splitMorae(k).length, t.ja);
    });
    // «NaN» o «undefined» nelle etichette = mora sconosciuta
    const bad = toRomaji(t.reading, t.pron).match(/[^a-zāīūēō' ]/);
    if (bad) unknown.add(t.ja);
  }
  assert.deepEqual([...unknown].slice(0, 20), []);
});

test('ricerca', () => {
  assert.deepEqual(first('gatto'), ['猫', 'ねこ', '1']);
  assert.deepEqual(first('il gatto'), ['猫', 'ねこ', '1']);
  assert.deepEqual(first("l'acqua"), ['水', 'みず', '0']);
  assert.deepEqual(first('gatti'), ['猫', 'ねこ', '1']);
  assert.deepEqual(first('perche'), ['なぜ', 'なぜ', '1']);
  assert.match(dict.search('formagio').hint, /Forse cercavi/);
  assert.equal(dict.search('formagio').words[0].it, 'formaggio');
  for (const q of ['猫', 'ねこ', 'neko', 'ネコ']) assert.ok(dict.search(q).terms.slice(0, 2).some(t => t.ja === '猫'), q);
  assert.equal(dict.search('neko').hint, '');
  assert.equal(dict.search('toukyou').terms[0].ja, '東京');
  assert.equal(dict.search('zzzzqq').words.length, 0);
  assert.ok(baseForms('amiche').includes('amica'));
  assert.ok(oneEdit('csaa', 'casa') && !oneEdit('cane', 'gatto'));
});

test('il file WAV è valido e non è muto', async () => {
  const s = polish(engine.render([{ kana: 'ネコ', accent: 1 }]).samples, engine.sampleRate);
  const v = new DataView(await toWav(s, engine.sampleRate).arrayBuffer());
  assert.equal(v.getUint32(0), 0x52494646);
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.byteLength, 44 + v.getUint32(40, true));
  let peak = 0;
  for (let i = 44; i < v.byteLength; i += 2) peak = Math.max(peak, Math.abs(v.getInt16(i, true)));
  assert.ok(peak > 27000 && peak < 28500, String(peak));
});

test('registrazioni: elenco, file e nomi coincidono', () => {
  const ids = [...new Uint32Array(new Uint8Array(read('audio/voce.bin')).buffer)].map(n => n.toString(16).padStart(8, '0'));
  const files = fs.readdirSync(new URL('../docs/audio/voce/', import.meta.url));
  const names = new Set(files);
  assert.equal(files.length, ids.length);
  assert.deepEqual(ids.filter(i => !names.has(i + '.mp3')), []);
  const has = new Set(ids);
  const covered = it => dict.search(it).words[0].senses[0].terms.slice(0, 1).every(({ t }) => {
    const x = dict.terms[t];
    return has.has(voiceId(x.pron.split('/').map((kana, i) => ({ kana, accent: x.accents[i] }))));
  });
  for (const it of ['gatto', 'acqua', 'mangiare', 'ciao', 'grazie', 'scuola', 'buon compleanno', 'caffè']) assert.ok(covered(it), it);
});

test("l'elenco contiene ogni voce una volta sola", () => {
  const list = dict.alphabetical;
  assert.equal(new Set(list).size, dict.words.length);
  const letters = new Set(list.map(w => initial(w.key)));
  assert.deepEqual([...letters].filter(l => !/^[a-z#]$/.test(l)), []);
  assert.equal(list.filter(KINDS.parole.word).length + list.filter(KINDS.espressioni.word).length, list.length);
  // Toccando una riga, la ricerca deve mostrare proprio quella voce per prima.
  const sample = list.filter((_, i) => i % 97 === 0);
  const missed = sample.filter(w => dict.search(w.it).words[0]?.it !== w.it).map(w => w.it);
  assert.deepEqual(missed, []);
});

test('i filtri dell\'elenco: argomenti validi e combinabili con tipo e livello', () => {
  const data = JSON.parse(read('data/argomenti.json'));
  const byName = new Map(dict.words.map(w => [w.it, w]));
  const bad = [];
  for (const [, groups] of data) for (const [group, words] of groups) {
    const names = words.map(w => w.split('|')[0]);
    assert.equal(new Set(names).size, names.length, group);
    for (const w of words) {
      const [it, n] = w.split('|');
      if (!byName.has(it) || (n && !byName.get(it).senses[n - 1])) bad.push(`${group}: ${w}`);
    }
  }
  assert.deepEqual(bad, []);
  const topics = readTopics(data);
  const show = (it, f) => pickTerm(byName.get(it), dict.terms, f)?.ja;
  const fruit = [topics.get('Cibo e bevande').get('Frutta')];
  const food = [...topics.get('Cibo e bevande').values()];
  assert.equal(show('pesca', { groups: fruit }), '桃');
  assert.equal(show('mangiare', { groups: food, kind: 'verbi', level: 5 }), '食べる');
  assert.equal(show('mela', { groups: food, kind: 'verbi' }), undefined);
  assert.equal(show('mela', { groups: fruit, level: 1 }), undefined);
  assert.equal(show('treno', { groups: food }), undefined);
});

const verb = (ja, reading, pron, accent, cls) => Object.fromEntries(
  conjugate({ ja, reading, pron, accents: [accent], cls }).map(f => [f.name, `${f.ja} ${f.reading} ${f.accent}`]));

test('coniugazione con accento', () => {
  const taberu = verb('食べる', 'たべる', 'タベル', 2, 'ichidan');
  assert.equal(taberu.Cortese, '食べます たべます 3');
  assert.equal(taberu.Passata, '食べた たべた 1');
  assert.equal(taberu.Negativa, '食べない たべない 2');
  const iku = verb('行く', 'いく', 'イク', 0, 'iku');
  assert.equal(iku.Passata, '行った いった 0');
  assert.equal(iku['Cortese negativa'], '行きません いきません 4');
  assert.equal(verb('見る', 'みる', 'ミル', 1, 'ichidan').Passata, '見た みた 1');
  assert.equal(verb('帰る', 'かえる', 'カエル', 1, 'godan').Passata, '帰った かえった 1');
  assert.equal(verb('来る', 'くる', 'クル', 1, 'kuru').Negativa, '来ない こない 1');
  assert.equal(verb('いい', 'いい', 'イー', 1, 'adj').Passata, 'よかった よかった 1');
  assert.equal(verb('ある', 'ある', 'アル', 1, 'aru').Negativa, 'ない ない 1');
  assert.equal(verb('勉強する', 'べんきょうする', 'ベンキョースル', 0, 'suru').Cortese, '勉強します べんきょうします 6');
});

test('ogni coniugazione del dizionario è ben formata', () => {
  let n = 0;
  for (const t of dict.terms.filter(t => t.cls && t.accents.length === 1)) {
    for (const f of conjugate(t)) {
      n++;
      const size = splitMorae(f.reading).length;
      assert.equal(splitMorae(f.pron).length, size, `${t.ja} ${f.name}: ${f.reading} / ${f.pron}`);
      assert.ok(f.accent >= 0 && f.accent <= size, `${t.ja} ${f.name} ${f.accent}`);
      assert.ok(!/undefined|NaN/.test(f.ja + f.reading), t.ja);
    }
  }
  assert.ok(n > 20000);
});

test('le forme coniugate portano alla forma base', () => {
  const first = q => dict.search(q).words[0]?.it;
  for (const [q, it] of [['mangio', 'mangiare'], ['ho mangiato', 'mangiare'], ['andato', 'andare'], ['sono andato', 'andare'], ['vorrei', 'volere'],
    ['bevuto', 'bere'], ['capisco', 'capire'], ['dicevano', 'dire']]) assert.equal(first(q), it, q);
  // «scritto» è anche una voce: resta prima, ma il verbo è subito dopo.
  assert.ok(dict.search('scritto').words.slice(0, 3).some(w => w.it === 'scrivere'));
  assert.equal(dict.search('食べました').terms[0].ja, '食べる');
  assert.equal(dict.search('tabemashita').terms[0].ja, '食べる');
  assert.equal(dict.search('neko').terms[0].reading, 'ねこ');
});

test('informazioni e lettura sopra i kanji', () => {
  const t = (ja, r) => dict.terms.find(t => t.ja === ja && t.reading === r);
  assert.equal(t('猫', 'ねこ').jlpt, 5);
  assert.ok(t('召し上がる', 'めしあがる').register.includes('onorifico'));
  assert.deepEqual(furigana('食べ物', 'たべもの'), [['食', 'た'], ['べ', ''], ['物', 'もの']]);
  assert.equal(furigana('ねこ', 'ねこ'), null);
  const bad = dict.terms.filter(t => /[一-鿿]/.test(t.ja) && !furigana(t.ja, t.reading));
  assert.ok(bad.length < dict.terms.length * 0.01, `${bad.length}: ${bad.slice(0, 10).map(t => t.ja + t.reading)}`);
});

test('frasi di esempio: ben formate e legate a parole del dizionario', () => {
  const ex = JSON.parse(read('data/esempi.json'));
  const plain = new Set(dict.terms.map(t => t.plain));
  assert.ok(Object.keys(ex.per).length > 4000);
  for (const [w, list] of Object.entries(ex.per)) {
    assert.ok(plain.has(w), w);
    for (const i of list) assert.ok(ex.frasi[i], w);
  }
  for (const [ja] of ex.frasi) {
    const text = annotated(ja).map(p => p[0]).join('');
    assert.equal(text, ja.replace(/\[[^\]]*\]/g, ''));
  }
  const files = new Set(fs.readdirSync(new URL('../docs/audio/frasi/', import.meta.url)));
  assert.deepEqual(ex.frasi.filter(f => !files.has(f[2] + '.mp3')).map(f => f[2]), []);
});

test('voci del dispositivo: niente doppioni, resta la migliore', () => {
  const v = (name, voiceURI) => ({ name, voiceURI });
  const uris = list => uniqueVoices(list).map(x => x.voiceURI);
  assert.deepEqual(uris([v('Kyoko', 'k'), v('Kyoko', 'k')]), ['k']);
  assert.deepEqual(uris([v('Kyoko', 'x.compact.Kyoko'), v('Kyoko', 'x.enhanced.Kyoko'), v('Otoya', 'o')]), ['x.enhanced.Kyoko', 'o']);
  assert.deepEqual(uris([v('Kyoko (Enhanced)', 'b'), v('Kyoko', 'a')]), ['b']);
});

test("spiegazioni d'uso: ogni parola esiste e si può ascoltare", () => {
  const uso = JSON.parse(read('data/uso.json'));
  const words = new Set(dict.words.map(w => w.it));
  const keys = new Set(dict.terms.flatMap(t => [t.plain, `${t.plain}|${t.hira}`]));
  for (const [it, n] of Object.entries(uso)) {
    assert.ok(words.has(it), it);
    if (typeof n === 'string') { assert.ok(uso[n]?.uso, `${it} → ${n}`); continue; }
    assert.ok(n.uso.length > 0, it);
    assert.equal(new Set(n.uso.map(u => u[0])).size, n.uso.length, it);
    for (const [ja, text] of n.uso) {
      assert.ok(keys.has(ja.replace('〜', '').replace(/\{(.*)\}/, '|$1')), `${it}: ${ja}`);
      assert.ok(text.length > 3, `${it}: ${ja}`);
    }
  }
});

test('ogni kanji del dizionario ha una scheda completa', () => {
  const { kanji, parti } = JSON.parse(read('data/kanji.json')), strokes = JSON.parse(read('data/tratti.json'));
  const used = new Set(dict.terms.flatMap(t => t.ja.match(/[㐀-鿿]/gu) ?? []));
  const bad = [...used].filter(k => {
    const [meaning, on, kun, n, , , , radical, parts] = kanji[k] ?? [];
    return !meaning || !(on.length + kun.length) || !n || !radical || parts.some(p => !kanji[p] && !parti[p]);
  });
  assert.deepEqual(bad, []);
  assert.ok([...used].filter(k => !strokes[k]).length < 15);
  assert.equal(strokes['語'].length, 14);
});
