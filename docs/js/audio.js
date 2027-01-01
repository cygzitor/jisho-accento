// Riproduzione: sintesi con accento imposto oppure voce giapponese del dispositivo.
import { createEngine } from './synth.js';

// Si usa <audio> e non Web Audio: su iPhone l'interruttore silenzioso azzera
// Web Audio senza dare errori.
let player, engine, engineReady, finish, turn = 0;
const cache = new Map();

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
  if (!engine) {
    // Il permesso di suonare vale solo durante il clic: un attimo di silenzio
    // sblocca il riproduttore mentre la voce si scarica.
    player.src = URL.createObjectURL(toWav(new Float32Array(2400), 48000));
    player.play().catch(() => {});
    await preload();
    if (mine !== turn) return;
  }
  player.src = urlFor(phrases, speed);
  const ended = new Promise((done, fail) => {
    finish = done;
    player.onended = done;
    player.onerror = () => fail(player.error ?? new Error('riproduzione'));
  });
  try {
    await player.play();
  } catch (e) {
    if (mine !== turn) return; // interrotto da un altro clic
    throw e;
  }
  await ended;
}

export const deviceVoices = () => (globalThis.speechSynthesis?.getVoices() ?? []).filter(v => /^ja/i.test(v.lang));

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
