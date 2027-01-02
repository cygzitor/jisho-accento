# Jisho Accento

Dizionario italiano-giapponese con accento tonale e pronuncia audio. Sito statico: nessun server, nessuna build, nessuna chiave API.

- **Ricerca** in italiano (anche con articoli, plurali, accenti mancanti o refusi), kanji, kana e rōmaji. Si trovano anche le forme coniugate: «ho mangiato» porta a *mangiare*, 食べました a 食べる. Circa 35.000 voci italiane.
- **Accento**: altezza disegnata mora per mora, tipo (平板, 頭高, 中高, 尾高) e varianti. Gli accenti non attestati sono segnalati come «stimati».
- **Audio** normale, lento e con la particella が. Le parole sono registrate con la voce neurale VOICEVOX:九州そら; quelle volgari, escluse dalle condizioni della voce, e poche altre sono sintetizzate nel browser. In entrambi i casi l'intonazione è imposta dai dati, quindi corrisponde al disegno. Si può scegliere anche la voce giapponese del dispositivo, se c'è.
- **Coniugazione** di verbi e aggettivi in -i, con accento e audio di ogni forma.
- **Informazioni**: lettura sopra i kanji, livello JLPT indicativo, registro (onorifico, umile, colloquiale…), gruppo del verbo.
- **Frasi di esempio** da Tatoeba per le parole comuni, con traduzione e audio.
- **Senza connessione** dopo la prima visita; le registrazioni si salvano quando si ascoltano o si aggiunge una parola ai preferiti.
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
| `docs/js/conjugate.js` | coniugazione giapponese con accento |
| `docs/sw.js` | uso senza connessione |
| `tools/build_data.py` | genera `docs/data/dizionario.json` |
| `tools/integrazioni.json` | voci corrette o aggiunte a mano: sostituiscono quelle importate |
| `tools/info_parole.py`, `tools/jlpt_base.json` | livello JLPT, registro, classe del verbo |
| `docs/data/argomenti.json` | argomenti dell’elenco, scelti a mano (da un’IA): `[[argomento, [[gruppo, ["mela", "pesca\|2"]]]]]`; il numero dopo la barra è il significato da mostrare |
| `docs/data/uso.json` | spiegazioni «Quale scegliere?», scritte a mano (da un’IA): `parola: {intro, uso: [[giapponese, spiegazione]]}`, oppure il nome di un’altra voce |
| `tools/kanji.py`, `tools/kanji_it.json` | genera `docs/data/kanji.json` e `docs/data/tratti.json`; significati italiani dei kanji, scritti a mano (da un’IA) |
| `tools/verbi_italiani.py` | genera `docs/data/verbi.json` |
| `tools/esempi.py` | genera `docs/data/esempi.json` |
| `tools/coniugazioni.mjs` | elenca le forme coniugate da registrare |
| `tools/registra_voce.py` | registra parole e frasi con VOICEVOX in `docs/audio/` |
| `tools/synth/` | sorgente e build di `docs/audio/synth.wasm` |

Per correggere una voce, modifica `tools/integrazioni.json` (`{lettura}` forza la lettura, per esempio `縁{ふち}`) e rigenera:

```sh
pip install pyopenjtalk-plus
npm pack @langle/it-ja && tar xzf langle-it-ja-*.tgz
curl -O https://raw.githubusercontent.com/mifunetoshiro/kanjium/master/data/source_files/raw/accents.txt
curl -O https://raw.githubusercontent.com/mifunetoshiro/kanjium/master/data/kanjidb.sqlite
# jmdict-eng-*.json da https://github.com/scriptin/jmdict-simplified/releases
python3 tools/build_data.py package accents.txt jmdict-eng-3.6.2.json kanjidb.sqlite
```

## Limiti

- Circa il 60% dei termini giapponesi ha un accento attestato; gli altri, soprattutto frasi, sono stimati.
- Parte delle traduzioni di partenza è scritta da un'IA.
- Le spiegazioni d’uso e i significati italiani dei kanji sono scritti da un’IA e non rivisti da un madrelingua.
- Le 2.000 parole italiane più comuni sono state rilette da un'IA e corrette; le altre no.
- L'accento delle forme coniugate è calcolato con regole. I livelli JLPT non sono ufficiali.
- Molte frasi giapponesi e italiane sono collegate attraverso una terza lingua, quindi la traduzione può essere libera.

## Fonti e licenze

- Traduzioni: [@langle/it-ja](https://www.npmjs.com/package/@langle/it-ja), da Wikizionario, ウィクショナリー, Wikidata e altre fonti, CC BY-SA 4.0.
- Accenti: [Kanjium](https://github.com/mifunetoshiro/kanjium). «The pitch accent notation, verb particle data, phonetics, homonyms and other additions or modifications to EDICT, KANJIDIC or KRADFILE were provided by Uros O. through his free database.» CC BY-SA 4.0.
- `docs/data/dizionario.json` deriva da queste fonti (selezionate, unite e riformattate) ed è distribuito con licenza CC BY-SA 4.0.
- Registro, classe dei verbi: [JMdict](https://www.edrdg.org/jmdict/j_jmdict.html), © EDRDG, CC BY-SA 4.0, da jmdict-simplified. Livelli JLPT dei composti: Kanjium.
- Kanji: letture, tratti, radicali, parti e livello da KANJIDIC (© EDRDG) attraverso Kanjium, CC BY-SA 4.0; significati in italiano scritti per questo progetto. Disegno dei tratti (`docs/data/tratti.json`): [KanjiVG](https://kanjivg.tagaini.net/), © Ulrich Apel, CC BY-SA 3.0, coordinate arrotondate; stessa licenza.
- Frasi di esempio: [Tatoeba](https://tatoeba.org), CC BY 2.0 FR; numero e autori accanto a ogni frase.
- Forme dei verbi italiani: Morph-it! (CC BY-SA 2.0), dal pacchetto italian-verbs-dict. `docs/data/verbi.json` ha la stessa licenza.
- Registrazioni in `docs/audio/voce/` e `docs/audio/frasi/`: **VOICEVOX:九州そら**. Uso gratuito con questa dicitura, secondo le [condizioni della voce](https://zunko.jp/con_ongen_kiyaku.html), che valgono anche per chi riutilizza i file.
- Sintesi nel browser: hts_engine API (BSD) e voce «Mei» (CC BY 3.0), Nagoya Institute of Technology. Testi in `docs/audio/LICENZE.txt`.
