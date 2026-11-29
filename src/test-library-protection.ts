import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { validateLibraryData, readAndValidateLibraryFile, LibraryLoadStatus } from './utils/libraryPersistence.js';
import { LibraryManager } from './LibraryManager.js';
import { LibraryData, Track } from './types.js';

async function runLibraryProtectionTests() {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST PROTEZIONE DA PERDITA DATI DELLA LIBRERIA (STEP 4B)');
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

  // Helper per creare directory isolate di test
  function createIsolatedDir(name: string): string {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `aura-lib-test-${name}-`));
    return tmp;
  }

  function cleanupDir(dir: string) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }

  // Controller che incapsula la logica del Main Process applicata a una directory temporanea
  class MainLibraryProtectionSimulator {
    public libraryLoadStatus: LibraryLoadStatus = 'UNINITIALIZED';
    public targetPath: string;
    public backupPath: string;

    constructor(dir: string) {
      this.targetPath = path.join(dir, 'library_data.json');
      this.backupPath = path.join(dir, 'library_data.json.bak');
    }

    public async loadData(): Promise<{
      success: boolean;
      isFirstRun?: boolean;
      recoveredFromBackup?: boolean;
      tracks: any[];
      groups: any[];
      playlists: any[];
      error?: string;
    }> {
      // 1. Primo avvio se né primario né backup esistono
      if (!fs.existsSync(this.targetPath)) {
        this.libraryLoadStatus = 'FIRST_RUN';
        return { success: true, isFirstRun: true, tracks: [], groups: [], playlists: [] };
      }

      // 2. Prova primario
      const primaryRes = await readAndValidateLibraryFile(this.targetPath);
      let parsed: any = null;
      let recovered = false;

      if (primaryRes.success && primaryRes.data) {
        parsed = primaryRes.data;
        this.libraryLoadStatus = 'LOADED';
        if (!fs.existsSync(this.backupPath)) {
          try {
            await fs.promises.copyFile(this.targetPath, this.backupPath);
          } catch {}
        }
      } else {
        // 3. Fallback su backup
        if (fs.existsSync(this.backupPath)) {
          const bakRes = await readAndValidateLibraryFile(this.backupPath);
          if (bakRes.success && bakRes.data) {
            parsed = bakRes.data;
            recovered = true;
            this.libraryLoadStatus = 'LOADED';
          }
        }
      }

      if (!parsed) {
        this.libraryLoadStatus = 'LOAD_ERROR';
        return {
          success: false,
          error: `Caricamento fallito: ${primaryRes.error}`,
          tracks: [],
          groups: [],
          playlists: [],
        };
      }

      return {
        success: true,
        recoveredFromBackup: recovered,
        tracks: parsed.tracks || [],
        groups: parsed.groups || [],
        playlists: parsed.playlists || [],
      };
    }

    public async saveData(data: unknown): Promise<{ success: boolean; error?: string; path?: string }> {
      // Barriera di sicurezza
      if (this.libraryLoadStatus !== 'LOADED' && this.libraryLoadStatus !== 'FIRST_RUN') {
        return {
          success: false,
          error: `Salvataggio bloccato per sicurezza: stato libreria '${this.libraryLoadStatus}' non valido.`,
        };
      }

      const val = validateLibraryData(data);
      if (!val.isValid) {
        return { success: false, error: val.error };
      }

      const payload = data as Record<string, any>;

      // Se targetPath esiste ed è valido, aggiorna backup
      if (fs.existsSync(this.targetPath)) {
        try {
          const check = await readAndValidateLibraryFile(this.targetPath);
          if (check.success) {
            await fs.promises.copyFile(this.targetPath, this.backupPath);
          }
        } catch {}
      }

      const tempPath = `${this.targetPath}.tmp`;
      await fs.promises.writeFile(tempPath, JSON.stringify(payload, null, 2), 'utf-8');
      await fs.promises.rename(tempPath, this.targetPath);

      this.libraryLoadStatus = 'LOADED';
      return { success: true, path: this.targetPath };
    }
  }

  const sampleTrack: Track = {
    id: 'trk_01',
    title: 'Test Song',
    artist: 'Test Artist',
    album: 'Test Album',
    duration: 180,
    filePath: 'C:/Music/test.mp3',
  };

  // =================================================================
  // TEST 1: Primo avvio senza file: caricamento vuoto consentito e primo salvataggio valido
  // =================================================================
  console.log('[TEST 1] Primo avvio senza file:');
  {
    const dir = createIsolatedDir('first-run');
    try {
      const sim = new MainLibraryProtectionSimulator(dir);
      assert(!fs.existsSync(sim.targetPath), 'File libreria inizialmente non esistente');

      const loadRes = await sim.loadData();
      assert(loadRes.success === true, 'loadData ha successo al primo avvio');
      assert(loadRes.isFirstRun === true, 'Flag isFirstRun è true');
      assert(loadRes.tracks.length === 0, 'Libreria restituita vuota');
      assert(sim.libraryLoadStatus === 'FIRST_RUN', "Stato interno è 'FIRST_RUN'");

      // Primo salvataggio dopo il primo avvio
      const saveRes = await sim.saveData({
        version: 1,
        lastUpdated: new Date().toISOString(),
        tracks: [sampleTrack],
        groups: [],
        playlists: [],
      });

      assert(saveRes.success === true, 'Primo salvataggio ha successo');
      assert(fs.existsSync(sim.targetPath), 'File libreria creato su disco');
      assert(sim.libraryLoadStatus === 'LOADED', "Stato aggiornato a 'LOADED'");

      const onDisk = JSON.parse(fs.readFileSync(sim.targetPath, 'utf-8'));
      assert(onDisk.tracks.length === 1 && onDisk.tracks[0].id === 'trk_01', 'Dati salvati correttamente');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 2: File esistente valido: caricamento e salvataggio normali
  // =================================================================
  console.log('\n[TEST 2] File esistente valido:');
  {
    const dir = createIsolatedDir('valid-file');
    try {
      const sim = new MainLibraryProtectionSimulator(dir);
      const initialData: LibraryData = {
        version: 1,
        lastUpdated: new Date().toISOString(),
        tracks: [sampleTrack],
        groups: [{ id: 'grp_1', name: 'Synthwave', trackIds: ['trk_01'], createdAt: '', updatedAt: '' }],
        playlists: [],
      };
      fs.writeFileSync(sim.targetPath, JSON.stringify(initialData, null, 2), 'utf-8');

      const loadRes = await sim.loadData();
      assert(loadRes.success === true, 'Caricamento file esistente riuscito');
      assert(loadRes.tracks.length === 1, '1 traccia caricata');
      assert(loadRes.groups.length === 1, '1 gruppo caricato');
      assert(sim.libraryLoadStatus === 'LOADED', "Stato impostato su 'LOADED'");

      // Aggiunge una seconda traccia e salva
      const sampleTrack2: Track = { ...sampleTrack, id: 'trk_02', title: 'Song 2' };
      const saveRes = await sim.saveData({
        ...initialData,
        tracks: [sampleTrack, sampleTrack2],
      });
      assert(saveRes.success === true, 'Salvataggio riuscito');

      // Verifica che il backup .bak sia stato creato con la versione precedente (1 traccia)
      assert(fs.existsSync(sim.backupPath), 'File di backup .bak creato');
      const bakContent = JSON.parse(fs.readFileSync(sim.backupPath, 'utf-8'));
      assert(bakContent.tracks.length === 1, 'Backup .bak conserva versione precedente (1 traccia)');

      const currentContent = JSON.parse(fs.readFileSync(sim.targetPath, 'utf-8'));
      assert(currentContent.tracks.length === 2, 'File corrente contiene 2 tracce aggiornate');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 3: File principale corrotto e backup valido: recupero senza perdita del backup
  // =================================================================
  console.log('\n[TEST 3] File principale corrotto e backup valido (Recupero):');
  {
    const dir = createIsolatedDir('corrupt-recover');
    try {
      const sim = new MainLibraryProtectionSimulator(dir);
      // Scrive file principale corrotto (JSON troncato a metà)
      fs.writeFileSync(sim.targetPath, '{"version":1, "tracks":[{"id":"trk_corrupt", "title":', 'utf-8');

      // Scrive file backup valido
      const validBackup: LibraryData = {
        version: 1,
        lastUpdated: new Date().toISOString(),
        tracks: [sampleTrack],
        groups: [],
        playlists: [],
      };
      fs.writeFileSync(sim.backupPath, JSON.stringify(validBackup, null, 2), 'utf-8');

      const loadRes = await sim.loadData();
      assert(loadRes.success === true, 'Caricamento ha successo tramite recupero');
      assert(loadRes.recoveredFromBackup === true, 'Flag recoveredFromBackup è true');
      assert(loadRes.tracks.length === 1 && loadRes.tracks[0].id === 'trk_01', 'Tracce recuperate intatte dal backup');
      assert(sim.libraryLoadStatus === 'LOADED', "Stato impostato su 'LOADED'");

      // Verifica che il file di backup non sia stato cancellato durante il recupero
      assert(fs.existsSync(sim.backupPath), 'Backup .bak preservato e non cancellato');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 4: File principale corrotto e nessun backup valido: salvataggio distruttivo rifiutato; file originali preservati
  // =================================================================
  console.log('\n[TEST 4] File principale corrotto e nessun backup valido:');
  {
    const dir = createIsolatedDir('corrupt-nobak');
    try {
      const sim = new MainLibraryProtectionSimulator(dir);
      const corruptContent = 'CORRUPTED_RAW_BINARY_DATA_{{{}}}';
      fs.writeFileSync(sim.targetPath, corruptContent, 'utf-8');

      const loadRes = await sim.loadData();
      assert(loadRes.success === false, 'loadData fallisce correttamente');
      assert(loadRes.tracks.length === 0, 'Nessuna traccia esposta');
      assert(sim.libraryLoadStatus === 'LOAD_ERROR', "Stato bloccato su 'LOAD_ERROR'");

      // Tentativo di salvataggio da parte di un renderer non sincronizzato con libreria vuota
      const destructiveSaveAttempt = await sim.saveData({
        version: 1,
        lastUpdated: new Date().toISOString(),
        tracks: [],
        groups: [],
        playlists: [],
      });

      assert(destructiveSaveAttempt.success === false, 'Salvataggio distruttivo RIFIUTATO dal Main');
      assert(
        Boolean(destructiveSaveAttempt.error?.includes('bloccato per sicurezza')),
        'Messaggio di errore indica blocco di sicurezza'
      );

      // Verifica che il file originale su disco non sia stato sovrascritto
      const diskContent = fs.readFileSync(sim.targetPath, 'utf-8');
      assert(diskContent === corruptContent, 'Contenuto originale su disco PRESERVATO intatto per analisi/recupero');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 5: Errore di lettura di un file esistente: nessun salvataggio automatico vuoto
  // =================================================================
  console.log('\n[TEST 5] Schema non valido o errore di lettura su file esistente:');
  {
    const dir = createIsolatedDir('invalid-schema');
    try {
      const sim = new MainLibraryProtectionSimulator(dir);
      // Scrive JSON valido ma con schema errato (tracks non è un array)
      fs.writeFileSync(sim.targetPath, JSON.stringify({ version: 1, tracks: 'non-un-array' }), 'utf-8');

      const loadRes = await sim.loadData();
      assert(loadRes.success === false, 'Riconosciuto schema non valido');
      assert(sim.libraryLoadStatus === 'LOAD_ERROR', "Stato 'LOAD_ERROR' registrato");

      const emptySaveRes = await sim.saveData({ version: 1, tracks: [] });
      assert(emptySaveRes.success === false, 'Salvataggio vuoto impedito');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 6: Errore di caricamento seguito da tentativi di salvataggio: nessuna sovrascrittura non autorizzata
  // =================================================================
  console.log('\n[TEST 6] Tentativi di aggiunta traccia / gruppo post-errore:');
  {
    const dir = createIsolatedDir('attempt-after-error');
    try {
      const sim = new MainLibraryProtectionSimulator(dir);
      fs.writeFileSync(sim.targetPath, 'NON_JSON_CORRUPT', 'utf-8');
      await sim.loadData(); // entra in LOAD_ERROR

      // Simula tentativo aggiunta traccia
      const resAdd = await sim.saveData({ version: 1, tracks: [sampleTrack] });
      assert(resAdd.success === false, 'Aggiunta traccia respinta su stato LOAD_ERROR');

      // Simula tentativo assegnazione gruppo
      const resGroup = await sim.saveData({ version: 1, tracks: [], groups: [{ id: 'g1' }] });
      assert(resGroup.success === false, 'Assegnazione gruppo respinta su stato LOAD_ERROR');

      assert(fs.readFileSync(sim.targetPath, 'utf-8') === 'NON_JSON_CORRUPT', 'File protetto');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 7: Verificare che il backup valido non venga sostituito da una versione corrotta
  // =================================================================
  console.log('\n[TEST 7] Protezione del backup valido da sovrascritture corrotte:');
  {
    const dir = createIsolatedDir('backup-integrity');
    try {
      const sim = new MainLibraryProtectionSimulator(dir);
      const validBackup: LibraryData = {
        version: 1,
        lastUpdated: new Date().toISOString(),
        tracks: [sampleTrack],
        groups: [],
        playlists: [],
      };
      fs.writeFileSync(sim.backupPath, JSON.stringify(validBackup, null, 2), 'utf-8');

      // targetPath contiene spazzatura
      fs.writeFileSync(sim.targetPath, 'GARBAGE_CONTENT', 'utf-8');

      // Simula tentativo di save non autorizzato (anche se forzassimo stato LOADED)
      sim.libraryLoadStatus = 'LOADED';
      // Se tentiamo di salvare dati non validi (es. data = null o tracks = null):
      const badSave = await sim.saveData({ tracks: null });
      assert(badSave.success === false, 'Salvataggio dati malformati respinto');

      // Verifica che il file di backup non sia stato alterato
      const bakStillValid = JSON.parse(fs.readFileSync(sim.backupPath, 'utf-8'));
      assert(bakStillValid.tracks[0].id === 'trk_01', 'Backup valido intatto');
    } finally {
      cleanupDir(dir);
    }
  }

  // =================================================================
  // TEST 8: LibraryManager con salvataggio atomico e fallback .bak (Headless)
  // =================================================================
  console.log('\n[TEST 8] LibraryManager: saveToFile / loadFromFile con .bak e atomic write:');
  {
    const dir = createIsolatedDir('library-manager-bak');
    try {
      const filePath = path.join(dir, 'lm_data.json');
      const lm = new LibraryManager();
      lm.addTrack(sampleTrack);
      await lm.saveToFile(filePath);
      assert(fs.existsSync(filePath), 'lm_data.json scritto con successo');

      // Secondo save per generare il .bak
      const sampleTrack2: Track = { ...sampleTrack, id: 'trk_02', title: 'Song 2' };
      lm.addTrack(sampleTrack2);
      await lm.saveToFile(filePath);
      assert(fs.existsSync(`${filePath}.bak`), 'lm_data.json.bak generato correttamente');

      // Corrompi il file principale
      fs.writeFileSync(filePath, 'CORRUPTED', 'utf-8');

      // Carica con un'altra istanza: deve recuperare automaticamente dal .bak
      const freshLm = new LibraryManager();
      const loadOk = await freshLm.loadFromFile(filePath);
      assert(loadOk === true, 'freshLm.loadFromFile ha recuperato con successo dal .bak');
      assert(freshLm.getAllTracks().length === 1, 'Recuperata la versione valida precedente dal backup');
    } finally {
      cleanupDir(dir);
    }
  }

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log(`   RISULTATO FINALE TEST PROTEZIONE LIBRERIA: ${passedTests}/${totalTests} PASS`);
  console.log('══════════════════════════════════════════════════════════════════\n');

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runLibraryProtectionTests().catch((err) => {
  console.error('Errore durante i test di protezione libreria:', err);
  process.exit(1);
});
