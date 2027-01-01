// Riproduzione, in ordine di preferenza:
//   1. registrazioni con voce neurale (docs/audio/voce, vedi tools/registra_voce.py)
//   2. sintesi nel browser con accento imposto, per tutto il resto
//   3. a scelta dell'utente, la voce giapponese del dispositivo
import { toKata } from './kana.js';
import { createEngine } from './synth.js';

// Si usa <audio> e non Web Audio: su iPhone l'interruttore silenzioso azzera
// Web Audio senza dare errori.
let player, engine, engineReady, finish, turn = 0;
const cache = new Map();
let recorded = new Set();
// Parole con lo stesso nome di file di un'altra: restano alla sintesi.
const CLASH = new Set(['トリキメガ:0', 'ゲンリョー:0']);

/** Elenco delle parole registrate; senza, si usa solo la sintesi. */
export async function loadRecorded() {
  const r = await fetch('audio/voce.bin');
  if (r.ok) recorded = new Set(new Uint32Array(await r.arrayBuffer()));
}

/** Nome del file di una registrazione: FNV-1a a 32 bit, come file_id() nello script Python. */
const keyOf = phrases => phrases.map(p => `${toKata(p.kana)}:${p.accent}`).join('/');
function hash(key) {
  let h = 0x811c9dc5;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}
export const voiceId = phrases => hash(keyOf(phrases)).toString(16).padStart(8, '0');
export const isRecorded = phrases => !CLASH.has(keyOf(phrases)) && recorded.has(hash(keyOf(phrases)));

/** Scarica motore e voce (circa 1 MB) una volta sola. */
export function preload() {
  return engineReady ??= Promise.all(['synth.wasm', 'mei_normal.htsvoice'].map(async f => {
    const r = await fetch('audio/' + f);
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return r.arrayBuffer();
  })).then(([wasm, voice]) => createEngine(wasm, voice)).then(e => engine = e)
    .catch(e => { engineReady = null; throw e; });
}

/** Il motore lascia circa 0,2 s di silenzio in testa: ne tiene 0,05. Volume uniforme. */
export function polish(samples, rate) {
  const s = samples.slice(Math.round(rate * 0.12));
  let peak = 0;
  for (const v of s) peak = Math.max(peak, Math.abs(v));
  const gain = 0.85 / (peak || 1);
  return s.map(v => v * gain);
}

/** Campioni → file WAV PCM a 16 bit. */
export function toWav(samples, rate) {
  const v = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, t) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, samples.length * 2, true);
  samples.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return new Blob([v], { type: 'audio/wav' });
}

function stop() {
  player?.pause();
  finish?.();
  finish = null;
  globalThis.speechSynthesis?.cancel();
}

function urlFor(phrases, speed) {
  const key = JSON.stringify([phrases, speed]);
  if (!cache.has(key)) {
    const s = polish(engine.render(phrases, speed).samples, engine.sampleRate);
    if (cache.size > 60) {
      const [old, url] = cache.entries().next().value;
      URL.revokeObjectURL(url);
      cache.delete(old);
    }
    cache.set(key, URL.createObjectURL(toWav(s, engine.sampleRate)));
  }
  return cache.get(key);
}

export async function play(phrases, speed = 1) {
  const mine = ++turn;
  stop();
  player ??= new Audio();
  if (isRecorded(phrases)) {
    try {
      // Il rallentamento conserva l'altezza della voce, quindi l'accento.
      return await start(`audio/voce/${voiceId(phrases)}.mp3`, mine, speed < 1 ? 0.65 : 1);
    } catch (e) {
      if (mine !== turn) return;
      console.warn('registrazione non disponibile, uso la sintesi', e);
    }
  }
  if (!engine) {
    // Il permesso di suonare vale solo durante il clic: un attimo di silenzio
    // sblocca il riproduttore mentre la voce si scarica.
    player.src = URL.createObjectURL(toWav(new Float32Array(2400), 48000));
    player.play().catch(() => {});
    await preload();
    if (mine !== turn) return;
  }
  await start(urlFor(phrases, speed), mine);
}

/** Registrazione di una frase intera. */
export async function playUrl(url) {
  const mine = ++turn;
  stop();
  player ??= new Audio();
  await start(url, mine);
}

/** Salva le registrazioni (se c'è il service worker) per ascoltarle senza connessione. */
export const saveVoice = list => Promise.allSettled(list.filter(isRecorded).map(p => fetch(`audio/voce/${voiceId(p)}.mp3`)));

async function start(url, mine, rate = 1) {
  player.src = url;
  player.preservesPitch = player.webkitPreservesPitch = true;
  player.defaultPlaybackRate = player.playbackRate = rate;
  const ended = new Promise((done, fail) => {
    finish = done;
    player.onended = done;
    player.onerror = () => fail(player.error ?? new Error('riproduzione'));
  });
  ended.catch(() => {}); // se play() fallisce, l'errore arriva già da lì
  try {
    await player.play();
  } catch (e) {
    if (mine !== turn) return; // interrotto da un altro clic
    throw e;
  }
  await ended;
}

const allVoices = () => (globalThis.speechSynthesis?.getVoices() ?? []).filter(v => /^ja/i.test(v.lang));
export const voiceName = v => v.name.replace(/\s*\(.*\)$/, '') || v.name;
const quality = v => {
  const s = `${v.voiceURI} ${v.name}`;
  return /premium/i.test(s) ? 3 : /enhanced|ottimizzat|migliorat/i.test(s) ? 2 : /compact/i.test(s) ? 0 : 1;
};

// Safari elenca la stessa voce più volte (doppioni, o versione base e migliorata):
// ne resta una per nome, la migliore.
export function uniqueVoices(voices) {
  const best = new Map();
  for (const v of voices) {
    const b = best.get(voiceName(v));
    if (!b || quality(v) > quality(b)) best.set(voiceName(v), v);
  }
  return [...best.values()];
}
export const deviceVoices = () => uniqueVoices(allVoices());

export function playDevice(text, uri, speed = 1) {
  turn++;
  stop();
  return new Promise((done, fail) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP';
    u.voice = deviceVoices().find(v => v.voiceURI === uri) ?? null;
    u.rate = speed;
    u.onend = done;
    u.onerror = e => /interrupted|canceled/.test(e.error) ? done() : fail(new Error(e.error));
    speechSynthesis.speak(u);
  });
}
