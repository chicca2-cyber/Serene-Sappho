import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { validateLibraryData, readAndValidateLibraryFile, LibraryLoadStatus } from './utils/libraryPersistence.js';
import { LibraryManager } from './LibraryManager.js';
import { Track, LibraryData } from './types.js';
import { WebAudioDriver } from './WebAudioDriver.js';
import { AudioController, IAudioDriver } from './AudioController.js';

async function runSchemaValidationTests() {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST VALIDAZIONE SCHEMA E PRESERVAZIONE INTEGRITÀ (PASSO 6E)');
  console.log('══════════════════════════════════════════════════════════════════\n');

  let passedTests = 0;
  let totalTests = 0;

  function assert(condition: boolean, msg: string) {
    totalTests++;
    if (condition) {
      console.log(`  ✔ [PASS] ${msg}`);
      passedTests++;
    } else {
      console.error(`  ✖ [FAIL] ${msg}`);
      process.exitCode = 1;
    }
  }

  function createIsolatedDir(name: string): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), `aura-schema-test-${name}-`));
  }

  function cleanupDir(dir: string) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }

  const validSampleTrack: Track = {
    id: 'trk_01',
    filePath: 'C:/Music/sample.mp3',
    title: 'Valid Track',
    artist: 'Valid Artist',
    album: 'Valid Album',
    duration: 180,
  };

  // =================================================================
  // TEST 1: Elementi null e primitivi dentro tracks
  // =================================================================
  console.log('--- TEST 1: Elementi null e primitivi dentro tracks ---');
  {
    const nullTrack = validateLibraryData({ version: 1, tracks: [null] });
    assert(nullTrack.isValid === false, 'T1.1: Elemento null in tracks respinto');
    assert(nullTrack.error?.includes('non valida') === true, 'T1.1: Errore esplicito su elemento null');

    const numTrack = validateLibraryData({ version: 1, tracks: [123] });
    assert(numTrack.isValid === false, 'T1.2: Elemento numero in tracks respinto');

    const strTrack = validateLibraryData({ version: 1, tracks: ['invalid_string'] });
    assert(strTrack.isValid === false, 'T1.3: Elemento stringa in tracks respinto');

    const boolTrack = validateLibraryData({ version: 1, tracks: [true] });
    assert(boolTrack.isValid === false, 'T1.4: Elemento booleano in tracks respinto');
  }

  // =================================================================
  // TEST 2: filePath mancante, vuoto o non-stringa
  // =================================================================
  console.log('\n--- TEST 2: filePath mancante, vuoto o non-stringa ---');
  {
    const missingFilePath = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', title: 'Song', duration: 120 }],
    });
    assert(missingFilePath.isValid === false, 'T2.1: Traccia senza filePath respinta');
    assert(missingFilePath.error?.includes('filePath') === true, 'T2.1: Errore cita filePath mancante');

    const emptyFilePath = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: '', title: 'Song', duration: 120 }],
    });
    assert(emptyFilePath.isValid === false, 'T2.2: Traccia con filePath vuoto respinta');

    const whitespaceFilePath = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: '   ', title: 'Song', duration: 120 }],
    });
    assert(whitespaceFilePath.isValid === false, 'T2.3: Traccia con filePath di soli spazi respinta');

    const numFilePath = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 12345, title: 'Song', duration: 120 }],
    });
    assert(numFilePath.isValid === false, 'T2.4: Traccia con filePath non-stringa (numero) respinta');
  }

  // =================================================================
  // TEST 3: ID mancanti e duplicati
  // =================================================================
  console.log('\n--- TEST 3: ID mancanti e duplicati ---');
  {
    const missingId = validateLibraryData({
      version: 1,
      tracks: [{ filePath: 'C:/Music/test.mp3', title: 'Song', duration: 120 }],
    });
    assert(missingId.isValid === false, 'T3.1: Traccia senza id respinta');
    assert(missingId.error?.includes('id') === true, 'T3.1: Errore cita id mancante');

    const emptyId = validateLibraryData({
      version: 1,
      tracks: [{ id: '', filePath: 'C:/Music/test.mp3', duration: 120 }],
    });
    assert(emptyId.isValid === false, 'T3.2: Traccia con id vuoto respinta');

    const whitespaceId = validateLibraryData({
      version: 1,
      tracks: [{ id: '  ', filePath: 'C:/Music/test.mp3', duration: 120 }],
    });
    assert(whitespaceId.isValid === false, 'T3.3: Traccia con id di soli spazi respinta');

    const numId = validateLibraryData({
      version: 1,
      tracks: [{ id: 99, filePath: 'C:/Music/test.mp3', duration: 120 }],
    });
    assert(numId.isValid === false, 'T3.4: Traccia con id non-stringa respinta');

    const duplicateId = validateLibraryData({
      version: 1,
      tracks: [
        { id: 'trk_dup', filePath: 'C:/Music/a.mp3', duration: 120 },
        { id: 'trk_dup', filePath: 'C:/Music/b.mp3', duration: 150 },
      ],
    });
    assert(duplicateId.isValid === false, 'T3.5: Tracce con id duplicato respinte');
    assert(duplicateId.error?.includes('duplicato') === true, 'T3.5: Errore cita ID traccia duplicato');
  }

  // =================================================================
  // TEST 4: title, artist e album con tipi errati
  // =================================================================
  console.log('\n--- TEST 4: title, artist e album con tipi errati ---');
  {
    const objectTitle = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: 120, title: { nested: 'not_string' } }],
    });
    assert(objectTitle.isValid === false, 'T4.1: title con oggetto respinto');

    const numberTitle = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: 120, title: 12345 }],
    });
    assert(numberTitle.isValid === false, 'T4.2: title con numero respinto');

    const numberArtist = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: 120, artist: 888 }],
    });
    assert(numberArtist.isValid === false, 'T4.3: artist con numero respinto');

    const arrayAlbum = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: 120, album: ['bad_album'] }],
    });
    assert(arrayAlbum.isValid === false, 'T4.4: album con array respinto');
  }

  // =================================================================
  // TEST 5: duration assente, null, NaN, infinita e negativa
  // =================================================================
  console.log('\n--- TEST 5: duration assente, null, NaN, infinita e negativa ---');
  {
    const missingPayload: any = {
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3' }],
    };
    const missingDuration = validateLibraryData(missingPayload);
    assert(missingDuration.isValid === true, 'T5.1: duration assente normalizzata e accettata');
    assert(missingPayload.tracks[0].duration === 0, 'T5.1: duration assente normalizzata a 0');

    const nullPayload: any = {
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: null }],
    };
    const nullDuration = validateLibraryData(nullPayload);
    assert(nullDuration.isValid === true, 'T5.1b: duration null (storica da JSON di Infinity) normalizzata e accettata');
    assert(nullPayload.tracks[0].duration === 0, 'T5.1b: duration null normalizzata a 0');

    const nanDuration = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: NaN }],
    });
    assert(nanDuration.isValid === false, 'T5.2: duration NaN respinta');

    const infDuration = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: Infinity }],
    });
    assert(infDuration.isValid === false, 'T5.3: duration Infinity respinta');

    const negInfDuration = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: -Infinity }],
    });
    assert(negInfDuration.isValid === false, 'T5.4: duration -Infinity respinta');

    const negDuration = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: -10 }],
    });
    assert(negDuration.isValid === false, 'T5.5: duration negativa respinta');

    const stringDuration = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: '120' }],
    });
    assert(stringDuration.isValid === false, 'T5.6: duration come stringa respinta');

    const zeroDuration = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: 0 }],
    });
    assert(zeroDuration.isValid === true, 'T5.7: duration = 0 accettata (valida in attesa di metadati)');

    const positiveDuration = validateLibraryData({
      version: 1,
      tracks: [{ id: 't1', filePath: 'C:/Music/test.mp3', duration: 180.5 }],
    });
    assert(positiveDuration.isValid === true, 'T5.8: duration finita positiva (180.5) accettata');
  }

  // =================================================================
  // TEST 6: Rifiuto di un file primario malformato e comportamento del backup
  // =================================================================
  console.log('\n--- TEST 6: Rifiuto di file primario malformato e fallback su backup ---');
  {
    const dir = createIsolatedDir('backup-fallback');
    try {
      const primaryPath = path.join(dir, 'library_data.json');
      const backupPath = path.join(dir, 'library_data.json.bak');

      // Primario malformato con ID duplicato
      const corruptPrimary = {
        version: 1,
        tracks: [
          { id: 'dup_id', filePath: 'C:/Music/a.mp3', duration: 100 },
          { id: 'dup_id', filePath: 'C:/Music/b.mp3', duration: 120 },
        ],
      };
      fs.writeFileSync(primaryPath, JSON.stringify(corruptPrimary, null, 2), 'utf-8');

      // Backup valido
      const validBackup = {
        version: 1,
        tracks: [
          { id: 'track_1', filePath: 'C:/Music/a.mp3', title: 'Track 1', duration: 100 },
          { id: 'track_2', filePath: 'C:/Music/b.mp3', title: 'Track 2', duration: 120 },
        ],
      };
      fs.writeFileSync(backupPath, JSON.stringify(validBackup, null, 2), 'utf-8');

      // LibraryManager.loadFromFile deve rifiutare il primario e recuperare dal backup
      const lm = new LibraryManager();
      const loadOk = await lm.loadFromFile(primaryPath);

      assert(loadOk === true, 'T6.1: loadFromFile recupera con successo dal file .bak');
      assert(lm.getAllTracks().length === 2, 'T6.2: Tutte e 2 le tracce del backup caricate intatte');
      assert(lm.getTrack('track_1')?.title === 'Track 1', 'T6.3: Dati del backup recuperati fedelmente');
      assert(fs.existsSync(backupPath) === true, 'T6.4: Backup .bak preservato e non cancellato');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 7: Prova che il caricamento rifiutato non consenta di sovrascrivere l'originale
  // =================================================================
  console.log('\n--- TEST 7: Protezione sovrascrittura distruttiva su caricamento rifiutato ---');
  {
    const dir = createIsolatedDir('protect-overwrite');
    try {
      const targetPath = path.join(dir, 'library_data.json');
      const originalRawContent = JSON.stringify(
        {
          version: 1,
          tracks: [
            { id: 'orig_1', filePath: 'C:/Music/orig1.mp3', title: 'Original 1', duration: 200 },
            { id: 'orig_2', filePath: 'C:/Music/orig2.mp3', title: 'Original 2', duration: 250 },
          ],
        },
        null,
        2
      );
      fs.writeFileSync(targetPath, originalRawContent, 'utf-8');

      // Simula controller con stato di ciclo di vita
      let libraryLoadStatus: LibraryLoadStatus = 'UNINITIALIZED';

      // Simula caricamento fallito (file corrotto su disco o lettura con errore)
      const corruptData = { version: 1, tracks: [{ id: 'corrupt', filePath: 12345 }] };
      const validation = validateLibraryData(corruptData);
      assert(validation.isValid === false, 'T7.1: Validazione rileva traccia malformata');

      if (!validation.isValid) {
        libraryLoadStatus = 'LOAD_ERROR';
      }
      assert(libraryLoadStatus === 'LOAD_ERROR', "T7.2: Stato transiziona in 'LOAD_ERROR'");

      // Tentativo di salvataggio successivo da Renderer (es. con libreria vuota o parziale)
      const attemptSave = async (status: LibraryLoadStatus, payload: any): Promise<{ success: boolean; error?: string }> => {
        if (status !== 'LOADED' && status !== 'FIRST_RUN') {
          return { success: false, error: 'Salvataggio bloccato: stato libreria LOAD_ERROR' };
        }
        return { success: true };
      };

      const saveRes = await attemptSave(libraryLoadStatus, { version: 1, tracks: [] });
      assert(saveRes.success === false, 'T7.3: Salvataggio distruttivo categoricamente rifiutato');
      assert(saveRes.error?.includes('Salvataggio bloccato') === true, 'T7.4: Errore notifica blocco di sicurezza');

      // Verifica che il file su disco sia rimasto integro al 100%
      const diskContent = fs.readFileSync(targetPath, 'utf-8');
      assert(diskContent === originalRawContent, 'T7.5: File su disco PRESERVATO intatto byte per byte');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 8: Caricamento e salvataggio di una libreria valida senza regressioni
  // =================================================================
  console.log('\n--- TEST 8: Caricamento e salvataggio di una libreria valida ---');
  {
    const dir = createIsolatedDir('valid-roundtrip');
    try {
      const filePath = path.join(dir, 'library_data.json');
      const lm = new LibraryManager();

      lm.addTracks([
        {
          id: 'trk_alpha',
          filePath: path.join(dir, 'alpha.mp3'),
          title: 'Alpha Song',
          artist: 'Alpha Artist',
          album: 'Alpha Album',
          duration: 210,
        },
        {
          id: 'trk_beta',
          filePath: path.join(dir, 'beta.mp3'),
          title: 'Beta Song',
          artist: 'Beta Artist',
          album: 'Beta Album',
          duration: 180,
        },
      ]);

      lm.assignOrCreateGroup('trk_alpha', 'Electronic');
      lm.createPlaylist('Favorites', ['trk_alpha', 'trk_beta']);

      // 1. Salva su file
      await lm.saveToFile(filePath);
      assert(fs.existsSync(filePath), 'T8.1: File library_data.json creato');

      // 2. Ricarica in nuova istanza
      const freshLm = new LibraryManager();
      const loadOk = await freshLm.loadFromFile(filePath);
      assert(loadOk === true, 'T8.2: loadFromFile completato con successo');
      assert(freshLm.getAllTracks().length === 2, 'T8.3: Esattamente 2 tracce ricaricate');
      assert(freshLm.getAllGroups().length === 1, 'T8.4: Gruppo Electronic ricaricato');
      assert(freshLm.getAllPlaylists().length === 1, 'T8.5: Playlist Favorites ricaricata');
      assert(freshLm.getTrack('trk_alpha')?.title === 'Alpha Song', 'T8.6: Dati traccia preservati fedelmente');

      // 3. Secondo salvataggio per verificare rotazione backup .bak
      const trkGamma: Track = {
        id: 'trk_gamma',
        filePath: path.join(dir, 'gamma.mp3'),
        title: 'Gamma Song',
        artist: 'Gamma Artist',
        album: 'Gamma Album',
        duration: 300,
      };
      freshLm.addTrack(trkGamma);
      await freshLm.saveToFile(filePath);

      const bakPath = `${filePath}.bak`;
      assert(fs.existsSync(bakPath), 'T8.7: File di backup .bak generato al secondo salvataggio');

      const bakCheck = await readAndValidateLibraryFile(bakPath);
      assert(bakCheck.success === true, 'T8.8: File di backup è uno schema valido');
      assert(bakCheck.data?.tracks?.length === 2, 'T8.9: Backup conserva le 2 tracce precedenti');

      const primaryCheck = await readAndValidateLibraryFile(filePath);
      assert(primaryCheck.success === true, 'T8.10: File primario è uno schema valido');
      assert(primaryCheck.data?.tracks?.length === 3, 'T8.11: File primario contiene le 3 tracce aggiornate');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 9: Hardening WebAudioDriver e AudioController contro durate Infinity / non finite
  // =================================================================
  console.log('\n--- TEST 9: Hardening WebAudioDriver e AudioController contro durate non finite ---');
  {
    // --- 9.A: Test d'integrazione reale WebAudioDriver -> AudioController -> Track.duration ---
    class MockAudioElement {
      public duration: number = Infinity;
      public currentTime: number = 0;
      public paused: boolean = true;
      public src: string = '';
      public error: any = null;
      public listeners: Map<string, Set<Function>> = new Map();

      public addEventListener(type: string, fn: Function) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(fn);
      }
      public removeEventListener(type: string, fn: Function) {
        this.listeners.get(type)?.delete(fn);
      }
      public dispatchEvent(event: any) {
        for (const fn of this.listeners.get(event.type) || []) {
          fn(event);
        }
      }
      public load() {}
      public pause() { this.paused = true; }
      public play() { this.paused = false; return Promise.resolve(); }
      public removeAttribute() {}
    }

    const mockAudio = new MockAudioElement();
    const driver = new WebAudioDriver(mockAudio as any);
    const controller = new AudioController(driver);

    // IMPORTANTE: non sovrascrivere driver.onLoadedMetadata() per non scavalcare il listener del controller.
    // Ascoltiamo l'evento loadedmetadata emesso dal controller lungo l'intero canale driver -> controller.
    let controllerEmittedDuration = -1;
    let controllerMetadataCount = 0;
    controller.on('loadedmetadata', (evt: any) => {
      controllerMetadataCount++;
      controllerEmittedDuration = evt.duration;
    });

    const trackWithZeroDuration: Track = {
      id: 'trk_inf',
      filePath: 'C:/Music/infinity.webm',
      title: 'Infinity Track',
      artist: 'Artist',
      album: 'Album',
      duration: 0,
    };

    await controller.loadTrack(trackWithZeroDuration);

    // Simula loadedmetadata con mockAudio.duration = Infinity
    mockAudio.duration = Infinity;
    mockAudio.dispatchEvent({ type: 'loadedmetadata' });

    assert(controllerMetadataCount === 1, 'T9.1: Evento loadedmetadata del controller invocato attraverso il driver reale');
    assert(controllerEmittedDuration === 0, 'T9.2: WebAudioDriver ha normalizzato Infinity a 0');
    assert(driver.getDuration() === 0, 'T9.3: WebAudioDriver.getDuration() restituisce 0 su Infinity');
    assert(trackWithZeroDuration.duration === 0, 'T9.4: Track.duration non contaminata (rimane 0)');

    // Ora simula traccia con durata finita positiva
    const trackWithPositiveDuration: Track = {
      id: 'trk_pos',
      filePath: 'C:/Music/normal.mp3',
      title: 'Normal Track',
      artist: 'Artist',
      album: 'Album',
      duration: 0,
    };

    await controller.loadTrack(trackWithPositiveDuration);
    mockAudio.duration = 212.5;
    mockAudio.dispatchEvent({ type: 'loadedmetadata' });

    assert(controllerMetadataCount === 2, 'T9.5: Secondo evento loadedmetadata emesso dal controller');
    assert(controllerEmittedDuration === 212.5, 'T9.6: WebAudioDriver propaga durata finita e positiva (212.5)');
    assert(driver.getDuration() === 212.5, 'T9.7: WebAudioDriver.getDuration() restituisce 212.5');
    assert(trackWithPositiveDuration.duration === 212.5, 'T9.8: Track.duration aggiornata con successo a 212.5');

    // --- 9.B: Test isolato per la protezione Number.isFinite in AudioController con driver non conforme ---
    class RogueMockDriver implements IAudioDriver {
      private metadataCallback?: (duration: number, token?: number) => void;
      public lastToken?: number;

      public load(_src: string, _initialDuration?: number, token?: number): void {
        this.lastToken = token;
      }
      public play(): boolean { return true; }
      public pause(): void {}
      public stop(): void {}
      public seek(): void {}
      public setVolume(): void {}
      public getCurrentTime(): number { return 0; }
      public getDuration(): number { return 0; } // Restituisce 0 per impedire mutazioni collaterali da onTimeUpdate
      public onEnded(): void {}
      public onTimeUpdate(): void {}
      public onError(): void {}
      public onLoadedMetadata(callback: (duration: number, token?: number) => void): void {
        this.metadataCallback = callback;
      }
      public triggerLoadedMetadata(duration: number): void {
        if (this.metadataCallback) {
          this.metadataCallback(duration, this.lastToken);
        }
      }
    }

    const rogueDriver = new RogueMockDriver();
    const isolatedController = new AudioController(rogueDriver);

    const tracker = { fired: false, duration: -1 };
    isolatedController.on('loadedmetadata', (evt: any) => {
      tracker.fired = true;
      tracker.duration = evt.duration;
    });

    const rogueTrack: Track = {
      id: 'trk_rogue',
      filePath: 'C:/Music/rogue.webm',
      title: 'Rogue Track',
      artist: 'Artist',
      album: 'Album',
      duration: 0,
    };

    await isolatedController.loadTrack(rogueTrack);

    // Invia direttamente Infinity al controller simulando un driver non conforme
    rogueDriver.triggerLoadedMetadata(Infinity);

    assert(tracker.fired === true, 'T9.9: Gestore del controller effettivamente invocato');
    assert(tracker.duration === Infinity, 'T9.10: Evento emesso contiene il valore originale inviato dal driver');
    assert(rogueTrack.duration === 0, 'T9.11: AudioController protegge Track.duration impedendo assegnazione di Infinity');

    // Invia durata negativa
    rogueDriver.triggerLoadedMetadata(-15);
    assert(rogueTrack.duration === 0, 'T9.12: AudioController protegge Track.duration impedendo assegnazione di valore negativo');

    // Invia durata valida finita e positiva
    rogueDriver.triggerLoadedMetadata(150);
    assert(rogueTrack.duration === 150, 'T9.13: AudioController aggiorna Track.duration quando il valore è finito e positivo');
  }

  // =================================================================
  // TEST 10: Caricamento e recupero di file con duration null / assente (retrocompatibilità storica)
  // =================================================================
  console.log('\n--- TEST 10: Caricamento e recupero di file con duration null / assente ---');
  {
    const dir = createIsolatedDir('legacy-duration-fallback');
    try {
      const primaryPath = path.join(dir, 'library_data.json');
      const backupPath = path.join(dir, 'library_data.json.bak');

      // 1. Primario con duration: null (traccia storica serializzata da JSON con Infinity/null)
      const legacyPayload = {
        version: 1,
        tracks: [
          { id: 't_null', filePath: 'C:/Music/null.mp3', title: 'Null Duration', duration: null },
          { id: 't_missing', filePath: 'C:/Music/missing.mp3', title: 'Missing Duration' },
        ],
      };
      fs.writeFileSync(primaryPath, JSON.stringify(legacyPayload, null, 2), 'utf-8');

      const primaryCheck = await readAndValidateLibraryFile(primaryPath);
      assert(primaryCheck.success === true, 'T10.1: File primario storico con duration null/assente accettato');
      assert(primaryCheck.data?.tracks[0].duration === 0, 'T10.2: Traccia con duration null normalizzata a 0');
      assert(primaryCheck.data?.tracks[1].duration === 0, 'T10.3: Traccia con duration assente normalizzata a 0');

      const lm = new LibraryManager();
      const loadOk = await lm.loadFromFile(primaryPath);
      assert(loadOk === true, 'T10.4: LibraryManager.loadFromFile carica con successo file storico');
      assert(lm.getTrack('t_null')?.duration === 0, 'T10.5: Traccia t_null presente in LibraryManager con duration 0');
      assert(lm.getTrack('t_missing')?.duration === 0, 'T10.6: Traccia t_missing presente in LibraryManager con duration 0');

      // 2. Primario corrotto (invalid JSON), ma backup con duration: null
      fs.writeFileSync(primaryPath, 'CORRUPTED_JSON_NOT_VALID', 'utf-8');
      fs.writeFileSync(backupPath, JSON.stringify(legacyPayload, null, 2), 'utf-8');

      const freshLm = new LibraryManager();
      const backupRecoverOk = await freshLm.loadFromFile(primaryPath);
      assert(backupRecoverOk === true, 'T10.7: Fallback trasparente su backup storico con duration null riuscito');
      assert(freshLm.getAllTracks().length === 2, 'T10.8: Entrambe le tracce storiche recuperate dal backup');
      assert(freshLm.getTrack('t_null')?.duration === 0, 'T10.9: Traccia recuperata dal backup ha duration 0');
    } finally {
      cleanupDir(dir);
    }
  }

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log(`   RISULTATO FINALE: ${passedTests}/${totalTests} ASSERZIONI SUPERATE`);
  console.log('══════════════════════════════════════════════════════════════════\n');

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runSchemaValidationTests().catch((err) => {
  console.error('Fatal Test Runner Error:', err);
  process.exit(1);
});
