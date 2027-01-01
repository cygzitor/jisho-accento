#!/usr/bin/env python3
"""Costruisce docs/data/verbi.json: le forme coniugate dei verbi italiani del dizionario.

  python3 tools/verbi_italiani.py VERBS_JSON

VERBS_JSON è dist/verbs.json del pacchetto npm italian-verbs-dict (Morph-it, CC BY-SA 2.0).
Uscita: {modelli: ["o|i|a|..."], verbi: {"mangiare": [lunghezza del tema, indice del modello]}}.
"""
import json
import os
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def fold(s):
    s = unicodedata.normalize("NFD", s.lower())
    return "".join(c for c in s if not unicodedata.combining(c)).replace("’", "'")


def leaves(x):
    if isinstance(x, dict):
        for v in x.values():
            yield from leaves(v)
    elif isinstance(x, str):
        yield x


verbs = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
words = {fold(w[0]) for w in json.loads((ROOT / "docs/data/dizionario.json").read_text(encoding="utf-8"))["words"]}
models, out = {}, {}
for inf, forms in sorted(verbs.items()):
    key = fold(inf)
    reflexive = key[:-1] + "si" if key.endswith("re") else key
    if key not in words and reflexive not in words:
        continue
    # Gerundio e infinito con pronome enclitico («andandosi», «andarvi») non servono.
    fs = {fold(f) for f in leaves({k: v for k, v in forms.items() if k not in ("inf", "ger")})}
    fs |= {f[:-2] for f in (fold(x) for x in leaves(forms.get("ger", {}))) if f.endswith(("ndosi", "ndoci", "ndolo"))}
    fs |= {f for f in (fold(x) for x in leaves(forms.get("ger", {}))) if f.endswith("ndo")}
    fs.discard(key)
    fs = {f for f in fs if f.isalpha()}
    if not fs:
        continue
    stem = len(os.path.commonprefix([*fs, key]))
    model = "|".join(sorted(f[stem:] for f in fs))
    out[key] = [stem, models.setdefault(model, len(models))]
path = ROOT / "docs/data/verbi.json"
path.write_text(json.dumps({"modelli": list(models), "verbi": out}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(len(out), "verbi,", len(models), "modelli,", path.stat().st_size // 1000, "kB")
