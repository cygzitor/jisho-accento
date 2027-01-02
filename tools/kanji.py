#!/usr/bin/env python3
"""Genera docs/data/kanji.json e docs/data/tratti.json per i kanji usati nel dizionario.

Uso: python3 tools/kanji.py kanjidb.sqlite kanjivg/dist/main
  kanjidb.sqlite     da Kanjium (KANJIDIC, CC BY-SA 4.0)
  kanjivg/dist/main  SVG di KanjiVG (CC BY-SA 3.0), dal pacchetto npm @madcat/kanjivg
I significati italiani sono in tools/kanji_it.json.
"""
import json
import pathlib
import re
import sqlite3
import sys
import unicodedata

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "docs/data"
GRADES = [("1st grade of primary", 1), ("2nd grade of primary", 2), ("3rd grade of primary", 3), ("4th grade of primary", 4),
          ("5th grade of primary", 5), ("6th grade of primary", 6), ("junior high", 7), ("(high school)", 8)]
# Forme rare che mancano in Kanjium: on, kun, tratti, radicale.
EXTRA = {"囊": ("ノウ", "ふくろ", 22, "口"), "儆": ("ケイ", "", 14, "人"), "嗉": ("ソ", "", 13, "口"),
         "瀆": ("トク", "けが（す）", 18, "水"), "楣": ("ビ", "まぐさ", 13, "木")}


def readings(regular, every):
    """Le letture ufficiali; se mancano, le prime quattro fra tutte. (漢), (呉)… indicano l'origine: si tolgono."""
    rs = [re.sub(r"\([^)]*\)", "", r).replace("（", "(").replace("）", ")").strip()
          for r in (regular or "").split("、")] if regular else [
        re.sub(r"\([^)]*\)", "", r).replace("（", "(").replace("）", ")").strip() for r in (every or "").split("、")[:4]]
    return list(dict.fromkeys(r for r in rs if r))


def main(db, svg):
    it = json.loads((ROOT / "tools/kanji_it.json").read_text())
    meaning, radical_it = it["significati"], it["radicali"]
    words = json.loads((DATA / "dizionario.json").read_text())
    used = sorted({c for t in words["terms"] for c in t[0] if "㐀" <= c <= "鿿"})
    missing = [k for k in used if k not in meaning]
    if missing:
        sys.exit(f"Manca il significato in tools/kanji_it.json: {''.join(missing)}")
    con = sqlite3.connect(db)
    parts = {k: [unicodedata.normalize("NFKC", p) if "\uf900" <= p <= "\ufaff" else p for p in v.split(",") if p] for k, v in con.execute("select kanji, kanji_parts from elements where kanji_parts is not null")}
    alike = {k: v.split(",") for k, v in con.execute("select kanji, similar from lookalikes")}
    variants = con.execute("select radical, radvar from radvars").fetchall()
    main_form = dict(con.execute("select radvar, radical from radvars"))

    def name(p):
        base = main_form.get(p, p)
        other = next((meaning[v] for b, v in variants if b == base and v in meaning), "")
        return meaning.get(p) or radical_it.get(p) or meaning.get(base) or radical_it.get(base) or other

    def top(k, depth=0):
        """Le parti più grandi: 語 → 言, 口, 五. Quelle senza significato si scompongono ancora."""
        ps = [p for p in parts.get(k, []) if p != k]
        inner = {q for p in ps for q in parts.get(p, [])}
        out = []
        for p in ps:
            if p in inner:
                continue
            out += [p] if name(p) or depth > 2 else top(p, depth + 1)
        # 羽 compare anche come due 彐: è un doppione.
        return [p for p in dict.fromkeys(out) if name(p) and not (p == "彐" and "羽" in out)]

    info, strokes, no_svg = {}, {}, []
    for k in used:
        r = con.execute("select reg_on, reg_kun, onyomi, kunyomi, strokes, grade, jlpt, frequency, radical from kanjidict where kanji=?", (k,)).fetchone()
        if r:
            official = r[0] or r[1]
            on = readings(r[0], "" if official else r[2])
            kun = readings(r[1], "" if official else r[3])
            grade = 0 if "Jinmei" in r[5] or "Hy" in r[5] else next((g for s, g in GRADES if s in r[5]), 0)
            row = [on, kun, r[4], grade, int(r[6][1]) if r[6] else 0, int(r[7] or 0), r[8]]
        else:
            on, kun, n, rad = EXTRA[k]
            row = [readings(on, ""), readings(kun, ""), n, 0, 0, 0, rad]
        ps = top(k)
        info[k] = [meaning[k], *row, ps if len(ps) > 1 else [], [s for s in alike.get(k, []) if s in meaning]]
        f = pathlib.Path(svg) / f"{ord(k):05x}.svg"
        if f.exists():
            paths = re.findall(r' d="([^"]+)"', f.read_text())
            strokes[k] = [re.sub(r"\d*\.\d+", lambda m: f"{float(m[0]):.1f}".removesuffix(".0"), p) for p in paths]
        else:
            no_svg.append(k)
    shown = {p for v in info.values() for p in [v[7], *v[8]]}
    names = {p: name(p) for p in sorted(shown) if p not in meaning}
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    (DATA / "kanji.json").write_text(dump({"kanji": info, "parti": names}))
    (DATA / "tratti.json").write_text(dump(strokes))
    odd = [k for k in strokes if len(strokes[k]) != info[k][3]]
    print(f"{len(info)} kanji; senza disegno: {''.join(no_svg)}; tratti diversi fra le fonti: {len(odd)} {''.join(odd)[:60]}")


if __name__ == "__main__":
    main(*sys.argv[1:])
