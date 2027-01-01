// Coniugazione di verbi e aggettivi in -i, con l'accento di ogni forma.
//
// Regole di accento standard di Tokyo (n = more della forma, a = accento della forma base):
//   -ます ecc.   accento sempre su ま (ません: su せ)
//   -ない        piatto se il verbo è piatto, altrimenti sulla mora prima di ない
//   -た, -て     piatto se piatto; godan: resta dov'è; ichidan: terzultima mora
//   potenziale   piatto se piatto, altrimenti penultima mora; volitiva: penultima
//   aggettivi    piatti: あかくな↓い, あか↓かった; gli altri arretrano di una mora
import { splitMorae, toHira, toKata } from './kana.js';

const ROW = { う: 'わいえお', く: 'かきけこ', ぐ: 'がぎげご', す: 'さしせそ', つ: 'たちてと', ぬ: 'なにねの', ぶ: 'ばびべぼ', む: 'まみめも', る: 'らりれろ' };
const TA = { う: 'った', つ: 'った', る: 'った', む: 'んだ', ぶ: 'んだ', ぬ: 'んだ', く: 'いた', ぐ: 'いだ', す: 'した' };
const te = s => s.replace(/た$/, 'て').replace(/だ$/, 'で');

/** Una mora che non può portare l'accento (ん, っ, seconda metà di vocale lunga) lo cede alla precedente. */
function settle(pron, accent) {
  const m = splitMorae(pron);
  while (accent > 1 && /^[ンッー]/.test(m[accent - 1])) accent--;
  return accent;
}

/**
 * term: { ja, reading, pron, accents, cls } con una sola frase accentuale.
 * Restituisce [{ name, ja, reading, pron, accent }].
 */
export function conjugate({ ja, reading, pron, accents, cls }) {
  if (!cls || accents.length !== 1) return [];
  const a0 = accents[0];
  const R = splitMorae(toHira(reading)), P = splitMorae(toKata(pron)).map(m => m.replace('’', ''));
  const n = R.length, flat = a0 === 0;
  // Toglie k more dalla pronuncia e altrettanti caratteri kana dalla scrittura.
  const make = (name, cut, tail, accent, tailPron = tail) => {
    const p = P.slice(0, n - cut).join('') + toKata(tailPron);
    return {
      name, ja: ja.slice(0, ja.length - cut) + tail, reading: R.slice(0, n - cut).join('') + tail, pron: p,
      accent: accent === 0 ? 0 : settle(p, Math.max(1, accent)),
    };
  };

  if (cls === 'adj') {
    const good = /いい$/.test(ja); // いい usa le forme di よい
    const stem = n - 1;
    const f = (name, tail, accent) => {
      const x = make(name, 1, tail, accent);
      if (!good) return x;
      const yo = s => s.slice(0, s.length - tail.length - 1) + 'よ' + tail;
      return { ...x, ja: yo(x.ja), reading: yo(x.reading), pron: toKata(yo(toHira(x.pron))) };
    };
    const back = Math.max(1, a0 - 1);
    return [
      { ...make('Cortese', 0, 'です', flat ? n : a0) },
      f('Negativa', 'くない', flat ? stem + 2 : back),
      f('Passata', 'かった', flat ? stem : back),
      f('Passata negativa', 'くなかった', flat ? stem + 2 : back),
      f('In -te', 'くて', flat ? stem : back),
      f('Avverbio', 'く', flat ? 0 : back),
    ];
  }

  const polite = (cut, i) => {
    const s = n - cut + splitMorae(i).length;
    return [
      make('Cortese', cut, i + 'ます', s + 1), make('Cortese negativa', cut, i + 'ません', s + 2),
      make('Cortese passata', cut, i + 'ました', s + 1),
    ];
  };
  const plain = (cut, neg, past, pastAccent, pot, vol, volPron) => {
    const s = n - cut + splitMorae(neg).length;
    return [
      make('Negativa', cut, neg + 'ない', flat ? 0 : s),
      make('Passata', cut, past, flat ? 0 : Math.max(1, pastAccent)),
      make('Passata negativa', cut, neg + 'なかった', flat ? s + 1 : s),
      make('In -te', cut, te(past), flat ? 0 : Math.max(1, pastAccent)),
      make('Potenziale', cut, pot, flat ? 0 : n - cut + splitMorae(pot).length - 1),
      make('Volitiva', cut, vol, n - cut + splitMorae(vol).length - 1, volPron),
    ];
  };

  if (cls === 'suru') {
    // Con un nome accentato davanti (りょ↓うりする) l'accento del nome resta.
    const noun = n > 2 && !flat && a0 <= n - 2 ? a0 : 0;
    const forms = [...polite(2, 'し'), ...plain(2, 'し', 'した', 0, 'できる', 'しよう', 'しヨー')];
    return forms.map(f => {
      if (noun) return { ...f, accent: noun };
      if (f.name === 'Potenziale') return { ...f, accent: n };
      return f;
    });
  }
  if (cls === 'kuru') {
    return [...polite(2, 'き'), ...plain(2, 'こ', 'きた', n - 1, 'こられる', 'こよう', 'こヨー')]
      .map(f => /[来]る$/.test(ja) ? { ...f, ja: ja.slice(0, -1) + f.reading.slice(R.slice(0, n - 2).join('').length + 1) } : f);
  }
  if (cls === 'ichidan') {
    return [...polite(1, ''), ...plain(1, '', 'た', n - 2, 'られる', 'よう', 'ヨー')];
  }
  const last = R[n - 1], row = ROW[last];
  if (!row) return [];
  const [A, I, E, O] = row;
  const honor = cls === 'aru-hon'; // くださる, なさる, いらっしゃる…: -います, non -ります
  const past = cls === 'iku' ? 'った' : cls === 'u-s' ? 'うた' : TA[last];
  const forms = [...polite(1, honor ? 'い' : I), ...plain(1, A, past, Math.min(a0, n - 1), E + 'る', O + 'う', O + 'ー')];
  if (cls === 'aru') { // ある: la negativa è ない
    const cut = forms.filter(f => !/^(Negativa|Passata negativa|Potenziale)$/.test(f.name));
    return [...cut, make('Negativa', 2, 'ない', 1), make('Passata negativa', 2, 'なかった', 1)];
  }
  return honor ? forms.filter(f => f.name !== 'Potenziale') : forms;
}
