import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { splitMorae, toRomaji, pitchPattern, accentType, looseRomaji } from '../docs/js/kana.js';
import { createEngine, buildLabels } from '../docs/js/synth.js';
import { createDictionary, baseForms, oneEdit, initial, KINDS } from '../docs/js/search.js';
import { polish, toWav, voiceId } from '../docs/js/audio.js';

const read = p => fs.readFileSync(new URL('../docs/' + p, import.meta.url));
const dict = createDictionary(JSON.parse(read('data/dizionario.json')));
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
  const ids = JSON.parse(read('audio/voce.json'));
  const files = fs.readdirSync(new URL('../docs/audio/voce/', import.meta.url));
  assert.deepEqual(files.filter(f => f.endsWith('.mp3')).map(f => f.slice(0, 8)).sort(), ids);
  assert.equal(files.length, ids.length);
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
  assert.equal(list.filter(KINDS.parole).length + list.filter(KINDS.espressioni).length, list.length);
  // Toccando una riga, la ricerca deve mostrare proprio quella voce per prima.
  const sample = list.filter((_, i) => i % 97 === 0);
  const missed = sample.filter(w => dict.search(w.it).words[0]?.it !== w.it).map(w => w.it);
  assert.deepEqual(missed, []);
});
