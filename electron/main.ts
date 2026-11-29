import { app, BrowserWindow, ipcMain, dialog, protocol } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { Readable } from 'stream';
import { FileScanner } from '../src/FileScanner.js';
import { validateLibraryData, readAndValidateLibraryFile, LibraryLoadStatus, saveLibraryFileAtomic } from '../src/utils/libraryPersistence.js';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_COVER_EXTENSIONS,
  isPathInside,
  getContentType,
  parseByteRange,
  extractTargetPathFromUrl,
  authorizeMediaPath,
  authorizeCoverPath,
} from './mediaProtocol.js';

let mainWindow: BrowserWindow | null = null;
let isQuitting = false;
let isClosing = false;

// Single Instance Lock: impedisce l'avvio concorrente di più processi sullo stesso profilo utente
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  // Registra il protocollo custom 'media://' per lo streaming dei file audio locali senza blocchi CORS
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'media',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ]);

const getCoversCacheDir = () => path.join(app.getPath('userData'), 'cache', 'covers');

// Radici delle librerie autorizzate (impostate unicamente da dialog o da caricamento libreria nel Main)
const allowedLibraryRoots = new Set<string>();
// Mappa autorevole dei brani noti della libreria nel Main Process (trackId -> filePath)
const knownLibraryTracks = new Map<string, string>();

function setupMediaProtocol() {
  protocol.handle('media', async (request) => {
    try {
      const parsed = new URL(request.url);

      // Supporto dedicato per le copertine in cache (es. media://cache/covers/hash.jpg)
      if (parsed.hostname === 'cache' && parsed.pathname.startsWith('/covers/')) {
        const coverFileName = path.basename(parsed.pathname);
        const coversDir = getCoversCacheDir();
        const auth = await authorizeCoverPath(coverFileName, coversDir);
        if (!auth.authorized) {
          if (auth.status === 403 && auth.error === 'Accesso negato: percorso non consentito') {
            console.warn(`[Media Protocol Security] Accesso bloccato a copertina non confinata (403): ${path.join(coversDir, coverFileName)}`);
          }
          return new Response(auth.error, { status: auth.status });
        }

        const coverFilePath = auth.realPath!;
        const ext = auth.ext!;
        try {
          const stat = await fs.promises.stat(coverFilePath);
          if (!stat.isFile()) {
            return new Response('Copertina non trovata', { status: 404 });
          }
          const nodeStream = fs.createReadStream(coverFilePath);
          const webStream = Readable.toWeb(nodeStream) as ReadableStream;
          return new Response(webStream, {
            status: 200,
            headers: {
              'Content-Type': getContentType(ext),
              'Content-Length': stat.size.toString(),
              'Cache-Control': 'public, max-age=31536000, immutable',
            },
          });
        } catch {
          return new Response('Copertina non trovata', { status: 404 });
        }
      }

      const targetPath = extractTargetPathFromUrl(request.url);
      const auth = await authorizeMediaPath(targetPath, allowedLibraryRoots);
      if (!auth.authorized) {
        if (auth.status === 400) {
          console.error('[Media Protocol] Percorso file mancante');
        } else if (auth.status === 403) {
          console.warn(`[Media Protocol Security] ${auth.error} (403): ${auth.realPath || targetPath}`);
        }
        return new Response(auth.error, { status: auth.status });
      }

      const realPath = auth.realPath!;
      const ext = auth.ext!;

      // 3. Verifica che sia un file effettivo
      const stat = await fs.promises.stat(realPath);
      if (!stat.isFile()) {
        return new Response('La risorsa richiesta non è un file valido', { status: 400 });
      }


      const fileSize = stat.size;
      const contentType = getContentType(ext);
      const rangeHeader = request.headers.get('range');

      // 4. Gestione HTTP 206 Partial Content / HTTP 416 Range Not Satisfiable
      if (rangeHeader && fileSize > 0) {
        const range = parseByteRange(rangeHeader, fileSize);

        if (range === 'invalid') {
          return new Response(null, {
            status: 416,
            headers: {
              'Content-Range': `bytes */${fileSize}`,
              'Accept-Ranges': 'bytes',
            },
          });
        }

        const chunkLength = range.end - range.start + 1;
        const nodeStream = fs.createReadStream(realPath, { start: range.start, end: range.end });

        // Gestione esplicita distruzione descrittore su abort/interruzione della richiesta
        if (request.signal) {
          request.signal.addEventListener('abort', () => {
            if (!nodeStream.destroyed) {
              nodeStream.destroy();
            }
          });
        }

        // Readable.toWeb converte il Node stream in un Web ReadableStream nativo
        const webStream = Readable.toWeb(nodeStream) as ReadableStream;

        return new Response(webStream, {
          status: 206,
          headers: {
            'Content-Range': `bytes ${range.start}-${range.end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunkLength.toString(),
            'Content-Type': contentType,
          },
        });
      }

      // Risposta a richieste HEAD (utilizzate per verificare la dimensione preventiva del file senza streaming)
      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: {
            'Content-Length': fileSize.toString(),
            'Accept-Ranges': 'bytes',
            'Content-Type': contentType,
          },
        });
      }

      // Risposta completa HTTP 200 con supporto a richieste Range
      const nodeStream = fs.createReadStream(realPath);

      if (request.signal) {
        request.signal.addEventListener('abort', () => {
          if (!nodeStream.destroyed) {
            nodeStream.destroy();
          }
        });
      }

      const webStream = Readable.toWeb(nodeStream) as ReadableStream;

      return new Response(webStream, {
        status: 200,
        headers: {
          'Content-Length': fileSize.toString(),
          'Accept-Ranges': 'bytes',
          'Content-Type': contentType,
        },
      });
    } catch (err: any) {
      console.error('[Media Protocol Error]', err);
      return new Response('Errore interno del server', { status: 500 });
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 980,
    minHeight: 640,
    title: 'Aura Music Player',
    backgroundColor: '#F6F4EF',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });

  // Hardening: nega tutte le richieste di permessi (microfono, videocamera, geolocalizzazione, ecc.)
  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  // Hardening: blocca navigazioni esterne non autorizzate
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  // Hardening: blocca apertura di nuove finestre (window.open, target="_blank")
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Gestione robusta crash del processo renderer (log + ricarica pulita)
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Render Process Gone]', details.reason, details.exitCode);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  });

  mainWindow.webContents.on('console-message', (_event, _level, message, line, sourceId) => {
    console.log(`[Renderer Log] ${message} (${sourceId}:${line})`);
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error(`[Load Error] Code: ${errorCode}, Description: ${errorDescription}`);
  });

  // In sviluppo carica il server Vite locale, in produzione carica l'index.html compilato
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('close', async (event) => {
    if (isQuitting) {
      return;
    }
    event.preventDefault();
    if (isClosing) {
      return;
    }
    isClosing = true;

    try {
      if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
        isQuitting = true;
        isClosing = false;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.destroy();
        }
        return;
      }

      // Richiedi il flush al Renderer con un timeout di 4000ms
      const flushResult = await new Promise<{ success: boolean; saved?: boolean; error?: string }>((resolve) => {
        let settled = false;
        let timer: NodeJS.Timeout | null = null;

        const responseHandler = (_: any, res: { success: boolean; saved?: boolean; error?: string }) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          ipcMain.removeListener('app:flush-response', responseHandler);
          resolve(res);
        };

        ipcMain.on('app:flush-response', responseHandler);

        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          ipcMain.removeListener('app:flush-response', responseHandler);
          resolve({ success: false, error: 'Timeout flush: il processo renderer non ha risposto entro 4 secondi.' });
        }, 4000);

        mainWindow?.webContents.send('app:request-flush');
      });

      if (flushResult.success) {
        isQuitting = true;
        isClosing = false;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.close();
        }
      } else {
        isClosing = false;
        if (mainWindow && !mainWindow.isDestroyed()) {
          const choice = await dialog.showMessageBox(mainWindow, {
            type: 'warning',
            buttons: ["Resta nell'app (Riprova)", 'Chiudi comunque (Perdi modifiche)'],
            defaultId: 0,
            cancelId: 0,
            title: 'Salvataggio non completato',
            message: 'Non è stato possibile completare il salvataggio dei dati prima della chiusura.',
            detail: flushResult.error || 'Errore durante la persistenza dei dati.',
          });

          if (choice.response === 1) {
            isQuitting = true;
            mainWindow.close();
          }
        }
      }
    } catch (err: any) {
      isClosing = false;
      console.error('[Window Close Error]', err);
      if (mainWindow && !mainWindow.isDestroyed()) {
        const choice = await dialog.showMessageBox(mainWindow, {
          type: 'error',
          buttons: ["Resta nell'app", 'Chiudi comunque'],
          defaultId: 0,
          cancelId: 0,
          title: 'Errore chiusura',
          message: 'Si è verificato un errore imprevisto durante la chiusura.',
          detail: err?.message || String(err),
        });
        if (choice.response === 1) {
          isQuitting = true;
          mainWindow.close();
        }
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC Handlers per comunicazione con il frontend React
ipcMain.handle('dialog:openDirectory', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    title: 'Seleziona cartella musicale da indicizzare',
  });
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }
  const chosenPath = result.filePaths[0];
  try {
    const realRoot = await fs.promises.realpath(chosenPath);
    allowedLibraryRoots.add(realRoot);
    return realRoot;
  } catch {
    allowedLibraryRoots.add(chosenPath);
    return chosenPath;
  }
});

ipcMain.handle('scanner:scanDirectory', async (_, folderPath: unknown) => {
  if (typeof folderPath !== 'string' || folderPath.trim().length === 0) {
    throw new Error('Parametro cartella non valido');
  }

  let realTarget: string;
  try {
    realTarget = await fs.promises.realpath(folderPath);
  } catch {
    throw new Error('Cartella specificata non accessibile');
  }

  // Verifica che la cartella sia inclusa tra quelle autorizzate
  let authorized = false;
  for (const root of allowedLibraryRoots) {
    if (isPathInside(root, realTarget)) {
      authorized = true;
      break;
    }
  }

  if (!authorized) {
    throw new Error('Accesso negato: cartella non autorizzata per la scansione');
  }

  const scannedTracks = await FileScanner.scanDirectory(realTarget, {
    recursive: true,
    coversDir: getCoversCacheDir(),
  });
  for (const t of scannedTracks) {
    if (t && typeof t.id === 'string' && typeof t.filePath === 'string') {
      knownLibraryTracks.set(t.id, t.filePath);
    }
  }
  return scannedTracks;
});

const getLibraryFilePath = () => path.join(app.getPath('userData'), 'library_data.json');
const getLibraryBackupPath = () => path.join(app.getPath('userData'), 'library_data.json.bak');

// Stato del ciclo di vita del caricamento della libreria per prevenire sovrascritture distruttive
let libraryLoadStatus: LibraryLoadStatus = 'UNINITIALIZED';

// Coda di serializzazione atomica per le scritture su disco
let saveQueue: Promise<any> = Promise.resolve();

function queueSave<T>(fn: () => Promise<T>): Promise<T> {
  const next = saveQueue.then(fn, fn);
  saveQueue = next;
  return next;
}

// Salvataggio atomico della libreria proveniente dal Renderer con protezione anti-sovrascrittura e backup .bak
ipcMain.handle('library:save-data', async (_, data: unknown) => {
  return queueSave(async () => {
    try {
      // PROTEZIONE CRITICA: Se la libreria non è stata caricata con successo (o è in stato di errore), rifiuta il salvataggio
      if (libraryLoadStatus !== 'LOADED' && libraryLoadStatus !== 'FIRST_RUN') {
        const msg = `Salvataggio rifiutato: stato libreria non valido (${libraryLoadStatus}). Impossibile sovrascrivere file su disco.`;
        console.error(`[Library Save Blocked] ${msg}`);
        return { success: false, error: msg };
      }

      const validation = validateLibraryData(data);
      if (!validation.isValid) {
        return { success: false, error: validation.error };
      }
      const payload = data as Record<string, any>;

      // Sanificazione rigorosa lunghezze stringhe sui dati salvati su disco
      for (const t of payload.tracks) {
        if (t && typeof t === 'object') {
          if (typeof t.title === 'string') t.title = t.title.slice(0, 150);
          if (typeof t.artist === 'string') t.artist = t.artist.slice(0, 100);
          if (typeof t.album === 'string') t.album = t.album.slice(0, 100);
          if (typeof t.genre === 'string') t.genre = t.genre.slice(0, 50);
        }
      }

      const targetPath = getLibraryFilePath();
      const backupPath = getLibraryBackupPath();

      const saveRes = await saveLibraryFileAtomic(targetPath, backupPath, payload);
      if (!saveRes.success) {
        console.error('[Library Save Error]', saveRes.error);
        return { success: false, error: saveRes.error };
      }

      libraryLoadStatus = 'LOADED';
      knownLibraryTracks.clear();
      for (const t of payload.tracks) {
        if (t && typeof t.id === 'string' && typeof t.filePath === 'string') {
          knownLibraryTracks.set(t.id, t.filePath);
        }
      }
      return { success: true, path: targetPath };
    } catch (err: any) {
      console.error('[Library Save Error]', err);
      return { success: false, error: err.message };
    }
  });
});

// Caricamento dei dati della libreria da disco con migrazione automatica delle copertine Base64 e recupero da backup
ipcMain.handle('library:load-data', async () => {
  try {
    const userPath = getLibraryFilePath();
    const backupPath = getLibraryBackupPath();
    const projectPath = path.resolve(process.cwd(), 'library_data.json');

    // Individua il percorso primario: userPath se esiste, altrimenti projectPath se esiste
    const primaryPath = fs.existsSync(userPath) ? userPath : (fs.existsSync(projectPath) ? projectPath : null);

    // CASO 1: Primo avvio legittimo (nessun file libreria presente su disco)
    if (!primaryPath) {
      libraryLoadStatus = 'FIRST_RUN';
      knownLibraryTracks.clear();
      console.log('[Library Load] Primo avvio rilevato (nessun file libreria preesistente).');
      return { success: true, isFirstRun: true, tracks: [], groups: [], playlists: [] };
    }

    // CASO 2: Tentativo di lettura del file primario
    const primaryResult = await readAndValidateLibraryFile(primaryPath);
    let parsedData: any = null;
    let recoveredFromBackup = false;

    if (primaryResult.success && primaryResult.data) {
      parsedData = primaryResult.data;
      libraryLoadStatus = 'LOADED';
      // Se il file primario è valido, garantisci anche un backup iniziale sincronizzato se assente
      if (!fs.existsSync(backupPath)) {
        try {
          await fs.promises.mkdir(path.dirname(backupPath), { recursive: true });
          await fs.promises.copyFile(primaryPath, backupPath);
        } catch {}
      }
    } else {
      // CASO 3: File primario corrotto o errore di lettura -> tenta il recupero dal backup .bak
      console.warn(`[Library Load] File principale '${primaryPath}' non valido (${primaryResult.error}). Tentativo di recupero dal backup...`);
      if (fs.existsSync(backupPath)) {
        const backupResult = await readAndValidateLibraryFile(backupPath);
        if (backupResult.success && backupResult.data) {
          console.log('[Library Load] Recupero RIUSCITO dal file di backup .bak!');
          parsedData = backupResult.data;
          recoveredFromBackup = true;
          libraryLoadStatus = 'LOADED';
        } else {
          console.error(`[Library Load] Anche il file di backup '${backupPath}' è non valido o corrotto: ${backupResult.error}`);
        }
      } else {
        console.warn('[Library Load] Nessun file di backup .bak disponibile per il recupero.');
      }
    }

    // CASO 4: Fallimento irreversibile (sia primario sia backup assente/corrotto)
    if (!parsedData) {
      libraryLoadStatus = 'LOAD_ERROR';
      const errMsg = `Impossibile caricare la libreria esistente: ${primaryResult.error}. I file su disco sono stati preservati intatti e il salvataggio è bloccato per evitare perdite di dati.`;
      console.error(`[Library Load Fatal] ${errMsg}`);
      return {
        success: false,
        error: errMsg,
        tracks: [],
        groups: [],
        playlists: [],
      };
    }

    const tracks: any[] = Array.isArray(parsedData.tracks) ? parsedData.tracks : [];

    // Migrazione automatica da Base64 Data URI a file su cache disco
    const coversDir = getCoversCacheDir();
    let hasMigratedAny = false;

    for (const track of tracks) {
      if (track && typeof track.coverArt === 'string' && track.coverArt.startsWith('data:image/')) {
        try {
          const match = /^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/.exec(track.coverArt);
          if (match) {
            const base64Data = match[2];
            const buffer = Buffer.from(base64Data, 'base64');
            const ext = FileScanner.detectImageExtension(buffer, match[1]);
            const hash = crypto.createHash('sha256').update(buffer).digest('hex');
            const fileName = `${hash}.${ext}`;
            const diskPath = path.join(coversDir, fileName);

            await fs.promises.mkdir(coversDir, { recursive: true });

            // Salva solo se non già presente (deduplicazione)
            try {
              await fs.promises.access(diskPath);
            } catch {
              await fs.promises.writeFile(diskPath, buffer);
            }

            // Sostituisce la gigantesca stringa base64 con l'URI compatto
            track.coverArt = `media://cache/covers/${fileName}`;
            hasMigratedAny = true;
          }
        } catch (migrErr) {
          console.warn('[Cover Migration Warning] Impossibile migrare copertina per traccia:', track.title, migrErr);
        }
      }
    }

    // Se uno o più brani sono stati migrati, riscrivi atomicamente il library_data.json
    if (hasMigratedAny) {
      try {
        const destUserPath = getLibraryFilePath();
        await fs.promises.mkdir(path.dirname(destUserPath), { recursive: true });
        const tmpPath = `${destUserPath}.tmp`;
        parsedData.tracks = tracks;
        await fs.promises.writeFile(tmpPath, JSON.stringify(parsedData, null, 2), 'utf-8');
        await fs.promises.rename(tmpPath, destUserPath);
        console.log(`[Cover Migration] Migrazione completata con successo! ${tracks.length} tracce salvate con URI compatti.`);
      } catch (saveErr) {
        console.error('[Cover Migration Save Error]', saveErr);
      }
    }

    // Popola le cartelle autorizzate e i percorsi brano autorevoli salvati nella libreria
    knownLibraryTracks.clear();
    for (const track of tracks) {
      if (track && typeof track.filePath === 'string') {
        if (typeof track.id === 'string') {
          knownLibraryTracks.set(track.id, track.filePath);
        }
        try {
          const dir = path.dirname(track.filePath);
          const realDir = await fs.promises.realpath(dir);
          allowedLibraryRoots.add(realDir);
        } catch {}
      }
    }

    return {
      success: true,
      recoveredFromBackup,
      tracks,
      groups: Array.isArray(parsedData.groups) ? parsedData.groups : [],
      playlists: Array.isArray(parsedData.playlists) ? parsedData.playlists : [],
    };
  } catch (err: any) {
    libraryLoadStatus = 'LOAD_ERROR';
    console.error('[Library Load Error]', err);
    return { success: false, error: err.message, tracks: [], groups: [], playlists: [] };
  }
});

// Verifica sicura in sola lettura dei file mancanti/non validi limitata ai percorsi noti nel Main Process
ipcMain.handle('library:check-missing-tracks', async () => {
  if (libraryLoadStatus !== 'LOADED' && libraryLoadStatus !== 'FIRST_RUN') {
    return {
      success: false,
      missingTrackIds: [],
      checkedCount: 0,
      error: `Verifica non consentita nello stato libreria attuale (${libraryLoadStatus}).`,
    };
  }

  const missingTrackIds: string[] = [];
  for (const [trackId, filePath] of knownLibraryTracks.entries()) {
    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile() || stat.size <= 0) {
        missingTrackIds.push(trackId);
      }
    } catch {
      missingTrackIds.push(trackId);
    }
  }

  return {
    success: true,
    missingTrackIds,
    checkedCount: knownLibraryTracks.size,
  };
});

app.commandLine.appendSwitch('disable-gpu-cache');

app.whenReady().then(() => {
  setupMediaProtocol();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
}
