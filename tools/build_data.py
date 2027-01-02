#!/usr/bin/env python3
"""Costruisce docs/data/dizionario.json.

  pip install pyopenjtalk-plus
  python3 tools/build_data.py DIR_IT_JA ACCENTS_TXT JMDICT_JSON KANJIDB_SQLITE

DIR_IT_JA   pacchetto npm @langle/it-ja estratto (dict-1.json, dict-2.json)
ACCENTS_TXT accents.txt di Kanjium (parola, lettura, accento)
JMDICT_JSON jmdict-eng-*.json di jmdict-simplified; KANJIDB_SQLITE data/kanjidb.sqlite di Kanjium

Formato di uscita:
  pos:   elenco delle categorie grammaticali
  terms: [scrittura, lettura, accenti, pronuncia|0, attestato 0/1, varianti|0, info|0]
         "accenti" ha un numero per frase accentuale; lettura e pronuncia
         info = {j: livello JLPT, u: [registri], k: classe del verbo} (vedi info_parole.py);
         separano le frasi con "/"; nella pronuncia ’ segue una mora desonorizzata
  words: [italiano, [[pos, nota, [[indice termine, nota giapponese|0], ...]], ...]]
"""
import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

import pyopenjtalk

from info_parole import Info

ROOT = Path(__file__).resolve().parent.parent
POS = {
    "noun": "nome", "adjective": "aggettivo", "verb": "verbo", "adverb": "avverbio",
    "reflexive": "verbo riflessivo", "proper noun": "nome proprio",
    "interjection": "interiezione", "preposition": "preposizione", "phrase": "locuzione",
    "numeral": "numerale", "pronoun": "pronome", "conjunction": "congiunzione",
    "abbreviation": "abbreviazione", "adj noun": "aggettivo", "determiner": "determinante",
    "article": "articolo", "particle": "particella", "auxiliary": "ausiliare",
    "counter": "contatore", "proverb": "proverbio", "contraction": "contrazione",
}
# Elementi che si appoggiano alla parola precedente senza spostarne l'accento.
CLITICS = {"する", "し", "た", "て", "な", "の", "に", "で", "が", "を", "と", "は", "も", "へ", "だ", "や"}
SMALL = "ァィゥェォャュョヮ"


def hira(s):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


def kata(s):
    return "".join(chr(ord(c) + 0x60) if "ぁ" <= c <= "ゖ" else c for c in s)


def morae(k):
    out = []
    for c in kata(k):
        if c in SMALL + "’" and out:
            out[-1] += c
        else:
            out.append(c)
    return out


def load_accents(path):
    acc = defaultdict(dict)
    by_reading = defaultdict(set)
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        word, reading, pitch = line.split("\t")
        nums = list(dict.fromkeys(int(n) for n in re.findall(r"\d+", pitch)))
        reading = kata(reading or word)
        if nums and re.fullmatch(r"[ァ-ヺー]+", reading):
            acc[unicodedata.normalize("NFKC", word)].setdefault(reading, nums)
            by_reading[reading].add(nums[0])
    # Parole scritte in kana: la sola lettura basta se tutti gli omofoni concordano.
    for reading, firsts in by_reading.items():
        if len(firsts) == 1:
            acc["#" + reading][reading] = list(firsts)
    return acc


def split_gloss(g):
    """Divide «猫、ねこ(動物)» in [(termine, nota)], ignorando i separatori fra parentesi."""
    g = unicodedata.normalize("NFKC", g).replace("~", "〜")
    parts, cur, depth = [], "", 0
    for c in g:
        depth += (c == "(") - (c == ")")
        if depth <= 0 and c in "、,;/。":
            parts.append(cur)
            cur = ""
        else:
            cur += c
    parts.append(cur)
    for p in parts:
        notes = re.findall(r"\(([^()]*)\)", p)
        term = re.sub(r"\([^()]*\)", "", p).strip(" …・:「」『』")
        # «〜» iniziale: la parola si attacca a un'altra. Altrove è uno schema, non una parola.
        term = ("〜" if term[:1] in "〜…" else "") + term.strip("〜…") if term else ""
        note = "; ".join(n for n in notes if n)
        if term and len(term) <= 24 and re.fullmatch(r"〜?[ぁ-ゖァ-ヺー々一-鿿㐀-䶿0-9・ ヶ]+(\{[ぁ-ゖ]+\})?", term):
            if not re.search(r"(複数形|単数形|女性形|男性形|過去分詞|現在分詞)$", term):
                yield term, note


# Letture che l'analizzatore sbaglia quando la parola è da sola.
READINGS = {"毛": "け", "辛い": "からい", "留まる": "とどまる"}


def analyse(term, accents):
    if term in READINGS:
        term += "{" + READINGS[term] + "}"
    hint = re.search(r"\{(.+)\}", term)
    if hint:  # lettura imposta a mano: 縁{ふち}
        term, reading = term[:hint.start()].lstrip("〜"), kata(hint[1])
        known = accents.get(term, {}).get(reading)
        pron = "".join(w["pron"] for w in pyopenjtalk.run_frontend(hint[1]) if w["mora_size"] > 0)
        if not known:
            guess = min(sum(w["acc"] for w in pyopenjtalk.run_frontend(hint[1])[:1]), len(morae(reading)))
            return finish([(reading, pron, guess)], False, [])
        return finish([(reading, pron, known[0])], True, known[1:])
    term = term.lstrip("〜")
    njd = [w for w in pyopenjtalk.run_frontend(term.replace("・", "").replace(" ", "")) if w["mora_size"] > 0]
    if not njd:
        return None
    # Parola intera attestata: la lettura del dizionario vince sull'analizzatore.
    whole = accents.get(term)
    if whole:
        guess = "".join(w["read"] for w in njd)
        reading = guess if guess in whole else next(iter(whole)) if len(whole) == 1 else None
        if reading:
            pitches = whole[reading]
            size = len(morae(reading))
            first = njd[0]["acc"] if len(njd) == 1 else None
            best = first if first in pitches else pitches[0]
            if best <= size:
                if reading == guess:
                    pron = "".join(w["pron"] for w in njd)
                else:
                    pron = "".join(w["pron"] for w in pyopenjtalk.run_frontend(hira(reading)) if w["mora_size"] > 0)
                others = [p for p in pitches if p != best and p <= size]
                return finish([(reading, pron, best)], True, others)

    groups = []
    for w in njd:
        if w["chain_flag"] == 1 and groups:
            groups[-1].append(w)
        else:
            groups.append([w])
    phrases, attested, others = [], True, []
    for g in groups:
        reading = "".join(w["read"] for w in g)
        pron = "".join(w["pron"] for w in g)
        size = len(morae(pron))
        acc = min(g[0]["acc"], size)
        head, tail = g[0], g[1:]
        known = accents.get(head["string"], {}).get(head["read"])
        if not known and re.fullmatch(r"[ぁ-ゖー]+", head["string"]) and head["pos"] != "助詞":
            known = accents["#" + head["read"]].get(head["read"])
        if known and all(w["string"] in CLITICS for w in tail):
            hsize = head["mora_size"]
            acc = head["acc"] if head["acc"] in known else known[0]
            # Davanti a の cade l'accento sull'ultima sillaba: やま↓ → やまの, にほ↓ん → にほんの.
            heavy = hsize > 2 and acc == hsize - 1 and head["pron"][-1] in "ンー"
            if tail and tail[0]["string"] == "の" and (acc == hsize > 1 or heavy):
                acc = 0
            if len(groups) == 1 and not (tail and tail[0]["string"] == "の"):
                others = [p for p in known if p != acc and p <= hsize]
        else:
            attested = False
        phrases.append((reading, pron, min(acc, size)))
    return finish(phrases, attested, others)


def finish(phrases, attested, others):
    rs, ps = [], []
    for r, p, _ in phrases:
        if not re.fullmatch(r"[ァ-ヺー’]+", p):
            return None
        plain = p.replace("’", "")
        if len(morae(r)) != len(morae(plain)) or not re.fullmatch(r"[ァ-ヺー]+", r):
            r = plain
        rs.append(r)
        ps.append(p)
    return "/".join(rs), "/".join(ps), [a for *_, a in phrases], attested, others


def main(src, accents_path, jmdict, kanjidb):
    raw = {}
    for name in ("dict-1.json", "dict-2.json"):
        raw.update(json.loads((Path(src) / name).read_text(encoding="utf-8")))
    extra = json.loads((ROOT / "tools/integrazioni.json").read_text(encoding="utf-8"))
    raw.update({k: [[list(s) for s in v], 9] for k, v in extra.items()})
    accents = load_accents(accents_path)
    info = Info(jmdict, kanjidb)

    terms, index, words, pos_list = [], {}, [], []
    skipped = 0

    def term_id(t):
        if t not in index:
            a = analyse(t, accents)
            if a is None:
                index[t] = None
            else:
                reading, pron, acc, ok, others = a
                # Le parole scritte in katakana restano in katakana anche nella lettura.
                show = reading if re.fullmatch(r"[ァ-ヺー・ ]+", t) else hira(reading)
                index[t] = len(terms)
                terms.append([re.sub(r"\{.*\}", "", t), show, acc, 0 if pron == reading else pron, int(ok), others or 0,
                              info.describe(re.sub(r"\{.*\}|〜", "", t), show.replace("/", "")) or 0])
        return index[t]

    for it, entry in sorted(raw.items()):
        senses = []
        proper = False
        for s in entry[0]:
            pos, gloss, note = s[0], s[1], (s[2] if len(s) > 2 else "")
            proper |= pos == "proper noun"
            label = POS.get(pos, "")
            # In it.wiktionary «adjective» è spesso il valore di ripiego: non fidarsi.
            if entry[1] == 0 and pos == "adjective":
                label = ""
            ts = []
            for t, n in split_gloss(gloss):
                i = term_id(t)
                if i is not None and i not in [x[0] for x in ts]:
                    ts.append([i, n or 0])
            if ts:
                if label not in pos_list:
                    pos_list.append(label)
                senses.append([pos_list.index(label), note, ts])
        if it in extra:
            want = sum(len([p for p in re.split("、", re.sub(r"\([^()]*\)", "", g)) if p]) for _, g, *_ in extra[it])
            got = sum(len(s[2]) for s in senses)
            if got < want:
                print(f"  {it}: {want - got} traduzioni perse", file=sys.stderr)
        if senses:
            words.append([it[:1].upper() + it[1:] if proper else it, senses])
        else:
            skipped += 1

    out = ROOT / "docs/data/dizionario.json"
    out.write_text(json.dumps({"pos": pos_list, "terms": terms, "words": words},
                              ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    ok = sum(t[4] for t in terms)
    print(f"{len(words)} voci ({skipped} scartate), {len(terms)} termini, "
          f"{ok} con accento attestato ({ok / len(terms):.0%}), {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main(*sys.argv[1:5])
