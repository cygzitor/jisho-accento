// Riproduzione: sintesi con accento imposto oppure voce giapponese del dispositivo.
import { createEngine } from './synth.js';

let ctx, source, engineReady;
const cache = new Map();

/** Scarica motore e voce (circa 1 MB) una volta sola. */
export function preload() {
  return engineReady ??= Promise.all(['synth.wasm', 'mei_normal.htsvoice'].map(async f => {
    const r = await fetch('audio/' + f);
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return r.arrayBuffer();
  })).then(([wasm, voice]) => createEngine(wasm, voice))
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

function stop() {
  if (source) { const s = source; source = null; s.stop(); }
  globalThis.speechSynthesis?.cancel();
}

export async function play(phrases, speed = 1) {
  // L'AudioContext va creato dentro il clic, prima di ogni await (Safari).
  ctx ??= new (window.AudioContext || window.webkitAudioContext)();
  const resumed = ctx.state === 'running' ? null : ctx.resume();
  stop();
  const engine = await preload();
  await resumed;
  const key = JSON.stringify([phrases, speed]);
  let buffer = cache.get(key);
  if (!buffer) {
    const s = polish(engine.render(phrases, speed).samples, engine.sampleRate);
    buffer = ctx.createBuffer(1, s.length, engine.sampleRate);
    buffer.getChannelData(0).set(s);
    if (cache.size > 60) cache.delete(cache.keys().next().value);
    cache.set(key, buffer);
  }
  stop();
  await new Promise(done => {
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = done;
    source.start();
  });
}

export const deviceVoices = () => (globalThis.speechSynthesis?.getVoices() ?? []).filter(v => /^ja/i.test(v.lang));

export function playDevice(text, uri, speed = 1) {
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
