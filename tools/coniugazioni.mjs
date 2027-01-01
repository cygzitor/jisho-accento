// Scrive tools/coniugazioni.json: le forme coniugate da registrare (verbi e aggettivi con livello
// JLPT), nel formato [[["カナ", accento]], ...]. Uso: node tools/coniugazioni.mjs
import fs from 'node:fs';
import { createDictionary } from '../docs/js/search.js';
import { conjugate } from '../docs/js/conjugate.js';

const root = new URL('..', import.meta.url);
const dict = createDictionary(JSON.parse(fs.readFileSync(new URL('docs/data/dizionario.json', root))));
const seen = new Map();
for (const t of dict.terms.filter(t => t.cls && t.jlpt).sort((a, b) => b.jlpt - a.jlpt))
  for (const f of conjugate(t)) seen.set(`${f.pron}:${f.accent}`, [[f.pron, f.accent]]);
fs.writeFileSync(new URL('tools/coniugazioni.json', root), JSON.stringify([...seen.values()]) + '\n');
console.log(seen.size, 'forme');
