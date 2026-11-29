import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { saveLibraryFileAtomic, readAndValidateLibraryFile } from './utils/libraryPersistence.js';

async function runR06PersistenceTests() {
  console.log('══════════════════════════════════════════════════════════════════');
  console.log('   TEST FISICI ISOLATI PERSISTENZA ATOMICA (R-06-E1)');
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

  function createTestDir(name: string): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), `aura-r06-test-${name}-`));
  }

  function cleanupTestDir(dir: string) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }

  // --- T1: Errore di scrittura (writeFile) con creazione fisica parziale ---
  console.log('--- T1: Errore di scrittura (writeFile) con creazione fisica parziale ---');
  {
    const dir = createTestDir('t1-write-err');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    // Pre-popola il file primario con versione 1
    const v1Data = { version: 1, tracks: [{ id: 't1', title: 'Track 1', filePath: path.join(dir, 't1.mp3'), duration: 180 }] };
    fs.writeFileSync(targetPath, JSON.stringify(v1Data, null, 2), 'utf-8');

    const writeProbe = {
      attemptedTempPath: '',
      tempExistedDuringWrite: false,
    };
    const partialData = '{"version": 1, "tracks": [{"id": "par';

    // Inietta errore su writeFile simulando la scrittura fisica di un file parziale prima del crash
    const v2Data = { version: 1, tracks: [{ id: 't2', title: 'Track 2', filePath: path.join(dir, 't2.mp3'), duration: 200 }] };
    const res = await saveLibraryFileAtomic(targetPath, backupPath, v2Data, {
      fsImpl: {
        writeFile: async (filePath) => {
          writeProbe.attemptedTempPath = filePath;
          // Scrive fisicamente un contenuto parziale sul disco simulando crash/disk full a metà scrittura
          fs.writeFileSync(filePath, partialData, 'utf-8');
          writeProbe.tempExistedDuringWrite = fs.existsSync(filePath);
          const err: any = new Error('Simulated ENOSPC on writeFile');
          err.code = 'ENOSPC';
          throw err;
        },
      },
    });

    assert(res.success === false, 'T1: Salvataggio fallito correttamente a fronte di errore writeFile');
    assert(res.error?.includes('Simulated ENOSPC') === true, 'T1: Messaggio di errore ENOSPC propagato');

    // Verifica che il primario sia rimasto invariato a V1
    const checkPrimary = await readAndValidateLibraryFile(targetPath);
    assert(checkPrimary.success === true, 'T1: File primario ancora valido');
    assert(checkPrimary.data?.tracks[0]?.id === 't1', 'T1: Primario contiene ancora i dati di V1 invariati');

    // Verifica esplicita del backup: la rotazione preventiva ha copiato la versione valida V1 prima del fallimento di writeFile
    assert(fs.existsSync(backupPath) === true, 'T1: Backup .bak creato dalla rotazione preventiva');
    const checkBackup = await readAndValidateLibraryFile(backupPath);
    assert(checkBackup.success === true && checkBackup.data?.tracks[0]?.id === 't1', 'T1: Backup contiene la versione V1 valida precedente');

    // Verifica rimozione fisica del file temporaneo parziale creato prima dell'errore
    assert(writeProbe.attemptedTempPath.length > 0, 'T1: Percorso temporaneo catturato durante la scrittura');
    assert(writeProbe.tempExistedDuringWrite === true, 'T1: File temporaneo parziale comprovatamente creato su disco prima dell\'errore');
    assert(fs.existsSync(writeProbe.attemptedTempPath) === false, 'T1: File temporaneo parziale rimosso fisicamente dal cleanup');

    // Verifica assenza di qualsiasi altro file .tmp orfano
    const tmpFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
    assert(tmpFiles.length === 0, 'T1: Nessun file .tmp orfano presente nella directory');

    cleanupTestDir(dir);
  }

  // --- T2: Errore di rename con cleanup del temporaneo proprio ---
  console.log('\n--- T2: Errore di rename e bonifica del temporaneo ---');
  {
    const dir = createTestDir('t2-rename-err');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    const v1Data = { version: 1, tracks: [{ id: 'v1', title: 'Version 1', filePath: path.join(dir, 'v1.mp3'), duration: 180 }] };
    fs.writeFileSync(targetPath, JSON.stringify(v1Data, null, 2), 'utf-8');

    const v2Data = { version: 1, tracks: [{ id: 'v2', title: 'Version 2', filePath: path.join(dir, 'v2.mp3'), duration: 200 }] };
    const res = await saveLibraryFileAtomic(targetPath, backupPath, v2Data, {
      fsImpl: {
        rename: async () => {
          throw new Error('Simulated EPERM on rename');
        },
      },
    });

    assert(res.success === false, 'T2: Salvataggio fallito correttamente a fronte di errore rename');
    assert(res.error?.includes('Simulated EPERM') === true, 'T2: Errore EPERM propagato correttamente');

    // Primario invariato
    const checkPrimary = await readAndValidateLibraryFile(targetPath);
    assert(checkPrimary.data?.tracks[0]?.id === 'v1', 'T2: Primario invariato (ancora V1)');

    // Bonifica temporaneo proprio riuscita
    const tmpFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
    assert(tmpFiles.length === 0, 'T2: File temporaneo proprio bonificato con successo dal blocco catch');

    cleanupTestDir(dir);
  }

  // --- T3: Errore di cleanup senza mascheramento dell'errore originale ---
  console.log('\n--- T3: Errore di cleanup senza mascheramento ---');
  {
    const dir = createTestDir('t3-cleanup-err');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: any[]) => {
      warnings.push(args.map(String).join(' '));
    };

    let res: any;
    try {
      res = await saveLibraryFileAtomic(
        targetPath,
        backupPath,
        { tracks: [] },
        {
          fsImpl: {
            rename: async () => {
              throw new Error('Original Primary Rename Failure');
            },
            unlink: async () => {
              const err: any = new Error('Secondary Unlink Failure EBUSY');
              err.code = 'EBUSY';
              throw err;
            },
          },
        }
      );
    } finally {
      console.warn = origWarn;
    }

    assert(res.success === false, 'T3: Operazione fallita come atteso');
    assert(res.error === 'Original Primary Rename Failure', 'T3: Errore restituito è quello originario primario e non è stato mascherato da unlink');
    assert(
      warnings.some((w) => w.includes('[Library Save Cleanup Warning]') && w.includes('EBUSY')),
      'T3: Warning di cleanup fallito registrato correttamente'
    );

    // Poiché unlink è fallito, il file temporaneo deve essere fisicamente presente sul disco
    const residualTmpFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
    assert(residualTmpFiles.length === 1, 'T3: Esattamente un file temporaneo residuo su disco a fronte di unlink fallito');

    cleanupTestDir(dir);
  }

  // --- T4: Successo su filesystem reale ---
  console.log('\n--- T4: Successo su filesystem reale ---');
  {
    const dir = createTestDir('t4-success');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    const payload = { version: 1, tracks: [{ id: 'track_real', title: 'Real Track', filePath: path.join(dir, 'real.mp3'), duration: 150 }] };
    const res = await saveLibraryFileAtomic(targetPath, backupPath, payload);

    assert(res.success === true, 'T4: Salvataggio atomico completato con successo su disco');
    assert(fs.existsSync(targetPath) === true, 'T4: File primario creato su disco');

    const check = await readAndValidateLibraryFile(targetPath);
    assert(check.success === true && check.data.tracks[0].id === 'track_real', 'T4: Contenuto primario salvato e verificato');

    const tmpFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
    assert(tmpFiles.length === 0, 'T4: Zero file temporanei residui su operazione riuscita');

    cleanupTestDir(dir);
  }

  // --- T5: Verifica separata di Primario e Backup ---
  console.log('\n--- T5: Comportamento di Primario e Backup su Successo ed Errore ---');
  {
    const dir = createTestDir('t5-backup');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    // 1. Stato iniziale: crea V1 valido
    const v1 = { version: 1, tracks: [{ id: 'v1', title: 'Version 1', filePath: path.join(dir, 'v1.mp3'), duration: 180 }] };
    fs.writeFileSync(targetPath, JSON.stringify(v1, null, 2), 'utf-8');

    // 2. Salva V2 con successo -> V1 deve ruotare in backup, V2 su target
    const v2 = { version: 1, tracks: [{ id: 'v2', title: 'Version 2', filePath: path.join(dir, 'v2.mp3'), duration: 200 }] };
    const resV2 = await saveLibraryFileAtomic(targetPath, backupPath, v2);

    assert(resV2.success === true, 'T5: Salvataggio V2 riuscito');
    assert(fs.existsSync(backupPath) === true, 'T5: Backup .bak generato');

    const primaryCheckV2 = await readAndValidateLibraryFile(targetPath);
    const backupCheckV2 = await readAndValidateLibraryFile(backupPath);
    assert(primaryCheckV2.data.tracks[0].id === 'v2', 'T5: Primario aggiornato a V2');
    assert(backupCheckV2.data.tracks[0].id === 'v1', 'T5: Backup contiene fedelmente V1');

    // 3. Tentativo di salvare V3 che fallisce su rename DOPO la rotazione del backup
    const v3 = { version: 1, tracks: [{ id: 'v3', title: 'Version 3', filePath: path.join(dir, 'v3.mp3'), duration: 220 }] };
    const resV3 = await saveLibraryFileAtomic(targetPath, backupPath, v3, {
      fsImpl: {
        rename: async () => {
          throw new Error('Simulated Rename Crash for V3');
        },
      },
    });

    assert(resV3.success === false, 'T5: Salvataggio V3 fallito come simulato');

    // Documentazione esatta dello stato risultante:
    // Poiché targetPath conteneva V2 (valido), la rotazione iniziale ha copiato V2 in backupPath.
    // Il fallimento di rename ha lasciato targetPath a V2.
    const postFailPrimary = await readAndValidateLibraryFile(targetPath);
    const postFailBackup = await readAndValidateLibraryFile(backupPath);

    assert(postFailPrimary.success === true, 'T5: Primario integro dopo errore (non corrotto)');
    assert(postFailPrimary.data.tracks[0].id === 'v2', 'T5: Primario conserva la versione precedente V2');
    assert(postFailBackup.success === true, 'T5: Backup integro dopo errore (non corrotto)');
    assert(postFailBackup.data.tracks[0].id === 'v2', 'T5: Backup documentato: contiene V2 ruotato prima del tentativo V3');

    cleanupTestDir(dir);
  }

  // --- T6: Temporaneo preesistente estraneo ---
  console.log('\n--- T6: Preservazione temporaneo preesistente estraneo ---');
  {
    const dir = createTestDir('t6-foreign-tmp');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    // Crea un file temporaneo preesistente simulando un altro processo o residuo
    const foreignTmpPath = path.join(dir, 'library_data.json.foreign.tmp');
    fs.writeFileSync(foreignTmpPath, 'FOREIGN_CONTENT_PRESERVE', 'utf-8');

    const payload = { version: 1, tracks: [{ id: 't6', title: 'Track 6', filePath: path.join(dir, 't6.mp3'), duration: 180 }] };
    const res = await saveLibraryFileAtomic(targetPath, backupPath, payload);

    assert(res.success === true, 'T6: Salvataggio riuscito regolarmente');
    assert(fs.existsSync(foreignTmpPath) === true, 'T6: File temporaneo estraneo ancora esistente su disco');
    assert(fs.readFileSync(foreignTmpPath, 'utf-8') === 'FOREIGN_CONTENT_PRESERVE', 'T6: Contenuto del temporaneo estraneo non sovrascritto né alterato');

    cleanupTestDir(dir);
  }

  // --- T7: Isolamento directory ---
  console.log('\n--- T7: Isolamento totale tra ambienti di test ---');
  {
    const dirA = createTestDir('t7-a');
    const dirB = createTestDir('t7-b');

    assert(dirA !== dirB, 'T7: Directory A e B distinte e separate');
    assert(fs.existsSync(dirA) && fs.existsSync(dirB), 'T7: Entrambe le directory esistono isolatamente in os.tmpdir()');

    cleanupTestDir(dirA);
    cleanupTestDir(dirB);
    assert(!fs.existsSync(dirA) && !fs.existsSync(dirB), 'T7: Pulizia isolata completata');
  }

  // --- T8: Fallimento copia backup (Policy Primary-First) ---
  console.log('\n--- T8: Fallimento copia backup (Policy Primary-First) ---');
  {
    const dir = createTestDir('t8-bak-err');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    // Pre-popola primario con V1 e backup con V0
    const v1 = { version: 1, tracks: [{ id: 'v1', title: 'Version 1', filePath: path.join(dir, 'v1.mp3'), duration: 180 }] };
    const v0 = { version: 1, tracks: [{ id: 'v0', title: 'Version 0', filePath: path.join(dir, 'v0.mp3'), duration: 160 }] };
    fs.writeFileSync(targetPath, JSON.stringify(v1, null, 2), 'utf-8');
    fs.writeFileSync(backupPath, JSON.stringify(v0, null, 2), 'utf-8');

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: any[]) => {
      warnings.push(args.map(String).join(' '));
    };

    let res: any;
    try {
      const v2 = { version: 1, tracks: [{ id: 'v2', title: 'Version 2', filePath: path.join(dir, 'v2.mp3'), duration: 200 }] };
      res = await saveLibraryFileAtomic(targetPath, backupPath, v2, {
        fsImpl: {
          copyFile: async () => {
            const err: any = new Error('Simulated EPERM on copyFile backup');
            err.code = 'EPERM';
            throw err;
          },
        },
      });
    } finally {
      console.warn = origWarn;
    }

    assert(res.success === true, 'T8: Salvataggio primario riuscito nonostante il fallimento del backup');
    assert(
      warnings.some((w) => w.includes('[Library Backup Warning]') && w.includes('Simulated EPERM')),
      'T8: Warning di fallimento backup emesso correttamente'
    );

    const primaryCheck = await readAndValidateLibraryFile(targetPath);
    assert(primaryCheck.success === true && primaryCheck.data.tracks[0].id === 'v2', 'T8: Primario aggiornato con successo a V2');

    const backupCheck = await readAndValidateLibraryFile(backupPath);
    assert(backupCheck.success === true && backupCheck.data.tracks[0].id === 'v0', 'T8: Backup rimasto inalterato a V0 (copia fallita)');

    const tmpFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
    assert(tmpFiles.length === 0, 'T8: Nessun temporaneo residuo');

    cleanupTestDir(dir);
  }

  // --- T9: Errore di mkdir ---
  console.log('\n--- T9: Errore di mkdir ---');
  {
    const dir = createTestDir('t9-mkdir-err');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    // Crea un file estraneo nella directory
    const foreignFile = path.join(dir, 'keep_me.txt');
    fs.writeFileSync(foreignFile, 'DO_NOT_DELETE', 'utf-8');

    const payload = { version: 1, tracks: [{ id: 't9', title: 'Track 9', filePath: path.join(dir, 't9.mp3'), duration: 180 }] };
    const res = await saveLibraryFileAtomic(targetPath, backupPath, payload, {
      fsImpl: {
        mkdir: async () => {
          const err: any = new Error('Simulated EACCES on mkdir');
          err.code = 'EACCES';
          throw err;
        },
      },
    });

    assert(res.success === false, 'T9: Salvataggio fallito su errore mkdir come da contratto');
    assert(res.error?.includes('Simulated EACCES') === true, 'T9: Errore EACCES propagato nel risultato');
    assert(fs.existsSync(foreignFile) === true, 'T9: File estraneo preservato');
    assert(fs.readFileSync(foreignFile, 'utf-8') === 'DO_NOT_DELETE', 'T9: Contenuto file estraneo inalterato');

    const tmpFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
    assert(tmpFiles.length === 0, 'T9: Nessun temporaneo orfano creato');

    cleanupTestDir(dir);
  }

  // --- T10: Errore di serializzazione JSON ---
  console.log('\n--- T10: Errore di serializzazione JSON ---');
  {
    const dir = createTestDir('t10-serialize-err');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    const foreignFile = path.join(dir, 'foreign.txt');
    fs.writeFileSync(foreignFile, 'PRESERVE_ME', 'utf-8');

    // Crea payload circolare
    const circularPayload: any = { version: 1, tracks: [] };
    circularPayload.self = circularPayload;

    const res = await saveLibraryFileAtomic(targetPath, backupPath, circularPayload);

    assert(res.success === false, 'T10: Errore di serializzazione gestito restituendo success=false');
    assert(
      res.error?.includes('circular') === true || res.error?.includes('Converting circular structure') === true,
      'T10: Messaggio di errore serializzazione propagato'
    );
    assert(fs.existsSync(foreignFile) === true, 'T10: File estraneo preservato');
    assert(fs.readFileSync(foreignFile, 'utf-8') === 'PRESERVE_ME', 'T10: Contenuto estraneo inalterato');

    const tmpFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
    assert(tmpFiles.length === 0, 'T10: Nessun file temporaneo creato su errore di serializzazione');

    cleanupTestDir(dir);
  }

  // --- T11: Creazione esclusiva flag wx e protezione temporaneo preesistente ---
  console.log('\n--- T11: Creazione esclusiva flag wx e protezione temporaneo preesistente ---');
  {
    const dir = createTestDir('t11-exclusive-wx');
    const targetPath = path.join(dir, 'library_data.json');
    const backupPath = path.join(dir, 'library_data.json.bak');

    // Nota tecnica: crypto.randomUUID() ha entropia di 122 bit casuali (probabilità di collisione ~1 su 2^122).
    // Testiamo formalmente il contratto di creazione esclusiva 'wx' e la protezione da cancellazione errata.
    let capturedOptions: any = null;
    let attemptedTempPath: string = '';

    const existingTempContent = 'PREEXISTING_TEMP_FILE_DO_NOT_OVERWRITE_OR_DELETE';

    const res = await saveLibraryFileAtomic(
      targetPath,
      backupPath,
      { version: 1, tracks: [] },
      {
        fsImpl: {
          writeFile: async (filePath, data, options) => {
            attemptedTempPath = filePath;
            capturedOptions = options;
            // Scrive il file simulando la presenza preesistente su disco
            fs.writeFileSync(filePath, existingTempContent, 'utf-8');
            // Simula il comportamento kernel/Node.js quando flag è 'wx' e il file esiste già
            const err: any = new Error(`EEXIST: file already exists, open '${filePath}'`);
            err.code = 'EEXIST';
            throw err;
          },
          unlink: async () => {
            // Se saveLibraryFileAtomic tentasse di cancellare questo file non suo, il test fallirebbe
            throw new Error('SECURITY VIOLATION: unlink called on a pre-existing file not created by this operation!');
          },
        },
      }
    );

    assert(res.success === false, 'T11: Salvataggio rifiutato su collisione EEXIST');
    assert(res.error?.includes('EEXIST') === true, 'T11: Errore EEXIST propagato');
    assert(capturedOptions?.flag === 'wx', 'T11: writeFile invocato con flag di creazione esclusiva wx');
    assert(fs.existsSync(attemptedTempPath) === true, 'T11: File preesistente non cancellato');
    assert(
      fs.readFileSync(attemptedTempPath, 'utf-8') === existingTempContent,
      'T11: Contenuto del file preesistente preservato intatto'
    );

    // Pulizia manuale del file simulato
    if (fs.existsSync(attemptedTempPath)) {
      fs.unlinkSync(attemptedTempPath);
    }
    cleanupTestDir(dir);
  }

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log(`   RISULTATO FINALE: ${passedTests}/${totalTests} ASSERZIONI SUPERATE`);
  console.log('══════════════════════════════════════════════════════════════════\n');

  if (passedTests !== totalTests) {
    console.error(`✖ FALLITO: ${totalTests - passedTests} asserzioni non superate.`);
    process.exit(1);
  }
}

runR06PersistenceTests().catch((err) => {
  console.error('Fatal Test Runner Error:', err);
  process.exit(1);
});
