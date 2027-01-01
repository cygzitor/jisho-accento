#!/usr/bin/env python3
"""Sceglie le frasi di esempio da Tatoeba (CC BY 2.0 FR) → docs/data/esempi.json.

  python3 tools/esempi.py DIR_TATOEBA

DIR_TATOEBA contiene, da downloads.tatoeba.org/exports/per_language: jpn_ e ita_sentences_detailed,
jpn-ita_links, jpn-eng_links, eng-ita_links (.tsv.bz2). Servono sudachipy, sudachidict_core,
wordfreq e pyopenjtalk-plus.

Una frase vale per una parola solo se l'italiano contiene una delle sue traduzioni: è ciò che
garantisce il significato giusto, anche per le coppie collegate attraverso l'inglese.
Uscita: {frasi: [[giapponese con letture 漢字[かな], italiano, id, autore, id ita, autore ita]], per: {parola: [indici]}}
"""
import bz2
import json
import math
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

import pyopenjtalk
from sudachipy import Dictionary, SplitMode
from wordfreq import get_frequency_dict

ROOT = Path(__file__).resolve().parent.parent
PER_WORD = 2
KANJI = "一-鿿㐀-䶿々〆ヶ"
AVOID = re.compile(r"\b(sess\w*|scop(are|ato|a)|cazz\w*|merd\w*|stronz\w*|puttan\w*|troi[ae]|vaffan\w*|fott\w*|uccid\w*|uccis\w*|"
                   r"ammazz\w*|suicid\w*|stupr\w*|violentat\w*|nud[oaie]|pen[ei]s?|vagina|cul[oi]|tett[ea]|bastard\w*|idiot\w*|stupid\w*|"
                   r"negr\w*|ebre\w*|nazis\w*|hitler|drog\w*|cadaver\w*|impicc\w*|assassin\w*|prostitut\w*|gay|islam\w*|musulman\w*|"
                   r"terroris\w*|bomb\w*|odi[oa]|mort[oaie]|morir\w*|grass[oaie]|brutt[oaie]|porc\w*|tortur\w*|incinta|aborto|masturb\w*|pene|razz[ae]|gies[uù]|gesu\w*|ges\w*ù|pistol\w*)\b", re.I)


def rows(folder, name):
    with bz2.open(folder / f"{name}.tsv.bz2", "rt", encoding="utf-8") as f:
        for line in f:
            yield line.rstrip("\n").split("\t")


def fold(s):
    s = unicodedata.normalize("NFD", s.lower())
    return "".join(c for c in s if not unicodedata.combining(c)).replace("’", "'")


def hira(s):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


def annotate(text):
    """食べました → 食[た]べました, con le letture di Open JTalk."""
    out, rest = "", text
    for w in pyopenjtalk.run_frontend(text):
        s, r = w["string"], hira(w["read"]).replace("’", "")
        at = rest.find(s)
        if at < 0:
            return None
        out, rest = out + rest[:at], rest[at + len(s):]
        runs = re.findall(f"[{KANJI}]+|[^{KANJI}]+", s)
        if not re.search(f"[{KANJI}]", s):
            out += s
            continue
        m = re.fullmatch("".join("(.+?)" if re.match(f"[{KANJI}]", x) else re.escape(hira(x)) for x in runs), r)
        if not m:
            return None
        groups = iter(m.groups())
        out += "".join(f"{x}[{next(groups)}]" if re.match(f"[{KANJI}]", x) else x for x in runs)
    return out + rest


def main(folder):
    folder = Path(folder)
    data = json.loads((ROOT / "docs/data/dizionario.json").read_text(encoding="utf-8"))
    verbs = json.loads((ROOT / "docs/data/verbi.json").read_text(encoding="utf-8"))
    forms = defaultdict(set)
    for inf, (stem, model) in verbs["verbi"].items():
        for end in verbs["modelli"][model].split("|"):
            forms[inf[:stem] + end].add(inf)

    def lemmas(word):
        out = {word} | forms.get(word, set())
        for end, bases in (("chi", ("co", "ca")), ("ghi", ("go", "ga")), ("che", ("ca",)), ("ghe", ("ga",)),
                           ("i", ("o", "e", "io")), ("e", ("a", "o")), ("a", ("o",))):
            if word.endswith(end):
                out |= {word[:-len(end)] + b for b in bases}
        return out

    italian = defaultdict(set)  # termine → parole italiane che traduce
    for it, senses in data["words"]:
        for _, _, ts in senses:
            for i, _ in ts:
                italian[data["terms"][i][0].lstrip("〜")].add(fold(it))

    ja = {r[0]: (r[2], r[3]) for r in rows(folder, "jpn_sentences_detailed")
          if 6 <= len(r[2]) <= 28 and re.search(r"[。？！?!]$", r[2]) and not re.search(r"[A-Za-zＡ-Ｚａ-ｚ「」『』]", r[2])}
    links = defaultdict(dict)
    for a, b in rows(folder, "jpn-ita_links"):
        if a in ja:
            links[a][b] = 0
    pivot = defaultdict(list)
    for a, b in rows(folder, "jpn-eng_links"):
        if a in ja:
            pivot[b].append(a)
    for e, i in rows(folder, "eng-ita_links"):
        for a in pivot.get(e, ()):
            links[a].setdefault(i, 1)
    wanted = {i for v in links.values() for i in v}
    ita = {r[0]: (r[2], r[3]) for r in rows(folder, "ita_sentences_detailed")
           if r[0] in wanted and len(r[2]) <= 90 and not AVOID.search(r[2])}
    print(len(ja), "frasi giapponesi,", len(links), "collegate,", len(ita), "italiane", flush=True)

    tok = Dictionary().tokenizer()
    freq = get_frequency_dict("ja")
    best = defaultdict(list)
    for a, its in links.items():
        options = [(hop, len(ita[i][0]), i) for i, hop in its.items() if i in ita]
        if not options:
            continue
        words = {}
        for m in tok.tokenize(ja[a][0], SplitMode.C):
            for w in {m.dictionary_form(), m.surface()}:
                if w in italian and not re.fullmatch(r"[ぁ-ゖー]", w):
                    words[w] = m
        if not words:
            continue
        rare = min(math.log10(freq.get(w, 1e-8)) + 9 for w in words)
        for hop, _, i in sorted(options)[:6]:
            have = {x for w in re.findall(r"[a-z]+", fold(ita[i][0])) for x in lemmas(w)}
            for w in words:
                if have & italian[w]:
                    size = len(ja[a][0])
                    # Meglio dirette, di media lunghezza, con altre parole facili.
                    best[w].append((hop * 2 + abs(size - 13) / 6 - rare / 2 + 0.5 * bool(re.search("トム|メアリ", ja[a][0])), a, i))
    phrases, index, per = [], {}, {}
    use = defaultdict(int)
    for w, found in sorted(best.items(), key=lambda x: len(x[1])):
        chosen, seen = [], set()
        for score, a, i in sorted(found, key=lambda x: (x[0] + use.get(x[1], 0), x[1])):
            if a in seen or any(ja[a][0][:5] == ja[b][0][:5] for b, _ in chosen):
                continue
            if (a, i) not in index:
                if a in use:  # una sola traduzione per frase
                    continue
                text = annotate(ja[a][0])
                if not text:
                    continue
                index[a, i] = len(phrases)
                phrases.append([text, ita[i][0], int(a), ja[a][1], int(i), ita[i][1]])
            seen.add(a)
            use[a] += 1
            chosen.append((a, index[a, i]))
            if len(chosen) == PER_WORD:
                break
        if chosen:
            per[w] = [n for _, n in chosen]
    out = ROOT / "docs/data/esempi.json"
    out.write_text(json.dumps({"frasi": phrases, "per": per}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(len(phrases), "frasi per", len(per), "parole,", out.stat().st_size // 1000, "kB")


if __name__ == "__main__":
    main(sys.argv[1])
