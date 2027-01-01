"""Informazioni sulle parole giapponesi: classe del verbo, livello JLPT, registro d'uso.

Fonti: JMdict (jmdict-simplified, CC BY-SA 4.0) e kanjidb.sqlite di Kanjium (CC BY-SA 4.0).
"""
import json
import re
import sqlite3
from collections import defaultdict
from pathlib import Path

USE = {"hon": "onorifico", "hum": "umile", "pol": "cortese", "col": "colloquiale", "sl": "gergale",
       "fam": "familiare", "vulg": "volgare", "derog": "offensivo", "form": "formale", "arch": "arcaico",
       "obs": "antiquato", "dated": "antiquato", "male": "maschile", "fem": "femminile",
       "on-mim": "onomatopea", "abbr": "abbreviazione", "rare": "raro"}
CLASS = {"v1": "ichidan", "v1-s": "ichidan", "v5k-s": "iku", "v5aru": "aru-hon", "v5r-i": "aru",
         "v5u-s": "u-s", "vk": "kuru", "adj-i": "adj", "adj-ix": "adj"}


def hira(s):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


class Info:
    def __init__(self, jmdict, kanjidb):
        self.by_form = defaultdict(list)
        for w in json.loads(open(jmdict, encoding="utf-8").read())["words"]:
            kana = [k["text"] for k in w["kana"]]
            common = any(k["common"] for k in w["kanji"] + w["kana"])
            entry = (common, {hira(k) for k in kana}, w)
            for form in {k["text"] for k in w["kanji"]} | set(kana):
                self.by_form[form].append(entry)
        self.jlpt = {}
        db = sqlite3.connect(kanjidb)
        rows = list(db.execute("select jukugo, reading, jlpt from jukugo where jlpt like 'N%'"))
        for form, reading, level in rows:
            for r in re.split(r"[、,・\s]+", reading):
                key, n = (form, hira(r)), int(level[1])
                self.jlpt[key] = max(n, self.jlpt.get(key, 0))
        # I livelli di Kanjium per le parole con un solo kanji sono quelli del carattere, non
        # della parola (傘 risulterebbe N1): quelle di base sono elencate a mano.
        base = json.loads((Path(__file__).parent / "jlpt_base.json").read_text(encoding="utf-8"))
        self.base = {w: int(n) for n in ("4", "5") for w in base[n].split()}

    def entry(self, ja, reading):
        """La voce di JMdict che ha questa scrittura e questa lettura, preferendo quelle comuni."""
        found = [e for e in self.by_form.get(ja, []) if hira(reading) in e[1]]
        if re.fullmatch(r"[ぁ-ゖー]+", ja):  # in kana: solo se la parola si scrive di norma così
            usual = [e for e in found if not e[2]["kanji"] or "uk" in e[2]["sense"][0]["misc"]]
            found = usual or ([] if len(found) != 1 else found)
        found.sort(key=lambda e: not e[0])
        return found[0][2] if found else None

    def verb_class(self, ja, reading):
        e = self.entry(ja, reading)
        for p in (e["sense"][0]["partOfSpeech"] if e else []):
            if p in CLASS:
                return CLASS[p]
            if re.fullmatch(r"v5[a-z]", p):
                return "godan"
        if ja.endswith("する") and hira(reading).endswith("する"):
            return "suru"
        return None

    def describe(self, ja, reading):
        """{j: livello, u: [registri], k: classe} con le sole chiavi note."""
        out, e = {}, self.entry(ja, reading)
        level = self.base.get(ja) or self.jlpt.get((ja, hira(reading)))
        if level:
            out["j"] = level
        if e:
            uses = [USE[m] for m in e["sense"][0]["misc"] if m in USE]
            if uses:
                out["u"] = list(dict.fromkeys(uses))
        cls = self.verb_class(ja, reading)
        if cls:
            out["k"] = cls
        return out
