# Jisho Accento

Dizionario italiano-giapponese con accento tonale e pronuncia audio. Sito statico: nessun server, nessuna build, nessuna chiave API.

- **Ricerca** in italiano (anche con articoli, plurali, accenti mancanti o refusi), kanji, kana e rōmaji. Circa 35.000 voci italiane.
- **Accento**: altezza disegnata mora per mora, tipo (平板, 頭高, 中高, 尾高) e varianti. Gli accenti non attestati sono segnalati come «stimati».
- **Audio** normale, lento e con la particella が. Le parole più usate sono registrate con la voce neurale VOICEVOX:九州そら, le altre sintetizzate nel browser. In entrambi i casi l'intonazione è imposta dai dati, quindi corrisponde al disegno. Si può scegliere anche la voce giapponese del dispositivo, se c'è.
- **Elenco** di tutte le voci per lettera, con filtro parole o espressioni.
- **Preferiti e ricerche recenti**, salvati solo nel browser.

## Avvio

```sh
npm start   # http://localhost:8000 (richiede python3)
npm test    # richiede Node 20 o successivo
```

Per pubblicarlo su GitHub Pages: Settings → Pages → Deploy from a branch, cartella `/docs`.

## Struttura

| Percorso | Contenuto |
| --- | --- |
| `docs/` | il sito |
| `docs/js/kana.js` | more, rōmaji, schemi di accento |
| `docs/js/synth.js` | etichette fonetiche, curva di intonazione, ponte WebAssembly |
| `docs/js/search.js` | ricerca |
| `tools/build_data.py` | genera `docs/data/dizionario.json` |
| `tools/integrazioni.json` | voci corrette o aggiunte a mano: sostituiscono quelle importate |
| `tools/registra_voce.py` | registra le parole con VOICEVOX in `docs/audio/voce/` |
| `tools/synth/` | sorgente e build di `docs/audio/synth.wasm` |

Per correggere una voce, modifica `tools/integrazioni.json` (`{lettura}` forza la lettura, per esempio `縁{ふち}`) e rigenera:

```sh
pip install pyopenjtalk-plus
npm pack @langle/it-ja && tar xzf langle-it-ja-*.tgz
curl -O https://raw.githubusercontent.com/mifunetoshiro/kanjium/master/data/source_files/raw/accents.txt
python3 tools/build_data.py package accents.txt
```

## Limiti

- Circa il 60% dei termini giapponesi ha un accento attestato; gli altri, soprattutto frasi, sono stimati.
- Parte delle traduzioni di partenza è scritta da un'IA.
- I verbi italiani si cercano all'infinito.

## Fonti e licenze

- Traduzioni: [@langle/it-ja](https://www.npmjs.com/package/@langle/it-ja), da Wikizionario, ウィクショナリー, Wikidata e altre fonti, CC BY-SA 4.0.
- Accenti: [Kanjium](https://github.com/mifunetoshiro/kanjium). «The pitch accent notation, verb particle data, phonetics, homonyms and other additions or modifications to EDICT, KANJIDIC or KRADFILE were provided by Uros O. through his free database.» CC BY-SA 4.0.
- `docs/data/dizionario.json` deriva da queste fonti (selezionate, unite e riformattate) ed è distribuito con licenza CC BY-SA 4.0.
- Registrazioni in `docs/audio/voce/`: **VOICEVOX:九州そら**. Uso gratuito con questa dicitura, secondo le [condizioni della voce](https://zunko.jp/con_ongen_kiyaku.html), che valgono anche per chi riutilizza i file.
- Sintesi nel browser: hts_engine API (BSD) e voce «Mei» (CC BY 3.0), Nagoya Institute of Technology. Testi in `docs/audio/LICENZE.txt`.
