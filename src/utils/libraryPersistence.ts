import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

export type LibraryLoadStatus = 'UNINITIALIZED' | 'FIRST_RUN' | 'LOADED' | 'LOAD_ERROR';

/**
 * Valida la struttura obbligatoria dei dati della libreria e l'integrità dei singoli record.
 */
export function validateLibraryData(data: unknown): { isValid: boolean; error?: string } {
  if (!data || typeof data !== 'object') {
    return { isValid: false, error: 'I dati della libreria devono essere un oggetto valido' };
  }
  const payload = data as Record<string, any>;
  if (!Array.isArray(payload.tracks)) {
    return { isValid: false, error: 'Proprietà tracks assente o non valida' };
  }

  if (payload.groups !== undefined && !Array.isArray(payload.groups)) {
    return { isValid: false, error: 'Proprietà groups non valida (deve essere un array se presente)' };
  }

  if (payload.playlists !== undefined && !Array.isArray(payload.playlists)) {
    return { isValid: false, error: 'Proprietà playlists non valida (deve essere un array se presente)' };
  }

  const seenIds = new Set<string>();

  for (let i = 0; i < payload.tracks.length; i++) {
    const t = payload.tracks[i];
    if (!t || typeof t !== 'object') {
      return { isValid: false, error: `Traccia all'indice ${i} non valida: deve essere un oggetto non nullo` };
    }

    if (typeof t.id !== 'string' || !t.id.trim()) {
      return { isValid: false, error: `Traccia all'indice ${i} priva di id valido o non vuoto` };
    }

    if (seenIds.has(t.id)) {
      return { isValid: false, error: `ID traccia duplicato rilevato: '${t.id}' (indice ${i})` };
    }
    seenIds.add(t.id);

    if (typeof t.filePath !== 'string' || !t.filePath.trim()) {
      return { isValid: false, error: `Traccia '${t.id}' (indice ${i}) priva di filePath valido o non vuoto` };
    }

    if (t.title !== undefined && typeof t.title !== 'string') {
      return { isValid: false, error: `Traccia '${t.id}' ha la proprietà title con tipo non valido (attesa stringa)` };
    }

    if (t.artist !== undefined && typeof t.artist !== 'string') {
      return { isValid: false, error: `Traccia '${t.id}' ha la proprietà artist con tipo non valido (attesa stringa)` };
    }

    if (t.album !== undefined && typeof t.album !== 'string') {
      return { isValid: false, error: `Traccia '${t.id}' ha la proprietà album con tipo non valido (attesa stringa)` };
    }

    if (t.duration === null || t.duration === undefined) {
      t.duration = 0;
    } else if (typeof t.duration !== 'number' || !Number.isFinite(t.duration) || t.duration < 0) {
      return {
        isValid: false,
        error: `Traccia '${t.id}' ha la proprietà duration non valida (atteso numero finito >= 0)`,
      };
    }
  }

  return { isValid: true };
}

/**
 * Legge, effettua il parse JSON e valida un file di libreria su disco.
 */
export async function readAndValidateLibraryFile(filePath: string): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    const raw = await fs.promises.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    const validation = validateLibraryData(parsed);
    if (!validation.isValid) {
      return { success: false, error: validation.error };
    }
    return { success: true, data: parsed };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export interface SaveLibraryFileOptions {
  fsImpl?: {
    mkdir?: (dir: string, options?: fs.MakeDirectoryOptions) => Promise<string | undefined>;
    copyFile?: (src: string, dest: string) => Promise<void>;
    writeFile?: (
      filePath: string,
      data: string,
      options?: { encoding?: BufferEncoding; flag?: string } | BufferEncoding
    ) => Promise<void>;
    rename?: (oldPath: string, newPath: string) => Promise<void>;
    unlink?: (filePath: string) => Promise<void>;
  };
}

/**
 * Esegue la sequenza di I/O fisico atomico per il salvataggio della libreria:
 * 1. Creazione della directory genitrice (gestita nel blocco try/catch generale).
 * 2. Rotazione preventiva del backup (.bak) se il file target esiste ed è valido.
 * 3. Serializzazione JSON (gestita nel blocco try/catch generale).
 * 4. Creazione esclusiva (flag: 'wx') e scrittura su file temporaneo univoco (${targetPath}.${crypto.randomUUID()}.tmp).
 * 5. Rinomina atomica del temporaneo sul file target.
 * 6. Bonifica sicura del temporaneo univoco in caso di errore:
 *    - Viene ripulito SOLO se creato dall'operazione corrente (escludendo errori prima della creazione o EEXIST su preesistente).
 *    - Ignora esplicitamente ENOENT.
 *    - Registra warning su errori di cleanup imprevisti senza mascherare l'errore originario.
 */
export async function saveLibraryFileAtomic(
  targetPath: string,
  backupPath: string,
  payload: Record<string, any>,
  options?: SaveLibraryFileOptions
): Promise<{ success: boolean; path?: string; error?: string }> {
  const fsImpl = options?.fsImpl;
  const mkdirFn = fsImpl?.mkdir ?? fs.promises.mkdir;
  const copyFileFn = fsImpl?.copyFile ?? fs.promises.copyFile;
  const writeFileFn = fsImpl?.writeFile ?? fs.promises.writeFile;
  const renameFn = fsImpl?.rename ?? fs.promises.rename;
  const unlinkFn = fsImpl?.unlink ?? fs.promises.unlink;

  let tempPath: string | null = null;
  let shouldCleanupTemp = false;

  try {
    const dir = path.dirname(targetPath);
    await mkdirFn(dir, { recursive: true });

    // Backup di sicurezza: se targetPath esiste ed è valido, salvalo in backupPath (.bak) prima di sovrascriverlo
    if (fs.existsSync(targetPath)) {
      try {
        const existingCheck = await readAndValidateLibraryFile(targetPath);
        if (existingCheck.success) {
          await copyFileFn(targetPath, backupPath);
        }
      } catch (bakErr) {
        console.warn('[Library Backup Warning] Impossibile aggiornare backup .bak prima del salvataggio:', bakErr);
      }
    }

    const jsonContent = JSON.stringify(payload, null, 2);
    tempPath = `${targetPath}.${crypto.randomUUID()}.tmp`;

    // 1. Scrittura con creazione esclusiva ('wx') per impedire sovrascrittura o collisione su file preesistente
    try {
      await writeFileFn(tempPath, jsonContent, { encoding: 'utf-8', flag: 'wx' });
      shouldCleanupTemp = true;
    } catch (writeErr: any) {
      // Se l'errore è EEXIST, il file era preesistente e non è stato creato da noi: non dobbiamo cancellarlo
      if (writeErr?.code !== 'EEXIST') {
        shouldCleanupTemp = true;
      }
      throw writeErr;
    }

    // 2. Rinomina atomica sul file target
    await renameFn(tempPath, targetPath);
    // Se rename ha successo, tempPath non esiste più (è diventato targetPath)
    shouldCleanupTemp = false;

    return { success: true, path: targetPath };
  } catch (err: any) {
    if (shouldCleanupTemp && tempPath) {
      try {
        await unlinkFn(tempPath);
      } catch (cleanupErr: any) {
        if (cleanupErr?.code !== 'ENOENT') {
          console.warn('[Library Save Cleanup Warning] Impossibile eliminare il file temporaneo:', cleanupErr);
        }
      }
    }
    return { success: false, error: err?.message || String(err) };
  }
}
