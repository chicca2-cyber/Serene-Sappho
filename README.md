# Serene Sappho

Lettore musicale desktop (*Music Player*) ad alta fedeltà per Windows della famiglia **Serene**, basato su **Electron**, **React 19**, **TypeScript**, **Vite** e **Tailwind CSS v4**, con motore Web Audio API lineare, doppia skin (`Industrial` E-Ink/Tape Deck e `Classic` Dark Hi-Fi) e moduli DSP digitali a innesto completamente disaccoppiati.

## Caratteristiche Principali

- **Motore Audio Lineare (`WebAudioDriver`, `AudioController`, `MediaPlayer`):**
  - Catena `MediaElementAudioSourceNode -> [Insert Chain] -> GainNode -> destination` priva di compressori/AGC automatici.
  - Curva di volume percettiva cubica sul solo `GainNode` (`MAX_GAIN = 0.40`) con de-zippering lineare a 50 ms e `HTMLAudioElement` a guadagno unitario (`1.0`).
  - Protocollo locale `media://` sicuro (Range HTTP 206, validazione percorsi e protezione da path-traversal).
- **Interfaccia & Waveform RMS Dinamica:**
  - Generazione profilo waveform RMS via `OfflineAudioContext` con cache LRU (`waveformService.ts`).
  - Doppia skin intercambiabile istantaneamente dall'icona brand nella sidebar (`Industrial` con `VinylDeck` rotante e `Classic` scura).
- **Usabilità & Gestione Libreria:**
  - Scorciatoie da tastiera (`Q`/`E`, `Spazio`, frecce seek/volume, mute/shuffle/repeat, `Ctrl+F`) e supporto Media Keys di sistema (`navigator.mediaSession`).
  - Persistenza sessione utente in `localStorage` (`aura_player_session_v1`).
  - Scansione cartelle con `music-metadata` (estrazione copertine, `bitrate` e `sampleRate`), ordinamento multi-criterio (`default`, `title`, `artist`, `duration`), rimozione sicura dalla libreria (senza toccare i file su disco) e verifica file mancanti (`library:check-missing-tracks`).
- **Add-on DSP Modulari a Innesto (`src/addons/`):**
  - **`src/addons/dsp-tone/` (Tone Processor):** EQ digitale a 3 bande (`LOW` 100 Hz, `MID` 1 kHz, `HIGH` 8 kHz) + controllo `TILT` + filtri `HPF`/`LPF` con clamping sotto Nyquist + `Auto-Headroom`, True Bypass `Dry/Wet`, rampe Chromium-safe (`cancelAndHoldAtTime` con fallback), 4 manopole rotanti tattili (`RotaryKnob.tsx`) con colonna di 5 micro-LED a 3 stati (`0 dB` spento, `+` bianco, `-` arancione `#DF5830`) e persistenza dedicata (`aura_dsp_tone_v1`).
  - **`src/addons/spatial-8d/` (Spatial 8D / 16D):** virtualizzazione binaurale `8D` (`1%–50%`) / `16D` (`51%–100%`) con crossover Linkwitz-Riley 24 dB/oct a `130 Hz` allineato in fase e ritardo (`0.3 ms`, gain `0.707`), orbita 360° sincronizzata seno/coseno (`PeriodicWave`), micro-ritardo ITD (`0–0.6 ms`), Early Reflections feedforward a 4 tap, secondo strato `16D` con ritardi Haas (`6 ms`/`14 ms`), slitta verticale tattile incassata con tacche di soglia al `50%` (`Spatial8DControl.tsx`) e persistenza dedicata (`aura_spatial_8d_v1`).
  - Concatenazione in serie tramite `composeInsertChain` in `src/App.tsx` sul punto di insert `IWebAudioInsert` di `WebAudioDriver.ts`, senza dipendenze tra i due add-on.

## Requisiti e Avvio Rapido

- **Node.js** 20+ e **npm**

```bash
# 1. Installazione dipendenze
npm ci

# 2. Avvio server di sviluppo Vite
npm run dev

# 3. Avvio applicazione Electron
npm run app

# 4. Verifica TypeScript e build di produzione
npx tsc --noEmit
npm run build

# 5. Esecuzione suite completa di test (17 suite)
npm test
```

### Packaging Portatile Windows

Lo script `tools/crea_portatile.ps1` assembla una cartella portatile pronta all'uso in `release/Serene-Sappho-Portable` (percorso personalizzabile tramite `-OutDir`):

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\crea_portatile.ps1
```

## Struttura del Repository

```text
├── electron/                 # Main process, preload e protocollo media://
├── src/
│   ├── addons/
│   │   ├── dsp-tone/         # Modulo DSP Tone Rack isolato + test-dsp-tone.ts
│   │   └── spatial-8d/       # Modulo Spatial 8D/16D isolato + test-spatial-8d.ts
│   ├── components/           # Componenti UI Classic e Industrial
│   ├── hooks/                # Scorciatoie tastiera, MediaSession, auto-scroll
│   ├── utils/                # Persistenza libreria/sessione e waveformService
│   ├── App.tsx               # Shell principale e composeInsertChain
│   ├── WebAudioDriver.ts     # Driver Web Audio API con punto di insert opzionale
│   └── run-all-tests.ts      # Auto-discovery ed esecuzione di tutte le suite
├── tools/
│   └── crea_portatile.ps1    # Script packaging build portatile Windows
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

## Design & Trasparenza sullo Sviluppo

La **seconda skin (*Industrial*)** — dall'impaginazione delle plance e del *VinylDeck* fino al design dei controlli tattili — è stata **interamente ideata e progettata da me**, mentre la skin iniziale (*Classic*) nasce semplicemente come layout scuro di base ispirato ai tradizionali player streaming in stile Spotify.

La stesura del codice sorgente (React, TypeScript, Electron e motori DSP Web Audio) è stata invece realizzata con l'assistenza dell'Intelligenza Artificiale, guidata passo dopo passo nella struttura dei moduli e **verificata manualmente** attraverso test funzionali diretti sull'applicazione.

*(Nota tecnica: il progetto nasce internamente con nome in codice `Aura Music Player`, per cui le chiavi `localStorage` e la cartella dati locale mantengono i prefissi originali per preservare la compatibilità delle librerie salvate.)*

## Feedback, Segnalazioni e Miglioramenti

Il progetto è distribuito in forma aperta e gratuita. Se provi il player, ispezioni il codice o hai esperienza in ambito Web Audio, Electron o TypeScript e noti bug, comportamenti migliorabili o piccole revisioni architetturali utili, **ogni contributo costruttivo è il benvenuto**:

- Puoi aprire una **Issue** su questo repository per segnalare un problema o proporre un miglioramento tecnico.
- Se hai modificato o ottimizzato una parte del codice, puoi inviare una **Pull Request** spiegando brevemente l'intervento.

> **Nota sul primo avvio (Windows):** Essendo un eseguibile open source privo di firma digitale commerciale, al primo avvio Windows Defender e SmartScreen effettuano una verifica di sicurezza che può richiedere **10–20 secondi** prima che compaia la finestra (e mostrare l'avviso *"PC protetto da Windows"*: clicca su **Ulteriori informazioni** → **Esegui comunque**). Dal secondo avvio in poi l'apertura è immediata. Per prestazioni ottimali, estrai la cartella in un percorso locale fuori da OneDrive.

## Licenza

Distribuito sotto licenza [MIT](./LICENSE).
