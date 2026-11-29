import { promises as fs } from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as mm from 'music-metadata';
import { Track } from './types.js';

// Estensioni audio supportate per l'indicizzazione
const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.flac',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.wma',
  '.webm',
]);

export interface ScanOptions {
  recursive?: boolean;
  coversDir?: string;
  onProgress?: (scanned: number, totalDiscovered: number, currentFile: string) => void;
  onError?: (filePath: string, error: Error) => void;
}

/**
 * Scanner per cartelle locali che estrae metadati ID3, copertine e dettagli audio.
 */
export class FileScanner {
  /**
   * Scansiona ricorsivamente una directory per trovare e indicizzare file audio.
   */
  public static async scanDirectory(
    folderPath: string,
    options: ScanOptions = {}
  ): Promise<Track[]> {
    const { recursive = true, coversDir, onProgress, onError } = options;
    const resolvedPath = path.resolve(folderPath);

    // Assicura che la directory di cache delle copertine esista se specificata
    if (coversDir) {
      try {
        await fs.mkdir(coversDir, { recursive: true });
      } catch {}
    }

    // 1. Raccoglie tutti i percorsi dei file audio
    const audioFiles: string[] = [];
    await this.collectAudioFiles(resolvedPath, audioFiles, recursive);

    const tracks: Track[] = [];
    let processed = 0;

    // 2. Analizza ciascun file estraendo metadati e copertine
    for (const filePath of audioFiles) {
      processed++;
      if (onProgress) {
        onProgress(processed, audioFiles.length, path.basename(filePath));
      }

      try {
        const track = await this.parseAudioFile(filePath, coversDir);
        if (track) {
          tracks.push(track);
        }
      } catch (err: any) {
        if (onError) {
          onError(filePath, err);
        }
      }
    }

    return tracks;
  }

  /**
   * Rileva l'estensione reale dell'immagine ispezionando i primi 12 byte (Magic Bytes)
   * per superare i MIME type errati scritti dai downloader/converter nei tag ID3.
   */
  public static detectImageExtension(buf: Buffer, formatHint?: string): 'jpg' | 'png' | 'webp' {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return 'png';
    }

    // JPEG: FF D8 FF
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return 'jpg';
    }

    // WebP: "RIFF" (52 49 46 46) ai byte 0..3 + "WEBP" (57 45 42 50) ai byte 8..11
    if (
      buf.length >= 12 &&
      buf[0] === 0x52 &&
      buf[1] === 0x49 &&
      buf[2] === 0x46 &&
      buf[3] === 0x46 &&
      buf[8] === 0x57 &&
      buf[9] === 0x45 &&
      buf[10] === 0x42 &&
      buf[11] === 0x50
    ) {
      return 'webp';
    }

    // Fallback al tag ID3 se i magic bytes non corrispondono
    if (formatHint) {
      const clean = formatHint.toLowerCase();
      if (clean.includes('png')) return 'png';
      if (clean.includes('webp')) return 'webp';
    }
    return 'jpg';
  }

  /**
   * Analizza un singolo file audio estraendo tag ID3 o applicando fallback intelligenti.
   */
  public static async parseAudioFile(filePath: string, coversDir?: string): Promise<Track | null> {
    try {
      // Timeout protettivo di 5 secondi per prevenire blocchi infiniti su file craftati o corrotti
      const parsePromise = mm.parseFile(filePath, {
        duration: true,
        skipCovers: false,
      });

      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timeout parsing metadati')), 5000)
      );

      const metadata = await Promise.race([parsePromise, timeoutPromise]);

      const common = metadata.common;
      const format = metadata.format;

      // Genera un ID univoco e stabile basato sul percorso del file
      const trackId = `trk_${crypto.createHash('sha1').update(filePath).digest('hex').substring(0, 12)}`;

      // Fallback intelligente per titolo e artista basato sul nome file
      const fileNameWithoutExt = path.parse(filePath).name;
      const cleanFileName = this.cleanFileName(fileNameWithoutExt);

      let title = common.title ? common.title.trim() : '';
      let artist = common.artist ? common.artist.trim() : '';

      if (!title || !artist) {
        // Se manca artista o titolo, proviamo a ricavarli dal pattern "Artista - Titolo"
        const parts = cleanFileName.split(/\s*-\s*/);
        if (parts.length >= 2) {
          if (!artist) artist = parts[0].trim();
          if (!title) title = parts.slice(1).join(' - ').trim();
        } else {
          if (!title) title = cleanFileName;
          if (!artist) artist = 'Artista sconosciuto';
        }
      }

      // Hardening e sanificazione lunghezze per prevenire payload giganteschi
      title = title.slice(0, 150);
      artist = artist.slice(0, 100);
      const album = (common.album ? common.album.trim() : 'Singolo').slice(0, 100);
      const duration = Math.max(0, Math.round(format.duration || 0));
      const genre = common.genre && common.genre.length > 0 ? common.genre[0].trim().slice(0, 50) : undefined;
      const year = common.year || undefined;
      const bitrate =
        typeof format.bitrate === 'number' && Number.isFinite(format.bitrate) && format.bitrate > 0
          ? Math.round(format.bitrate / 1000)
          : undefined;
      const sampleRate =
        typeof format.sampleRate === 'number' && Number.isFinite(format.sampleRate) && format.sampleRate > 0
          ? Math.round(format.sampleRate)
          : undefined;

      // Estrazione copertina: salvataggio su file system con deduplicazione SHA-256 e verifica Magic Bytes
      let coverArt: string | undefined = undefined;
      if (common.picture && common.picture.length > 0) {
        const pic = common.picture[0];
        const picBuffer = Buffer.from(pic.data);

        // Limite massimo di 10MB per buffer immagine copertina per evitare saturazione RAM
        if (picBuffer.length <= 10 * 1024 * 1024) {
          const imageHash = crypto.createHash('sha256').update(picBuffer).digest('hex');
          const ext = this.detectImageExtension(picBuffer, pic.format);

          if (coversDir) {
            const fileName = `${imageHash}.${ext}`;
            const diskPath = path.join(coversDir, fileName);

            // Scrive il file solo se non già presente (deduplicazione automatica per album)
            try {
              await fs.access(diskPath);
            } catch {
              await fs.writeFile(diskPath, picBuffer);
            }

            coverArt = `media://cache/covers/${fileName}`;
          } else {
            // Fallback legacy Data URI solo se coversDir non è definita
            const mimeType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
            coverArt = `data:${mimeType};base64,${picBuffer.toString('base64')}`;
          }
        }
      }

      const track: Track = {
        id: trackId,
        filePath,
        title,
        artist,
        album,
        duration,
        genre,
        year,
        coverArt,
        bitrate,
        sampleRate,
      };

      return track;
    } catch {
      // In caso di errore nel parser (file parziale o corrotto), proviamo il fallback base
      return null;
    }
  }

  /**
   * Esplora il filesystem ricorsivamente per raccogliere file audio.
   */
  private static async collectAudioFiles(
    dir: string,
    result: string[],
    recursive: boolean
  ): Promise<void> {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          if (recursive && !entry.name.startsWith('.')) {
            await this.collectAudioFiles(fullPath, result, recursive);
          }
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
            result.push(fullPath);
          }
        }
      }
    } catch {
      // Ignora cartelle senza permessi o inaccessibili
    }
  }

  /**
   * Pulisce il nome del file rimuovendo tag video/qualità comuni (es. '-(1080p24)', '[Official Video]').
   */
  private static cleanFileName(name: string): string {
    return name
      .replace(/-\s*\(\d+p\d*\)/gi, '') // Rimuove tag video come -(1080p24)
      .replace(/\[\s*(Official\s*(Music\s*)?Video|Audio|Lyric\s*Video)\s*\]/gi, '')
      .replace(/\(\s*(Official\s*(Music\s*)?Video|Audio|Lyric\s*Video)\s*\)/gi, '')
      .trim();
  }
}
