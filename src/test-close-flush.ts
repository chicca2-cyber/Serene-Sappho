import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { validateLibraryData, readAndValidateLibraryFile, LibraryLoadStatus } from './utils/libraryPersistence.js';
import { LibraryManager } from './LibraryManager.js';
import { Track } from './types.js';

async function runCloseFlushTests() {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST FLUSH ALLA CHIUSURA E COORDINAMENTO PERSISTENZA (STEP 4D)');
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
    return fs.mkdtempSync(path.join(os.tmpdir(), `aura-flush-test-${name}-`));
  }

  function cleanupDir(dir: string) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }

  // Simulatore del Main Process con queueSave e gestione close
  class MainProcessSimulator {
    public libraryLoadStatus: LibraryLoadStatus = 'LOADED';
    public targetPath: string;
    public backupPath: string;
    public isQuitting = false;
    public isClosing = false;
    public saveCallCount = 0;
    public saveInterceptor?: (data: unknown) => Promise<void>;
    public shouldFailSave = false;
    private saveQueue: Promise<any> = Promise.resolve();

    constructor(dir: string) {
      this.targetPath = path.join(dir, 'library_data.json');
      this.backupPath = path.join(dir, 'library_data.json.bak');
    }

    public queueSave<T>(fn: () => Promise<T>): Promise<T> {
      const next = this.saveQueue.then(fn, fn);
      this.saveQueue = next;
      return next;
    }

    public async saveData(data: unknown): Promise<{ success: boolean; path?: string; error?: string }> {
      return this.queueSave(async () => {
        this.saveCallCount++;
        try {
          if (this.shouldFailSave) {
            return { success: false, error: 'Simulated Disk Write Failure' };
          }
          if (this.saveInterceptor) {
            await this.saveInterceptor(data);
          }
          if (this.libraryLoadStatus !== 'LOADED' && this.libraryLoadStatus !== 'FIRST_RUN') {
            return { success: false, error: `Salvataggio rifiutato: stato libreria (${this.libraryLoadStatus})` };
          }
          const validation = validateLibraryData(data);
          if (!validation.isValid) {
            return { success: false, error: validation.error };
          }
          const payload = data as Record<string, any>;

          const dir = path.dirname(this.targetPath);
          await fs.promises.mkdir(dir, { recursive: true });

          if (fs.existsSync(this.targetPath)) {
            const check = await readAndValidateLibraryFile(this.targetPath);
            if (check.success) {
              await fs.promises.copyFile(this.targetPath, this.backupPath);
            }
          }

          const tempPath = `${this.targetPath}.tmp`;
          // Piccolo delay casuale per accentuare eventuali race condition su .tmp se non serializzato
          await new Promise((r) => setTimeout(r, 10));
          await fs.promises.writeFile(tempPath, JSON.stringify(payload, null, 2), 'utf-8');
          await fs.promises.rename(tempPath, this.targetPath);

          return { success: true, path: this.targetPath };
        } catch (err: any) {
          return { success: false, error: err.message };
        }
      });
    }

    // Coordina la chiusura invocando il flush del renderer simulato
    public async handleCloseRequest(
      rendererFlushFn: () => Promise<{ success: boolean; saved?: boolean; error?: string }>,
      timeoutMs: number = 4000
    ): Promise<{ closed: boolean; promptedUser: boolean; error?: string }> {
      if (this.isQuitting) {
        return { closed: true, promptedUser: false };
      }
      if (this.isClosing) {
        // Richiesta duplicata: ignorata per prevenire loop
        return { closed: false, promptedUser: false, error: 'ALREADY_CLOSING' };
      }
      this.isClosing = true;

      try {
        const flushResult = await new Promise<{ success: boolean; saved?: boolean; error?: string }>((resolve) => {
          let settled = false;
          let timer: NodeJS.Timeout | null = null;

          timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            resolve({ success: false, error: 'Timeout flush: il processo renderer non ha risposto entro 4 secondi.' });
          }, timeoutMs);

          rendererFlushFn()
            .then((res) => {
              if (settled) return;
              settled = true;
              if (timer) clearTimeout(timer);
              resolve(res);
            })
            .catch((err) => {
              if (settled) return;
              settled = true;
              if (timer) clearTimeout(timer);
              resolve({ success: false, error: err?.message || String(err) });
            });
        });

        if (flushResult.success) {
          this.isQuitting = true;
          this.isClosing = false;
          return { closed: true, promptedUser: false };
        } else {
          this.isClosing = false;
          return { closed: false, promptedUser: true, error: flushResult.error };
        }
      } catch (err: any) {
        this.isClosing = false;
        return { closed: false, promptedUser: true, error: err?.message || String(err) };
      }
    }
  }

  // Simulatore del ciclo di vita React in App.tsx (con versionamento mutazioni STEP 4F)
  class RendererAppSimulator {
    public library: LibraryManager;
    public isLibraryReady: boolean = true;
    public isDirty: boolean = false;
    public isSaving: boolean = false;
    public mutationVersion: number = 0;
    public savedVersion: number = 0;
    public activeSavePromise: Promise<{ success: boolean; saved: boolean; error?: string }> | null = null;
    public debounceTimer: NodeJS.Timeout | null = null;
    public main: MainProcessSimulator;

    constructor(main: MainProcessSimulator) {
      this.main = main;
      this.library = new LibraryManager();
    }

    public async performSave(): Promise<{ success: boolean; saved: boolean; error?: string }> {
      if (!this.isLibraryReady) {
        return { success: false, saved: false, error: 'Libreria non pronta o in stato di errore' };
      }

      if (this.activeSavePromise) {
        const activeResult = await this.activeSavePromise;
        if (!activeResult.success) {
          return activeResult;
        }
        if (this.savedVersion >= this.mutationVersion) {
          this.isDirty = false;
          return activeResult;
        }
      }

      if (this.savedVersion >= this.mutationVersion) {
        this.isDirty = false;
        return { success: true, saved: false };
      }

      const versionToSave = this.mutationVersion;
      this.isSaving = true;

      const savePromise = (async () => {
        try {
          const payload = this.library.toData();
          const res = await this.main.saveData(payload);
          if (res.success) {
            if (versionToSave > this.savedVersion) {
              this.savedVersion = versionToSave;
            }
            this.isDirty = this.mutationVersion > this.savedVersion;
            return { success: true, saved: true };
          } else {
            return { success: false, saved: false, error: res.error };
          }
        } catch (err: any) {
          return { success: false, saved: false, error: err?.message || String(err) };
        } finally {
          this.isSaving = false;
          this.activeSavePromise = null;
        }
      })();

      this.activeSavePromise = savePromise;
      return await savePromise;
    }

    public scheduleDebouncedSave() {
      this.mutationVersion += 1;
      this.isDirty = true;
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = setTimeout(async () => {
        this.debounceTimer = null;
        await this.performSave();
      }, 250);
    }

    public async flushPendingSave(): Promise<{ success: boolean; saved: boolean; error?: string }> {
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }

      let didSave = false;

      if (!this.activeSavePromise && this.savedVersion >= this.mutationVersion) {
        this.isDirty = false;
        return { success: true, saved: false };
      }

      const MAX_FLUSH_RETRIES = 5;
      let retries = 0;

      while (this.mutationVersion > this.savedVersion || this.activeSavePromise) {
        if (++retries > MAX_FLUSH_RETRIES) {
          return {
            success: false,
            saved: didSave,
            error: 'Superato il numero massimo di tentativi di flush alla chiusura.',
          };
        }

        const res = await this.performSave();
        if (!res.success) {
          return res;
        }
        if (res.saved) {
          didSave = true;
        }
      }

      this.isDirty = this.mutationVersion > this.savedVersion;
      return { success: true, saved: didSave };
    }
  }

  // -------------------------------------------------------------
  // SCENARIO 1: Chiusura con timer debounce pendente
  // -------------------------------------------------------------
  console.log('--- SCENARIO 1: Chiusura con timer debounce pendente ---');
  {
    const dir = createIsolatedDir('debounce-flush');
    const main = new MainProcessSimulator(dir);
    const app = new RendererAppSimulator(main);

    const track: Track = {
      id: 't1',
      filePath: path.join(dir, 'song1.mp3'),
      title: 'Nuova Traccia Non Salvata',
      artist: 'Artista Test',
      album: 'Album Test',
      duration: 180,
    };
    app.library.addTrack(track);
    app.scheduleDebouncedSave();

    assert(app.isDirty === true, 'Stato isDirty impostato a true prima dello scadere del debounce');
    assert(app.debounceTimer !== null, 'Timer debounce è attivo e pendente (250ms)');
    assert(!fs.existsSync(main.targetPath), 'Il file su disco non esiste ancora prima del flush');

    // Simula arrivo richiesta di chiusura dopo 30ms (ben prima dei 250ms)
    await new Promise((r) => setTimeout(r, 30));
    const closeResult = await main.handleCloseRequest(() => app.flushPendingSave());

    assert(closeResult.closed === true, 'Chiusura autorizzata con successo');
    assert(closeResult.promptedUser === false, 'Nessun prompt di errore all\'utente');
    assert(app.debounceTimer === null, 'Il timer debounce è stato annullato dal flush');
    assert(app.isDirty === false, 'Stato isDirty resettato a false dopo il flush riuscito');
    assert(fs.existsSync(main.targetPath), 'Il file su disco library_data.json è stato creato');

    const readBack = await readAndValidateLibraryFile(main.targetPath);
    assert(readBack.success && readBack.data?.tracks?.length === 1, 'Il file su disco contiene la traccia aggiornata');
    assert(readBack.data?.tracks[0].title === 'Nuova Traccia Non Salvata', 'I dati scritti sul disco corrispondono esattamente');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 2: Chiusura senza modifiche (isDirty === false)
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 2: Chiusura senza modifiche (isDirty === false) ---');
  {
    const dir = createIsolatedDir('clean-close');
    const main = new MainProcessSimulator(dir);
    const app = new RendererAppSimulator(main);

    assert(app.isDirty === false, 'isDirty è false in assenza di modifiche');

    const flushResult = await app.flushPendingSave();
    assert(flushResult.success === true, 'flushPendingSave restituisce success: true');
    assert(flushResult.saved === false, 'flushPendingSave restituisce saved: false (nessuna scrittura inutile)');
    assert(main.saveCallCount === 0, 'Nessuna chiamata a saveData né operazioni su disco');

    const closeResult = await main.handleCloseRequest(() => app.flushPendingSave());
    assert(closeResult.closed === true, 'Chiusura immediata autorizzata');
    assert(main.saveCallCount === 0, 'Il contatore di salvataggi rimane rigorosamente 0');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 3: Chiusura con salvataggio già in corso
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 3: Chiusura con salvataggio già in corso ---');
  {
    const dir = createIsolatedDir('active-save');
    const main = new MainProcessSimulator(dir);
    const app = new RendererAppSimulator(main);

    const track: Track = {
      id: 't2',
      filePath: path.join(dir, 'song2.mp3'),
      title: 'Traccia Salvataggio Attivo',
      artist: 'Artista 2',
      album: 'Album 2',
      duration: 200,
    };
    app.library.addTrack(track);
    app.mutationVersion = 1;
    app.isDirty = true;

    // Avvia salvataggio manuale
    const ongoingSave = app.performSave();
    assert(app.isSaving === true, 'isSaving è true durante il salvataggio attivo');
    assert(app.activeSavePromise !== null, 'activeSavePromise è registrato');

    // Flush concorrente mentre il salvataggio è in volo
    const flushPromise = app.flushPendingSave();

    const [saveRes, flushRes] = await Promise.all([ongoingSave, flushPromise]);
    assert(saveRes.success === true, 'Salvataggio originario completato con successo');
    assert(flushRes.success === true, 'Flush concorrente risolto con successo');
    assert(main.saveCallCount === 1, 'Una SOLA operazione di scrittura su disco eseguita (nessuna concorrenza)');
    assert(!app.isDirty, 'isDirty è false al termine');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 4: Errore durante il flush (es. stato LOAD_ERROR)
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 4: Gestione errore durante il flush ---');
  {
    const dir = createIsolatedDir('flush-error');
    const main = new MainProcessSimulator(dir);
    main.libraryLoadStatus = 'LOAD_ERROR'; // Simula stato di errore caricamento
    const app = new RendererAppSimulator(main);
    app.isLibraryReady = false;
    app.mutationVersion = 1;
    app.isDirty = true;

    const closeResult = await main.handleCloseRequest(() => app.flushPendingSave());
    assert(closeResult.closed === false, 'La finestra NON è stata chiusa silenziosamente');
    assert(closeResult.promptedUser === true, 'Dialog di avviso mostrato all\'utente');
    assert(main.isClosing === false, 'Flag isClosing resettato per consentire nuove interazioni');
    assert(!fs.existsSync(main.targetPath), 'Nessuna sovrascrittura distruttiva del disco');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 5: Renderer bloccato o non responsivo (Timeout 4s)
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 5: Renderer bloccato o non responsivo (Timeout) ---');
  {
    const dir = createIsolatedDir('flush-timeout');
    const main = new MainProcessSimulator(dir);

    // Simula un renderer che non risponde (Promise non risolta)
    const hangingRenderer = () => new Promise<{ success: boolean; saved?: boolean; error?: string }>(() => {});

    const startTime = Date.now();
    // Usiamo timeout ridotto di 100ms per la velocità del test unitario
    const closeResult = await main.handleCloseRequest(hangingRenderer, 100);
    const elapsed = Date.now() - startTime;

    assert(closeResult.closed === false, 'Finestra NON chiusa a fronte di timeout del renderer');
    assert(closeResult.promptedUser === true, 'Prompt di avviso mostrato a seguito del timeout');
    assert(Boolean(closeResult.error?.includes('Timeout')), 'Messaggio di errore esplicito su timeout');
    assert(elapsed >= 90, 'Il meccanismo di timeout ha atteso correttamente il tempo stabilito');
    assert(main.isClosing === false, 'isClosing resettato dopo il timeout');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 6: Protezione da richieste di chiusura duplicate
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 6: Protezione da richieste duplicate ---');
  {
    const dir = createIsolatedDir('duplicate-close');
    const main = new MainProcessSimulator(dir);
    const app = new RendererAppSimulator(main);

    // Primo close richiede 50ms per completare
    const p1 = main.handleCloseRequest(async () => {
      await new Promise((r) => setTimeout(r, 50));
      return await app.flushPendingSave();
    });

    // Secondo close immediato mentre il primo è in corso
    const p2 = main.handleCloseRequest(async () => {
      return await app.flushPendingSave();
    });

    const [res1, res2] = await Promise.all([p1, p2]);

    assert(res1.closed === true, 'La prima richiesta di chiusura gestisce il ciclo e chiude');
    assert(res2.closed === false && res2.error === 'ALREADY_CLOSING', 'La seconda richiesta è stata respinta senza causare loop o race condition');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 7: Serializzazione queueSave sotto forte concorrenza
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 7: Serializzazione queueSave con 10 scritture parallele ---');
  {
    const dir = createIsolatedDir('queue-concurrency');
    const main = new MainProcessSimulator(dir);

    // Lancia 10 scritture simultanee con dati diversi
    const concurrentWrites: Promise<any>[] = [];
    for (let i = 1; i <= 10; i++) {
      const payload = {
        tracks: [
          {
            id: `trk-${i}`,
            filePath: path.join(dir, `track-${i}.mp3`),
            title: `Canzone ${i}`,
            artist: `Artista ${i}`,
            duration: 100 + i,
          },
        ],
        groups: [],
        playlists: [],
      };
      concurrentWrites.push(main.saveData(payload));
    }

    const results = await Promise.all(concurrentWrites);
    const allSuccessful = results.every((r) => r.success === true);
    assert(allSuccessful, 'Tutte e 10 le scritture concorrenti hanno avuto successo senza errori EPERM');
    assert(main.saveCallCount === 10, 'Tutte e 10 le operazioni sono state processate');

    // Il file finale su disco deve essere perfettamente valido e contenere l'ultima operazione
    const finalCheck = await readAndValidateLibraryFile(main.targetPath);
    assert(finalCheck.success === true, 'Il file finale library_data.json è valido e privo di corruzione JSON');
    assert(finalCheck.data?.tracks?.length === 1, 'Il payload contiene la traccia dell\'ultima scrittura');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 8 (A, B, C): Mutazione B durante salvataggio A in corso
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 8 (A, B, C): Mutazione B durante salvataggio A in corso ---');
  {
    const dir = createIsolatedDir('race-a-b-c');
    const main = new MainProcessSimulator(dir);
    const app = new RendererAppSimulator(main);

    let releaseSaveA: (() => void) | null = null;
    const saveAHold = new Promise<void>((r) => {
      releaseSaveA = r;
    });

    // Intercetta il salvataggio A per mantenerlo in sospeso
    main.saveInterceptor = async () => {
      await saveAHold;
    };

    const trackA: Track = {
      id: 'trk-A',
      filePath: path.join(dir, 'songA.mp3'),
      title: 'Traccia A (Snapshot Iniziale)',
      artist: 'Artista A',
      album: 'Album A',
      duration: 150,
    };
    app.library.addTrack(trackA);
    app.mutationVersion = 1;
    app.isDirty = true;

    // A. Avvia salvataggio dello snapshot A (rimane bloccato nell'interceptor)
    const saveAPromise = app.performSave();
    assert(app.isSaving === true, 'A: Salvataggio A è attualmente in corso');
    assert(app.activeSavePromise !== null, 'A: activeSavePromise è registrato per A');

    // B. Durante l'attesa asincrona, interviene una nuova mutazione B
    const trackB: Track = {
      id: 'trk-B',
      filePath: path.join(dir, 'songB.mp3'),
      title: 'Traccia B (Nuova Modifica Concorrente)',
      artist: 'Artista B',
      album: 'Album B',
      duration: 210,
    };
    app.library.addTrack(trackB);
    app.scheduleDebouncedSave();

    assert(app.mutationVersion === 2, 'B: mutationVersion incrementato a 2');
    assert(app.savedVersion === 0, 'B: savedVersion ancora 0 mentre A è in corso');
    assert(app.isDirty === true, 'B: isDirty è true per la presenza della modifica B');

    // C. Risolvi il salvataggio A
    main.saveInterceptor = undefined;
    releaseSaveA!();

    const resA = await saveAPromise;
    assert(resA.success === true, 'C: Salvataggio A completato con successo');
    assert(app.savedVersion === 1, 'C: savedVersion aggiornato a 1 (versione snapshot A)');
    assert(app.mutationVersion === 2, 'C: mutationVersion è ancora 2');
    assert(app.isDirty === true, 'C: [CORREZIONE R-01 DIMOSTRATA] isDirty rimane TRUE per B e NON viene azzerato da A!');

    // Verifica che su disco ci sia ancora solo A
    const midCheck = await readAndValidateLibraryFile(main.targetPath);
    assert(midCheck.success && midCheck.data?.tracks?.length === 1, 'C: Su disco è presente solo A al termine del primo save');
    assert(midCheck.data?.tracks[0].id === 'trk-A', 'C: Traccia su disco è A');

    // D. Invoca flushPendingSave() prima che scada il debounce di B
    console.log('\n--- SCENARIO 9 (D): Flush prima dello scadere del debounce di B ---');
    const flushRes = await app.flushPendingSave();
    assert(flushRes.success === true, 'D: flushPendingSave eseguito con successo');
    assert(flushRes.saved === true, 'D: flushPendingSave ha persistito la versione B');
    assert(app.savedVersion === 2, 'D: savedVersion allineato a 2');
    assert(!app.isDirty, 'D: isDirty resettato a false solo dopo che B è stato scritto');

    // Verifica che su disco ora ci siano sia A che B
    const finalCheck = await readAndValidateLibraryFile(main.targetPath);
    assert(finalCheck.success && finalCheck.data?.tracks?.length === 2, 'D: Su disco sono presenti entrambe le tracce (A e B)');
    const hasTrackB = finalCheck.data?.tracks?.some((t: any) => t.id === 'trk-B');
    assert(hasTrackB === true, 'D: La traccia B è stata salvata correttamente e non è andata persa');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 10 (E): Debounce di B scatta mentre A è ancora in corso
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 10 (E): Debounce di B scatta durante save A ---');
  {
    const dir = createIsolatedDir('race-debounce-fire');
    const main = new MainProcessSimulator(dir);
    const app = new RendererAppSimulator(main);

    let releaseSaveA: (() => void) | null = null;
    const saveAHold = new Promise<void>((r) => {
      releaseSaveA = r;
    });

    main.saveInterceptor = async () => {
      await saveAHold;
    };

    const trackA: Track = {
      id: 'trk-A2',
      filePath: path.join(dir, 'songA2.mp3'),
      title: 'Traccia A2',
      artist: 'Artista A2',
      album: 'Album A2',
      duration: 100,
    };
    app.library.addTrack(trackA);
    app.mutationVersion = 1;
    app.isDirty = true;

    // Avvia save A (in attesa dell'interceptor)
    const pA = app.performSave();

    // Aggiungi B con debounce attivo
    const trackB: Track = {
      id: 'trk-B2',
      filePath: path.join(dir, 'songB2.mp3'),
      title: 'Traccia B2',
      artist: 'Artista B2',
      album: 'Album B2',
      duration: 120,
    };
    app.library.addTrack(trackB);
    app.scheduleDebouncedSave();

    // Attendi 270ms: il timer debounce di B scatta mentre A è ancora bloccato
    await new Promise((r) => setTimeout(r, 270));
    assert(app.debounceTimer === null, 'E: Il timer debounce di B è scattato');
    assert(app.isSaving === true, 'E: Il sistema è ancora in salvataggio');

    // Sblocca A
    main.saveInterceptor = undefined;
    releaseSaveA!();

    await pA;
    // Lascia che la continuazione per B (accodata) completi
    await new Promise((r) => setTimeout(r, 50));

    assert(app.savedVersion === 2, 'E: savedVersion aggiornato a 2 automaticamente');
    assert(!app.isDirty, 'E: isDirty è false al termine della catena');

    const check = await readAndValidateLibraryFile(main.targetPath);
    assert(check.success && check.data?.tracks?.length === 2, 'E: Entrambe le tracce salvate su disco');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 11 (F): Salvataggio A fallisce con B pendente
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 11 (F): Fallimento di A con mutazione B pendente ---');
  {
    const dir = createIsolatedDir('race-failure-retry');
    const main = new MainProcessSimulator(dir);
    const app = new RendererAppSimulator(main);

    // Configura simulatore per fallire il primo salvataggio
    main.shouldFailSave = true;

    const trackA: Track = {
      id: 'trk-AFail',
      filePath: path.join(dir, 'songAFail.mp3'),
      title: 'Traccia A Fallimento',
      artist: 'Artista A',
      album: 'Album A',
      duration: 180,
    };
    app.library.addTrack(trackA);
    app.mutationVersion = 1;
    app.isDirty = true;

    const pA = app.performSave();

    // Nel frattempo viene aggiunta anche B
    const trackB: Track = {
      id: 'trk-BFail',
      filePath: path.join(dir, 'songBFail.mp3'),
      title: 'Traccia B',
      artist: 'Artista B',
      album: 'Album B',
      duration: 190,
    };
    app.library.addTrack(trackB);
    app.scheduleDebouncedSave();

    const resA = await pA;
    assert(resA.success === false, 'F: Salvataggio A fallito come atteso');
    assert(app.savedVersion === 0, 'F: savedVersion rimane a 0');
    assert(app.isDirty === true, 'F: isDirty rimane TRUE dopo errore');

    // Ora ripristina la funzionalità del disco e ritenta
    main.shouldFailSave = false;
    const retryRes = await app.flushPendingSave();
    assert(retryRes.success === true, 'F: Retry del flush completato con successo');
    assert(app.savedVersion === 2, 'F: savedVersion ha raggiunto 2');
    assert(!app.isDirty, 'F: isDirty torna a false solo dopo retry riuscito');

    const check = await readAndValidateLibraryFile(main.targetPath);
    assert(check.success && check.data?.tracks?.length === 2, 'F: Entrambe le tracce persistite correttamente dopo retry');

    cleanupDir(dir);
  }

  // -------------------------------------------------------------
  // SCENARIO 12 (G): Chiusura non concessa se esiste versione B più recente
  // -------------------------------------------------------------
  console.log('\n--- SCENARIO 12 (G): Chiusura coordinata con mutazione durante A ---');
  {
    const dir = createIsolatedDir('race-close-coordination');
    const main = new MainProcessSimulator(dir);
    const app = new RendererAppSimulator(main);

    let releaseSaveA: (() => void) | null = null;
    const saveAHold = new Promise<void>((r) => {
      releaseSaveA = r;
    });

    main.saveInterceptor = async () => {
      await saveAHold;
    };

    const trackA: Track = {
      id: 'trk-A-close',
      filePath: path.join(dir, 'songAClose.mp3'),
      title: 'Traccia A Close',
      artist: 'Artista A',
      album: 'Album A',
      duration: 130,
    };
    app.library.addTrack(trackA);
    app.mutationVersion = 1;
    app.isDirty = true;

    // Avvia salvataggio A
    app.performSave();

    // Aggiungi B
    const trackB: Track = {
      id: 'trk-B-close',
      filePath: path.join(dir, 'songBClose.mp3'),
      title: 'Traccia B Close',
      artist: 'Artista B',
      album: 'Album B',
      duration: 140,
    };
    app.library.addTrack(trackB);
    app.scheduleDebouncedSave();

    // Ricevi richiesta di chiusura finestra
    const closePromise = main.handleCloseRequest(() => app.flushPendingSave());

    // Sblocca A
    main.saveInterceptor = undefined;
    releaseSaveA!();

    const closeRes = await closePromise;
    assert(closeRes.closed === true, 'G: Chiusura completata con successo');
    assert(app.savedVersion === 2, 'G: Chiusura ha atteso il completamento della versione 2');
    assert(!app.isDirty, 'G: isDirty è false');

    const check = await readAndValidateLibraryFile(main.targetPath);
    assert(check.success && check.data?.tracks?.length === 2, 'G: Entrambe le tracce sono presenti su disco alla chiusura');
    const hasTrackB = check.data?.tracks?.some((t: any) => t.id === 'trk-B-close');
    assert(hasTrackB === true, 'G: La chiusura non si è conclusa senza aver scritto la versione B!');

    cleanupDir(dir);
  }

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log(`   RISULTATO FINALE: ${passedTests}/${totalTests} ASSERZIONI SUPERATE`);
  console.log('══════════════════════════════════════════════════════════════════\n');

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runCloseFlushTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
