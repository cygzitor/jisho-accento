// Uso senza connessione. Pagina, dati e sintesi vocale si salvano alla prima visita;
// le registrazioni si salvano quando si ascoltano o si aggiungono ai preferiti.
const APP = 'app-1', VOICE = 'voce-1', MAX_VOICE = 4000;
const SHELL = ['./', 'css/style.css', 'js/app.js', 'js/audio.js', 'js/conjugate.js', 'js/furigana.js', 'js/kana.js',
  'js/search.js', 'js/synth.js', 'data/dizionario.json', 'data/verbi.json', 'data/esempi.json', 'data/uso.json', 'data/argomenti.json', 'data/kanji.json', 'data/tratti.json', 'audio/voce.bin',
  'audio/synth.wasm', 'audio/mei_normal.htsvoice', 'manifest.json', 'icone/icona-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== APP && k !== VOICE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/** Safari chiede l'audio a pezzi (Range) e rifiuta una risposta intera. */
async function slice(res, range) {
  const m = /bytes=(\d+)-(\d*)/.exec(range ?? '');
  if (!m) return res;
  const all = await res.arrayBuffer();
  const from = +m[1], to = m[2] ? Math.min(+m[2], all.byteLength - 1) : all.byteLength - 1;
  return new Response(all.slice(from, to + 1), {
    status: 206,
    headers: { 'Content-Type': 'audio/mpeg', 'Content-Range': `bytes ${from}-${to}/${all.byteLength}`, 'Content-Length': to - from + 1 },
  });
}

async function voice(req) {
  const cache = await caches.open(VOICE);
  let res = await cache.match(req.url);
  if (!res) {
    res = await fetch(req.url);
    if (!res.ok) return res;
    await cache.put(req.url, res.clone());
    const keys = await cache.keys();
    if (keys.length > MAX_VOICE) await Promise.all(keys.slice(0, 200).map(k => cache.delete(k)));
  }
  return slice(res, req.headers.get('range'));
}

/** Prima la rete, così gli aggiornamenti si vedono subito; la copia salvata se manca o è lenta. */
async function fresh(req) {
  const cache = await caches.open(APP);
  const saved = await cache.match(req, { ignoreSearch: true });
  const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') cache.put(req, r.clone()); return r; });
  if (!saved) return net;
  const late = new Promise(done => setTimeout(done, 4000, saved));
  return Promise.race([net.catch(() => saved), late]);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (/\/audio\/(voce|frasi)\/.*\.mp3$/.test(url.pathname)) e.respondWith(voice(e.request));
  else if (url.origin === location.origin || /(^|\.)(googleapis|gstatic)\.com$/.test(url.hostname)) e.respondWith(fresh(e.request));
});
