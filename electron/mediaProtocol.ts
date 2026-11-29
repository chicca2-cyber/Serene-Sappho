import * as path from 'path';
import * as fs from 'fs';

// Estensioni audio supportate per la riproduzione locale
export const ALLOWED_AUDIO_EXTENSIONS = new Set<string>([
  '.mp3',
  '.flac',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.webm',
]);

// Estensioni immagine consentite per le copertine in cache
export const ALLOWED_COVER_EXTENSIONS = new Set<string>([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
]);

// Unione delle estensioni per retrocompatibilità
export const ALLOWED_MEDIA_EXTENSIONS = new Set<string>([
  ...ALLOWED_AUDIO_EXTENSIONS,
  ...ALLOWED_COVER_EXTENSIONS,
]);

/**
 * Verifica rigorosa di confinamento percorso: targetPath deve risiedere all'interno di parentDir.
 * Utilizza path.relative (nessun startsWith su stringhe grezze), gestendo case-insensitivity su Windows.
 */
export function isPathInside(parentDir: string, targetPath: string): boolean {
  try {
    const isWin = process.platform === 'win32';
    const normParent = isWin ? parentDir.toLowerCase() : parentDir;
    const normTarget = isWin ? targetPath.toLowerCase() : targetPath;
    const rel = path.relative(normParent, normTarget);
    return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

/**
 * Determina il Content-Type MIME per una data estensione.
 * In PASSO 3: corretto .aac ad audio/aac.
 */
export function getContentType(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.flac': return 'audio/flac';
    case '.wav': return 'audio/wav';
    case '.m4a': return 'audio/mp4';
    case '.aac': return 'audio/aac';
    case '.ogg':
    case '.opus': return 'audio/ogg';
    case '.webm': return 'audio/webm';
    case '.png': return 'image/png';
    case '.webp': return 'image/webp';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    default: return 'audio/mpeg';
  }
}

/**
 * Valida e analizza rigorosamente l'header HTTP Range (RFC 9110).
 * Previene valori NaN, start negativo, start > end o range fuori dai limiti.
 */
export function parseByteRange(rangeHeader: string, fileSize: number): { start: number; end: number } | 'invalid' {
  if (fileSize <= 0) return 'invalid';

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match || (match[1] === '' && match[2] === '')) {
    return 'invalid';
  }

  let start: number;
  let end: number;

  if (match[1] === '') {
    // Suffix range (es. bytes=-500: gli ultimi 500 byte)
    const suffixLength = parseInt(match[2], 10);
    if (isNaN(suffixLength) || suffixLength <= 0) return 'invalid';
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else {
    start = parseInt(match[1], 10);
    if (isNaN(start) || start < 0) return 'invalid';

    if (match[2] === '') {
      end = fileSize - 1;
    } else {
      end = parseInt(match[2], 10);
      if (isNaN(end) || end < 0) return 'invalid';
      end = Math.min(end, fileSize - 1);
    }
  }

  // Verifica integrità: start <= end e start interno alla dimensione del file
  if (start > end || start >= fileSize) {
    return 'invalid';
  }

  return { start, end };
}

/**
 * Estrae e valida il percorso target dall'URL della richiesta media://.
 * Accetta solo il formato media://local?path=<percorso assoluto>.
 * Rifiuta percorsi mancanti, vuoti o relativi (restituendo null per generare HTTP 400).
 */
export function extractTargetPathFromUrl(requestUrl: string): string | null {
  try {
    const parsed = new URL(requestUrl);
    if (!parsed.searchParams.has('path')) {
      return null;
    }
    const targetPath = parsed.searchParams.get('path');
    if (!targetPath || targetPath.trim() === '') {
      return null;
    }
    const trimmed = targetPath.trim();
    // Deve essere un percorso assoluto su Windows o avere prefisso DOS \\?\
    if (!path.isAbsolute(trimmed) && !trimmed.startsWith('\\\\?\\')) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

export interface AuthorizeMediaResult {
  authorized: boolean;
  status: number;
  error?: string;
  realPath?: string;
  ext?: string;
}

/**
 * Logica di autorizzazione e validazione percorsi per media://.
 * In PASSO 3: Fail-closed (radici vuote = 403), blocco UNC e \\?\UNC\,
 * supporto percorsi locali \\?\C:\ e whitelist esclusiva su ALLOWED_AUDIO_EXTENSIONS.
 */
export async function authorizeMediaPath(
  targetPath: string | null | undefined,
  allowedLibraryRoots: Set<string>
): Promise<AuthorizeMediaResult> {
  if (!targetPath || typeof targetPath !== 'string') {
    return { authorized: false, status: 400, error: 'Percorso file non specificato' };
  }

  const trimmedTarget = targetPath.trim();
  if (trimmedTarget === '' || (!path.isAbsolute(trimmedTarget) && !trimmedTarget.startsWith('\\\\?\\'))) {
    return { authorized: false, status: 400, error: 'Percorso file non specificato o relativo' };
  }

  // Blocco preventivo percorsi UNC e prefisso \\?\UNC\
  const normalizedPath = path.normalize(trimmedTarget);
  const isDosDevice = normalizedPath.startsWith('\\\\?\\');
  const isUncDosDevice = normalizedPath.toUpperCase().startsWith('\\\\?\\UNC\\');

  if (
    isUncDosDevice ||
    (!isDosDevice && (trimmedTarget.startsWith('\\\\') || trimmedTarget.startsWith('//') || normalizedPath.startsWith('\\\\') || normalizedPath.startsWith('//')))
  ) {
    return { authorized: false, status: 403, error: 'Accesso negato: percorsi di rete UNC non consentiti' };
  }

  // Risoluzione canonica (strip eventuale prefisso locale \\?\ per path.resolve se presente)
  const pathForResolve = isDosDevice ? normalizedPath.slice(4) : normalizedPath;
  const resolved = path.resolve(pathForResolve);

  let realPath: string;
  try {
    realPath = await fs.promises.realpath(resolved);
  } catch {
    return { authorized: false, status: 404, error: 'File non trovato' };
  }

  // Confinamento di sicurezza: il file deve risiedere all'interno di una cartella autorizzata
  let isInsideAuthorizedFolder = false;
  for (const root of allowedLibraryRoots) {
    if (isPathInside(root, realPath)) {
      isInsideAuthorizedFolder = true;
      break;
    }
  }

  // FAIL-CLOSED: con radici vuote o file fuori radice -> 403
  if (allowedLibraryRoots.size === 0 || !isInsideAuthorizedFolder) {
    return { authorized: false, status: 403, error: 'Accesso negato: file non appartenente alla libreria autorizzata' };
  }

  // Whitelist rigida solo sulle estensioni audio consentite (blocca immagini, .wma ed eseguibili)
  const ext = path.extname(realPath).toLowerCase();
  if (!ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
    return { authorized: false, status: 403, error: 'Accesso negato: estensione audio non autorizzata' };
  }

  return { authorized: true, status: 200, realPath, ext };
}

/**
 * Logica di autorizzazione per le copertine in cache (media://cache/covers/<file>).
 * In PASSO 3: Whitelist esclusiva ALLOWED_COVER_EXTENSIONS e risoluzione realpath
 * per bloccare symlink/junction verso l'esterno.
 */
export async function authorizeCoverPath(
  coverFileName: string,
  coversCacheDir: string
): Promise<AuthorizeMediaResult> {
  const coverFilePath = path.join(coversCacheDir, coverFileName);
  const ext = path.extname(coverFilePath).toLowerCase();

  if (!ALLOWED_COVER_EXTENSIONS.has(ext)) {
    return { authorized: false, status: 403, error: 'Estensione immagine non consentita' };
  }

  // Confinamento rigoroso copertine nella cartella di cache
  let realCoversDir: string;
  try {
    realCoversDir = await fs.promises.realpath(coversCacheDir);
  } catch {
    await fs.promises.mkdir(coversCacheDir, { recursive: true });
    realCoversDir = await fs.promises.realpath(coversCacheDir);
  }

  let realCoverFilePath: string;
  try {
    realCoverFilePath = await fs.promises.realpath(coverFilePath);
  } catch {
    return { authorized: false, status: 404, error: 'Copertina non trovata' };
  }

  if (!isPathInside(realCoversDir, realCoverFilePath)) {
    return { authorized: false, status: 403, error: 'Accesso negato: percorso non consentito' };
  }

  return { authorized: true, status: 200, realPath: realCoverFilePath, ext };
}
