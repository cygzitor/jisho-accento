// Sintesi vocale con accento imposto, tutta nel browser:
//   1. kana → etichette full-context → hts_engine (WebAssembly) → durate e timbro
//   2. posizione dell'accento → curva di intonazione (pitchContour) → audio
// L'intonazione del modello viene scartata: sulle parole brevi isolate sbaglia
// spesso (橋 suona come 箸), e qui l'accento è proprio ciò che si vuole imparare.
import { PHONES, pitchPattern, splitMorae, toKata } from './kana.js';

/** phrases: [{ kana, accent }]. Una riga per fonema, nel formato di Open JTalk. */
export function buildLabels(phrases) {
  const ps = phrases.map(({ kana, accent }) => {
    const morae = splitMorae(toKata(kana));
    return { morae, n: morae.length, a: accent || morae.length };
  });
  const total = ps.reduce((s, p) => s + p.n, 0);
  const P = ps.length;
  const seq = [{ ph: 'sil' }];
  let done = 0, vowel = 'a';
  ps.forEach((p, pi) => {
    p.start = done + 1;
    p.morae.forEach((m, mi) => {
      const devoiced = m.endsWith('’');
      m = m.replace('’', '');
      let [c, v] = m === 'ー' ? ['', vowel] : PHONES[m] ?? PHONES[m[0]] ?? ['', vowel];
      if (/^[aiueo]$/.test(v)) vowel = v;
      if (devoiced) v = v.toUpperCase();
      if (c) seq.push({ ph: c, pi, mi });
      seq.push({ ph: v, pi, mi });
    });
    done += p.n;
  });
  seq.push({ ph: 'sil' });

  const at = i => seq[i]?.ph ?? 'xx';
  const labels = seq.map((s, i) => {
    const quint = `${at(i - 2)}^${at(i - 1)}-${s.ph}+${at(i + 1)}=${at(i + 2)}`;
    const k = `/K:1+${P}-${total}`;
    const edge = `${P}_${total}`;
    if (s.pi === undefined) {
      const first = i === 0, p = ps[first ? 0 : P - 1];
      return `${quint}/A:xx+xx+xx/B:${first ? 'xx' : '02'}-xx_xx/C:xx_xx+xx/D:${first ? '02' : 'xx'}+xx_xx`
        + `/E:${first ? 'xx_xx!xx_xx-xx' : `${p.n}_${p.a}!0_0-xx`}/F:xx_xx#xx_xx@xx_xx|xx_xx`
        + `/G:${first ? `${p.n}_${p.a}%0_0_xx` : 'xx_xx%xx_xx_xx'}/H:${first ? 'xx_xx' : edge}`
        + `/I:xx-xx@xx+xx&xx-xx|xx+xx/J:${first ? edge : 'xx_xx'}${k}`;
    }
    const p = ps[s.pi], prev = ps[s.pi - 1], next = ps[s.pi + 1];
    return `${quint}/A:${s.mi + 1 - p.a}+${s.mi + 1}+${p.n - s.mi}`
      + `/B:${prev ? '02' : 'xx'}-xx_xx/C:02_xx+xx/D:${next ? '02' : 'xx'}+xx_xx`
      + `/E:${prev ? `${prev.n}_${prev.a}!0_0-1` : 'xx_xx!xx_xx-xx'}`
      + `/F:${p.n}_${p.a}#0_0@${s.pi + 1}_${P - s.pi}|${p.start}_${total - p.start + 1}`
      + `/G:${next ? `${next.n}_${next.a}%0_0_1` : 'xx_xx%xx_xx_xx'}`
      + `/H:xx_xx/I:${P}-${total}@1+1&1-${P}|1+${total}/J:xx_xx${k}`;
  });
  return { labels, owners: seq.map(s => s.pi === undefined ? undefined : [s.pi, s.mi]) };
}

/** WASI ridotto all'osso: un solo file in sola lettura, la voce. */
function wasi(voice, mem) {
  const view = () => new DataView(mem().buffer);
  let pos = 0;
  const OK = 0, BADF = 8;
  return {
    fd_close: () => OK,
    fd_fdstat_get: (fd, p) => {
      const v = view();
      v.setUint8(p, fd === 3 ? 3 : 4); v.setUint16(p + 2, 0, true);
      v.setBigUint64(p + 8, 0x1fffffffn, true); v.setBigUint64(p + 16, 0x1fffffffn, true);
      return OK;
    },
    fd_fdstat_set_flags: () => OK,
    fd_prestat_get: (fd, p) => {
      if (fd !== 3) return BADF;
      view().setUint32(p, 0, true); view().setUint32(p + 4, 1, true);
      return OK;
    },
    fd_prestat_dir_name: (fd, p) => { view().setUint8(p, 47); return OK; },
    path_open: (...a) => { pos = 0; view().setUint32(a[8], 4, true); return OK; },
    fd_read: (fd, iovs, n, out) => {
      if (fd !== 4) return BADF;
      let read = 0;
      for (let i = 0; i < n; i++) {
        const ptr = view().getUint32(iovs + i * 8, true), len = view().getUint32(iovs + i * 8 + 4, true);
        const chunk = voice.subarray(pos, pos + len);
        new Uint8Array(mem().buffer).set(chunk, ptr);
        pos += chunk.length; read += chunk.length;
      }
      view().setUint32(out, read, true);
      return OK;
    },
    fd_seek: (fd, offset, whence, out) => {
      if (fd !== 4) return BADF;
      pos = Number(offset) + (whence === 0 ? 0 : whence === 1 ? pos : voice.length);
      view().setBigUint64(out, BigInt(pos), true);
      return OK;
    },
    fd_write: (fd, iovs, n, out) => {
      let len = 0;
      for (let i = 0; i < n; i++) len += view().getUint32(iovs + i * 8 + 4, true);
      view().setUint32(out, len, true);
      return OK;
    },
    proc_exit: code => { throw new Error('hts_engine: uscita ' + code); },
  };
}

// Livelli in semitoni rispetto a BASE_HZ.
const BASE_HZ = 250;
const HIGH = 3.5, LOW = -2, AFTER_FALL = -4, DECLINATION = 0.25, FRAMES_SMOOTH = 5;

/**
 * Curva F0 (Hz) per fotogramma. phrases come in buildLabels; durations = fotogrammi
 * per etichetta; owners = [frase, mora] di ogni etichetta (undefined per il silenzio).
 */
export function pitchContour(phrases, owners, durations) {
  const levels = phrases.map(({ kana, accent }, pi) => {
    const morae = splitMorae(toKata(kana));
    const n = morae.length;
    return pitchPattern(n, accent).slice(0, n).map((high, i) => {
      // Ogni frase successiva ha un'escursione un po' più bassa (downstep).
      const down = Math.min(pi, 3) * 1 + i * DECLINATION;
      if (high) return HIGH - down + (i + 1 === accent ? 0.5 : 0);
      if (accent && i >= accent) return AFTER_FALL - down / 2;
      // Con ん o vocale lunga come seconda mora la salita iniziale è più dolce.
      return /^[ンー]/.test(morae[1] ?? '') ? LOW + 2 : LOW;
    });
  });
  // Bersaglio di ogni mora, tenuto per la parte centrale della sua durata.
  const points = [];
  let t = 0;
  for (let i = 0; i < owners.length; i++) {
    const o = owners[i];
    if (o) {
      const last = points.at(-1);
      if (last && last.o[0] === o[0] && last.o[1] === o[1]) last.end = t + durations[i];
      else points.push({ o, start: t, end: t + durations[i], v: levels[o[0]][o[1]] });
    }
    t += durations[i];
  }
  const anchors = points.flatMap(p => {
    const d = p.end - p.start;
    return [[p.start + d * 0.35, p.v], [p.start + d * 0.85, p.v]];
  });
  const raw = new Float32Array(t);
  let k = 0;
  for (let f = 0; f < t; f++) {
    while (k < anchors.length && anchors[k][0] <= f) k++;
    const a = anchors[k - 1], b = anchors[k];
    raw[f] = !a ? b[1] : !b ? a[1] : a[1] + (b[1] - a[1]) * (f - a[0]) / (b[0] - a[0]);
  }
  return raw.map((_, f) => {
    let sum = 0, n = 0;
    for (let j = Math.max(0, f - FRAMES_SMOOTH); j <= Math.min(t - 1, f + FRAMES_SMOOTH); j++) { sum += raw[j]; n++; }
    return BASE_HZ * 2 ** (sum / n / 12);
  });
}

/** Crea il motore a partire dai byte del modulo e della voce. */
export async function createEngine(wasmBytes, voiceBytes) {
  let ex;
  const { instance } = await WebAssembly.instantiate(wasmBytes,
    { wasi_snapshot_preview1: wasi(new Uint8Array(voiceBytes), () => ex.memory) });
  ex = instance.exports;
  ex._initialize();
  const sampleRate = ex.init();
  if (!sampleRate) throw new Error('Impossibile caricare la voce');
  return {
    sampleRate,
    /** phrases: [{ kana, accent }] → { samples: Float32Array, pitch: Hz per fotogramma, ... } */
    render(phrases, speed = 1) {
      const { labels, owners } = buildLabels(phrases);
      const text = new TextEncoder().encode(labels.join('\n') + '\0');
      const ptr = ex.alloc(text.length);
      new Uint8Array(ex.memory.buffer).set(text, ptr);
      const frames = ex.prepare(ptr, speed);
      ex.release(ptr);
      if (!frames) throw new Error('Sintesi non riuscita');
      const durations = [...new Int32Array(ex.memory.buffer, ex.durations(), labels.length)];
      const pitch = pitchContour(phrases, owners, durations);
      new Float32Array(ex.memory.buffer, ex.f0(), frames).set(pitch.map(Math.log));
      const n = ex.render();
      if (!n) throw new Error('Sintesi non riuscita');
      const samples = new Float32Array(ex.memory.buffer, ex.samples(), n).slice();
      return { samples, pitch, durations, owners };
    },
  };
}
