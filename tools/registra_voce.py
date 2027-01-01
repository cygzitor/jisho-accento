#!/usr/bin/env python3
"""Registra con VOICEVOX le parole del dizionario in docs/audio/voce/.

  python3 tools/registra_voce.py DIR_VOICEVOX [--termini N] [--processi 4] [--limite N]
  python3 tools/registra_voce.py DIR_VOICEVOX --frasi     (frasi di esempio, in docs/audio/frasi/)

DIR_VOICEVOX contiene libvoicevox_onnxruntime.so*, il dizionario open_jtalk_dic_utf_8*
e 2.vvm (九州そら). Servono anche: voicevox_core, wordfreq, numpy, ffmpeg.
Senza --termini registra tutto, dalle parole più usate alle più rare; poi le coniugazioni
elencate in tools/coniugazioni.json (le scrive tools/coniugazioni.mjs).
Le registrazioni già presenti non vengono rifatte. L'elenco finale è docs/audio/voce.bin: gli identificativi a 32 bit, in ordine.

L'accento è imposto: la notazione fissa il nucleo, poi enforce() corregge le altezze
che contraddicono il disegno (la voce tende a scendere con una mora di ritardo).
"""
import argparse
import io
import json
import math
import multiprocessing as mp
import re
import subprocess
import wave
from collections import defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs/audio/voce"
STYLE = 16  # 九州そら, ノーマル
ST = math.log(2) / 12
VOWELS = {
    "ア": "アカサタナハマヤラワガザダバパァャヮ", "イ": "イキシチニヒミリギジヂビピィ",
    "ウ": "ウクスツヌフムユルグズヅブプヴゥュ", "エ": "エケセテネヘメレゲゼデベペェ",
    "オ": "オコソトノホモヨロヲゴゾドボポォョ",
}
VOWEL_OF = {c: v for v, cs in VOWELS.items() for c in cs}
# Le condizioni della voce escludono gli usi contrari al buon costume: le parole volgari,
# offensive o sessuali restano alla sintesi nel browser.
UNFIT = re.compile("くそ|クソ|糞|ちんこ|ちんちん|チンコ|チンポ|ちんぽ|まんこ|マンコ|おまんこ|ファック|セックス|性交|性器|性行為|陰茎|陰部|陰嚢|陰唇|"
                   "陰核|睾丸|膣|ペニス|ヴァギナ|バギナ|クリトリス|肛門|けつの穴|ケツ|おっぱい|乳房|乳首|巨乳|射精|精液|勃起|オナニー|自慰|手淫|フェラ|"
                   "クンニ|オーガズム|売春|売女|娼|淫|ポルノ|エロ|ヌード|強姦|レイプ|近親相姦|獣姦|小児性愛|ホモ|オカマ|おかま|ビッチ|あばずれ|尻軽|"
                   "やりまん|ヤリマン|アナル|コンドーム|乱交|痴漢|変態|畜生|黒んぼ|ニグロ|ニガー|キチガイ|気違い")
SUBST = {"ヂ": "ジ", "ヅ": "ズ", "ヲ": "オ"}


def key_of(phrases):
    return "/".join(f"{k}:{a}" for k, a in phrases)


def file_id(key):
    """FNV-1a a 32 bit sui caratteri UTF-16, come voiceId() in docs/js/audio.js."""
    h = 0x811C9DC5
    for c in key:
        h = ((h ^ ord(c)) * 0x01000193) & 0xFFFFFFFF
    return f"{h:08x}"


def morae(kana):
    out = []
    for c in kana:
        if c in "ァィゥェォャュョヮ’" and out:
            out[-1] += c
        else:
            out.append(c)
    return out


def notation(phrases):
    parts = []
    for kana, accent in phrases:
        ms, text, last = morae(kana), "", "ア"
        for i, m in enumerate(ms):
            devoiced, m = m.endswith("’"), m.replace("’", "")
            m = "".join(SUBST.get(c, c) for c in m)
            if m == "ー":
                m = last
            elif m[-1] in VOWEL_OF:
                last = VOWEL_OF[m[-1]]
            text += ("_" if devoiced else "") + m + ("'" if i + 1 == (accent or len(ms)) else "")
        parts.append(text)
    return "/".join(parts)


def enforce(moras, accent):
    n = len(moras)
    voiced = [i for i in range(n) if moras[i].pitch > 0]
    if len(voiced) < 2:
        return
    p = {i: moras[i].pitch for i in voiced}
    if accent == 0 or accent >= n:
        for prev, i in zip(voiced, voiced[1:]):
            p[i] = max(p[i], p[prev] - 0.7 * ST)
            if voiced[0] == 0:
                p[i] = max(p[i], p[0] + 1.5 * ST)
    else:
        high, low = [i for i in voiced if i < accent], [i for i in voiced if i >= accent]
        if not high or not low:
            return
        if high[0] == 0:
            for i in high[1:]:
                p[i] = max(p[i], p[0] + 1.5 * ST)
        p[high[-1]] = max(p[high[-1]], p[low[0]])
        cap = p[high[-1]] - 3.5 * ST
        for i in low:
            cap = p[i] = min(p[i], cap)
    for i in voiced:
        moras[i].pitch = p[i]


def respects(moras, accent):
    n, p = len(moras), [m.pitch for m in moras]
    voiced = [i for i in range(n) if p[i] > 0]
    if accent == 0 or accent >= n:
        return all((p[b] - p[a]) / ST > -0.8 for a, b in zip(voiced, voiced[1:]))
    high, low = [i for i in voiced if i < accent], [i for i in voiced if i >= accent]
    return not high or not low or p[high[-1]] - p[low[0]] > 3.4 * ST


def unfit(term, uses):
    info = term[6] or {}
    return bool(UNFIT.search(term[0]) or {"volgare", "offensivo"} & set(info.get("u", []))
                or any(re.search(r"volgar|vulgar|spregiativ|\b(cazz|fott|merd|stronz|puttan|troia|figa\b|scopare)", u.lower()) for u in uses))


def choose(limit):
    """Traduzioni principali delle parole italiane in ordine di frequenza d'uso."""
    from wordfreq import top_n_list
    data = json.loads((ROOT / "docs/data/dizionario.json").read_text(encoding="utf-8"))
    terms, words = data["terms"], {}
    uses = defaultdict(list)
    for it, senses in data["words"]:
        for _, note, ts in senses:
            for t, n in ts:
                uses[t] += [it, note, n or ""]
    bad = {key_of(list(zip((t[3] or to_kata(t[1])).split("/"), t[2]))) for i, t in enumerate(terms) if unfit(t, uses[i])}
    for it, senses in data["words"]:
        words.setdefault(it.lower(), senses)
    curated = json.loads((ROOT / "tools/integrazioni.json").read_text(encoding="utf-8"))
    order = list(curated) + [w for w in top_n_list("it", 60000) if w not in curated]
    order += [w for w in words if w not in set(order)]
    chosen, seen, last = [], set(), []

    def add(phrases):
        k = key_of(phrases)
        if k not in seen:
            seen.add(k)
            chosen.append(phrases)

    for a in (1, 2, 0):
        add([("ハシガ", a)])
    picked = set()
    for it in order:
        for pos, _, ts in (words.get(it, [])[:3] if limit else words.get(it, [])):
            for t, _ in ts[:4 if it in curated else 2] if limit else ts:
                if t in picked:
                    continue
                picked.add(t)
                ja, reading, accents, pron, *_ = terms[t]
                phrases = list(zip((pron or reading and to_kata(reading)).split("/"), accents))
                if key_of(phrases) in bad:
                    continue
                add(phrases)
                noun = re.match(r"nome|pronome", data["pos"][pos])
                if noun and len(phrases) == 1 and not re.search(r"[のなにで]$", ja) and ja[0] != "〜":
                    ga = [(phrases[0][0] + "ガ", phrases[0][1])]
                    if len(picked) < 6000:
                        add(ga)
                    else:
                        last.append(ga)
        if limit and len(picked) >= limit:
            break
    for p in json.loads((ROOT / "tools/coniugazioni.json").read_text()) if not limit else []:
        add([tuple(x) for x in p])
    for p in last:  # le forme con «ga» delle parole meno comuni vengono per ultime
        add(p)
    return chosen


def to_kata(s):
    return "".join(chr(ord(c) + 0x60) if "ぁ" <= c <= "ゖ" else c for c in s)


_synth = None


def start(folder):
    global _synth
    from voicevox_core.blocking import Onnxruntime, OpenJtalk, Synthesizer, VoiceModelFile
    find = lambda pattern: str(next(Path(folder).rglob(pattern)).resolve())
    _synth = Synthesizer(Onnxruntime.load_once(filename=find("libvoicevox_onnxruntime.so*")),
                         OpenJtalk(find("open_jtalk_dic*")), acceleration_mode="CPU", cpu_num_threads=1)
    with VoiceModelFile.open(find("2.vvm")) as f:
        _synth.load_voice_model(f)


def record(phrases):
    key = key_of(phrases)
    path = OUT / f"{file_id(key)}.mp3"
    if path.exists():
        return key, None
    try:
        q = _synth.create_audio_query_from_kana(notation(phrases), STYLE)
        q.speed_scale, q.pre_phoneme_length, q.post_phoneme_length = 0.95, 0.06, 0.12
        aps = q.accent_phrases
        for ap, (_, accent) in zip(aps, phrases):
            ms = ap.moras
            enforce(ms, accent)
            ap.moras = ms
            if not respects(ap.moras, accent):
                return key, "intonazione non conforme"
        q.accent_phrases = aps
        return key, save(q, path)
    except Exception as e:  # una parola non pronunciabile non ferma le altre
        return key, f"{type(e).__name__}: {e}".splitlines()[0][:160]


def save(q, path):
    """Sintetizza, uniforma il volume e scrive l'mp3. Restituisce l'errore, se c'è."""
    with wave.open(io.BytesIO(_synth.synthesis(q, STYLE))) as w:
        rate = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(float)
    if abs(x).max() < 500:
        return "muto"
    x = (x * 0.85 * 32767 / abs(x).max()).astype("<i2")
    tmp = path.with_suffix(".part")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", "-",
                    "-map_metadata", "-1", "-b:a", "32k", "-f", "mp3", str(tmp)], input=x.tobytes(), check=True)
    tmp.rename(path)


def record_sentence(item):
    """Una frase intera, con l'intonazione naturale della voce."""
    number, text = item
    path = OUT.parent / "frasi" / f"{number}.mp3"
    if path.exists():
        return number, None
    try:
        q = _synth.create_audio_query(text, STYLE)
        q.speed_scale, q.pre_phoneme_length, q.post_phoneme_length = 0.92, 0.06, 0.12
        return number, save(q, path)
    except Exception as e:
        return number, f"{type(e).__name__}: {e}".splitlines()[0][:160]


def record_sentences(folder, processes):
    (OUT.parent / "frasi").mkdir(exist_ok=True)
    todo = [(s[2], re.sub(r"\[[^\]]*\]", "", s[0]))
            for s in json.loads((ROOT / "docs/data/esempi.json").read_text(encoding="utf-8"))["frasi"]]
    failed = []
    with mp.get_context("spawn").Pool(processes, start, (folder,)) as pool:
        for i, (n, error) in enumerate(pool.imap_unordered(record_sentence, todo, chunksize=4), 1):
            if error:
                failed.append((n, error))
            if i % 1000 == 0:
                print(f"{i}/{len(todo)} frasi, errori {len(failed)}", flush=True)
    print(f"frasi {len(todo) - len(failed)}, errori {failed[:20]}")


def write_index(ids):
    (ROOT / "docs/audio/voce.bin").write_bytes(np.array(sorted({int(i, 16) for i in ids}), "<u4").tobytes())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("voicevox")
    ap.add_argument("--termini", type=int, default=0, help="0 = tutti")
    ap.add_argument("--processi", type=int, default=4)
    ap.add_argument("--limite", type=int, default=0, help="registra solo le prime N (prova)")
    ap.add_argument("--frasi", action="store_true", help="registra le frasi di esempio")
    a = ap.parse_args()
    if a.frasi:
        return record_sentences(a.voicevox, a.processi)
    OUT.mkdir(parents=True, exist_ok=True)
    todo = choose(a.termini)
    print(f"{len(todo)} registrazioni previste", flush=True)
    ids, clash = {}, set()
    for p in todo[:a.limite] if a.limite else todo:
        other = ids.setdefault(file_id(key_of(p)), key_of(p))
        if other != key_of(p):
            clash.add(key_of(p))
    # Chi arriva secondo resta alla sintesi: la chiave va aggiunta a CLASH in docs/js/audio.js.
    print("collisioni:", sorted(clash), flush=True)
    todo = [p for p in todo if key_of(p) not in clash]
    todo = todo[:a.limite] if a.limite else todo
    done, failed = [], []
    with mp.get_context("spawn").Pool(a.processi, start, (a.voicevox,)) as pool:
        for i, (key, error) in enumerate(pool.imap_unordered(record, todo, chunksize=4), 1):
            (failed if error else done).append((key, error) if error else file_id(key))
            if i % 1000 == 0:
                print(f"{i}/{len(todo)}, errori {len(failed)}", flush=True)
    write_index(done)
    if not a.limite and not a.termini:  # via i file che non servono più
        for old in {p.stem for p in OUT.glob("*.mp3")} - set(done):
            (OUT / f"{old}.mp3").unlink()
    print(f"fatte {len(done)}, errori {len(failed)}")
    for key, error in failed[:60]:
        print("  ", key, error)


if __name__ == "__main__":
    main()
